import { useEffect, useMemo, useState } from 'react';
import {
  addDoc,
  collection,
  doc,
  getDoc,
  getDocs,
  limit,
  orderBy,
  query,
  serverTimestamp,
  setDoc,
  updateDoc,
  where,
} from 'firebase/firestore';
import {
  AlertCircle,
  ArrowRight,
  Award,
  BookOpen,
  CheckCircle2,
  Compass,
  GraduationCap,
  Headphones,
  Loader2,
  Mic,
  PenTool,
  ShieldCheck,
  Sparkles,
  Target,
  TrendingUp,
} from 'lucide-react';
import {
  Area,
  AreaChart,
  CartesianGrid,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { useAuth } from '../AuthContext';
import { OperationType, db, handleFirestoreError } from '../../lib/firebase';
import { buildIeltsNavigatorSnapshot } from '../../lib/ieltsAdaptive';
import {
  IeltsAttemptRecord,
  IeltsModuleKind,
  IeltsProgressRecord,
  IeltsSkill,
  IeltsTrack,
  formatBand,
  roundToHalfBand,
} from '../../types/ielts';
import { IeltsListeningLab, IeltsListeningSubmissionPayload } from './IeltsListeningLab';
import { IeltsMockExam, MockExamCompletedPayload } from './IeltsMockExam';
import { IeltsReadingLab, IeltsReadingSubmissionPayload } from './IeltsReadingLab';
import { IeltsSpeakingLab, IeltsSpeakingSubmissionPayload } from './IeltsSpeakingLab';
import { IeltsWritingLab, IeltsWritingSubmissionPayload } from './IeltsWritingLab';
import { IeltsWeaknessDrillStudio } from './IeltsWeaknessDrillStudio';

type IeltsTab = 'overview' | 'speaking' | 'reading' | 'writing' | 'listening' | 'mock' | 'drills';

const TARGET_BAND_OPTIONS = [6.0, 6.5, 7.0, 7.5, 8.0, 8.5];

export function IeltsNavigator() {
  const { user, profile, updateLocalAndRemoteProfile } = useAuth();

  const [activeTab, setActiveTab] = useState<IeltsTab>('overview');
  const [activeTrack, setActiveTrack] = useState<IeltsTrack>('academic');
  const [targetBand, setTargetBand] = useState<number>(7.0);
  const [selectedTaskIds, setSelectedTaskIds] = useState<Partial<Record<IeltsSkill, string>>>({});

  const [progress, setProgress] = useState<IeltsProgressRecord | null>(null);
  const [attempts, setAttempts] = useState<IeltsAttemptRecord[]>([]);
  const [loading, setLoading] = useState<boolean>(true);
  const [syncError, setSyncError] = useState<string | null>(null);
  const [hasRemoteProgressDoc, setHasRemoteProgressDoc] = useState<boolean>(false);

  useEffect(() => {
    let cancelled = false;
    async function loadIeltsData() {
      if (!user?.uid) {
        setLoading(false);
        return;
      }
      setLoading(true);
      setSyncError(null);
      try {
        const progressRef = doc(db, 'ieltsProgress', user.uid);
        const progressSnap = await getDoc(progressRef);
        if (!cancelled && progressSnap.exists()) {
          const d = progressSnap.data() as IeltsProgressRecord;
          setProgress(d);
          setHasRemoteProgressDoc(true);
          if (d.preferredTrack === 'general' || d.preferredTrack === 'academic') {
            setActiveTrack(d.preferredTrack);
          }
          if (typeof d.targetBand === 'number' && d.targetBand >= 4 && d.targetBand <= 9) {
            setTargetBand(d.targetBand);
          }
        }

        let attemptsSnap;
        try {
          const attemptsQuery = query(
            collection(db, 'ieltsAttempts'),
            where('userId', '==', user.uid),
            orderBy('createdAt', 'desc'),
            limit(30)
          );
          attemptsSnap = await getDocs(attemptsQuery);
        } catch {
          const fallbackQuery = query(
            collection(db, 'ieltsAttempts'),
            where('userId', '==', user.uid),
            limit(30)
          );
          attemptsSnap = await getDocs(fallbackQuery);
        }
        if (!cancelled) {
          const list = attemptsSnap.docs
            .map((docSnap) => ({
              id: docSnap.id,
              ...(docSnap.data() as Omit<IeltsAttemptRecord, 'id'>),
            }))
            .sort((a, b) => {
              const secA =
                (a.createdAt as { seconds?: number } | undefined)?.seconds ?? 0;
              const secB =
                (b.createdAt as { seconds?: number } | undefined)?.seconds ?? 0;
              return secB - secA;
            });
          setAttempts(list);
        }
      } catch (err) {
        if (!cancelled) {
          setSyncError('Unable to load IELTS history right now. Practice sessions will still run.');
          handleFirestoreError(err, OperationType.GET, `ieltsProgress/${user.uid}`);
        }
      } finally {
        if (!cancelled) setLoading(false);
      }
    }
    void loadIeltsData();
    return () => {
      cancelled = true;
    };
  }, [user?.uid]);

  const snapshot = useMemo(
    () =>
      buildIeltsNavigatorSnapshot({
        profile,
        progress,
        attempts,
        activeTrack,
        targetBand,
      }),
    [profile, progress, attempts, activeTrack, targetBand]
  );

  async function savePreferences(nextTrack: IeltsTrack, nextTarget: number) {
    if (!user?.uid || !user.emailVerified || !hasRemoteProgressDoc || !progress) return;
    try {
      const ref = doc(db, 'ieltsProgress', user.uid);
      const nextDoc: IeltsProgressRecord = {
        ...progress,
        preferredTrack: nextTrack,
        targetBand: nextTarget,
      };
      setProgress(nextDoc);
      await updateDoc(ref, {
        preferredTrack: nextTrack,
        targetBand: nextTarget,
        updatedAt: serverTimestamp(),
      });
    } catch {
      // Non-blocking preference sync
    }
  }

  async function persistAttemptAndProgress(params: {
    module: IeltsModuleKind;
    track: IeltsTrack;
    taskId: string;
    title: string;
    difficulty: 'foundation' | 'standard' | 'advanced';
    simulationMode: boolean;
    practiceBand: number;
    durationSeconds: number;
    summary: string;
    strengths: string[];
    improvements: string[];
    accuracyPct?: number;
    rawScore?: number;
    maxScore?: number;
    wordCount?: number;
    criteria?: Record<string, number>;
    skillPatch?: Partial<Record<IeltsSkill, number>>;
    speakingCriteria?: IeltsProgressRecord['speakingCriteria'];
    writingCriteria?: IeltsProgressRecord['writingCriteria'];
    xpEarned: number;
  }) {
    if (!user?.uid) return;
    setSyncError(null);

    const attemptPayload: Record<string, unknown> = {
      userId: user.uid,
      track: params.track,
      module: params.module,
      taskId: params.taskId.slice(0, 80),
      title: params.title.slice(0, 140),
      difficulty: params.difficulty,
      simulationMode: params.simulationMode,
      practiceBand: params.practiceBand,
      durationSeconds: Math.max(0, Math.min(18000, Math.round(params.durationSeconds))),
      summary: params.summary.slice(0, 1450),
      strengths: params.strengths.slice(0, 6),
      improvements: params.improvements.slice(0, 6),
      xpEarned: Math.max(0, Math.min(2000, Math.round(params.xpEarned))),
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    };
    if (typeof params.accuracyPct === 'number') attemptPayload.accuracyPct = params.accuracyPct;
    if (typeof params.rawScore === 'number') attemptPayload.rawScore = Math.round(params.rawScore);
    if (typeof params.maxScore === 'number' && params.maxScore >= 1) {
      attemptPayload.maxScore = Math.round(params.maxScore);
    }
    if (typeof params.wordCount === 'number') attemptPayload.wordCount = Math.round(params.wordCount);
    if (params.criteria) attemptPayload.criteria = params.criteria;

    try {
      const attemptRef = await addDoc(collection(db, 'ieltsAttempts'), attemptPayload);
      const localAttempt: IeltsAttemptRecord = {
        id: attemptRef.id,
        userId: user.uid,
        track: params.track,
        module: params.module,
        taskId: params.taskId,
        title: params.title,
        difficulty: params.difficulty,
        simulationMode: params.simulationMode,
        practiceBand: params.practiceBand,
        accuracyPct: params.accuracyPct,
        rawScore: params.rawScore,
        maxScore: params.maxScore,
        wordCount: params.wordCount,
        durationSeconds: Math.round(params.durationSeconds),
        criteria: params.criteria,
        summary: params.summary,
        strengths: params.strengths.slice(0, 6),
        improvements: params.improvements.slice(0, 6),
        xpEarned: params.xpEarned,
        createdAt: new Date(),
      };
      setAttempts((prev) => [localAttempt, ...prev].slice(0, 30));

      const nextSpeaking =
        params.skillPatch?.speaking ??
        (params.module === 'speaking' ? params.practiceBand : progress?.speakingBand ?? 0);
      const nextReading =
        params.skillPatch?.reading ??
        (params.module === 'reading' ? params.practiceBand : progress?.readingBand ?? 0);
      const nextWriting =
        params.skillPatch?.writing ??
        (params.module === 'writing' ? params.practiceBand : progress?.writingBand ?? 0);
      const nextListening =
        params.skillPatch?.listening ??
        (params.module === 'listening' ? params.practiceBand : progress?.listeningBand ?? 0);

      const testedBands = [nextSpeaking, nextReading, nextWriting, nextListening].filter((b) => b > 0);
      const overallPracticeBand =
        testedBands.length > 0
          ? roundToHalfBand(testedBands.reduce((a, b) => a + b, 0) / testedBands.length)
          : 0;

      const nextCompleted = Array.from(
        new Set([...(progress?.completedModuleIds ?? []), params.taskId])
      ).slice(0, 80);

      const prevAttemptsCount = progress?.attemptsCount ?? 0;
      const prevMocksCount = progress?.mockExamsCount ?? 0;

      const nextProgressDoc: IeltsProgressRecord = {
        userId: user.uid,
        preferredTrack: activeTrack,
        targetBand,
        overallPracticeBand,
        speakingBand: nextSpeaking,
        readingBand: nextReading,
        writingBand: nextWriting,
        listeningBand: nextListening,
        ...(params.speakingCriteria || progress?.speakingCriteria
          ? { speakingCriteria: params.speakingCriteria ?? progress?.speakingCriteria }
          : {}),
        ...(params.writingCriteria || progress?.writingCriteria
          ? { writingCriteria: params.writingCriteria ?? progress?.writingCriteria }
          : {}),
        attemptsCount: prevAttemptsCount + 1,
        mockExamsCount: prevMocksCount + (params.module === 'mock' ? 1 : 0),
        completedModuleIds: nextCompleted,
      };

      const progressRef = doc(db, 'ieltsProgress', user.uid);
      if (hasRemoteProgressDoc) {
        await updateDoc(progressRef, {
          ...nextProgressDoc,
          updatedAt: serverTimestamp(),
        });
      } else {
        await setDoc(progressRef, {
          ...nextProgressDoc,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
        setHasRemoteProgressDoc(true);
      }
      setProgress(nextProgressDoc);

      await addDoc(collection(db, 'activities'), {
        userId: user.uid,
        type: 'ielts',
        title: `IELTS ${params.module === 'mock' ? 'Mock Exam' : params.module}: ${params.title}`,
        xpEarned: params.xpEarned,
        score: Math.round((params.practiceBand / 9) * 100),
        createdAt: serverTimestamp(),
      });

      if (profile) {
        const pct = Math.max(0, Math.min(100, Math.round((params.practiceBand / 9) * 100)));
        const profilePatch: Record<string, unknown> = {
          xp: (profile.xp || 0) + params.xpEarned,
          lastActiveDate: new Date().toISOString().slice(0, 10),
        };
        if (params.module === 'reading') profilePatch.readingScore = pct;
        if (params.module === 'writing') profilePatch.writingScore = pct;
        if (params.module === 'listening') profilePatch.comprehensionScore = pct;
        if (params.module === 'speaking') {
          profilePatch.fluencyScore = pct;
          profilePatch.speakingSessionsCount = (profile.speakingSessionsCount ?? 0) + 1;
        }
        await updateLocalAndRemoteProfile(profilePatch);
      }
    } catch (err) {
      setSyncError('Assessment finished, but cloud sync could not verify permissions. Verify your email to save progress.');
      handleFirestoreError(err, OperationType.WRITE, `ieltsAttempts/${user.uid}`);
    }
  }

  async function handleSpeakingComplete(payload: IeltsSpeakingSubmissionPayload) {
    await persistAttemptAndProgress({
      module: 'speaking',
      track: payload.track,
      taskId: payload.taskId,
      title: payload.title,
      difficulty: payload.difficulty,
      simulationMode: payload.simulationMode,
      practiceBand: payload.evaluation.practiceBand,
      durationSeconds: payload.durationSeconds,
      summary: payload.evaluation.examinerSummary,
      strengths: payload.evaluation.strengths,
      improvements: payload.evaluation.improvements,
      criteria: {
        fluencyCoherence: payload.evaluation.criteria.fluencyCoherence,
        lexicalResource: payload.evaluation.criteria.lexicalResource,
        grammaticalRange: payload.evaluation.criteria.grammaticalRange,
        pronunciation: payload.evaluation.criteria.pronunciation,
      },
      speakingCriteria: payload.evaluation.criteria,
      xpEarned: Math.round(payload.evaluation.practiceBand * 18),
    });
  }

  async function handleReadingComplete(payload: IeltsReadingSubmissionPayload) {
    await persistAttemptAndProgress({
      module: 'reading',
      track: payload.track,
      taskId: payload.taskId,
      title: payload.title,
      difficulty: payload.difficulty,
      simulationMode: payload.simulationMode,
      practiceBand: payload.practiceBand,
      accuracyPct: payload.accuracyPct,
      rawScore: payload.rawScore,
      maxScore: payload.maxScore,
      durationSeconds: payload.durationSeconds,
      summary: `Answered ${payload.rawScore} of ${payload.maxScore} questions correctly (${payload.accuracyPct}%). Practice estimate Band ${formatBand(payload.practiceBand)}.`,
      strengths: payload.strengths,
      improvements: payload.improvements,
      xpEarned: Math.max(40, Math.round(payload.practiceBand * 15)),
    });
  }

  async function handleWritingComplete(payload: IeltsWritingSubmissionPayload) {
    await persistAttemptAndProgress({
      module: 'writing',
      track: payload.track,
      taskId: payload.taskId,
      title: payload.title,
      difficulty: payload.difficulty,
      simulationMode: payload.simulationMode,
      practiceBand: payload.evaluation.practiceBand,
      wordCount: payload.evaluation.wordCount,
      durationSeconds: payload.durationSeconds,
      summary: payload.evaluation.examinerSummary,
      strengths: payload.evaluation.strengths,
      improvements: payload.evaluation.improvements,
      criteria: {
        taskResponse: payload.evaluation.criteria.taskResponse,
        coherenceCohesion: payload.evaluation.criteria.coherenceCohesion,
        lexicalResource: payload.evaluation.criteria.lexicalResource,
        grammaticalRange: payload.evaluation.criteria.grammaticalRange,
      },
      writingCriteria: payload.evaluation.criteria,
      xpEarned: Math.round(payload.evaluation.practiceBand * 20),
    });
  }

  async function handleListeningComplete(payload: IeltsListeningSubmissionPayload) {
    await persistAttemptAndProgress({
      module: 'listening',
      track: payload.track,
      taskId: payload.taskId,
      title: payload.title,
      difficulty: payload.difficulty,
      simulationMode: payload.simulationMode,
      practiceBand: payload.practiceBand,
      accuracyPct: payload.accuracyPct,
      rawScore: payload.rawScore,
      maxScore: payload.maxScore,
      durationSeconds: payload.durationSeconds,
      summary: `Captured ${payload.rawScore} of ${payload.maxScore} listening answers (${payload.accuracyPct}%). Practice estimate Band ${formatBand(payload.practiceBand)}.`,
      strengths: payload.strengths,
      improvements: payload.improvements,
      xpEarned: Math.max(40, Math.round(payload.practiceBand * 15)),
    });
  }

  async function handleMockExamComplete(payload: MockExamCompletedPayload) {
    const criteriaMap: Record<string, number> = {
      listening: payload.listeningBand,
      reading: payload.readingBand,
      writing: payload.writingBand,
      speaking: payload.speakingBand,
      writingTask2: payload.writingTask2Band,
    };
    if (typeof payload.writingTask1Band === 'number') {
      criteriaMap.writingTask1 = payload.writingTask1Band;
    }

    await persistAttemptAndProgress({
      module: 'mock',
      track: payload.track,
      taskId: `mock_${payload.track}_${payload.format}`,
      title: `${payload.track === 'academic' ? 'Academic' : 'General Training'} ${payload.format === 'full' ? 'Full-Length' : 'Focused'} Mock Exam`,
      difficulty: snapshot.recommendedDifficulty,
      simulationMode: true,
      practiceBand: payload.overallPracticeBand,
      accuracyPct: payload.accuracyPct,
      rawScore: payload.rawObjectiveScore,
      maxScore: payload.maxObjectiveScore,
      wordCount: payload.totalWordCount,
      durationSeconds: payload.totalDurationSeconds,
      summary: payload.summary,
      strengths: payload.strengths,
      improvements: payload.improvements,
      criteria: criteriaMap,
      skillPatch: {
        listening: payload.listeningBand,
        reading: payload.readingBand,
        writing: payload.writingBand,
        speaking: payload.speakingBand,
      },
      speakingCriteria: payload.speakingCriteria,
      writingCriteria: payload.writingCriteria,
      xpEarned: payload.format === 'full' ? 420 : 280,
    });
  }

  function launchSkillModule(skill: IeltsSkill, taskId?: string) {
    if (taskId) {
      setSelectedTaskIds((prev) => ({ ...prev, [skill]: taskId }));
    }
    setActiveTab(skill);
  }

  const progressionChartData = useMemo(() => {
    return [...attempts]
      .reverse()
      .slice(-10)
      .map((a, idx) => ({
        index: `#${idx + 1}`,
        band: a.practiceBand,
        label: a.module.toUpperCase(),
      }));
  }, [attempts]);

  const TABS: Array<{ id: IeltsTab; label: string }> = [
    { id: 'overview', label: 'Journey Overview' },
    { id: 'speaking', label: 'Speaking' },
    { id: 'reading', label: 'Reading' },
    { id: 'writing', label: 'Writing' },
    { id: 'listening', label: 'Listening' },
    { id: 'mock', label: 'Mock Exam' },
    { id: 'drills', label: 'Weakness Drills' },
  ];

  const SKILL_CARDS: Array<{
    key: IeltsSkill;
    title: string;
    subtitle: string;
    icon: typeof Mic;
    accent: string;
  }> = [
    {
      key: 'speaking',
      title: 'IELTS Speaking',
      subtitle: 'Parts 1, 2 & 3 with AI Examiner',
      icon: Mic,
      accent: 'text-sky-400',
    },
    {
      key: 'reading',
      title: 'IELTS Reading',
      subtitle: 'TFNG, Heading Match & Gaps',
      icon: BookOpen,
      accent: 'text-violet-400',
    },
    {
      key: 'writing',
      title: 'IELTS Writing',
      subtitle: 'Task 1 Charts/Letters & Task 2',
      icon: PenTool,
      accent: 'text-emerald-400',
    },
    {
      key: 'listening',
      title: 'IELTS Listening',
      subtitle: 'Sections 1–4 Studio Audio',
      icon: Headphones,
      accent: 'text-amber-400',
    },
  ];

  return (
    <div className="mx-auto max-w-7xl space-y-4 sm:space-y-6 pb-8 sm:pb-12">
      {/* Top Academic Header */}
      <div className="rounded-2xl border border-slate-800/90 bg-[#0b1026]/95 p-4 sm:p-6">
        <div className="flex flex-wrap items-start justify-between gap-3.5 sm:gap-5">
          <div className="max-w-2xl">
            <div className="flex flex-wrap items-center gap-1.5 sm:gap-2 text-[11px] sm:text-xs font-mono text-sky-300">
              <GraduationCap className="h-3.5 w-3.5 sm:h-4 sm:w-4 shrink-0" />
              <span>Fluentra IELTS Preparation Center</span>
              <span className="hidden sm:inline">·</span>
              <span className="hidden sm:inline">Practice Estimate (Not Official IELTS)</span>
            </div>
            <h1 className="mt-1 sm:mt-1.5 text-xl font-semibold tracking-tight text-white sm:text-3xl">
              IELTS Navigator
            </h1>
            <p className="mt-1 sm:mt-1.5 text-xs sm:text-sm leading-relaxed text-slate-300">
              {snapshot.readinessSummary}
            </p>
          </div>

          {/* Track Switcher + Target Band Selector */}
          <div className="flex flex-wrap items-center gap-2 sm:gap-3">
            <div className="inline-flex rounded-xl border border-slate-700/80 bg-[#080d20] p-1">
              {(['academic', 'general'] as const).map((trk) => (
                <button
                  key={trk}
                  type="button"
                  onClick={() => {
                    setActiveTrack(trk);
                    void savePreferences(trk, targetBand);
                  }}
                  className={`rounded-lg px-3 sm:px-3.5 py-1.5 sm:py-2 text-xs font-semibold whitespace-nowrap transition ${
                    activeTrack === trk
                      ? 'bg-violet-600 text-white'
                      : 'text-slate-300 hover:text-white'
                  }`}
                >
                  {trk === 'academic' ? 'Academic' : 'General Training'}
                </button>
              ))}
            </div>

            <div className="flex items-center gap-2 rounded-xl border border-slate-700/80 bg-[#080d20] px-3 py-1.5">
              <Target className="h-4 w-4 text-emerald-400" />
              <span className="text-xs text-slate-400 whitespace-nowrap">Target Band</span>
              <select
                value={targetBand}
                onChange={(e) => {
                  const val = Number(e.target.value);
                  setTargetBand(val);
                  void savePreferences(activeTrack, val);
                }}
                className="bg-transparent font-mono text-xs font-semibold text-white focus:outline-none"
              >
                {TARGET_BAND_OPTIONS.map((b) => (
                  <option key={b} value={b} className="bg-[#0b1026] text-white">
                    {b.toFixed(1)}
                  </option>
                ))}
              </select>
            </div>
          </div>
        </div>

        {/* Section Tabs */}
        <div className="mt-3.5 sm:mt-5 flex items-center gap-1.5 sm:gap-2 border-t border-slate-800/80 pt-3 sm:pt-4 overflow-x-auto no-scrollbar flex-nowrap max-w-full">
          {TABS.map((tab) => (
            <button
              key={tab.id}
              type="button"
              onClick={() => setActiveTab(tab.id)}
              className={`rounded-xl border px-3 sm:px-4 py-1.5 sm:py-2 min-h-[38px] text-xs font-semibold whitespace-nowrap shrink-0 transition ${
                activeTab === tab.id
                  ? 'border-violet-500/70 bg-violet-600/20 text-white'
                  : 'border-slate-800 bg-[#080d20] text-slate-400 hover:border-slate-700 hover:text-slate-200'
              }`}
            >
              {tab.label}
            </button>
          ))}
        </div>
      </div>

      {syncError && (
        <div className="flex items-start gap-2.5 rounded-xl border border-amber-500/40 bg-amber-500/10 p-3.5 text-xs text-amber-200">
          <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
          <span>{syncError}</span>
        </div>
      )}

      {loading ? (
        <div className="flex items-center justify-center rounded-2xl border border-slate-800 bg-[#0b1026]/95 py-12 sm:py-16 text-xs sm:text-sm text-slate-300">
          <Loader2 className="mr-2.5 h-5 w-5 animate-spin text-violet-400" />
          Loading your IELTS Navigator workspace...
        </div>
      ) : activeTab === 'overview' ? (
        <div className="space-y-4 sm:space-y-6">
          {/* Top Metrics Strip */}
          <div className="grid grid-cols-2 gap-3 sm:gap-4 lg:grid-cols-4">
            <div className="rounded-2xl border border-slate-800/90 bg-[#0b1026]/95 p-3.5 sm:p-5">
              <p className="text-[11px] sm:text-xs font-medium text-slate-400 truncate">Practice Band</p>
              <div className="mt-1.5 sm:mt-2 flex items-baseline justify-between gap-1">
                <span className="font-mono text-xl sm:text-3xl font-bold text-white tabular-nums">
                  {formatBand(snapshot.overallPracticeBand)}
                </span>
                <span className="text-[11px] sm:text-xs text-sky-300">{snapshot.estimatedCefrFromIelts}</span>
              </div>
              <p className="mt-1.5 sm:mt-2 text-[11px] sm:text-xs text-slate-400">
                {snapshot.testedSkillsCount}/4 skills calibrated
              </p>
            </div>

            <div className="rounded-2xl border border-slate-800/90 bg-[#0b1026]/95 p-3.5 sm:p-5">
              <p className="text-[11px] sm:text-xs font-medium text-slate-400 truncate">Target Gap</p>
              <div className="mt-1.5 sm:mt-2 flex items-baseline justify-between gap-1">
                <span className="font-mono text-xl sm:text-3xl font-bold text-white tabular-nums">
                  {snapshot.targetGap === null
                    ? '—'
                    : snapshot.targetGap <= 0
                      ? 'On Goal'
                      : `+${snapshot.targetGap.toFixed(1)}`}
                </span>
                <span className="font-mono text-[11px] sm:text-xs text-emerald-300 tabular-nums">
                  Goal {targetBand.toFixed(1)}
                </span>
              </div>
              <p className="mt-1.5 sm:mt-2 text-[11px] sm:text-xs text-slate-400">
                Tier: <span className="capitalize text-slate-200">{snapshot.recommendedDifficulty}</span>
              </p>
            </div>

            <div className="rounded-2xl border border-slate-800/90 bg-[#0b1026]/95 p-3.5 sm:p-5">
              <p className="text-[11px] sm:text-xs font-medium text-slate-400 truncate">CEFR Bridge</p>
              <div className="mt-1.5 sm:mt-2 flex items-baseline justify-between gap-1">
                <span className="font-mono text-lg sm:text-2xl font-bold text-white">
                  CEFR {snapshot.cefrCurrent}
                </span>
                <span className="text-[11px] sm:text-xs text-violet-300">{snapshot.cefrTypicalBandRange}</span>
              </div>
              <p className="mt-1.5 sm:mt-2 text-[11px] sm:text-xs text-slate-400">
                Synced with Fluentra level
              </p>
            </div>

            <div className="rounded-2xl border border-slate-800/90 bg-[#0b1026]/95 p-3.5 sm:p-5">
              <p className="text-[11px] sm:text-xs font-medium text-slate-400 truncate">Priority Focus</p>
              <div className="mt-1.5 sm:mt-2 flex items-baseline justify-between gap-1">
                <span className="text-base sm:text-xl font-semibold capitalize text-white truncate">
                  {snapshot.weakestSkill ?? 'Baseline'}
                </span>
                {snapshot.weakestCriterion && (
                  <span className="font-mono text-[11px] sm:text-xs text-amber-300 tabular-nums shrink-0">
                    Band {formatBand(snapshot.weakestCriterion.band)}
                  </span>
                )}
              </div>
              <p className="mt-1.5 sm:mt-2 text-[11px] sm:text-xs text-slate-400 truncate">
                {snapshot.weakestCriterion
                  ? snapshot.weakestCriterion.label
                  : 'Complete any skill path'}
              </p>
            </div>
          </div>

          {/* 4 Main Skill Paths */}
          <div>
            <div className="mb-2.5 sm:mb-3 flex flex-wrap items-center justify-between gap-2">
              <h2 className="text-xs sm:text-sm font-semibold uppercase tracking-wider text-slate-300">
                Four Core IELTS Preparation Paths
              </h2>
              <button
                type="button"
                onClick={() => setActiveTab('mock')}
                className="inline-flex items-center gap-1.5 text-xs font-semibold text-violet-300 hover:text-violet-200"
              >
                Launch Timed Mock Exam
                <ArrowRight className="h-3.5 w-3.5" />
              </button>
            </div>

            <div className="grid grid-cols-1 gap-3 sm:gap-4 sm:grid-cols-2 lg:grid-cols-4">
              {SKILL_CARDS.map((card) => {
                const band = snapshot.skillBands[card.key];
                const isWeakest = snapshot.weakestSkill === card.key;
                return (
                  <button
                    key={card.key}
                    type="button"
                    onClick={() => launchSkillModule(card.key)}
                    className="group rounded-2xl border border-slate-800/90 bg-[#0b1026]/95 p-4 sm:p-5 text-left transition hover:border-violet-500/50"
                  >
                    <div className="flex items-center justify-between">
                      <card.icon className={`h-4 w-4 sm:h-5 sm:w-5 ${card.accent}`} />
                      <span className="font-mono text-xs text-slate-400 tabular-nums">
                        {band > 0 ? `Band ${formatBand(band)}` : 'Untested'}
                      </span>
                    </div>
                    <h3 className="mt-2.5 sm:mt-3 text-sm sm:text-base font-semibold text-white">{card.title}</h3>
                    <p className="mt-1 text-xs text-slate-400">{card.subtitle}</p>
                    <div className="mt-3 sm:mt-4 flex items-center justify-between border-t border-slate-800/80 pt-2.5 sm:pt-3 text-xs">
                      <span className={isWeakest ? 'text-amber-300' : 'text-slate-400'}>
                        {isWeakest ? 'Focus Priority' : 'Open Studio'}
                      </span>
                      <ArrowRight className="h-3.5 w-3.5 text-slate-400 transition group-hover:translate-x-0.5 group-hover:text-white" />
                    </div>
                  </button>
                );
              })}
            </div>
          </div>

          {/* Adaptive Practice Next + Vocabulary/Grammar Guidance */}
          <div className="grid grid-cols-1 gap-4 sm:gap-5 lg:grid-cols-12">
            <div className="rounded-2xl border border-slate-800/90 bg-[#0b1026]/95 p-4 sm:p-5 lg:col-span-7">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2 text-xs font-semibold uppercase tracking-wider text-sky-300">
                  <Compass className="h-4 w-4 shrink-0" />
                  Recommended Next Steps
                </div>
                <button
                  type="button"
                  onClick={() => setActiveTab('drills')}
                  className="inline-flex items-center gap-1.5 text-xs font-semibold text-amber-300 hover:text-amber-200"
                >
                  <Target className="h-3.5 w-3.5" />
                  Open Weakness Drills
                </button>
              </div>
              <div className="mt-3 sm:mt-4 space-y-2.5 sm:space-y-3">
                {snapshot.recommendations.map((rec) => (
                  <div
                    key={rec.id}
                    className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 rounded-xl border border-slate-800 bg-[#080d20] p-3.5 sm:p-4"
                  >
                    <div className="min-w-0 flex-1">
                      <div className="flex flex-wrap items-center gap-2 text-[11px] font-mono text-slate-400">
                        <span className="uppercase text-violet-300">{rec.skill}</span>
                        <span>·</span>
                        <span className="capitalize">{rec.difficulty}</span>
                        <span>·</span>
                        <span className="tabular-nums">{rec.estimatedMinutes} min</span>
                      </div>
                      <p className="mt-1 text-sm font-semibold text-white">{rec.title}</p>
                      <p className="mt-0.5 text-xs text-slate-400">{rec.reason}</p>
                    </div>
                    <button
                      type="button"
                      onClick={() => launchSkillModule(rec.skill, rec.taskId)}
                      className="w-full sm:w-auto inline-flex items-center justify-center gap-1.5 rounded-lg bg-violet-600 px-3.5 py-2 min-h-[38px] text-xs font-semibold text-white transition hover:bg-violet-500 shrink-0"
                    >
                      Practice Now
                      <ArrowRight className="h-3.5 w-3.5" />
                    </button>
                  </div>
                ))}
              </div>
            </div>

            <div className="rounded-2xl border border-slate-800/90 bg-[#0b1026]/95 p-4 sm:p-5 space-y-3 sm:space-y-4 lg:col-span-5">
              <div className="flex items-center gap-2 text-xs font-semibold uppercase tracking-wider text-emerald-300">
                <Sparkles className="h-4 w-4 shrink-0" />
                CEFR-Calibrated Vocabulary &amp; Grammar Focus
              </div>
              <div className="rounded-xl border border-slate-800 bg-[#080d20] p-3.5 sm:p-4">
                <p className="text-xs font-semibold text-white">Vocabulary Targets</p>
                <ul className="mt-2 space-y-1.5 text-xs leading-relaxed text-slate-300">
                  {snapshot.vocabularyFocus.map((v, i) => (
                    <li key={i} className="flex items-start gap-2">
                      <CheckCircle2 className="mt-0.5 h-3.5 w-3.5 shrink-0 text-emerald-400" />
                      <span>{v}</span>
                    </li>
                  ))}
                </ul>
              </div>
              <div className="rounded-xl border border-slate-800 bg-[#080d20] p-3.5 sm:p-4">
                <p className="text-xs font-semibold text-white">Grammar Accuracy Targets</p>
                <ul className="mt-2 space-y-1.5 text-xs leading-relaxed text-slate-300">
                  {snapshot.grammarFocus.map((g, i) => (
                    <li key={i} className="flex items-start gap-2">
                      <CheckCircle2 className="mt-0.5 h-3.5 w-3.5 shrink-0 text-sky-400" />
                      <span>{g}</span>
                    </li>
                  ))}
                </ul>
              </div>
            </div>
          </div>

          {/* Progression Chart + Attempt Ledger */}
          <div className="grid grid-cols-1 gap-4 sm:gap-5 lg:grid-cols-12">
            <div className="rounded-2xl border border-slate-800/90 bg-[#0b1026]/95 p-4 sm:p-5 lg:col-span-5">
              <div className="flex items-center gap-2 text-xs font-semibold uppercase tracking-wider text-violet-300">
                <TrendingUp className="h-4 w-4" />
                Practice Band Progression
              </div>
              {progressionChartData.length === 0 ? (
                <div className="mt-3 sm:mt-4 flex h-44 sm:h-56 flex-col items-center justify-center rounded-xl border border-dashed border-slate-800 bg-[#080d20] p-4 sm:p-6 text-center">
                  <Award className="h-6 w-6 sm:h-7 sm:w-7 text-slate-500" />
                  <p className="mt-2 text-sm font-medium text-slate-200">
                    No IELTS attempts recorded yet
                  </p>
                  <p className="mt-1 text-xs text-slate-400">
                    Complete any Reading, Listening, Writing, or Speaking set to plot real Band growth.
                  </p>
                </div>
              ) : (
                <div className="mt-3 sm:mt-4 h-44 sm:h-56 w-full">
                  <ResponsiveContainer width="100%" height="100%">
                    <AreaChart data={progressionChartData}>
                      <CartesianGrid strokeDasharray="3 3" stroke="#1e293b" />
                      <XAxis dataKey="index" stroke="#94a3b8" fontSize={11} />
                      <YAxis domain={[3, 9]} ticks={[3, 4, 5, 6, 7, 8, 9]} stroke="#94a3b8" fontSize={11} />
                      <Tooltip
                        contentStyle={{
                          backgroundColor: '#0b1026',
                          borderColor: '#334155',
                          borderRadius: '10px',
                          fontSize: '12px',
                        }}
                      />
                      <Area
                        type="monotone"
                        dataKey="band"
                        stroke="#8b5cf6"
                        fill="#7c3aed"
                        fillOpacity={0.22}
                        strokeWidth={2.5}
                      />
                    </AreaChart>
                  </ResponsiveContainer>
                </div>
              )}
            </div>

            <div className="rounded-2xl border border-slate-800/90 bg-[#0b1026]/95 p-4 sm:p-5 lg:col-span-7">
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-2 text-xs font-semibold uppercase tracking-wider text-slate-300">
                  <ShieldCheck className="h-4 w-4 text-emerald-400 shrink-0" />
                  Recent IELTS Practice Ledger
                </div>
                <span className="font-mono text-xs text-slate-400 tabular-nums shrink-0">
                  {attempts.length} recorded
                </span>
              </div>

              {attempts.length === 0 ? (
                <div className="mt-3 sm:mt-4 rounded-xl border border-slate-800 bg-[#080d20] p-4 sm:p-6 text-center text-xs text-slate-400">
                  Your evaluated sessions and mock exam breakdowns will appear here once completed.
                </div>
              ) : (
                <div className="mt-3 sm:mt-4 max-h-56 space-y-2 sm:space-y-2.5 overflow-y-auto pr-1">
                  {attempts.slice(0, 8).map((att) => (
                    <div
                      key={att.id}
                      className="flex items-center justify-between gap-3 rounded-xl border border-slate-800 bg-[#080d20] px-3.5 sm:px-4 py-2.5 sm:py-3"
                    >
                      <div className="min-w-0">
                        <div className="flex flex-wrap items-center gap-2 text-[11px] font-mono text-slate-400">
                          <span className="uppercase text-sky-300">{att.module}</span>
                          <span>·</span>
                          <span>{att.track === 'academic' ? 'Academic' : 'General'}</span>
                          {att.simulationMode && (
                            <>
                              <span>·</span>
                              <span className="text-amber-300">Exam Sim</span>
                            </>
                          )}
                        </div>
                        <p className="mt-0.5 truncate text-sm font-medium text-white">
                          {att.title}
                        </p>
                      </div>
                      <div className="shrink-0 text-right">
                        <p className="font-mono text-base font-bold text-emerald-300 tabular-nums">
                          {formatBand(att.practiceBand)}
                        </p>
                        <p className="font-mono text-[11px] text-slate-400 tabular-nums">
                          +{att.xpEarned} XP
                        </p>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>
        </div>
      ) : activeTab === 'speaking' ? (
        <IeltsSpeakingLab
          track={activeTrack}
          initialTaskId={selectedTaskIds.speaking}
          onCompleteAttempt={handleSpeakingComplete}
        />
      ) : activeTab === 'reading' ? (
        <IeltsReadingLab
          track={activeTrack}
          initialTaskId={selectedTaskIds.reading}
          onCompleteAttempt={handleReadingComplete}
        />
      ) : activeTab === 'writing' ? (
        <IeltsWritingLab
          track={activeTrack}
          initialTaskId={selectedTaskIds.writing}
          onCompleteAttempt={handleWritingComplete}
        />
      ) : activeTab === 'listening' ? (
        <IeltsListeningLab
          track={activeTrack}
          initialTaskId={selectedTaskIds.listening}
          onCompleteAttempt={handleListeningComplete}
        />
      ) : activeTab === 'drills' ? (
        <IeltsWeaknessDrillStudio
          track={activeTrack}
          initialSkill={snapshot.weakestSkill || 'reading'}
          weaknessLabel={snapshot.weakestCriterion?.label}
          onFinishDrill={(xp) => {
            if (profile) {
              void updateLocalAndRemoteProfile({
                xp: (profile.xp || 0) + xp,
              });
            }
          }}
        />
      ) : (
        <IeltsMockExam
          track={activeTrack}
          targetBand={targetBand}
          onCompleteMockExam={handleMockExamComplete}
        />
      )}
    </div>
  );
}
