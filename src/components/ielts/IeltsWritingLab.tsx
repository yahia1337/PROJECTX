import { useEffect, useMemo, useState } from 'react';
import {
  AlertCircle,
  ArrowRight,
  Award,
  CheckCircle2,
  Clock,
  FileText,
  Loader2,
  Sparkles,
} from 'lucide-react';
import {
  Bar,
  BarChart,
  CartesianGrid,
  Legend,
  Line,
  LineChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { useAuth } from '../AuthContext';
import { IELTS_WRITING_TASKS } from '../../data/ieltsContent';
import { logAiUsage } from '../../lib/aiUsage';
import { authFetch } from '../../lib/authFetch';
import {
  IeltsDifficultyTier,
  IeltsTrack,
  IeltsWritingEvaluation,
  IeltsWritingTask,
  formatBand,
} from '../../types/ielts';
import { SessionScorecardPanel } from '../SessionScorecardPanel';

export interface IeltsWritingSubmissionPayload {
  taskId: string;
  title: string;
  track: IeltsTrack;
  difficulty: IeltsDifficultyTier;
  simulationMode: boolean;
  durationSeconds: number;
  evaluation: IeltsWritingEvaluation;
}

interface IeltsWritingLabProps {
  track: IeltsTrack;
  initialTaskId?: string;
  simulationMode?: boolean;
  embeddedInMock?: boolean;
  onCompleteAttempt: (payload: IeltsWritingSubmissionPayload) => Promise<void> | void;
}

export function IeltsWritingLab({
  track,
  initialTaskId,
  simulationMode: forcedSimulationMode,
  embeddedInMock = false,
  onCompleteAttempt,
}: IeltsWritingLabProps) {
  const { user } = useAuth();
  const tasks = useMemo(
    () => IELTS_WRITING_TASKS.filter((t) => t.track === track),
    [track]
  );

  const [selectedId, setSelectedId] = useState<string>(() => {
    const found = tasks.find((t) => t.id === initialTaskId);
    return found?.id ?? tasks[0]?.id ?? IELTS_WRITING_TASKS[0].id;
  });

  useEffect(() => {
    if (initialTaskId && tasks.some((t) => t.id === initialTaskId)) {
      setSelectedId(initialTaskId);
    } else if (!tasks.some((t) => t.id === selectedId) && tasks[0]) {
      setSelectedId(tasks[0].id);
    }
  }, [initialTaskId, tasks, selectedId]);

  const activeTask: IeltsWritingTask = useMemo(
    () => tasks.find((t) => t.id === selectedId) ?? tasks[0] ?? IELTS_WRITING_TASKS[0],
    [tasks, selectedId]
  );

  const [simulationMode, setSimulationMode] = useState<boolean>(Boolean(forcedSimulationMode));
  useEffect(() => {
    if (typeof forcedSimulationMode === 'boolean') {
      setSimulationMode(forcedSimulationMode);
    }
  }, [forcedSimulationMode]);

  const [essay, setEssay] = useState<string>('');
  const [secondsLeft, setSecondsLeft] = useState<number>(activeTask.recommendedMinutes * 60);
  const [evaluating, setEvaluating] = useState<boolean>(false);
  const [evaluation, setEvaluation] = useState<IeltsWritingEvaluation | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [savedNotice, setSavedNotice] = useState<boolean>(false);

  useEffect(() => {
    setEssay('');
    setSecondsLeft(activeTask.recommendedMinutes * 60);
    setEvaluation(null);
    setErrorMsg(null);
    setSavedNotice(false);
  }, [activeTask.id, activeTask.recommendedMinutes]);

  useEffect(() => {
    if (evaluation) return;
    const id = window.setInterval(() => {
      setSecondsLeft((prev) => (prev > 0 ? prev - 1 : 0));
    }, 1000);
    return () => window.clearInterval(id);
  }, [evaluation, activeTask.id]);

  const wordCount = useMemo(
    () => (essay.trim() ? essay.trim().split(/\s+/).filter(Boolean).length : 0),
    [essay]
  );

  function formatClock(sec: number): string {
    const m = Math.floor(sec / 60);
    const s = sec % 60;
    return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
  }

  async function handleSubmitWriting() {
    if (wordCount < 25 || evaluating) {
      setErrorMsg('Please write at least 25 words before requesting IELTS Writing feedback.');
      return;
    }

    setEvaluating(true);
    setErrorMsg(null);
    try {
      const promptWithBullets = activeTask.bulletRequirements
        ? `${activeTask.prompt} Include: ${activeTask.bulletRequirements.join('; ')}`
        : activeTask.prompt;

      const res = await authFetch('/api/ielts/evaluate-writing', {
        method: 'POST',
        body: JSON.stringify({
          track,
          taskNumber: activeTask.taskNumber,
          taskTitle: activeTask.title,
          taskPrompt: promptWithBullets,
          responseText: essay,
        }),
      });
      const data = (await res.json().catch(() => ({}))) as IeltsWritingEvaluation & {
        usage?: { model?: string; estimatedTokens?: number };
        error?: string;
      };
      if (!res.ok || typeof data.practiceBand !== 'number') {
        throw new Error(data.error || 'Unable to score IELTS writing submission.');
      }
      if (user?.uid) {
        void logAiUsage(
          'ielts_writing',
          data.usage?.model || 'gemini-3.5-flash-lite',
          data.usage?.estimatedTokens || 650
        );
      }

      setEvaluation(data);
      const durationSeconds = Math.max(20, activeTask.recommendedMinutes * 60 - secondsLeft);
      await onCompleteAttempt({
        taskId: activeTask.id,
        title: activeTask.title,
        track,
        difficulty: activeTask.difficulty,
        simulationMode,
        durationSeconds,
        evaluation: data,
      });
      setSavedNotice(true);
    } catch (err) {
      setErrorMsg(
        err instanceof Error
          ? err.message
          : 'Writing evaluation failed. Your draft is preserved — please retry.'
      );
    } finally {
      setEvaluating(false);
    }
  }

  return (
    <div className="space-y-5">
      {/* Header */}
      <div className="rounded-2xl border border-slate-800/90 bg-[#0b1026]/95 p-5">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2 text-xs font-mono text-slate-400">
              <span>{activeTask.category}</span>
              <span>·</span>
              <span className="capitalize">{activeTask.difficulty}</span>
              <span>·</span>
              <span>Min {activeTask.minWords} words</span>
              <span>·</span>
              <span>{activeTask.recommendedMinutes} min</span>
            </div>
            <h2 className="mt-1 text-xl font-semibold tracking-tight text-white">
              {activeTask.title}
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
            <div className="inline-flex items-center gap-1.5 rounded-lg border border-slate-800 bg-[#080d20] px-3 py-1.5 font-mono text-xs text-slate-200 tabular-nums">
              <Clock className="h-3.5 w-3.5 text-sky-400" />
              {formatClock(secondsLeft)}
            </div>
          </div>
        </div>

        {!embeddedInMock && (
          <div className="mt-4 flex items-center gap-2 overflow-x-auto no-scrollbar pb-1 sm:pb-0 sm:flex-wrap border-t border-slate-800/80 pt-4 max-w-full">
            {tasks.map((t) => (
              <button
                key={t.id}
                type="button"
                onClick={() => setSelectedId(t.id)}
                className={`rounded-xl border px-3 py-2 min-h-[40px] shrink-0 text-xs font-medium whitespace-nowrap transition ${
                  t.id === activeTask.id
                    ? 'border-violet-500/70 bg-violet-500/15 text-white'
                    : 'border-slate-800 bg-[#080d20] text-slate-400 hover:text-slate-200'
                }`}
              >
                Task {t.taskNumber} · {t.title}
              </button>
            ))}
          </div>
        )}
      </div>

      {errorMsg && (
        <div className="flex items-start gap-2.5 rounded-xl border border-rose-500/40 bg-rose-500/10 p-3.5 text-sm text-rose-200">
          <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
          <span>{errorMsg}</span>
        </div>
      )}

      {/* Split Writing Studio */}
      <div className="grid grid-cols-1 gap-5 lg:grid-cols-12">
        {/* Left: Prompt + Chart / Bullets + Practice Scaffolding */}
        <div className="space-y-4 lg:col-span-5">
          <div className="rounded-2xl border border-slate-800/90 bg-[#0b1026]/95 p-5 space-y-4">
            <div className="flex items-center gap-2 text-xs font-semibold uppercase tracking-wider text-sky-300">
              <FileText className="h-4 w-4" />
              Task Brief
            </div>
            <p className="text-sm leading-relaxed text-slate-200">{activeTask.prompt}</p>

            {activeTask.bulletRequirements && (
              <div className="rounded-xl border border-slate-800 bg-[#080d20] p-4">
                <p className="text-xs font-medium text-slate-400">
                  In your letter, be sure to cover:
                </p>
                <ul className="mt-2 space-y-1.5 text-sm text-slate-200">
                  {activeTask.bulletRequirements.map((b, idx) => (
                    <li key={idx} className="flex items-start gap-2">
                      <span className="mt-1.5 h-1.5 w-1.5 shrink-0 rounded-full bg-sky-400" />
                      <span>{b}</span>
                    </li>
                  ))}
                </ul>
              </div>
            )}

            {activeTask.chartSpec && (
              <div className="rounded-xl border border-slate-800 bg-[#080d20] p-4">
                <p className="mb-3 text-xs font-semibold text-white">{activeTask.chartSpec.title}</p>
                <div className="h-60 w-full">
                  <ResponsiveContainer width="100%" height="100%">
                    {activeTask.chartSpec.chartType === 'line' ? (
                      <LineChart data={activeTask.chartSpec.data}>
                        <CartesianGrid strokeDasharray="3 3" stroke="#1e293b" />
                        <XAxis dataKey={activeTask.chartSpec.xKey} stroke="#94a3b8" fontSize={12} />
                        <YAxis stroke="#94a3b8" fontSize={12} unit={activeTask.chartSpec.unit} />
                        <Tooltip
                          contentStyle={{
                            backgroundColor: '#0b1026',
                            borderColor: '#334155',
                            borderRadius: '10px',
                            fontSize: '12px',
                          }}
                        />
                        <Legend wrapperStyle={{ fontSize: '11px' }} />
                        {activeTask.chartSpec.series.map((s) => (
                          <Line
                            key={s.key}
                            type="monotone"
                            dataKey={s.key}
                            name={s.label}
                            stroke={s.color}
                            strokeWidth={2.5}
                            dot={{ r: 3.5 }}
                          />
                        ))}
                      </LineChart>
                    ) : (
                      <BarChart data={activeTask.chartSpec.data}>
                        <CartesianGrid strokeDasharray="3 3" stroke="#1e293b" />
                        <XAxis dataKey={activeTask.chartSpec.xKey} stroke="#94a3b8" fontSize={12} />
                        <YAxis stroke="#94a3b8" fontSize={12} unit={activeTask.chartSpec.unit} />
                        <Tooltip
                          contentStyle={{
                            backgroundColor: '#0b1026',
                            borderColor: '#334155',
                            borderRadius: '10px',
                            fontSize: '12px',
                          }}
                        />
                        <Legend wrapperStyle={{ fontSize: '11px' }} />
                        {activeTask.chartSpec.series.map((s) => (
                          <Bar key={s.key} dataKey={s.key} name={s.label} fill={s.color} radius={[4, 4, 0, 0]} />
                        ))}
                      </BarChart>
                    )}
                  </ResponsiveContainer>
                </div>
              </div>
            )}
          </div>

          {!simulationMode && (
            <div className="rounded-2xl border border-slate-800/90 bg-[#0b1026]/95 p-5 space-y-4">
              <div>
                <p className="text-xs font-semibold uppercase tracking-wider text-violet-300">
                  Structure Checklist
                </p>
                <ul className="mt-2.5 space-y-1.5 text-xs text-slate-300">
                  {activeTask.planningChecklist.map((step, i) => (
                    <li key={i} className="flex items-start gap-2">
                      <span className="font-mono text-violet-400">{i + 1}.</span>
                      <span>{step}</span>
                    </li>
                  ))}
                </ul>
              </div>

              <div className="border-t border-slate-800/80 pt-3">
                <div className="flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wider text-emerald-300">
                  <Sparkles className="h-3.5 w-3.5" />
                  High-Band Vocabulary Bank
                </div>
                <p className="mt-2 text-xs leading-relaxed text-slate-300">
                  {activeTask.band8VocabularyBank.join(' · ')}
                </p>
              </div>
            </div>
          )}
        </div>

        {/* Right: Essay Editor */}
        <div className="flex flex-col rounded-2xl border border-slate-800/90 bg-[#0b1026]/95 p-4 sm:p-5 lg:col-span-7">
          <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
            <span className="text-xs font-semibold uppercase tracking-wider text-slate-300">
              Candidate Response Sheet
            </span>
            <span
              className={`font-mono text-xs tabular-nums ${
                wordCount >= activeTask.minWords ? 'text-emerald-300' : 'text-amber-300'
              }`}
            >
              {wordCount} / {activeTask.minWords} min words
            </span>
          </div>

          <textarea
            value={essay}
            onChange={(e) => setEssay(e.target.value)}
            rows={14}
            spellCheck={!simulationMode}
            placeholder={`Write your IELTS Writing Task ${activeTask.taskNumber} response here...`}
            className="min-h-[260px] sm:min-h-[380px] w-full flex-1 rounded-xl border border-slate-800 bg-[#080d20] p-4 text-[15px] leading-relaxed text-slate-100 placeholder-slate-500 focus:border-violet-500 focus:outline-none"
          />

          <div className="mt-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3 border-t border-slate-800/80 pt-4">
            <p className="text-xs text-slate-400">
              {simulationMode
                ? 'Exam Simulation active: spellcheck hints & planning scaffolds hidden.'
                : 'Evaluates Task Achievement/Response, Coherence, Lexical Resource & Grammar.'}
            </p>
            <button
              type="button"
              onClick={handleSubmitWriting}
              disabled={evaluating || wordCount < 25}
              className="w-full sm:w-auto min-h-[44px] inline-flex items-center justify-center gap-2 rounded-xl bg-violet-600 px-5 py-2.5 text-sm font-semibold text-white transition hover:bg-violet-500 disabled:opacity-50"
            >
              {evaluating ? (
                <Loader2 className="h-4 w-4 animate-spin" />
              ) : (
                <Award className="h-4 w-4" />
              )}
              {evaluating ? 'Scoring Essay...' : 'Evaluate Writing'}
            </button>
          </div>
        </div>
      </div>

      {/* Detailed 4-Criterion Writing Feedback */}
      {evaluation && (
        <div className="rounded-2xl border border-emerald-500/35 bg-[#0b1026]/95 p-4 sm:p-6 space-y-4 sm:space-y-5">
          <div className="flex flex-wrap items-center justify-between gap-3 sm:gap-4 border-b border-slate-800/80 pb-3.5 sm:pb-4">
            <div>
              <div className="flex items-center gap-2 text-xs font-mono text-emerald-300">
                <CheckCircle2 className="h-4 w-4" />
                <span>Practice Band Estimate (Not an Official IELTS Result)</span>
              </div>
              <h3 className="mt-1 text-lg sm:text-xl font-semibold text-white">
                Writing Task {activeTask.taskNumber} Diagnostic Report
              </h3>
            </div>

            <div className="flex items-center gap-5">
              <div className="text-right">
                <p className="text-xs text-slate-400">Word Count · CEFR</p>
                <p className="text-sm font-semibold text-sky-300 tabular-nums">
                  {evaluation.wordCount} words · {evaluation.cefrEquivalent}
                </p>
              </div>
              <div className="rounded-xl border border-emerald-500/40 bg-emerald-500/10 px-4 py-2 text-center">
                <p className="text-[11px] uppercase tracking-wider text-emerald-300">Practice Band</p>
                <p className="font-mono text-2xl font-bold text-white tabular-nums">
                  {formatBand(evaluation.practiceBand)}
                </p>
              </div>
            </div>
          </div>

          <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
            {[
              [
                activeTask.taskNumber === 1 ? 'Task Achievement' : 'Task Response',
                evaluation.criteria.taskResponse,
              ],
              ['Coherence & Cohesion', evaluation.criteria.coherenceCohesion],
              ['Lexical Resource', evaluation.criteria.lexicalResource],
              ['Grammatical Range', evaluation.criteria.grammaticalRange],
            ].map(([label, score]) => (
              <div
                key={String(label)}
                className="rounded-xl border border-slate-800 bg-[#080d20] p-3.5"
              >
                <p className="text-xs text-slate-400">{label}</p>
                <p className="mt-1 font-mono text-xl font-semibold text-white tabular-nums">
                  {formatBand(Number(score))}
                </p>
              </div>
            ))}
          </div>

          <p className="text-sm leading-relaxed text-slate-200">{evaluation.examinerSummary}</p>

          <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
            <div className="rounded-xl border border-slate-800 bg-[#080d20] p-4">
              <p className="text-xs font-semibold uppercase tracking-wider text-emerald-300">
                Key Strengths
              </p>
              <ul className="mt-2.5 space-y-1.5 text-sm text-slate-200">
                {evaluation.strengths.map((s, i) => (
                  <li key={i} className="flex items-start gap-2">
                    <ArrowRight className="mt-1 h-3.5 w-3.5 shrink-0 text-emerald-400" />
                    <span>{s}</span>
                  </li>
                ))}
              </ul>
            </div>
            <div className="rounded-xl border border-slate-800 bg-[#080d20] p-4">
              <p className="text-xs font-semibold uppercase tracking-wider text-amber-300">
                Targeted Next Gains
              </p>
              <ul className="mt-2.5 space-y-1.5 text-sm text-slate-200">
                {evaluation.improvements.map((s, i) => (
                  <li key={i} className="flex items-start gap-2">
                    <ArrowRight className="mt-1 h-3.5 w-3.5 shrink-0 text-amber-400" />
                    <span>{s}</span>
                  </li>
                ))}
              </ul>
            </div>
          </div>

          {(evaluation.grammarCorrections.length > 0 || evaluation.lexicalUpgrades.length > 0) && (
            <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
              {evaluation.grammarCorrections.length > 0 && (
                <div className="rounded-xl border border-slate-800 bg-[#080d20] p-4 space-y-2.5">
                  <p className="text-xs font-semibold uppercase tracking-wider text-sky-300">
                    Grammar & Mechanics Fixes
                  </p>
                  {evaluation.grammarCorrections.map((g, i) => (
                    <div key={i} className="border-t border-slate-800/80 pt-2 first:border-t-0 first:pt-0">
                      <p className="text-xs text-rose-300 line-through">{g.original}</p>
                      <p className="text-sm font-medium text-emerald-300">{g.corrected}</p>
                      <p className="mt-0.5 text-xs text-slate-400">{g.reason}</p>
                    </div>
                  ))}
                </div>
              )}

              {evaluation.lexicalUpgrades.length > 0 && (
                <div className="rounded-xl border border-slate-800 bg-[#080d20] p-4 space-y-2.5">
                  <p className="text-xs font-semibold uppercase tracking-wider text-violet-300">
                    Academic Lexical Upgrades
                  </p>
                  {evaluation.lexicalUpgrades.map((l, i) => (
                    <div key={i} className="border-t border-slate-800/80 pt-2 first:border-t-0 first:pt-0">
                      <p className="text-xs text-slate-400">
                        <span className="text-slate-200">{l.original}</span> →{' '}
                        <span className="font-semibold text-violet-300">{l.band8Alternative}</span>
                      </p>
                      <p className="mt-0.5 text-xs text-slate-400">{l.note}</p>
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}

          {evaluation.modelRevisionExcerpt && (
            <div className="rounded-xl border border-violet-500/35 bg-violet-500/10 p-4">
              <p className="text-xs font-semibold uppercase tracking-wider text-violet-300">
                Band 7.5–8.0 Sample Revision Excerpt
              </p>
              <p className="mt-2 text-sm leading-relaxed text-slate-100">
                {evaluation.modelRevisionExcerpt}
              </p>
            </div>
          )}

          {savedNotice && (
            <p className="text-xs text-emerald-300">
              Saved to your IELTS Navigator progress ledger and Fluentra profile.
            </p>
          )}

          {!embeddedInMock && (
            <SessionScorecardPanel
              compact
              draft={{
                sessionType: 'ielts_writing',
                title: `IELTS Writing Task ${activeTask.taskNumber} · ${activeTask.title}`,
                subtitle: `${track === 'academic' ? 'Academic' : 'General Training'} · ${evaluation.wordCount} words · ${evaluation.cefrEquivalent}`,
                overallScoreLabel: `Band ${formatBand(evaluation.practiceBand)}`,
                overallScoreNumeric: Math.round((evaluation.practiceBand / 9) * 100),
                durationSeconds: Math.max(30, activeTask.recommendedMinutes * 60 - secondsLeft),
                xpEarned: Math.round(evaluation.practiceBand * 20),
                metrics: [
                  {
                    label: activeTask.taskNumber === 1 ? 'Task Achievement' : 'Task Response',
                    value: Math.round((evaluation.criteria.taskResponse / 9) * 100),
                    maxValue: 100,
                    displayValue: formatBand(evaluation.criteria.taskResponse),
                  },
                  {
                    label: 'Coherence & Cohesion',
                    value: Math.round((evaluation.criteria.coherenceCohesion / 9) * 100),
                    maxValue: 100,
                    displayValue: formatBand(evaluation.criteria.coherenceCohesion),
                  },
                  {
                    label: 'Lexical Resource',
                    value: Math.round((evaluation.criteria.lexicalResource / 9) * 100),
                    maxValue: 100,
                    displayValue: formatBand(evaluation.criteria.lexicalResource),
                  },
                  {
                    label: 'Grammatical Range',
                    value: Math.round((evaluation.criteria.grammaticalRange / 9) * 100),
                    maxValue: 100,
                    displayValue: formatBand(evaluation.criteria.grammaticalRange),
                  },
                ],
                strengths: evaluation.strengths,
                focusAreas: evaluation.improvements,
                corrections: evaluation.grammarCorrections.map((g) => ({
                  original: g.original,
                  corrected: g.corrected,
                  explanation: g.reason,
                })),
                summaryText: evaluation.examinerSummary,
              }}
            />
          )}
        </div>
      )}
    </div>
  );
}
