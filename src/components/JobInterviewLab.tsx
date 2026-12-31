import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  BookOpenCheck,
  Briefcase,
  CheckCircle2,
  Clock,
  Keyboard,
  MessageSquare,
  Mic,
  MicOff,
  PhoneCall,
  PhoneOff,
  RefreshCw,
  RotateCcw,
  Send,
  Sparkles,
  TrendingUp,
  Volume2,
  VolumeX,
  X,
} from 'lucide-react';
import { authFetch } from '../lib/authFetch';
import {
  speakInterviewLine,
  stopInterviewVoice,
  unlockInterviewAudio,
} from '../lib/interviewVoice';
import {
  HR_JOB_TRACKS,
  HR_MOOD_OPTIONS,
  UNEXPECTED_CURVEBALL_EXAMPLES,
  buildOpeningGreeting,
  getHrTrackById,
  loadHrHistory,
  normalizeHrCefr,
  pickRecruiter,
  saveHrHistoryItem,
  type HrCefrLevel,
  type HrConversationTurn,
  type HrJobTrackId,
  type HrRecruiterMood,
  type HrRecruiterPersona,
  type HrVerdictReport,
} from '../lib/hrPhoneInterview';

interface JobInterviewLabProps {
  userId?: string;
  userCefrLevel?: string;
  onNavigateTab?: (tab: string) => void;
}

type Stage = 'setup' | 'call' | 'verdict';

const CEFR_CHOICES: HrCefrLevel[] = ['A2', 'B1', 'B2', 'C1'];
const CALL_LENGTH_CHOICES = [
  { count: 4, label: '4 Qs', hint: 'Quick screen' },
  { count: 6, label: '6 Qs', hint: 'Standard call' },
  { count: 8, label: '8 Qs', hint: 'Full screen' },
];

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

function formatCallDuration(seconds: number): string {
  const m = Math.floor(seconds / 60);
  const s = seconds % 60;
  return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
}

export function JobInterviewLab({ userId, userCefrLevel, onNavigateTab }: JobInterviewLabProps) {
  const [stage, setStage] = useState<Stage>('setup');
  const [trackId, setTrackId] = useState<HrJobTrackId>('customer_service');
  const [cefrLevel, setCefrLevel] = useState<HrCefrLevel>(() => normalizeHrCefr(userCefrLevel));
  const [totalQuestions, setTotalQuestions] = useState<number>(6);
  const [moodPref, setMoodPref] = useState<HrRecruiterMood | 'random'>('random');

  const [history, setHistory] = useState<HrVerdictReport[]>(() => loadHrHistory(userId));
  const [recruiter, setRecruiter] = useState<HrRecruiterPersona | null>(null);
  const [isRinging, setIsRinging] = useState(false);
  const [callSeconds, setCallSeconds] = useState(0);
  const [voiceEnabled, setVoiceEnabled] = useState(true);
  const [isHrSpeaking, setIsHrSpeaking] = useState(false);
  const [autoplayBlocked, setAutoplayBlocked] = useState(false);

  const [turns, setTurns] = useState<HrConversationTurn[]>([]);
  const [currentGreeting, setCurrentGreeting] = useState('');
  const [currentQuestion, setCurrentQuestion] = useState('');
  const [isCurveball, setIsCurveball] = useState(false);

  const [inputMode, setInputMode] = useState<'voice' | 'text'>('voice');
  const [typedAnswer, setTypedAnswer] = useState('');
  const [isRecording, setIsRecording] = useState(false);
  const [recordingSec, setRecordingSec] = useState(0);
  const [pendingRetryPayload, setPendingRetryPayload] = useState<{
    blob?: Blob;
    mimeType?: string;
    text?: string;
  } | null>(null);

  const [busy, setBusy] = useState(false);
  const [busyLabel, setBusyLabel] = useState('');
  const [elapsedSec, setElapsedSec] = useState(0);
  const [error, setError] = useState('');

  const [verdict, setVerdict] = useState<HrVerdictReport | null>(null);
  const [expandedReviewIdx, setExpandedReviewIdx] = useState<number | null>(0);

  const mediaRecorderRef = useRef<MediaRecorder | null>(null);
  const audioChunksRef = useRef<Blob[]>([]);
  const streamRef = useRef<MediaStream | null>(null);
  const abortRef = useRef<AbortController | null>(null);
  const ringTimerRef = useRef<number | null>(null);
  const cancelledByUserRef = useRef(false);

  const activeTrack = useMemo(() => getHrTrackById(trackId), [trackId]);

  useEffect(() => {
    setHistory(loadHrHistory(userId));
  }, [userId]);

  useEffect(() => {
    if (stage === 'setup' && userCefrLevel) {
      setCefrLevel(normalizeHrCefr(userCefrLevel));
    }
  }, [userCefrLevel, stage]);

  const stopSpeech = useCallback(() => {
    stopInterviewVoice();
    setIsHrSpeaking(false);
  }, []);

  const speakLine = useCallback(
    (text: string, persona?: HrRecruiterPersona | null, force = false) => {
      if (!force && !voiceEnabled) return;
      if (!text.trim()) return;
      if (force) {
        unlockInterviewAudio();
        setAutoplayBlocked(false);
      }
      const target = persona || recruiter;
      const baseRate = cefrLevel === 'A2' ? 0.88 : cefrLevel === 'B1' ? 0.94 : 1.0;
      const rate = Math.max(0.8, Math.min(1.12, baseRate + (target?.voiceRateOffset ?? 0)));
      const pitch = target?.voicePitch ?? 1.0;
      const voice = pitch < 0.96 ? 'Puck' : 'Kore';

      void speakInterviewLine({
        text,
        voice,
        style: `Casual, genuinely curious ${target?.moodLabel || 'friendly'} recruiter chatting live on a phone call — relaxed natural pauses, warm reactions, never scripted or robotic`,
        lang: target?.accentHint || 'en-US',
        pitch,
        rate,
        onStart: () => {
          setIsHrSpeaking(true);
          setAutoplayBlocked(false);
        },
        onEnd: () => setIsHrSpeaking(false),
        onAutoplayBlocked: () => {
          setIsHrSpeaking(false);
          setAutoplayBlocked(true);
        },
      });
    },
    [voiceEnabled, recruiter, cefrLevel]
  );

  // Live call duration timer
  useEffect(() => {
    if (stage !== 'call' || isRinging) return;
    const id = window.setInterval(() => setCallSeconds((s) => s + 1), 1000);
    return () => window.clearInterval(id);
  }, [stage, isRinging]);

  // Live recording timer
  useEffect(() => {
    if (!isRecording) {
      setRecordingSec(0);
      return;
    }
    const id = window.setInterval(() => setRecordingSec((s) => s + 1), 1000);
    return () => window.clearInterval(id);
  }, [isRecording]);

  // Elapsed timer while waiting for AI response/verdict
  useEffect(() => {
    if (!busy) {
      setElapsedSec(0);
      return;
    }
    const id = window.setInterval(() => setElapsedSec((s) => s + 1), 1000);
    return () => window.clearInterval(id);
  }, [busy]);

  // Clean up mic, timers, speech, and in-flight requests on unmount
  useEffect(() => {
    return () => {
      if (ringTimerRef.current) window.clearTimeout(ringTimerRef.current);
      abortRef.current?.abort();
      streamRef.current?.getTracks().forEach((t) => t.stop());
      stopInterviewVoice();
    };
  }, []);

  const stopMicStream = () => {
    streamRef.current?.getTracks().forEach((t) => t.stop());
    streamRef.current = null;
  };

  const handleStartCall = () => {
    stopSpeech();
    unlockInterviewAudio();
    setAutoplayBlocked(false);
    setError('');
    setPendingRetryPayload(null);
    setTypedAnswer('');
    setTurns([]);
    setVerdict(null);
    setExpandedReviewIdx(0);
    setCallSeconds(0);
    setIsCurveball(false);

    const chosen = pickRecruiter(activeTrack, moodPref);
    const { greeting, question } = buildOpeningGreeting(chosen, activeTrack, cefrLevel);
    setRecruiter(chosen);
    setCurrentGreeting(greeting);
    setCurrentQuestion(question);
    setStage('call');
    setIsRinging(true);

    if (ringTimerRef.current) window.clearTimeout(ringTimerRef.current);
    ringTimerRef.current = window.setTimeout(() => {
      setIsRinging(false);
      speakLine(`${greeting} ${question}`, chosen);
    }, 1100);
  };

  const handleCancelBusy = () => {
    cancelledByUserRef.current = true;
    abortRef.current?.abort();
    abortRef.current = null;
    setBusy(false);
    setError('Request cancelled. You can retry without losing your answer.');
  };

  const generateVerdict = useCallback(
    async (allTurns: HrConversationTurn[], persona: HrRecruiterPersona) => {
      if (allTurns.length === 0) {
        setStage('setup');
        return;
      }

      abortRef.current?.abort();
      cancelledByUserRef.current = false;
      const controller = new AbortController();
      abortRef.current = controller;
      const timeoutId = window.setTimeout(() => controller.abort(), 28_000);

      setBusy(true);
      setBusyLabel('Reviewing your English & preparing HR decision…');
      setError('');
      stopSpeech();

      try {
        const res = await authFetch('/api/interview/verdict', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          signal: controller.signal,
          body: JSON.stringify({
            recruiterName: persona.name,
            companyName: activeTrack.companyName,
            roleTitle: activeTrack.roleTitle,
            cefrLevel,
            turns: allTurns.map((t) => ({ question: t.question, answer: t.answer })),
          }),
        });
        const data = (await res.json().catch(() => ({}))) as Record<string, unknown>;
        if (abortRef.current !== controller) return;
        if (!res.ok) {
          throw new Error(typeof data.error === 'string' ? data.error : 'Could not generate hiring verdict.');
        }

        const scoresRaw = (data.scores && typeof data.scores === 'object'
          ? data.scores
          : {}) as Record<string, unknown>;

        const decision: 'yes' | 'no' = data.decision === 'yes' ? 'yes' : 'no';
        const report: HrVerdictReport = {
          id: `hr_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
          createdAt: Date.now(),
          decision,
          headline:
            decision === 'yes'
              ? 'Great! You are ready to work.'
              : String(data.headline || 'Not quite yet — please keep practicing and try again!'),
          message: String(data.message || ''),
          overallScore: Number(data.overallScore ?? 0),
          scores: {
            englishProficiency: Number(scoresRaw.englishProficiency ?? 0),
            fluencyAndClarity: Number(scoresRaw.fluencyAndClarity ?? 0),
            confidenceAndTone: Number(scoresRaw.confidenceAndTone ?? 0),
            answerRelevance: Number(scoresRaw.answerRelevance ?? 0),
          },
          strengths: Array.isArray(data.strengths) ? data.strengths.map(String) : [],
          improvements: Array.isArray(data.improvements) ? data.improvements.map(String) : [],
          questionReviews: Array.isArray(data.questionReviews)
            ? (data.questionReviews as HrVerdictReport['questionReviews'])
            : [],
          trackLabel: activeTrack.shortLabel,
          recruiterName: persona.name,
          cefrLevel,
          questionCount: allTurns.length,
        };

        setVerdict(report);
        setTurns(allTurns);
        setHistory(saveHrHistoryItem(userId, report));
        setStage('verdict');
        speakLine(`${report.headline} ${report.message}`, persona);
      } catch (err) {
        if (abortRef.current !== controller) return;
        if (controller.signal.aborted) {
          setError(
            cancelledByUserRef.current
              ? 'Verdict cancelled. Tap Finish & Get Verdict to retry.'
              : 'Verdict took too long and timed out. Tap Finish & Get Verdict to retry.'
          );
        } else {
          setError(err instanceof Error ? err.message : 'Failed to prepare your HR verdict.');
        }
      } finally {
        window.clearTimeout(timeoutId);
        if (abortRef.current === controller) {
          abortRef.current = null;
          setBusy(false);
        }
      }
    },
    [activeTrack, cefrLevel, speakLine, stopSpeech, userId]
  );

  const submitAnswer = async (payload: { blob?: Blob; mimeType?: string; text?: string }) => {
    if (!recruiter || !currentQuestion) return;
    const trimmedText = payload.text?.trim() || '';
    if (!payload.blob && !trimmedText) {
      setError('Please record or type an answer before sending.');
      return;
    }

    abortRef.current?.abort();
    unlockInterviewAudio();
    cancelledByUserRef.current = false;
    const controller = new AbortController();
    abortRef.current = controller;
    const timeoutId = window.setTimeout(() => controller.abort(), 24_000);

    setBusy(true);
    setBusyLabel(`${recruiter.name.split(' ')[0]} is listening and thinking…`);
    setError('');
    setPendingRetryPayload(payload);
    stopSpeech();

    try {
      let audioBase64: string | undefined;
      if (payload.blob) {
        audioBase64 = await blobToBase64(payload.blob);
        if (audioBase64.length > 5_000_000) {
          throw new Error('This answer is too long for one turn. Try keeping each answer under 90 seconds.');
        }
      }
      if (abortRef.current !== controller) return;

      const questionIndex = turns.length + 1;
      const res = await authFetch('/api/interview/turn', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        signal: controller.signal,
        body: JSON.stringify({
          recruiterName: recruiter.name,
          companyName: activeTrack.companyName,
          roleTitle: activeTrack.roleTitle,
          recruiterMood: recruiter.mood,
          cefrLevel,
          questionIndex,
          totalQuestions,
          currentQuestion,
          history: turns.map((t) => ({ question: t.question, answer: t.answer })),
          ...(audioBase64 ? { audioBase64, audioMimeType: payload.mimeType || 'audio/webm' } : {}),
          ...(trimmedText ? { answerText: trimmedText } : {}),
        }),
      });

      const data = (await res.json().catch(() => ({}))) as Record<string, unknown>;
      if (abortRef.current !== controller) return;
      if (!res.ok) {
        throw new Error(typeof data.error === 'string' ? data.error : 'Could not process your answer.');
      }

      const transcript = String(data.transcript || trimmedText || '(Voice answer)').trim();
      const reply = String(data.recruiterReply || 'Thank you, I appreciate that.').trim();
      const nextQuestion = String(data.nextQuestion || '').trim();
      const curveball = Boolean(data.isCurveball);

      const newTurn: HrConversationTurn = {
        question: currentQuestion,
        answer: transcript,
        isCurveball,
        questionType: String(data.questionType || 'behavioral'),
      };
      const updatedTurns = [...turns, newTurn];
      setTurns(updatedTurns);
      setTypedAnswer('');
      setPendingRetryPayload(null);

      // If final answer reached or HR didn't supply another question, generate the YES/NO verdict
      if (questionIndex >= totalQuestions || !nextQuestion) {
        setCurrentGreeting(reply);
        setCurrentQuestion('');
        if (abortRef.current === controller) {
          abortRef.current = null;
          setBusy(false);
        }
        await generateVerdict(updatedTurns, recruiter);
        return;
      }

      setCurrentGreeting(reply);
      setCurrentQuestion(nextQuestion);
      setIsCurveball(curveball);
      speakLine(`${reply} ${nextQuestion}`, recruiter);
    } catch (err) {
      if (abortRef.current !== controller) return;
      if (controller.signal.aborted) {
        setError(
          cancelledByUserRef.current
            ? 'Cancelled. You can tap Retry Answer to send it again.'
            : 'The recruiter took too long to reply. Tap Retry Answer below.'
        );
      } else {
        setError(err instanceof Error ? err.message : 'Something went wrong. Please retry.');
      }
    } finally {
      window.clearTimeout(timeoutId);
      if (abortRef.current === controller) {
        abortRef.current = null;
        setBusy(false);
      }
    }
  };

  const startRecording = async () => {
    stopSpeech();
    setError('');
    setPendingRetryPayload(null);
    audioChunksRef.current = [];

    if (!navigator.mediaDevices?.getUserMedia) {
      setError('Voice recording is not available in this browser. Switch to Type mode below.');
      setInputMode('text');
      return;
    }

    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      streamRef.current = stream;
      const preferredMime = getSupportedAudioMimeType();
      const recorderOptions: MediaRecorderOptions = {
        ...(preferredMime ? { mimeType: preferredMime } : {}),
        audioBitsPerSecond: 32_000,
      };
      let recorder: MediaRecorder;
      try {
        recorder = new MediaRecorder(stream, recorderOptions);
      } catch {
        recorder = preferredMime
          ? new MediaRecorder(stream, { mimeType: preferredMime })
          : new MediaRecorder(stream);
      }
      const actualMime = (recorder.mimeType || preferredMime || 'audio/webm').split(';')[0];
      mediaRecorderRef.current = recorder;

      recorder.ondataavailable = (e) => {
        if (e.data.size > 0) audioChunksRef.current.push(e.data);
      };

      recorder.onstop = () => {
        stopMicStream();
        const blob = new Blob(audioChunksRef.current, { type: actualMime });
        if (blob.size < 400) {
          setError('Recording was too short. Speak clearly for a few seconds and try again.');
          return;
        }
        void submitAnswer({ blob, mimeType: actualMime });
      };

      recorder.start();
      setIsRecording(true);
    } catch {
      setError('Microphone permission is needed for voice answers, or switch to Type mode.');
      setIsRecording(false);
      stopMicStream();
    }
  };

  const stopRecording = () => {
    unlockInterviewAudio();
    if (mediaRecorderRef.current && isRecording) {
      mediaRecorderRef.current.stop();
      setIsRecording(false);
    }
  };

  const handleEndCall = () => {
    if (isRecording) {
      mediaRecorderRef.current?.stop();
      setIsRecording(false);
    }
    stopMicStream();
    stopSpeech();
    if (ringTimerRef.current) window.clearTimeout(ringTimerRef.current);

    if (turns.length > 0 && recruiter) {
      void generateVerdict(turns, recruiter);
    } else {
      abortRef.current?.abort();
      setBusy(false);
      setStage('setup');
    }
  };

  const handleOpenPastReport = (report: HrVerdictReport) => {
    setVerdict(report);
    setStage('verdict');
  };

  // ---------------- STAGE 1: SETUP ----------------
  if (stage === 'setup') {
    const sampleSurprise =
      UNEXPECTED_CURVEBALL_EXAMPLES[Math.floor(Date.now() / 60000) % UNEXPECTED_CURVEBALL_EXAMPLES.length];

    return (
      <div className="space-y-5 max-w-5xl mx-auto">
        <header className="rounded-2xl bg-[#0b1026] border border-slate-800/80 p-5 sm:p-6 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div className="space-y-1.5 min-w-0">
            <p className="text-xs font-medium text-emerald-300 flex items-center gap-1.5">
              <PhoneCall className="w-3.5 h-3.5" />
              <span>Real HR Phone Screen Simulator</span>
            </p>
            <h2 className="font-display text-xl sm:text-2xl font-bold text-white tracking-tight">
              Job Interview Practice
            </h2>
            <p className="text-xs sm:text-sm text-slate-400 max-w-2xl leading-relaxed">
              Answer realistic and unexpected HR phone questions by voice or text. At the end of the call, HR gives you a clear{' '}
              <span className="text-emerald-300 font-semibold">Yes</span> or{' '}
              <span className="text-amber-300 font-semibold">No</span> hiring decision with exact steps to improve.
            </p>
          </div>
          <button
            type="button"
            onClick={handleStartCall}
            className="min-h-[48px] px-6 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white text-sm font-semibold inline-flex items-center justify-center gap-2 transition shrink-0 whitespace-nowrap"
          >
            <PhoneCall className="w-4 h-4" />
            <span>Start HR Phone Call</span>
          </button>
        </header>

        {/* Track Selection */}
        <section className="space-y-3">
          <div className="flex items-center justify-between px-1">
            <h3 className="text-xs font-semibold uppercase tracking-[0.12em] text-slate-400">
              1. Choose Role Track
            </h3>
            <span className="text-[11px] text-slate-500">Fresh HR recruiter every call</span>
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
            {HR_JOB_TRACKS.map((track) => {
              const selected = track.id === trackId;
              return (
                <button
                  key={track.id}
                  type="button"
                  onClick={() => setTrackId(track.id)}
                  className={`text-left rtl:text-right p-4 rounded-2xl border transition min-h-[104px] flex flex-col justify-between ${
                    selected
                      ? 'bg-violet-600/20 border-violet-500/70 text-white'
                      : 'bg-[#0b1026] border-slate-800/80 text-slate-300 hover:border-slate-700'
                  }`}
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-display text-sm font-bold text-white flex items-center gap-2">
                      <Briefcase className={`w-4 h-4 shrink-0 ${selected ? 'text-violet-300' : 'text-slate-500'}`} />
                      {track.label}
                    </span>
                    {selected && <CheckCircle2 className="w-4 h-4 text-violet-300 shrink-0" />}
                  </div>
                  <p className="text-xs text-slate-400 mt-2 leading-relaxed">{track.description}</p>
                </button>
              );
            })}
          </div>
        </section>

        {/* Call Options Grid */}
        <section className="grid grid-cols-1 md:grid-cols-3 gap-3.5">
          {/* English Level */}
          <div className="rounded-2xl bg-[#0b1026] border border-slate-800/80 p-4 space-y-3">
            <p className="text-xs font-semibold uppercase tracking-[0.12em] text-slate-400">
              2. Target English Level
            </p>
            <div className="grid grid-cols-4 gap-2">
              {CEFR_CHOICES.map((lvl) => (
                <button
                  key={lvl}
                  type="button"
                  onClick={() => setCefrLevel(lvl)}
                  className={`min-h-[42px] rounded-xl border text-xs font-bold transition ${
                    cefrLevel === lvl
                      ? 'bg-violet-600 border-violet-500 text-white'
                      : 'bg-[#060918] border-slate-800 text-slate-300 hover:border-slate-600'
                  }`}
                >
                  {lvl}
                </button>
              ))}
            </div>
          </div>

          {/* Call Length */}
          <div className="rounded-2xl bg-[#0b1026] border border-slate-800/80 p-4 space-y-3">
            <p className="text-xs font-semibold uppercase tracking-[0.12em] text-slate-400">
              3. Call Length
            </p>
            <div className="grid grid-cols-3 gap-2">
              {CALL_LENGTH_CHOICES.map((opt) => (
                <button
                  key={opt.count}
                  type="button"
                  onClick={() => setTotalQuestions(opt.count)}
                  className={`min-h-[42px] px-2 rounded-xl border text-center transition ${
                    totalQuestions === opt.count
                      ? 'bg-violet-600 border-violet-500 text-white'
                      : 'bg-[#060918] border-slate-800 text-slate-300 hover:border-slate-600'
                  }`}
                >
                  <span className="block text-xs font-bold">{opt.label}</span>
                  <span className="block text-[10px] opacity-75">{opt.hint}</span>
                </button>
              ))}
            </div>
          </div>

          {/* HR Mood */}
          <div className="rounded-2xl bg-[#0b1026] border border-slate-800/80 p-4 space-y-3">
            <p className="text-xs font-semibold uppercase tracking-[0.12em] text-slate-400">
              4. Recruiter Style
            </p>
            <select
              value={moodPref}
              onChange={(e) => setMoodPref(e.target.value as HrRecruiterMood | 'random')}
              aria-label="HR Recruiter Mood"
              className="w-full min-h-[42px] px-3 rounded-xl bg-[#060918] border border-slate-700 text-xs font-medium text-white focus:outline-none focus:border-violet-500"
            >
              {HR_MOOD_OPTIONS.map((opt) => (
                <option key={opt.id} value={opt.id}>
                  {opt.label} — {opt.hint}
                </option>
              ))}
            </select>
          </div>
        </section>

        {/* Unexpected Question Preview + Start */}
        <section className="rounded-2xl bg-[#0b1026] border border-slate-800/80 p-4 sm:p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div className="space-y-1 min-w-0">
            <p className="text-[11px] font-semibold uppercase tracking-[0.12em] text-amber-300 flex items-center gap-1.5">
              <Sparkles className="w-3.5 h-3.5" />
              <span>Example Unexpected HR Question</span>
            </p>
            <p className="text-sm text-slate-200 italic leading-relaxed">&ldquo;{sampleSurprise}&rdquo;</p>
          </div>
          <button
            type="button"
            onClick={handleStartCall}
            className="min-h-[46px] px-5 rounded-xl bg-violet-600 hover:bg-violet-500 text-white text-xs sm:text-sm font-semibold inline-flex items-center justify-center gap-2 transition shrink-0 whitespace-nowrap"
          >
            <PhoneCall className="w-4 h-4" />
            <span>Answer the Call</span>
          </button>
        </section>

        {/* Recent Verdict History */}
        {history.length > 0 && (
          <section className="rounded-2xl bg-[#0b1026] border border-slate-800/80 p-4 sm:p-5 space-y-3">
            <div className="flex items-center justify-between">
              <h3 className="text-xs font-semibold uppercase tracking-[0.12em] text-slate-400">
                Recent Interview Verdicts
              </h3>
              <span className="text-[11px] text-slate-500">Saved on this device</span>
            </div>
            <div className="divide-y divide-slate-800/80">
              {history.map((item) => (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => handleOpenPastReport(item)}
                  className="w-full py-3 flex items-center justify-between gap-3 text-left rtl:text-right hover:bg-white/[0.03] px-2 -mx-2 rounded-xl transition"
                >
                  <div className="min-w-0">
                    <div className="flex items-center gap-2">
                      <span
                        className={`text-[11px] font-bold uppercase tracking-wide ${
                          item.decision === 'yes' ? 'text-emerald-400' : 'text-amber-300'
                        }`}
                      >
                        {item.decision === 'yes' ? 'YES · Ready' : 'NO · Try Again'}
                      </span>
                      <span className="text-slate-600">·</span>
                      <span className="text-xs text-slate-300 truncate">{item.trackLabel}</span>
                    </div>
                    <p className="text-[11px] text-slate-500 mt-0.5 truncate">
                      With {item.recruiterName} · {item.cefrLevel} · {item.questionCount} questions
                    </p>
                  </div>
                  <span className="font-display text-base font-bold text-white tabular-nums shrink-0">
                    {item.overallScore}%
                  </span>
                </button>
              ))}
            </div>
          </section>
        )}
      </div>
    );
  }

  // ---------------- STAGE 2: LIVE PHONE CALL ----------------
  if (stage === 'call' && recruiter) {
    const questionNumber = Math.min(totalQuestions, turns.length + 1);
    const fullSpokenPrompt = `${currentGreeting} ${currentQuestion}`.trim();

    return (
      <div className="space-y-4 max-w-4xl mx-auto">
        {/* Call Status Bar */}
        <div className="rounded-2xl bg-[#0b1026] border border-slate-800/80 p-3 sm:p-4 flex items-center justify-between gap-2.5">
          <div className="flex items-center gap-2.5 sm:gap-3 min-w-0 flex-1">
            <span className={`w-2.5 h-2.5 rounded-full shrink-0 ${isRinging ? 'bg-amber-400 animate-ping' : 'bg-emerald-400 animate-pulse'}`} />
            <div className="min-w-0">
              <p className="text-xs font-semibold text-white truncate">
                {isRinging ? `Calling ${recruiter.company}…` : `${recruiter.company} · HR Screen`}
              </p>
              <p className="text-[11px] text-slate-400 flex items-center gap-1.5 sm:gap-2 tabular-nums">
                <Clock className="w-3 h-3 shrink-0" />
                <span>{formatCallDuration(callSeconds)}</span>
                <span>·</span>
                <span>
                  Q{questionNumber}/{totalQuestions}
                </span>
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2 shrink-0">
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
              aria-label={voiceEnabled ? 'Mute HR voice' : 'Unmute HR voice'}
              className="min-w-[44px] min-h-[44px] rounded-xl bg-white/5 hover:bg-white/10 border border-slate-700 text-slate-200 flex items-center justify-center transition"
            >
              {voiceEnabled ? <Volume2 className="w-4 h-4 text-sky-300" /> : <VolumeX className="w-4 h-4 text-slate-500" />}
            </button>
            <button
              type="button"
              disabled={busy && busyLabel.includes('Reviewing')}
              onClick={handleEndCall}
              className="min-h-[44px] px-3 sm:px-3.5 rounded-xl bg-rose-600/20 hover:bg-rose-600/35 border border-rose-500/40 text-rose-200 text-xs font-semibold inline-flex items-center gap-1.5 transition whitespace-nowrap"
            >
              <PhoneOff className="w-3.5 h-3.5 shrink-0" />
              <span className="sm:hidden">{turns.length > 0 ? 'End' : 'Hang Up'}</span>
              <span className="hidden sm:inline">{turns.length > 0 ? 'End & Get Verdict' : 'Hang Up'}</span>
            </button>
          </div>
        </div>

        {/* Active Progress Bar */}
        <div className="h-1.5 rounded-full bg-slate-800/80 overflow-hidden">
          <div
            className="h-full bg-gradient-to-r from-violet-500 to-emerald-400 transition-all duration-500"
            style={{ width: `${Math.min(100, (turns.length / totalQuestions) * 100)}%` }}
          />
        </div>

        {/* Recruiter Stage */}
        <section className="rounded-2xl bg-[#0b1026] border border-slate-800/80 p-4 sm:p-6 space-y-4 sm:space-y-5">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3.5 sm:gap-4 pb-4 border-b border-slate-800/80">
            <div className="flex items-center gap-3.5 min-w-0">
              <div className="relative shrink-0">
                <div
                  className={`w-12 h-12 sm:w-14 sm:h-14 rounded-2xl bg-gradient-to-br ${recruiter.colorClass} flex items-center justify-center font-display text-base sm:text-lg font-bold text-white shadow-lg`}
                >
                  {recruiter.avatarInitials}
                </div>
                {isHrSpeaking && (
                  <span
                    aria-hidden="true"
                    className="absolute -inset-1 rounded-2xl border-2 border-emerald-400/70 animate-pulse"
                  />
                )}
              </div>
              <div className="min-w-0">
                <h3 className="font-display text-base sm:text-lg font-bold text-white truncate">
                  {recruiter.name}
                </h3>
                <p className="text-xs text-slate-400 truncate">
                  {recruiter.title} · {recruiter.moodLabel}
                </p>
              </div>
            </div>

            {!isRinging && currentQuestion && (
              <button
                type="button"
                onClick={() => speakLine(fullSpokenPrompt, recruiter, true)}
                className="w-full sm:w-auto min-h-[44px] px-3.5 rounded-xl bg-white/5 hover:bg-white/10 border border-slate-700 text-xs font-medium text-slate-200 inline-flex items-center justify-center gap-1.5 shrink-0"
              >
                <Volume2 className="w-4 h-4 text-sky-300" />
                <span>Replay Question</span>
              </button>
            )}
          </div>

          {isRinging ? (
            <div className="py-10 text-center space-y-3">
              <PhoneCall className="w-9 h-9 text-emerald-400 mx-auto animate-bounce" />
              <p className="text-sm font-semibold text-white">Connecting to {recruiter.name}…</p>
              <p className="text-xs text-slate-400">Take a deep breath — speak naturally like a real phone call.</p>
            </div>
          ) : (
            <div className="space-y-3">
              {currentGreeting && (
                <p className="text-sm text-slate-300 leading-relaxed">{currentGreeting}</p>
              )}
              {currentQuestion && (
                <div className="rounded-xl bg-[#060918] border border-violet-500/30 p-4 sm:p-5 space-y-2">
                  {isCurveball && (
                    <p className="text-[11px] font-semibold uppercase tracking-[0.12em] text-amber-300 flex items-center gap-1.5">
                      <Sparkles className="w-3.5 h-3.5" />
                      <span>Unexpected Follow-Up</span>
                    </p>
                  )}
                  <p className="font-display text-base sm:text-lg font-semibold text-white leading-relaxed">
                    &ldquo;{currentQuestion}&rdquo;
                  </p>
                  {autoplayBlocked && voiceEnabled && (
                    <button
                      type="button"
                      onClick={() => speakLine(fullSpokenPrompt, recruiter, true)}
                      className="fluentra-tap mt-2 min-h-[40px] px-3.5 rounded-xl bg-sky-500/15 border border-sky-500/40 text-sky-200 text-xs font-semibold inline-flex items-center gap-1.5"
                    >
                      <Volume2 className="w-3.5 h-3.5" />
                      <span>Tap to hear question (browser paused auto-play)</span>
                    </button>
                  )}
                </div>
              )}
            </div>
          )}

          {/* Error Banner */}
          {error && (
            <div className="rounded-xl bg-rose-500/15 border border-rose-500/30 p-3.5 text-xs text-rose-200 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div className="flex items-center gap-2 min-w-0">
                <AlertCircle className="w-4 h-4 text-rose-400 shrink-0" />
                <span>{error}</span>
              </div>
              <div className="flex items-center gap-2 shrink-0">
                {pendingRetryPayload && !busy && (
                  <button
                    type="button"
                    onClick={() => void submitAnswer(pendingRetryPayload)}
                    className="min-h-[38px] px-3 rounded-lg bg-white/10 hover:bg-white/15 text-white font-semibold inline-flex items-center gap-1.5"
                  >
                    <RotateCcw className="w-3.5 h-3.5" />
                    <span>Retry</span>
                  </button>
                )}
                {!currentQuestion && turns.length > 0 && !busy && (
                  <button
                    type="button"
                    onClick={() => void generateVerdict(turns, recruiter)}
                    className="min-h-[38px] px-3 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white font-semibold inline-flex items-center gap-1.5"
                  >
                    <RefreshCw className="w-3.5 h-3.5" />
                    <span>Retry Verdict</span>
                  </button>
                )}
              </div>
            </div>
          )}

          {/* Busy Indicator */}
          {busy && (
            <div className="rounded-xl bg-[#060918] border border-slate-800 p-5 text-center space-y-2.5">
              <div className="w-8 h-8 rounded-full border-2 border-violet-500/35 border-t-emerald-400 animate-spin mx-auto" />
              <p className="text-sm font-semibold text-white tabular-nums">
                {busyLabel} {elapsedSec > 0 ? `${elapsedSec}s` : ''}
              </p>
              <button
                type="button"
                onClick={handleCancelBusy}
                className="min-h-[36px] px-3 rounded-lg bg-white/5 hover:bg-white/10 border border-slate-700 text-xs text-slate-300 inline-flex items-center gap-1.5"
              >
                <X className="w-3.5 h-3.5" />
                <span>Cancel</span>
              </button>
            </div>
          )}

          {/* Answer Controls */}
          {!isRinging && !busy && currentQuestion && (
            <div className="pt-3 border-t border-slate-800/80 space-y-3">
              <div className="grid grid-cols-2 gap-1 p-1 rounded-xl bg-[#060918] border border-slate-800 w-full sm:max-w-xs">
                <button
                  type="button"
                  onClick={() => setInputMode('voice')}
                  className={`min-h-[42px] sm:min-h-[38px] rounded-lg text-xs font-semibold inline-flex items-center justify-center gap-1.5 transition ${
                    inputMode === 'voice' ? 'bg-violet-600 text-white' : 'text-slate-400 hover:text-white'
                  }`}
                >
                  <Mic className="w-3.5 h-3.5" />
                  <span>Voice Answer</span>
                </button>
                <button
                  type="button"
                  onClick={() => setInputMode('text')}
                  className={`min-h-[42px] sm:min-h-[38px] rounded-lg text-xs font-semibold inline-flex items-center justify-center gap-1.5 transition ${
                    inputMode === 'text' ? 'bg-violet-600 text-white' : 'text-slate-400 hover:text-white'
                  }`}
                >
                  <Keyboard className="w-3.5 h-3.5" />
                  <span>Type Answer</span>
                </button>
              </div>

              {inputMode === 'voice' ? (
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                  <div className="text-xs text-slate-400">
                    {isRecording ? (
                      <span className="text-rose-300 font-semibold inline-flex items-center gap-2 tabular-nums">
                        <span className="w-2.5 h-2.5 rounded-full bg-rose-500 animate-ping" />
                        Recording… {formatCallDuration(recordingSec)}
                      </span>
                    ) : (
                      <span>Tap Answer &amp; Speak, then stop when you finish your sentence.</span>
                    )}
                  </div>
                  {!isRecording ? (
                    <button
                      type="button"
                      onClick={() => void startRecording()}
                      className="w-full sm:w-auto min-h-[48px] px-6 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white text-sm font-semibold inline-flex items-center justify-center gap-2 transition whitespace-nowrap"
                    >
                      <Mic className="w-4 h-4" />
                      <span>Answer &amp; Speak</span>
                    </button>
                  ) : (
                    <button
                      type="button"
                      onClick={stopRecording}
                      className="w-full sm:w-auto min-h-[48px] px-6 rounded-xl bg-rose-600 hover:bg-rose-500 text-white text-sm font-semibold inline-flex items-center justify-center gap-2 transition whitespace-nowrap"
                    >
                      <MicOff className="w-4 h-4" />
                      <span>Send Answer</span>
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
                    rows={3}
                    value={typedAnswer}
                    onChange={(e) => setTypedAnswer(e.target.value)}
                    placeholder="Type how you would answer HR over the phone…"
                    className="w-full rounded-xl bg-[#060918] border border-slate-700 px-3.5 py-2.5 text-sm text-white placeholder:text-slate-500 focus:outline-none focus:border-violet-500 resize-none"
                  />
                  <div className="flex justify-end">
                    <button
                      type="submit"
                      disabled={!typedAnswer.trim()}
                      className="min-h-[44px] px-5 rounded-xl bg-violet-600 hover:bg-violet-500 disabled:opacity-40 text-white text-xs sm:text-sm font-semibold inline-flex items-center gap-2 transition"
                    >
                      <Send className="w-4 h-4" />
                      <span>Send Answer</span>
                    </button>
                  </div>
                </form>
              )}
            </div>
          )}
        </section>

        {/* Prior Call Log */}
        {turns.length > 0 && (
          <section className="rounded-2xl bg-[#0b1026] border border-slate-800/80 p-4 sm:p-5 space-y-3">
            <h4 className="text-[11px] font-semibold uppercase tracking-[0.12em] text-slate-400 flex items-center gap-1.5">
              <MessageSquare className="w-3.5 h-3.5" />
              <span>Call Transcript ({turns.length})</span>
            </h4>
            <div className="space-y-3 max-h-64 overflow-y-auto pe-1">
              {turns.map((t, i) => (
                <div key={i} className="rounded-xl bg-[#060918] border border-slate-800/80 p-3 space-y-1.5 text-xs">
                  <p className="text-slate-400">
                    <span className="font-semibold text-violet-300">HR Q{i + 1}:</span> {t.question}
                  </p>
                  <p className="text-slate-200 leading-relaxed">
                    <span className="font-semibold text-emerald-300">You:</span> {t.answer}
                  </p>
                </div>
              ))}
            </div>
          </section>
        )}
      </div>
    );
  }

  // ---------------- STAGE 3: FINAL YES / NO VERDICT ----------------
  if (stage === 'verdict' && verdict) {
    const isYes = verdict.decision === 'yes';

    const scoreCards = [
      { label: 'English Proficiency', value: verdict.scores.englishProficiency },
      { label: 'Fluency & Clarity', value: verdict.scores.fluencyAndClarity },
      { label: 'Confidence & Tone', value: verdict.scores.confidenceAndTone },
      { label: 'Answer Relevance', value: verdict.scores.answerRelevance },
    ];

    return (
      <div className="space-y-5 max-w-5xl mx-auto">
        {/* Decision Banner */}
        <section
          className={`rounded-2xl border p-5 sm:p-7 space-y-4 ${
            isYes
              ? 'bg-emerald-500/10 border-emerald-500/35'
              : 'bg-amber-500/10 border-amber-500/35'
          }`}
        >
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
            <div className="space-y-2 min-w-0">
              <div className="inline-flex items-center gap-2 text-xs font-bold uppercase tracking-[0.14em]">
                {isYes ? (
                  <>
                    <CheckCircle2 className="w-4 h-4 text-emerald-400" />
                    <span className="text-emerald-300">HR Decision: YES</span>
                  </>
                ) : (
                  <>
                    <RefreshCw className="w-4 h-4 text-amber-300" />
                    <span className="text-amber-200">HR Decision: NO — Try Again</span>
                  </>
                )}
              </div>
              <h2 className="font-display text-2xl sm:text-3xl font-bold text-white tracking-tight">
                {verdict.headline}
              </h2>
              <p className="text-sm text-slate-200 leading-relaxed max-w-2xl">{verdict.message}</p>
            </div>

            <div className="rounded-2xl bg-[#060918]/80 border border-slate-700/80 px-4 py-3 sm:px-5 sm:py-4 flex sm:block items-center justify-between gap-3 sm:text-center shrink-0">
              <div className="text-left sm:text-center">
                <p className="text-[11px] uppercase tracking-wider text-slate-400">Overall Score</p>
                <p className="text-[11px] text-slate-500 mt-0.5 sm:hidden">{verdict.cefrLevel} · {verdict.trackLabel}</p>
              </div>
              <p
                className={`font-display text-3xl sm:text-4xl font-bold tabular-nums sm:mt-0.5 ${
                  isYes ? 'text-emerald-400' : 'text-amber-300'
                }`}
              >
                {verdict.overallScore}%
              </p>
              <p className="hidden sm:block text-[11px] text-slate-500 mt-0.5">{verdict.cefrLevel} · {verdict.trackLabel}</p>
            </div>
          </div>

          <div className="flex flex-col sm:flex-row sm:flex-wrap sm:items-center gap-2.5 pt-2">
            <button
              type="button"
              onClick={handleStartCall}
              className="w-full sm:w-auto min-h-[46px] sm:min-h-[44px] px-5 rounded-xl bg-violet-600 hover:bg-violet-500 text-white text-sm font-semibold inline-flex items-center justify-center gap-2 transition"
            >
              <PhoneCall className="w-4 h-4" />
              <span>Try Another HR Call</span>
            </button>
            <div className="grid grid-cols-2 sm:flex items-center gap-2">
              <button
                type="button"
                onClick={() => {
                  stopSpeech();
                  setStage('setup');
                }}
                className="min-h-[44px] px-3 sm:px-4 rounded-xl bg-white/5 hover:bg-white/10 border border-slate-700 text-slate-200 text-xs sm:text-sm font-semibold transition truncate"
              >
                Change Settings
              </button>
              {onNavigateTab && (
                <button
                  type="button"
                  onClick={() => {
                    stopSpeech();
                    onNavigateTab('reading');
                  }}
                  className="min-h-[44px] px-3 sm:px-4 rounded-xl bg-white/5 hover:bg-white/10 border border-slate-700 text-slate-200 text-xs sm:text-sm font-semibold inline-flex items-center justify-center gap-1.5 transition truncate"
                >
                  <BookOpenCheck className="w-4 h-4 text-sky-300 shrink-0" />
                  <span className="truncate">Practice Reading</span>
                </button>
              )}
            </div>
          </div>
        </section>

        {/* Score Breakdown */}
        <section className="grid grid-cols-2 lg:grid-cols-4 gap-3">
          {scoreCards.map((s) => (
            <div key={s.label} className="rounded-2xl bg-[#0b1026] border border-slate-800/80 p-4 space-y-2">
              <p className="text-xs text-slate-400">{s.label}</p>
              <p className="font-display text-2xl font-bold text-white tabular-nums">{s.value}%</p>
              <div className="h-1.5 rounded-full bg-slate-800 overflow-hidden">
                <div
                  className={`h-full rounded-full ${
                    s.value >= 70 ? 'bg-emerald-400' : s.value >= 55 ? 'bg-amber-400' : 'bg-rose-400'
                  }`}
                  style={{ width: `${Math.max(4, s.value)}%` }}
                />
              </div>
            </div>
          ))}
        </section>

        {/* Strengths & Things to Improve */}
        <section className="grid grid-cols-1 md:grid-cols-2 gap-4">
          <div className="rounded-2xl bg-[#0b1026] border border-slate-800/80 p-5 space-y-3">
            <h3 className="font-display text-base font-bold text-white flex items-center gap-2">
              <CheckCircle2 className="w-4 h-4 text-emerald-400" />
              <span>What You Did Well</span>
            </h3>
            {verdict.strengths.length === 0 ? (
              <p className="text-xs text-slate-400">You showed up and answered HR questions — that takes real courage!</p>
            ) : (
              <ul className="space-y-2.5 text-xs sm:text-sm text-slate-300 leading-relaxed">
                {verdict.strengths.map((item, idx) => (
                  <li key={idx} className="flex items-start gap-2.5">
                    <span className="w-1.5 h-1.5 rounded-full bg-emerald-400 mt-2 shrink-0" />
                    <span>{item}</span>
                  </li>
                ))}
              </ul>
            )}
          </div>

          <div className="rounded-2xl bg-[#0b1026] border border-slate-800/80 p-5 space-y-3">
            <h3 className="font-display text-base font-bold text-white flex items-center gap-2">
              <TrendingUp className="w-4 h-4 text-amber-300" />
              <span>Things to Work On &amp; Improve</span>
            </h3>
            {verdict.improvements.length === 0 ? (
              <p className="text-xs text-slate-400">Keep practicing curveball questions to stay sharp under pressure.</p>
            ) : (
              <ul className="space-y-2.5 text-xs sm:text-sm text-slate-300 leading-relaxed">
                {verdict.improvements.map((item, idx) => (
                  <li key={idx} className="flex items-start gap-2.5">
                    <span className="w-1.5 h-1.5 rounded-full bg-amber-300 mt-2 shrink-0" />
                    <span>{item}</span>
                  </li>
                ))}
              </ul>
            )}
          </div>
        </section>

        {/* Question-by-Question Coaching */}
        {verdict.questionReviews.length > 0 && (
          <section className="rounded-2xl bg-[#0b1026] border border-slate-800/80 p-5 space-y-3">
            <h3 className="font-display text-base font-bold text-white">
              Question-by-Question Review
            </h3>
            <div className="space-y-2.5">
              {verdict.questionReviews.map((rev, idx) => {
                const open = expandedReviewIdx === idx;
                return (
                  <div
                    key={idx}
                    className="rounded-xl bg-[#060918] border border-slate-800/80 overflow-hidden"
                  >
                    <button
                      type="button"
                      onClick={() => setExpandedReviewIdx(open ? null : idx)}
                      className="w-full p-4 text-left rtl:text-right flex items-center justify-between gap-3 hover:bg-white/[0.02] transition"
                    >
                      <span className="text-xs sm:text-sm font-semibold text-white">
                        Q{idx + 1}. {rev.question}
                      </span>
                      <span className="text-[11px] text-slate-400 shrink-0">
                        {open ? 'Hide' : 'Review'}
                      </span>
                    </button>
                    {open && (
                      <div className="px-4 pb-4 pt-1 space-y-3 border-t border-slate-800/60 text-xs leading-relaxed">
                        <div>
                          <p className="text-[11px] font-semibold uppercase tracking-wider text-slate-500 mb-1">
                            Your Answer
                          </p>
                          <p className="text-slate-300">{rev.yourAnswer}</p>
                        </div>
                        {rev.feedback && (
                          <div>
                            <p className="text-[11px] font-semibold uppercase tracking-wider text-amber-300 mb-1">
                              HR Feedback
                            </p>
                            <p className="text-slate-300">{rev.feedback}</p>
                          </div>
                        )}
                        {rev.betterAnswer && (
                          <div className="rounded-lg bg-emerald-500/10 border border-emerald-500/25 p-3 space-y-2">
                            <div className="flex items-center justify-between gap-2">
                              <p className="text-[11px] font-semibold uppercase tracking-wider text-emerald-300">
                                Stronger Answer Example
                              </p>
                              <button
                                type="button"
                                onClick={() => speakLine(rev.betterAnswer, recruiter, true)}
                                className="inline-flex items-center gap-1 text-[11px] font-semibold text-sky-300 hover:text-sky-200"
                              >
                                <Volume2 className="w-3.5 h-3.5" />
                                <span>Listen</span>
                              </button>
                            </div>
                            <p className="text-emerald-100">{rev.betterAnswer}</p>
                          </div>
                        )}
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          </section>
        )}
      </div>
    );
  }

  return null;
}
