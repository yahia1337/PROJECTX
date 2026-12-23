import { useEffect, useMemo, useState } from 'react';
import {
  AlertCircle,
  BookOpen,
  CheckCircle2,
  Clock,
  Highlighter,
  Loader2,
  RotateCcw,
  Sparkles,
  XCircle,
} from 'lucide-react';
import { useAuth } from '../AuthContext';
import { IELTS_READING_PASSAGES } from '../../data/ieltsContent';
import { logAiUsage } from '../../lib/aiUsage';
import { authFetch } from '../../lib/authFetch';
import {
  IeltsDifficultyTier,
  IeltsReadingPassage,
  IeltsTrack,
  accuracyToIeltsBand,
  formatBand,
  isAcceptedIeltsAnswer,
} from '../../types/ielts';

export interface IeltsReadingSubmissionPayload {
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

interface IeltsReadingLabProps {
  track: IeltsTrack;
  initialTaskId?: string;
  simulationMode?: boolean;
  embeddedInMock?: boolean;
  onCompleteAttempt: (payload: IeltsReadingSubmissionPayload) => Promise<void> | void;
}

export function IeltsReadingLab({
  track,
  initialTaskId,
  simulationMode: forcedSimulationMode,
  embeddedInMock = false,
  onCompleteAttempt,
}: IeltsReadingLabProps) {
  const { user } = useAuth();
  const passages = useMemo(
    () => IELTS_READING_PASSAGES.filter((p) => p.track === track),
    [track]
  );

  const [selectedId, setSelectedId] = useState<string>(() => {
    const match = passages.find((p) => p.id === initialTaskId);
    return match?.id ?? passages[0]?.id ?? IELTS_READING_PASSAGES[0].id;
  });

  useEffect(() => {
    if (initialTaskId && passages.some((p) => p.id === initialTaskId)) {
      setSelectedId(initialTaskId);
    } else if (!passages.some((p) => p.id === selectedId) && passages[0]) {
      setSelectedId(passages[0].id);
    }
  }, [initialTaskId, passages, selectedId]);

  const passage: IeltsReadingPassage = useMemo(
    () => passages.find((p) => p.id === selectedId) ?? passages[0] ?? IELTS_READING_PASSAGES[0],
    [passages, selectedId]
  );

  const [simulationMode, setSimulationMode] = useState<boolean>(Boolean(forcedSimulationMode));
  useEffect(() => {
    if (typeof forcedSimulationMode === 'boolean') {
      setSimulationMode(forcedSimulationMode);
    }
  }, [forcedSimulationMode]);

  const [answers, setAnswers] = useState<Record<string, string>>({});
  const [highlightedLabels, setHighlightedLabels] = useState<string[]>([]);
  const [secondsLeft, setSecondsLeft] = useState<number>(passage.recommendedMinutes * 60);
  const [submitted, setSubmitted] = useState<boolean>(false);
  const [submitting, setSubmitting] = useState<boolean>(false);
  const [aiExplanations, setAiExplanations] = useState<
    Record<string, { explanation: string; strategyTip: string }>
  >({});
  const [explainingId, setExplainingId] = useState<string | null>(null);
  const [explainError, setExplainError] = useState<string | null>(null);
  const [mobilePane, setMobilePane] = useState<'passage' | 'questions'>('passage');

  useEffect(() => {
    setAnswers({});
    setHighlightedLabels([]);
    setSecondsLeft(passage.recommendedMinutes * 60);
    setSubmitted(false);
    setAiExplanations({});
    setExplainError(null);
  }, [passage.id, passage.recommendedMinutes]);

  useEffect(() => {
    if (submitted) return;
    const id = window.setInterval(() => {
      setSecondsLeft((prev) => (prev > 0 ? prev - 1 : 0));
    }, 1000);
    return () => window.clearInterval(id);
  }, [submitted, passage.id]);

  function formatClock(sec: number): string {
    const m = Math.floor(sec / 60);
    const s = sec % 60;
    return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
  }

  function toggleParagraphHighlight(label: string) {
    setHighlightedLabels((prev) =>
      prev.includes(label) ? prev.filter((l) => l !== label) : [...prev, label]
    );
  }

  const evaluationResult = useMemo(() => {
    const items = passage.questions.map((q) => {
      const userAnswer = answers[q.id] ?? '';
      const correct = isAcceptedIeltsAnswer(userAnswer, q.acceptedAnswers, q.maxWords);
      return { question: q, userAnswer, correct };
    });
    const rawScore = items.filter((it) => it.correct).length;
    const maxScore = items.length;
    const accuracyPct = maxScore > 0 ? Math.round((rawScore / maxScore) * 100) : 0;
    const practiceBand = accuracyToIeltsBand(accuracyPct, track, 'reading', passage.difficulty);
    return { items, rawScore, maxScore, accuracyPct, practiceBand };
  }, [answers, passage, track]);

  async function handleSubmit() {
    if (submitted || submitting) return;
    setSubmitting(true);
    setSubmitted(true);

    const missedTypes = Array.from(
      new Set(
        evaluationResult.items
          .filter((i) => !i.correct)
          .map((i) => i.question.type.toUpperCase())
      )
    );
    const hitTypes = Array.from(
      new Set(
        evaluationResult.items
          .filter((i) => i.correct)
          .map((i) => i.question.type.toUpperCase())
      )
    );

    const strengths =
      hitTypes.length > 0
        ? [`Accurate comprehension on ${hitTypes.join(', ')} items (${evaluationResult.rawScore}/${evaluationResult.maxScore}).`]
        : ['Completed full timed reading passage analysis.'];
    const improvements =
      missedTypes.length > 0
        ? [`Verify paraphrased keywords & strict limits on ${missedTypes.join(', ')} items.`]
        : ['Ready to advance to higher-density C1 reading passages.'];

    const durationSeconds = Math.max(15, passage.recommendedMinutes * 60 - secondsLeft);

    try {
      await onCompleteAttempt({
        taskId: passage.id,
        title: passage.title,
        track,
        difficulty: passage.difficulty,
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
    setExplainError(null);

    const paraLetter = item.question.paragraphRef.replace('Paragraph ', '').trim();
    const paraText =
      passage.paragraphs.find((p) => p.label === paraLetter)?.text ??
      passage.paragraphs[0]?.text ??
      '';

    try {
      const res = await authFetch('/api/ielts/explain-item', {
        method: 'POST',
        body: JSON.stringify({
          skill: 'reading',
          questionPrompt: item.question.prompt,
          evidenceExcerpt: paraText,
          userAnswer: item.userAnswer || '(blank)',
          acceptedAnswer: item.question.acceptedAnswers[0],
        }),
      });
      const data = (await res.json()) as {
        explanation?: string;
        strategyTip?: string;
        usage?: { model?: string; estimatedTokens?: number };
        error?: string;
      };
      if (!res.ok || !data.explanation) {
        throw new Error(data.error || 'Could not load AI tutor explanation.');
      }
      if (user?.uid) {
        void logAiUsage(
          'ielts_explain',
          data.usage?.model || 'gemini-3.5-flash-lite',
          data.usage?.estimatedTokens || 180
        );
      }
      setAiExplanations((prev) => ({
        ...prev,
        [questionId]: {
          explanation: data.explanation!,
          strategyTip: data.strategyTip || '',
        },
      }));
    } catch (err) {
      setExplainError(err instanceof Error ? err.message : 'Tutor explanation unavailable.');
    } finally {
      setExplainingId(null);
    }
  }

  const answeredCount = passage.questions.filter((q) => Boolean((answers[q.id] || '').trim())).length;

  return (
    <div className="space-y-5">
      {/* Top Bar */}
      <div className="rounded-2xl border border-slate-800/90 bg-[#0b1026]/95 p-5">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2 text-xs font-mono text-slate-400">
              <span>{track === 'academic' ? 'Academic Reading' : 'General Training Reading'}</span>
              <span>·</span>
              <span className="capitalize">{passage.difficulty}</span>
              <span>·</span>
              <span>Target CEFR {passage.cefrTarget}</span>
              <span>·</span>
              <span className="tabular-nums">{passage.questions.length} items</span>
            </div>
            <h2 className="mt-1 text-xl font-semibold tracking-tight text-white">
              {passage.title}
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
                {simulationMode ? 'Exam Simulation: ON' : 'Practice Mode'}
              </button>
            )}

            <div
              className={`inline-flex items-center gap-1.5 rounded-lg border px-3 py-1.5 font-mono text-xs tabular-nums ${
                secondsLeft < 180 && !submitted
                  ? 'border-amber-500/50 bg-amber-500/10 text-amber-200'
                  : 'border-slate-800 bg-[#080d20] text-slate-200'
              }`}
            >
              <Clock className="h-3.5 w-3.5 text-sky-400" />
              {formatClock(secondsLeft)}
            </div>
          </div>
        </div>

        {!embeddedInMock && (
          <div className="mt-4 flex flex-wrap items-center justify-between gap-3 border-t border-slate-800/80 pt-4">
            <div className="flex items-center gap-2 overflow-x-auto no-scrollbar pb-1 sm:pb-0 sm:flex-wrap max-w-full">
              {passages.map((p) => (
                <button
                  key={p.id}
                  type="button"
                  onClick={() => setSelectedId(p.id)}
                  className={`rounded-xl border px-3 py-2 min-h-[40px] shrink-0 text-xs font-medium whitespace-nowrap transition ${
                    p.id === passage.id
                      ? 'border-violet-500/70 bg-violet-500/15 text-white'
                      : 'border-slate-800 bg-[#080d20] text-slate-400 hover:text-slate-200'
                  }`}
                >
                  {p.title}
                </button>
              ))}
            </div>
            <span className="font-mono text-xs text-slate-400 tabular-nums">
              {answeredCount}/{passage.questions.length} answered
            </span>
          </div>
        )}
      </div>

      {/* Mobile Sticky Passage / Questions Toggle */}
      <div className="lg:hidden sticky top-[62px] z-20 grid grid-cols-2 gap-1.5 rounded-2xl border border-slate-800 bg-[#0b1026]/95 p-1.5 shadow-lg">
        <button
          type="button"
          onClick={() => setMobilePane('passage')}
          className={`min-h-[42px] rounded-xl px-3 py-2 text-xs font-semibold transition ${
            mobilePane === 'passage'
              ? 'bg-sky-600/25 text-white border border-sky-500/40'
              : 'text-slate-400 hover:text-white'
          }`}
        >
          Passage
        </button>
        <button
          type="button"
          onClick={() => setMobilePane('questions')}
          className={`min-h-[42px] rounded-xl px-3 py-2 text-xs font-semibold transition ${
            mobilePane === 'questions'
              ? 'bg-violet-600 text-white'
              : 'text-slate-400 hover:text-white'
          }`}
        >
          Questions ({answeredCount}/{passage.questions.length})
        </button>
      </div>

      {/* Split Reading Desk */}
      <div className="grid grid-cols-1 gap-5 lg:grid-cols-12">
        {/* Left: Passage */}
        <div
          className={`rounded-2xl border border-slate-800/90 bg-[#0b1026]/95 p-4 sm:p-6 lg:col-span-6 lg:max-h-[760px] lg:overflow-y-auto ${
            mobilePane === 'passage' ? 'block' : 'hidden lg:block'
          }`}
        >
          <div className="flex items-center justify-between border-b border-slate-800/80 pb-3">
            <div className="flex items-center gap-2 text-xs font-semibold uppercase tracking-wider text-sky-300">
              <BookOpen className="h-4 w-4" />
              Source Passage
            </div>
            <span className="inline-flex items-center gap-1 text-[11px] text-slate-400">
              <Highlighter className="h-3.5 w-3.5 text-amber-300" />
              Click a paragraph badge to mark key evidence
            </span>
          </div>

          <p className="mt-3 text-sm text-slate-400">{passage.subtitle}</p>

          <div className="mt-4 space-y-5">
            {passage.paragraphs.map((para) => {
              const marked = highlightedLabels.includes(para.label);
              return (
                <div
                  key={para.label}
                  className={`rounded-xl border p-4 transition ${
                    marked
                      ? 'border-amber-500/40 bg-amber-500/5'
                      : 'border-slate-800/70 bg-[#080d20]/70'
                  }`}
                >
                  <div className="flex items-start gap-3">
                    <button
                      type="button"
                      onClick={() => toggleParagraphHighlight(para.label)}
                      title="Toggle highlight bookmark"
                      className={`mt-0.5 flex h-9 w-9 sm:h-8 sm:w-8 shrink-0 items-center justify-center rounded-lg border font-mono text-xs font-bold transition ${
                        marked
                          ? 'border-amber-400 bg-amber-500/20 text-amber-200'
                          : 'border-slate-700 bg-slate-900 text-slate-300 hover:border-slate-500'
                      }`}
                    >
                      {para.label}
                    </button>
                    <p className="text-[15px] leading-[1.7] text-slate-200">{para.text}</p>
                  </div>
                </div>
              );
            })}
          </div>
        </div>

        {/* Right: Question Sheet */}
        <div
          className={`rounded-2xl border border-slate-800/90 bg-[#0b1026]/95 p-4 sm:p-6 lg:col-span-6 lg:max-h-[760px] lg:overflow-y-auto ${
            mobilePane === 'questions' ? 'block' : 'hidden lg:block'
          }`}
        >
          <div className="flex items-center justify-between border-b border-slate-800/80 pb-3">
            <h3 className="text-sm font-semibold uppercase tracking-wider text-violet-300">
              Question Sheet
            </h3>
            {submitted && (
              <span className="font-mono text-xs text-emerald-300 tabular-nums">
                Score {evaluationResult.rawScore}/{evaluationResult.maxScore} · Practice Band{' '}
                {formatBand(evaluationResult.practiceBand)}
              </span>
            )}
          </div>

          {explainError && (
            <div className="mt-3 flex items-center gap-2 rounded-xl border border-rose-500/40 bg-rose-500/10 p-3 text-xs text-rose-200">
              <AlertCircle className="h-4 w-4 shrink-0" />
              <span>{explainError}</span>
            </div>
          )}

          <div className="mt-4 space-y-4">
            {passage.questions.map((q) => {
              const userVal = answers[q.id] ?? '';
              const resultItem = evaluationResult.items.find((i) => i.question.id === q.id);
              const isCorrect = Boolean(resultItem?.correct);
              const wordCount = userVal.trim() ? userVal.trim().split(/\s+/).length : 0;
              const overLimit = Boolean(q.maxWords && wordCount > q.maxWords);
              const aiNote = aiExplanations[q.id];

              return (
                <div
                  key={q.id}
                  className={`rounded-xl border p-4 transition ${
                    submitted
                      ? isCorrect
                        ? 'border-emerald-500/40 bg-emerald-500/5'
                        : 'border-rose-500/40 bg-rose-500/5'
                      : 'border-slate-800 bg-[#080d20]'
                  }`}
                >
                  <div className="flex items-center justify-between gap-2 text-[11px] font-mono text-slate-400">
                    <span>
                      Q{q.number} ·{' '}
                      {q.type === 'tfng'
                        ? 'True / False / Not Given'
                        : q.type === 'ynng'
                          ? 'Yes / No / Not Given'
                          : q.type === 'heading_match'
                            ? 'Matching Headings'
                            : q.type === 'mcq'
                              ? 'Multiple Choice'
                              : `Summary Gap (max ${q.maxWords ?? 2} words)`}
                    </span>
                    {submitted && (
                      <span
                        className={`inline-flex items-center gap-1 font-semibold ${
                          isCorrect ? 'text-emerald-300' : 'text-rose-300'
                        }`}
                      >
                        {isCorrect ? (
                          <CheckCircle2 className="h-3.5 w-3.5" />
                        ) : (
                          <XCircle className="h-3.5 w-3.5" />
                        )}
                        {isCorrect ? 'Correct' : 'Review'}
                      </span>
                    )}
                  </div>

                  <p className="mt-2 text-sm font-medium text-white">{q.prompt}</p>

                  {q.options ? (
                    <div className="mt-3 grid grid-cols-1 gap-2 sm:grid-cols-2">
                      {q.options.map((opt) => (
                        <button
                          key={opt}
                          type="button"
                          disabled={submitted}
                          onClick={() => setAnswers((prev) => ({ ...prev, [q.id]: opt }))}
                          className={`rounded-xl border px-3 py-2.5 min-h-[44px] text-left text-xs transition ${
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
                    <div className="mt-3">
                      <input
                        type="text"
                        disabled={submitted}
                        value={userVal}
                        onChange={(e) => setAnswers((prev) => ({ ...prev, [q.id]: e.target.value }))}
                        placeholder="Type exact word(s) from the passage..."
                        className="w-full min-h-[44px] rounded-xl border border-slate-700 bg-slate-950/70 px-3 py-2 text-sm text-white placeholder-slate-500 focus:border-violet-500 focus:outline-none"
                      />
                      {q.maxWords && (
                        <p
                          className={`mt-1 font-mono text-[11px] tabular-nums ${
                            overLimit ? 'text-rose-300' : 'text-slate-400'
                          }`}
                        >
                          Word limit: {wordCount}/{q.maxWords}
                        </p>
                      )}
                    </div>
                  )}

                  {submitted && (
                    <div className="mt-3 space-y-2 border-t border-slate-800/80 pt-3 text-xs">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <span className="text-slate-300">
                          Accepted:{' '}
                          <strong className="text-emerald-300">{q.acceptedAnswers[0]}</strong> ·{' '}
                          <span className="text-sky-300">{q.paragraphRef}</span>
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
                            Explain Answer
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
                  Practice Band is estimated transparently from passage accuracy and difficulty.
                </span>
                <button
                  type="button"
                  onClick={handleSubmit}
                  disabled={submitting}
                  className="w-full sm:w-auto min-h-[44px] inline-flex items-center justify-center gap-2 rounded-xl bg-violet-600 px-5 py-2.5 text-sm font-semibold text-white transition hover:bg-violet-500 disabled:opacity-60"
                >
                  {submitting && <Loader2 className="h-4 w-4 animate-spin" />}
                  Submit Reading Answers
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
                      setSecondsLeft(passage.recommendedMinutes * 60);
                    }}
                    className="inline-flex items-center gap-1.5 rounded-lg border border-slate-700 bg-[#080d20] px-3 py-2 text-xs text-slate-200 hover:border-slate-500"
                  >
                    <RotateCcw className="h-3.5 w-3.5" />
                    Retry Passage
                  </button>
                )}
              </>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
