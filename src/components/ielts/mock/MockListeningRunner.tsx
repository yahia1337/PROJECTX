import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  CheckCircle2,
  Flag,
  Headphones,
  Loader2,
  Lock,
  Pause,
  Play,
  Volume2,
} from 'lucide-react';
import { useAuth } from '../../AuthContext';
import { logAiUsage } from '../../../lib/aiUsage';
import { authFetch } from '../../../lib/authFetch';
import {
  IeltsListeningQuestionType,
  IeltsListeningSection,
  IeltsTrack,
  accuracyToIeltsBand,
  isAcceptedIeltsAnswer,
} from '../../../types/ielts';
import {
  MockListeningBreakdown,
  MockListeningItemOutcome,
  MockListeningSectionStat,
} from './mockTypes';

interface MockListeningRunnerProps {
  track: IeltsTrack;
  sections: IeltsListeningSection[];
  allottedSeconds: number;
  remainingSeconds: number;
  largeText: boolean;
  onComplete: (breakdown: MockListeningBreakdown, timedOut: boolean) => void;
}

const QUESTION_TYPE_LABELS: Record<IeltsListeningQuestionType, string> = {
  form_gap: 'Form / Note Completion',
  mcq: 'Multiple Choice',
  match: 'Matching & Map Location',
};

export function MockListeningRunner({
  track,
  sections,
  allottedSeconds,
  remainingSeconds,
  largeText,
  onComplete,
}: MockListeningRunnerProps) {
  const { user } = useAuth();
  const [activeIdx, setActiveIdx] = useState<number>(0);
  const [answers, setAnswers] = useState<Record<string, string>>({});
  const [flaggedIds, setFlaggedIds] = useState<Record<string, boolean>>({});
  const [playedSections, setPlayedSections] = useState<Record<string, boolean>>({});
  const [playingSectionId, setPlayingSectionId] = useState<string | null>(null);
  const [synthesizingId, setSynthesizingId] = useState<string | null>(null);
  const [audioProgressPct, setAudioProgressPct] = useState<Record<string, number>>({});
  const [audioNotice, setAudioNotice] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState<boolean>(false);

  const audioUrlMapRef = useRef<Record<string, string>>({});
  const audioElRef = useRef<HTMLAudioElement | null>(null);
  const submittedOnceRef = useRef<boolean>(false);

  const activeSection = sections[activeIdx] ?? sections[0];

  const flattenedItems = useMemo(() => {
    const out: Array<{
      globalNumber: number;
      sectionIdx: number;
      section: IeltsListeningSection;
      question: IeltsListeningSection['questions'][number];
    }> = [];
    let counter = 1;
    sections.forEach((sec, sIdx) => {
      sec.questions.forEach((q) => {
        out.push({ globalNumber: counter++, sectionIdx: sIdx, section: sec, question: q });
      });
    });
    return out;
  }, [sections]);

  useEffect(() => {
    const urlMap = audioUrlMapRef.current;
    return () => {
      if (audioElRef.current) {
        audioElRef.current.pause();
        audioElRef.current = null;
      }
      if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
        window.speechSynthesis.cancel();
      }
      Object.values(urlMap).forEach((url) => URL.revokeObjectURL(url));
    };
  }, []);

  const stopActiveAudio = useCallback(() => {
    if (audioElRef.current) {
      audioElRef.current.pause();
      audioElRef.current = null;
    }
    if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
      window.speechSynthesis.cancel();
    }
    setPlayingSectionId(null);
  }, []);

  const buildBreakdownAndFinish = useCallback(
    (timedOut: boolean) => {
      if (submittedOnceRef.current) return;
      submittedOnceRef.current = true;
      setSubmitting(true);
      stopActiveAudio();

      const itemOutcomes: MockListeningItemOutcome[] = flattenedItems.map((entry) => {
        const userAnswer = answers[entry.question.id] ?? '';
        const correct = isAcceptedIeltsAnswer(
          userAnswer,
          entry.question.acceptedAnswers,
          entry.question.maxWords
        );
        const evLine = entry.section.scriptLines[entry.question.evidenceLineIndex];
        return {
          globalNumber: entry.globalNumber,
          sectionNumber: entry.section.sectionNumber,
          sectionTitle: entry.section.title,
          questionId: entry.question.id,
          type: entry.question.type,
          prompt: entry.question.prompt,
          userAnswer,
          acceptedAnswers: entry.question.acceptedAnswers,
          correct,
          evidenceLine: evLine ? `${evLine.speaker}: "${evLine.text}"` : '',
          rationale: entry.question.rationale,
        };
      });

      const sectionStats: MockListeningSectionStat[] = sections.map((sec) => {
        const secItems = itemOutcomes.filter((i) => i.sectionNumber === sec.sectionNumber);
        const rawScore = secItems.filter((i) => i.correct).length;
        const maxScore = secItems.length;
        const accuracyPct = maxScore > 0 ? Math.round((rawScore / maxScore) * 100) : 0;
        const practiceBand = accuracyToIeltsBand(accuracyPct, track, 'listening', sec.difficulty);
        return {
          sectionNumber: sec.sectionNumber,
          title: sec.title,
          rawScore,
          maxScore,
          accuracyPct,
          practiceBand,
        };
      });

      const totalRaw = itemOutcomes.filter((i) => i.correct).length;
      const totalMax = itemOutcomes.length;
      const overallAccuracy = totalMax > 0 ? Math.round((totalRaw / totalMax) * 100) : 0;
      const overallDifficulty = sections.length > 1 ? 'advanced' : sections[0].difficulty;
      const overallBand = accuracyToIeltsBand(
        overallAccuracy,
        track,
        'listening',
        overallDifficulty
      );

      const typeKeys: IeltsListeningQuestionType[] = ['form_gap', 'mcq', 'match'];
      const byQuestionType = typeKeys
        .map((t) => {
          const matching = itemOutcomes.filter((i) => i.type === t);
          if (matching.length === 0) return null;
          const correct = matching.filter((i) => i.correct).length;
          return {
            type: t,
            label: QUESTION_TYPE_LABELS[t],
            correct,
            total: matching.length,
            accuracyPct: Math.round((correct / matching.length) * 100),
          };
        })
        .filter((x): x is NonNullable<typeof x> => Boolean(x));

      const durationSeconds = Math.max(15, allottedSeconds - remainingSeconds);
      onComplete(
        {
          practiceBand: overallBand,
          rawScore: totalRaw,
          maxScore: totalMax,
          accuracyPct: overallAccuracy,
          durationSeconds,
          allottedSeconds,
          timedOut,
          sectionStats,
          byQuestionType,
          items: itemOutcomes,
        },
        timedOut
      );
    },
    [allottedSeconds, answers, flattenedItems, onComplete, remainingSeconds, sections, stopActiveAudio, track]
  );

  useEffect(() => {
    if (remainingSeconds <= 0 && !submittedOnceRef.current) {
      buildBreakdownAndFinish(true);
    }
  }, [remainingSeconds, buildBreakdownAndFinish]);

  function playWebSpeechFallback(section: IeltsListeningSection) {
    if (typeof window === 'undefined' || !('speechSynthesis' in window)) {
      setAudioNotice('Audio playback is unavailable in this browser environment.');
      return;
    }
    stopActiveAudio();
    setPlayedSections((prev) => ({ ...prev, [section.id]: true }));
    setPlayingSectionId(section.id);

    const text = section.scriptLines.map((l) => `${l.speaker}: ${l.text}`).join('. ');
    const utterance = new SpeechSynthesisUtterance(text);
    utterance.lang = 'en-GB';
    utterance.rate = 0.98;
    utterance.onend = () => {
      setPlayingSectionId(null);
      setAudioProgressPct((prev) => ({ ...prev, [section.id]: 100 }));
    };
    utterance.onerror = () => {
      setPlayingSectionId(null);
    };
    window.speechSynthesis.speak(utterance);
  }

  async function handleStartExamRecording(section: IeltsListeningSection) {
    if (playingSectionId === section.id) {
      if (audioElRef.current) {
        audioElRef.current.pause();
        setPlayingSectionId(null);
      } else if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
        window.speechSynthesis.cancel();
        setPlayingSectionId(null);
      }
      return;
    }

    if (playedSections[section.id]) {
      setAudioNotice('Exam lock active: Official IELTS recordings play once per section.');
      return;
    }

    stopActiveAudio();
    setAudioNotice(null);

    let url = audioUrlMapRef.current[section.id];
    if (!url) {
      setSynthesizingId(section.id);
      try {
        const res = await authFetch('/api/ielts/listening-audio', {
          method: 'POST',
          body: JSON.stringify({
            sectionId: section.id,
            speakers: section.speakers,
            lines: section.scriptLines,
          }),
        });
        const data = (await res.json()) as {
          audioBase64?: string;
          mimeType?: string;
          usage?: { model?: string; estimatedTokens?: number };
          error?: string;
        };
        if (!res.ok || !data.audioBase64) {
          throw new Error(data.error || 'Recording studio synthesis failed.');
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
        url = URL.createObjectURL(new Blob([bytes], { type: data.mimeType || 'audio/wav' }));
        audioUrlMapRef.current[section.id] = url;
      } catch (err) {
        setSynthesizingId(null);
        setAudioNotice(
          err instanceof Error
            ? `${err.message} Using fallback voice playback.`
            : 'Using browser voice playback for this section.'
        );
        playWebSpeechFallback(section);
        return;
      } finally {
        setSynthesizingId(null);
      }
    }

    const audio = new Audio(url);
    audioElRef.current = audio;
    setPlayedSections((prev) => ({ ...prev, [section.id]: true }));
    setPlayingSectionId(section.id);

    audio.ontimeupdate = () => {
      if (audio.duration > 0) {
        const pct = Math.min(100, Math.round((audio.currentTime / audio.duration) * 100));
        setAudioProgressPct((prev) => ({ ...prev, [section.id]: pct }));
      }
    };
    audio.onended = () => {
      setPlayingSectionId(null);
      setAudioProgressPct((prev) => ({ ...prev, [section.id]: 100 }));
    };
    audio.onerror = () => {
      setPlayingSectionId(null);
      setAudioNotice('Audio playback interrupted. Verify speaker output.');
    };
    await audio.play();
  }

  function jumpToQuestion(item: (typeof flattenedItems)[number]) {
    setActiveIdx(item.sectionIdx);
    const el = document.getElementById(`mock_listen_q_${item.question.id}`);
    if (el) {
      setTimeout(() => el.scrollIntoView({ behavior: 'smooth', block: 'center' }), 40);
    }
  }

  const answeredCount = flattenedItems.filter((i) => Boolean((answers[i.question.id] || '').trim())).length;
  const activeQuestionsWithGlobal = flattenedItems.filter((f) => f.sectionIdx === activeIdx);
  const isPlayed = Boolean(playedSections[activeSection.id]);
  const isPlaying = playingSectionId === activeSection.id;
  const isSynth = synthesizingId === activeSection.id;
  const pct = audioProgressPct[activeSection.id] ?? 0;

  return (
    <div className="space-y-5">
      {/* Section Tabs */}
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-slate-800 bg-[#0b1026] p-3.5">
        <div className="flex flex-wrap items-center gap-1.5">
          {sections.map((sec, idx) => {
            const secAnswered = sec.questions.filter((q) => Boolean((answers[q.id] || '').trim())).length;
            const secPlayed = Boolean(playedSections[sec.id]);
            return (
              <button
                key={sec.id}
                type="button"
                onClick={() => setActiveIdx(idx)}
                className={`inline-flex items-center gap-2 rounded-lg border px-3 py-2 text-xs font-medium whitespace-nowrap transition ${
                  activeIdx === idx
                    ? 'border-amber-400/60 bg-amber-500/15 text-white'
                    : 'border-slate-800 bg-[#080d20] text-slate-300 hover:border-slate-700'
                }`}
              >
                <span>Part {sec.sectionNumber}</span>
                <span className="font-mono text-[11px] text-slate-400 tabular-nums">
                  {secAnswered}/{sec.questions.length}
                </span>
                {secPlayed && <Lock className="h-3 w-3 text-slate-400" />}
              </button>
            );
          })}
        </div>
        <div className="text-xs font-mono text-slate-400 tabular-nums">
          {answeredCount}/{flattenedItems.length} answered · 1-Play Exam Lock active
        </div>
      </div>

      {/* Audio Deck for Active Section */}
      <div className="rounded-xl border border-slate-800 bg-[#0b1026] p-5 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div className="min-w-0">
            <p className="text-xs font-mono text-amber-300">
              Listening Part {activeSection.sectionNumber} of {sections.length} · Strict 1-Play Rule
            </p>
            <h2 className="mt-0.5 text-lg font-semibold text-white">{activeSection.title}</h2>
            <p className="mt-0.5 text-xs text-slate-400">{activeSection.context}</p>
          </div>

          <button
            type="button"
            onClick={() => void handleStartExamRecording(activeSection)}
            disabled={isSynth || (isPlayed && !isPlaying)}
            className={`inline-flex items-center gap-2 rounded-xl px-4 py-2.5 text-sm font-semibold whitespace-nowrap transition ${
              isPlayed && !isPlaying
                ? 'border border-slate-700 bg-slate-900 text-slate-400 cursor-not-allowed'
                : isPlaying
                  ? 'bg-amber-600 text-white hover:bg-amber-500'
                  : 'bg-violet-600 text-white hover:bg-violet-500'
            }`}
          >
            {isSynth ? (
              <Loader2 className="h-4 w-4 animate-spin" />
            ) : isPlaying ? (
              <Pause className="h-4 w-4" />
            ) : isPlayed ? (
              <Lock className="h-4 w-4" />
            ) : (
              <Play className="h-4 w-4" />
            )}
            {isSynth
              ? 'Loading Recording...'
              : isPlaying
                ? 'Pause Audio'
                : isPlayed
                  ? 'Played 1/1 · Locked'
                  : `Play Part ${activeSection.sectionNumber} Audio`}
          </button>
        </div>

        <div className="space-y-1.5">
          <div className="h-2 w-full overflow-hidden rounded-full bg-slate-900">
            <div
              className="h-full bg-amber-400 transition-all"
              style={{ width: `${pct}%` }}
            />
          </div>
          <div className="flex items-center justify-between text-[11px] font-mono text-slate-400 tabular-nums">
            <span className="inline-flex items-center gap-1.5">
              <Volume2 className="h-3.5 w-3.5 text-amber-300" />
              {isPlaying
                ? 'Recording playing — answer questions as you listen'
                : isPlayed
                  ? 'Recording completed under exam rules'
                  : 'Read questions below before starting audio'}
            </span>
            <span>{pct}%</span>
          </div>
        </div>

        {audioNotice && (
          <div className="flex items-start gap-2 rounded-lg border border-amber-500/35 bg-amber-500/10 px-3 py-2 text-xs text-amber-200">
            <AlertCircle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
            <span>{audioNotice}</span>
          </div>
        )}
      </div>

      {/* Active Section Questions */}
      <div className="rounded-xl border border-slate-800 bg-[#0b1026] p-5 space-y-4">
        <div className="flex items-center justify-between border-b border-slate-800 pb-3">
          <div className="flex items-center gap-2 text-xs font-semibold uppercase tracking-wider text-slate-300">
            <Headphones className="h-4 w-4 text-amber-400" />
            Part {activeSection.sectionNumber} Questions
          </div>
          <span className="text-xs text-slate-400">Transcript hidden until full score report</span>
        </div>

        <div className="space-y-4">
          {activeQuestionsWithGlobal.map(({ globalNumber, question }) => {
            const val = answers[question.id] ?? '';
            const flagged = Boolean(flaggedIds[question.id]);
            return (
              <div
                id={`mock_listen_q_${question.id}`}
                key={question.id}
                className="rounded-xl border border-slate-800 bg-[#080d20] p-4 space-y-3"
              >
                <div className="flex items-start justify-between gap-3">
                  <div className="flex items-baseline gap-2.5">
                    <span className="font-mono text-xs font-semibold text-amber-300 tabular-nums">
                      Q{globalNumber}
                    </span>
                    <p className={`${largeText ? 'text-base' : 'text-sm'} font-medium text-white`}>
                      {question.prompt}
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() =>
                      setFlaggedIds((prev) => ({ ...prev, [question.id]: !prev[question.id] }))
                    }
                    className={`inline-flex items-center gap-1 rounded-md border px-2 py-1 text-[11px] whitespace-nowrap transition ${
                      flagged
                        ? 'border-amber-400/60 bg-amber-500/15 text-amber-200'
                        : 'border-slate-800 text-slate-400 hover:text-slate-200'
                    }`}
                  >
                    <Flag className="h-3 w-3" />
                    {flagged ? 'Flagged' : 'Flag'}
                  </button>
                </div>

                {question.type === 'form_gap' ? (
                  <div className="flex flex-wrap items-center gap-3">
                    <input
                      type="text"
                      value={val}
                      onChange={(e) =>
                        setAnswers((prev) => ({ ...prev, [question.id]: e.target.value }))
                      }
                      placeholder="Type exact word or number..."
                      className="w-full max-w-sm rounded-lg border border-slate-700 bg-[#060918] px-3.5 py-2 text-sm text-white placeholder-slate-500 focus:border-violet-500 focus:outline-none"
                    />
                    {question.maxWords && (
                      <span className="text-xs font-mono text-slate-400">
                        Max {question.maxWords} word{question.maxWords > 1 ? 's' : ''}
                      </span>
                    )}
                  </div>
                ) : (
                  <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                    {(question.options ?? []).map((opt) => {
                      const selected = val === opt;
                      return (
                        <button
                          key={opt}
                          type="button"
                          onClick={() =>
                            setAnswers((prev) => ({ ...prev, [question.id]: opt }))
                          }
                          className={`rounded-lg border px-3.5 py-2.5 text-left text-xs transition ${
                            selected
                              ? 'border-violet-500 bg-violet-600/20 text-white'
                              : 'border-slate-800 bg-[#060918] text-slate-300 hover:border-slate-700'
                          }`}
                        >
                          {opt}
                        </button>
                      );
                    })}
                  </div>
                )}
              </div>
            );
          })}
        </div>
      </div>

      {/* Bottom Question Palette & Submit Bar */}
      <div className="rounded-xl border border-slate-800 bg-[#0b1026] p-4 flex flex-wrap items-center justify-between gap-4">
        <div className="flex flex-wrap items-center gap-1.5">
          {flattenedItems.map((item) => {
            const done = Boolean((answers[item.question.id] || '').trim());
            const flagged = Boolean(flaggedIds[item.question.id]);
            const inActive = item.sectionIdx === activeIdx;
            return (
              <button
                key={item.question.id}
                type="button"
                onClick={() => jumpToQuestion(item)}
                className={`h-8 w-8 rounded-lg border font-mono text-xs tabular-nums transition ${
                  flagged
                    ? 'border-amber-400 bg-amber-500/20 text-amber-200'
                    : done
                      ? 'border-emerald-500/50 bg-emerald-500/15 text-emerald-200'
                      : inActive
                        ? 'border-violet-500/60 bg-violet-600/15 text-white'
                        : 'border-slate-800 bg-[#080d20] text-slate-400 hover:text-white'
                }`}
                title={`Part ${item.section.sectionNumber} · Question ${item.globalNumber}`}
              >
                {item.globalNumber}
              </button>
            );
          })}
        </div>

        <div className="flex items-center gap-3">
          {activeIdx < sections.length - 1 && (
            <button
              type="button"
              onClick={() => setActiveIdx((i) => Math.min(sections.length - 1, i + 1))}
              className="rounded-lg border border-slate-700 bg-[#080d20] px-4 py-2 text-xs font-medium text-slate-200 hover:border-slate-500 whitespace-nowrap"
            >
              Next Part
            </button>
          )}
          <button
            type="button"
            disabled={submitting}
            onClick={() => buildBreakdownAndFinish(false)}
            className="inline-flex items-center gap-2 rounded-xl bg-emerald-600 px-5 py-2.5 text-sm font-semibold text-white hover:bg-emerald-500 whitespace-nowrap disabled:opacity-50"
          >
            <CheckCircle2 className="h-4 w-4" />
            Submit Listening & Continue
          </button>
        </div>
      </div>
    </div>
  );
}
