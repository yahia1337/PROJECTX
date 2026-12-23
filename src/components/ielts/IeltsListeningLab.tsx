import { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  CheckCircle2,
  Clock,
  FileAudio,
  Headphones,
  Loader2,
  Pause,
  Play,
  RotateCcw,
  Sparkles,
  Volume2,
  XCircle,
} from 'lucide-react';
import { useAuth } from '../AuthContext';
import { IELTS_LISTENING_SECTIONS } from '../../data/ieltsContent';
import { logAiUsage } from '../../lib/aiUsage';
import { authFetch } from '../../lib/authFetch';
import {
  IeltsDifficultyTier,
  IeltsListeningSection,
  IeltsTrack,
  accuracyToIeltsBand,
  formatBand,
  isAcceptedIeltsAnswer,
} from '../../types/ielts';

export interface IeltsListeningSubmissionPayload {
  taskId: string;
  title: string;
  track: IeltsTrack;
  difficulty: IeltsDifficultyTier;
  simulationMode: boolean;
  practiceBand: number;
  accuracyPct: number;
  rawScore: number;
  maxScore: number;
  durationSeconds: number;
  strengths: string[];
  improvements: string[];
}

interface IeltsListeningLabProps {
  track: IeltsTrack;
  initialTaskId?: string;
  simulationMode?: boolean;
  embeddedInMock?: boolean;
  onCompleteAttempt: (payload: IeltsListeningSubmissionPayload) => Promise<void> | void;
}

export function IeltsListeningLab({
  track,
  initialTaskId,
  simulationMode: forcedSimulationMode,
  embeddedInMock = false,
  onCompleteAttempt,
}: IeltsListeningLabProps) {
  const { user } = useAuth();
  const [selectedId, setSelectedId] = useState<string>(() => {
    const match = IELTS_LISTENING_SECTIONS.find((s) => s.id === initialTaskId);
    return match?.id ?? IELTS_LISTENING_SECTIONS[0].id;
  });

  useEffect(() => {
    if (initialTaskId && IELTS_LISTENING_SECTIONS.some((s) => s.id === initialTaskId)) {
      setSelectedId(initialTaskId);
    }
  }, [initialTaskId]);

  const section: IeltsListeningSection = useMemo(
    () =>
      IELTS_LISTENING_SECTIONS.find((s) => s.id === selectedId) ??
      IELTS_LISTENING_SECTIONS[0],
    [selectedId]
  );

  const [simulationMode, setSimulationMode] = useState<boolean>(Boolean(forcedSimulationMode));
  useEffect(() => {
    if (typeof forcedSimulationMode === 'boolean') {
      setSimulationMode(forcedSimulationMode);
    }
  }, [forcedSimulationMode]);

  const [answers, setAnswers] = useState<Record<string, string>>({});
  const [secondsLeft, setSecondsLeft] = useState<number>(section.recommendedMinutes * 60);
  const [submitted, setSubmitted] = useState<boolean>(false);
  const [submitting, setSubmitting] = useState<boolean>(false);

  // Audio synthesis & playback state
  const [audioUrl, setAudioUrl] = useState<string | null>(null);
  const [generatingAudio, setGeneratingAudio] = useState<boolean>(false);
  const [audioError, setAudioError] = useState<string | null>(null);
  const [isPlaying, setIsPlaying] = useState<boolean>(false);
  const [playCount, setPlayCount] = useState<number>(0);
  const [playbackRate, setPlaybackRate] = useState<number>(1.0);
  const [currentTime, setCurrentTime] = useState<number>(0);
  const [duration, setDuration] = useState<number>(0);
  const [speechFallbackPlaying, setSpeechFallbackPlaying] = useState<boolean>(false);

  const [aiExplanations, setAiExplanations] = useState<
    Record<string, { explanation: string; strategyTip: string }>
  >({});
  const [explainingId, setExplainingId] = useState<string | null>(null);

  const audioElRef = useRef<HTMLAudioElement | null>(null);
  const audioUrlRef = useRef<string | null>(null);

  function cleanupAudio() {
    if (audioElRef.current) {
      audioElRef.current.pause();
    }
    if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
      window.speechSynthesis.cancel();
    }
    if (audioUrlRef.current) {
      URL.revokeObjectURL(audioUrlRef.current);
      audioUrlRef.current = null;
    }
    setAudioUrl(null);
    setIsPlaying(false);
    setSpeechFallbackPlaying(false);
    setCurrentTime(0);
    setDuration(0);
  }

  useEffect(() => {
    cleanupAudio();
    setAnswers({});
    setSecondsLeft(section.recommendedMinutes * 60);
    setSubmitted(false);
    setPlayCount(0);
    setAudioError(null);
    setAiExplanations({});
  }, [section.id, section.recommendedMinutes]);

  useEffect(() => {
    return () => {
      cleanupAudio();
    };
  }, []);

  useEffect(() => {
    if (submitted) return;
    const id = window.setInterval(() => {
      setSecondsLeft((prev) => (prev > 0 ? prev - 1 : 0));
    }, 1000);
    return () => window.clearInterval(id);
  }, [submitted, section.id]);

  function formatClock(sec: number): string {
    const m = Math.floor(sec / 60);
    const s = Math.floor(sec % 60);
    return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
  }

  async function ensureListeningAudio(): Promise<string | null> {
    if (audioUrl) return audioUrl;
    setGeneratingAudio(true);
    setAudioError(null);
    try {
      const res = await authFetch('/api/ielts/listening-audio', {
        method: 'POST',
        body: JSON.stringify({
          sectionId: section.id,
          speakers: section.speakers,
          lines: section.scriptLines.map((l) => ({
            speaker: l.speaker,
            style: l.style,
            text: l.text,
          })),
        }),
      });
      const data = (await res.json()) as {
        audioBase64?: string;
        mimeType?: string;
        usage?: { model?: string; estimatedTokens?: number };
        error?: string;
      };
      if (!res.ok || !data.audioBase64) {
        throw new Error(data.error || 'Unable to synthesize listening recording.');
      }

      if (user?.uid) {
        void logAiUsage(
          'ielts_listening',
          data.usage?.model || 'gemini-3.8-flash-tts',
          data.usage?.estimatedTokens || 240
        );
      }

      const binary = atob(data.audioBase64);
      const bytes = new Uint8Array(binary.length);
      for (let i = 0; i < binary.length; i++) {
        bytes[i] = binary.charCodeAt(i);
      }
      const blob = new Blob([bytes], { type: data.mimeType || 'audio/wav' });
      const url = URL.createObjectURL(blob);
      audioUrlRef.current = url;
      setAudioUrl(url);
      return url;
    } catch (err) {
      setAudioError(
        err instanceof Error
          ? err.message
          : 'Server audio recording unavailable. You can use browser voice playback below.'
      );
      return null;
    } finally {
      setGeneratingAudio(false);
    }
  }

  async function handlePlayPause() {
    if (simulationMode && playCount >= 1 && !isPlaying && currentTime === 0) {
      setAudioError('Exam Simulation lock: Official IELTS listening recordings play only once.');
      return;
    }

    if (audioElRef.current && audioUrl) {
      if (isPlaying) {
        audioElRef.current.pause();
        setIsPlaying(false);
      } else {
        audioElRef.current.playbackRate = playbackRate;
        await audioElRef.current.play();
        setIsPlaying(true);
      }
      return;
    }

    const generated = await ensureListeningAudio();
    if (generated) {
      setTimeout(() => {
        if (audioElRef.current) {
          audioElRef.current.playbackRate = playbackRate;
          void audioElRef.current.play();
          setIsPlaying(true);
        }
      }, 60);
    }
  }

  function handleFallbackSpeech() {
    if (typeof window === 'undefined' || !('speechSynthesis' in window)) {
      setAudioError('Browser speech synthesis is unavailable here.');
      return;
    }
    if (speechFallbackPlaying) {
      window.speechSynthesis.cancel();
      setSpeechFallbackPlaying(false);
      return;
    }
    if (simulationMode && playCount >= 1) {
      setAudioError('Exam Simulation lock: Recording already played once.');
      return;
    }

    window.speechSynthesis.cancel();
    setSpeechFallbackPlaying(true);
    setPlayCount((c) => c + 1);
    const fullText = section.scriptLines.map((l) => `${l.speaker}: ${l.text}`).join('. ');
    const utterance = new SpeechSynthesisUtterance(fullText);
    utterance.rate = playbackRate;
    utterance.lang = 'en-GB';
    utterance.onend = () => setSpeechFallbackPlaying(false);
    utterance.onerror = () => setSpeechFallbackPlaying(false);
    window.speechSynthesis.speak(utterance);
  }

  const evaluationResult = useMemo(() => {
    const items = section.questions.map((q) => {
      const userAnswer = answers[q.id] ?? '';
      const correct = isAcceptedIeltsAnswer(userAnswer, q.acceptedAnswers, q.maxWords);
      return { question: q, userAnswer, correct };
    });
    const rawScore = items.filter((i) => i.correct).length;
    const maxScore = items.length;
    const accuracyPct = maxScore > 0 ? Math.round((rawScore / maxScore) * 100) : 0;
    const practiceBand = accuracyToIeltsBand(accuracyPct, track, 'listening', section.difficulty);
    return { items, rawScore, maxScore, accuracyPct, practiceBand };
  }, [answers, section, track]);

  async function handleSubmit() {
    if (submitted || submitting) return;
    setSubmitting(true);
    setSubmitted(true);

    const strengths =
      evaluationResult.rawScore >= Math.ceil(evaluationResult.maxScore * 0.7)
        ? [`Strong detail tracking on Section ${section.sectionNumber} (${evaluationResult.rawScore}/${evaluationResult.maxScore}).`]
        : [`Completed Section ${section.sectionNumber} active listening check.`];

    const missedCount = evaluationResult.maxScore - evaluationResult.rawScore;
    const improvements =
      missedCount > 0
        ? [`Review transcript lines marked for ${missedCount} missed item${missedCount > 1 ? 's' : ''} to spot distractors.`]
        : ['Accurate capture across every distractor — advance to next section.'];

    const durationSeconds = Math.max(15, section.recommendedMinutes * 60 - secondsLeft);

    try {
      await onCompleteAttempt({
        taskId: section.id,
        title: section.title,
        track,
        difficulty: section.difficulty,
        simulationMode,
        practiceBand: evaluationResult.practiceBand,
        accuracyPct: evaluationResult.accuracyPct,
        rawScore: evaluationResult.rawScore,
        maxScore: evaluationResult.maxScore,
        durationSeconds,
        strengths,
        improvements,
      });
    } finally {
      setSubmitting(false);
    }
  }

  async function handleAskTutor(questionId: string) {
    const item = evaluationResult.items.find((i) => i.question.id === questionId);
    if (!item || explainingId) return;
    setExplainingId(questionId);
    const evidenceLine = section.scriptLines[item.question.evidenceLineIndex];
    try {
      const res = await authFetch('/api/ielts/explain-item', {
        method: 'POST',
        body: JSON.stringify({
          skill: 'listening',
          questionPrompt: item.question.prompt,
          evidenceExcerpt: evidenceLine ? `${evidenceLine.speaker}: ${evidenceLine.text}` : '',
          userAnswer: item.userAnswer || '(blank)',
          acceptedAnswer: item.question.acceptedAnswers[0],
        }),
      });
      const data = (await res.json()) as {
        explanation?: string;
        strategyTip?: string;
        usage?: { model?: string; estimatedTokens?: number };
      };
      if (res.ok && data.explanation) {
        if (user?.uid) {
          void logAiUsage(
            'ielts_explain',
            data.usage?.model || 'gemini-3.5-flash-lite',
            data.usage?.estimatedTokens || 160
          );
        }
        setAiExplanations((prev) => ({
          ...prev,
          [questionId]: {
            explanation: data.explanation!,
            strategyTip: data.strategyTip || '',
          },
        }));
      }
    } finally {
      setExplainingId(null);
    }
  }

  const evidenceLineIndices = useMemo(
    () => new Set(section.questions.map((q) => q.evidenceLineIndex)),
    [section]
  );

  return (
    <div className="space-y-5">
      {/* Header */}
      <div className="rounded-2xl border border-slate-800/90 bg-[#0b1026]/95 p-5">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2 text-xs font-mono text-slate-400">
              <span>Listening Section {section.sectionNumber}</span>
              <span>·</span>
              <span className="capitalize">{section.difficulty}</span>
              <span>·</span>
              <span>{section.speakers.length > 1 ? 'Multi-Speaker Dialogue' : 'Monologue'}</span>
              <span>·</span>
              <span className="tabular-nums">{section.questions.length} items</span>
            </div>
            <h2 className="mt-1 text-xl font-semibold tracking-tight text-white">
              {section.title}
            </h2>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {!embeddedInMock && (
              <button
                type="button"
                onClick={() => setSimulationMode((v) => !v)}
                className={`rounded-lg border px-3 py-2 text-xs font-medium whitespace-nowrap transition ${
                  simulationMode
                    ? 'border-amber-400/50 bg-amber-500/15 text-amber-200'
                    : 'border-slate-700/80 bg-[#080d20] text-slate-300 hover:border-slate-600'
                }`}
              >
                {simulationMode ? 'Exam 1-Play Lock: ON' : 'Practice Mode'}
              </button>
            )}
            <div className="inline-flex items-center gap-1.5 rounded-lg border border-slate-800 bg-[#080d20] px-3 py-1.5 font-mono text-xs text-slate-200 tabular-nums">
              <Clock className="h-3.5 w-3.5 text-sky-400" />
              {formatClock(secondsLeft)}
            </div>
          </div>
        </div>

        {!embeddedInMock && (
          <div className="mt-4 flex flex-wrap gap-2 border-t border-slate-800/80 pt-4">
            {IELTS_LISTENING_SECTIONS.map((s) => (
              <button
                key={s.id}
                type="button"
                onClick={() => setSelectedId(s.id)}
                className={`rounded-lg border px-3 py-1.5 text-xs font-medium whitespace-nowrap transition ${
                  s.id === section.id
                    ? 'border-violet-500/70 bg-violet-500/15 text-white'
                    : 'border-slate-800 bg-[#080d20] text-slate-400 hover:text-slate-200'
                }`}
              >
                Section {s.sectionNumber}
              </button>
            ))}
          </div>
        )}
      </div>

      {/* Studio Audio Deck */}
      <div className="rounded-2xl border border-slate-800/90 bg-[#0b1026]/95 p-5">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div className="flex items-center gap-3.5">
            <button
              type="button"
              onClick={handlePlayPause}
              disabled={generatingAudio}
              className="flex h-12 w-12 shrink-0 items-center justify-center rounded-xl bg-sky-600 text-white transition hover:bg-sky-500 disabled:opacity-60"
            >
              {generatingAudio ? (
                <Loader2 className="h-5 w-5 animate-spin" />
              ) : isPlaying ? (
                <Pause className="h-5 w-5" />
              ) : (
                <Play className="h-5 w-5 translate-x-0.5" />
              )}
            </button>
            <div>
              <p className="text-sm font-semibold text-white">
                {generatingAudio
                  ? 'Synthesizing Studio IELTS Recording...'
                  : audioUrl
                    ? isPlaying
                      ? 'Playing IELTS Audio Track'
                      : 'Recording Ready'
                    : 'Press Play to Generate & Stream Recording'}
              </p>
              <p className="mt-0.5 text-xs text-slate-400">{section.context}</p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {!simulationMode && (
              <div className="inline-flex rounded-xl border border-slate-800 bg-[#080d20] p-1">
                {[0.9, 1.0, 1.1].map((rate) => (
                  <button
                    key={rate}
                    type="button"
                    onClick={() => {
                      setPlaybackRate(rate);
                      if (audioElRef.current) audioElRef.current.playbackRate = rate;
                    }}
                    className={`rounded-lg px-3 py-1.5 min-h-[38px] font-mono text-xs transition ${
                      playbackRate === rate
                        ? 'bg-violet-600 text-white'
                        : 'text-slate-400 hover:text-white'
                    }`}
                  >
                    {rate.toFixed(1)}x
                  </button>
                ))}
              </div>
            )}

            <span className="font-mono text-xs text-slate-400 tabular-nums">
              Plays: {playCount}{simulationMode ? '/1' : ''}
            </span>
          </div>
        </div>

        {/* Hidden HTML5 audio element driven cleanly */}
        {audioUrl && (
          <audio
            ref={audioElRef}
            src={audioUrl}
            onLoadedMetadata={(e) => setDuration(e.currentTarget.duration || 0)}
            onTimeUpdate={(e) => setCurrentTime(e.currentTarget.currentTime)}
            onEnded={() => {
              setIsPlaying(false);
              setPlayCount((c) => c + 1);
            }}
            onPause={() => setIsPlaying(false)}
            onPlay={() => setIsPlaying(true)}
            className="hidden"
          />
        )}

        {/* Progress Scrubber */}
        <div className="mt-4 flex items-center gap-3">
          <Headphones className="h-4 w-4 text-sky-400" />
          <input
            type="range"
            min={0}
            max={Math.max(1, duration)}
            step={0.5}
            disabled={!audioUrl || simulationMode}
            value={currentTime}
            onChange={(e) => {
              const t = Number(e.target.value);
              setCurrentTime(t);
              if (audioElRef.current) audioElRef.current.currentTime = t;
            }}
            className="h-1.5 flex-1 cursor-pointer accent-sky-500 disabled:cursor-default"
          />
          <span className="font-mono text-xs text-slate-300 tabular-nums">
            {formatClock(currentTime)} / {formatClock(duration)}
          </span>
        </div>

        {audioError && (
          <div className="mt-3 flex flex-wrap items-center justify-between gap-3 rounded-xl border border-amber-500/40 bg-amber-500/10 p-3 text-xs text-amber-200">
            <div className="flex items-center gap-2">
              <AlertCircle className="h-4 w-4 shrink-0" />
              <span>{audioError}</span>
            </div>
            <button
              type="button"
              onClick={handleFallbackSpeech}
              className="inline-flex items-center gap-1.5 rounded-lg border border-amber-400/40 bg-amber-500/15 px-3 py-1.5 text-xs font-medium text-amber-100 hover:bg-amber-500/25"
            >
              <Volume2 className="h-3.5 w-3.5" />
              {speechFallbackPlaying ? 'Stop Browser Narrator' : 'Use Browser Voice Fallback'}
            </button>
          </div>
        )}
      </div>

      {/* Question Sheet + Post-Submit Transcript */}
      <div className="grid grid-cols-1 gap-4 sm:gap-5 lg:grid-cols-12">
        <div className={`rounded-2xl border border-slate-800/90 bg-[#0b1026]/95 p-4 sm:p-6 ${submitted ? 'lg:col-span-7' : 'lg:col-span-12'}`}>
          <div className="flex items-center justify-between border-b border-slate-800/80 pb-3">
            <h3 className="text-sm font-semibold uppercase tracking-wider text-violet-300">
              Listening Questions
            </h3>
            {submitted && (
              <span className="font-mono text-xs text-emerald-300 tabular-nums">
                Score {evaluationResult.rawScore}/{evaluationResult.maxScore} · Practice Band{' '}
                {formatBand(evaluationResult.practiceBand)}
              </span>
            )}
          </div>

          <div className="mt-4 grid grid-cols-1 gap-4 md:grid-cols-2">
            {section.questions.map((q) => {
              const userVal = answers[q.id] ?? '';
              const resultItem = evaluationResult.items.find((i) => i.question.id === q.id);
              const isCorrect = Boolean(resultItem?.correct);
              const aiNote = aiExplanations[q.id];

              return (
                <div
                  key={q.id}
                  className={`rounded-xl border p-4 ${
                    submitted
                      ? isCorrect
                        ? 'border-emerald-500/40 bg-emerald-500/5'
                        : 'border-rose-500/40 bg-rose-500/5'
                      : 'border-slate-800 bg-[#080d20]'
                  }`}
                >
                  <div className="flex items-center justify-between text-[11px] font-mono text-slate-400">
                    <span>
                      Q{q.number} ·{' '}
                      {q.type === 'form_gap'
                        ? `Note Completion (max ${q.maxWords ?? 2} words)`
                        : q.type === 'match'
                          ? 'Location / Match'
                          : 'Multiple Choice'}
                    </span>
                    {submitted && (
                      <span
                        className={`inline-flex items-center gap-1 font-semibold ${
                          isCorrect ? 'text-emerald-300' : 'text-rose-300'
                        }`}
                      >
                        {isCorrect ? <CheckCircle2 className="h-3.5 w-3.5" /> : <XCircle className="h-3.5 w-3.5" />}
                        {isCorrect ? 'Correct' : 'Missed'}
                      </span>
                    )}
                  </div>

                  <p className="mt-2 text-sm font-medium text-white">{q.prompt}</p>

                  {q.options ? (
                    <div className="mt-3 space-y-2">
                      {q.options.map((opt) => (
                        <button
                          key={opt}
                          type="button"
                          disabled={submitted}
                          onClick={() => setAnswers((prev) => ({ ...prev, [q.id]: opt }))}
                          className={`w-full min-h-[44px] rounded-xl border px-3 py-2.5 text-left text-xs transition ${
                            userVal === opt
                              ? 'border-violet-500 bg-violet-600/20 text-white'
                              : 'border-slate-800 bg-slate-900/70 text-slate-300 hover:border-slate-600'
                          }`}
                        >
                          {opt}
                        </button>
                      ))}
                    </div>
                  ) : (
                    <input
                      type="text"
                      disabled={submitted}
                      value={userVal}
                      onChange={(e) => setAnswers((prev) => ({ ...prev, [q.id]: e.target.value }))}
                      placeholder="Write exact word or number heard..."
                      className="mt-3 w-full min-h-[44px] rounded-xl border border-slate-700 bg-slate-950/70 px-3 py-2 text-sm text-white placeholder-slate-500 focus:border-violet-500 focus:outline-none"
                    />
                  )}

                  {submitted && (
                    <div className="mt-3 space-y-2 border-t border-slate-800/80 pt-3 text-xs">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <span className="text-slate-300">
                          Accepted:{' '}
                          <strong className="text-emerald-300">{q.acceptedAnswers[0]}</strong>
                        </span>
                        {!aiNote && (
                          <button
                            type="button"
                            onClick={() => handleAskTutor(q.id)}
                            disabled={explainingId === q.id}
                            className="inline-flex items-center gap-1 text-violet-300 hover:text-violet-200"
                          >
                            {explainingId === q.id ? (
                              <Loader2 className="h-3 w-3 animate-spin" />
                            ) : (
                              <Sparkles className="h-3 w-3" />
                            )}
                            Explain
                          </button>
                        )}
                      </div>
                      <p className="text-slate-400">{q.rationale}</p>
                      {aiNote && (
                        <div className="rounded-lg border border-violet-500/35 bg-violet-500/10 p-2.5 text-slate-200">
                          <p>{aiNote.explanation}</p>
                          {aiNote.strategyTip && (
                            <p className="mt-1 text-sky-300">Tip: {aiNote.strategyTip}</p>
                          )}
                        </div>
                      )}
                    </div>
                  )}
                </div>
              );
            })}
          </div>

          <div className="mt-5 flex flex-wrap items-center justify-between gap-3 border-t border-slate-800/80 pt-4">
            {!submitted ? (
              <>
                <span className="text-xs text-slate-400">
                  Transcript unlocks automatically after submission for distractor verification.
                </span>
                <button
                  type="button"
                  onClick={handleSubmit}
                  disabled={submitting}
                  className="w-full sm:w-auto min-h-[44px] inline-flex items-center justify-center gap-2 rounded-xl bg-violet-600 px-5 py-2.5 text-sm font-semibold text-white transition hover:bg-violet-500 disabled:opacity-60"
                >
                  {submitting && <Loader2 className="h-4 w-4 animate-spin" />}
                  Submit Listening Answers
                </button>
              </>
            ) : (
              <>
                <div className="text-xs text-slate-300">
                  Estimated Practice Band:{' '}
                  <strong className="font-mono text-emerald-300 tabular-nums">
                    {formatBand(evaluationResult.practiceBand)}
                  </strong>{' '}
                  ({evaluationResult.accuracyPct}% · Not an Official IELTS Score)
                </div>
                {!embeddedInMock && (
                  <button
                    type="button"
                    onClick={() => {
                      setAnswers({});
                      setSubmitted(false);
                      setSecondsLeft(section.recommendedMinutes * 60);
                    }}
                    className="inline-flex items-center gap-1.5 rounded-lg border border-slate-700 bg-[#080d20] px-3 py-2 text-xs text-slate-200 hover:border-slate-500"
                  >
                    <RotateCcw className="h-3.5 w-3.5" />
                    Retry Section
                  </button>
                )}
              </>
            )}
          </div>
        </div>

        {/* Post-Submit Evidence Transcript */}
        {submitted && (
          <div className="rounded-2xl border border-slate-800/90 bg-[#0b1026]/95 p-4 sm:p-6 lg:col-span-5">
            <div className="flex items-center gap-2 border-b border-slate-800/80 pb-3 text-xs font-semibold uppercase tracking-wider text-sky-300">
              <FileAudio className="h-4 w-4" />
              Audio Transcript & Evidence Lines
            </div>
            <div className="mt-4 max-h-[520px] space-y-3 overflow-y-auto pr-1">
              {section.scriptLines.map((line, idx) => {
                const isEvidence = evidenceLineIndices.has(idx);
                return (
                  <div
                    key={idx}
                    className={`rounded-xl border p-3 text-xs leading-relaxed ${
                      isEvidence
                        ? 'border-amber-500/40 bg-amber-500/5 text-slate-100'
                        : 'border-slate-800/80 bg-[#080d20] text-slate-300'
                    }`}
                  >
                    <div className="mb-1 flex items-center justify-between font-mono text-[11px]">
                      <span className="font-semibold text-sky-300">{line.speaker}</span>
                      {isEvidence && <span className="text-amber-300">Answer Evidence</span>}
                    </div>
                    <p>{line.text}</p>
                  </div>
                );
              })}
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
