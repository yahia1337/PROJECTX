import { useState } from 'react';
import {
  Briefcase,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Lightbulb,
  MessageSquareQuote,
  Sparkles,
  Target,
  TrendingUp,
  AlertCircle,
} from 'lucide-react';
import type { InterviewCompletionReport } from '../lib/interviewRoleplay';

interface InterviewReportPanelProps {
  report: InterviewCompletionReport;
  onStartScenario?: () => void;
}

export function InterviewReportPanel({ report, onStartScenario }: InterviewReportPanelProps) {
  const [expandedIdx, setExpandedIdx] = useState<number>(0);

  return (
    <section className="rounded-2xl border border-violet-500/35 bg-[#0b1026] p-4 sm:p-6 space-y-5">
      {/* Header & CS Readiness Highlight */}
      <div className="flex flex-col md:flex-row md:items-center justify-between gap-4 border-b border-slate-800 pb-4">
        <div className="space-y-1">
          <p className="text-[11px] font-semibold uppercase tracking-wide text-sky-300 flex items-center gap-1.5">
            <Briefcase className="w-3.5 h-3.5 shrink-0" />
            Customer Service Interview Evaluation
          </p>
          <h3 className="font-display text-lg sm:text-xl font-bold text-white">
            Hiring Manager Coaching Breakdown
          </h3>
          <p className="text-xs text-slate-400">
            Detailed evaluation across English communication, professionalism, empathy, and problem-solving.
          </p>
        </div>

        <div className="flex items-center gap-4 shrink-0 rounded-xl bg-[#070b1d] border border-slate-800 px-4 py-3">
          <div className="text-center">
            <p className="font-display text-2xl sm:text-3xl font-bold text-emerald-300 tabular-nums">
              {report.customerServiceReadinessScore}%
            </p>
            <p className="text-[10px] uppercase tracking-wide text-slate-400">CS Readiness</p>
          </div>
          <div className="h-9 w-px bg-slate-800" />
          <div className="text-center">
            <p className="font-display text-2xl sm:text-3xl font-bold text-sky-300 tabular-nums">
              {report.overallScore}/100
            </p>
            <p className="text-[10px] uppercase tracking-wide text-slate-400">Interview Score</p>
          </div>
        </div>
      </div>

      {/* Assessment Grid */}
      <div className="grid md:grid-cols-2 lg:grid-cols-4 gap-3">
        <div className="rounded-xl bg-[#070c1e] border border-slate-800 p-3.5 space-y-1.5">
          <p className="text-[11px] font-semibold text-emerald-300 flex items-center gap-1.5">
            <Target className="w-3.5 h-3.5 shrink-0" />
            CS Readiness
          </p>
          <p className="text-xs text-slate-300 leading-relaxed">
            {report.customerServiceReadiness || 'Solid foundation for customer-facing communication.'}
          </p>
        </div>
        <div className="rounded-xl bg-[#070c1e] border border-slate-800 p-3.5 space-y-1.5">
          <p className="text-[11px] font-semibold text-sky-300 flex items-center gap-1.5">
            <MessageSquareQuote className="w-3.5 h-3.5 shrink-0" />
            English Communication
          </p>
          <p className="text-xs text-slate-300 leading-relaxed">
            {report.englishCommunication || 'Clear communication throughout the roleplay.'}
          </p>
        </div>
        <div className="rounded-xl bg-[#070c1e] border border-slate-800 p-3.5 space-y-1.5">
          <p className="text-[11px] font-semibold text-violet-300 flex items-center gap-1.5">
            <Sparkles className="w-3.5 h-3.5 shrink-0" />
            Grammar &amp; Vocabulary
          </p>
          <p className="text-xs text-slate-300 leading-relaxed">
            {report.grammarAndVocabulary || 'Keep refining natural American customer service phrases.'}
          </p>
        </div>
        <div className="rounded-xl bg-[#070c1e] border border-slate-800 p-3.5 space-y-1.5">
          <p className="text-[11px] font-semibold text-amber-300 flex items-center gap-1.5">
            <TrendingUp className="w-3.5 h-3.5 shrink-0" />
            Pronunciation &amp; Fluency
          </p>
          <p className="text-xs text-slate-300 leading-relaxed">
            {report.pronunciationAndFluency || 'Focus on steady pacing and confident intonation.'}
          </p>
        </div>
      </div>

      {/* Strongest vs Weakest Answer */}
      {(report.strongestAnswer?.quote || report.weakestAnswer?.quote) && (
        <div className="grid md:grid-cols-2 gap-3">
          {report.strongestAnswer?.quote && (
            <div className="rounded-xl border border-emerald-500/30 bg-emerald-500/5 p-4 space-y-2">
              <p className="text-[11px] font-semibold uppercase tracking-wide text-emerald-300 flex items-center gap-1.5">
                <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />
                Strongest Answer
              </p>
              <p className="text-xs text-white italic leading-relaxed">
                &ldquo;{report.strongestAnswer.quote}&rdquo;
              </p>
              {report.strongestAnswer.reason && (
                <p className="text-[11px] text-emerald-100/80 leading-relaxed">
                  {report.strongestAnswer.reason}
                </p>
              )}
            </div>
          )}
          {report.weakestAnswer?.quote && (
            <div className="rounded-xl border border-amber-500/30 bg-amber-500/5 p-4 space-y-2">
              <p className="text-[11px] font-semibold uppercase tracking-wide text-amber-300 flex items-center gap-1.5">
                <AlertCircle className="w-3.5 h-3.5 shrink-0" />
                Biggest Growth Opportunity
              </p>
              <p className="text-xs text-white italic leading-relaxed">
                &ldquo;{report.weakestAnswer.quote}&rdquo;
              </p>
              {report.weakestAnswer.reason && (
                <p className="text-[11px] text-amber-100/80 leading-relaxed">
                  {report.weakestAnswer.reason}
                </p>
              )}
            </div>
          )}
        </div>
      )}

      {/* Per-Answer Coaching Breakdowns */}
      {report.breakdowns.length > 0 && (
        <div className="space-y-3">
          <p className="text-xs font-semibold text-white">
            Answer-by-Answer Coaching Breakdown ({report.breakdowns.length})
          </p>
          <div className="space-y-2.5">
            {report.breakdowns.map((item, idx) => {
              const isOpen = expandedIdx === idx;
              return (
                <div
                  key={idx}
                  className="rounded-xl border border-slate-800 bg-[#070c1e] overflow-hidden"
                >
                  <button
                    type="button"
                    onClick={() => setExpandedIdx(isOpen ? -1 : idx)}
                    className="w-full px-4 py-3 flex items-center justify-between gap-3 text-left hover:bg-slate-900/40 transition-colors"
                  >
                    <div className="min-w-0">
                      <span className="text-[10px] font-semibold uppercase tracking-wide text-sky-300">
                        Answer #{idx + 1}
                      </span>
                      <p className="text-xs text-slate-200 truncate mt-0.5">
                        &ldquo;{item.originalAnswer}&rdquo;
                      </p>
                    </div>
                    {isOpen ? (
                      <ChevronUp className="w-4 h-4 text-slate-400 shrink-0" />
                    ) : (
                      <ChevronDown className="w-4 h-4 text-slate-400 shrink-0" />
                    )}
                  </button>

                  {isOpen && (
                    <div className="px-4 pb-4 pt-2 border-t border-slate-800/80 space-y-3 text-xs">
                      <div className="grid md:grid-cols-2 gap-3">
                        <div className="rounded-lg bg-[#0b1026] border border-slate-800 p-3 space-y-1">
                          <p className="text-[10px] font-semibold uppercase tracking-wide text-slate-400">
                            1. Your Original Answer
                          </p>
                          <p className="text-slate-200 leading-relaxed">{item.originalAnswer}</p>
                        </div>
                        <div className="rounded-lg bg-emerald-500/5 border border-emerald-500/25 p-3 space-y-1">
                          <p className="text-[10px] font-semibold uppercase tracking-wide text-emerald-300">
                            3. Improved Natural Answer
                          </p>
                          <p className="text-emerald-100 leading-relaxed">
                            {item.improvedNaturalAnswer}
                          </p>
                        </div>
                      </div>

                      <div className="rounded-lg bg-[#0b1026] border border-slate-800 p-3 space-y-1.5">
                        <p className="text-[10px] font-semibold uppercase tracking-wide text-rose-300">
                          2. Mistakes &amp; Explanations
                        </p>
                        {item.mistakesAndExplanations.length > 0 ? (
                          <ul className="space-y-1.5">
                            {item.mistakesAndExplanations.map((m, mIdx) => (
                              <li key={mIdx} className="text-slate-300 leading-relaxed">
                                {m.issue && (
                                  <span className="text-rose-200 font-semibold">{m.issue}: </span>
                                )}
                                {m.explanation}
                              </li>
                            ))}
                          </ul>
                        ) : (
                          <p className="text-emerald-300">
                            Clear and natural — no major grammar or tone issues found.
                          </p>
                        )}
                      </div>

                      {item.vocabularyAlternatives.length > 0 && (
                        <div className="rounded-lg bg-[#0b1026] border border-slate-800 p-3 space-y-1.5">
                          <p className="text-[10px] font-semibold uppercase tracking-wide text-sky-300">
                            4. Professional Vocabulary Alternatives
                          </p>
                          <div className="flex flex-wrap gap-1.5">
                            {item.vocabularyAlternatives.map((phrase, pIdx) => (
                              <span
                                key={pIdx}
                                className="px-2.5 py-1 rounded-lg bg-sky-500/10 border border-sky-500/30 text-sky-200 text-[11px]"
                              >
                                {phrase}
                              </span>
                            ))}
                          </div>
                        </div>
                      )}

                      <div className="rounded-lg bg-violet-500/10 border border-violet-500/30 p-3 space-y-1">
                        <p className="text-[10px] font-semibold uppercase tracking-wide text-violet-300">
                          5. Example Excellent Interview Response
                        </p>
                        <p className="text-violet-100 leading-relaxed">{item.modelResponse}</p>
                      </div>

                      {item.recommendations.length > 0 && (
                        <div className="rounded-lg bg-[#0b1026] border border-slate-800 p-3 space-y-1">
                          <p className="text-[10px] font-semibold uppercase tracking-wide text-amber-300">
                            6. Specific Recommendations
                          </p>
                          <ul className="list-disc pl-4 space-y-1 text-slate-300 leading-relaxed">
                            {item.recommendations.map((rec, rIdx) => (
                              <li key={rIdx}>{rec}</li>
                            ))}
                          </ul>
                        </div>
                      )}
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        </div>
      )}

      {/* Recommended Practice Exercises */}
      {report.practiceExercises.length > 0 && (
        <div className="rounded-xl border border-slate-800 bg-[#070c1e] p-4 space-y-3">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
            <p className="text-xs font-semibold text-amber-300 flex items-center gap-1.5">
              <Lightbulb className="w-4 h-4 shrink-0" />
              Recommended Practice Exercises
            </p>
            {onStartScenario && (
              <button
                type="button"
                onClick={onStartScenario}
                className="text-[11px] font-semibold text-sky-300 hover:text-sky-200 underline underline-offset-2 text-left sm:text-right"
              >
                Try a Live Customer Scenario →
              </button>
            )}
          </div>
          <ul className="grid md:grid-cols-2 gap-2">
            {report.practiceExercises.map((ex, idx) => (
              <li
                key={idx}
                className="rounded-lg bg-[#0b1026] border border-slate-800 px-3 py-2 text-xs text-slate-200 leading-relaxed"
              >
                {ex}
              </li>
            ))}
          </ul>
        </div>
      )}
    </section>
  );
}
