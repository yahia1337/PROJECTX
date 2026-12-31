import { useState } from 'react';
import {
  ArrowLeft,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Download,
  FileText,
  RotateCcw,
} from 'lucide-react';
import { downloadFluentraXPdf } from '../../lib/fluentraxPdf';
import type { FluentraXReport } from '../../lib/fluentraxTypes';

interface FluentraXReportViewProps {
  report: FluentraXReport;
  onBackToSetup: () => void;
  onPracticeAgain: () => void;
}

function formatDuration(seconds: number): string {
  const s = Math.max(0, Math.round(seconds));
  const m = Math.floor(s / 60);
  const rem = s % 60;
  return m > 0 ? `${m}m ${rem}s` : `${rem}s`;
}

function scoreTone(score: number): string {
  if (score >= 82) return 'text-emerald-300';
  if (score >= 65) return 'text-sky-300';
  if (score >= 50) return 'text-amber-300';
  return 'text-rose-300';
}

function barTone(score: number): string {
  if (score >= 82) return 'bg-emerald-500';
  if (score >= 65) return 'bg-sky-500';
  if (score >= 50) return 'bg-amber-500';
  return 'bg-rose-500';
}

export function FluentraXReportView({
  report,
  onBackToSetup,
  onPracticeAgain,
}: FluentraXReportViewProps) {
  const [expandedTurn, setExpandedTurn] = useState<number>(report.turnBreakdowns[0]?.turnIndex ?? -1);
  const [downloadedFile, setDownloadedFile] = useState<string>('');
  const [pdfError, setPdfError] = useState<string>('');

  const handleDownloadPdf = () => {
    setPdfError('');
    try {
      const file = downloadFluentraXPdf(report);
      setDownloadedFile(file);
    } catch (err) {
      setPdfError(err instanceof Error ? err.message : 'Could not build the PDF file in this browser.');
    }
  };

  const totalFillers = report.microObservations.fillerTally.reduce((sum, f) => sum + f.count, 0);
  const mo = report.microObservations;

  return (
    <div className="max-w-5xl mx-auto space-y-5 sm:space-y-6 fluentra-view-enter">
      {/* Executive Header */}
      <section className="rounded-2xl bg-[#0b1026] border border-slate-800/80 p-5 sm:p-7 space-y-5">
        <div className="flex flex-col lg:flex-row lg:items-start justify-between gap-5">
          <div className="space-y-2 min-w-0 max-w-2xl">
            <p className="text-xs font-medium text-sky-300">
              FluentraX · Complete Interview Dossier
            </p>
            <h2 className="font-display text-2xl sm:text-3xl font-bold text-white tracking-tight text-balance">
              {report.targetRole}
            </h2>
            <p className="text-xs text-slate-400 tabular-nums">
              {report.candidateName} · with {report.personaName} ({report.personaRole}) · {report.focusLabel} · CEFR {report.cefrLevel} · {report.turnsCount} turns · {formatDuration(report.durationSeconds)}
            </p>
            <p className="text-sm text-slate-200 leading-relaxed pt-1">
              {report.executiveSummary}
            </p>
          </div>

          <div className="rounded-xl bg-[#060918] border border-slate-800 px-5 py-4 text-center shrink-0 min-w-[164px]">
            <p className="text-[11px] font-medium text-slate-400">Overall readiness</p>
            <p className={`font-display text-4xl font-bold tabular-nums mt-1 ${scoreTone(report.overallScore)}`}>
              {report.overallScore}%
            </p>
            <p className="text-xs font-semibold text-white mt-1">{report.readinessLabel}</p>
          </div>
        </div>

        <div className="grid grid-cols-2 sm:flex sm:flex-wrap items-center gap-2.5 pt-2 border-t border-slate-800/80">
          <button
            type="button"
            onClick={handleDownloadPdf}
            className="fluentra-tap col-span-2 sm:col-span-1 min-h-[48px] sm:min-h-[44px] px-5 rounded-xl bg-sky-500 hover:bg-sky-400 text-slate-950 text-sm font-semibold inline-flex items-center justify-center gap-2 whitespace-nowrap"
          >
            <Download className="w-4 h-4" />
            <span>Download Detailed PDF</span>
          </button>
          <button
            type="button"
            onClick={onPracticeAgain}
            className="fluentra-tap min-h-[44px] px-4 rounded-xl bg-white/5 hover:bg-white/10 border border-slate-700/80 text-white text-sm font-medium inline-flex items-center justify-center gap-2 whitespace-nowrap"
          >
            <RotateCcw className="w-4 h-4" />
            <span>New Interview</span>
          </button>
          <button
            type="button"
            onClick={onBackToSetup}
            className="fluentra-tap min-h-[44px] px-4 rounded-xl text-slate-300 hover:text-white hover:bg-white/5 text-sm font-medium inline-flex items-center justify-center gap-1.5 whitespace-nowrap"
          >
            <ArrowLeft className="w-4 h-4" />
            <span>All Reports</span>
          </button>
          {downloadedFile && (
            <span className="text-xs text-emerald-300 inline-flex items-center gap-1.5">
              <CheckCircle2 className="w-3.5 h-3.5" />
              Saved {downloadedFile}
            </span>
          )}
          {pdfError && <span className="text-xs text-rose-300">{pdfError}</span>}
        </div>
      </section>

      {/* Standout & Blind Spot */}
      <section className="grid grid-cols-1 md:grid-cols-2 gap-4 items-stretch">
        <div className="rounded-2xl bg-[#0b1026] border border-slate-800/80 p-5 space-y-2">
          <p className="text-xs font-semibold text-emerald-300">Standout moment</p>
          <p className="text-sm text-white italic leading-relaxed">
            &ldquo;{report.standoutMoment.quote || 'Specific detail surfaced during the session.'}&rdquo;
          </p>
          <p className="text-xs text-slate-400 leading-relaxed">{report.standoutMoment.whyItWorked}</p>
        </div>
        <div className="rounded-2xl bg-[#0b1026] border border-slate-800/80 p-5 space-y-2">
          <p className="text-xs font-semibold text-amber-300">Highest-impact blind spot</p>
          <p className="text-sm font-semibold text-white leading-snug">{report.biggestBlindSpot.summary}</p>
          {report.biggestBlindSpot.exactMoment && (
            <p className="text-xs text-slate-400 italic leading-relaxed">
              &ldquo;{report.biggestBlindSpot.exactMoment}&rdquo;
            </p>
          )}
          <p className="text-xs text-slate-300 leading-relaxed">{report.biggestBlindSpot.fixStrategy}</p>
        </div>
      </section>

      {/* Quick Micro Summary Strip */}
      <section className="grid grid-cols-2 sm:grid-cols-4 gap-3">
        <div className="rounded-xl bg-[#0b1026] border border-slate-800/80 p-4">
          <p className="text-xs text-slate-400">Filler words caught</p>
          <p className="font-display text-2xl font-bold text-white tabular-nums mt-1">{totalFillers}</p>
        </div>
        <div className="rounded-xl bg-[#0b1026] border border-slate-800/80 p-4">
          <p className="text-xs text-slate-400">Robotic alerts</p>
          <p className="font-display text-2xl font-bold text-white tabular-nums mt-1">{report.roboticAudit.length}</p>
        </div>
        <div className="rounded-xl bg-[#0b1026] border border-slate-800/80 p-4">
          <p className="text-xs text-slate-400">Grammar &amp; phrasing fixes</p>
          <p className="font-display text-2xl font-bold text-white tabular-nums mt-1">{mo.grammarAndWordChoice.length}</p>
        </div>
        <div className="rounded-xl bg-[#0b1026] border border-slate-800/80 p-4">
          <p className="text-xs text-slate-400">Curiosity threads</p>
          <p className="font-display text-2xl font-bold text-white tabular-nums mt-1">{report.threadNavigationMap.length}</p>
        </div>
      </section>

      {/* Rubric Breakdown */}
      {report.dimensions.length > 0 && (
        <section className="rounded-2xl bg-[#0b1026] border border-slate-800/80 p-5 sm:p-6 space-y-5">
          <div className="space-y-1">
            <h3 className="font-display text-lg font-bold text-white">01. Score breakdown</h3>
            <p className="text-xs text-slate-400">Grounded directly in your exact quotes and conversation flow.</p>
          </div>
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            {report.dimensions.map((dim) => (
              <div key={dim.name} className="space-y-2 pb-4 border-b border-slate-800/70 md:border-b-0 md:pb-0">
                <div className="flex items-center justify-between gap-2 text-sm">
                  <span className="font-semibold text-white">{dim.name}</span>
                  <span className={`font-mono font-semibold tabular-nums ${scoreTone(dim.score)}`}>
                    {dim.score}/100
                  </span>
                </div>
                <div className="h-1.5 rounded-full bg-slate-800 overflow-hidden">
                  <div
                    className={`h-full rounded-full ${barTone(dim.score)}`}
                    style={{ width: `${Math.max(4, dim.score)}%` }}
                  />
                </div>
                <p className="text-xs text-slate-400 leading-relaxed">{dim.evidence}</p>
                <p className="text-xs text-slate-200 leading-relaxed">
                  <span className="text-sky-300 font-medium">Next lift: </span>
                  {dim.howToRaise}
                </p>
              </div>
            ))}
          </div>
        </section>
      )}

      {/* Robotic Phrasing Audit */}
      <section className="rounded-2xl bg-[#0b1026] border border-slate-800/80 p-5 sm:p-6 space-y-4">
        <div className="space-y-1">
          <h3 className="font-display text-lg font-bold text-white">02. Robotic &amp; rehearsed answer audit</h3>
          <p className="text-xs text-slate-400">Exact phrases that sounded scripted, and how a real human would say them.</p>
        </div>
        {report.roboticAudit.length === 0 ? (
          <p className="text-sm text-emerald-300">No scripted or robotic clichés caught — your voice stayed authentic.</p>
        ) : (
          <div className="divide-y divide-slate-800/80">
            {report.roboticAudit.map((item, idx) => (
              <div key={idx} className="py-4 first:pt-0 last:pb-0 space-y-2">
                <p className="text-sm text-rose-200 italic">&ldquo;{item.quote}&rdquo;</p>
                <p className="text-xs text-slate-400 leading-relaxed">{item.whyRobotic}</p>
                <p className="text-xs text-emerald-200 leading-relaxed">
                  <span className="font-semibold text-emerald-300">Human rewrite: </span>
                  &ldquo;{item.humanRewrite}&rdquo;
                </p>
              </div>
            ))}
          </div>
        )}
      </section>

      {/* Tiny Details & Micro-Observations */}
      <section className="rounded-2xl bg-[#0b1026] border border-slate-800/80 p-5 sm:p-6 space-y-5">
        <div className="space-y-1">
          <h3 className="font-display text-lg font-bold text-white">03. Tiny details &amp; micro-observations</h3>
          <p className="text-xs text-slate-400">Every filler word, hedging opener, grammar slip, missed cue, and pacing note captured.</p>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
          <div className="space-y-2.5">
            <h4 className="text-xs font-semibold text-slate-300">Filler words tally</h4>
            {mo.fillerTally.length === 0 ? (
              <p className="text-xs text-emerald-300">Clean delivery — zero recurring filler words noted.</p>
            ) : (
              <div className="divide-y divide-slate-800/70">
                {mo.fillerTally.map((f, idx) => (
                  <div key={idx} className="py-2 flex items-start justify-between gap-3 text-xs">
                    <div className="min-w-0">
                      <span className="font-semibold text-white">&ldquo;{f.word}&rdquo;</span>
                      {f.impactNote && <p className="text-slate-400 mt-0.5 leading-relaxed">{f.impactNote}</p>}
                    </div>
                    <span className="font-mono text-amber-300 font-semibold tabular-nums shrink-0">×{f.count}</span>
                  </div>
                ))}
              </div>
            )}
          </div>

          <div className="space-y-2.5">
            <h4 className="text-xs font-semibold text-slate-300">Hedging &amp; weak openers</h4>
            {mo.hedgingAndWeakOpeners.length === 0 ? (
              <p className="text-xs text-emerald-300">Confident phrasing without heavy hedging.</p>
            ) : (
              <div className="divide-y divide-slate-800/70">
                {mo.hedgingAndWeakOpeners.map((h, idx) => (
                  <div key={idx} className="py-2 space-y-1 text-xs">
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-semibold text-white">&ldquo;{h.phrase}&rdquo;</span>
                      <span className="font-mono text-amber-300 tabular-nums">×{h.count}</span>
                    </div>
                    <p className="text-sky-300">Try: &ldquo;{h.strongerAlternative}&rdquo;</p>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>

        {mo.grammarAndWordChoice.length > 0 && (
          <div className="space-y-2.5 pt-4 border-t border-slate-800/70">
            <h4 className="text-xs font-semibold text-slate-300">Grammar, phrasing &amp; word choice</h4>
            <div className="divide-y divide-slate-800/70">
              {mo.grammarAndWordChoice.map((g, idx) => (
                <div key={idx} className="py-3 space-y-1 text-xs">
                  <p className="text-slate-400">
                    {g.issue} · <span className="text-rose-200 italic">&ldquo;{g.quote}&rdquo;</span>
                  </p>
                  <p className="text-emerald-200">
                    Fix: &ldquo;{g.fix}&rdquo;
                  </p>
                  <p className="text-slate-400">{g.rule}</p>
                </div>
              ))}
            </div>
          </div>
        )}

        {(mo.missedSubQuestions.length > 0 || mo.deliveryAndPacingNotes.length > 0 || mo.repeatedPhrases.length > 0) && (
          <div className="grid grid-cols-1 md:grid-cols-2 gap-6 pt-4 border-t border-slate-800/70 text-xs">
            {mo.missedSubQuestions.length > 0 && (
              <div className="space-y-2">
                <h4 className="font-semibold text-amber-300">Missed sub-questions &amp; gaps</h4>
                <ul className="space-y-1.5 text-slate-300 leading-relaxed list-disc pl-4">
                  {mo.missedSubQuestions.map((m, i) => <li key={i}>{m}</li>)}
                </ul>
              </div>
            )}
            {mo.deliveryAndPacingNotes.length > 0 && (
              <div className="space-y-2">
                <h4 className="font-semibold text-sky-300">Delivery, tone &amp; pacing</h4>
                <ul className="space-y-1.5 text-slate-300 leading-relaxed list-disc pl-4">
                  {mo.deliveryAndPacingNotes.map((d, i) => <li key={i}>{d}</li>)}
                </ul>
              </div>
            )}
          </div>
        )}
      </section>

      {/* Thread Navigation Map */}
      {report.threadNavigationMap.length > 0 && (
        <section className="rounded-2xl bg-[#0b1026] border border-slate-800/80 p-5 sm:p-6 space-y-4">
          <div className="space-y-1">
            <h3 className="font-display text-lg font-bold text-white">04. Curiosity thread navigation</h3>
            <p className="text-xs text-slate-400">How effectively you navigated spontaneous follow-up threads.</p>
          </div>
          <div className="divide-y divide-slate-800/80">
            {report.threadNavigationMap.map((th, idx) => (
              <div key={idx} className="py-3.5 first:pt-0 last:pb-0 space-y-1.5 text-xs">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="text-sm font-semibold text-white">{th.thread}</span>
                  <span
                    className={`font-semibold capitalize ${
                      th.verdict === 'strong'
                        ? 'text-emerald-300'
                        : th.verdict === 'missed'
                          ? 'text-rose-300'
                          : 'text-amber-300'
                    }`}
                  >
                    {th.verdict}
                  </span>
                </div>
                <p className="text-slate-300 leading-relaxed">{th.candidateHandling}</p>
                <p className="text-sky-300 leading-relaxed">Tip: {th.coachingTip}</p>
              </div>
            ))}
          </div>
        </section>
      )}

      {/* Turn-by-Turn Coaching */}
      {report.turnBreakdowns.length > 0 && (
        <section className="rounded-2xl bg-[#0b1026] border border-slate-800/80 p-5 sm:p-6 space-y-4">
          <div className="space-y-1">
            <h3 className="font-display text-lg font-bold text-white">05. Turn-by-turn breakdown</h3>
            <p className="text-xs text-slate-400">Every exchange analyzed for subtext, clarity, and natural rewrites.</p>
          </div>
          <div className="divide-y divide-slate-800/80">
            {report.turnBreakdowns.map((tb) => {
              const open = expandedTurn === tb.turnIndex;
              return (
                <div key={tb.turnIndex} className="py-3 first:pt-0 last:pb-0">
                  <button
                    type="button"
                    onClick={() => setExpandedTurn(open ? -1 : tb.turnIndex)}
                    className="w-full min-h-[44px] flex items-center justify-between gap-3 text-left"
                  >
                    <div className="min-w-0">
                      <span className="text-[11px] font-mono text-sky-300 tabular-nums">
                        Turn {tb.turnIndex}
                      </span>
                      <p className="text-sm font-semibold text-white truncate">{tb.question}</p>
                    </div>
                    {open ? (
                      <ChevronUp className="w-4 h-4 text-slate-400 shrink-0" />
                    ) : (
                      <ChevronDown className="w-4 h-4 text-slate-400 shrink-0" />
                    )}
                  </button>
                  {open && (
                    <div className="fluentra-view-enter pt-3 pb-1 space-y-3 text-xs">
                      <div>
                        <p className="text-slate-400 font-medium mb-1">Your answer</p>
                        <p className="text-slate-200 italic leading-relaxed">&ldquo;{tb.candidateQuote}&rdquo;</p>
                      </div>
                      <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                        <div>
                          <p className="text-slate-400 font-medium mb-1">What the interviewer noticed</p>
                          <p className="text-slate-300 leading-relaxed">{tb.subtextNoticed}</p>
                        </div>
                        <div>
                          <p className="text-sky-300 font-medium mb-1">What they really wanted</p>
                          <p className="text-slate-200 leading-relaxed">{tb.interviewerWanted}</p>
                        </div>
                      </div>
                      {tb.issues.length > 0 && (
                        <div>
                          <p className="text-rose-300 font-medium mb-1">Specific issues to work on</p>
                          <ul className="list-disc pl-4 space-y-1 text-slate-300">
                            {tb.issues.map((issue, idx) => <li key={idx}>{issue}</li>)}
                          </ul>
                        </div>
                      )}
                      <div>
                        <p className="text-emerald-300 font-medium mb-1">Sharper natural rewrite</p>
                        <p className="text-emerald-100 leading-relaxed">&ldquo;{tb.naturalRewrite}&rdquo;</p>
                      </div>
                      {tb.phraseUpgrades.length > 0 && (
                        <p className="text-slate-400 leading-relaxed">
                          <span className="text-white font-medium">Phrase upgrades: </span>
                          {tb.phraseUpgrades.join(' · ')}
                        </p>
                      )}
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        </section>
      )}

      {/* Action Plan & Retry Questions */}
      <section className="grid grid-cols-1 lg:grid-cols-2 gap-5 items-stretch">
        <div className="rounded-2xl bg-[#0b1026] border border-slate-800/80 p-5 sm:p-6 space-y-4">
          <h3 className="font-display text-lg font-bold text-white">06. Prioritized study plan</h3>
          <div className="divide-y divide-slate-800/80">
            {report.studyPlan.map((step, idx) => (
              <div key={idx} className="py-3 first:pt-0 last:pb-0 space-y-1 text-xs">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-sm font-semibold text-white">{step.priorityTitle}</span>
                  <span className="text-slate-400 shrink-0">{step.timeframe}</span>
                </div>
                <p className="text-slate-300 leading-relaxed">{step.specificDrill}</p>
                <p className="text-emerald-300">Success metric: {step.successMetric}</p>
              </div>
            ))}
          </div>
        </div>

        <div className="rounded-2xl bg-[#0b1026] border border-slate-800/80 p-5 sm:p-6 space-y-4">
          <h3 className="font-display text-lg font-bold text-white">07. Custom retry questions</h3>
          <div className="divide-y divide-slate-800/80">
            {report.retryQuestions.map((q, idx) => (
              <div key={idx} className="py-3 first:pt-0 last:pb-0 space-y-1 text-xs">
                <p className="text-sm font-semibold text-white leading-snug">&ldquo;{q.question}&rdquo;</p>
                <p className="text-slate-400">Target: {q.targetSkill} · {q.whyPractice}</p>
              </div>
            ))}
          </div>
          <button
            type="button"
            onClick={handleDownloadPdf}
            className="w-full min-h-[44px] mt-2 rounded-xl bg-white/5 hover:bg-white/10 border border-slate-700/80 text-white text-xs font-semibold inline-flex items-center justify-center gap-2 transition-colors"
          >
            <FileText className="w-4 h-4 text-sky-300" />
            <span>Export full PDF dossier</span>
          </button>
        </div>
      </section>
    </div>
  );
}
