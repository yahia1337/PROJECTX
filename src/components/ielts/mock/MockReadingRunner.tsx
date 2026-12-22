import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { BookOpen, CheckCircle2, Flag, Highlighter } from 'lucide-react';
import {
  IeltsReadingPassage,
  IeltsReadingQuestionType,
  IeltsTrack,
  accuracyToIeltsBand,
  isAcceptedIeltsAnswer,
} from '../../../types/ielts';
import {
  MockReadingBreakdown,
  MockReadingItemOutcome,
  MockReadingPassageStat,
} from './mockTypes';

interface MockReadingRunnerProps {
  track: IeltsTrack;
  passages: IeltsReadingPassage[];
  allottedSeconds: number;
  remainingSeconds: number;
  largeText: boolean;
  onComplete: (breakdown: MockReadingBreakdown, timedOut: boolean) => void;
}

const READING_TYPE_LABELS: Record<IeltsReadingQuestionType, string> = {
  tfng: 'True / False / Not Given',
  ynng: 'Yes / No / Not Given',
  heading_match: 'Matching Headings',
  mcq: 'Multiple Choice',
  summary_gap: 'Summary Completion',
};

export function MockReadingRunner({
  track,
  passages,
  allottedSeconds,
  remainingSeconds,
  largeText,
  onComplete,
}: MockReadingRunnerProps) {
  const [activeIdx, setActiveIdx] = useState<number>(0);
  const [answers, setAnswers] = useState<Record<string, string>>({});
  const [flaggedIds, setFlaggedIds] = useState<Record<string, boolean>>({});
  const [highlightedParas, setHighlightedParas] = useState<Record<string, boolean>>({});
  const [submitting, setSubmitting] = useState<boolean>(false);

  const submittedOnceRef = useRef<boolean>(false);
  const activePassage = passages[activeIdx] ?? passages[0];

  const flattenedItems = useMemo(() => {
    const list: Array<{
      globalNumber: number;
      passageIdx: number;
      passage: IeltsReadingPassage;
      question: IeltsReadingPassage['questions'][number];
    }> = [];
    let counter = 1;
    passages.forEach((p, pIdx) => {
      p.questions.forEach((q) => {
        list.push({ globalNumber: counter++, passageIdx: pIdx, passage: p, question: q });
      });
    });
    return list;
  }, [passages]);

  const finishReading = useCallback(
    (timedOut: boolean) => {
      if (submittedOnceRef.current) return;
      submittedOnceRef.current = true;
      setSubmitting(true);

      const itemOutcomes: MockReadingItemOutcome[] = flattenedItems.map((entry) => {
        const userAnswer = answers[entry.question.id] ?? '';
        const correct = isAcceptedIeltsAnswer(
          userAnswer,
          entry.question.acceptedAnswers,
          entry.question.maxWords
        );
        return {
          globalNumber: entry.globalNumber,
          passageIndex: entry.passageIdx + 1,
          passageTitle: entry.passage.title,
          questionId: entry.question.id,
          type: entry.question.type,
          prompt: entry.question.prompt,
          userAnswer,
          acceptedAnswers: entry.question.acceptedAnswers,
          correct,
          paragraphRef: entry.question.paragraphRef,
          rationale: entry.question.rationale,
        };
      });

      const passageStats: MockReadingPassageStat[] = passages.map((p, idx) => {
        const pItems = itemOutcomes.filter((i) => i.passageIndex === idx + 1);
        const rawScore = pItems.filter((i) => i.correct).length;
        const maxScore = pItems.length;
        const accuracyPct = maxScore > 0 ? Math.round((rawScore / maxScore) * 100) : 0;
        const practiceBand = accuracyToIeltsBand(accuracyPct, track, 'reading', p.difficulty);
        return {
          passageIndex: idx + 1,
          passageId: p.id,
          title: p.title,
          rawScore,
          maxScore,
          accuracyPct,
          practiceBand,
        };
      });

      const totalRaw = itemOutcomes.filter((i) => i.correct).length;
      const totalMax = itemOutcomes.length;
      const overallAccuracy = totalMax > 0 ? Math.round((totalRaw / totalMax) * 100) : 0;
      const overallDifficulty = passages.length > 1 ? 'advanced' : passages[0].difficulty;
      const overallBand = accuracyToIeltsBand(
        overallAccuracy,
        track,
        'reading',
        overallDifficulty
      );

      const typeOrder: IeltsReadingQuestionType[] = [
        'tfng',
        'ynng',
        'heading_match',
        'mcq',
        'summary_gap',
      ];
      const byQuestionType = typeOrder
        .map((t) => {
          const matching = itemOutcomes.filter((i) => i.type === t);
          if (matching.length === 0) return null;
          const correct = matching.filter((i) => i.correct).length;
          return {
            type: t,
            label: READING_TYPE_LABELS[t],
            correct,
            total: matching.length,
            accuracyPct: Math.round((correct / matching.length) * 100),
          };
        })
        .filter((x): x is NonNullable<typeof x> => Boolean(x));

      const durationSeconds = Math.max(20, allottedSeconds - remainingSeconds);
      onComplete(
        {
          practiceBand: overallBand,
          rawScore: totalRaw,
          maxScore: totalMax,
          accuracyPct: overallAccuracy,
          durationSeconds,
          allottedSeconds,
          timedOut,
          passageStats,
          byQuestionType,
          items: itemOutcomes,
        },
        timedOut
      );
    },
    [allottedSeconds, answers, flattenedItems, onComplete, passages, remainingSeconds, track]
  );

  useEffect(() => {
    if (remainingSeconds <= 0 && !submittedOnceRef.current) {
      finishReading(true);
    }
  }, [remainingSeconds, finishReading]);

  function jumpToQuestion(item: (typeof flattenedItems)[number]) {
    setActiveIdx(item.passageIdx);
    const el = document.getElementById(`mock_read_q_${item.question.id}`);
    if (el) {
      setTimeout(() => el.scrollIntoView({ behavior: 'smooth', block: 'center' }), 40);
    }
  }

  const answeredCount = flattenedItems.filter((i) => Boolean((answers[i.question.id] || '').trim())).length;
  const activeQuestionsWithGlobal = flattenedItems.filter((f) => f.passageIdx === activeIdx);

  return (
    <div className="space-y-4">
      {/* Passage Switcher */}
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-slate-800 bg-[#0b1026] p-3.5">
        <div className="flex flex-wrap items-center gap-1.5">
          {passages.map((p, idx) => {
            const pAnswered = p.questions.filter((q) => Boolean((answers[q.id] || '').trim())).length;
            return (
              <button
                key={p.id}
                type="button"
                onClick={() => setActiveIdx(idx)}
                className={`inline-flex items-center gap-2 rounded-lg border px-3 py-2 text-xs font-medium whitespace-nowrap transition ${
                  activeIdx === idx
                    ? 'border-violet-500/70 bg-violet-600/20 text-white'
                    : 'border-slate-800 bg-[#080d20] text-slate-300 hover:border-slate-700'
                }`}
              >
                <span>Passage {idx + 1}</span>
                <span className="font-mono text-[11px] text-slate-400 tabular-nums">
                  {pAnswered}/{p.questions.length}
                </span>
              </button>
            );
          })}
        </div>
        <div className="text-xs font-mono text-slate-400 tabular-nums">
          {answeredCount}/{flattenedItems.length} answered · Answers withheld until report
        </div>
      </div>

      {/* Split-Pane Computer-Delivered Reading View */}
      <div className="grid grid-cols-1 gap-5 lg:grid-cols-12">
        {/* Left: Scrollable Reading Passage */}
        <div className="rounded-xl border border-slate-800 bg-[#0b1026] p-5 lg:col-span-6 lg:max-h-[68vh] lg:overflow-y-auto space-y-4">
          <div className="border-b border-slate-800 pb-3">
            <div className="flex flex-wrap items-center justify-between gap-2 text-xs font-mono text-violet-300">
              <span className="inline-flex items-center gap-1.5">
                <BookOpen className="h-3.5 w-3.5" />
                Passage {activeIdx + 1} of {passages.length} · {track === 'academic' ? 'Academic' : 'General'}
              </span>
              <span className="text-slate-400">Click paragraph to highlight</span>
            </div>
            <h2 className="mt-1.5 text-lg font-semibold text-white">{activePassage.title}</h2>
            <p className="mt-1 text-xs text-slate-400">{activePassage.subtitle}</p>
          </div>

          {activePassage.headingBank && activePassage.headingBank.length > 0 && (
            <div className="rounded-xl border border-slate-800 bg-[#080d20] p-4 space-y-1.5">
              <p className="text-xs font-semibold uppercase tracking-wider text-slate-300">
                List of Headings Reference
              </p>
              <ul className="space-y-1 text-xs text-slate-300">
                {activePassage.headingBank.map((h) => (
                  <li key={h}>{h}</li>
                ))}
              </ul>
            </div>
          )}

          <div className="space-y-3.5">
            {activePassage.paragraphs.map((para) => {
              const key = `${activePassage.id}_${para.label}`;
              const highlighted = Boolean(highlightedParas[key]);
              return (
                <button
                  key={para.label}
                  type="button"
                  onClick={() =>
                    setHighlightedParas((prev) => ({ ...prev, [key]: !prev[key] }))
                  }
                  className={`w-full rounded-xl border p-4 text-left transition ${
                    highlighted
                      ? 'border-amber-400/50 bg-amber-500/10'
                      : 'border-slate-800/80 bg-[#080d20] hover:border-slate-700'
                  }`}
                >
                  <div className="mb-1.5 flex items-center justify-between text-xs font-mono">
                    <span className="font-semibold text-sky-300">Paragraph {para.label}</span>
                    {highlighted && (
                      <span className="inline-flex items-center gap-1 text-[11px] text-amber-300">
                        <Highlighter className="h-3 w-3" />
                        Marked
                      </span>
                    )}
                  </div>
                  <p className={`${largeText ? 'text-base leading-relaxed' : 'text-sm leading-relaxed'} text-slate-200`}>
                    {para.text}
                  </p>
                </button>
              );
            })}
          </div>
        </div>

        {/* Right: Questions Panel */}
        <div className="rounded-xl border border-slate-800 bg-[#0b1026] p-5 lg:col-span-6 lg:max-h-[68vh] lg:overflow-y-auto space-y-4">
          <div className="flex items-center justify-between border-b border-slate-800 pb-3">
            <span className="text-xs font-semibold uppercase tracking-wider text-slate-300">
              Passage {activeIdx + 1} Questions ({activeQuestionsWithGlobal.length})
            </span>
            <span className="text-xs text-slate-400">Check word limits carefully</span>
          </div>

          <div className="space-y-4">
            {activeQuestionsWithGlobal.map(({ globalNumber, question }) => {
              const val = answers[question.id] ?? '';
              const flagged = Boolean(flaggedIds[question.id]);
              return (
                <div
                  id={`mock_read_q_${question.id}`}
                  key={question.id}
                  className="rounded-xl border border-slate-800 bg-[#080d20] p-4 space-y-3"
                >
                  <div className="flex items-start justify-between gap-3">
                    <div className="flex items-baseline gap-2.5">
                      <span className="font-mono text-xs font-semibold text-violet-300 tabular-nums">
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

                  {question.type === 'summary_gap' ? (
                    <div className="flex flex-wrap items-center gap-3">
                      <input
                        type="text"
                        value={val}
                        onChange={(e) =>
                          setAnswers((prev) => ({ ...prev, [question.id]: e.target.value }))
                        }
                        placeholder="Type exact word(s) from passage..."
                        className="w-full max-w-sm rounded-lg border border-slate-700 bg-[#060918] px-3.5 py-2 text-sm text-white placeholder-slate-500 focus:border-violet-500 focus:outline-none"
                      />
                      {question.maxWords && (
                        <span className="text-xs font-mono text-slate-400">
                          Max {question.maxWords} word{question.maxWords > 1 ? 's' : ''}
                        </span>
                      )}
                    </div>
                  ) : (
                    <div className="grid grid-cols-1 gap-2">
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
      </div>

      {/* Bottom Question Palette & Submit Bar */}
      <div className="rounded-xl border border-slate-800 bg-[#0b1026] p-4 flex flex-wrap items-center justify-between gap-4">
        <div className="flex flex-wrap items-center gap-1.5">
          {flattenedItems.map((item) => {
            const done = Boolean((answers[item.question.id] || '').trim());
            const flagged = Boolean(flaggedIds[item.question.id]);
            const inActive = item.passageIdx === activeIdx;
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
                title={`Passage ${item.passageIdx + 1} · Question ${item.globalNumber}`}
              >
                {item.globalNumber}
              </button>
            );
          })}
        </div>

        <div className="flex items-center gap-3">
          {activeIdx < passages.length - 1 && (
            <button
              type="button"
              onClick={() => setActiveIdx((i) => Math.min(passages.length - 1, i + 1))}
              className="rounded-lg border border-slate-700 bg-[#080d20] px-4 py-2 text-xs font-medium text-slate-200 hover:border-slate-500 whitespace-nowrap"
            >
              Next Passage
            </button>
          )}
          <button
            type="button"
            disabled={submitting}
            onClick={() => finishReading(false)}
            className="inline-flex items-center gap-2 rounded-xl bg-emerald-600 px-5 py-2.5 text-sm font-semibold text-white hover:bg-emerald-500 whitespace-nowrap disabled:opacity-50"
          >
            <CheckCircle2 className="h-4 w-4" />
            Submit Reading & Continue
          </button>
        </div>
      </div>
    </div>
  );
}
