import { FormEvent, useEffect, useRef, useState } from 'react';
import {
  CheckCircle2,
  Mic,
  Send,
  Square,
  Volume2,
  VolumeX,
  RotateCcw,
  Award,
} from 'lucide-react';
import {
  addDoc,
  collection,
  doc,
  serverTimestamp,
  updateDoc,
} from 'firebase/firestore';
import { useAuth } from './AuthContext';
import { db, todayDateString } from '../lib/firebase';
import { logAiUsage } from '../lib/aiUsage';
import { sound } from '../lib/sound';
import {
  AI_COACHES,
  CEFR_LEVELS,
  CefrLevel,
  CoachMessage,
  CoachPersona,
  ROLEPLAY_SCENARIOS,
  RoleplayScenario,
} from '../types/fluentra';

interface SessionSummary {
  overallScore: number;
  grammarAccuracy: number;
  vocabularyRange: string;
  summary: string;
  strengths: string[];
  focusAreas: string[];
  recommendedNextTopic: string;
}

export function SpeakingCoach() {
  const { user, profile, platformConfig, isVerified, updateLocalAndRemoteProfile } = useAuth();
  const [selectedCoach, setSelectedCoach] = useState<CoachPersona>(AI_COACHES[0]);
  const [selectedScenario, setSelectedScenario] = useState<RoleplayScenario>(ROLEPLAY_SCENARIOS[0]);
  const [cefrLevel, setCefrLevel] = useState<CefrLevel>(profile?.cefrLevel ?? 'B1');
  const [sessionId, setSessionId] = useState<string | null>(null);
  const [sessionStartedAt, setSessionStartedAt] = useState<number>(0);
  const [messages, setMessages] = useState<CoachMessage[]>([]);
  const [inputText, setInputText] = useState('');
  const [sending, setSending] = useState(false);
  const [recording, setRecording] = useState(false);
  const [transcribing, setTranscribing] = useState(false);
  const [autoSpeak, setAutoSpeak] = useState(true);
  const [speakingAudio, setSpeakingAudio] = useState(false);
  const [summarizing, setSummarizing] = useState(false);
  const [summary, setSummary] = useState<SessionSummary | null>(null);
  const [error, setError] = useState('');
  const [statusNote, setStatusNote] = useState('');

  const mediaRecorderRef = useRef<MediaRecorder | null>(null);
  const audioChunksRef = useRef<Blob[]>([]);
  const bottomRef = useRef<HTMLDivElement | null>(null);
  const activeAudioRef = useRef<HTMLAudioElement | null>(null);

  const today = todayDateString();
  const minutesUsedToday =
    profile?.speakingMinutesDate === today ? profile?.speakingMinutesToday ?? 0 : 0;
  const limitMinutes = platformConfig.dailySpeakingLimitMinutes || 30;
  const limitReached = minutesUsedToday >= limitMinutes;

  useEffect(() => {
    bottomRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [messages, sending]);

  const stopAudio = () => {
    if (activeAudioRef.current) {
      activeAudioRef.current.pause();
      activeAudioRef.current = null;
    }
    setSpeakingAudio(false);
  };

  const playCoachVoice = async (text: string) => {
    stopAudio();
    setSpeakingAudio(true);
    try {
      const res = await fetch('/api/coach/tts', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          text,
          voice: selectedCoach.voice,
          style: selectedCoach.style,
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Voice playback unavailable.');
      if (data.usage) {
        void logAiUsage('coach_tts', data.usage.model, data.usage.estimatedTokens);
      }
      const audio = new Audio(`data:${data.mimeType || 'audio/wav'};base64,${data.audioBase64}`);
      activeAudioRef.current = audio;
      audio.onended = () => setSpeakingAudio(false);
      audio.onerror = () => setSpeakingAudio(false);
      await audio.play();
    } catch (err) {
      setSpeakingAudio(false);
      setStatusNote(err instanceof Error ? err.message : 'Audio playback skipped.');
    }
  };

  const startSession = async () => {
    setError('');
    setStatusNote('');
    setSummary(null);
    if (limitReached) {
      setError(`Daily speaking limit (${limitMinutes} min) reached. Try again tomorrow or adjust limit in Admin Console.`);
      return;
    }

    const opening: CoachMessage = {
      id: `opening_${Date.now()}`,
      role: 'assistant',
      text: selectedScenario.openingLine,
    };
    setMessages([opening]);
    setSessionStartedAt(Date.now());

    if (user && isVerified) {
      try {
        const ref = await addDoc(collection(db, 'speakingSessions'), {
          userId: user.uid,
          coachId: selectedCoach.id,
          coachName: selectedCoach.name,
          scenarioTitle: selectedScenario.title,
          cefrLevel,
          status: 'active',
          messageCount: 1,
          durationSeconds: 0,
          overallScore: 0,
          grammarAccuracy: 0,
          xpEarned: 0,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
        setSessionId(ref.id);
        await addDoc(collection(db, 'speakingSessions', ref.id, 'messages'), {
          userId: user.uid,
          role: 'assistant',
          text: opening.text.slice(0, 2000),
          createdAt: serverTimestamp(),
        });
      } catch (err) {
        console.warn('Could not persist active session:', err);
      }
    }

    if (autoSpeak) {
      void playCoachVoice(opening.text);
    }
  };

  const sendMessage = async (textToSend: string) => {
    const clean = textToSend.trim();
    if (!clean || sending) return;
    setError('');
    setStatusNote('');
    setInputText('');

    const userMsg: CoachMessage = {
      id: `u_${Date.now()}`,
      role: 'user',
      text: clean,
    };
    const nextHistory = [...messages, userMsg];
    setMessages(nextHistory);
    setSending(true);

    try {
      const res = await fetch('/api/coach/chat', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          coachName: selectedCoach.name,
          coachPersona: selectedCoach.personaPrompt,
          scenarioTitle: selectedScenario.title,
          scenarioPrompt: selectedScenario.prompt,
          cefrLevel,
          messages: messages.map((m) => ({ role: m.role, text: m.text })),
          userMessage: clean,
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Coach could not respond.');

      if (data.usage) {
        void logAiUsage('coach_chat', data.usage.model, data.usage.estimatedTokens);
      }

      const assistantMsg: CoachMessage = {
        id: `a_${Date.now()}`,
        role: 'assistant',
        text: data.reply,
        corrections: data.corrections,
        vocabularySuggestions: data.vocabularySuggestions,
        pronunciationTip: data.pronunciationTip,
        grammarScore: data.grammarScore,
        fluencyNote: data.fluencyNote,
      };
      setMessages((prev) => [...prev, assistantMsg]);

      if (user && isVerified && sessionId) {
        try {
          await addDoc(collection(db, 'speakingSessions', sessionId, 'messages'), {
            userId: user.uid,
            role: 'user',
            text: clean.slice(0, 2000),
            createdAt: serverTimestamp(),
          });
          await addDoc(collection(db, 'speakingSessions', sessionId, 'messages'), {
            userId: user.uid,
            role: 'assistant',
            text: data.reply.slice(0, 2000),
            grammarScore: data.grammarScore,
            pronunciationTip: (data.pronunciationTip || '').slice(0, 400),
            createdAt: serverTimestamp(),
          });
        } catch (err) {
          console.warn('Message persistence skipped:', err);
        }
      }

      if (autoSpeak && data.reply) {
        void playCoachVoice(data.reply);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to reach AI Speaking Coach.');
    } finally {
      setSending(false);
    }
  };

  const handleFormSubmit = (e: FormEvent) => {
    e.preventDefault();
    void sendMessage(inputText);
  };

  const startRecording = async () => {
    setError('');
    setStatusNote('');
    if (!navigator.mediaDevices?.getUserMedia) {
      setError('Microphone recording is not supported in this browser.');
      return;
    }
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      const mimeType = MediaRecorder.isTypeSupported('audio/webm') ? 'audio/webm' : 'audio/mp4';
      const recorder = new MediaRecorder(stream, { mimeType });
      audioChunksRef.current = [];

      recorder.ondataavailable = (ev) => {
        if (ev.data.size > 0) audioChunksRef.current.push(ev.data);
      };

      recorder.onstop = async () => {
        stream.getTracks().forEach((t) => t.stop());
        const blob = new Blob(audioChunksRef.current, { type: mimeType });
        if (blob.size < 400) {
          setStatusNote('Recording was too short. Please try speaking again.');
          return;
        }
        setTranscribing(true);
        try {
          const base64 = await new Promise<string>((resolve, reject) => {
            const reader = new FileReader();
            reader.onloadend = () => {
              const out = String(reader.result || '');
              const idx = out.indexOf(',');
              resolve(idx >= 0 ? out.slice(idx + 1) : out);
            };
            reader.onerror = reject;
            reader.readAsDataURL(blob);
          });

          const res = await fetch('/api/coach/transcribe', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ audioBase64: base64, mimeType }),
          });
          const data = await res.json();
          if (!res.ok) throw new Error(data.error || 'Could not transcribe audio.');
          if (data.usage) {
            void logAiUsage('coach_transcribe', data.usage.model, data.usage.estimatedTokens);
          }
          if (data.transcript) {
            await sendMessage(data.transcript);
          } else {
            setStatusNote('No speech detected — please try again closer to your mic.');
          }
        } catch (err) {
          setError(err instanceof Error ? err.message : 'Transcription error.');
        } finally {
          setTranscribing(false);
        }
      };

      mediaRecorderRef.current = recorder;
      recorder.start();
      sound.playMicToggle(true);
      setRecording(true);
    } catch {
      sound.playError();
      setError('Microphone permission denied. You can also type your message below.');
    }
  };

  const stopRecording = () => {
    if (mediaRecorderRef.current && recording) {
      mediaRecorderRef.current.stop();
      sound.playMicToggle(false);
      setRecording(false);
    }
  };

  const handleEndAndSummarize = async () => {
    if (messages.length < 2) {
      setError('Have at least one exchange before generating a session summary.');
      return;
    }
    stopAudio();
    setSummarizing(true);
    setError('');
    try {
      const res = await fetch('/api/coach/summary', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          scenarioTitle: selectedScenario.title,
          cefrLevel,
          messages: messages.map((m) => ({ role: m.role, text: m.text })),
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Could not summarize session.');
      if (data.usage) {
        void logAiUsage('coach_summary', data.usage.model, data.usage.estimatedTokens);
      }
      setSummary(data);
      sound.playSuccess();

      const durationSeconds = Math.max(30, Math.round((Date.now() - sessionStartedAt) / 1000));
      const addedMinutes = Math.max(1, Math.round(durationSeconds / 60));
      const xpEarned = 65;

      if (user && isVerified) {
        if (sessionId) {
          await updateDoc(doc(db, 'speakingSessions', sessionId), {
            status: 'completed',
            messageCount: messages.length,
            durationSeconds,
            overallScore: data.overallScore,
            grammarAccuracy: data.grammarAccuracy,
            summary: String(data.summary || '').slice(0, 1500),
            strengths: (data.strengths || []).slice(0, 6),
            focusAreas: (data.focusAreas || []).slice(0, 6),
            xpEarned,
            updatedAt: serverTimestamp(),
          });
        }
        await addDoc(collection(db, 'activities'), {
          userId: user.uid,
          type: 'speaking',
          title: `Speaking session: ${selectedScenario.title}`.slice(0, 160),
          xpEarned,
          score: data.overallScore,
          createdAt: serverTimestamp(),
        });
        await updateLocalAndRemoteProfile({
          xp: (profile?.xp ?? 0) + xpEarned,
          speakingSessionsCount: (profile?.speakingSessionsCount ?? 0) + 1,
          speakingMinutesToday: minutesUsedToday + addedMinutes,
          speakingMinutesDate: today,
          grammarAccuracy: Math.round(
            ((profile?.grammarAccuracy || data.grammarAccuracy) + data.grammarAccuracy) / 2
          ),
        });
      }
    } catch (err) {
      sound.playError();
      setError(err instanceof Error ? err.message : 'Unable to generate session summary.');
    } finally {
      setSummarizing(false);
    }
  };

  const resetSession = () => {
    stopAudio();
    setMessages([]);
    setSessionId(null);
    setSummary(null);
    setError('');
    setStatusNote('');
  };

  const latestFeedback = [...messages].reverse().find((m) => m.role === 'assistant' && (m.grammarScore !== undefined || m.pronunciationTip));

  // Setup Screen
  if (messages.length === 0) {
    return (
      <div className="space-y-8">
        <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4">
          <div>
            <h2 className="font-display text-2xl font-bold text-white">AI Speaking Coach</h2>
            <p className="text-sm text-slate-400 mt-1">
              Select your coach, roleplay scenario, and CEFR difficulty to begin speaking naturally.
            </p>
          </div>
          <p className="text-xs text-slate-400 tabular-nums">
            Daily practice: <span className="text-white font-semibold">{minutesUsedToday} / {limitMinutes} min</span>
          </p>
        </div>

        {/* Step 1: Pick Coach */}
        <section>
          <p className="text-xs font-semibold text-violet-300 mb-3">01. Choose Your Conversation Partner</p>
          <div className="grid md:grid-cols-3 gap-5">
            {AI_COACHES.map((coach) => {
              const selected = selectedCoach.id === coach.id;
              return (
                <button
                  key={coach.id}
                  onClick={() => setSelectedCoach(coach)}
                  className={`text-left rounded-2xl border p-5 transition-colors flex items-start gap-4 ${
                    selected
                      ? 'border-violet-500 bg-violet-600/15'
                      : 'border-slate-800 bg-[#0b1026] hover:border-slate-700'
                  }`}
                >
                  <img
                    src={coach.avatarUrl}
                    alt={coach.name}
                    referrerPolicy="no-referrer"
                    className="w-16 h-16 rounded-xl object-cover object-top shrink-0 border border-slate-700"
                  />
                  <div className="min-w-0">
                    <p className="font-display text-base font-bold text-white">{coach.name}</p>
                    <p className="text-xs text-violet-300 mb-1">{coach.role}</p>
                    <p className="text-xs text-slate-400 leading-relaxed">{coach.accent}</p>
                  </div>
                </button>
              );
            })}
          </div>
        </section>

        {/* Step 2: Pick Scenario */}
        <section>
          <p className="text-xs font-semibold text-sky-300 mb-3">02. Select a Roleplay Scenario</p>
          <div className="grid md:grid-cols-2 lg:grid-cols-3 gap-4">
            {ROLEPLAY_SCENARIOS.map((sc) => {
              const selected = selectedScenario.id === sc.id;
              return (
                <button
                  key={sc.id}
                  onClick={() => {
                    setSelectedScenario(sc);
                    setCefrLevel(sc.recommendedLevel);
                  }}
                  className={`text-left rounded-xl border p-5 transition-colors ${
                    selected
                      ? 'border-sky-500/70 bg-sky-500/10'
                      : 'border-slate-800 bg-[#0b1026] hover:border-slate-700'
                  }`}
                >
                  <p className="text-xs text-slate-400 mb-1">{sc.recommendedLevel} recommended</p>
                  <p className="font-display text-sm font-bold text-white mb-1">{sc.title}</p>
                  <p className="text-xs text-slate-400 leading-relaxed">{sc.context}</p>
                </button>
              );
            })}
          </div>
        </section>

        {/* Step 3: CEFR + Launch */}
        <section className="rounded-2xl border border-slate-800 bg-[#0b1026] p-6 flex flex-col sm:flex-row sm:items-center justify-between gap-5">
          <div className="flex flex-wrap items-center gap-4">
            <div>
              <label className="block text-xs text-slate-400 mb-1">Conversation CEFR Level</label>
              <select
                value={cefrLevel}
                onChange={(e) => setCefrLevel(e.target.value as CefrLevel)}
                className="px-3.5 py-2 rounded-lg bg-[#080d20] border border-slate-700 text-sm text-white focus:outline-none focus:border-violet-500"
              >
                {CEFR_LEVELS.map((l) => (
                  <option key={l.code} value={l.code}>
                    {l.code} — {l.name}
                  </option>
                ))}
              </select>
            </div>
            <label className="flex items-center gap-2 text-xs text-slate-300 mt-4 sm:mt-5 cursor-pointer">
              <input
                type="checkbox"
                checked={autoSpeak}
                onChange={(e) => setAutoSpeak(e.target.checked)}
                className="accent-violet-500 rounded"
              />
              Auto-play AI voice replies
            </label>
          </div>

          <button
            onClick={() => void startSession()}
            disabled={limitReached}
            className="inline-flex items-center justify-center gap-2 px-6 py-3 rounded-lg bg-violet-600 hover:bg-violet-500 text-white text-sm font-semibold transition-colors disabled:opacity-50 whitespace-nowrap"
          >
            <Mic className="w-4 h-4" />
            Start Session with {selectedCoach.name}
          </button>
        </section>

        {error && (
          <div className="rounded-lg bg-rose-500/10 border border-rose-500/30 px-4 py-3 text-xs text-rose-200">
            {error}
          </div>
        )}
      </div>
    );
  }

  // Active Coaching Session
  return (
    <div className="grid lg:grid-cols-12 gap-6">
      {/* Transcript Column */}
      <section className="lg:col-span-8 rounded-2xl border border-slate-800 bg-[#0b1026] flex flex-col h-[calc(100vh-11rem)] min-h-[540px]">
        <div className="p-4 border-b border-slate-800 flex items-center justify-between gap-4">
          <div className="flex items-center gap-3 min-w-0">
            <img
              src={selectedCoach.avatarUrl}
              alt={selectedCoach.name}
              referrerPolicy="no-referrer"
              className="w-10 h-10 rounded-full object-cover object-top border border-slate-700"
            />
            <div className="min-w-0">
              <p className="text-sm font-bold text-white truncate">
                {selectedCoach.name} · {selectedScenario.title}
              </p>
              <p className="text-xs text-slate-400">CEFR {cefrLevel} · {selectedCoach.accent}</p>
            </div>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            <button
              onClick={() => (speakingAudio ? stopAudio() : setAutoSpeak((v) => !v))}
              className="p-2 rounded-lg border border-slate-700 text-slate-300 hover:text-white transition-colors"
              title={autoSpeak ? 'Mute auto voice' : 'Enable auto voice'}
            >
              {autoSpeak ? <Volume2 className="w-4 h-4" /> : <VolumeX className="w-4 h-4" />}
            </button>
            {!summary && (
              <button
                onClick={() => void handleEndAndSummarize()}
                disabled={summarizing}
                className="px-3.5 py-2 rounded-lg bg-sky-600/20 hover:bg-sky-600/30 border border-sky-500/40 text-sky-200 text-xs font-semibold transition-colors whitespace-nowrap"
              >
                {summarizing ? 'Summarizing...' : 'End & Summarize'}
              </button>
            )}
            <button
              onClick={resetSession}
              className="p-2 rounded-lg border border-slate-700 text-slate-400 hover:text-white transition-colors"
              title="New session"
            >
              <RotateCcw className="w-4 h-4" />
            </button>
          </div>
        </div>

        {/* Messages */}
        <div className="flex-1 overflow-y-auto p-5 space-y-4">
          {messages.map((m) => (
            <div
              key={m.id}
              className={`flex ${m.role === 'user' ? 'justify-end' : 'justify-start'}`}
            >
              <div
                className={`max-w-[82%] rounded-2xl px-4 py-3 text-sm leading-relaxed ${
                  m.role === 'user'
                    ? 'bg-violet-600 text-white'
                    : 'bg-[#111836] border border-slate-700/70 text-slate-100'
                }`}
              >
                <p>{m.text}</p>
                {m.role === 'assistant' && (
                  <button
                    onClick={() => void playCoachVoice(m.text)}
                    className="mt-2 inline-flex items-center gap-1 text-[11px] text-sky-300 hover:text-white transition-colors"
                  >
                    <Volume2 className="w-3 h-3" />
                    Play voice
                  </button>
                )}
              </div>
            </div>
          ))}

          {sending && (
            <div className="text-xs text-slate-400 px-2">{selectedCoach.name} is thinking...</div>
          )}
          {transcribing && (
            <div className="text-xs text-sky-300 px-2">Transcribing your recording...</div>
          )}
          <div ref={bottomRef} />
        </div>

        {/* Errors / Notices */}
        {(error || statusNote) && (
          <div className="px-5 py-2 text-xs border-t border-slate-800 bg-[#080d20]">
            {error && <p className="text-rose-300">{error}</p>}
            {!error && statusNote && <p className="text-amber-300">{statusNote}</p>}
          </div>
        )}

        {/* Input Composer */}
        {!summary && (
          <form onSubmit={handleFormSubmit} className="p-4 border-t border-slate-800 flex items-center gap-2.5">
            <button
              type="button"
              onClick={recording ? stopRecording : () => void startRecording()}
              disabled={transcribing || sending}
              aria-label={recording ? 'Stop recording' : 'Record voice'}
              className={`w-11 h-11 rounded-xl flex items-center justify-center shrink-0 transition-colors ${
                recording
                  ? 'bg-rose-600 hover:bg-rose-500 text-white'
                  : 'bg-[#111836] hover:bg-violet-600/30 border border-slate-700 text-slate-200'
              }`}
            >
              {recording ? <Square className="w-4 h-4" /> : <Mic className="w-4 h-4" />}
            </button>
            <input
              type="text"
              value={inputText}
              onChange={(e) => setInputText(e.target.value)}
              placeholder={recording ? 'Listening... click stop when finished' : 'Type or record your reply in English...'}
              disabled={recording || sending}
              maxLength={1200}
              className="flex-1 px-4 py-2.5 rounded-xl bg-[#080d20] border border-slate-700 text-sm text-white placeholder-slate-500 focus:outline-none focus:border-violet-500"
            />
            <button
              type="submit"
              disabled={!inputText.trim() || sending || recording}
              className="w-11 h-11 rounded-xl bg-violet-600 hover:bg-violet-500 text-white flex items-center justify-center shrink-0 transition-colors disabled:opacity-50"
              aria-label="Send message"
            >
              <Send className="w-4 h-4" />
            </button>
          </form>
        )}
      </section>

      {/* Coaching Feedback / Summary Column */}
      <aside className="lg:col-span-4 space-y-5">
        {summary ? (
          <div className="rounded-2xl border border-violet-500/40 bg-[#0b1026] p-6 space-y-5">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2">
                <Award className="w-5 h-5 text-sky-300" />
                <h3 className="font-display text-lg font-bold text-white">Session Summary</h3>
              </div>
              <span className="font-display text-2xl font-bold text-sky-300 tabular-nums">
                {summary.overallScore}%
              </span>
            </div>

            <div className="grid grid-cols-2 gap-3 text-xs">
              <div className="rounded-lg bg-[#080d20] border border-slate-800 p-3">
                <p className="text-slate-400">Grammar</p>
                <p className="text-base font-bold text-white tabular-nums mt-0.5">{summary.grammarAccuracy}%</p>
              </div>
              <div className="rounded-lg bg-[#080d20] border border-slate-800 p-3">
                <p className="text-slate-400">Range</p>
                <p className="text-xs font-semibold text-violet-200 mt-1">{summary.vocabularyRange}</p>
              </div>
            </div>

            <p className="text-xs text-slate-300 leading-relaxed">{summary.summary}</p>

            <div>
              <p className="text-xs font-semibold text-emerald-300 mb-2">Strengths</p>
              <ul className="space-y-1 text-xs text-slate-300">
                {summary.strengths.map((s) => (
                  <li key={s} className="flex items-start gap-1.5">
                    <CheckCircle2 className="w-3.5 h-3.5 text-emerald-400 shrink-0 mt-0.5" />
                    {s}
                  </li>
                ))}
              </ul>
            </div>

            <div>
              <p className="text-xs font-semibold text-amber-300 mb-2">Next Focus Areas</p>
              <ul className="space-y-1 text-xs text-slate-300">
                {summary.focusAreas.map((f) => (
                  <li key={f}>• {f}</li>
                ))}
              </ul>
            </div>

            <div className="pt-4 border-t border-slate-800">
              <p className="text-xs text-slate-400">Recommended Next Topic</p>
              <p className="text-sm font-semibold text-white mt-0.5">{summary.recommendedNextTopic}</p>
            </div>

            <button
              onClick={resetSession}
              className="w-full py-2.5 rounded-lg bg-violet-600 hover:bg-violet-500 text-white text-sm font-semibold transition-colors"
            >
              Start New Session
            </button>
          </div>
        ) : (
          <div className="rounded-2xl border border-slate-800 bg-[#0b1026] p-6 space-y-5">
            <div>
              <h3 className="font-display text-lg font-bold text-white">Live Coach Notes</h3>
              <p className="text-xs text-slate-400 mt-0.5">
                Instant corrections &amp; upgrades appear after each turn.
              </p>
            </div>

            {!latestFeedback ? (
              <p className="text-xs text-slate-500 py-8 text-center border border-dashed border-slate-800 rounded-xl">
                Reply to {selectedCoach.name} using voice or text to receive tailored coaching feedback.
              </p>
            ) : (
              <>
                <div className="flex items-center justify-between pb-3 border-b border-slate-800">
                  <span className="text-xs text-slate-400">Latest Grammar Accuracy</span>
                  <span className="font-mono text-lg font-bold text-sky-300 tabular-nums">
                    {latestFeedback.grammarScore ?? '—'}%
                  </span>
                </div>

                {latestFeedback.fluencyNote && (
                  <p className="text-xs text-slate-300 leading-relaxed">{latestFeedback.fluencyNote}</p>
                )}

                {latestFeedback.corrections && latestFeedback.corrections.length > 0 && (
                  <div className="space-y-2">
                    <p className="text-xs font-semibold text-violet-300">Gentle Corrections</p>
                    {latestFeedback.corrections.map((c, idx) => (
                      <div key={idx} className="rounded-lg bg-[#080d20] border border-slate-800 p-3 text-xs">
                        <p className="text-rose-300 line-through">{c.original}</p>
                        <p className="text-emerald-300 font-medium mt-0.5">{c.corrected}</p>
                        <p className="text-slate-400 mt-1">{c.explanation}</p>
                      </div>
                    ))}
                  </div>
                )}

                {latestFeedback.vocabularySuggestions && latestFeedback.vocabularySuggestions.length > 0 && (
                  <div className="space-y-2">
                    <p className="text-xs font-semibold text-sky-300">Vocabulary Upgrades</p>
                    {latestFeedback.vocabularySuggestions.map((v, idx) => (
                      <div key={idx} className="rounded-lg bg-[#080d20] border border-slate-800 p-3 text-xs">
                        <p className="text-white font-semibold">{v.word}</p>
                        <p className="text-slate-400 mt-0.5">{v.meaning}</p>
                        <p className="text-slate-300 italic mt-1">&ldquo;{v.example}&rdquo;</p>
                      </div>
                    ))}
                  </div>
                )}

                {latestFeedback.pronunciationTip && (
                  <div className="rounded-lg bg-violet-950/30 border border-violet-500/25 p-3 text-xs">
                    <p className="font-semibold text-violet-200 mb-1">Pronunciation &amp; Rhythm</p>
                    <p className="text-slate-300 leading-relaxed">{latestFeedback.pronunciationTip}</p>
                  </div>
                )}
              </>
            )}
          </div>
        )}
      </aside>
    </div>
  );
}
