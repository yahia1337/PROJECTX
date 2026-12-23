import { useEffect, useState } from 'react';
import {
  ArrowLeft,
  Award,
  CheckCircle2,
  Download,
  Lock,
  Sparkles,
} from 'lucide-react';
import { fetchScorecardById } from '../lib/scorecardService';
import { downloadScorecardPdf } from '../lib/scorecardPdf';
import type { ScorecardRecord } from '../types/fluentra';

interface PublicScorecardViewProps {
  scorecardId: string;
  onExit: () => void;
}

function formatClock(sec: number): string {
  const m = Math.floor(sec / 60);
  const s = sec % 60;
  return `${m}m ${String(s).padStart(2, '0')}s`;
}

export function PublicScorecardView({ scorecardId, onExit }: PublicScorecardViewProps) {
  const [loading, setLoading] = useState(true);
  const [card, setCard] = useState<ScorecardRecord | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    setLoading(true);
    setError(null);
    fetchScorecardById(scorecardId)
      .then((res) => {
        if (!active) return;
        if (!res) {
          setError('This scorecard is either private or does not exist.');
        } else {
          setCard(res);
        }
      })
      .catch(() => {
        if (!active) return;
        setError('This scorecard is private or unavailable right now.');
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [scorecardId]);

  return (
    <div className="min-h-screen bg-[#060918] text-slate-100 px-4 py-6 sm:py-10">
      <div className="max-w-4xl mx-auto space-y-5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <button
            type="button"
            onClick={onExit}
            className="inline-flex items-center gap-2 px-3.5 py-2 rounded-xl border border-slate-700 hover:border-slate-500 text-xs font-semibold text-slate-200 hover:text-white transition-colors"
          >
            <ArrowLeft className="w-4 h-4" />
            Open Fluentra
          </button>

          {card && (
            <button
              type="button"
              onClick={() => downloadScorecardPdf(card)}
              className="inline-flex items-center gap-2 px-4 py-2 rounded-xl bg-sky-500 hover:bg-sky-400 text-slate-950 text-xs font-semibold transition-colors"
            >
              <Download className="w-4 h-4" />
              Download PDF Scorecard
            </button>
          )}
        </div>

        {loading && (
          <div className="rounded-2xl border border-slate-800 bg-[#0b1026] p-8 text-center text-sm text-slate-400 animate-pulse">
            Loading Fluentra performance scorecard...
          </div>
        )}

        {!loading && error && (
          <div className="rounded-2xl border border-slate-800 bg-[#0b1026] p-8 text-center space-y-3">
            <div className="w-11 h-11 rounded-xl bg-slate-800/80 mx-auto flex items-center justify-center text-slate-400">
              <Lock className="w-5 h-5" />
            </div>
            <h1 className="font-display text-lg font-bold text-white">Scorecard Unavailable</h1>
            <p className="text-sm text-slate-400 max-w-md mx-auto">{error}</p>
          </div>
        )}

        {!loading && card && (
          <div className="space-y-5">
            <header className="rounded-2xl border border-violet-500/35 bg-gradient-to-br from-[#12163b] via-[#0b1026] to-[#0a1c30] p-5 sm:p-7 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
              <div className="space-y-1.5">
                <p className="text-xs font-semibold text-sky-300 uppercase tracking-wide flex items-center gap-1.5">
                  <Sparkles className="w-3.5 h-3.5" />
                  Fluentra Verified Session Scorecard
                </p>
                <h1 className="font-display text-xl sm:text-2xl font-bold text-white">{card.title}</h1>
                <p className="text-xs sm:text-sm text-slate-300">
                  Learner: <span className="font-semibold text-white">{card.studentDisplayName}</span> · CEFR{' '}
                  {card.cefrLevel} · {formatClock(card.durationSeconds)} · +{card.xpEarned} XP
                </p>
              </div>

              <div className="rounded-2xl border border-emerald-500/40 bg-emerald-500/10 px-5 py-3 text-center shrink-0">
                <p className="text-[11px] uppercase tracking-wider text-emerald-300">Overall Score</p>
                <p className="font-display text-3xl font-bold text-white tabular-nums">
                  {card.overallScoreLabel}
                </p>
              </div>
            </header>

            {card.summaryText && (
              <section className="rounded-2xl border border-slate-800 bg-[#0b1026] p-5 space-y-1.5">
                <h2 className="text-xs font-semibold uppercase tracking-wider text-slate-400">
                  Coach & Examiner Summary
                </h2>
                <p className="text-sm text-slate-200 leading-relaxed">{card.summaryText}</p>
              </section>
            )}

            {card.metrics.length > 0 && (
              <section className="rounded-2xl border border-slate-800 bg-[#0b1026] p-5 space-y-4">
                <h2 className="font-display text-base font-bold text-white">Skill Breakdown</h2>
                <div className="grid sm:grid-cols-2 gap-4">
                  {card.metrics.map((m) => {
                    const max = m.maxValue && m.maxValue > 0 ? m.maxValue : 100;
                    const pct = Math.max(0, Math.min(100, (m.value / max) * 100));
                    return (
                      <div key={m.label} className="space-y-1.5">
                        <div className="flex items-center justify-between text-xs">
                          <span className="text-slate-300 font-medium">{m.label}</span>
                          <span className="font-mono font-bold text-white tabular-nums">{m.displayValue}</span>
                        </div>
                        <div className="h-2 rounded-full bg-slate-800 overflow-hidden">
                          <div className="h-full rounded-full bg-sky-400" style={{ width: `${pct}%` }} />
                        </div>
                      </div>
                    );
                  })}
                </div>
              </section>
            )}

            <div className="grid sm:grid-cols-2 gap-4">
              {card.strengths.length > 0 && (
                <section className="rounded-2xl border border-slate-800 bg-[#0b1026] p-5 space-y-2.5">
                  <h2 className="text-xs font-semibold uppercase tracking-wider text-emerald-300 flex items-center gap-1.5">
                    <CheckCircle2 className="w-4 h-4" />
                    Strengths
                  </h2>
                  <ul className="space-y-1.5 text-sm text-slate-200">
                    {card.strengths.map((s) => (
                      <li key={s}>• {s}</li>
                    ))}
                  </ul>
                </section>
              )}

              {card.focusAreas.length > 0 && (
                <section className="rounded-2xl border border-slate-800 bg-[#0b1026] p-5 space-y-2.5">
                  <h2 className="text-xs font-semibold uppercase tracking-wider text-amber-300 flex items-center gap-1.5">
                    <Award className="w-4 h-4" />
                    Focus Next Time
                  </h2>
                  <ul className="space-y-1.5 text-sm text-slate-200">
                    {card.focusAreas.map((f) => (
                      <li key={f}>• {f}</li>
                    ))}
                  </ul>
                </section>
              )}
            </div>

            {card.corrections.length > 0 && (
              <section className="rounded-2xl border border-slate-800 bg-[#0b1026] p-5 space-y-3">
                <h2 className="font-display text-base font-bold text-white">Key Corrections</h2>
                <div className="grid sm:grid-cols-2 gap-3">
                  {card.corrections.map((c, idx) => (
                    <div key={idx} className="rounded-xl bg-[#080d20] border border-slate-800 p-3.5 text-xs space-y-1">
                      <p className="text-rose-300 line-through">{c.original}</p>
                      <p className="text-emerald-300 font-semibold text-sm">{c.corrected}</p>
                      {c.explanation && <p className="text-slate-400">{c.explanation}</p>}
                    </div>
                  ))}
                </div>
              </section>
            )}
          </div>
        )}
      </div>
    </div>
  );
}
