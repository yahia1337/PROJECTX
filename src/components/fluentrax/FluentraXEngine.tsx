import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  ArrowRight,
  Clock,
  Download,
  FileText,
  Keyboard,
  MessageSquare,
  Mic,
  MicOff,
  NotebookPen,
  Play,
  RotateCcw,
  Send,
  Square,
  Trash2,
  Volume2,
  VolumeX,
  X,
} from 'lucide-react';
import { authFetch } from '../../lib/authFetch';
import { downloadFluentraXPdf } from '../../lib/fluentraxPdf';
import {
  speakInterviewLine,
  stopInterviewVoice,
  unlockInterviewAudio,
} from '../../lib/interviewVoice';
import {
  FLUENTRAX_FOCUS_OPTIONS,
  FLUENTRAX_PERSONAS,
  deleteFluentraXReport,
  getFluentraXFocus,
  getFluentraXPersona,
  loadFluentraXHistory,
  normalizeFluentraXCefr,
  saveFluentraXReport,
  type FluentraXCefrLevel,
  type FluentraXFieldNotes,
  type FluentraXFocusId,
  type FluentraXPersona,
  type FluentraXPersonaId,
  type FluentraXReport,
  type FluentraXSessionConfig,
  type FluentraXTurn,
} from '../../lib/fluentraxTypes';
import { FluentraXReportView } from './FluentraXReportView';

interface FluentraXEngineProps {
  userId?: string;
  userName?: string;
  userCefrLevel?: string;
}

type Stage = 'setup' | 'live' | 'report';

const CEFR_OPTIONS: FluentraXCefrLevel[] = ['A2', 'B1', 'B2', 'C1', 'C2'];

function getSupportedAudioMimeType(): string {
  if (typeof MediaRecorder === 'undefined') return '';
  const candidates = ['audio/webm;codecs=opus', 'audio/webm', 'audio/mp4', 'audio/ogg'];
  for (const mime of candidates) {
    if (MediaRecorder.isTypeSupported?.(mime)) return mime;
  }
  return '';
}

function blobToBase64(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onloadend = () => {
      const result = typeof reader.result === 'string' ? reader.result : '';
      const base64 = result.includes(',') ? result.split(',')[1] : '';
      if (!base64) reject(new Error('Could not encode audio recording.'));
      else resolve(base64);
    };
    reader.onerror = () => reject(new Error('Could not read recorded audio.'));
    reader.readAsDataURL(blob);
  });
}

function formatTimer(seconds: number): string {
  const m = Math.floor(seconds / 60);
  const s = seconds % 60;
  return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
}

export function FluentraXEngine({ userId, userName, userCefrLevel }: FluentraXEngineProps) {
  const [stage, setStage] = useState<Stage>('setup');
  const [history, setHistory] = useState<FluentraXReport[]>(() => loadFluentraXHistory(userId));

  // Setup state
  const [candidateName, setCandidateName] = useState(userName || '');
  const [targetRole, setTargetRole] = useState('Product Manager');
  const [companyContext, setCompanyContext] = useState('a growing product team');
  const [focus, setFocus] = useState<FluentraXFocusId>('behavioral');
  const [personaId, setPersonaId] = useState<FluentraXPersonaId>('curious_hm');
  const [cefrLevel, setCefrLevel] = useState<FluentraXCefrLevel>(() => normalizeFluentraXCefr(userCefrLevel));
  const [backgroundNotes, setBackgroundNotes] = useState('');
  const [autoDownloadPdf, setAutoDownloadPdf] = useState(true);
  const [voiceEnabled, setVoiceEnabled] = useState(true);

  // Live session state
  const [activePersona, setActivePersona] = useState<FluentraXPersona>(() => getFluentraXPersona('curious_hm'));
  const [activeConfig, setActiveConfig] = useState<FluentraXSessionConfig | null>(null);
  const [turns, setTurns] = useState<FluentraXTurn[]>([]);
  const [reaction, setReaction] = useState('');
  const [currentQuestion, setCurrentQuestion] = useState('');
  const [activeThread, setActiveThread] = useState('');
  const [questionIntent, setQuestionIntent] = useState('');
  const [sessionSeconds, setSessionSeconds] = useState(0);
  const [notesDrawerOpen, setNotesDrawerOpen] = useState(false);

  // Input / Audio state
  const [inputMode, setInputMode] = useState<'voice' | 'text'>('voice');
  const [typedAnswer, setTypedAnswer] = useState('');
  const [isRecording, setIsRecording] = useState(false);
  const [recordingSec, setRecordingSec] = useState(0);
  const [isSpeaking, setIsSpeaking] = useState(false);
  const [autoplayBlocked, setAutoplayBlocked] = useState(false);
  const [busy, setBusy] = useState(false);
  const [busyLabel, setBusyLabel] = useState('');
  const [error, setError] = useState('');
  const [pendingRetry, setPendingRetry] = useState<{ blob?: Blob; mimeType?: string; text?: string } | null>(null);

  // Report state
  const [activeReport, setActiveReport] = useState<FluentraXReport | null>(null);

  const mediaRecorderRef = useRef<MediaRecorder | null>(null);
  const audioChunksRef = useRef<Blob[]>([]);
  const streamRef = useRef<MediaStream | null>(null);
  const abortRef = useRef<AbortController | null>(null);

  useEffect(() => {
    setHistory(loadFluentraXHistory(userId));
  }, [userId]);

  useEffect(() => {
    if (userName && !candidateName) setCandidateName(userName);
  }, [userName, candidateName]);

  useEffect(() => {
    if (stage === 'setup' && userCefrLevel) {
      setCefrLevel(normalizeFluentraXCefr(userCefrLevel));
    }
  }, [stage, userCefrLevel]);

  useEffect(() => {
    if (stage !== 'live') return;
    const id = window.setInterval(() => setSessionSeconds((s) => s + 1), 1000);
    return () => window.clearInterval(id);
  }, [stage]);

  useEffect(() => {
    if (!isRecording) {
      setRecordingSec(0);
      return;
    }
    const id = window.setInterval(() => setRecordingSec((s) => s + 1), 1000);
    return () => window.clearInterval(id);
  }, [isRecording]);

  // Smoothly scroll to top when moving between Setup, Live Interview, and Report
  useEffect(() => {
    if (typeof window !== 'undefined') {
      window.scrollTo({ top: 0, behavior: 'auto' });
    }
  }, [stage]);

  // Lock background scroll & support Escape dismiss on mobile Live Notes bottom sheet
  useEffect(() => {
    if (!notesDrawerOpen) return;
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setNotesDrawerOpen(false);
    };
    document.addEventListener('keydown', onKey);
    return () => {
      document.body.style.overflow = prevOverflow;
      document.removeEventListener('keydown', onKey);
    };
  }, [notesDrawerOpen]);

  const stopSpeech = useCallback(() => {
    stopInterviewVoice();
    setIsSpeaking(false);
  }, []);

  const stopMic = useCallback(() => {
    streamRef.current?.getTracks().forEach((t) => t.stop());
    streamRef.current = null;
  }, []);

  useEffect(() => {
    return () => {
      abortRef.current?.abort();
      stopMic();
      stopSpeech();
    };
  }, [stopMic, stopSpeech]);

  const speakLine = useCallback(
    async (text: string, persona: FluentraXPersona, force = false) => {
      if ((!force && !voiceEnabled) || !text.trim()) return;
      if (force) {
        unlockInterviewAudio();
        setAutoplayBlocked(false);
      }
      await speakInterviewLine({
        text,
        voice: persona.id === 'warm_founder' ? 'Puck' : 'Kore',
        style: `Spontaneous, warm, curious ${persona.role} thinking out loud with natural mid-sentence pauses and light fillers`,
        lang: persona.accentHint || 'en-US',
        pitch: persona.voicePitch,
        rate: persona.voiceRate,
        onStart: () => {
          setIsSpeaking(true);
          setAutoplayBlocked(false);
        },
        onEnd: () => setIsSpeaking(false),
        onAutoplayBlocked: () => {
          setIsSpeaking(false);
          setAutoplayBlocked(true);
        },
      });
    },
    [voiceEnabled]
  );

  // Aggregate live notes across every turn for the real-time Observation Notebook
  const liveTotals = useMemo(() => {
    const fillerMap = new Map<string, number>();
    let slipsCount = 0;
    let roboticCount = 0;
    let gapsCount = 0;
    for (const t of turns) {
      for (const f of t.fieldNotes.fillersFound) {
        const key = f.word.toLowerCase();
        fillerMap.set(key, (fillerMap.get(key) || 0) + f.count);
      }
      slipsCount += t.fieldNotes.grammarAndPhrasingSlips.length;
      roboticCount += t.fieldNotes.roboticAlerts.length;
      gapsCount += t.fieldNotes.missedDetails.length;
    }
    const fillers = Array.from(fillerMap.entries()).sort((a, b) => b[1] - a[1]);
    return { fillers, slipsCount, roboticCount, gapsCount };
  }, [turns]);

  const handleStartSession = async () => {
    unlockInterviewAudio();
    setAutoplayBlocked(false);
    const role = targetRole.trim() || 'General Professional Role';
    const cfg: FluentraXSessionConfig = {
      candidateName: candidateName.trim() || userName || 'Candidate',
      targetRole: role,
      companyContext: companyContext.trim() || 'a fast-moving modern team',
      focus,
      personaId,
      cefrLevel,
      backgroundNotes: backgroundNotes.trim(),
    };
    const persona = getFluentraXPersona(personaId);

    stopSpeech();
    abortRef.current?.abort();
    const controller = new AbortController();
    abortRef.current = controller;

    setBusy(true);
    setBusyLabel(`Preparing ${persona.name}'s opening question…`);
    setError('');
    setPendingRetry(null);
    setTurns([]);
    setSessionSeconds(0);
    setTypedAnswer('');
    setActiveReport(null);
    setActiveConfig(cfg);
    setActivePersona(persona);

    try {
      const res = await authFetch('/api/fluentrax/start', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        signal: controller.signal,
        body: JSON.stringify(cfg),
      });
      const data = (await res.json().catch(() => ({}))) as Record<string, unknown>;
      if (!res.ok) {
        throw new Error(typeof data.error === 'string' ? data.error : 'Could not start FluentraX.');
      }
      const greeting = String(data.openingGreeting || '').trim();
      const firstQ = String(data.firstQuestion || '').trim();
      setReaction(greeting);
      setCurrentQuestion(firstQ);
      setActiveThread(String(data.activeThread || getFluentraXFocus(focus).label));
      setQuestionIntent(String(data.questionIntent || 'Opening context'));
      setStage('live');
      void speakLine(`${greeting} ${firstQ}`.trim(), persona);
    } catch (err) {
      if (!controller.signal.aborted) {
        setError(err instanceof Error ? err.message : 'Unable to start FluentraX right now.');
      }
    } finally {
      if (abortRef.current === controller) {
        abortRef.current = null;
        setBusy(false);
      }
    }
  };

  const generateFinalReport = useCallback(
    async (sessionTurns: FluentraXTurn[], cfg: FluentraXSessionConfig) => {
      if (!sessionTurns.length) {
        setStage('setup');
        return;
      }
      stopSpeech();
      stopMic();
      abortRef.current?.abort();
      const controller = new AbortController();
      abortRef.current = controller;

      setBusy(true);
      setBusyLabel('Compiling every detail into your PDF report…');
      setError('');

      try {
        const res = await authFetch('/api/fluentrax/report', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          signal: controller.signal,
          body: JSON.stringify({
            config: cfg,
            durationSeconds: sessionSeconds,
            turns: sessionTurns,
          }),
        });
        const data = (await res.json().catch(() => ({}))) as { report?: FluentraXReport; error?: string };
        if (!res.ok || !data.report) {
          throw new Error(data.error || 'Could not generate your detailed PDF dossier.');
        }
        const report = data.report;
        setActiveReport(report);
        setHistory(saveFluentraXReport(userId, report));
        setStage('report');
        if (autoDownloadPdf) {
          try {
            downloadFluentraXPdf(report);
          } catch {
            // User can still tap Download Detailed PDF on the report screen
          }
        }
      } catch (err) {
        if (!controller.signal.aborted) {
          setError(err instanceof Error ? err.message : 'Could not compile your report. Tap End & Generate PDF again.');
        }
      } finally {
        if (abortRef.current === controller) {
          abortRef.current = null;
          setBusy(false);
        }
      }
    },
    [autoDownloadPdf, sessionSeconds, stopMic, stopSpeech, userId]
  );

  const submitAnswer = async (payload: { blob?: Blob; mimeType?: string; text?: string }) => {
    if (!activeConfig || !currentQuestion) return;
    const trimmedText = payload.text?.trim() || '';
    if (!payload.blob && !trimmedText) {
      setError('Please speak or type your answer first.');
      return;
    }

    stopSpeech();
    unlockInterviewAudio();
    abortRef.current?.abort();
    const controller = new AbortController();
    abortRef.current = controller;

    setBusy(true);
    setBusyLabel(`${activePersona.name.split(' ')[0]} is listening and taking detailed notes…`);
    setError('');
    setPendingRetry(payload);

    try {
      let audioBase64: string | undefined;
      if (payload.blob) {
        audioBase64 = await blobToBase64(payload.blob);
        if (audioBase64.length > 5_400_000) {
          throw new Error('This answer is slightly too long for one turn. Try keeping each turn under 90 seconds.');
        }
      }

      const nextTurnIndex = turns.length + 1;
      const res = await authFetch('/api/fluentrax/turn', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        signal: controller.signal,
        body: JSON.stringify({
          config: activeConfig,
          turnIndex: nextTurnIndex,
          currentQuestion,
          activeThread,
          history: turns.map((t) => ({
            question: t.question,
            answer: t.answer,
            followedThread: t.followedThread,
          })),
          ...(audioBase64 ? { audioBase64, audioMimeType: payload.mimeType || 'audio/webm' } : {}),
          ...(trimmedText ? { answerText: trimmedText } : {}),
        }),
      });
      const data = (await res.json().catch(() => ({}))) as {
        transcript?: string;
        reaction?: string;
        nextQuestion?: string;
        followedThread?: string;
        questionIntent?: string;
        fieldNotes?: FluentraXFieldNotes;
        error?: string;
      };
      if (!res.ok) {
        throw new Error(data.error || 'Could not process your answer.');
      }

      const newTurn: FluentraXTurn = {
        turnIndex: nextTurnIndex,
        question: currentQuestion,
        answer: String(data.transcript || trimmedText || '(Voice response)').trim(),
        inputMode: payload.blob ? 'voice' : 'text',
        reaction: String(data.reaction || '').trim(),
        followedThread: String(data.followedThread || activeThread).trim(),
        questionIntent: String(data.questionIntent || '').trim(),
        fieldNotes: data.fieldNotes || {
          fillersFound: [],
          grammarAndPhrasingSlips: [],
          roboticAlerts: [],
          missedDetails: [],
          strongSignals: [],
          deliveryNotes: [],
          curiosityHook: '',
          vocabularyUpgrades: [],
        },
        answeredAt: Date.now(),
      };

      setTurns((prev) => [...prev, newTurn]);
      setTypedAnswer('');
      setPendingRetry(null);
      setReaction(newTurn.reaction);
      const nextQ = String(data.nextQuestion || '').trim();
      setCurrentQuestion(nextQ);
      setActiveThread(newTurn.followedThread);
      setQuestionIntent(newTurn.questionIntent);

      if (nextQ) {
        void speakLine(`${newTurn.reaction} ${nextQ}`.trim(), activePersona);
      }
    } catch (err) {
      if (!controller.signal.aborted) {
        setError(err instanceof Error ? err.message : 'Something went wrong. Tap Retry to send again.');
      }
    } finally {
      if (abortRef.current === controller) {
        abortRef.current = null;
        setBusy(false);
      }
    }
  };

  const startRecording = async () => {
    stopSpeech();
    setError('');
    setPendingRetry(null);
    audioChunksRef.current = [];
    if (!navigator.mediaDevices?.getUserMedia) {
      setError('Microphone recording is unavailable in this browser. Switch to Type mode.');
      setInputMode('text');
      return;
    }
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      streamRef.current = stream;
      const preferred = getSupportedAudioMimeType();
      const recorder = preferred
        ? new MediaRecorder(stream, { mimeType: preferred, audioBitsPerSecond: 32_000 })
        : new MediaRecorder(stream);
      const actualMime = (recorder.mimeType || preferred || 'audio/webm').split(';')[0];
      mediaRecorderRef.current = recorder;

      recorder.ondataavailable = (e) => {
        if (e.data.size > 0) audioChunksRef.current.push(e.data);
      };
      recorder.onstop = () => {
        stopMic();
        const blob = new Blob(audioChunksRef.current, { type: actualMime });
        if (blob.size < 400) {
          setError('Recording was too short. Hold a clear sentence and stop when done.');
          return;
        }
        void submitAnswer({ blob, mimeType: actualMime });
      };
      recorder.start();
      setIsRecording(true);
    } catch {
      setError('Allow microphone access for voice answers, or switch to Type mode.');
      setIsRecording(false);
      stopMic();
    }
  };

  const stopRecording = () => {
    unlockInterviewAudio();
    if (mediaRecorderRef.current && isRecording) {
      mediaRecorderRef.current.stop();
      setIsRecording(false);
    }
  };

  const handleEndInterview = () => {
    if (isRecording) {
      mediaRecorderRef.current?.stop();
      setIsRecording(false);
    }
    stopMic();
    stopSpeech();
    if (turns.length > 0 && activeConfig) {
      void generateFinalReport(turns, activeConfig);
    } else {
      abortRef.current?.abort();
      setBusy(false);
      setStage('setup');
    }
  };

  // ---------------- REPORT VIEW ----------------
  if (stage === 'report' && activeReport) {
    return (
      <FluentraXReportView
        report={activeReport}
        onBackToSetup={() => {
          stopSpeech();
          setStage('setup');
        }}
        onPracticeAgain={() => {
          stopSpeech();
          setStage('setup');
        }}
      />
    );
  }

  // ---------------- LIVE INTERVIEW ROOM ----------------
  if (stage === 'live' && activeConfig) {
    const latestTurn = turns[turns.length - 1];
    const spokenLine = `${reaction} ${currentQuestion}`.trim();

    const liveNotesPanel = (
      <aside className="rounded-2xl bg-[#0b1026] border border-slate-800/80 p-4 sm:p-5 space-y-4">
        <div className="flex items-center justify-between gap-2 pb-3 border-b border-slate-800/80">
          <div>
            <h3 className="text-sm font-bold text-white flex items-center gap-2">
              <NotebookPen className="w-4 h-4 text-sky-300" />
              <span>Live interviewer notes</span>
            </h3>
            <p className="text-[11px] text-slate-400 mt-0.5">
              Saved silently for your end-of-session PDF
            </p>
          </div>
          <button
            type="button"
            onClick={() => setNotesDrawerOpen(false)}
            className="fluentra-tap lg:hidden min-w-[44px] min-h-[44px] flex items-center justify-center rounded-xl text-slate-400 hover:text-white hover:bg-white/5"
            aria-label="Close live notes"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Running tiny-detail counters */}
        <div className="grid grid-cols-3 gap-2 text-center">
          <div className="rounded-lg bg-[#060918] border border-slate-800/80 py-2 px-1">
            <p className="font-mono text-base font-bold text-amber-300 tabular-nums">
              {liveTotals.fillers.reduce((sum, [, c]) => sum + c, 0)}
            </p>
            <p className="text-[10px] text-slate-400">Fillers</p>
          </div>
          <div className="rounded-lg bg-[#060918] border border-slate-800/80 py-2 px-1">
            <p className="font-mono text-base font-bold text-sky-300 tabular-nums">
              {liveTotals.slipsCount}
            </p>
            <p className="text-[10px] text-slate-400">Slips</p>
          </div>
          <div className="rounded-lg bg-[#060918] border border-slate-800/80 py-2 px-1">
            <p className="font-mono text-base font-bold text-rose-300 tabular-nums">
              {liveTotals.roboticCount}
            </p>
            <p className="text-[10px] text-slate-400">Robotic</p>
          </div>
        </div>

        {turns.length === 0 ? (
          <p className="text-xs text-slate-400 leading-relaxed">
            Once you answer the first question, FluentraX will quietly log filler words, phrasing slips, robotic sentences, missed details, and curiosity hooks right here — then compile everything into a downloadable PDF when you end.
          </p>
        ) : (
          <div className="space-y-4 max-h-[520px] overflow-y-auto pr-1 text-xs">
            {latestTurn?.fieldNotes.curiosityHook && (
              <div className="space-y-1">
                <p className="text-[11px] font-semibold text-sky-300">Following curiosity hook</p>
                <p className="text-slate-200 leading-relaxed">{latestTurn.fieldNotes.curiosityHook}</p>
              </div>
            )}

            {liveTotals.fillers.length > 0 && (
              <div className="space-y-1 pt-2 border-t border-slate-800/70">
                <p className="text-[11px] font-semibold text-amber-300">Fillers spotted so far</p>
                <p className="text-slate-300 leading-relaxed tabular-nums">
                  {liveTotals.fillers.map(([w, c]) => `"${w}" ×${c}`).join(' · ')}
                </p>
              </div>
            )}

            <div className="space-y-3 pt-2 border-t border-slate-800/70">
              <p className="text-[11px] font-semibold text-slate-400">Per-turn field log</p>
              {[...turns].reverse().map((t) => {
                const n = t.fieldNotes;
                const detailCount =
                  n.grammarAndPhrasingSlips.length +
                  n.roboticAlerts.length +
                  n.missedDetails.length +
                  n.deliveryNotes.length;
                return (
                  <div key={t.turnIndex} className="space-y-1.5 pb-3 border-b border-slate-800/60 last:border-b-0">
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-mono text-[11px] text-white tabular-nums">Turn {t.turnIndex}</span>
                      <span className="text-[11px] text-slate-500 tabular-nums">{detailCount} notes</span>
                    </div>
                    {n.roboticAlerts.map((r, i) => (
                      <p key={`r-${i}`} className="text-rose-200 leading-relaxed">
                        Robotic: &ldquo;{r.quote}&rdquo;
                      </p>
                    ))}
                    {n.grammarAndPhrasingSlips.map((g, i) => (
                      <p key={`g-${i}`} className="text-slate-300 leading-relaxed">
                        Fix: &ldquo;{g.quote}&rdquo; → &ldquo;{g.fix}&rdquo;
                      </p>
                    ))}
                    {n.missedDetails.map((m, i) => (
                      <p key={`m-${i}`} className="text-amber-200/90 leading-relaxed">
                        Gap: {m}
                      </p>
                    ))}
                    {n.deliveryNotes.slice(0, 2).map((d, i) => (
                      <p key={`d-${i}`} className="text-slate-400 leading-relaxed">
                        Delivery: {d}
                      </p>
                    ))}
                    {detailCount === 0 && (
                      <p className="text-emerald-300">Clean, natural, and grounded answer.</p>
                    )}
                  </div>
                );
              })}
            </div>
          </div>
        )}
      </aside>
    );

    return (
      <div className="max-w-6xl mx-auto space-y-4 fluentra-view-enter">
        {/* Session Header Bar */}
        <div className="rounded-2xl bg-[#0b1026] border border-slate-800/80 px-4 py-3 flex flex-wrap items-center justify-between gap-3">
          <div className="min-w-0">
            <p className="text-sm font-bold text-white truncate">
              FluentraX · {activeConfig.targetRole}
            </p>
            <p className="text-xs text-slate-400 flex items-center gap-2 tabular-nums">
              <Clock className="w-3.5 h-3.5" />
              <span>{formatTimer(sessionSeconds)}</span>
              <span>·</span>
              <span>Turn {turns.length + 1}</span>
              <span>·</span>
              <span className="truncate">{activeThread}</span>
            </p>
          </div>

          <div className="flex items-center gap-2 w-full sm:w-auto justify-end">
            <button
              type="button"
              onClick={() => setNotesDrawerOpen(true)}
              className="fluentra-tap lg:hidden min-h-[44px] px-3.5 rounded-xl bg-white/5 border border-slate-700/80 text-xs font-medium text-slate-200 inline-flex items-center gap-1.5"
            >
              <NotebookPen className="w-3.5 h-3.5 text-sky-300" />
              <span className="tabular-nums">Notes ({liveTotals.slipsCount + liveTotals.roboticCount + liveTotals.gapsCount})</span>
            </button>
            <button
              type="button"
              onClick={() => {
                const next = !voiceEnabled;
                setVoiceEnabled(next);
                if (next) {
                  unlockInterviewAudio();
                  setAutoplayBlocked(false);
                } else {
                  stopSpeech();
                }
              }}
              aria-label={voiceEnabled ? 'Mute interviewer voice' : 'Unmute interviewer voice'}
              className="fluentra-tap min-w-[44px] min-h-[44px] rounded-xl bg-white/5 hover:bg-white/10 border border-slate-700/80 text-slate-200 flex items-center justify-center"
            >
              {voiceEnabled ? <Volume2 className="w-4 h-4 text-sky-300" /> : <VolumeX className="w-4 h-4 text-slate-500" />}
            </button>
            <button
              type="button"
              disabled={busy}
              onClick={handleEndInterview}
              className="fluentra-tap flex-1 sm:flex-initial min-h-[44px] px-4 rounded-xl bg-sky-500 hover:bg-sky-400 disabled:opacity-50 text-slate-950 text-xs font-semibold inline-flex items-center justify-center gap-1.5 whitespace-nowrap"
            >
              <Download className="w-3.5 h-3.5" />
              <span>{turns.length > 0 ? 'End & Build PDF' : 'Exit'}</span>
            </button>
          </div>
        </div>

        {/* Two-Zone Sandbox Layout */}
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
          {/* Main Stage */}
          <div className="lg:col-span-8 space-y-4">
            <section className="rounded-2xl bg-[#0b1026] border border-slate-800/80 p-5 sm:p-6 space-y-5">
              {/* Interviewer Identity */}
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pb-4 border-b border-slate-800/80">
                <div className="flex items-center gap-3 min-w-0">
                  <div className={`w-11 h-11 rounded-xl border flex items-center justify-center font-display text-sm font-bold shrink-0 ${activePersona.accentClass}`}>
                    {activePersona.initials}
                  </div>
                  <div className="min-w-0">
                    <p className="text-sm font-bold text-white truncate">{activePersona.name}</p>
                    <p className="text-xs text-slate-400 truncate">
                      {activePersona.role} · {activePersona.styleLabel}
                    </p>
                  </div>
                </div>
                {currentQuestion && (
                  <button
                    type="button"
                    onClick={() => void speakLine(spokenLine, activePersona, true)}
                    className="fluentra-tap min-h-[44px] px-4 rounded-xl bg-white/5 hover:bg-white/10 border border-slate-700/80 text-xs font-medium text-slate-200 inline-flex items-center justify-center gap-1.5 shrink-0"
                  >
                    {isSpeaking ? <Square className="w-3.5 h-3.5 text-sky-300" /> : <Play className="w-3.5 h-3.5 text-sky-300" />}
                    <span>{isSpeaking ? 'Replay' : 'Listen'}</span>
                  </button>
                )}
              </div>

              {/* Active Reaction + Question */}
              <div className="space-y-3">
                {reaction && (
                  <p className="text-sm text-slate-300 leading-relaxed">{reaction}</p>
                )}
                {currentQuestion && (
                  <div className="rounded-xl bg-[#060918] border border-slate-800 p-4 sm:p-5 space-y-2">
                    <p className="text-[11px] font-medium text-sky-300">
                      {questionIntent || 'Spontaneous follow-up'}
                    </p>
                    <p className="font-display text-lg sm:text-xl font-semibold text-white leading-snug text-balance">
                      &ldquo;{currentQuestion}&rdquo;
                    </p>
                    {autoplayBlocked && voiceEnabled && (
                      <button
                        type="button"
                        onClick={() => void speakLine(spokenLine, activePersona, true)}
                        className="fluentra-tap mt-2 min-h-[40px] px-3.5 rounded-xl bg-sky-500/15 border border-sky-500/40 text-sky-200 text-xs font-semibold inline-flex items-center gap-1.5"
                      >
                        <Volume2 className="w-3.5 h-3.5" />
                        <span>Tap to hear question (browser paused auto-play)</span>
                      </button>
                    )}
                  </div>
                )}
              </div>

              {error && (
                <div className="rounded-xl bg-rose-500/10 border border-rose-500/30 p-3.5 text-xs text-rose-200 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                  <div className="flex items-center gap-2">
                    <AlertCircle className="w-4 h-4 text-rose-400 shrink-0" />
                    <span>{error}</span>
                  </div>
                  {pendingRetry && !busy && (
                    <button
                      type="button"
                      onClick={() => void submitAnswer(pendingRetry)}
                      className="min-h-[36px] px-3 rounded-lg bg-white/10 hover:bg-white/15 text-white font-semibold inline-flex items-center gap-1.5 shrink-0"
                    >
                      <RotateCcw className="w-3.5 h-3.5" />
                      <span>Retry</span>
                    </button>
                  )}
                </div>
              )}

              {busy ? (
                <div className="rounded-xl bg-[#060918] border border-slate-800 p-6 text-center space-y-2.5">
                  <div className="w-7 h-7 rounded-full border-2 border-slate-700 border-t-sky-400 animate-spin mx-auto" />
                  <p className="text-sm font-medium text-white">{busyLabel}</p>
                </div>
              ) : (
                <div className="pt-3 border-t border-slate-800/80 space-y-3">
                  <div className="flex flex-wrap items-center justify-between gap-3">
                    <div className="inline-flex items-center gap-1 p-1 rounded-xl bg-[#060918] border border-slate-800">
                      <button
                        type="button"
                        onClick={() => setInputMode('voice')}
                        className={`fluentra-tap min-h-[44px] sm:min-h-[38px] px-3.5 rounded-lg text-xs font-semibold inline-flex items-center gap-1.5 ${
                          inputMode === 'voice' ? 'bg-sky-500 text-slate-950' : 'text-slate-400 hover:text-white'
                        }`}
                      >
                        <Mic className="w-3.5 h-3.5" />
                        <span>Speak</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => setInputMode('text')}
                        className={`fluentra-tap min-h-[44px] sm:min-h-[38px] px-3.5 rounded-lg text-xs font-semibold inline-flex items-center gap-1.5 ${
                          inputMode === 'text' ? 'bg-sky-500 text-slate-950' : 'text-slate-400 hover:text-white'
                        }`}
                      >
                        <Keyboard className="w-3.5 h-3.5" />
                        <span>Type</span>
                      </button>
                    </div>
                    <label className="inline-flex items-center gap-2 min-h-[44px] text-xs text-slate-400 cursor-pointer select-none">
                      <input
                        type="checkbox"
                        checked={autoDownloadPdf}
                        onChange={(e) => setAutoDownloadPdf(e.target.checked)}
                        className="w-4 h-4 accent-sky-500 rounded"
                      />
                      <span>Auto-download PDF when ending</span>
                    </label>
                  </div>

                  {inputMode === 'voice' ? (
                    <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pt-1">
                      <p className="text-xs text-slate-400 tabular-nums">
                        {isRecording
                          ? `Recording live · ${formatTimer(recordingSec)} — tap Stop & send when finished`
                          : 'Answer naturally in your own words. FluentraX hears fillers, tone, and pauses.'}
                      </p>
                      {!isRecording ? (
                        <button
                          type="button"
                          onClick={() => void startRecording()}
                          className="fluentra-tap w-full sm:w-auto min-h-[48px] px-6 rounded-xl bg-emerald-500 hover:bg-emerald-400 text-slate-950 text-sm font-semibold inline-flex items-center justify-center gap-2 whitespace-nowrap"
                        >
                          <Mic className="w-4 h-4" />
                          <span>Start answer</span>
                        </button>
                      ) : (
                        <button
                          type="button"
                          onClick={stopRecording}
                          className="fluentra-tap w-full sm:w-auto min-h-[48px] px-6 rounded-xl bg-rose-500 hover:bg-rose-400 text-white text-sm font-semibold inline-flex items-center justify-center gap-2 whitespace-nowrap ring-4 ring-rose-500/25"
                        >
                          <MicOff className="w-4 h-4" />
                          <span>Stop &amp; send</span>
                        </button>
                      )}
                    </div>
                  ) : (
                    <form
                      onSubmit={(e) => {
                        e.preventDefault();
                        void submitAnswer({ text: typedAnswer });
                      }}
                      className="space-y-2.5"
                    >
                      <textarea
                        rows={4}
                        value={typedAnswer}
                        onChange={(e) => setTypedAnswer(e.target.value)}
                        placeholder="Respond naturally — just as you would say it out loud…"
                        className="w-full rounded-xl bg-[#060918] border border-slate-700/80 px-3.5 py-2.5 text-sm text-white placeholder:text-slate-500 focus:outline-none focus:border-sky-500 resize-none"
                      />
                      <div className="flex justify-end">
                        <button
                          type="submit"
                          disabled={!typedAnswer.trim()}
                          className="min-h-[44px] px-5 rounded-xl bg-sky-500 hover:bg-sky-400 disabled:opacity-40 text-slate-950 text-sm font-semibold inline-flex items-center gap-2 transition-colors"
                        >
                          <Send className="w-4 h-4" />
                          <span>Send answer</span>
                        </button>
                      </div>
                    </form>
                  )}
                </div>
              )}
            </section>

            {/* Transcript so far */}
            {turns.length > 0 && (
              <section className="rounded-2xl bg-[#0b1026] border border-slate-800/80 p-5 space-y-3">
                <h3 className="text-xs font-semibold text-slate-300 flex items-center gap-2">
                  <MessageSquare className="w-3.5 h-3.5 text-sky-300" />
                  <span>Conversation transcript ({turns.length})</span>
                </h3>
                <div className="divide-y divide-slate-800/70 max-h-80 overflow-y-auto pr-1 text-xs">
                  {turns.map((t) => (
                    <div key={t.turnIndex} className="py-3 first:pt-0 last:pb-0 space-y-1.5">
                      <p className="text-slate-400">
                        <span className="font-semibold text-sky-300">Q{t.turnIndex}: </span>
                        {t.question}
                      </p>
                      <p className="text-slate-200 leading-relaxed">
                        <span className="font-semibold text-emerald-300">You: </span>
                        {t.answer}
                      </p>
                    </div>
                  ))}
                </div>
              </section>
            )}
          </div>

          {/* Desktop Live Notes Rail */}
          <div className="hidden lg:block lg:col-span-4 sticky top-20">{liveNotesPanel}</div>
        </div>

        {/* Mobile Notes Bottom Sheet */}
        {notesDrawerOpen && (
          <div
            role="dialog"
            aria-modal="true"
            aria-label="Live interviewer notes"
            className="fluentra-backdrop-in lg:hidden fixed inset-0 z-50 bg-[#040610]/75 backdrop-blur-sm flex items-end"
            onClick={() => setNotesDrawerOpen(false)}
          >
            <div
              className="fluentra-sheet-up w-full max-h-[84dvh] rounded-t-3xl bg-[#0b1026] border-t border-slate-700/80 overflow-hidden flex flex-col safe-pb shadow-2xl"
              onClick={(e) => e.stopPropagation()}
            >
              <div className="pt-2.5 pb-1 flex justify-center shrink-0">
                <span aria-hidden="true" className="w-10 h-1 rounded-full bg-slate-600/80" />
              </div>
              <div className="overflow-y-auto momentum-scroll p-1">
                {liveNotesPanel}
              </div>
            </div>
          </div>
        )}
      </div>
    );
  }

  // ---------------- SETUP VIEW ----------------
  return (
    <div className="max-w-6xl mx-auto space-y-5 sm:space-y-6 fluentra-view-enter">
      <header className="rounded-2xl bg-[#0b1026] border border-slate-800/80 p-5 sm:p-7 flex flex-col lg:flex-row lg:items-center justify-between gap-4 sm:gap-5">
        <div className="space-y-2 max-w-2xl">
          <p className="text-xs font-medium text-sky-300">FluentraX · Interview Question Navigation</p>
          <h2 className="font-display text-2xl sm:text-3xl font-bold text-white tracking-tight text-balance">
            Real curiosity. Zero robotic scripts. Every detail captured.
          </h2>
          <p className="text-sm text-slate-400 leading-relaxed">
            Have a spontaneous, crystal-clear interview where every follow-up follows what you actually said. When you end, FluentraX builds a detailed multi-page PDF with every filler word, phrasing slip, robotic habit, missed cue, and study drill noted for you.
          </p>
        </div>
        <button
          type="button"
          disabled={busy}
          onClick={() => void handleStartSession()}
          className="min-h-[48px] px-6 rounded-xl bg-sky-500 hover:bg-sky-400 disabled:opacity-50 text-slate-950 text-sm font-semibold inline-flex items-center justify-center gap-2 transition-colors shrink-0 whitespace-nowrap"
        >
          <span>{busy ? 'Starting session…' : 'Start FluentraX'}</span>
          {!busy && <ArrowRight className="w-4 h-4" />}
        </button>
      </header>

      {error && (
        <div className="rounded-xl bg-rose-500/10 border border-rose-500/30 p-4 text-xs text-rose-200 flex items-center gap-2">
          <AlertCircle className="w-4 h-4 text-rose-400 shrink-0" />
          <span>{error}</span>
        </div>
      )}

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
        {/* Configuration Deck */}
        <div className="lg:col-span-8 space-y-5">
          <section className="rounded-2xl bg-[#0b1026] border border-slate-800/80 p-5 sm:p-6 space-y-4">
            <h3 className="font-display text-base font-bold text-white">1. Interview context</h3>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div>
                <label className="block text-xs font-medium text-slate-300 mb-1.5">Your name</label>
                <input
                  type="text"
                  value={candidateName}
                  onChange={(e) => setCandidateName(e.target.value)}
                  placeholder="Maya Patel"
                  maxLength={60}
                  className="w-full min-h-[44px] px-3.5 rounded-xl bg-[#060918] border border-slate-700/80 text-sm text-white placeholder:text-slate-500 focus:outline-none focus:border-sky-500"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-300 mb-1.5">Target role</label>
                <input
                  type="text"
                  value={targetRole}
                  onChange={(e) => setTargetRole(e.target.value)}
                  placeholder="Software Engineer, Customer Success…"
                  maxLength={100}
                  className="w-full min-h-[44px] px-3.5 rounded-xl bg-[#060918] border border-slate-700/80 text-sm text-white placeholder:text-slate-500 focus:outline-none focus:border-sky-500"
                />
              </div>
              <div className="sm:col-span-2">
                <label className="block text-xs font-medium text-slate-300 mb-1.5">Company or team vibe</label>
                <input
                  type="text"
                  value={companyContext}
                  onChange={(e) => setCompanyContext(e.target.value)}
                  placeholder="e.g., B2B SaaS startup, global support hub, boutique agency"
                  maxLength={120}
                  className="w-full min-h-[44px] px-3.5 rounded-xl bg-[#060918] border border-slate-700/80 text-sm text-white placeholder:text-slate-500 focus:outline-none focus:border-sky-500"
                />
              </div>
              <div className="sm:col-span-2">
                <label className="block text-xs font-medium text-slate-300 mb-1.5">
                  Optional background or job description snippet
                </label>
                <textarea
                  rows={3}
                  value={backgroundNotes}
                  onChange={(e) => setBackgroundNotes(e.target.value)}
                  placeholder="Paste key responsibilities, a project you're proud of, or areas you want FluentraX to probe…"
                  maxLength={1200}
                  className="w-full px-3.5 py-2.5 rounded-xl bg-[#060918] border border-slate-700/80 text-sm text-white placeholder:text-slate-500 focus:outline-none focus:border-sky-500 resize-none"
                />
              </div>
            </div>
          </section>

          <section className="rounded-2xl bg-[#0b1026] border border-slate-800/80 p-5 sm:p-6 space-y-4">
            <h3 className="font-display text-base font-bold text-white">2. Choose focus &amp; interviewer</h3>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
              {FLUENTRAX_FOCUS_OPTIONS.map((opt) => {
                const selected = focus === opt.id;
                return (
                  <button
                    key={opt.id}
                    type="button"
                    onClick={() => setFocus(opt.id)}
                    className={`p-3.5 rounded-xl border text-left transition-colors ${
                      selected
                        ? 'bg-sky-500/15 border-sky-500/60 text-white'
                        : 'bg-[#060918] border-slate-800/80 text-slate-300 hover:border-slate-700'
                    }`}
                  >
                    <p className="text-sm font-semibold text-white">{opt.label}</p>
                    <p className="text-xs text-slate-400 mt-0.5 leading-relaxed">{opt.description}</p>
                  </button>
                );
              })}
            </div>

            <div className="pt-3 border-t border-slate-800/80 space-y-3">
              <p className="text-xs font-medium text-slate-300">Interviewer style</p>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                {FLUENTRAX_PERSONAS.map((p) => {
                  const selected = personaId === p.id;
                  return (
                    <button
                      key={p.id}
                      type="button"
                      onClick={() => setPersonaId(p.id)}
                      className={`p-3.5 rounded-xl border text-left transition-colors ${
                        selected
                          ? 'bg-sky-500/15 border-sky-500/60'
                          : 'bg-[#060918] border-slate-800/80 hover:border-slate-700'
                      }`}
                    >
                      <div className="flex items-center gap-2.5">
                        <span className={`w-8 h-8 rounded-lg border flex items-center justify-center font-display text-xs font-bold shrink-0 ${p.accentClass}`}>
                          {p.initials}
                        </span>
                        <div className="min-w-0">
                          <p className="text-sm font-semibold text-white truncate">{p.name}</p>
                          <p className="text-[11px] text-slate-400 truncate">{p.role} · {p.styleLabel}</p>
                        </div>
                      </div>
                      <p className="text-xs text-slate-400 mt-2 leading-relaxed">{p.description}</p>
                    </button>
                  );
                })}
              </div>
            </div>

            <div className="pt-3 border-t border-slate-800/80 flex flex-wrap items-center justify-between gap-4">
              <div className="space-y-2 min-w-0">
                <p className="text-xs font-medium text-slate-300">Clarity level (CEFR)</p>
                <div className="flex items-center gap-1.5 overflow-x-auto no-scrollbar snap-rail">
                  {CEFR_OPTIONS.map((lvl) => (
                    <button
                      key={lvl}
                      type="button"
                      onClick={() => setCefrLevel(lvl)}
                      className={`fluentra-tap min-w-[46px] min-h-[44px] rounded-xl border text-xs font-semibold shrink-0 ${
                        cefrLevel === lvl
                          ? 'bg-sky-500 border-sky-400 text-slate-950'
                          : 'bg-[#060918] border-slate-800 text-slate-300 hover:border-slate-600'
                      }`}
                    >
                      {lvl}
                    </button>
                  ))}
                </div>
              </div>
              <label className="inline-flex items-center gap-2.5 min-h-[44px] text-xs text-slate-300 cursor-pointer select-none">
                <input
                  type="checkbox"
                  checked={autoDownloadPdf}
                  onChange={(e) => setAutoDownloadPdf(e.target.checked)}
                  className="w-4 h-4 accent-sky-500 rounded shrink-0"
                />
                <span>Auto-download detailed PDF when interview ends</span>
              </label>
            </div>
            <button
              type="button"
              disabled={busy}
              onClick={() => void handleStartSession()}
              className="fluentra-tap sm:hidden w-full min-h-[48px] px-6 rounded-xl bg-sky-500 hover:bg-sky-400 disabled:opacity-50 text-slate-950 text-sm font-semibold inline-flex items-center justify-center gap-2"
            >
              <span>{busy ? 'Starting session…' : 'Start FluentraX'}</span>
              {!busy && <ArrowRight className="w-4 h-4" />}
            </button>
          </section>
        </div>

        {/* Right Info & History Column */}
        <div className="lg:col-span-4 space-y-5">
          <section className="rounded-2xl bg-[#0b1026] border border-slate-800/80 p-5 space-y-3">
            <h3 className="font-display text-base font-bold text-white">What your PDF records</h3>
            <ul className="space-y-2 text-xs text-slate-300 leading-relaxed list-disc pl-4">
              <li>Every filler word counted and contextualized</li>
              <li>Exact robotic or rehearsed lines rewritten naturally</li>
              <li>Grammar, preposition, article, and phrasing slips</li>
              <li>Missed sub-questions and vague claims lacking evidence</li>
              <li>Tone, hedging, pacing, and listening cues</li>
              <li>Turn-by-turn breakdown plus prioritized study drills</li>
            </ul>
          </section>

          <section className="rounded-2xl bg-[#0b1026] border border-slate-800/80 p-5 space-y-3">
            <div className="flex items-center justify-between gap-2">
              <h3 className="font-display text-base font-bold text-white">Past dossiers</h3>
              <span className="text-[11px] text-slate-500">On this device</span>
            </div>
            {history.length === 0 ? (
              <p className="text-xs text-slate-400 leading-relaxed">
                Your completed FluentraX reports will stay here so you can reopen or re-export their PDF anytime.
              </p>
            ) : (
              <div className="divide-y divide-slate-800/70">
                {history.map((item) => (
                  <div key={item.id} className="py-2.5 first:pt-0 last:pb-0 flex items-center justify-between gap-2 min-h-[56px]">
                    <button
                      type="button"
                      onClick={() => {
                        setActiveReport(item);
                        setStage('report');
                      }}
                      className="fluentra-tap min-w-0 min-h-[44px] text-left flex-1 flex flex-col justify-center"
                    >
                      <p className="text-xs font-semibold text-white truncate">{item.targetRole}</p>
                      <p className="text-[11px] text-slate-400 tabular-nums mt-0.5">
                        {item.overallScore}% · {item.turnsCount} turns · {new Date(item.createdAt).toLocaleDateString()}
                      </p>
                    </button>
                    <button
                      type="button"
                      onClick={() => downloadFluentraXPdf(item)}
                      aria-label={`Download PDF for ${item.targetRole}`}
                      className="fluentra-tap min-w-[44px] min-h-[44px] rounded-xl bg-white/5 hover:bg-white/10 text-sky-300 flex items-center justify-center shrink-0"
                    >
                      <FileText className="w-4 h-4" />
                    </button>
                    <button
                      type="button"
                      onClick={() => setHistory(deleteFluentraXReport(userId, item.id))}
                      aria-label={`Delete report for ${item.targetRole}`}
                      className="fluentra-tap min-w-[44px] min-h-[44px] rounded-xl hover:bg-rose-500/15 text-slate-500 hover:text-rose-300 flex items-center justify-center shrink-0"
                    >
                      <Trash2 className="w-4 h-4" />
                    </button>
                  </div>
                ))}
              </div>
            )}
          </section>
        </div>
      </div>
    </div>
  );
}
