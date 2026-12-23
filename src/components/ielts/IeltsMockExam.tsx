import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  ArrowRight,
  BookOpen,
  CheckCircle2,
  Clock,
  Headphones,
  Maximize2,
  Mic,
  Minimize2,
  NotebookPen,
  PenTool,
  ShieldCheck,
  Type,
  Volume2,
  X,
} from 'lucide-react';
import {
  IELTS_LISTENING_SECTIONS,
  IELTS_READING_PASSAGES,
  IELTS_SPEAKING_SETS,
  IELTS_WRITING_TASKS,
} from '../../data/ieltsContent';
import {
  IeltsSpeakingCriteria,
  IeltsTrack,
  IeltsWritingCriteria,
  ieltsBandToCefr,
  roundToHalfBand,
} from '../../types/ielts';
import { useAuth } from '../AuthContext';
import { IeltsSpeakingLab, IeltsSpeakingSubmissionPayload } from './IeltsSpeakingLab';
import { MockListeningRunner } from './mock/MockListeningRunner';
import { MockReadingRunner } from './mock/MockReadingRunner';
import { MockScoreReport } from './mock/MockScoreReport';
import { MockWritingRunner } from './mock/MockWritingRunner';
import {
  MOCK_TIMING_PLANS,
  MockFullScoreReport,
  MockListeningBreakdown,
  MockReadingBreakdown,
  MockSimulationFormat,
  MockSpeakingBreakdown,
  MockWritingBreakdown,
  buildMockScoreNarrative,
} from './mock/mockTypes';

export interface MockExamCompletedPayload {
  track: IeltsTrack;
  format: MockSimulationFormat;
  overallPracticeBand: number;
  totalDurationSeconds: number;
  rawObjectiveScore: number;
  maxObjectiveScore: number;
  accuracyPct: number;
  totalWordCount: number;
  listeningBand: number;
  readingBand: number;
  writingBand: number;
  speakingBand: number;
  writingTask1Band?: number;
  writingTask2Band: number;
  speakingCriteria: IeltsSpeakingCriteria;
  writingCriteria: IeltsWritingCriteria;
  summary: string;
  strengths: string[];
  improvements: string[];
}

interface IeltsMockExamProps {
  track: IeltsTrack;
  targetBand?: number;
  onCompleteMockExam: (payload: MockExamCompletedPayload) => Promise<void>;
}

type MockStage =
  | 'briefing'
  | 'listening'
  | 'transition_reading'
  | 'reading'
  | 'transition_writing'
  | 'writing'
  | 'transition_speaking'
  | 'speaking'
  | 'report';

function formatClock(sec: number): string {
  const safe = Math.max(0, Math.floor(sec));
  const m = Math.floor(safe / 60);
  const s = safe % 60;
  return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
}

export function IeltsMockExam({
  track,
  targetBand = 7.0,
  onCompleteMockExam,
}: IeltsMockExamProps) {
  const { profile } = useAuth();
  const candidateName = profile?.displayName || 'Candidate';

  const [format, setFormat] = useState<MockSimulationFormat>('full');
  const [rulesAccepted, setRulesAccepted] = useState<boolean>(false);
  const [audioCheckStatus, setAudioCheckStatus] = useState<'idle' | 'ok' | 'muted'>('idle');

  const [stage, setStage] = useState<MockStage>('briefing');
  const [remainingSeconds, setRemainingSeconds] = useState<number>(
    MOCK_TIMING_PLANS.full.listeningSeconds
  );
  const [largeText, setLargeText] = useState<boolean>(false);
  const [scratchpadOpen, setScratchpadOpen] = useState<boolean>(false);
  const [scratchpadText, setScratchpadText] = useState<string>('');
  const [isFullscreen, setIsFullscreen] = useState<boolean>(false);
  const [confirmExitOpen, setConfirmExitOpen] = useState<boolean>(false);

  const [listeningResult, setListeningResult] = useState<MockListeningBreakdown | null>(null);
  const [readingResult, setReadingResult] = useState<MockReadingBreakdown | null>(null);
  const [writingResult, setWritingResult] = useState<MockWritingBreakdown | null>(null);
  const [finalReport, setFinalReport] = useState<MockFullScoreReport | null>(null);
  const [savingFinal, setSavingFinal] = useState<boolean>(false);

  const plan = MOCK_TIMING_PLANS[format];

  const examMaterials = useMemo(() => {
    const listeningSections =
      format === 'full'
        ? IELTS_LISTENING_SECTIONS
        : [IELTS_LISTENING_SECTIONS[1] ?? IELTS_LISTENING_SECTIONS[0]];

    const trackPassages = IELTS_READING_PASSAGES.filter((r) => r.track === track);
    const readingPassages =
      format === 'full'
        ? trackPassages.slice(0, 3)
        : [trackPassages[0] ?? IELTS_READING_PASSAGES[0]];

    const writingTask1 =
      format === 'full'
        ? IELTS_WRITING_TASKS.find((w) => w.track === track && w.taskNumber === 1)
        : undefined;
    const writingTask2 =
      IELTS_WRITING_TASKS.find((w) => w.track === track && w.taskNumber === 2) ??
      IELTS_WRITING_TASKS.find((w) => w.track === track) ??
      IELTS_WRITING_TASKS[0];

    const speakingSet =
      IELTS_SPEAKING_SETS.find((s) => s.track === track) ?? IELTS_SPEAKING_SETS[0];

    return {
      listeningSections,
      readingPassages,
      writingTask1,
      writingTask2,
      speakingSet,
    };
  }, [format, track]);

  const inActiveProctoredShell =
    stage !== 'briefing' && stage !== 'report';

  const isTimedSectionStage =
    stage === 'listening' || stage === 'reading' || stage === 'writing' || stage === 'speaking';

  useEffect(() => {
    if (!isTimedSectionStage) return;
    const id = window.setInterval(() => {
      setRemainingSeconds((prev) => (prev > 0 ? prev - 1 : 0));
    }, 1000);
    return () => window.clearInterval(id);
  }, [isTimedSectionStage, stage]);

  useEffect(() => {
    const onFsChange = () => {
      setIsFullscreen(Boolean(document.fullscreenElement));
    };
    document.addEventListener('fullscreenchange', onFsChange);
    return () => document.removeEventListener('fullscreenchange', onFsChange);
  }, []);

  async function handleToggleFullscreen() {
    try {
      if (!document.fullscreenElement) {
        await document.documentElement.requestFullscreen();
      } else {
        await document.exitFullscreen();
      }
    } catch {
      // Fullscreen may be restricted by iframe policy
    }
  }

  function handleAudioCheck() {
    try {
      const AudioCtx = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      const ctx = new AudioCtx();
      const now = ctx.currentTime;
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(523.25, now);
      osc.frequency.setValueAtTime(659.25, now + 0.16);
      gain.gain.setValueAtTime(0.08, now);
      gain.gain.exponentialRampToValueAtTime(0.001, now + 0.45);
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start(now);
      osc.stop(now + 0.46);
      setAudioCheckStatus('ok');
    } catch {
      setAudioCheckStatus('muted');
    }
  }

  function beginMockSimulation() {
    setListeningResult(null);
    setReadingResult(null);
    setWritingResult(null);
    setFinalReport(null);
    setScratchpadText('');
    setRemainingSeconds(plan.listeningSeconds);
    setStage('listening');
  }

  const exitExamEarly = useCallback(() => {
    setConfirmExitOpen(false);
    if (document.fullscreenElement) {
      void document.exitFullscreen().catch(() => undefined);
    }
    setStage('briefing');
  }, []);

  function handleListeningDone(breakdown: MockListeningBreakdown) {
    setListeningResult(breakdown);
    setStage('transition_reading');
  }

  function handleReadingDone(breakdown: MockReadingBreakdown) {
    setReadingResult(breakdown);
    setStage('transition_writing');
  }

  function handleWritingDone(breakdown: MockWritingBreakdown) {
    setWritingResult(breakdown);
    setStage('transition_speaking');
  }

  async function handleSpeakingDone(payload: IeltsSpeakingSubmissionPayload) {
    if (!listeningResult || !readingResult || !writingResult) return;

    const speakingBreakdown: MockSpeakingBreakdown = {
      title: payload.title,
      practiceBand: payload.evaluation.practiceBand,
      durationSeconds: payload.durationSeconds,
      allottedSeconds: plan.speakingSeconds,
      evaluation: payload.evaluation,
    };

    const overallPracticeBand = roundToHalfBand(
      (listeningResult.practiceBand +
        readingResult.practiceBand +
        writingResult.practiceBand +
        speakingBreakdown.practiceBand) /
        4
    );

    const totalDurationSeconds =
      listeningResult.durationSeconds +
      readingResult.durationSeconds +
      writingResult.durationSeconds +
      speakingBreakdown.durationSeconds;

    const allottedTotalSeconds =
      plan.listeningSeconds + plan.readingSeconds + plan.writingSeconds + plan.speakingSeconds;

    const report: MockFullScoreReport = {
      format,
      track,
      completedAtIso: new Date().toISOString(),
      overallPracticeBand,
      cefrEquivalent: ieltsBandToCefr(overallPracticeBand),
      targetBand,
      totalDurationSeconds,
      allottedTotalSeconds,
      listening: listeningResult,
      reading: readingResult,
      writing: writingResult,
      speaking: speakingBreakdown,
    };

    const narrative = buildMockScoreNarrative(report);
    const rawObjectiveScore = listeningResult.rawScore + readingResult.rawScore;
    const maxObjectiveScore = listeningResult.maxScore + readingResult.maxScore;
    const accuracyPct =
      maxObjectiveScore > 0 ? Math.round((rawObjectiveScore / maxObjectiveScore) * 100) : 0;

    setFinalReport(report);
    if (document.fullscreenElement) {
      void document.exitFullscreen().catch(() => undefined);
    }
    setStage('report');

    setSavingFinal(true);
    try {
      await onCompleteMockExam({
        track,
        format,
        overallPracticeBand,
        totalDurationSeconds,
        rawObjectiveScore,
        maxObjectiveScore,
        accuracyPct,
        totalWordCount: writingResult.totalWordCount,
        listeningBand: listeningResult.practiceBand,
        readingBand: readingResult.practiceBand,
        writingBand: writingResult.practiceBand,
        speakingBand: speakingBreakdown.practiceBand,
        writingTask1Band: writingResult.task1?.evaluation.practiceBand,
        writingTask2Band: writingResult.task2.evaluation.practiceBand,
        speakingCriteria: speakingBreakdown.evaluation.criteria,
        writingCriteria: writingResult.combinedCriteria,
        summary: `${format === 'full' ? 'Full-Length' : 'Focused'} ${track === 'academic' ? 'Academic' : 'General'} Mock: L ${listeningResult.practiceBand.toFixed(1)} · R ${readingResult.practiceBand.toFixed(1)} · W ${writingResult.practiceBand.toFixed(1)} · S ${speakingBreakdown.practiceBand.toFixed(1)} (Overall ${overallPracticeBand.toFixed(1)}).`,
        strengths: narrative.strengths,
        improvements: narrative.improvements,
      });
    } finally {
      setSavingFinal(false);
    }
  }

  const sectionLabel =
    stage === 'listening'
      ? 'Section 1 of 4 · Listening'
      : stage === 'reading' || stage === 'transition_reading'
        ? 'Section 2 of 4 · Reading'
        : stage === 'writing' || stage === 'transition_writing'
          ? 'Section 3 of 4 · Writing'
          : 'Section 4 of 4 · Speaking';

  const totalQuestionsCount =
    examMaterials.listeningSections.reduce((s, x) => s + x.questions.length, 0) +
    examMaterials.readingPassages.reduce((s, x) => s + x.questions.length, 0);

  if (stage === 'report' && finalReport) {
    return (
      <MockScoreReport
        report={finalReport}
        candidateName={candidateName}
        savingFinal={savingFinal}
        onRestart={() => {
          setFinalReport(null);
          setListeningResult(null);
          setReadingResult(null);
          setWritingResult(null);
          setStage('briefing');
        }}
      />
    );
  }

  if (inActiveProctoredShell) {
    const isLowTime = isTimedSectionStage && remainingSeconds <= 300 && remainingSeconds > 60;
    const isCriticalTime = isTimedSectionStage && remainingSeconds <= 60;

    return (
      <div className="fixed inset-0 z-50 flex flex-col bg-[#050814] text-slate-100 overflow-y-auto">
        {/* Proctored Single-Row Exam Top Bar */}
        <header className="sticky top-0 z-30 border-b border-slate-800 bg-[#080d20]/95 backdrop-blur-md px-3 sm:px-6 py-2.5 sm:py-3 safe-pt">
          <div className="mx-auto flex max-w-7xl flex-wrap items-center justify-between gap-2 sm:gap-4">
            <div className="flex items-center gap-2 sm:gap-3 min-w-0">
              <span className="font-display text-xs sm:text-sm font-bold text-white whitespace-nowrap shrink-0">
                IELTS Exam Sim
              </span>
              <span className="text-slate-600 hidden sm:inline">·</span>
              <span className="text-xs font-mono text-sky-300 hidden sm:inline whitespace-nowrap">
                {track === 'academic' ? 'Academic' : 'General Training'} · {sectionLabel}
              </span>
            </div>

            {isTimedSectionStage && (
              <div
                className={`inline-flex items-center gap-1.5 sm:gap-2 rounded-lg border px-2.5 sm:px-3.5 py-1 sm:py-1.5 font-mono text-xs sm:text-sm font-semibold tabular-nums ${
                  isCriticalTime
                    ? 'border-rose-500/60 bg-rose-500/15 text-rose-200'
                    : isLowTime
                      ? 'border-amber-500/60 bg-amber-500/15 text-amber-200'
                      : 'border-slate-700 bg-[#060918] text-white'
                }`}
              >
                <Clock className="h-3.5 w-3.5 sm:h-4 sm:w-4" />
                <span>{formatClock(remainingSeconds)}</span>
              </div>
            )}

            <div className="flex items-center gap-1.5 sm:gap-2 shrink-0">
              <button
                type="button"
                onClick={() => setScratchpadOpen((v) => !v)}
                className={`inline-flex items-center gap-1.5 rounded-lg border px-2.5 sm:px-3 py-1.5 text-xs font-medium whitespace-nowrap transition ${
                  scratchpadOpen
                    ? 'border-violet-500 bg-violet-600/20 text-white'
                    : 'border-slate-700 bg-[#060918] text-slate-300 hover:text-white'
                }`}
              >
                <NotebookPen className="h-3.5 w-3.5" />
                <span className="hidden xs:inline sm:inline">Scratchpad</span>
              </button>
              <button
                type="button"
                onClick={() => setLargeText((v) => !v)}
                title="Toggle larger text size"
                className={`inline-flex items-center gap-1 rounded-lg border px-2 sm:px-2.5 py-1.5 text-xs font-medium whitespace-nowrap transition ${
                  largeText
                    ? 'border-sky-500/60 bg-sky-500/15 text-sky-200'
                    : 'border-slate-700 bg-[#060918] text-slate-300 hover:text-white'
                }`}
              >
                <Type className="h-3.5 w-3.5" />
                {largeText ? 'A+' : 'A'}
              </button>
              <button
                type="button"
                onClick={() => void handleToggleFullscreen()}
                title={isFullscreen ? 'Exit fullscreen' : 'Enter fullscreen'}
                className="hidden sm:inline-flex items-center gap-1 rounded-lg border border-slate-700 bg-[#060918] px-2.5 py-1.5 text-xs text-slate-300 hover:text-white"
              >
                {isFullscreen ? <Minimize2 className="h-3.5 w-3.5" /> : <Maximize2 className="h-3.5 w-3.5" />}
              </button>
              <button
                type="button"
                onClick={() => setConfirmExitOpen(true)}
                className="inline-flex items-center gap-1 rounded-lg border border-rose-500/40 bg-rose-500/10 px-2.5 sm:px-3 py-1.5 text-xs font-medium text-rose-200 hover:bg-rose-500/20 whitespace-nowrap"
              >
                <X className="h-3.5 w-3.5" />
                Exit
              </button>
            </div>
          </div>
        </header>

        {/* Exam Scratchpad Drawer */}
        {scratchpadOpen && (
          <div className="border-b border-slate-800 bg-[#090e23] px-3 sm:px-6 py-2.5 sm:py-3">
            <div className="mx-auto max-w-7xl space-y-2">
              <div className="flex items-center justify-between text-xs text-slate-400">
                <span>Candidate Scratchpad (Private exam notes — cleared when simulation ends)</span>
                <button
                  type="button"
                  onClick={() => setScratchpadOpen(false)}
                  className="text-slate-400 hover:text-white"
                >
                  Hide
                </button>
              </div>
              <textarea
                value={scratchpadText}
                onChange={(e) => setScratchpadText(e.target.value)}
                rows={3}
                placeholder="Jot down keywords, essay outline notes, or question numbers to double-check..."
                className="w-full rounded-lg border border-slate-800 bg-[#050814] px-3 py-2 text-xs text-slate-200 placeholder-slate-500 focus:border-violet-500 focus:outline-none"
              />
            </div>
          </div>
        )}

        {/* Active Exam Content */}
        <main className="flex-1 px-3 sm:px-6 py-4 sm:py-6 safe-pb">
          <div className="mx-auto max-w-7xl">
            {stage === 'listening' && (
              <MockListeningRunner
                track={track}
                sections={examMaterials.listeningSections}
                allottedSeconds={plan.listeningSeconds}
                remainingSeconds={remainingSeconds}
                largeText={largeText}
                onComplete={handleListeningDone}
              />
            )}

            {stage === 'transition_reading' && (
              <div className="mx-auto max-w-2xl rounded-2xl border border-slate-800 bg-[#0b1026] p-5 sm:p-8 space-y-4 sm:space-y-5 mt-4 sm:mt-8">
                <div className="flex items-center gap-2 text-xs font-mono text-emerald-300">
                  <CheckCircle2 className="h-4 w-4" />
                  <span>Section 1 Submitted · Answers Locked</span>
                </div>
                <h2 className="text-xl sm:text-2xl font-semibold text-white">
                  Ready for Section 2: IELTS {track === 'academic' ? 'Academic' : 'General Training'} Reading
                </h2>
                <p className="text-sm leading-relaxed text-slate-300">
                  You will have{' '}
                  <span className="font-mono font-semibold text-white">
                    {Math.round(plan.readingSeconds / 60)} minutes
                  </span>{' '}
                  to complete{' '}
                  <span className="font-semibold text-white">
                    {examMaterials.readingPassages.length} passage
                    {examMaterials.readingPassages.length > 1 ? 's' : ''}
                  </span>{' '}
                  ({examMaterials.readingPassages.reduce((s, p) => s + p.questions.length, 0)} questions).
                  No answer feedback will be revealed until your final score report.
                </p>
                <button
                  type="button"
                  onClick={() => {
                    setRemainingSeconds(plan.readingSeconds);
                    setStage('reading');
                  }}
                  className="inline-flex items-center gap-2 rounded-xl bg-violet-600 px-5 py-2.5 text-sm font-semibold text-white hover:bg-violet-500"
                >
                  Start Section 2 Timer ({Math.round(plan.readingSeconds / 60)}:00)
                  <ArrowRight className="h-4 w-4" />
                </button>
              </div>
            )}

            {stage === 'reading' && (
              <MockReadingRunner
                track={track}
                passages={examMaterials.readingPassages}
                allottedSeconds={plan.readingSeconds}
                remainingSeconds={remainingSeconds}
                largeText={largeText}
                onComplete={handleReadingDone}
              />
            )}

            {stage === 'transition_writing' && (
              <div className="mx-auto max-w-2xl rounded-2xl border border-slate-800 bg-[#0b1026] p-5 sm:p-8 space-y-4 sm:space-y-5 mt-4 sm:mt-8">
                <div className="flex items-center gap-2 text-xs font-mono text-emerald-300">
                  <CheckCircle2 className="h-4 w-4" />
                  <span>Section 2 Submitted · Answers Locked</span>
                </div>
                <h2 className="text-xl sm:text-2xl font-semibold text-white">
                  Ready for Section 3: IELTS Writing
                </h2>
                <p className="text-sm leading-relaxed text-slate-300">
                  You will have{' '}
                  <span className="font-mono font-semibold text-white">
                    {Math.round(plan.writingSeconds / 60)} minutes
                  </span>{' '}
                  {examMaterials.writingTask1
                    ? 'across Task 1 (150+ words, 33% weight) and Task 2 (250+ words, 67% weight). Switch between both tasks at any time before the timer expires.'
                    : 'to complete Task 2 Essay (250+ words) under timed exam conditions.'}
                </p>
                <button
                  type="button"
                  onClick={() => {
                    setRemainingSeconds(plan.writingSeconds);
                    setStage('writing');
                  }}
                  className="inline-flex items-center gap-2 rounded-xl bg-violet-600 px-5 py-2.5 text-sm font-semibold text-white hover:bg-violet-500"
                >
                  Start Section 3 Timer ({Math.round(plan.writingSeconds / 60)}:00)
                  <ArrowRight className="h-4 w-4" />
                </button>
              </div>
            )}

            {stage === 'writing' && (
              <MockWritingRunner
                track={track}
                task1={examMaterials.writingTask1}
                task2={examMaterials.writingTask2}
                allottedSeconds={plan.writingSeconds}
                remainingSeconds={remainingSeconds}
                largeText={largeText}
                onComplete={handleWritingDone}
              />
            )}

            {stage === 'transition_speaking' && (
              <div className="mx-auto max-w-2xl rounded-2xl border border-slate-800 bg-[#0b1026] p-5 sm:p-8 space-y-4 sm:space-y-5 mt-4 sm:mt-8">
                <div className="flex items-center gap-2 text-xs font-mono text-emerald-300">
                  <CheckCircle2 className="h-4 w-4" />
                  <span>Section 3 Evaluated · Final Section Remaining</span>
                </div>
                <h2 className="text-xl sm:text-2xl font-semibold text-white">
                  Ready for Section 4: IELTS Speaking Interview
                </h2>
                <p className="text-sm leading-relaxed text-slate-300">
                  Conduct Parts 1, 2 (60s prep cue card + 2m talk), and 3 with the AI Examiner in Live Voice AI or Guided Voice/Text mode. When you click &ldquo;Finish &amp; Score Speaking&rdquo;, your full 4-skill IELTS Score Report will open immediately.
                </p>
                <button
                  type="button"
                  onClick={() => {
                    setRemainingSeconds(plan.speakingSeconds);
                    setStage('speaking');
                  }}
                  className="inline-flex items-center gap-2 rounded-xl bg-violet-600 px-5 py-2.5 text-sm font-semibold text-white hover:bg-violet-500"
                >
                  Begin Speaking Interview
                  <ArrowRight className="h-4 w-4" />
                </button>
              </div>
            )}

            {stage === 'speaking' && (
              <IeltsSpeakingLab
                track={track}
                initialTaskId={examMaterials.speakingSet.id}
                simulationMode={true}
                embeddedInMock={true}
                onCompleteAttempt={handleSpeakingDone}
              />
            )}
          </div>
        </main>

        {/* Confirm Exit Modal */}
        {confirmExitOpen && (
          <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-3 sm:p-4 backdrop-blur-sm">
            <div className="w-full max-w-md rounded-2xl border border-slate-700 bg-[#0b1026] p-4 sm:p-6 space-y-4">
              <div className="flex items-center gap-2.5 text-amber-300">
                <AlertTriangle className="h-5 w-5 shrink-0" />
                <h3 className="text-base font-semibold text-white">End Active Exam Simulation?</h3>
              </div>
              <p className="text-xs sm:text-sm text-slate-300 leading-relaxed">
                Leaving before completing all four sections will discard this in-progress mock session without generating a full 4-skill score report.
              </p>
              <div className="flex items-center justify-end gap-3 pt-2">
                <button
                  type="button"
                  onClick={() => setConfirmExitOpen(false)}
                  className="rounded-lg border border-slate-700 bg-[#080d20] px-4 py-2 min-h-[40px] text-xs font-medium text-slate-200 hover:border-slate-500"
                >
                  Resume Exam
                </button>
                <button
                  type="button"
                  onClick={exitExamEarly}
                  className="rounded-lg bg-rose-600 px-4 py-2 min-h-[40px] text-xs font-semibold text-white hover:bg-rose-500"
                >
                  Leave Simulation
                </button>
              </div>
            </div>
          </div>
        )}
      </div>
    );
  }

  // BRIEFING STAGE
  return (
    <div className="space-y-4 sm:space-y-6">
      <div className="rounded-2xl border border-slate-800/90 bg-[#0b1026]/95 p-4 sm:p-6 space-y-4 sm:space-y-6">
        <div className="flex flex-wrap items-start justify-between gap-3.5 sm:gap-4 border-b border-slate-800/80 pb-4 sm:pb-5">
          <div className="max-w-2xl">
            <p className="text-[11px] sm:text-xs font-mono text-amber-300">
              Proctored Exam Simulation · {track === 'academic' ? 'Academic' : 'General Training'} · Goal {targetBand.toFixed(1)}
            </p>
            <h2 className="mt-1 sm:mt-1.5 text-xl sm:text-2xl font-semibold tracking-tight text-white">
              Timed IELTS Examination Simulator
            </h2>
            <p className="mt-1.5 sm:mt-2 text-xs sm:text-sm leading-relaxed text-slate-300">
              Test under distraction-free computer-delivered exam conditions with live countdown clocks, strict 1-play Listening audio locks, split-pane Reading passages, weighted Writing Task 1 &amp; Task 2 scoring, and a complete post-exam diagnostic breakdown.
            </p>
          </div>

          {/* Simulation Length Selector */}
          <div className="grid grid-cols-2 sm:inline-flex w-full sm:w-auto rounded-xl border border-slate-800 bg-[#080d20] p-1 shrink-0">
            <button
              type="button"
              onClick={() => setFormat('full')}
              className={`rounded-lg px-3 sm:px-3.5 py-2 text-xs font-semibold whitespace-nowrap transition ${
                format === 'full' ? 'bg-violet-600 text-white' : 'text-slate-300 hover:text-white'
              }`}
            >
              Full (~164m)
            </button>
            <button
              type="button"
              onClick={() => setFormat('focused')}
              className={`rounded-lg px-3 sm:px-3.5 py-2 text-xs font-semibold whitespace-nowrap transition ${
                format === 'focused' ? 'bg-violet-600 text-white' : 'text-slate-300 hover:text-white'
              }`}
            >
              Focused (~70m)
            </button>
          </div>
        </div>

        {/* 4 Section Blueprint Cards */}
        <div className="grid grid-cols-1 gap-3 sm:gap-4 sm:grid-cols-2 lg:grid-cols-4">
          {[
            {
              icon: Headphones,
              accent: 'text-amber-400',
              title: '1. Listening',
              meta: `${Math.round(plan.listeningSeconds / 60)} min · ${examMaterials.listeningSections.length} part${examMaterials.listeningSections.length > 1 ? 's' : ''}`,
              desc: `${examMaterials.listeningSections.reduce((s, x) => s + x.questions.length, 0)} questions · Strict 1-play audio lock & no transcript.`,
            },
            {
              icon: BookOpen,
              accent: 'text-violet-400',
              title: '2. Reading',
              meta: `${Math.round(plan.readingSeconds / 60)} min · ${examMaterials.readingPassages.length} passage${examMaterials.readingPassages.length > 1 ? 's' : ''}`,
              desc: `${examMaterials.readingPassages.reduce((s, x) => s + x.questions.length, 0)} questions · TFNG, Heading Match, MCQ & Gaps.`,
            },
            {
              icon: PenTool,
              accent: 'text-emerald-400',
              title: '3. Writing',
              meta: `${Math.round(plan.writingSeconds / 60)} min · ${examMaterials.writingTask1 ? 'Tasks 1 & 2' : 'Task 2'}`,
              desc: examMaterials.writingTask1
                ? 'Task 1 (33% weight) + Task 2 (67% weight) on shared clock.'
                : 'Timed discursive essay without checklists or word banks.',
            },
            {
              icon: Mic,
              accent: 'text-sky-400',
              title: '4. Speaking',
              meta: `${Math.round(plan.speakingSeconds / 60)} min · Parts 1–3`,
              desc: 'Live Voice or Guided Examiner with 60s Part 2 Cue Card prep.',
            },
          ].map((card) => (
            <div key={card.title} className="rounded-xl border border-slate-800 bg-[#080d20] p-4 space-y-2">
              <div className="flex items-center justify-between">
                <card.icon className={`h-5 w-5 ${card.accent}`} />
                <span className="font-mono text-[11px] text-slate-400 tabular-nums">{card.meta}</span>
              </div>
              <p className="text-sm font-semibold text-white">{card.title}</p>
              <p className="text-xs leading-relaxed text-slate-400">{card.desc}</p>
            </div>
          ))}
        </div>

        {/* Audio Check & Rules Readiness */}
        <div className="grid grid-cols-1 gap-4 lg:grid-cols-12">
          <div className="rounded-xl border border-slate-800 bg-[#080d20] p-4 lg:col-span-5 flex flex-wrap items-center justify-between gap-3">
            <div>
              <p className="text-xs font-semibold text-white">Pre-Exam Speaker Check</p>
              <p className="mt-0.5 text-xs text-slate-400">
                {audioCheckStatus === 'ok'
                  ? 'Test chime confirmed. Headphones ready for Listening.'
                  : audioCheckStatus === 'muted'
                    ? 'Browser blocked sound chime — check device volume.'
                    : 'Verify audio output before Listening 1-Play Lock begins.'}
              </p>
            </div>
            <button
              type="button"
              onClick={handleAudioCheck}
              className="inline-flex items-center gap-1.5 rounded-lg border border-slate-700 bg-[#0b1026] px-3.5 py-2 text-xs font-medium text-slate-200 hover:border-slate-500 whitespace-nowrap"
            >
              <Volume2 className="h-3.5 w-3.5 text-amber-300" />
              Test Audio
            </button>
          </div>

          <div className="rounded-xl border border-slate-800 bg-[#080d20] p-4 lg:col-span-7 flex items-start gap-3">
            <input
              id="ielts-rules-accept"
              type="checkbox"
              checked={rulesAccepted}
              onChange={(e) => setRulesAccepted(e.target.checked)}
              className="mt-1 h-4 w-4 rounded border-slate-600 bg-[#060918] text-violet-600 focus:ring-violet-500"
            />
            <label htmlFor="ielts-rules-accept" className="text-xs leading-relaxed text-slate-300 cursor-pointer">
              I understand this simulation locks hints, replay controls, and answer keys across all{' '}
              <span className="font-mono text-white">{totalQuestionsCount}</span> objective items and two writing tasks, and generates a Practice Band Estimate rather than an official IELTS certificate.
            </label>
          </div>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-4 border-t border-slate-800/80 pt-4">
          <div className="flex items-center gap-2 text-xs text-slate-400">
            <ShieldCheck className="h-4 w-4 text-emerald-400" />
            <span>Auto-submission triggers when each section clock reaches 00:00.</span>
          </div>
          <button
            type="button"
            disabled={!rulesAccepted}
            onClick={beginMockSimulation}
            className="inline-flex items-center gap-2 rounded-xl bg-violet-600 px-5 py-2.5 text-sm font-semibold text-white transition hover:bg-violet-500 disabled:opacity-50"
          >
            Enter Timed Exam Simulation
            <ArrowRight className="h-4 w-4" />
          </button>
        </div>
      </div>
    </div>
  );
}
