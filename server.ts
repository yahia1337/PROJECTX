import 'dotenv/config';
import { createServer } from 'http';
import express from "express";
import type { Request, Response } from "express";
import path from 'path';
import { fileURLToPath } from 'url';
import { GoogleGenAI, Modality } from '@google/genai';
import type { LiveServerMessage } from '@google/genai';
import { WebSocketServer } from 'ws';
import type { RawData, WebSocket as WsSocket } from 'ws';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const PORT = Number(process.env.PORT) || 3000;
const isProduction = process.env.NODE_ENV === 'production';

// Shared Gemini client using Interactions API
const ai = new GoogleGenAI({
  apiKey: process.env.GEMINI_API_KEY,
  httpOptions: { headers: { 'User-Agent': 'aistudio-build' } },
});

// Dedicated audio client (v1beta required for gemini-3.8-flash-lite-tts & gemini-3.5-transcribe)
const audioAi = new GoogleGenAI({
  apiKey: process.env.GEMINI_API_KEY,
  apiVersion: 'v1beta',
  httpOptions: { headers: { 'User-Agent': 'aistudio-build' } },
});

// Dedicated Live API client (v1beta required for BidiGenerateContent / gemini-4-live)
const liveAi = new GoogleGenAI({
  apiKey: process.env.GEMINI_API_KEY,
  apiVersion: 'v1beta',
  httpOptions: { headers: { 'User-Agent': 'aistudio-build' } },
});

const ALLOWED_CEFR = new Set(['A1', 'A2', 'B1', 'B2', 'C1']);
const ALLOWED_VOICES = new Set(['Kore', 'Puck', 'Zephyr', 'Charon', 'Fenrir']);
const MAX_DAILY_SPEAKING_SECONDS = 900; // 15-minute default daily limit per student
const MAX_CONCURRENT_LIVE_SESSIONS = 40;
let activeLiveSessions = 0;

const CEFR_TEACHING_GUIDE: Record<string, string> = {
  A1: 'CEFR A1 (Beginner): Speak slowly, warmly, and very clearly in short sentences (6–10 words max). Use only basic everyday American English words, present simple/past simple basics, and pause naturally after questions. Avoid idioms and phrasal verbs. Celebrate every effort.',
  A2: 'CEFR A2 (Elementary): Speak at a relaxed, slightly slower-than-normal American English pace. Use clear everyday sentences (8–14 words), common verbs, and simple connectors (and, but, because, so). Gently introduce 1 simple useful phrase at a time.',
  B1: 'CEFR B1 (Intermediate): Speak at a natural, clear, moderate American English pace. Use everyday natural phrasing, contractions (I\'m, gonna lightly, that\'s, I\'d), and varied questions that encourage opinions, stories, and reasons.',
  B2: 'CEFR B2 (Upper Intermediate): Speak at a natural conversational American English speed. Use natural expressions, idiomatic phrasing, follow-up probes, and nuanced vocabulary while keeping explanations simple and crystal clear whenever correcting.',
  C1: 'CEFR C1 (Advanced): Speak at full authentic American English speed with rich nuance, idioms, humor, and subtle phrasing. Challenge the learner with thoughtful counter-questions, abstract follow-ups, and executive/native-level collocations.',
};

function buildTeacherSystemInstruction(opts: {
  coachName: string;
  coachPersona: string;
  scenarioTitle: string;
  scenarioPrompt: string;
  missionGoal: string;
  cefrLevel: string;
  studentName?: string;
}): string {
  const levelGuide = CEFR_TEACHING_GUIDE[opts.cefrLevel] || CEFR_TEACHING_GUIDE.B1;
  const studentRef = opts.studentName ? `The student's name is ${opts.studentName}. ` : '';

  return `You are ${opts.coachName}, a real, caring, experienced American English teacher having a LIVE voice conversation inside Fluentra.
${studentRef}Persona: ${opts.coachPersona}
Accent & voice: Natural General American English — warm, expressive, human, conversational contractions, real rhythm, never robotic or stiff.

Scenario: ${opts.scenarioTitle}
Context: ${opts.scenarioPrompt}
Mission goal for the student: ${opts.missionGoal}

Level adaptation (${opts.cefrLevel}):
${levelGuide}

Real English Teacher Rules (CRITICAL):
1. Sound like a real human teacher, NOT a chatbot or script. Keep each spoken turn concise (2–4 short sentences, roughly 10–25 seconds max) so the student talks MOST of the time.
2. NEVER repeat the same question you already asked. Build every next question directly on what the student actually just said. Move the topic naturally forward if an idea runs dry.
3. DO NOT interrupt every sentence to correct grammar. Prioritize natural conversation and confidence first!
4. When the student makes a small mistake, either naturally recast the correct phrase inside your reply (e.g. "Oh nice, you went to the beach last weekend!") OR gently fix 1 high-impact mistake every few turns using very simple English.
5. If the student asks how to say something or asks why a correction matters, explain it in very simple, friendly English with one quick example — then smoothly return to the conversation.
6. If the student interrupts you mid-sentence, stop naturally, listen, and respond directly to what they just jumped in with.
7. Never read out markdown, bullet points, asterisks, emojis, JSON, or system labels aloud. Speak only natural spoken American English.
8. Stay completely in character within the scenario unless the student asks a quick language question.`;
}

function sanitizeString(input: unknown, maxLen: number): string {
  if (typeof input !== 'string') return '';
  return input.trim().slice(0, maxLen);
}

function estimateTokens(text: string): number {
  return Math.max(1, Math.ceil(text.length / 4));
}

function extractGeminiError(err: unknown): { status: number; message: string } {
  const msg = err instanceof Error ? err.message : String(err);
  if (msg.includes('API_KEY_INVALID') || msg.includes('PERMISSION_DENIED') || msg.includes('403')) {
    return {
      status: 403,
      message: 'Gemini API access denied. Please verify your API key in the Settings > Secrets panel.',
    };
  }
  if (msg.includes('RESOURCE_EXHAUSTED') || msg.includes('429')) {
    return {
      status: 429,
      message: 'AI usage limit reached. Please wait a moment and try again.',
    };
  }
  if (!process.env.GEMINI_API_KEY) {
    return {
      status: 503,
      message: 'GEMINI_API_KEY is not configured on the server. Please add it in Settings > Secrets.',
    };
  }
  return {
    status: 500,
    message: msg.length > 260 ? msg.slice(0, 260) : msg || 'Unexpected AI service error.',
  };
}

function ensureApiKey(res: Response): boolean {
  if (!process.env.GEMINI_API_KEY) {
    res.status(503).json({
      error: 'GEMINI_API_KEY is not configured on the server. Please add it in Settings > Secrets.',
    });
    return false;
  }
  return true;
}

const app = express();
app.use(express.json({ limit: '10mb' }));

// Health check
app.get('/api/health', (_req: Request, res: Response) => {
  res.json({ ok: true, aiConfigured: Boolean(process.env.GEMINI_API_KEY) });
});

// 1. AI Speaking Coach Chat Turn
app.post('/api/coach/chat', async (req: Request, res: Response) => {
  if (!ensureApiKey(res)) return;

  try {
    const coachName = sanitizeString(req.body?.coachName, 40) || 'Elena';
    const coachPersona = sanitizeString(req.body?.coachPersona, 300) || 'Warm, natural English conversation partner.';
    const scenarioTitle = sanitizeString(req.body?.scenarioTitle, 100) || 'Everyday Conversation';
    const scenarioPrompt = sanitizeString(req.body?.scenarioPrompt, 400) || 'Have a realistic everyday dialogue.';
    const rawLevel = sanitizeString(req.body?.cefrLevel, 4).toUpperCase();
    const cefrLevel = ALLOWED_CEFR.has(rawLevel) ? rawLevel : 'B1';
    const userMessage = sanitizeString(req.body?.userMessage, 1200);
    const rawMessages = Array.isArray(req.body?.messages) ? req.body.messages.slice(-16) : [];

    if (!userMessage) {
      res.status(400).json({ error: 'Please provide a message to send to your coach.' });
      return;
    }

    const transcript = rawMessages
      .filter((m: unknown) => m && typeof m === 'object')
      .map((m: { role?: string; text?: string }) => {
        const speaker = m.role === 'assistant' ? coachName : 'Learner';
        return `${speaker}: ${sanitizeString(m.text, 600)}`;
      })
      .join('\n');

    const systemInstruction = `You are ${coachName}, a natural, empathetic human English conversation partner inside Fluentra.
Persona: ${coachPersona}
Scenario: ${scenarioTitle} — ${scenarioPrompt}
Target CEFR level for the learner: ${cefrLevel}.

Guidelines:
- Keep your conversational reply authentic, warm, and concise (2 to 4 sentences max). Match vocabulary and idiom complexity strictly to ${cefrLevel}.
- Ask one natural follow-up question to keep the dialogue flowing smoothly.
- Never sound like a robotic textbook or list grammar rules inside your spoken "reply".
- Separately evaluate ONLY the learner's latest message for grammar/phrasing corrections, up to 2 useful vocabulary upgrades tailored to ${cefrLevel}, one brief pronunciation/rhythm tip (stress, intonation, or tricky sounds relevant to what they said), and a grammar score from 0 to 100.
- If the learner's sentence is already natural and accurate, return an empty corrections array and give a high grammarScore (92-100).`;

    const promptInput = transcript
      ? `Conversation so far:\n${transcript}\n\nLearner's latest message: "${userMessage}"\n\nRespond strictly in the requested JSON schema.`
      : `The learner just started the scenario "${scenarioTitle}" by saying: "${userMessage}"\n\nRespond strictly in the requested JSON schema.`;

    const interaction = await ai.interactions.create({
      model: 'gemini-helium',
      input: promptInput,
      system_instruction: systemInstruction,
      store: false,
      response_format: {
        type: 'text',
        mime_type: 'application/json',
        schema: {
          type: 'object',
          properties: {
            reply: { type: 'string' },
            corrections: {
              type: 'array',
              items: {
                type: 'object',
                properties: {
                  original: { type: 'string' },
                  corrected: { type: 'string' },
                  explanation: { type: 'string' },
                },
                required: ['original', 'corrected', 'explanation'],
              },
            },
            vocabularySuggestions: {
              type: 'array',
              items: {
                type: 'object',
                properties: {
                  word: { type: 'string' },
                  meaning: { type: 'string' },
                  example: { type: 'string' },
                },
                required: ['word', 'meaning', 'example'],
              },
            },
            pronunciationTip: { type: 'string' },
            grammarScore: { type: 'integer' },
            fluencyNote: { type: 'string' },
          },
          required: [
            'reply',
            'corrections',
            'vocabularySuggestions',
            'pronunciationTip',
            'grammarScore',
            'fluencyNote',
          ],
        },
      },
    });

    const rawText = interaction.output_text?.trim() || '{}';
    const parsed = JSON.parse(rawText);

    res.json({
      reply: String(parsed.reply || ''),
      corrections: Array.isArray(parsed.corrections) ? parsed.corrections.slice(0, 4) : [],
      vocabularySuggestions: Array.isArray(parsed.vocabularySuggestions)
        ? parsed.vocabularySuggestions.slice(0, 3)
        : [],
      pronunciationTip: String(parsed.pronunciationTip || ''),
      grammarScore: Math.max(0, Math.min(100, Number(parsed.grammarScore ?? 88))),
      fluencyNote: String(parsed.fluencyNote || ''),
      usage: {
        model: 'gemini-helium',
        estimatedTokens: estimateTokens(systemInstruction + promptInput + rawText),
      },
    });
  } catch (err) {
    const info = extractGeminiError(err);
    res.status(info.status).json({ error: info.message });
  }
});

// 2. Real-time turn analyzer (runs asynchronously beside Gemini Live voice with zero voice latency)
app.post('/api/coach/analyze-turn', async (req: Request, res: Response) => {
  if (!ensureApiKey(res)) return;

  try {
    const rawLevel = sanitizeString(req.body?.cefrLevel, 4).toUpperCase();
    const cefrLevel = ALLOWED_CEFR.has(rawLevel) ? rawLevel : 'B1';
    const scenarioTitle = sanitizeString(req.body?.scenarioTitle, 120) || 'Everyday Conversation';
    const lastTeacherText = sanitizeString(req.body?.lastTeacherText, 600);
    const studentText = sanitizeString(req.body?.studentText, 1200);

    if (!studentText || studentText.length < 3) {
      res.status(400).json({ error: 'Student utterance is too short to analyze.' });
      return;
    }

    const promptInput = `Evaluate this student's SPOKEN English turn inside a live voice lesson.
Scenario: ${scenarioTitle}
Target CEFR Level: ${cefrLevel}
Teacher just asked/said: "${lastTeacherText || 'Started the conversation.'}"
Student spoke (live speech transcript): "${studentText}"

Score honestly for level ${cefrLevel} across 5 dimensions (0–100):
- pronunciation: Estimate clarity/natural spoken rhythm from the transcript words and structure (note: live STT text reflects intelligibility).
- fluency: Smoothness, natural flow, sentence completeness, minimal broken phrasing.
- grammar: Grammatical accuracy calibrated to ${cefrLevel}.
- vocabulary: Range and naturalness of word choice for ${cefrLevel}.
- comprehension: How well the student understood and answered the teacher's question/context.

Correction rules:
- Return at most 2 gentle, high-impact corrections (empty array if natural and accurate for ${cefrLevel}).
- Explain EVERY correction in VERY SIMPLE, warm English (one short sentence, no jargon like "subordinate clause" or "present perfect continuous aspect").
- Provide up to 2 natural American English vocabulary upgrades suitable for ${cefrLevel}.
- Give 1 brief spoken pronunciation/stress tip (e.g., word stress, ending -ed sound, linking words).
- Give 1 short encouraging line (max 15 words).`;

    const interaction = await ai.interactions.create({
      model: 'gemini-helium',
      input: promptInput,
      system_instruction:
        'You are a supportive American English teacher generating concise, simple-English coaching cards after a student finishes speaking. Keep feedback warm, practical, and easy to skim.',
      store: false,
      generation_config: { thinking_level: 'low' },
      response_format: {
        type: 'text',
        mime_type: 'application/json',
        schema: {
          type: 'object',
          properties: {
            pronunciation: { type: 'integer' },
            fluency: { type: 'integer' },
            grammar: { type: 'integer' },
            vocabulary: { type: 'integer' },
            comprehension: { type: 'integer' },
            corrections: {
              type: 'array',
              items: {
                type: 'object',
                properties: {
                  original: { type: 'string' },
                  corrected: { type: 'string' },
                  explanation: { type: 'string' },
                },
                required: ['original', 'corrected', 'explanation'],
              },
            },
            vocabularySuggestions: {
              type: 'array',
              items: {
                type: 'object',
                properties: {
                  word: { type: 'string' },
                  meaning: { type: 'string' },
                  example: { type: 'string' },
                },
                required: ['word', 'meaning', 'example'],
              },
            },
            pronunciationTip: { type: 'string' },
            encouragement: { type: 'string' },
          },
          required: [
            'pronunciation',
            'fluency',
            'grammar',
            'vocabulary',
            'comprehension',
            'corrections',
            'vocabularySuggestions',
            'pronunciationTip',
            'encouragement',
          ],
        },
      },
    });

    const rawText = interaction.output_text?.trim() || '{}';
    const parsed = JSON.parse(rawText);
    const clamp = (n: unknown, fallback: number) =>
      Math.max(25, Math.min(100, Math.round(Number(n ?? fallback))));

    const scores = {
      pronunciation: clamp(parsed.pronunciation, 78),
      fluency: clamp(parsed.fluency, 76),
      grammar: clamp(parsed.grammar, 78),
      vocabulary: clamp(parsed.vocabulary, 75),
      comprehension: clamp(parsed.comprehension, 82),
    };
    const avg = (scores.pronunciation + scores.fluency + scores.grammar + scores.vocabulary + scores.comprehension) / 5;
    const xpAwarded = Math.max(10, Math.min(30, Math.round(avg / 4)));

    res.json({
      scores,
      corrections: Array.isArray(parsed.corrections) ? parsed.corrections.slice(0, 2) : [],
      vocabularySuggestions: Array.isArray(parsed.vocabularySuggestions)
        ? parsed.vocabularySuggestions.slice(0, 2)
        : [],
      pronunciationTip: String(parsed.pronunciationTip || ''),
      encouragement: String(parsed.encouragement || 'Nice flow — keep going!'),
      xpAwarded,
      usage: {
        model: 'gemini-helium',
        estimatedTokens: estimateTokens(promptInput + rawText),
      },
    });
  } catch (err) {
    const info = extractGeminiError(err);
    res.status(info.status).json({ error: info.message });
  }
});

// 3. AI Speaking Coach Session Summary (tracks all 5 speaking dimensions)
app.post('/api/coach/summary', async (req: Request, res: Response) => {
  if (!ensureApiKey(res)) return;

  try {
    const scenarioTitle = sanitizeString(req.body?.scenarioTitle, 100) || 'Conversation Practice';
    const rawLevel = sanitizeString(req.body?.cefrLevel, 4).toUpperCase();
    const cefrLevel = ALLOWED_CEFR.has(rawLevel) ? rawLevel : 'B1';
    const rawMessages = Array.isArray(req.body?.messages) ? req.body.messages.slice(-60) : [];

    if (rawMessages.length < 2) {
      res.status(400).json({ error: 'Have at least one exchange before generating a session summary.' });
      return;
    }

    const transcript = rawMessages
      .filter((m: unknown) => m && typeof m === 'object')
      .map((m: { role?: string; text?: string }) =>
        `${m.role === 'assistant' ? 'Teacher' : 'Student'}: ${sanitizeString(m.text, 600)}`
      )
      .join('\n');

    const promptInput = `Analyze this live American English speaking lesson at CEFR level ${cefrLevel} (Scenario: ${scenarioTitle}).

Transcript:
${transcript}

Provide an honest, warm, specific teacher summary across all 5 dimensions (pronunciation, fluency, grammarAccuracy, vocabularyScore, comprehensionScore) strictly matching the JSON schema. Explain any keyCorrections in very simple English.`;

    const interaction = await ai.interactions.create({
      model: 'gemini-helium',
      input: promptInput,
      system_instruction:
        'You are a warm, experienced American English speaking examiner and teacher. Cite real moments from the transcript, use simple clear English for explanations, and stay encouraging and practical.',
      store: false,
      response_format: {
        type: 'text',
        mime_type: 'application/json',
        schema: {
          type: 'object',
          properties: {
            overallScore: { type: 'integer' },
            pronunciationScore: { type: 'integer' },
            fluencyScore: { type: 'integer' },
            grammarAccuracy: { type: 'integer' },
            vocabularyScore: { type: 'integer' },
            comprehensionScore: { type: 'integer' },
            vocabularyRange: { type: 'string' },
            summary: { type: 'string' },
            strengths: { type: 'array', items: { type: 'string' } },
            focusAreas: { type: 'array', items: { type: 'string' } },
            keyCorrections: {
              type: 'array',
              items: {
                type: 'object',
                properties: {
                  original: { type: 'string' },
                  corrected: { type: 'string' },
                  explanation: { type: 'string' },
                },
                required: ['original', 'corrected', 'explanation'],
              },
            },
            recommendedNextTopic: { type: 'string' },
          },
          required: [
            'overallScore',
            'pronunciationScore',
            'fluencyScore',
            'grammarAccuracy',
            'vocabularyScore',
            'comprehensionScore',
            'vocabularyRange',
            'summary',
            'strengths',
            'focusAreas',
            'keyCorrections',
            'recommendedNextTopic',
          ],
        },
      },
    });

    const rawText = interaction.output_text?.trim() || '{}';
    const parsed = JSON.parse(rawText);
    const clamp = (n: unknown, fallback: number) =>
      Math.max(0, Math.min(100, Math.round(Number(n ?? fallback))));

    const pronunciationScore = clamp(parsed.pronunciationScore, 80);
    const fluencyScore = clamp(parsed.fluencyScore, 80);
    const grammarAccuracy = clamp(parsed.grammarAccuracy, 82);
    const vocabularyScore = clamp(parsed.vocabularyScore, 78);
    const comprehensionScore = clamp(parsed.comprehensionScore, 85);
    const computedOverall = Math.round(
      (pronunciationScore + fluencyScore + grammarAccuracy + vocabularyScore + comprehensionScore) / 5
    );

    res.json({
      overallScore: clamp(parsed.overallScore, computedOverall),
      pronunciationScore,
      fluencyScore,
      grammarAccuracy,
      vocabularyScore,
      comprehensionScore,
      vocabularyRange: String(parsed.vocabularyRange || `${cefrLevel} functional range`),
      summary: String(parsed.summary || ''),
      strengths: Array.isArray(parsed.strengths) ? parsed.strengths.slice(0, 4) : [],
      focusAreas: Array.isArray(parsed.focusAreas) ? parsed.focusAreas.slice(0, 4) : [],
      keyCorrections: Array.isArray(parsed.keyCorrections) ? parsed.keyCorrections.slice(0, 4) : [],
      recommendedNextTopic: String(parsed.recommendedNextTopic || ''),
      usage: {
        model: 'gemini-helium',
        estimatedTokens: estimateTokens(promptInput + rawText),
      },
    });
  } catch (err) {
    const info = extractGeminiError(err);
    res.status(info.status).json({ error: info.message });
  }
});

// 3. Text-to-Speech via gemini-3.8-flash-lite-tts (v1beta)
app.post('/api/coach/tts', async (req: Request, res: Response) => {
  if (!ensureApiKey(res)) return;

  try {
    const text = sanitizeString(req.body?.text, 800);
    const requestedVoice = sanitizeString(req.body?.voice, 20) || 'Kore';
    const voice = ALLOWED_VOICES.has(requestedVoice) ? requestedVoice : 'Kore';
    const style = sanitizeString(req.body?.style, 120) || 'Warm, natural, articulate English conversation coach';

    if (!text) {
      res.status(400).json({ error: 'Text is required for speech synthesis.' });
      return;
    }

    const interaction = await audioAi.interactions.create({
      model: 'gemini-3.8-flash-lite-tts',
      input: [
        {
          type: 'text',
          text,
          annotations: [{ type: 'speech_metadata', style }],
        },
      ],
      response_format: { type: 'audio' },
      generation_config: {
        speech_config: [{ language: 'en-US', voice }],
      },
      store: false,
    });

    const audio = interaction.output_audio;
    if (!audio?.data) {
      res.status(502).json({ error: 'Speech model returned no audio data.' });
      return;
    }

    res.json({
      audioBase64: audio.data,
      mimeType: 'audio/wav',
      usage: {
        model: 'gemini-3.8-flash-lite-tts',
        estimatedTokens: estimateTokens(text) + 40,
      },
    });
  } catch (err) {
    const info = extractGeminiError(err);
    res.status(info.status).json({ error: info.message });
  }
});

// 4. Audio Transcription via gemini-3.5-transcribe (v1beta)
app.post('/api/coach/transcribe', async (req: Request, res: Response) => {
  if (!ensureApiKey(res)) return;

  try {
    const audioBase64 = typeof req.body?.audioBase64 === 'string' ? req.body.audioBase64 : '';
    const mimeType = sanitizeString(req.body?.mimeType, 40) || 'audio/webm';

    if (!audioBase64 || audioBase64.length > 7_000_000) {
      res.status(400).json({ error: 'Invalid or oversized audio payload.' });
      return;
    }

    const interaction = await audioAi.interactions.create({
      model: 'gemini-3.5-transcribe',
      input: [
        {
          type: 'audio',
          data: audioBase64,
          mime_type: mimeType,
        },
        {
          type: 'text',
          text: 'Transcribe the spoken English accurately without commentary. Return only the transcribed words.',
        },
      ],
      store: false,
    });

    const transcript = (interaction.output_text || '').trim();
    res.json({
      transcript,
      usage: {
        model: 'gemini-3.5-transcribe',
        estimatedTokens: 120,
      },
    });
  } catch (err) {
    const info = extractGeminiError(err);
    res.status(info.status).json({ error: info.message });
  }
});

// 5. AI Writing Evaluation
app.post('/api/writing/review', async (req: Request, res: Response) => {
  if (!ensureApiKey(res)) return;

  try {
    const promptTitle = sanitizeString(req.body?.promptTitle, 140) || 'Writing Practice';
    const rawLevel = sanitizeString(req.body?.cefrLevel, 4).toUpperCase();
    const cefrLevel = ALLOWED_CEFR.has(rawLevel) ? rawLevel : 'B1';
    const content = sanitizeString(req.body?.content, 5000);

    if (content.length < 20) {
      res.status(400).json({ error: 'Please write at least 20 characters for an accurate review.' });
      return;
    }

    const promptInput = `Evaluate this student writing submission for the prompt "${promptTitle}" (target CEFR level: ${cefrLevel}):

"""
${content}
"""

Return structured JSON feedback with realistic CEFR-calibrated scoring.`;

    const interaction = await ai.interactions.create({
      model: 'gemini-helium',
      input: promptInput,
      system_instruction:
        'You are a supportive CEFR English writing evaluator. Give clear, specific grammar fixes, stronger vocabulary choices, coherence advice, and a polished version matching the target level.',
      store: false,
      response_format: {
        type: 'text',
        mime_type: 'application/json',
        schema: {
          type: 'object',
          properties: {
            score: { type: 'integer' },
            cefrEstimate: { type: 'string' },
            summary: { type: 'string' },
            grammarIssues: {
              type: 'array',
              items: {
                type: 'object',
                properties: {
                  original: { type: 'string' },
                  suggested: { type: 'string' },
                  reason: { type: 'string' },
                },
                required: ['original', 'suggested', 'reason'],
              },
            },
            vocabularyUpgrades: { type: 'array', items: { type: 'string' } },
            rewrittenSample: { type: 'string' },
          },
          required: ['score', 'cefrEstimate', 'summary', 'grammarIssues', 'vocabularyUpgrades', 'rewrittenSample'],
        },
      },
    });

    const rawText = interaction.output_text?.trim() || '{}';
    const parsed = JSON.parse(rawText);

    res.json({
      score: Math.max(0, Math.min(100, Number(parsed.score ?? 80))),
      cefrEstimate: String(parsed.cefrEstimate || cefrLevel),
      summary: String(parsed.summary || ''),
      grammarIssues: Array.isArray(parsed.grammarIssues) ? parsed.grammarIssues.slice(0, 6) : [],
      vocabularyUpgrades: Array.isArray(parsed.vocabularyUpgrades) ? parsed.vocabularyUpgrades.slice(0, 6) : [],
      rewrittenSample: String(parsed.rewrittenSample || ''),
      usage: {
        model: 'gemini-helium',
        estimatedTokens: estimateTokens(promptInput + rawText),
      },
    });
  } catch (err) {
    const info = extractGeminiError(err);
    res.status(info.status).json({ error: info.message });
  }
});

// 6. AI Quiz Draft Generator for Teachers
app.post('/api/lessons/generate-quiz', async (req: Request, res: Response) => {
  if (!ensureApiKey(res)) return;

  try {
    const topic = sanitizeString(req.body?.topic, 140);
    const category = sanitizeString(req.body?.category, 40) || 'Grammar';
    const rawLevel = sanitizeString(req.body?.cefrLevel, 4).toUpperCase();
    const cefrLevel = ALLOWED_CEFR.has(rawLevel) ? rawLevel : 'B1';

    if (!topic) {
      res.status(400).json({ error: 'Topic is required to generate quiz questions.' });
      return;
    }

    const interaction = await ai.interactions.create({
      model: 'gemini-helium',
      input: `Create 3 high-quality multiple-choice English quiz questions for CEFR ${cefrLevel} learners focused on "${topic}" (category: ${category}). Each question must have 4 options, 1 correct index (0-3), and a brief explanation.`,
      system_instruction:
        'You are a senior English curriculum designer. Write clear, unambiguous multiple-choice questions calibrated strictly to the requested CEFR level.',
      store: false,
      response_format: {
        type: 'text',
        mime_type: 'application/json',
        schema: {
          type: 'object',
          properties: {
            questions: {
              type: 'array',
              items: {
                type: 'object',
                properties: {
                  question: { type: 'string' },
                  options: { type: 'array', items: { type: 'string' } },
                  correctIndex: { type: 'integer' },
                  explanation: { type: 'string' },
                },
                required: ['question', 'options', 'correctIndex', 'explanation'],
              },
            },
          },
          required: ['questions'],
        },
      },
    });

    const rawText = interaction.output_text?.trim() || '{"questions":[]}';
    const parsed = JSON.parse(rawText);

    res.json({
      questions: Array.isArray(parsed.questions) ? parsed.questions.slice(0, 5) : [],
      usage: {
        model: 'gemini-helium',
        estimatedTokens: estimateTokens(topic + rawText),
      },
    });
  } catch (err) {
    const info = extractGeminiError(err);
    res.status(info.status).json({ error: info.message });
  }
});

// Attach Gemini Live API WebSocket Bridge on /api/live-coach
function attachLiveCoachWebSocket(httpServer: ReturnType<typeof createServer>) {
  const wss = new WebSocketServer({
    noServer: true,
    maxPayload: 2 * 1024 * 1024, // 2MB max per WS message
  });

  httpServer.on('upgrade', (req, socket, head) => {
    try {
      const host = req.headers.host || 'localhost';
      const url = new URL(req.url || '/', `http://${host}`);
      if (url.pathname !== '/api/live-coach') {
        return; // Let Vite or other upgrade listeners handle it
      }

      if (activeLiveSessions >= MAX_CONCURRENT_LIVE_SESSIONS) {
        socket.write('HTTP/1.1 503 Service Unavailable\r\n\r\n');
        socket.destroy();
        return;
      }

      wss.handleUpgrade(req, socket, head, (ws) => {
        wss.emit('connection', ws, req);
      });
    } catch {
      socket.destroy();
    }
  });

  wss.on('connection', (clientWs: WsSocket) => {
    activeLiveSessions += 1;
    let liveSession: Awaited<ReturnType<typeof liveAi.live.connect>> | null = null;
    let closed = false;
    let limitTimer: NodeJS.Timeout | null = null;
    let warn120Timer: NodeJS.Timeout | null = null;
    let warn30Timer: NodeJS.Timeout | null = null;
    let idleTimer: NodeJS.Timeout | null = null;
    let currentCoachOpts: {
      coachName: string;
      coachPersona: string;
      scenarioTitle: string;
      scenarioPrompt: string;
      missionGoal: string;
      cefrLevel: string;
      studentName?: string;
    } | null = null;
    let currentInputTurn = '';
    let currentOutputTurn = '';
    let connecting = false;
    let startTimeMs = 0;

    const sendJson = (payload: Record<string, unknown>) => {
      if (clientWs.readyState === clientWs.OPEN) {
        clientWs.send(JSON.stringify(payload));
      }
    };

    const clearTimers = () => {
      if (limitTimer) clearTimeout(limitTimer);
      if (warn120Timer) clearTimeout(warn120Timer);
      if (warn30Timer) clearTimeout(warn30Timer);
      if (idleTimer) clearTimeout(idleTimer);
      limitTimer = null;
      warn120Timer = null;
      warn30Timer = null;
      idleTimer = null;
    };

    const cleanup = (closeClient = false) => {
      if (closed) return;
      closed = true;
      activeLiveSessions = Math.max(0, activeLiveSessions - 1);
      clearTimers();
      if (liveSession) {
        try {
          liveSession.close();
        } catch {
          // ignore close errors
        }
        liveSession = null;
      }
      if (closeClient && clientWs.readyState === clientWs.OPEN) {
        try {
          clientWs.close();
        } catch {
          // ignore
        }
      }
    };

    const resetIdleTimer = () => {
      if (idleTimer) clearTimeout(idleTimer);
      idleTimer = setTimeout(() => {
        sendJson({ type: 'error', message: 'Session paused after inactivity. Start again anytime!' });
        cleanup(true);
      }, 1000 * 60 * 5); // 5 min inactivity guard
    };

    resetIdleTimer();

    clientWs.on('message', async (rawData: RawData) => {
      if (closed) return;
      let msg: Record<string, unknown>;
      try {
        msg = JSON.parse(rawData.toString()) as Record<string, unknown>;
      } catch {
        return;
      }

      const type = String(msg.type || '');

      if (type === 'start') {
        if (liveSession || connecting) return;
        if (!process.env.GEMINI_API_KEY) {
          sendJson({
            type: 'error',
            message: 'GEMINI_API_KEY is not configured on the server. Please add it in Settings > Secrets.',
          });
          cleanup(true);
          return;
        }

        connecting = true;
        const coachName = sanitizeString(msg.coachName, 40) || 'Elena';
        const coachPersona =
          sanitizeString(msg.coachPersona, 400) ||
          'Warm, natural American English teacher.';
        const scenarioTitle = sanitizeString(msg.scenarioTitle, 120) || 'Open Conversation';
        const scenarioPrompt =
          sanitizeString(msg.scenarioPrompt, 500) || 'Have a realistic natural conversation.';
        const missionGoal =
          sanitizeString(msg.missionGoal, 240) || 'Practice speaking naturally and answer follow-up questions.';
        const rawLevel = sanitizeString(msg.cefrLevel, 4).toUpperCase();
        const cefrLevel = ALLOWED_CEFR.has(rawLevel) ? rawLevel : 'B1';
        const studentName = sanitizeString(msg.studentName, 40) || undefined;
        const requestedVoice = sanitizeString(msg.voice, 24) || 'Kore';
        const voiceName = ALLOWED_VOICES.has(requestedVoice) ? requestedVoice : 'Kore';
        const maxAllowed = Math.max(
          60,
          Math.min(1800, Number(msg.maxLimitSeconds ?? MAX_DAILY_SPEAKING_SECONDS))
        );
        const remainingSeconds = Math.max(
          15,
          Math.min(maxAllowed, Math.floor(Number(msg.remainingSeconds ?? MAX_DAILY_SPEAKING_SECONDS)))
        );

        currentCoachOpts = {
          coachName,
          coachPersona,
          scenarioTitle,
          scenarioPrompt,
          missionGoal,
          cefrLevel,
          studentName,
        };

        const systemInstruction = buildTeacherSystemInstruction(currentCoachOpts);

        try {
          const session = await liveAi.live.connect({
            model: 'gemini-4-live',
            config: {
              responseModalities: [Modality.AUDIO],
              speechConfig: {
                voiceConfig: {
                  prebuiltVoiceConfig: { voiceName },
                },
              },
              inputAudioTranscription: {},
              outputAudioTranscription: {},
              systemInstruction,
            },
            callbacks: {
              onmessage: (serverMsg: LiveServerMessage) => {
                if (closed) return;
                const content = serverMsg.serverContent;

                // Stream 24kHz PCM audio chunks back to browser immediately
                for (const part of content?.modelTurn?.parts ?? []) {
                  if (part.inlineData?.data) {
                    sendJson({ type: 'audio', audio: part.inlineData.data });
                  }
                }

                // Live transcription of student speech
                if (content?.inputTranscription?.text) {
                  const chunk = content.inputTranscription.text;
                  currentInputTurn += chunk;
                  sendJson({
                    type: 'input_transcript',
                    delta: chunk,
                    text: currentInputTurn.trim(),
                  });
                }

                // Live transcription of teacher speech
                if (content?.outputTranscription?.text) {
                  const chunk = content.outputTranscription.text;
                  currentOutputTurn += chunk;
                  sendJson({
                    type: 'output_transcript',
                    delta: chunk,
                    text: currentOutputTurn.trim(),
                  });
                }

                // Natural barge-in interruption signal
                if (content?.interrupted) {
                  sendJson({
                    type: 'interrupted',
                    partialOutput: currentOutputTurn.trim(),
                  });
                  currentOutputTurn = '';
                }

                // Complete turn boundaries for transcript committing & background analysis
                if (content?.turnComplete) {
                  sendJson({
                    type: 'turn_complete',
                    inputText: currentInputTurn.trim(),
                    outputText: currentOutputTurn.trim(),
                  });
                  currentInputTurn = '';
                  currentOutputTurn = '';
                }
              },
              onerror: (err: ErrorEvent) => {
                if (closed) return;
                console.error('Gemini Live error:', err?.message || err);
                sendJson({
                  type: 'error',
                  message: 'Voice connection interrupted. Please try reconnecting.',
                });
              },
              onclose: (event: CloseEvent) => {
                if (closed) return;
                const reason = event?.reason ? ` (${event.reason})` : '';
                if (event?.code && event.code !== 1000) {
                  sendJson({
                    type: 'error',
                    message: `Live voice session ended unexpectedly${reason}.`,
                  });
                } else {
                  sendJson({ type: 'closed' });
                }
                cleanup(true);
              },
            },
          });

          if (closed) {
            try {
              session.close();
            } catch {
              // ignore
            }
            return;
          }

          liveSession = session;
          connecting = false;
          startTimeMs = Date.now();

          // Schedule strict server-side daily speaking limit enforcement
          if (remainingSeconds > 120) {
            warn120Timer = setTimeout(() => {
              sendJson({ type: 'limit_warning', remainingSeconds: 120 });
            }, (remainingSeconds - 120) * 1000);
          }
          if (remainingSeconds > 30) {
            warn30Timer = setTimeout(() => {
              sendJson({ type: 'limit_warning', remainingSeconds: 30 });
            }, (remainingSeconds - 30) * 1000);
          }
          limitTimer = setTimeout(() => {
            sendJson({
              type: 'limit_reached',
              elapsedSeconds: Math.round((Date.now() - startTimeMs) / 1000),
            });
            cleanup(true);
          }, remainingSeconds * 1000);

          sendJson({ type: 'ready', remainingSeconds, model: 'gemini-4-live' });

          // Ask the teacher to open the conversation warmly in natural American English voice
          const openingLine = sanitizeString(msg.openingLine, 300);
          const introPrompt = openingLine
            ? `Begin the live speaking session now with a warm, natural greeting adapted to CEFR ${cefrLevel}. You can open naturally with something like: "${openingLine}"`
            : `Begin the live speaking session now with a warm, natural greeting and one easy opening question adapted to CEFR ${cefrLevel}.`;
          session.sendRealtimeInput({ text: introPrompt });
        } catch (err) {
          connecting = false;
          const info = extractGeminiError(err);
          sendJson({ type: 'error', message: info.message });
          cleanup(true);
        }
        return;
      }

      if (type === 'audio' && liveSession && typeof msg.audio === 'string' && msg.audio.length > 0) {
        resetIdleTimer();
        try {
          liveSession.sendRealtimeInput({
            audio: { data: msg.audio, mimeType: 'audio/pcm;rate=16000' },
          });
        } catch {
          // ignore transient send errors on closing socket
        }
        return;
      }

      if (type === 'text' && liveSession && typeof msg.text === 'string') {
        const cleanText = sanitizeString(msg.text, 800);
        if (cleanText) {
          resetIdleTimer();
          currentInputTurn = cleanText;
          sendJson({ type: 'input_transcript', delta: cleanText, text: cleanText });
          try {
            liveSession.sendRealtimeInput({ text: cleanText });
          } catch {
            // ignore
          }
        }
        return;
      }

      if (type === 'context_update' && liveSession && currentCoachOpts) {
        const rawLevel = sanitizeString(msg.cefrLevel, 4).toUpperCase();
        if (ALLOWED_CEFR.has(rawLevel)) {
          currentCoachOpts = { ...currentCoachOpts, cefrLevel: rawLevel };
          const updatedInstruction = buildTeacherSystemInstruction(currentCoachOpts);
          try {
            liveSession.sendContextUpdate({ systemInstruction: updatedInstruction });
            sendJson({ type: 'level_updated', cefrLevel: rawLevel });
          } catch (err) {
            console.warn('Live context update failed:', err);
          }
        }
        return;
      }

      if (type === 'end') {
        sendJson({
          type: 'closed',
          elapsedSeconds: startTimeMs ? Math.round((Date.now() - startTimeMs) / 1000) : 0,
        });
        cleanup(true);
      }
    });

    clientWs.on('close', () => cleanup(false));
    clientWs.on('error', () => cleanup(false));
  });
}

// Mount Vite in dev or static dist in production
async function startServer() {
  if (!isProduction) {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distPath = path.resolve(__dirname, 'dist');
    app.use(express.static(distPath));
    app.get('*', (_req: Request, res: Response) => {
      res.sendFile(path.join(distPath, 'index.html'));
    });
  }

  const httpServer = createServer(app);
  attachLiveCoachWebSocket(httpServer);

  httpServer.listen(PORT, '0.0.0.0', () => {
    console.log(`Fluentra server running on http://localhost:${PORT} (Live API WS at /api/live-coach)`);
  });
}

startServer().catch((err) => {
  console.error('Failed to start Fluentra server:', err);
  process.exit(1);
});
