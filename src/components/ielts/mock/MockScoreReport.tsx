import { useMemo, useState } from 'react';
import {
  AlertTriangle,
  ArrowRight,
  Award,
  BookOpen,
  CheckCircle2,
  Clock,
  Download,
  Headphones,
  Mic,
  PenTool,
  RotateCcw,
  ShieldCheck,
  Target,
  XCircle,
} from 'lucide-react';
import {
  Bar,
  BarChart,
  CartesianGrid,
  ReferenceLine,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { formatBand } from '../../../types/ielts';
import { IeltsWeaknessDrillStudio } from '../IeltsWeaknessDrillStudio';
import { SessionScorecardPanel } from '../../SessionScorecardPanel';
import {
  MockFullScoreReport,
  buildMockScoreNarrative,
  exportMockReportMarkdown,
} from './mockTypes';

interface MockScoreReportProps {
  report: MockFullScoreReport;
  candidateName: string;
  savingFinal: boolean;
  onRestart: () => void;
}

type ReportTab = 'overview' | 'listening' | 'reading' | 'writing' | 'speaking';

function formatMinutesSec(sec: number): string {
  const m = Math.floor(sec / 60);
  const s = sec % 60;
  return `${m}m ${String(s).padStart(2, '0')}s`;
}

export function MockScoreReport({
  report,
  candidateName,
  savingFinal,
  onRestart,
}: MockScoreReportProps) {
  const [activeTab, setActiveTab] = useState<ReportTab>('overview');
  const [filterWrongOnly, setFilterWrongOnly] = useState<boolean>(false);
  const [showWeaknessDrills, setShowWeaknessDrills] = useState<boolean>(false);

  const narrative = useMemo(() => buildMockScoreNarrative(report), [report]);
  const targetGap = Number((report.targetBand - report.overallPracticeBand).toFixed(1));

  const chartData = useMemo(
    () => [
      { section: 'Listening', band: report.listening.practiceBand },
      { section: 'Reading', band: report.reading.practiceBand },
      { section: 'Writing', band: report.writing.practiceBand },
      { section: 'Speaking', band: report.speaking.practiceBand },
    ],
    [report]
  );

  const pacingRows = [
    {
      label: 'Listening',
      band: report.listening.practiceBand,
      used: report.listening.durationSeconds,
      allotted: report.listening.allottedSeconds,
      timedOut: report.listening.timedOut,
      metric: `${report.listening.rawScore}/${report.listening.maxScore} (${report.listening.accuracyPct}%)`,
    },
    {
      label: 'Reading',
      band: report.reading.practiceBand,
      used: report.reading.durationSeconds,
      allotted: report.reading.allottedSeconds,
      timedOut: report.reading.timedOut,
      metric: `${report.reading.rawScore}/${report.reading.maxScore} (${report.reading.accuracyPct}%)`,
    },
    {
      label: 'Writing',
      band: report.writing.practiceBand,
      used: report.writing.durationSeconds,
      allotted: report.writing.allottedSeconds,
      timedOut: report.writing.timedOut,
      metric: `${report.writing.totalWordCount} words total`,
    },
    {
      label: 'Speaking',
      band: report.speaking.practiceBand,
      used: report.speaking.durationSeconds,
      allotted: report.speaking.allottedSeconds,
      timedOut: false,
      metric: 'Parts 1–3 interview',
    },
  ];

  function handleDownloadReport() {
    const markdown = exportMockReportMarkdown(report, candidateName);
    const blob = new Blob([markdown], { type: 'text/markdown;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `ielts-mock-report-${report.track}-${new Date().toISOString().slice(0, 10)}.md`;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
  }

  const tabs: Array<{ id: ReportTab; label: string }> = [
    { id: 'overview', label: 'Score Overview' },
    { id: 'listening', label: `Listening (${report.listening.rawScore}/${report.listening.maxScore})` },
    { id: 'reading', label: `Reading (${report.reading.rawScore}/${report.reading.maxScore})` },
    { id: 'writing', label: `Writing (${formatBand(report.writing.practiceBand)})` },
    { id: 'speaking', label: `Speaking (${formatBand(report.speaking.practiceBand)})` },
  ];

  return (
    <div className="space-y-5 sm:space-y-6">
      {/* Top Official-Style Score Certificate Banner */}
      <div className="rounded-2xl border border-emerald-500/35 bg-[#0b1026]/95 p-4 sm:p-6 space-y-4 sm:space-y-5">
        <div className="flex flex-wrap items-start justify-between gap-4 sm:gap-5 border-b border-slate-800/80 pb-4 sm:pb-5">
          <div className="max-w-2xl">
            <div className="flex flex-wrap items-center gap-2 text-xs font-mono text-emerald-300">
              <Award className="h-4 w-4" />
              <span>{report.track === 'academic' ? 'Academic Module' : 'General Training Module'}</span>
              <span>·</span>
              <span>{report.format === 'full' ? 'Full-Length Exam' : 'Focused 4-Skill Mock'}</span>
              <span>·</span>
              <span>Practice Band Estimate (Not Official IELTS)</span>
            </div>
            <h2 className="mt-1.5 text-xl sm:text-2xl font-semibold tracking-tight text-white">
              Comprehensive Mock Examination Breakdown
            </h2>
            <p className="mt-1 text-xs sm:text-sm text-slate-300">
              Candidate: <span className="font-medium text-white">{candidateName}</span> · Total Time:{' '}
              <span className="font-mono text-slate-200 tabular-nums">
                {formatMinutesSec(report.totalDurationSeconds)}
              </span>{' '}
              / {Math.round(report.allottedTotalSeconds / 60)}m allotted
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-3 sm:gap-4">
            <div className="rounded-xl border border-slate-800 bg-[#080d20] px-3.5 sm:px-4 py-2.5 sm:py-3 text-right">
              <p className="text-[11px] uppercase tracking-wider text-slate-400">CEFR · Target Gap</p>
              <p className="mt-0.5 text-xs sm:text-sm font-semibold text-sky-300">{report.cefrEquivalent}</p>
              <p className="font-mono text-xs text-slate-300 tabular-nums">
                {targetGap <= 0
                  ? `Goal ${report.targetBand.toFixed(1)} Met`
                  : `+${targetGap.toFixed(1)} to Goal ${report.targetBand.toFixed(1)}`}
              </p>
            </div>

            <div className="rounded-2xl border border-emerald-500/45 bg-emerald-500/10 px-4 sm:px-6 py-2.5 sm:py-3 text-center">
              <p className="text-[11px] uppercase tracking-wider text-emerald-300">Overall Band</p>
              <p className="font-mono text-3xl sm:text-4xl font-bold text-white tabular-nums">
                {formatBand(report.overallPracticeBand)}
              </p>
            </div>
          </div>
        </div>

        {/* 4-Section Summary Strip */}
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
          {[
            {
              key: 'listening',
              icon: Headphones,
              accent: 'text-amber-400',
              label: 'Listening',
              band: report.listening.practiceBand,
              detail: `${report.listening.rawScore}/${report.listening.maxScore} correct (${report.listening.accuracyPct}%)`,
            },
            {
              key: 'reading',
              icon: BookOpen,
              accent: 'text-violet-400',
              label: 'Reading',
              band: report.reading.practiceBand,
              detail: `${report.reading.rawScore}/${report.reading.maxScore} correct (${report.reading.accuracyPct}%)`,
            },
            {
              key: 'writing',
              icon: PenTool,
              accent: 'text-emerald-400',
              label: 'Writing',
              band: report.writing.practiceBand,
              detail: report.writing.task1
                ? `T1 ${formatBand(report.writing.task1.evaluation.practiceBand)} (33%) · T2 ${formatBand(report.writing.task2.evaluation.practiceBand)} (67%)`
                : `${report.writing.totalWordCount} words`,
            },
            {
              key: 'speaking',
              icon: Mic,
              accent: 'text-sky-400',
              label: 'Speaking',
              band: report.speaking.practiceBand,
              detail: 'Parts 1–3 · 4-criterion score',
            },
          ].map((card) => (
            <div key={card.key} className="rounded-xl border border-slate-800 bg-[#080d20] p-4">
              <div className="flex items-center justify-between">
                <span className="inline-flex items-center gap-1.5 text-xs font-medium uppercase tracking-wider text-slate-400">
                  <card.icon className={`h-4 w-4 ${card.accent}`} />
                  {card.label}
                </span>
                <span className="font-mono text-2xl font-bold text-white tabular-nums">
                  {formatBand(card.band)}
                </span>
              </div>
              <p className="mt-2 text-xs text-slate-400">{card.detail}</p>
            </div>
          ))}
        </div>

        {/* Navigation Sub-tabs + Export */}
        <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
          <div className="flex flex-wrap items-center gap-1.5 rounded-xl border border-slate-800 bg-[#080d20] p-1">
            {tabs.map((tab) => (
              <button
                key={tab.id}
                type="button"
                onClick={() => setActiveTab(tab.id)}
                className={`rounded-lg px-3 py-1.5 text-xs font-medium whitespace-nowrap transition ${
                  activeTab === tab.id
                    ? 'bg-violet-600 text-white'
                    : 'text-slate-300 hover:text-white'
                }`}
              >
                {tab.label}
              </button>
            ))}
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => setShowWeaknessDrills(true)}
              className="inline-flex items-center gap-1.5 rounded-lg border border-amber-500/50 bg-amber-500/15 px-3.5 py-2 text-xs font-semibold text-amber-200 hover:bg-amber-500/25 whitespace-nowrap"
            >
              <Target className="h-3.5 w-3.5" />
              Launch Targeted Weakness Drills
            </button>
            <button
              type="button"
              onClick={handleDownloadReport}
              className="inline-flex items-center gap-1.5 rounded-lg border border-slate-700 bg-[#080d20] px-3.5 py-2 text-xs font-medium text-slate-200 hover:border-slate-500 whitespace-nowrap"
            >
              <Download className="h-3.5 w-3.5" />
              Export Report (.md)
            </button>
            <button
              type="button"
              onClick={onRestart}
              className="inline-flex items-center gap-1.5 rounded-lg bg-violet-600 px-3.5 py-2 text-xs font-semibold text-white hover:bg-violet-500 whitespace-nowrap"
            >
              <RotateCcw className="h-3.5 w-3.5" />
              New Simulation
            </button>
          </div>
        </div>
      </div>

      {showWeaknessDrills && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/80 p-4 backdrop-blur-sm overflow-y-auto">
          <div className="w-full max-w-4xl max-h-[92vh] overflow-y-auto rounded-2xl border border-slate-700 bg-[#0b1026] p-4 shadow-2xl">
            <IeltsWeaknessDrillStudio
              track={report.track}
              initialSkill={narrative.weakestSkill}
              weaknessLabel={narrative.weakestSubCriterion?.area}
              onClose={() => setShowWeaknessDrills(false)}
            />
          </div>
        </div>
      )}

      {/* TAB 1: Overview & Priorities */}
      {activeTab === 'overview' && (
        <div className="space-y-5">
          <div className="grid grid-cols-1 gap-5 lg:grid-cols-12">
            {/* Skill Comparison Bar Chart */}
            <div className="rounded-2xl border border-slate-800/90 bg-[#0b1026]/95 p-5 lg:col-span-6">
              <div className="flex items-center justify-between">
                <p className="text-xs font-semibold uppercase tracking-wider text-slate-300">
                  Section Bands vs Target Goal ({report.targetBand.toFixed(1)})
                </p>
                <span className="font-mono text-xs text-emerald-300 tabular-nums">
                  Overall {formatBand(report.overallPracticeBand)}
                </span>
              </div>
              <div className="mt-4 h-60 w-full">
                <ResponsiveContainer width="100%" height="100%">
                  <BarChart data={chartData}>
                    <CartesianGrid strokeDasharray="3 3" stroke="#1e293b" />
                    <XAxis dataKey="section" stroke="#94a3b8" fontSize={12} />
                    <YAxis domain={[0, 9]} ticks={[0, 3, 5, 6, 7, 8, 9]} stroke="#94a3b8" fontSize={11} />
                    <Tooltip
                      contentStyle={{
                        backgroundColor: '#0b1026',
                        borderColor: '#334155',
                        borderRadius: '10px',
                        fontSize: '12px',
                      }}
                    />
                    <ReferenceLine
                      y={report.targetBand}
                      stroke="#34d399"
                      strokeDasharray="4 4"
                      label={{
                        value: `Target ${report.targetBand.toFixed(1)}`,
                        fill: '#34d399',
                        fontSize: 11,
                        position: 'insideTopRight',
                      }}
                    />
                    <Bar dataKey="band" name="Practice Band" fill="#8b5cf6" radius={[6, 6, 0, 0]} />
                  </BarChart>
                </ResponsiveContainer>
              </div>
            </div>

            {/* Pacing & Time Allocation */}
            <div className="rounded-2xl border border-slate-800/90 bg-[#0b1026]/95 p-5 lg:col-span-6 space-y-3">
              <div className="flex items-center gap-2 text-xs font-semibold uppercase tracking-wider text-sky-300">
                <Clock className="h-4 w-4" />
                Time Management & Pacing Telemetry
              </div>
              <div className="space-y-2.5">
                {pacingRows.map((row) => {
                  const pct = Math.min(100, Math.round((row.used / Math.max(1, row.allotted)) * 100));
                  return (
                    <div key={row.label} className="rounded-xl border border-slate-800 bg-[#080d20] p-3.5 space-y-2">
                      <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                        <span className="font-semibold text-white">{row.label}</span>
                        <div className="flex items-center gap-3 font-mono tabular-nums text-slate-300">
                          <span>{row.metric}</span>
                          <span>·</span>
                          <span>
                            {formatMinutesSec(row.used)} / {Math.round(row.allotted / 60)}m
                          </span>
                          {row.timedOut && (
                            <span className="inline-flex items-center gap-1 text-amber-300">
                              <AlertTriangle className="h-3 w-3" />
                              Auto-submitted
                            </span>
                          )}
                        </div>
                      </div>
                      <div className="h-1.5 w-full overflow-hidden rounded-full bg-slate-900">
                        <div
                          className={`h-full ${row.timedOut ? 'bg-amber-400' : 'bg-sky-400'}`}
                          style={{ width: `${pct}%` }}
                        />
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
          </div>

          {/* Diagnostic Strengths & Improvements */}
          <div className="grid grid-cols-1 gap-5 lg:grid-cols-12">
            <div className="rounded-2xl border border-slate-800/90 bg-[#0b1026]/95 p-5 lg:col-span-6 space-y-3">
              <p className="text-xs font-semibold uppercase tracking-wider text-emerald-300">
                Observed Exam Strengths
              </p>
              <ul className="space-y-2 text-sm text-slate-200">
                {narrative.strengths.map((s, idx) => (
                  <li key={idx} className="flex items-start gap-2">
                    <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-emerald-400" />
                    <span>{s}</span>
                  </li>
                ))}
              </ul>
            </div>

            <div className="rounded-2xl border border-slate-800/90 bg-[#0b1026]/95 p-5 lg:col-span-6 space-y-3">
              <div className="flex items-center gap-2 text-xs font-semibold uppercase tracking-wider text-amber-300">
                <Target className="h-4 w-4" />
                Highest-Impact Band Improvements
              </div>
              <ul className="space-y-2 text-sm text-slate-200">
                {narrative.improvements.map((imp, idx) => (
                  <li key={idx} className="flex items-start gap-2">
                    <ArrowRight className="mt-0.5 h-4 w-4 shrink-0 text-amber-400" />
                    <span>{imp}</span>
                  </li>
                ))}
              </ul>
            </div>
          </div>
        </div>
      )}

      {/* TAB 2: Listening Audit */}
      {activeTab === 'listening' && (
        <div className="space-y-5">
          <div className="grid grid-cols-1 gap-5 lg:grid-cols-12">
            <div className="rounded-2xl border border-slate-800/90 bg-[#0b1026]/95 p-5 lg:col-span-6 space-y-3">
              <p className="text-xs font-semibold uppercase tracking-wider text-amber-300">
                Accuracy by Listening Section
              </p>
              <div className="space-y-2.5">
                {report.listening.sectionStats.map((sec) => (
                  <div key={sec.sectionNumber} className="rounded-xl border border-slate-800 bg-[#080d20] p-3.5">
                    <div className="flex items-center justify-between text-xs">
                      <span className="font-medium text-white">{sec.title}</span>
                      <span className="font-mono text-slate-300 tabular-nums">
                        {sec.rawScore}/{sec.maxScore} · {sec.accuracyPct}%
                      </span>
                    </div>
                    <div className="mt-2 h-1.5 w-full overflow-hidden rounded-full bg-slate-900">
                      <div className="h-full bg-amber-400" style={{ width: `${sec.accuracyPct}%` }} />
                    </div>
                  </div>
                ))}
              </div>
            </div>

            <div className="rounded-2xl border border-slate-800/90 bg-[#0b1026]/95 p-5 lg:col-span-6 space-y-3">
              <p className="text-xs font-semibold uppercase tracking-wider text-sky-300">
                Accuracy by Question Format
              </p>
              <div className="space-y-2.5">
                {report.listening.byQuestionType.map((fmt) => (
                  <div key={fmt.type} className="rounded-xl border border-slate-800 bg-[#080d20] p-3.5">
                    <div className="flex items-center justify-between text-xs">
                      <span className="font-medium text-white">{fmt.label}</span>
                      <span className="font-mono text-slate-300 tabular-nums">
                        {fmt.correct}/{fmt.total} · {fmt.accuracyPct}%
                      </span>
                    </div>
                    <div className="mt-2 h-1.5 w-full overflow-hidden rounded-full bg-slate-900">
                      <div className="h-full bg-sky-400" style={{ width: `${fmt.accuracyPct}%` }} />
                    </div>
                  </div>
                ))}
              </div>
            </div>
          </div>

          {/* Item-by-Item Answer Key & Transcript Evidence */}
          <div className="rounded-2xl border border-slate-800/90 bg-[#0b1026]/95 p-5 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-800 pb-3">
              <p className="text-xs font-semibold uppercase tracking-wider text-slate-300">
                Question-by-Question Listening Audit
              </p>
              <button
                type="button"
                onClick={() => setFilterWrongOnly((v) => !v)}
                className={`rounded-lg border px-3 py-1.5 text-xs font-medium transition ${
                  filterWrongOnly
                    ? 'border-amber-400/50 bg-amber-500/15 text-amber-200'
                    : 'border-slate-800 bg-[#080d20] text-slate-300'
                }`}
              >
                {filterWrongOnly ? 'Showing Missed Items Only' : 'Show Missed Items Only'}
              </button>
            </div>

            <div className="space-y-3">
              {report.listening.items
                .filter((item) => (!filterWrongOnly ? true : !item.correct))
                .map((item) => (
                  <div
                    key={item.questionId}
                    className={`rounded-xl border p-4 space-y-1.5 ${
                      item.correct
                        ? 'border-emerald-500/25 bg-[#080d20]'
                        : 'border-rose-500/35 bg-rose-500/5'
                    }`}
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                      <span className="font-mono text-slate-400">
                        Q{item.globalNumber} · Part {item.sectionNumber}
                      </span>
                      <span
                        className={`inline-flex items-center gap-1 font-medium ${
                          item.correct ? 'text-emerald-300' : 'text-rose-300'
                        }`}
                      >
                        {item.correct ? (
                          <CheckCircle2 className="h-3.5 w-3.5" />
                        ) : (
                          <XCircle className="h-3.5 w-3.5" />
                        )}
                        {item.correct ? 'Correct' : 'Incorrect'}
                      </span>
                    </div>
                    <p className="text-sm font-medium text-white">{item.prompt}</p>
                    <div className="flex flex-wrap items-center gap-4 text-xs">
                      <span className="text-slate-300">
                        Your answer:{' '}
                        <span className={item.correct ? 'text-emerald-300' : 'text-rose-300'}>
                          {item.userAnswer || '(blank)'}
                        </span>
                      </span>
                      <span className="text-slate-300">
                        Accepted:{' '}
                        <span className="text-emerald-300">{item.acceptedAnswers.join(' / ')}</span>
                      </span>
                    </div>
                    {item.evidenceLine && (
                      <p className="text-xs italic text-slate-400">Audio quote: {item.evidenceLine}</p>
                    )}
                    <p className="text-xs text-slate-400">{item.rationale}</p>
                  </div>
                ))}
            </div>
          </div>
        </div>
      )}

      {/* TAB 3: Reading Audit */}
      {activeTab === 'reading' && (
        <div className="space-y-5">
          <div className="grid grid-cols-1 gap-5 lg:grid-cols-12">
            <div className="rounded-2xl border border-slate-800/90 bg-[#0b1026]/95 p-5 lg:col-span-6 space-y-3">
              <p className="text-xs font-semibold uppercase tracking-wider text-violet-300">
                Accuracy by Reading Passage
              </p>
              <div className="space-y-2.5">
                {report.reading.passageStats.map((ps) => (
                  <div key={ps.passageId} className="rounded-xl border border-slate-800 bg-[#080d20] p-3.5">
                    <div className="flex items-center justify-between text-xs">
                      <span className="font-medium text-white">
                        Passage {ps.passageIndex}: {ps.title}
                      </span>
                      <span className="font-mono text-slate-300 tabular-nums shrink-0 ml-2">
                        {ps.rawScore}/{ps.maxScore} · {ps.accuracyPct}%
                      </span>
                    </div>
                    <div className="mt-2 h-1.5 w-full overflow-hidden rounded-full bg-slate-900">
                      <div className="h-full bg-violet-400" style={{ width: `${ps.accuracyPct}%` }} />
                    </div>
                  </div>
                ))}
              </div>
            </div>

            <div className="rounded-2xl border border-slate-800/90 bg-[#0b1026]/95 p-5 lg:col-span-6 space-y-3">
              <p className="text-xs font-semibold uppercase tracking-wider text-sky-300">
                Accuracy by Reading Task Type
              </p>
              <div className="space-y-2.5">
                {report.reading.byQuestionType.map((fmt) => (
                  <div key={fmt.type} className="rounded-xl border border-slate-800 bg-[#080d20] p-3.5">
                    <div className="flex items-center justify-between text-xs">
                      <span className="font-medium text-white">{fmt.label}</span>
                      <span className="font-mono text-slate-300 tabular-nums">
                        {fmt.correct}/{fmt.total} · {fmt.accuracyPct}%
                      </span>
                    </div>
                    <div className="mt-2 h-1.5 w-full overflow-hidden rounded-full bg-slate-900">
                      <div className="h-full bg-sky-400" style={{ width: `${fmt.accuracyPct}%` }} />
                    </div>
                  </div>
                ))}
              </div>
            </div>
          </div>

          <div className="rounded-2xl border border-slate-800/90 bg-[#0b1026]/95 p-5 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-800 pb-3">
              <p className="text-xs font-semibold uppercase tracking-wider text-slate-300">
                Question-by-Question Reading Audit
              </p>
              <button
                type="button"
                onClick={() => setFilterWrongOnly((v) => !v)}
                className={`rounded-lg border px-3 py-1.5 text-xs font-medium transition ${
                  filterWrongOnly
                    ? 'border-amber-400/50 bg-amber-500/15 text-amber-200'
                    : 'border-slate-800 bg-[#080d20] text-slate-300'
                }`}
              >
                {filterWrongOnly ? 'Showing Missed Items Only' : 'Show Missed Items Only'}
              </button>
            </div>

            <div className="space-y-3">
              {report.reading.items
                .filter((item) => (!filterWrongOnly ? true : !item.correct))
                .map((item) => (
                  <div
                    key={item.questionId}
                    className={`rounded-xl border p-4 space-y-1.5 ${
                      item.correct
                        ? 'border-emerald-500/25 bg-[#080d20]'
                        : 'border-rose-500/35 bg-rose-500/5'
                    }`}
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                      <span className="font-mono text-slate-400">
                        Q{item.globalNumber} · Passage {item.passageIndex} · {item.paragraphRef}
                      </span>
                      <span
                        className={`inline-flex items-center gap-1 font-medium ${
                          item.correct ? 'text-emerald-300' : 'text-rose-300'
                        }`}
                      >
                        {item.correct ? (
                          <CheckCircle2 className="h-3.5 w-3.5" />
                        ) : (
                          <XCircle className="h-3.5 w-3.5" />
                        )}
                        {item.correct ? 'Correct' : 'Incorrect'}
                      </span>
                    </div>
                    <p className="text-sm font-medium text-white">{item.prompt}</p>
                    <div className="flex flex-wrap items-center gap-4 text-xs">
                      <span className="text-slate-300">
                        Your answer:{' '}
                        <span className={item.correct ? 'text-emerald-300' : 'text-rose-300'}>
                          {item.userAnswer || '(blank)'}
                        </span>
                      </span>
                      <span className="text-slate-300">
                        Accepted:{' '}
                        <span className="text-emerald-300">{item.acceptedAnswers.join(' / ')}</span>
                      </span>
                    </div>
                    <p className="text-xs text-slate-400">{item.rationale}</p>
                  </div>
                ))}
            </div>
          </div>
        </div>
      )}

      {/* TAB 4: Writing Breakdown */}
      {activeTab === 'writing' && (
        <div className="space-y-5">
          {/* Combined 4-Criteria Strip */}
          <div className="rounded-2xl border border-slate-800/90 bg-[#0b1026]/95 p-5 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-800 pb-3">
              <div>
                <p className="text-xs font-mono text-emerald-300">
                  {report.writing.task1
                    ? 'Weighted IELTS Formula: 33.3% Task 1 + 66.7% Task 2'
                    : 'Task 2 Assessment'}
                </p>
                <h3 className="mt-0.5 text-lg font-semibold text-white">
                  Combined Writing Criteria Breakdown
                </h3>
              </div>
              <span className="font-mono text-2xl font-bold text-white tabular-nums">
                Band {formatBand(report.writing.practiceBand)}
              </span>
            </div>

            <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
              {[
                ['Task Achievement / Response', report.writing.combinedCriteria.taskResponse],
                ['Coherence & Cohesion', report.writing.combinedCriteria.coherenceCohesion],
                ['Lexical Resource', report.writing.combinedCriteria.lexicalResource],
                ['Grammatical Range', report.writing.combinedCriteria.grammaticalRange],
              ].map(([label, val]) => (
                <div key={String(label)} className="rounded-xl border border-slate-800 bg-[#080d20] p-3.5">
                  <p className="text-xs text-slate-400">{label}</p>
                  <p className="mt-1 font-mono text-xl font-semibold text-white tabular-nums">
                    {formatBand(Number(val))}
                  </p>
                </div>
              ))}
            </div>
          </div>

          {[report.writing.task1, report.writing.task2]
            .filter((t): t is NonNullable<typeof t> => Boolean(t))
            .map((outcome) => (
              <div
                key={outcome.task.id}
                className="rounded-2xl border border-slate-800/90 bg-[#0b1026]/95 p-5 space-y-4"
              >
                <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-800 pb-3">
                  <div>
                    <p className="text-xs font-mono text-sky-300">
                      Task {outcome.task.taskNumber} · Weight {Math.round(outcome.weight * 100)}% ·{' '}
                      {outcome.wordCount}/{outcome.task.minWords} words
                    </p>
                    <h4 className="mt-0.5 text-base font-semibold text-white">
                      {outcome.task.title}
                    </h4>
                  </div>
                  <span className="font-mono text-xl font-bold text-emerald-300 tabular-nums">
                    Band {formatBand(outcome.evaluation.practiceBand)}
                  </span>
                </div>

                <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
                  {[
                    [
                      outcome.task.taskNumber === 1 ? 'Task Achievement' : 'Task Response',
                      outcome.evaluation.criteria.taskResponse,
                    ],
                    ['Coherence & Cohesion', outcome.evaluation.criteria.coherenceCohesion],
                    ['Lexical Resource', outcome.evaluation.criteria.lexicalResource],
                    ['Grammatical Range', outcome.evaluation.criteria.grammaticalRange],
                  ].map(([lbl, num]) => (
                    <div key={String(lbl)} className="rounded-lg border border-slate-800 bg-[#080d20] p-3">
                      <p className="text-[11px] text-slate-400">{lbl}</p>
                      <p className="mt-0.5 font-mono text-base font-semibold text-white tabular-nums">
                        {formatBand(Number(num))}
                      </p>
                    </div>
                  ))}
                </div>

                <p className="text-sm leading-relaxed text-slate-200">
                  {outcome.evaluation.examinerSummary}
                </p>

                {(outcome.evaluation.grammarCorrections.length > 0 ||
                  outcome.evaluation.lexicalUpgrades.length > 0) && (
                  <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
                    {outcome.evaluation.grammarCorrections.length > 0 && (
                      <div className="rounded-xl border border-slate-800 bg-[#080d20] p-4 space-y-2">
                        <p className="text-xs font-semibold uppercase tracking-wider text-sky-300">
                          Grammar Refinements
                        </p>
                        {outcome.evaluation.grammarCorrections.map((c, idx) => (
                          <div key={idx} className="border-t border-slate-800/80 pt-2 first:border-t-0 first:pt-0">
                            <p className="text-xs text-rose-300 line-through">{c.original}</p>
                            <p className="text-sm font-medium text-emerald-300">{c.corrected}</p>
                            <p className="text-xs text-slate-400">{c.reason}</p>
                          </div>
                        ))}
                      </div>
                    )}
                    {outcome.evaluation.lexicalUpgrades.length > 0 && (
                      <div className="rounded-xl border border-slate-800 bg-[#080d20] p-4 space-y-2">
                        <p className="text-xs font-semibold uppercase tracking-wider text-violet-300">
                          Band 8 Lexical Upgrades
                        </p>
                        {outcome.evaluation.lexicalUpgrades.map((u, idx) => (
                          <div key={idx} className="border-t border-slate-800/80 pt-2 first:border-t-0 first:pt-0">
                            <p className="text-xs text-slate-400">
                              <span className="text-slate-200">{u.original}</span> →{' '}
                              <span className="font-semibold text-violet-300">{u.band8Alternative}</span>
                            </p>
                            <p className="text-xs text-slate-400">{u.note}</p>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                )}

                {outcome.evaluation.modelRevisionExcerpt && (
                  <div className="rounded-xl border border-slate-800 bg-[#080d20] p-4">
                    <p className="text-xs font-semibold uppercase tracking-wider text-emerald-300">
                      Sample Band 8 Model Excerpt
                    </p>
                    <p className="mt-1.5 text-sm italic leading-relaxed text-slate-200">
                      {outcome.evaluation.modelRevisionExcerpt}
                    </p>
                  </div>
                )}
              </div>
            ))}
        </div>
      )}

      {/* TAB 5: Speaking Breakdown */}
      {activeTab === 'speaking' && (
        <div className="rounded-2xl border border-slate-800/90 bg-[#0b1026]/95 p-5 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-800 pb-3">
            <div>
              <p className="text-xs font-mono text-sky-300">
                {report.speaking.title} · {formatMinutesSec(report.speaking.durationSeconds)}
              </p>
              <h3 className="mt-0.5 text-lg font-semibold text-white">
                Speaking 4-Criterion Examiner Assessment
              </h3>
            </div>
            <span className="font-mono text-2xl font-bold text-white tabular-nums">
              Band {formatBand(report.speaking.practiceBand)}
            </span>
          </div>

          <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
            {[
              ['Fluency & Coherence', report.speaking.evaluation.criteria.fluencyCoherence],
              ['Lexical Resource', report.speaking.evaluation.criteria.lexicalResource],
              ['Grammatical Range', report.speaking.evaluation.criteria.grammaticalRange],
              ['Pronunciation', report.speaking.evaluation.criteria.pronunciation],
            ].map(([lbl, num]) => (
              <div key={String(lbl)} className="rounded-xl border border-slate-800 bg-[#080d20] p-3.5">
                <p className="text-xs text-slate-400">{lbl}</p>
                <p className="mt-1 font-mono text-xl font-semibold text-white tabular-nums">
                  {formatBand(Number(num))}
                </p>
              </div>
            ))}
          </div>

          <p className="text-sm leading-relaxed text-slate-200">
            {report.speaking.evaluation.examinerSummary}
          </p>

          {(report.speaking.evaluation.grammarCorrections.length > 0 ||
            report.speaking.evaluation.vocabularyUpgrades.length > 0) && (
            <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
              {report.speaking.evaluation.grammarCorrections.length > 0 && (
                <div className="rounded-xl border border-slate-800 bg-[#080d20] p-4 space-y-2">
                  <p className="text-xs font-semibold uppercase tracking-wider text-sky-300">
                    Sentence Refinements
                  </p>
                  {report.speaking.evaluation.grammarCorrections.map((c, idx) => (
                    <div key={idx} className="border-t border-slate-800/80 pt-2 first:border-t-0 first:pt-0">
                      <p className="text-xs text-rose-300 line-through">{c.original}</p>
                      <p className="text-sm font-medium text-emerald-300">{c.corrected}</p>
                      <p className="text-xs text-slate-400">{c.explanation}</p>
                    </div>
                  ))}
                </div>
              )}
              {report.speaking.evaluation.vocabularyUpgrades.length > 0 && (
                <div className="rounded-xl border border-slate-800 bg-[#080d20] p-4 space-y-2">
                  <p className="text-xs font-semibold uppercase tracking-wider text-violet-300">
                    Band 8 Lexical Upgrades
                  </p>
                  {report.speaking.evaluation.vocabularyUpgrades.map((v, idx) => (
                    <div key={idx} className="border-t border-slate-800/80 pt-2 first:border-t-0 first:pt-0">
                      <p className="text-xs text-slate-400">
                        <span className="text-slate-200">{v.basic}</span> →{' '}
                        <span className="font-semibold text-violet-300">{v.band8}</span>
                      </p>
                      <p className="text-xs italic text-slate-300">&ldquo;{v.example}&rdquo;</p>
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}

          {report.speaking.evaluation.nextFocusTip && (
            <div className="rounded-xl border border-slate-800 bg-[#080d20] p-4 text-xs text-slate-300">
              <span className="font-semibold text-sky-300">Examiner Next Focus: </span>
              {report.speaking.evaluation.nextFocusTip}
            </div>
          )}
        </div>
      )}

      {/* Persistence Confirmation */}
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-slate-800/80 bg-[#0b1026]/80 px-4 py-3 text-xs text-slate-300">
        <span className="inline-flex items-center gap-2">
          <ShieldCheck className="h-4 w-4 text-emerald-400" />
          {savingFinal
            ? 'Recording comprehensive mock exam results to your IELTS Navigator ledger...'
            : 'Mock exam results and 4-skill criteria saved to your IELTS Navigator progress.'}
        </span>
        <span className="font-mono text-slate-400">Simulated Practice Band · Not Official IELTS</span>
      </div>

      <SessionScorecardPanel
        draft={{
          sessionType: 'ielts_mock',
          title: `IELTS ${report.format === 'full' ? 'Full-Length' : 'Focused'} Mock (${
            report.track === 'academic' ? 'Academic' : 'General Training'
          })`,
          subtitle: `${report.cefrEquivalent} · Goal ${report.targetBand.toFixed(1)}`,
          overallScoreLabel: `Band ${formatBand(report.overallPracticeBand)}`,
          overallScoreNumeric: Math.round((report.overallPracticeBand / 9) * 100),
          durationSeconds: report.totalDurationSeconds,
          xpEarned: Math.round(report.overallPracticeBand * 35),
          metrics: [
            { label: 'Listening', value: Math.round((report.listening.practiceBand / 9) * 100), maxValue: 100, displayValue: formatBand(report.listening.practiceBand) },
            { label: 'Reading', value: Math.round((report.reading.practiceBand / 9) * 100), maxValue: 100, displayValue: formatBand(report.reading.practiceBand) },
            { label: 'Writing', value: Math.round((report.writing.practiceBand / 9) * 100), maxValue: 100, displayValue: formatBand(report.writing.practiceBand) },
            { label: 'Speaking', value: Math.round((report.speaking.practiceBand / 9) * 100), maxValue: 100, displayValue: formatBand(report.speaking.practiceBand) },
          ],
          strengths: narrative.strengths,
          focusAreas: narrative.improvements,
          corrections: report.speaking.evaluation.grammarCorrections.map((c) => ({
            original: c.original,
            corrected: c.corrected,
            explanation: c.explanation,
          })),
          summaryText: `${report.format === 'full' ? 'Full-Length' : 'Focused'} ${report.track === 'academic' ? 'Academic' : 'General Training'} Mock Score: Listening ${formatBand(report.listening.practiceBand)}, Reading ${formatBand(report.reading.practiceBand)}, Writing ${formatBand(report.writing.practiceBand)}, Speaking ${formatBand(report.speaking.practiceBand)}.`,
        }}
      />
    </div>
  );
}
