import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  CheckCircle2,
  FileText,
  Loader2,
  PenTool,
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
import { useAuth } from '../../AuthContext';
import { logAiUsage } from '../../../lib/aiUsage';
import { authFetch } from '../../../lib/authFetch';
import {
  IeltsTrack,
  IeltsWritingEvaluation,
  IeltsWritingTask,
} from '../../../types/ielts';
import {
  MockWritingBreakdown,
  MockWritingTaskOutcome,
  combineWritingTasksBand,
} from './mockTypes';

interface MockWritingRunnerProps {
  track: IeltsTrack;
  task1?: IeltsWritingTask;
  task2: IeltsWritingTask;
  allottedSeconds: number;
  remainingSeconds: number;
  largeText: boolean;
  onComplete: (breakdown: MockWritingBreakdown, timedOut: boolean) => void;
}

function countWords(text: string): number {
  return text.trim() ? text.trim().split(/\s+/).filter(Boolean).length : 0;
}

function buildMinimalFallbackEval(task: IeltsWritingTask, wc: number): IeltsWritingEvaluation {
  return {
    practiceBand: wc >= 10 ? 3.0 : 1.0,
    cefrEquivalent: wc >= 10 ? 'A2' : 'Untested',
    wordCount: wc,
    underWordTarget: true,
    criteria: {
      taskResponse: wc >= 10 ? 3.0 : 1.0,
      coherenceCohesion: wc >= 10 ? 3.0 : 1.0,
      lexicalResource: wc >= 10 ? 3.0 : 1.0,
      grammaticalRange: wc >= 10 ? 3.0 : 1.0,
    },
    examinerSummary:
      wc === 0
        ? `No response was submitted for Task ${task.taskNumber} before time expired.`
        : `Only ${wc} words were written for Task ${task.taskNumber} (minimum ${task.minWords} words required for full band evaluation).`,
    strengths: [],
    improvements: [
      `Write at least ${task.minWords} words to meet IELTS Task ${task.taskNumber} length expectations.`,
    ],
    grammarCorrections: [],
    lexicalUpgrades: [],
    modelRevisionExcerpt: '',
  };
}

export function MockWritingRunner({
  track,
  task1,
  task2,
  allottedSeconds,
  remainingSeconds,
  largeText,
  onComplete,
}: MockWritingRunnerProps) {
  const { user } = useAuth();
  const [activeTaskNum, setActiveTaskNum] = useState<1 | 2>(task1 ? 1 : 2);
  const [draft1, setDraft1] = useState<string>('');
  const [draft2, setDraft2] = useState<string>('');
  const [evaluating, setEvaluating] = useState<boolean>(false);
  const [evalProgressMsg, setEvalProgressMsg] = useState<string>('');
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const submittedOnceRef = useRef<boolean>(false);

  const wc1 = useMemo(() => countWords(draft1), [draft1]);
  const wc2 = useMemo(() => countWords(draft2), [draft2]);

  const activeTask = activeTaskNum === 1 && task1 ? task1 : task2;
  const activeDraft = activeTaskNum === 1 && task1 ? draft1 : draft2;
  const activeWordCount = activeTaskNum === 1 && task1 ? wc1 : wc2;

  async function scoreSingleTask(
    task: IeltsWritingTask,
    text: string,
    wc: number,
    allowMinimalFallback: boolean
  ): Promise<{ evalResult: IeltsWritingEvaluation; skippedOrMinimal: boolean }> {
    if (wc < 25) {
      if (!allowMinimalFallback) {
        throw new Error(
          `Please write at least 25 words for Task ${task.taskNumber} before submitting, or reserve time for both tasks.`
        );
      }
      return {
        evalResult: buildMinimalFallbackEval(task, wc),
        skippedOrMinimal: true,
      };
    }

    const promptWithBullets = task.bulletRequirements
      ? `${task.prompt} Include: ${task.bulletRequirements.join('; ')}`
      : task.prompt;

    const res = await authFetch('/api/ielts/evaluate-writing', {
      method: 'POST',
      body: JSON.stringify({
        track,
        taskNumber: task.taskNumber,
        taskTitle: task.title,
        taskPrompt: promptWithBullets,
        responseText: text,
      }),
    });
    const data = (await res.json().catch(() => ({}))) as IeltsWritingEvaluation & {
      usage?: { model?: string; estimatedTokens?: number };
      error?: string;
    };
    if (!res.ok || typeof data.practiceBand !== 'number') {
      throw new Error(data.error || `Unable to score Writing Task ${task.taskNumber}.`);
    }
    if (user?.uid) {
      void logAiUsage(
        'ielts_writing',
        data.usage?.model || 'gemini-3.5-flash-lite',
        data.usage?.estimatedTokens || 650
      );
    }
    return { evalResult: data, skippedOrMinimal: false };
  }

  const handleSubmitWriting = useCallback(
    async (timedOut: boolean) => {
      if (evaluating) return;
      if (!timedOut) {
        if (task1 && wc1 < 25) {
          setErrorMsg('Please write at least 25 words on Task 1 before submitting.');
          setActiveTaskNum(1);
          return;
        }
        if (wc2 < 25) {
          setErrorMsg('Please write at least 25 words on Task 2 before submitting.');
          setActiveTaskNum(2);
          return;
        }
      }

      if (submittedOnceRef.current) return;
      submittedOnceRef.current = true;
      setEvaluating(true);
      setErrorMsg(null);
      setEvalProgressMsg(
        task1
          ? 'Evaluating Task 1 (33% weight) and Task 2 (67% weight) against 4 IELTS criteria...'
          : 'Evaluating Writing Task 2 against 4 IELTS criteria...'
      );

      try {
        const [t1Res, t2Res] = await Promise.all([
          task1 ? scoreSingleTask(task1, draft1, wc1, timedOut) : Promise.resolve(null),
          scoreSingleTask(task2, draft2, wc2, timedOut),
        ]);

        const task1Outcome: MockWritingTaskOutcome | undefined =
          task1 && t1Res
            ? {
                task: task1,
                weight: 1 / 3,
                responseText: draft1,
                wordCount: wc1,
                skippedOrMinimal: t1Res.skippedOrMinimal,
                evaluation: t1Res.evalResult,
              }
            : undefined;

        const task2Outcome: MockWritingTaskOutcome = {
          task: task2,
          weight: task1 ? 2 / 3 : 1,
          responseText: draft2,
          wordCount: wc2,
          skippedOrMinimal: t2Res.skippedOrMinimal,
          evaluation: t2Res.evalResult,
        };

        const combined = combineWritingTasksBand(
          task1Outcome?.evaluation ?? null,
          task2Outcome.evaluation
        );
        const durationSeconds = Math.max(20, allottedSeconds - remainingSeconds);

        onComplete(
          {
            practiceBand: combined.band,
            combinedCriteria: combined.criteria,
            totalWordCount: wc1 + wc2,
            durationSeconds,
            allottedSeconds,
            timedOut,
            task1: task1Outcome,
            task2: task2Outcome,
          },
          timedOut
        );
      } catch (err) {
        submittedOnceRef.current = false;
        setEvaluating(false);
        setErrorMsg(
          err instanceof Error
            ? err.message
            : 'Writing evaluation failed. Your drafts remain safe — please retry.'
        );
      }
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [allottedSeconds, draft1, draft2, evaluating, remainingSeconds, task1, task2, track, wc1, wc2]
  );

  useEffect(() => {
    if (remainingSeconds <= 0 && !submittedOnceRef.current) {
      void handleSubmitWriting(true);
    }
  }, [remainingSeconds, handleSubmitWriting]);

  return (
    <div className="space-y-4">
      {/* Task Switcher Bar */}
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-slate-800 bg-[#0b1026] p-3.5">
        <div className="flex flex-wrap items-center gap-2">
          {task1 && (
            <button
              type="button"
              onClick={() => setActiveTaskNum(1)}
              className={`inline-flex items-center gap-2 rounded-lg border px-3.5 py-2 text-xs font-medium whitespace-nowrap transition ${
                activeTaskNum === 1
                  ? 'border-emerald-500/60 bg-emerald-500/15 text-white'
                  : 'border-slate-800 bg-[#080d20] text-slate-300 hover:border-slate-700'
              }`}
            >
              <span>Task 1 · 33% Weight</span>
              <span
                className={`font-mono text-[11px] tabular-nums ${
                  wc1 >= task1.minWords ? 'text-emerald-300' : 'text-amber-300'
                }`}
              >
                {wc1}/{task1.minWords}w
              </span>
            </button>
          )}
          <button
            type="button"
            onClick={() => setActiveTaskNum(2)}
            className={`inline-flex items-center gap-2 rounded-lg border px-3.5 py-2 text-xs font-medium whitespace-nowrap transition ${
              activeTaskNum === 2
                ? 'border-emerald-500/60 bg-emerald-500/15 text-white'
                : 'border-slate-800 bg-[#080d20] text-slate-300 hover:border-slate-700'
            }`}
          >
            <span>Task 2 · {task1 ? '67% Weight' : 'Essay'}</span>
            <span
              className={`font-mono text-[11px] tabular-nums ${
                wc2 >= task2.minWords ? 'text-emerald-300' : 'text-amber-300'
              }`}
            >
              {wc2}/{task2.minWords}w
            </span>
          </button>
        </div>

        <span className="text-xs font-mono text-slate-400">
          Exam Conditions · Planning checklists & vocab banks disabled
        </span>
      </div>

      {errorMsg && (
        <div className="flex items-start gap-2.5 rounded-xl border border-rose-500/40 bg-rose-500/10 p-3.5 text-sm text-rose-200">
          <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-rose-300" />
          <span>{errorMsg}</span>
        </div>
      )}

      {/* Split Prompt & Editor */}
      <div className="grid grid-cols-1 gap-5 lg:grid-cols-12">
        {/* Left: Prompt & Academic Chart */}
        <div className="rounded-xl border border-slate-800 bg-[#0b1026] p-5 lg:col-span-5 space-y-4">
          <div className="border-b border-slate-800 pb-3">
            <div className="flex items-center gap-2 text-xs font-mono text-emerald-300">
              <FileText className="h-3.5 w-3.5" />
              <span>{activeTask.category}</span>
              <span>·</span>
              <span>Suggested {activeTask.recommendedMinutes} min</span>
            </div>
            <h2 className="mt-1.5 text-lg font-semibold text-white">{activeTask.title}</h2>
          </div>

          <p className={`${largeText ? 'text-base' : 'text-sm'} leading-relaxed text-slate-200`}>
            {activeTask.prompt}
          </p>

          {activeTask.bulletRequirements && (
            <div className="rounded-xl border border-slate-800 bg-[#080d20] p-4 space-y-1.5">
              <p className="text-xs font-semibold text-slate-300">You should write about:</p>
              <ul className="space-y-1.5 text-sm text-slate-200">
                {activeTask.bulletRequirements.map((b, i) => (
                  <li key={i} className="flex items-start gap-2">
                    <span className="mt-1.5 h-1.5 w-1.5 shrink-0 rounded-full bg-emerald-400" />
                    <span>{b}</span>
                  </li>
                ))}
              </ul>
            </div>
          )}

          {activeTask.chartSpec && (
            <div className="rounded-xl border border-slate-800 bg-[#080d20] p-4">
              <p className="mb-3 text-xs font-semibold text-slate-300">
                {activeTask.chartSpec.title}
              </p>
              <div className="h-60 w-full">
                <ResponsiveContainer width="100%" height="100%">
                  {activeTask.chartSpec.chartType === 'line' ? (
                    <LineChart data={activeTask.chartSpec.data}>
                      <CartesianGrid strokeDasharray="3 3" stroke="#1e293b" />
                      <XAxis dataKey={activeTask.chartSpec.xKey} stroke="#94a3b8" fontSize={11} />
                      <YAxis stroke="#94a3b8" fontSize={11} unit={activeTask.chartSpec.unit} />
                      <Tooltip
                        contentStyle={{
                          backgroundColor: '#0b1026',
                          borderColor: '#334155',
                          borderRadius: '8px',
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
                          strokeWidth={2.2}
                          dot={{ r: 3 }}
                        />
                      ))}
                    </LineChart>
                  ) : (
                    <BarChart data={activeTask.chartSpec.data}>
                      <CartesianGrid strokeDasharray="3 3" stroke="#1e293b" />
                      <XAxis dataKey={activeTask.chartSpec.xKey} stroke="#94a3b8" fontSize={11} />
                      <YAxis stroke="#94a3b8" fontSize={11} unit={activeTask.chartSpec.unit} />
                      <Tooltip
                        contentStyle={{
                          backgroundColor: '#0b1026',
                          borderColor: '#334155',
                          borderRadius: '8px',
                          fontSize: '12px',
                        }}
                      />
                      <Legend wrapperStyle={{ fontSize: '11px' }} />
                      {activeTask.chartSpec.series.map((s) => (
                        <Bar
                          key={s.key}
                          dataKey={s.key}
                          name={s.label}
                          fill={s.color}
                          radius={[4, 4, 0, 0]}
                        />
                      ))}
                    </BarChart>
                  )}
                </ResponsiveContainer>
              </div>
            </div>
          )}
        </div>

        {/* Right: Timed Response Editor */}
        <div className="flex flex-col rounded-xl border border-slate-800 bg-[#0b1026] p-5 lg:col-span-7 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2 text-xs font-semibold uppercase tracking-wider text-slate-300">
              <PenTool className="h-4 w-4 text-emerald-400" />
              Task {activeTask.taskNumber} Exam Response Sheet
            </div>
            <span
              className={`font-mono text-xs tabular-nums ${
                activeWordCount >= activeTask.minWords ? 'text-emerald-300' : 'text-amber-300'
              }`}
            >
              {activeWordCount} / {activeTask.minWords} min words
            </span>
          </div>

          <textarea
            value={activeDraft}
            onChange={(e) => {
              const val = e.target.value;
              if (activeTaskNum === 1 && task1) setDraft1(val);
              else setDraft2(val);
            }}
            disabled={evaluating}
            spellCheck={false}
            rows={17}
            placeholder={`Write your Task ${activeTask.taskNumber} response under timed exam conditions (minimum ${activeTask.minWords} words)...`}
            className={`w-full flex-1 resize-y rounded-xl border border-slate-800 bg-[#080d20] p-4 leading-relaxed text-slate-100 placeholder-slate-500 focus:border-emerald-500 focus:outline-none ${
              largeText ? 'text-base' : 'text-sm'
            }`}
          />

          <div className="flex flex-wrap items-center justify-between gap-3 border-t border-slate-800 pt-3">
            <p className="text-xs text-slate-400">
              {evaluating
                ? evalProgressMsg
                : task1
                  ? 'Both Task 1 and Task 2 are saved automatically as you type.'
                  : 'Complete your essay and submit when ready.'}
            </p>
            <button
              type="button"
              disabled={evaluating}
              onClick={() => void handleSubmitWriting(false)}
              className="inline-flex items-center gap-2 rounded-xl bg-emerald-600 px-5 py-2.5 text-sm font-semibold text-white hover:bg-emerald-500 whitespace-nowrap disabled:opacity-60"
            >
              {evaluating ? (
                <Loader2 className="h-4 w-4 animate-spin" />
              ) : (
                <CheckCircle2 className="h-4 w-4" />
              )}
              {evaluating
                ? 'Scoring Writing...'
                : task1
                  ? 'Submit Tasks 1 & 2'
                  : 'Submit Writing & Continue'}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
