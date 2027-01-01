import type { Express, Request, RequestHandler, Response } from 'express';
import {
  generateRandomCustomer,
  buildCallCenterSystemPrompt,
  type CallCenterCallRecord,
  type CallCenterEvaluation,
  type CallCenterShiftState,
  type CustomerArchetype,
  type CustomerProfile,
  type ProblemCategory,
} from '../src/lib/callCenterEngine.ts';
import type { CefrLevel } from '../src/types/fluentra.ts';
import { buildInfiniteNoveltyDirective, recordAskedLine } from './antiRepetition.ts';

export interface CallCenterAuthenticatedRequest extends Request {
  authUser?: {
    uid: string;
    email: string;
    emailVerified: boolean;
  };
  authToken?: string;
  authRole?: 'admin' | 'teacher' | 'student';
}

export interface CallCenterServiceConfig {
  firebaseProjectId: string;
  firebaseDatabaseId: string;
  aiClient: any;
  assertAllowedModel: (model: string) => string;
  wrapUntrustedInput: (label: string, text: string) => string;
  sanitizePromptInput: (input: unknown, maxLen: number) => string;
  recordSecurityEvent: (
    type: string,
    severity: string,
    ip: string,
    route: string,
    detail: string
  ) => void;
  getClientIp: (req: Request) => string;
}

export const MAX_DAILY_CALLS = 15;

async function withTimeout<T>(promise: Promise<T>, ms: number, label: string): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | null = null;
  try {
    return await Promise.race([
      promise,
      new Promise<never>((_, reject) => {
        timer = setTimeout(() => reject(new Error(`${label} timed out after ${ms}ms`)), ms);
      }),
    ]);
  } finally {
    if (timer) clearTimeout(timer);
  }
}

function readInteractionText(interaction: any): string {
  if (typeof interaction?.output_text === 'string' && interaction.output_text.trim()) {
    return interaction.output_text.trim();
  }
  const fallback = interaction?.outputs?.[0]?.text;
  if (typeof fallback === 'string' && fallback.trim()) {
    return fallback.trim();
  }
  return '{}';
}

// In-memory server-authoritative shift state cache by `${uid}_${dateStr}`
const shiftCache = new Map<string, CallCenterShiftState>();
// Active calls by callId
const activeCallsMap = new Map<string, CallCenterCallRecord>();

export function clearCallCenterStateForTests(): void {
  shiftCache.clear();
  activeCallsMap.clear();
}

export function isValidIanaTz(tz: unknown): tz is string {
  if (typeof tz !== 'string') return false;
  const trimmed = tz.trim();
  if (trimmed.length < 2 || trimmed.length > 64) return false;
  try {
    Intl.DateTimeFormat(undefined, { timeZone: trimmed });
    return true;
  } catch {
    return false;
  }
}

export function computeTimezoneShiftContext(timeZone: string, serverNowMs = Date.now()): {
  dateStr: string;
  timeZone: string;
  nextResetMs: number;
  secondsUntilReset: number;
} {
  const safeTz = isValidIanaTz(timeZone) ? timeZone : 'UTC';
  let dateStr = '';
  try {
    dateStr = new Intl.DateTimeFormat('en-CA', {
      timeZone: safeTz,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    }).format(new Date(serverNowMs));
  } catch {
    dateStr = new Date(serverNowMs).toISOString().slice(0, 10);
  }

  // Calculate milliseconds until midnight in the user's timezone
  let nextResetMs = serverNowMs + 24 * 3600 * 1000;
  try {
    const parts = new Intl.DateTimeFormat('en-US', {
      timeZone: safeTz,
      year: 'numeric',
      month: 'numeric',
      day: 'numeric',
      hour: 'numeric',
      minute: 'numeric',
      second: 'numeric',
      hour12: false,
    }).formatToParts(new Date(serverNowMs));

    const getPart = (type: string) => Number(parts.find((p) => p.type === type)?.value || '0');
    const h = getPart('hour');
    const m = getPart('minute');
    const s = getPart('second');

    const secondsPassedToday = h * 3600 + m * 60 + s;
    const secondsUntilMidnight = Math.max(1, 86400 - secondsPassedToday);
    nextResetMs = serverNowMs + secondsUntilMidnight * 1000;
  } catch {
    const d = new Date(serverNowMs);
    d.setUTCHours(24, 0, 0, 0);
    nextResetMs = d.getTime();
  }

  const secondsUntilMidnight = Math.max(1, Math.round((nextResetMs - serverNowMs) / 1000));
  return { dateStr, timeZone: safeTz, nextResetMs, secondsUntilReset: secondsUntilMidnight };
}

export function getOrCreateShiftState(
  uid: string,
  timeZone: string,
  nowMs = Date.now()
): CallCenterShiftState {
  const { dateStr, timeZone: safeTz, nextResetMs } = computeTimezoneShiftContext(timeZone, nowMs);
  const shiftKey = `${uid}_${dateStr}`;
  let state = shiftCache.get(shiftKey);

  if (!state) {
    state = {
      shiftDate: dateStr,
      timeZone: safeTz,
      completedCalls: 0,
      maxCalls: MAX_DAILY_CALLS,
      remainingCalls: MAX_DAILY_CALLS,
      isShiftComplete: false,
      nextResetMs,
      averageScore: 0,
      totalDurationSeconds: 0,
      recentCustomerTypes: [],
      recentProblemCategories: [],
      recentCalls: [],
    };
    while (shiftCache.size >= 1000) {
      const oldestKey = shiftCache.keys().next().value;
      if (!oldestKey) break;
      shiftCache.delete(oldestKey);
    }
    shiftCache.set(shiftKey, state);
  } else {
    // Keep nextResetMs up to date
    state.nextResetMs = nextResetMs;
    state.timeZone = safeTz;
  }

  return state;
}

export function getActiveCall(callId: string): CallCenterCallRecord | null {
  return activeCallsMap.get(callId) ?? null;
}

export function recordCallInShift(
  uid: string,
  timeZone: string,
  call: CallCenterCallRecord
): CallCenterShiftState {
  const shift = getOrCreateShiftState(uid, timeZone);
  while (activeCallsMap.size >= 500) {
    const oldestKey = activeCallsMap.keys().next().value;
    if (!oldestKey) break;
    activeCallsMap.delete(oldestKey);
  }
  activeCallsMap.set(call.id, call);

  // Check if call was already recorded in recentCalls
  const idx = shift.recentCalls.findIndex((c) => c.id === call.id);
  if (idx >= 0) {
    shift.recentCalls[idx] = call;
  } else {
    shift.recentCalls.unshift(call);
    if (shift.recentCalls.length > 30) {
      shift.recentCalls.pop();
    }
  }

  if (call.status === 'completed' && call.evaluation) {
    const completedList = shift.recentCalls.filter((c) => c.status === 'completed');
    shift.completedCalls = Math.min(MAX_DAILY_CALLS, completedList.length);
    shift.remainingCalls = Math.max(0, MAX_DAILY_CALLS - shift.completedCalls);
    shift.isShiftComplete = shift.completedCalls >= MAX_DAILY_CALLS;

    const totalScores = completedList.reduce((acc, c) => acc + (c.evaluation?.overallScore ?? 0), 0);
    shift.averageScore = completedList.length > 0 ? Math.round(totalScores / completedList.length) : 0;
    shift.totalDurationSeconds = completedList.reduce((acc, c) => acc + c.durationSeconds, 0);

    // Anti-repetition tracking
    if (!shift.recentCustomerTypes.includes(call.customer.archetype)) {
      shift.recentCustomerTypes.push(call.customer.archetype);
    }
    if (!shift.recentProblemCategories.includes(call.customer.problemCategory)) {
      shift.recentProblemCategories.push(call.customer.problemCategory);
    }
  }

  return shift;
}

export function registerCallCenterRoutes(
  app: Express,
  cfg: CallCenterServiceConfig,
  middlewares: {
    requireFirebaseAuth: RequestHandler;
    requireActiveTrialOrSubscription: RequestHandler;
    rateLimiter: RequestHandler;
  }
): void {
  const { requireFirebaseAuth, requireActiveTrialOrSubscription, rateLimiter } = middlewares;

  // 1. GET /api/call-center/shift — Shift status, completed/remaining calls & timezone reset
  app.get(
    '/api/call-center/shift',
    requireFirebaseAuth,
    async (req: CallCenterAuthenticatedRequest, res: Response) => {
      const uid = req.authUser?.uid;
      if (!uid) {
        res.status(401).json({ error: 'Authentication required.' });
        return;
      }

      const clientTz = typeof req.query.tz === 'string' ? req.query.tz : 'UTC';
      const shift = getOrCreateShiftState(uid, clientTz);
      res.setHeader('Cache-Control', 'no-store');
      res.json(shift);
    }
  );

  // 2. POST /api/call-center/start-call — Generate next randomized customer call
  app.post(
    '/api/call-center/start-call',
    rateLimiter,
    requireFirebaseAuth,
    requireActiveTrialOrSubscription,
    async (req: CallCenterAuthenticatedRequest, res: Response) => {
      const uid = req.authUser?.uid;
      if (!uid) {
        res.status(401).json({ error: 'Authentication required.' });
        return;
      }

      const clientTz = typeof req.body?.timeZone === 'string' ? req.body.timeZone : 'UTC';
      const shift = getOrCreateShiftState(uid, clientTz);

      // Enforce strict 15-call daily limit
      if (shift.completedCalls >= MAX_DAILY_CALLS) {
        res.status(403).json({
          code: 'DAILY_SHIFT_COMPLETE',
          error: 'Your daily shift is complete. 15 of 15 calls completed! Next shift resets at midnight.',
          shift,
        });
        return;
      }

      const rawLevel = String(req.body?.cefrLevel || 'B1').toUpperCase() as CefrLevel;
      const cefrLevel: CefrLevel =
        rawLevel === 'A1' || rawLevel === 'A2' || rawLevel === 'B2' || rawLevel === 'C1' ? rawLevel : 'B1';

      // Generate next unpredictable customer with anti-repetition avoiding recent archetypes & problems
      const customer = generateRandomCustomer({
        cefrLevel,
        recentArchetypes: shift.recentCustomerTypes,
        recentProblems: shift.recentProblemCategories,
      });

      // Synthesize a 100% unique, never-repeated opening line for this caller
      const openScope = `${uid}:call_center_open`;
      try {
        const openNovelty = buildInfiniteNoveltyDirective(openScope, 'call_center');
        const openInteraction = await withTimeout(
          cfg.aiClient.interactions.create({
            model: cfg.assertAllowedModel('gemini-3.5-flash-lite'),
            input: `You are ${customer.name} (${customer.archetypeLabel}, feeling ${customer.emotionalLabel}, CEFR ${customer.difficulty}).\nProblem: ${customer.problemCategoryLabel} — ${customer.situationSummary}\nWrite a brand-new, unscripted 1–2 sentence telephone opening line with a natural filler ("uh...", "look...", "wait—") and brief pause ("...").`,
            system_instruction: `Never sound like an AI or read a template.\n\n${openNovelty}`,
            store: false,
            generation_config: { thinking_level: 'minimal' },
            response_format: {
              type: 'text',
              mime_type: 'application/json',
              schema: {
                type: 'object',
                properties: { openingLine: { type: 'string' } },
                required: ['openingLine'],
              },
            },
          }),
          5_000,
          'Call center fresh opening'
        );
        const parsedOpen = JSON.parse(readInteractionText(openInteraction)) as {
          openingLine?: string;
        };
        if (typeof parsedOpen.openingLine === 'string' && parsedOpen.openingLine.trim().length > 8) {
          customer.openingLine = parsedOpen.openingLine.trim().slice(0, 320);
        }
      } catch {
        // Keep generated template opening if quick freshness generation times out
      }
      recordAskedLine(openScope, customer.openingLine);

      const callId = `ccc_${Date.now()}_${Math.random().toString(36).slice(2, 9)}`;
      const callRecord: CallCenterCallRecord = {
        id: callId,
        userId: uid,
        shiftDate: shift.shiftDate,
        callNumber: shift.completedCalls + 1,
        status: 'ringing',
        customer,
        startedAtMs: Date.now(),
        durationSeconds: 0,
        transcript: [
          {
            role: 'customer',
            speaker: customer.name,
            text: customer.openingLine,
            timestampMs: Date.now(),
          },
        ],
        xpEarned: 0,
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
      };

      while (activeCallsMap.size >= 500) {
        const oldestKey = activeCallsMap.keys().next().value;
        if (!oldestKey) break;
        activeCallsMap.delete(oldestKey);
      }
      activeCallsMap.set(callId, callRecord);
      res.setHeader('Cache-Control', 'no-store');
      res.json({
        ok: true,
        callId,
        callNumber: callRecord.callNumber,
        maxCalls: MAX_DAILY_CALLS,
        callerIdNumber: customer.callerIdNumber,
        callerQueueLabel: customer.callerQueueLabel,
        customerName: customer.name,
        customerVoice: customer.voice,
        archetypeLabel: customer.archetypeLabel,
        problemHint: customer.problemCategoryLabel,
        openingLine: customer.openingLine,
        customer,
      });
    }
  );

  // 3. POST /api/call-center/interact — Turn-based agent response & customer reply
  app.post(
    '/api/call-center/interact',
    rateLimiter,
    requireFirebaseAuth,
    requireActiveTrialOrSubscription,
    async (req: CallCenterAuthenticatedRequest, res: Response) => {
      const uid = req.authUser?.uid;
      const callId = typeof req.body?.callId === 'string' ? req.body.callId.trim() : '';
      const agentMessage = cfg.sanitizePromptInput(req.body?.agentMessage, 1000);

      const call = activeCallsMap.get(callId);
      if (!call || call.userId !== uid) {
        res.status(404).json({ error: 'Call session not found or expired.' });
        return;
      }

      if (call.status === 'completed' || call.status === 'abandoned' || call.status === 'declined') {
        res.status(400).json({ error: 'Call session is no longer active.' });
        return;
      }

      call.status = 'connected';
      if (!call.connectedAtMs) {
        call.connectedAtMs = Date.now();
      }

      // Add agent utterance to transcript
      call.transcript.push({
        role: 'agent',
        speaker: 'Agent',
        text: agentMessage,
        timestampMs: Date.now(),
      });

      const customer = call.customer;
      const priorCallerLines = call.transcript
        .filter((t) => t.role === 'customer')
        .map((t) => t.text);
      const callNovelty = buildInfiniteNoveltyDirective(
        `${uid}:call_center_turn`,
        'call_center',
        priorCallerLines
      );
      const systemInstruction = `${buildCallCenterSystemPrompt(customer)}\n\n${callNovelty}`;

      const transcriptText = call.transcript
        .map((t) => `${t.speaker || (t.role === 'customer' ? customer.name : 'Agent')}: ${t.text}`)
        .join('\n');

      const promptInput = `Current telephone call transcript:\n${cfg.wrapUntrustedInput(
        'transcript',
        transcriptText
      )}\n\nThe agent just said:\n${cfg.wrapUntrustedInput(
        'agent_response',
        agentMessage
      )}\n\nRespond as the customer strictly according to your personality, emotional condition, and difficulty level. Keep your spoken response between 1 and 3 telephone sentences (10 to 45 words). If the multi-speaker takeover turn was triggered, speak as the second speaker.`;

      try {
        let customerReply = '';
        let speakerName = customer.name;
        let speakerVoice = customer.voice;

        // Check if second speaker takes over
        const agentTurns = call.transcript.filter((t) => t.role === 'agent').length;
        if (
          customer.secondSpeaker &&
          agentTurns === customer.secondSpeaker.takeoverTriggerTurn &&
          !call.transcript.some((t) => t.speaker === customer.secondSpeaker?.name)
        ) {
          customerReply = customer.secondSpeaker.takeoverLine;
          speakerName = customer.secondSpeaker.name;
          speakerVoice = customer.secondSpeaker.voice;
        } else {
          const interaction = await withTimeout(
            cfg.aiClient.interactions.create({
              model: cfg.assertAllowedModel('gemini-3.5-flash-lite'),
              input: promptInput,
              system_instruction: systemInstruction,
              store: false,
              generation_config: { thinking_level: 'minimal' },
              response_format: {
                type: 'text',
                mime_type: 'application/json',
                schema: {
                  type: 'object',
                  properties: {
                    reply: { type: 'string' },
                    currentMood: { type: 'string' },
                    isDeescalated: { type: 'boolean' },
                  },
                  required: ['reply'],
                },
              },
            }),
            12_000,
            'Call center turn'
          );

          const rawOutput = readInteractionText(interaction);
          const parsed = JSON.parse(rawOutput) as { reply?: string; currentMood?: string };
          customerReply =
            parsed.reply?.trim() ||
            "Look, I understand what you're saying, but I still need this resolved as soon as possible!";
          if (parsed.currentMood) {
            customer.emotionalLabel = parsed.currentMood;
          }
        }

        recordAskedLine(`${uid}:call_center_turn`, customerReply);
        call.transcript.push({
          role: 'customer',
          speaker: speakerName,
          text: customerReply,
          timestampMs: Date.now(),
        });

        res.setHeader('Cache-Control', 'no-store');
        res.json({
          ok: true,
          reply: customerReply,
          speaker: speakerName,
          voice: speakerVoice,
          transcript: call.transcript,
        });
      } catch (err) {
        console.error('[call-center/interact] failed:', err instanceof Error ? err.message : err);
        res.status(502).json({
          error: 'Customer connection glitch. Please repeat your message.',
        });
      }
    }
  );

  // 4. POST /api/call-center/complete-call — Evaluate call performance and increment daily count
  app.post(
    '/api/call-center/complete-call',
    rateLimiter,
    requireFirebaseAuth,
    requireActiveTrialOrSubscription,
    async (req: CallCenterAuthenticatedRequest, res: Response) => {
      const uid = req.authUser?.uid;
      const callId = typeof req.body?.callId === 'string' ? req.body.callId.trim() : '';
      const clientTz = typeof req.body?.timeZone === 'string' ? req.body.timeZone : 'UTC';

      const call = activeCallsMap.get(callId);
      if (!call || call.userId !== uid) {
        res.status(404).json({ error: 'Call record not found.' });
        return;
      }

      const clientTranscript = Array.isArray(req.body?.transcript) ? req.body.transcript : null;
      if (clientTranscript && clientTranscript.length > call.transcript.length) {
        call.transcript = clientTranscript;
      }

      const endedAtMs = Date.now();
      call.endedAtMs = endedAtMs;
      call.durationSeconds = Math.max(
        5,
        Math.round((endedAtMs - (call.connectedAtMs || call.startedAtMs)) / 1000)
      );

      // Abandoned calls (< 10 seconds and 0 agent turns) do NOT consume daily call count
      const agentTurns = call.transcript.filter((t) => t.role === 'agent');
      if (call.durationSeconds < 10 && agentTurns.length === 0) {
        call.status = 'abandoned';
        recordCallInShift(uid, clientTz, call);
        res.json({
          ok: true,
          abandoned: true,
          message: 'Call was dropped before meaningful interaction; daily call count was not consumed.',
        });
        return;
      }

      call.status = 'completed';

      // Generate structured AI evaluation of 10 customer service competencies
      const customer = call.customer;
      const transcriptFormatted = call.transcript
        .map((t) => `${t.speaker || (t.role === 'customer' ? customer.name : 'Agent')}: ${t.text}`)
        .join('\n');

      const evaluationPrompt = `You are a Senior Customer Service Quality Assurance Manager and English Communication Examiner evaluating a call center customer service interaction.

CALL CONTEXT:
Customer Name: ${customer.name}
Archetype: ${customer.archetypeLabel}
Emotional Condition: ${customer.emotionalLabel}
Problem Category: ${customer.problemCategoryLabel}
Customer Problem Summary: ${customer.situationSummary}
Student CEFR Target: ${customer.difficulty}

TRANSCRIPT:
${cfg.wrapUntrustedInput('transcript', transcriptFormatted)}

EVALUATION INSTRUCTIONS:
Evaluate the Agent across 10 core competencies (score each 0-100 strictly):
1. fluency (flow, natural pacing, confidence, hesitation control)
2. grammar (accuracy, subject-verb agreement, tenses, conditionals)
3. pronunciation (intelligibility, clarity of consonants, word stress)
4. vocabulary (variety, customer-care collocations, absence of slang)
5. activeListening (echoing key facts, clarifying without asking customer to repeat)
6. empathy (acknowledging emotional distress, sincere apology without blaming customer)
7. professionalism (calm tone, avoiding defensiveness, not saying "that's our policy")
8. problemSolving (structured diagnosis, practical actionable steps)
9. conflictResolution (de-escalation, lowering customer anger, offering reassurance)
10. callEfficiency (time management, clear resolution timeline, concise wrapping)

Also provide:
- overallScore (0-100 weighted average)
- cefrLevel (estimated A1, A2, B1, B2, or C1 demonstrated in call)
- readinessRating ("Ready for Live International Queue", "Developing Customer Care Professional", or "Needs Guided Coaching")
- summary (2-3 concise paragraphs of supportive, professional coaching feedback)
- strengths (3 specific bullet points of what the agent did well)
- areasToImprove (3 actionable focus areas for the next call)
- mistakesAndCorrections (up to 4 specific sentences the agent said, with natural polished alternatives and concise explanation)
- professionalPhrasesRecommended (up to 3 top customer-service idioms or phrases for this exact scenario)
- customerOutcome ("resolved_satisfied", "deescalated_cooperative", "partially_resolved", or "escalated_supervisor")`;

      try {
        const evalInteraction = await withTimeout(
          cfg.aiClient.interactions.create({
            model: cfg.assertAllowedModel('gemini-3.5-flash-lite'),
            input: evaluationPrompt,
            system_instruction:
              'You are an authoritative, encouraging Customer Care QA Examiner. Output strictly valid JSON.',
            store: false,
            generation_config: { thinking_level: 'low' },
            response_format: {
              type: 'text',
              mime_type: 'application/json',
              schema: {
                type: 'object',
                properties: {
                  overallScore: { type: 'number' },
                  cefrLevel: { type: 'string' },
                  readinessRating: { type: 'string' },
                  metrics: {
                    type: 'object',
                    properties: {
                      fluency: { type: 'number' },
                      grammar: { type: 'number' },
                      pronunciation: { type: 'number' },
                      vocabulary: { type: 'number' },
                      activeListening: { type: 'number' },
                      empathy: { type: 'number' },
                      professionalism: { type: 'number' },
                      problemSolving: { type: 'number' },
                      conflictResolution: { type: 'number' },
                      callEfficiency: { type: 'number' },
                    },
                    required: [
                      'fluency',
                      'grammar',
                      'pronunciation',
                      'vocabulary',
                      'activeListening',
                      'empathy',
                      'professionalism',
                      'problemSolving',
                      'conflictResolution',
                      'callEfficiency',
                    ],
                  },
                  summary: { type: 'string' },
                  strengths: { type: 'array', items: { type: 'string' } },
                  areasToImprove: { type: 'array', items: { type: 'string' } },
                  mistakesAndCorrections: {
                    type: 'array',
                    items: {
                      type: 'object',
                      properties: {
                        originalPhrase: { type: 'string' },
                        betterAlternative: { type: 'string' },
                        why: { type: 'string' },
                      },
                      required: ['originalPhrase', 'betterAlternative', 'why'],
                    },
                  },
                  professionalPhrasesRecommended: {
                    type: 'array',
                    items: {
                      type: 'object',
                      properties: {
                        situation: { type: 'string' },
                        recommendedPhrase: { type: 'string' },
                      },
                      required: ['situation', 'recommendedPhrase'],
                    },
                  },
                  customerOutcome: { type: 'string' },
                },
                required: [
                  'overallScore',
                  'cefrLevel',
                  'readinessRating',
                  'metrics',
                  'summary',
                  'strengths',
                  'areasToImprove',
                  'customerOutcome',
                ],
              },
            },
          }),
          18_000,
          'Call center evaluation'
        );

        const rawJson = readInteractionText(evalInteraction);
        const parsedEval = JSON.parse(rawJson) as Partial<CallCenterEvaluation>;
        const allowedOutcomes = new Set<CallCenterEvaluation['customerOutcome']>([
          'resolved_satisfied',
          'deescalated_cooperative',
          'partially_resolved',
          'escalated_supervisor',
        ]);
        const safeOutcome =
          typeof parsedEval.customerOutcome === 'string' &&
          allowedOutcomes.has(parsedEval.customerOutcome as CallCenterEvaluation['customerOutcome'])
            ? (parsedEval.customerOutcome as CallCenterEvaluation['customerOutcome'])
            : 'deescalated_cooperative';
        const evaluation: CallCenterEvaluation = {
          overallScore: Math.max(0, Math.min(100, Math.round(Number(parsedEval.overallScore) || 75))),
          cefrLevel: parsedEval.cefrLevel || customer.difficulty,
          readinessRating: parsedEval.readinessRating || 'Developing Customer Care Professional',
          metrics: parsedEval.metrics ?? {
            fluency: 75,
            grammar: 75,
            pronunciation: 75,
            vocabulary: 75,
            activeListening: 75,
            empathy: 75,
            professionalism: 75,
            problemSolving: 75,
            conflictResolution: 75,
            callEfficiency: 75,
          },
          summary:
            typeof parsedEval.summary === 'string' && parsedEval.summary.trim()
              ? parsedEval.summary
              : 'Call review completed. Keep practicing clear empathy and concrete resolution timelines.',
          strengths: Array.isArray(parsedEval.strengths) ? parsedEval.strengths : [],
          areasToImprove: Array.isArray(parsedEval.areasToImprove) ? parsedEval.areasToImprove : [],
          mistakesAndCorrections: Array.isArray(parsedEval.mistakesAndCorrections)
            ? parsedEval.mistakesAndCorrections
            : [],
          professionalPhrasesRecommended: Array.isArray(parsedEval.professionalPhrasesRecommended)
            ? parsedEval.professionalPhrasesRecommended
            : [],
          customerOutcome: safeOutcome,
        };

        call.evaluation = evaluation;
        call.xpEarned = Math.max(30, Math.round(evaluation.overallScore * 1.5));

        const updatedShift = recordCallInShift(uid, clientTz, call);

        res.setHeader('Cache-Control', 'no-store');
        res.json({
          ok: true,
          callId,
          completedCalls: updatedShift.completedCalls,
          remainingCalls: updatedShift.remainingCalls,
          isShiftComplete: updatedShift.isShiftComplete,
          averageScore: updatedShift.averageScore,
          evaluation,
          xpEarned: call.xpEarned,
          shift: updatedShift,
        });
      } catch (err) {
        console.error('[call-center/complete-call] evaluation failed:', err instanceof Error ? err.message : err);
        res.status(502).json({
          error: 'Could not generate your call evaluation right now. Please try ending the call again.',
        });
      }
    }
  );

  // 5. POST /api/call-center/abandon-call — Mark call as abandoned without consuming daily call
  app.post(
    '/api/call-center/abandon-call',
    requireFirebaseAuth,
    async (req: CallCenterAuthenticatedRequest, res: Response) => {
      const uid = req.authUser?.uid;
      if (!uid) {
        res.status(401).json({ error: 'Authentication required.' });
        return;
      }
      const callId = typeof req.body?.callId === 'string' ? req.body.callId.trim() : '';
      const clientTz = typeof req.body?.timeZone === 'string' ? req.body.timeZone : 'UTC';

      const call = activeCallsMap.get(callId);
      if (call && call.userId === uid) {
        call.status = req.body?.declined ? 'declined' : 'abandoned';
        recordCallInShift(uid, clientTz, call);
      }

      const shift = getOrCreateShiftState(uid, clientTz);
      res.setHeader('Cache-Control', 'no-store');
      res.json({
        ok: true,
        completedCalls: shift.completedCalls,
        remainingCalls: shift.remainingCalls,
      });
    }
  );
}
