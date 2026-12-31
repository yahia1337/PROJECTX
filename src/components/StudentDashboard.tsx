import { useEffect, useState } from 'react';
import {
  ArrowRight,
  Award,
  BookOpen,
  BookOpenCheck,
  Briefcase,
  CheckCircle2,
  Compass,
  Download,
  FileText,
  Flame,
  Headphones,
  Mic,
  NotebookPen,
  PenTool,
  Settings2,
} from 'lucide-react';
import {
  Bar,
  BarChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import {
  DocumentData,
  QueryDocumentSnapshot,
  where,
} from 'firebase/firestore';
import { useAuth } from './AuthContext';
import { WorkspaceView } from './WorkspaceLayout';
import { TrialBanner } from './TrialBanner';
import { fetchPaginatedDocs } from '../lib/firestoreCache';
import { todayDateString } from '../lib/firebase';
import { buildGuidedDailyRoutine, type RoutineStep } from '../lib/dailyRoutineEngine';
import { downloadScorecardPdf } from '../lib/scorecardPdf';
import { listMyScorecards } from '../lib/scorecardService';
import {
  ActivityRecord,
  CEFR_LEVELS,
  CefrLevel,
  EnrollmentRecord,
  LessonProgressRecord,
  ScorecardRecord,
} from '../types/fluentra';
import { STARTER_CURRICULUM } from '../data/curriculumSeed';

interface StudentDashboardProps {
  onNavigate: (view: WorkspaceView) => void;
  onStartLesson?: (lessonId: string) => void;
}

export function StudentDashboard({ onNavigate, onStartLesson }: StudentDashboardProps) {
  const { user, profile, updateLocalAndRemoteProfile } = useAuth();
  const [activities, setActivities] = useState<ActivityRecord[]>([]);
  const [actCursor, setActCursor] = useState<QueryDocumentSnapshot<DocumentData> | null>(null);
  const [hasMoreActivities, setHasMoreActivities] = useState(false);
  const [loadingMoreActivities, setLoadingMoreActivities] = useState(false);
  const [progressDocs, setProgressDocs] = useState<LessonProgressRecord[]>([]);
  const [enrollments, setEnrollments] = useState<EnrollmentRecord[]>([]);
  const [recentScorecards, setRecentScorecards] = useState<ScorecardRecord[]>([]);
  const [loading, setLoading] = useState(true);
  const [editingGoal, setEditingGoal] = useState(false);
  const [goalDraft, setGoalDraft] = useState(profile?.dailyGoalMinutes ?? 20);
  const [levelDraft, setLevelDraft] = useState<CefrLevel>(profile?.cefrLevel ?? 'B1');
  const [savingGoal, setSavingGoal] = useState(false);
  const [mobileTab, setMobileTab] = useState<'focus' | 'skills' | 'activity'>('focus');

  useEffect(() => {
    if (!user) return;
    let active = true;
    const load = async () => {
      setLoading(true);
      try {
        const [actPage, progPage, enrollPage, scorecards] = await Promise.all([
          fetchPaginatedDocs<ActivityRecord>({
            collectionPath: 'activities',
            constraints: [where('userId', '==', user.uid)],
            orderByField: 'createdAt',
            orderDirection: 'desc',
            pageSize: 6,
            cacheKey: `activities:${user.uid}:p1`,
            ttlMs: 30_000,
            mapDoc: (d) => ({ id: d.id, ...(d.data() as Omit<ActivityRecord, 'id'>) }),
          }),
          fetchPaginatedDocs<LessonProgressRecord>({
            collectionPath: 'lessonProgress',
            constraints: [where('userId', '==', user.uid)],
            orderByField: 'updatedAt',
            orderDirection: 'desc',
            pageSize: 50,
            cacheKey: `lessonProgress:${user.uid}:p1`,
            ttlMs: 45_000,
            mapDoc: (d) => ({ id: d.id, ...(d.data() as Omit<LessonProgressRecord, 'id'>) }),
          }),
          fetchPaginatedDocs<EnrollmentRecord>({
            collectionPath: 'enrollments',
            constraints: [where('studentId', '==', user.uid)],
            orderByField: 'updatedAt',
            orderDirection: 'desc',
            pageSize: 12,
            cacheKey: `enrollments:student:${user.uid}:p1`,
            ttlMs: 45_000,
            mapDoc: (d) => ({ id: d.id, ...(d.data() as Omit<EnrollmentRecord, 'id'>) }),
          }).catch(() => ({ items: [] as EnrollmentRecord[], hasMore: false, nextCursor: null, fromCache: false })),
          listMyScorecards(user.uid, 4).catch(() => [] as ScorecardRecord[]),
        ]);
        if (!active) return;
        setActivities(actPage.items);
        setActCursor(actPage.nextCursor);
        setHasMoreActivities(actPage.hasMore);
        setProgressDocs(progPage.items);
        setEnrollments(enrollPage.items.filter((e) => e.status !== 'dropped'));
        setRecentScorecards(scorecards);
      } catch (err) {
        console.error('Dashboard fetch error:', err);
      } finally {
        if (active) setLoading(false);
      }
    };
    void load();
    return () => {
      active = false;
    };
  }, [user]);

  const handleLoadMoreActivities = async () => {
    if (!user || !actCursor || loadingMoreActivities) return;
    setLoadingMoreActivities(true);
    try {
      const next = await fetchPaginatedDocs<ActivityRecord>({
        collectionPath: 'activities',
        constraints: [where('userId', '==', user.uid)],
        orderByField: 'createdAt',
        orderDirection: 'desc',
        pageSize: 6,
        cursor: actCursor,
        mapDoc: (d) => ({ id: d.id, ...(d.data() as Omit<ActivityRecord, 'id'>) }),
      });
      setActivities((prev) => [...prev, ...next.items]);
      setActCursor(next.nextCursor);
      setHasMoreActivities(next.hasMore);
    } finally {
      setLoadingMoreActivities(false);
    }
  };

  const completedIds = new Set(
    progressDocs.filter((p) => p.status === 'completed').map((p) => p.lessonId)
  );
  const recommendedLesson =
    STARTER_CURRICULUM.find(
      (l) => !completedIds.has(l.id) && l.cefrLevel === (profile?.cefrLevel || 'B1')
    ) ||
    STARTER_CURRICULUM.find((l) => !completedIds.has(l.id)) ||
    STARTER_CURRICULUM[0];

  const totalCurriculum = STARTER_CURRICULUM.length;
  const completedCount = profile?.completedLessonsCount ?? completedIds.size;
  const overallPct = Math.min(100, Math.round((completedCount / Math.max(1, totalCurriculum)) * 100));

  const skillData = [
    { skill: 'Grammar', score: Math.round(profile?.grammarAccuracy || 0) },
    { skill: 'Fluency', score: Math.round(profile?.fluencyScore || 0) },
    { skill: 'Pronunciation', score: Math.round(profile?.pronunciationScore || 0) },
    { skill: 'Reading', score: Math.round(profile?.readingScore || 0) },
    { skill: 'Writing', score: Math.round(profile?.writingScore || 0) },
    { skill: 'Quizzes', score: Math.round(profile?.avgQuizScore || 0) },
  ];

  const hasSkillData = skillData.some((s) => s.score > 0);

  const achievements = [
    { label: 'First Lesson', unlocked: completedCount >= 1 },
    { label: 'Speaking Starter', unlocked: (profile?.speakingSessionsCount ?? 0) >= 1 },
    { label: '3-Day Streak', unlocked: (profile?.streakDays ?? 0) >= 3 },
    { label: '250 XP Milestone', unlocked: (profile?.xp ?? 0) >= 250 },
  ];

  const today = todayDateString();
  const routine = buildGuidedDailyRoutine({
    profile,
    activities,
    lessonProgress: progressDocs,
    todayDate: today,
  });

  const handleLaunchStep = (step: RoutineStep) => {
    if (step.targetView === 'lessons' && step.lessonId && onStartLesson) {
      onStartLesson(step.lessonId);
      return;
    }
    onNavigate(step.targetView);
  };

  const handleSaveGoal = async () => {
    setSavingGoal(true);
    try {
      await updateLocalAndRemoteProfile({
        dailyGoalMinutes: Math.max(5, Math.min(180, Number(goalDraft) || 20)),
        cefrLevel: levelDraft,
      });
      setEditingGoal(false);
    } finally {
      setSavingGoal(false);
    }
  };

  return (
    <div className="space-y-5 sm:space-y-8">
      <TrialBanner onNavigate={onNavigate} />

      {/* Mobile-Only Out-of-the-Box Studio Focus Card + Squircle Launcher Rail */}
      <section className="md:hidden space-y-3.5">
        <div className="rounded-3xl border border-slate-800/90 bg-gradient-to-br from-[#0f1636] via-[#0b1026] to-[#131135] p-4 shadow-xl shadow-black/25 space-y-4">
          <div className="flex items-center justify-between gap-2">
            <div className="min-w-0">
              <p className="text-[11px] font-medium text-sky-300 truncate">
                Level {profile?.cefrLevel || 'B1'} · {profile?.streakDays ?? 1}d streak
              </p>
              <h2 className="font-display text-xl font-bold text-white tracking-tight truncate mt-0.5">
                Hi, {profile?.displayName?.split(' ')[0] || 'Learner'}
              </h2>
            </div>
            <button
              type="button"
              onClick={() => {
                setGoalDraft(profile?.dailyGoalMinutes ?? 20);
                setLevelDraft(profile?.cefrLevel ?? 'B1');
                setEditingGoal((prev) => !prev);
              }}
              aria-label="Adjust learning goal and CEFR level"
              className="fluentra-tap inline-flex items-center gap-1.5 min-h-[38px] px-3 rounded-xl border border-slate-700/80 bg-[#070b1d]/80 text-[11px] font-semibold text-slate-200 shrink-0 tabular-nums"
            >
              <Settings2 className="w-3.5 h-3.5 text-violet-300" />
              <span>{profile?.dailyGoalMinutes || 20}m</span>
            </button>
          </div>

          <div className="flex items-center gap-4">
            {/* Circular SVG Daily Goal Ring */}
            {(() => {
              const r = 27;
              const circ = 2 * Math.PI * r;
              const pct = Math.max(0, Math.min(100, routine.goalProgressPct));
              const offset = circ - (pct / 100) * circ;
              return (
                <div className="relative w-16 h-16 shrink-0 flex items-center justify-center">
                  <svg className="w-16 h-16 -rotate-90" viewBox="0 0 64 64" aria-hidden="true">
                    <circle
                      cx="32"
                      cy="32"
                      r={r}
                      fill="none"
                      stroke="rgba(148,163,184,0.16)"
                      strokeWidth="5"
                    />
                    <circle
                      cx="32"
                      cy="32"
                      r={r}
                      fill="none"
                      stroke="url(#mobileGoalRingGrad)"
                      strokeWidth="5"
                      strokeLinecap="round"
                      strokeDasharray={circ}
                      strokeDashoffset={offset}
                      className="transition-[stroke-dashoffset] duration-500"
                    />
                    <defs>
                      <linearGradient id="mobileGoalRingGrad" x1="0%" y1="0%" x2="100%" y2="100%">
                        <stop offset="0%" stopColor="#8b5cf6" />
                        <stop offset="100%" stopColor="#38bdf8" />
                      </linearGradient>
                    </defs>
                  </svg>
                  <div className="absolute inset-0 flex flex-col items-center justify-center tabular-nums">
                    <span className="font-display text-sm font-bold text-white leading-none">{pct}%</span>
                    <span className="text-[9px] text-slate-400 mt-0.5">{routine.completedMinutesToday}m</span>
                  </div>
                </div>
              );
            })()}

            <div className="min-w-0 flex-1 space-y-1">
              <p className="text-[11px] font-semibold text-violet-300">
                {routine.nextStep ? `Up next · ${routine.nextStep.phaseLabel}` : "Today's focus"}
              </p>
              <p className="text-xs text-slate-300 leading-relaxed line-clamp-2">
                {routine.coachHeadline}
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={() =>
              routine.nextStep
                ? handleLaunchStep(routine.nextStep)
                : onStartLesson
                  ? onStartLesson(recommendedLesson.id)
                  : onNavigate('lessons')
            }
            className="fluentra-tap w-full inline-flex items-center justify-center gap-2 px-5 py-3 min-h-[48px] rounded-2xl bg-gradient-to-r from-violet-600 to-indigo-600 active:from-violet-500 active:to-indigo-500 text-white text-sm font-semibold shadow-lg shadow-violet-950/50"
          >
            <span>
              {routine.nextStep ? `Start ${routine.nextStep.phaseLabel}` : 'Continue Learning'}
            </span>
            <ArrowRight className="w-4 h-4" />
          </button>
        </div>

        {/* Mobile Quick Studio Launcher Grid (All PC labs visible at a glance) */}
        <div className="grid grid-cols-4 gap-2">
          {(
            [
              {
                id: 'fluentrax' as const,
                title: 'FluentraX',
                hint: 'Curiosity AI',
                icon: NotebookPen,
                iconBg: 'bg-sky-500/15 text-sky-300 border-sky-500/30',
              },
              {
                id: 'coach' as const,
                title: 'AI Coach',
                hint: 'Live voice',
                icon: Mic,
                iconBg: 'bg-violet-500/15 text-violet-300 border-violet-500/30',
              },
              {
                id: 'reading' as const,
                title: 'Reading',
                hint: 'Voice lab',
                icon: BookOpenCheck,
                iconBg: 'bg-indigo-500/15 text-indigo-300 border-indigo-500/30',
              },
              {
                id: 'interview' as const,
                title: 'Interview',
                hint: 'HR screen',
                icon: Briefcase,
                iconBg: 'bg-emerald-500/15 text-emerald-300 border-emerald-500/30',
              },
              {
                id: 'writing' as const,
                title: 'Writing',
                hint: 'AI rubric',
                icon: PenTool,
                iconBg: 'bg-fuchsia-500/15 text-fuchsia-300 border-fuchsia-500/30',
              },
              {
                id: 'callcenter' as const,
                title: 'Call Shift',
                hint: 'Roleplay',
                icon: Headphones,
                iconBg: 'bg-teal-500/15 text-teal-300 border-teal-500/30',
              },
              {
                id: 'ielts' as const,
                title: 'IELTS',
                hint: 'Band 9',
                icon: Compass,
                iconBg: 'bg-amber-500/15 text-amber-300 border-amber-500/30',
              },
              {
                id: 'progress' as const,
                title: 'Progress',
                hint: 'Analytics',
                icon: BookOpen,
                iconBg: 'bg-slate-500/15 text-slate-300 border-slate-500/30',
              },
            ] as const
          ).map((studio) => {
            const Icon = studio.icon;
            return (
              <button
                key={studio.id}
                type="button"
                onClick={() => onNavigate(studio.id)}
                className="fluentra-tap rounded-2xl border border-slate-800/90 bg-[#0b1026] p-2 sm:p-2.5 text-center flex flex-col items-center gap-1.5 min-h-[76px] active:border-violet-500/50"
              >
                <span className={`w-8 h-8 rounded-xl border flex items-center justify-center ${studio.iconBg}`}>
                  <Icon className="w-4 h-4" />
                </span>
                <div className="min-w-0 w-full">
                  <p className="text-[11px] font-bold text-white truncate leading-tight">{studio.title}</p>
                  <p className="text-[9px] text-slate-400 truncate mt-0.5 leading-tight">{studio.hint}</p>
                </div>
              </button>
            );
          })}
        </div>
      </section>

      {/* Desktop Welcome Banner (Unchanged) */}
      <section className="hidden md:flex rounded-2xl border border-slate-800 bg-gradient-to-br from-[#0e1533] via-[#0b1026] to-[#131032] p-6 lg:p-8 flex-col lg:flex-row lg:items-center justify-between gap-6">
        <div className="min-w-0">
          <div className="flex items-center justify-between gap-2 mb-2">
            <p className="text-xs font-medium text-sky-300 tracking-wide">
              Level {profile?.cefrLevel || 'B1'} · Daily Goal {profile?.dailyGoalMinutes || 20} min
            </p>
            <button
              onClick={() => {
                setGoalDraft(profile?.dailyGoalMinutes ?? 20);
                setLevelDraft(profile?.cefrLevel ?? 'B1');
                setEditingGoal((prev) => !prev);
              }}
              aria-label="Adjust learning goal and CEFR level"
              className="lg:hidden min-w-[44px] min-h-[44px] flex items-center justify-center rounded-xl border border-slate-700/80 text-slate-300 active:bg-white/10 transition-colors shrink-0"
            >
              <Settings2 className="w-4 h-4" />
            </button>
          </div>
          <h2 className="font-display text-2xl lg:text-3xl font-bold text-white tracking-tight mb-2">
            Welcome back, {profile?.displayName?.split(' ')[0] || 'Learner'}.
          </h2>
          <p className="text-sm text-slate-300 max-w-xl leading-relaxed">
            {routine.coachHeadline}
          </p>
        </div>

        <div className="flex flex-row flex-wrap items-center gap-2.5 shrink-0">
          <button
            onClick={() =>
              routine.nextStep
                ? handleLaunchStep(routine.nextStep)
                : onStartLesson
                  ? onStartLesson(recommendedLesson.id)
                  : onNavigate('lessons')
            }
            className="fluentra-tap inline-flex items-center justify-center gap-2 px-5 py-2.5 min-h-[44px] rounded-xl bg-violet-600 hover:bg-violet-500 text-white text-sm font-semibold whitespace-nowrap shrink-0"
          >
            {routine.nextStep
              ? `Start ${routine.nextStep.phaseLabel}`
              : 'Continue Learning'}
            <ArrowRight className="w-4 h-4" />
          </button>
          <div className="flex items-center gap-2 flex-wrap">
            <button
              onClick={() => onNavigate('fluentrax')}
              className="fluentra-tap inline-flex items-center justify-center gap-2 px-3.5 py-2.5 min-h-[44px] rounded-xl bg-[#080d20]/90 border border-sky-500/35 hover:border-sky-400/70 text-slate-100 hover:text-white text-sm font-semibold whitespace-nowrap shrink-0"
            >
              <NotebookPen className="w-4 h-4 text-sky-300 shrink-0" />
              <span>FluentraX</span>
            </button>
            <button
              onClick={() => onNavigate('coach')}
              className="fluentra-tap inline-flex items-center justify-center gap-2 px-3.5 py-2.5 min-h-[44px] rounded-xl bg-[#080d20]/80 border border-slate-700/80 hover:border-slate-500 text-slate-200 hover:text-white text-sm font-semibold whitespace-nowrap shrink-0"
            >
              <Mic className="w-4 h-4 text-sky-300 shrink-0" />
              <span>AI Coach</span>
            </button>
            <button
              onClick={() => onNavigate('reading')}
              className="fluentra-tap inline-flex items-center justify-center gap-2 px-3.5 py-2.5 min-h-[44px] rounded-xl bg-[#080d20]/80 border border-slate-700/80 hover:border-violet-500/60 text-slate-200 hover:text-white text-sm font-semibold whitespace-nowrap shrink-0"
            >
              <BookOpenCheck className="w-4 h-4 text-violet-300 shrink-0" />
              <span>Reading Lab</span>
            </button>
            <button
              onClick={() => onNavigate('interview')}
              className="fluentra-tap inline-flex items-center justify-center gap-2 px-3.5 py-2.5 min-h-[44px] rounded-xl bg-[#080d20]/80 border border-slate-700/80 hover:border-emerald-500/60 text-slate-200 hover:text-white text-sm font-semibold whitespace-nowrap shrink-0"
            >
              <Briefcase className="w-4 h-4 text-emerald-300 shrink-0" />
              <span>Job Interview</span>
            </button>
            <button
              onClick={() => onNavigate('callcenter')}
              className="fluentra-tap inline-flex items-center justify-center gap-2 px-3.5 py-2.5 min-h-[44px] rounded-xl bg-[#080d20]/80 border border-slate-700/80 hover:border-slate-500 text-slate-200 hover:text-white text-sm font-semibold whitespace-nowrap shrink-0"
            >
              <Headphones className="w-4 h-4 text-emerald-300 shrink-0" />
              <span>Call Center</span>
            </button>
            <button
              onClick={() => onNavigate('writing')}
              className="fluentra-tap inline-flex items-center justify-center gap-2 px-3.5 py-2.5 min-h-[44px] rounded-xl bg-[#080d20]/80 border border-slate-700/80 hover:border-fuchsia-500/60 text-slate-200 hover:text-white text-sm font-semibold whitespace-nowrap shrink-0"
            >
              <PenTool className="w-4 h-4 text-fuchsia-300 shrink-0" />
              <span>Writing</span>
            </button>
            <button
              onClick={() => onNavigate('ielts')}
              className="fluentra-tap inline-flex items-center justify-center gap-2 px-3.5 py-2.5 min-h-[44px] rounded-xl bg-[#080d20]/80 border border-slate-700/80 hover:border-slate-500 text-slate-200 hover:text-white text-sm font-semibold whitespace-nowrap shrink-0"
            >
              <Compass className="w-4 h-4 text-amber-300 shrink-0" />
              <span>IELTS</span>
            </button>
            <button
              onClick={() => onNavigate('progress')}
              className="fluentra-tap inline-flex items-center justify-center gap-2 px-3.5 py-2.5 min-h-[44px] rounded-xl bg-[#080d20]/80 border border-slate-700/80 hover:border-slate-500 text-slate-200 hover:text-white text-sm font-semibold whitespace-nowrap shrink-0"
            >
              <Award className="w-4 h-4 text-sky-300 shrink-0" />
              <span>Progress</span>
            </button>
            <button
              onClick={() => {
                setGoalDraft(profile?.dailyGoalMinutes ?? 20);
                setLevelDraft(profile?.cefrLevel ?? 'B1');
                setEditingGoal((prev) => !prev);
              }}
              aria-label="Adjust learning goal and CEFR level"
              className="fluentra-tap hidden lg:inline-flex min-w-[44px] min-h-[44px] items-center justify-center rounded-xl border border-slate-700 text-slate-300 hover:text-white hover:border-slate-500 shrink-0"
            >
              <Settings2 className="w-4 h-4" />
            </button>
          </div>
        </div>
      </section>

      {/* Inline Goal / CEFR Editor */}
      {editingGoal && (
        <section className="rounded-xl border border-violet-500/40 bg-[#0d132c] p-4 sm:p-5 grid grid-cols-1 sm:flex sm:flex-wrap sm:items-end gap-3 sm:gap-4">
          <div className="min-w-0">
            <label className="block text-xs text-slate-400 mb-1.5">Current CEFR Level</label>
            <select
              value={levelDraft}
              onChange={(e) => setLevelDraft(e.target.value as CefrLevel)}
              className="w-full sm:w-auto px-3.5 py-2.5 min-h-[44px] rounded-lg bg-[#080d20] border border-slate-700 text-sm text-white focus:outline-none focus:border-violet-500"
            >
              {CEFR_LEVELS.map((l) => (
                <option key={l.code} value={l.code}>
                  {l.code} — {l.name}
                </option>
              ))}
            </select>
          </div>
          <div>
            <label className="block text-xs text-slate-400 mb-1.5">Daily Goal (minutes)</label>
            <input
              type="number"
              min={5}
              max={180}
              value={goalDraft}
              onChange={(e) => setGoalDraft(Number(e.target.value))}
              className="w-full sm:w-28 px-3.5 py-2.5 min-h-[44px] rounded-lg bg-[#080d20] border border-slate-700 text-sm text-white tabular-nums focus:outline-none focus:border-violet-500"
            />
          </div>
          <div className="flex items-center gap-2 pt-1 sm:pt-0">
            <button
              onClick={() => void handleSaveGoal()}
              disabled={savingGoal}
              className="flex-1 sm:flex-initial px-4 py-2.5 min-h-[44px] rounded-lg bg-violet-600 hover:bg-violet-500 text-white text-xs font-semibold transition-colors"
            >
              {savingGoal ? 'Saving...' : 'Save Preferences'}
            </button>
            <button
              onClick={() => setEditingGoal(false)}
              className="px-3 py-2.5 min-h-[44px] text-xs text-slate-400 hover:text-white"
            >
              Cancel
            </button>
          </div>
        </section>
      )}

      {/* Key KPI Strip */}
      <section className="grid grid-cols-2 lg:grid-cols-4 gap-3 sm:gap-4">
        <div className="rounded-xl border border-slate-800 bg-[#0b1026] p-3.5 sm:p-5">
          <p className="text-[11px] sm:text-xs text-slate-400 mb-1.5 sm:mb-2">Overall Progress</p>
          <p className="font-display text-xl sm:text-2xl font-bold text-white tabular-nums">{overallPct}%</p>
          <div className="mt-2.5 sm:mt-3 h-1.5 rounded-full bg-slate-800 overflow-hidden">
            <div className="h-full bg-violet-500 rounded-full" style={{ width: `${overallPct}%` }} />
          </div>
        </div>

        <div className="rounded-xl border border-slate-800 bg-[#0b1026] p-3.5 sm:p-5">
          <p className="text-[11px] sm:text-xs text-slate-400 mb-1.5 sm:mb-2 flex items-center gap-1.5">
            <Flame className="w-3.5 h-3.5 text-amber-400 shrink-0" />
            <span className="truncate">Learning Streak</span>
          </p>
          <p className="font-display text-xl sm:text-2xl font-bold text-white tabular-nums">
            {profile?.streakDays ?? 1} <span className="text-xs sm:text-sm font-normal text-slate-400">days</span>
          </p>
          <p className="text-[11px] sm:text-xs text-slate-500 mt-1.5 sm:mt-2 truncate">Keep practicing daily</p>
        </div>

        <div className="rounded-xl border border-slate-800 bg-[#0b1026] p-3.5 sm:p-5">
          <p className="text-[11px] sm:text-xs text-slate-400 mb-1.5 sm:mb-2 flex items-center gap-1.5">
            <BookOpen className="w-3.5 h-3.5 text-sky-400 shrink-0" />
            <span className="truncate">Lessons Done</span>
          </p>
          <p className="font-display text-xl sm:text-2xl font-bold text-white tabular-nums">
            {completedCount} <span className="text-xs sm:text-sm font-normal text-slate-400">/ {totalCurriculum}</span>
          </p>
          <p className="text-[11px] sm:text-xs text-slate-500 mt-1.5 sm:mt-2 truncate">Core CEFR catalog</p>
        </div>

        <div className="rounded-xl border border-slate-800 bg-[#0b1026] p-3.5 sm:p-5">
          <p className="text-[11px] sm:text-xs text-slate-400 mb-1.5 sm:mb-2 flex items-center gap-1.5">
            <Award className="w-3.5 h-3.5 text-violet-400 shrink-0" />
            <span className="truncate">Total XP Earned</span>
          </p>
          <p className="font-display text-xl sm:text-2xl font-bold text-white tabular-nums">
            {profile?.xp ?? 0}
          </p>
          <p className="text-[11px] sm:text-xs text-slate-500 mt-1.5 sm:mt-2 truncate">
            {profile?.speakingSessionsCount ?? 0} speaking sessions
          </p>
        </div>
      </section>

      {/* Mobile Progressive Disclosure Tabs (Desktop shows all sections simultaneously) */}
      <div className="lg:hidden grid grid-cols-3 gap-1 p-1 rounded-xl bg-[#0b1026] border border-slate-800">
        {(
          [
            ['focus', "Today's Focus"],
            ['skills', 'Skills'],
            ['activity', 'Recent'],
          ] as const
        ).map(([id, label]) => (
          <button
            key={id}
            type="button"
            onClick={() => setMobileTab(id)}
            className={`fluentra-tap min-h-[44px] px-2 rounded-lg text-xs font-semibold whitespace-nowrap ${
              mobileTab === id
                ? 'bg-violet-600 text-white'
                : 'text-slate-400 active:text-white'
            }`}
          >
            {label}
          </button>
        ))}
      </div>

      {/* Main Content Split */}
      <section className="grid lg:grid-cols-12 gap-4 sm:gap-6">
        {/* Skill Breakdown Chart */}
        <div
          className={`lg:col-span-7 rounded-2xl border border-slate-800 bg-[#0b1026] p-4 sm:p-6 ${
            mobileTab === 'skills' ? 'block fluentra-view-enter' : 'hidden lg:block'
          }`}
        >
          <div className="flex items-center justify-between mb-6">
            <div>
              <h3 className="font-display text-lg font-bold text-white">Skill Breakdown</h3>
              <p className="text-xs text-slate-400 mt-0.5">Live accuracy recorded from quizzes, speaking &amp; writing</p>
            </div>
            <button
              onClick={() => onNavigate('progress')}
              className="text-xs font-medium text-sky-300 hover:text-white transition-colors whitespace-nowrap"
            >
              Full analytics
            </button>
          </div>

          {hasSkillData ? (
            <>
              {/* Mobile-only Precision Horizontal Skill Bars (prevents Recharts X-axis overlap on narrow phones) */}
              <div className="sm:hidden space-y-3.5">
                {skillData.map((item) => (
                  <div key={item.skill} className="space-y-1.5">
                    <div className="flex items-center justify-between text-xs">
                      <span className="font-medium text-slate-200">{item.skill}</span>
                      <span className="font-mono font-bold text-sky-300 tabular-nums">{item.score}%</span>
                    </div>
                    <div className="h-2 rounded-full bg-slate-800/90 overflow-hidden">
                      <div
                        className="h-full rounded-full bg-gradient-to-r from-violet-500 to-sky-400 transition-all duration-500"
                        style={{ width: `${Math.max(4, item.score)}%` }}
                      />
                    </div>
                  </div>
                ))}
              </div>

              {/* Tablet/Desktop Recharts BarChart (Unchanged) */}
              <div className="hidden sm:block h-60">
                <ResponsiveContainer width="100%" height="100%">
                  <BarChart data={skillData} margin={{ top: 8, right: 12, left: -18, bottom: 0 }}>
                    <XAxis dataKey="skill" stroke="#64748b" fontSize={12} tickLine={false} axisLine={false} />
                    <YAxis domain={[0, 100]} stroke="#64748b" fontSize={12} tickLine={false} axisLine={false} />
                    <Tooltip
                      cursor={{ fill: 'rgba(148,163,184,0.06)' }}
                      contentStyle={{
                        backgroundColor: '#0c1229',
                        border: '1px solid rgba(148,163,184,0.2)',
                        borderRadius: '8px',
                        fontSize: '12px',
                      }}
                    />
                    <Bar dataKey="score" fill="#7c3aed" radius={[6, 6, 0, 0]} maxBarSize={52} />
                  </BarChart>
                </ResponsiveContainer>
              </div>
            </>
          ) : (
            <div className="h-48 sm:h-60 rounded-xl border border-dashed border-slate-800 flex flex-col items-center justify-center text-center p-5 sm:p-6">
              <PenTool className="w-7 h-7 text-slate-600 mb-3" />
              <p className="text-sm font-medium text-slate-300">No skill scores logged yet</p>
              <p className="text-xs text-slate-500 mt-1 max-w-sm">
                Complete your first lesson quiz, AI speaking session, or writing review to populate your personal skill chart.
              </p>
            </div>
          )}
        </div>

        {/* Guided Daily Routine */}
        <div
          className={`lg:col-span-5 rounded-2xl border border-slate-800 bg-[#0b1026] p-4 sm:p-6 ${
            mobileTab === 'focus' ? 'block fluentra-view-enter' : 'hidden lg:block'
          }`}
        >
          <div className="flex items-start justify-between gap-3 mb-3">
            <div>
              <h3 className="font-display text-lg font-bold text-white">Guided Daily Routine</h3>
              <p className="text-xs text-slate-400 mt-0.5">
                {routine.hasRecordedScores
                  ? `Focus skill: ${routine.weakestSkillLabel} (${routine.weakestSkillScore}%)`
                  : 'Baseline routine · adapts after your first scores'}
              </p>
            </div>
            <span className="font-mono text-xs font-semibold text-sky-300 tabular-nums shrink-0">
              {routine.completedMinutesToday}/{routine.goalMinutes} min
            </span>
          </div>

          <div className="h-2 rounded-full bg-slate-800 overflow-hidden mb-4">
            <div
              className="h-full rounded-full bg-gradient-to-r from-violet-500 to-sky-400 transition-all duration-500"
              style={{ width: `${routine.goalProgressPct}%` }}
            />
          </div>

          <div className="divide-y divide-slate-800/80">
            {routine.steps.map((step) => (
              <div
                key={step.id}
                className="flex items-center justify-between gap-3 py-3 first:pt-1"
              >
                <div className="flex items-start gap-3 min-w-0">
                  <CheckCircle2
                    className={`w-4 h-4 shrink-0 mt-0.5 ${
                      step.done ? 'text-emerald-400' : 'text-slate-600'
                    }`}
                  />
                  <div className="min-w-0">
                    <p
                      className={`text-sm font-medium truncate ${
                        step.done ? 'text-slate-400 line-through' : 'text-white'
                      }`}
                    >
                      {step.order}. {step.title}
                    </p>
                    <p className="text-xs text-slate-400 truncate mt-0.5">
                      {step.phaseLabel} · {step.estimatedMinutes} min · +{step.xpReward} XP
                    </p>
                  </div>
                </div>
                {!step.done && (
                  <button
                    type="button"
                    onClick={() => handleLaunchStep(step)}
                    className="fluentra-tap min-h-[44px] px-3 sm:px-4 py-1.5 rounded-xl bg-white/5 hover:bg-violet-600 text-xs font-semibold text-white whitespace-nowrap shrink-0"
                  >
                    {step.ctaLabel}
                  </button>
                )}
              </div>
            ))}
          </div>

          <div className="mt-5 pt-4 border-t border-slate-800">
            <p className="text-xs font-medium text-slate-400 mb-3">Milestones</p>
            <div className="grid grid-cols-2 gap-2.5 text-xs">
              {achievements.map((a) => (
                <div
                  key={a.label}
                  className={`px-3 py-2 rounded-lg border ${
                    a.unlocked
                      ? 'border-violet-500/40 bg-violet-500/10 text-violet-200'
                      : 'border-slate-800 text-slate-500'
                  }`}
                >
                  {a.label}
                </div>
              ))}
            </div>
          </div>
        </div>
      </section>

      {/* Saved PDF Scorecards Strip */}
      {recentScorecards.length > 0 && (
        <section
          className={`rounded-2xl border border-slate-800 bg-[#0b1026] p-4 sm:p-6 ${
            mobileTab === 'activity' ? 'block fluentra-view-enter' : 'hidden lg:block'
          }`}
        >
          <div className="flex items-center justify-between gap-4 mb-4">
            <div>
              <h3 className="font-display text-lg font-bold text-white flex items-center gap-2">
                <FileText className="w-4 h-4 text-sky-300" />
                Recent Session Scorecards
              </h3>
              <p className="text-xs text-slate-400">Instant PDF export from your latest evaluated sessions</p>
            </div>
          </div>
          <div className="divide-y divide-slate-800/80">
            {recentScorecards.map((sc) => (
              <div key={sc.id} className="py-3 flex items-center justify-between gap-4 text-sm">
                <div className="min-w-0">
                  <p className="text-white font-medium truncate">{sc.title}</p>
                  <p className="text-xs text-slate-400 tabular-nums">
                    {sc.overallScoreLabel} · CEFR {sc.cefrLevel} · {sc.isPublic ? 'Public link active' : 'Private'}
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => downloadScorecardPdf(sc)}
                  className="fluentra-tap inline-flex items-center gap-1.5 min-h-[44px] px-4 py-1.5 rounded-xl border border-slate-700 hover:border-sky-500/60 text-xs font-medium text-slate-200 hover:text-white whitespace-nowrap shrink-0"
                >
                  <Download className="w-3.5 h-3.5 text-sky-300" />
                  PDF
                </button>
              </div>
            ))}
          </div>
        </section>
      )}

      {/* Enrolled Courses Strip */}
      {enrollments.length > 0 && (
        <section
          className={`rounded-2xl border border-slate-800 bg-[#0b1026] p-4 sm:p-6 ${
            mobileTab === 'skills' ? 'block' : 'hidden lg:block'
          }`}
        >
          <div className="flex items-center justify-between gap-4 mb-4">
            <div>
              <h3 className="font-display text-lg font-bold text-white">Enrolled Courses</h3>
              <p className="text-xs text-slate-400">Your active instructor-guided cohorts</p>
            </div>
            <button
              onClick={() => onNavigate('lessons')}
              className="text-xs font-medium text-sky-300 hover:text-white transition-colors"
            >
              Browse courses
            </button>
          </div>
          <div className="grid sm:grid-cols-2 lg:grid-cols-3 gap-4">
            {enrollments.slice(0, 6).map((en) => (
              <div
                key={en.id}
                className="rounded-xl border border-slate-800 bg-[#080d20] p-4 flex flex-col justify-between gap-3"
              >
                <div>
                  <p className="text-xs text-violet-300 font-medium mb-1">
                    Teacher: {en.teacherName}
                  </p>
                  <p className="text-sm font-semibold text-white truncate">{en.courseTitle}</p>
                </div>
                <div>
                  <div className="flex items-center justify-between text-xs text-slate-400 mb-1.5 tabular-nums">
                    <span className="capitalize">{en.status}</span>
                    <span>{Math.round(en.progressPercent)}%</span>
                  </div>
                  <div className="h-1.5 rounded-full bg-slate-800 overflow-hidden">
                    <div
                      className="h-full bg-sky-400 rounded-full"
                      style={{ width: `${Math.min(100, Math.round(en.progressPercent))}%` }}
                    />
                  </div>
                </div>
              </div>
            ))}
          </div>
        </section>
      )}

      {/* Recent Activities */}
      <section
        className={`rounded-2xl border border-slate-800 bg-[#0b1026] p-4 sm:p-6 ${
          mobileTab === 'activity' ? 'block' : 'hidden lg:block'
        }`}
      >
        <div className="flex items-center justify-between gap-4 mb-4">
          <h3 className="font-display text-lg font-bold text-white">Recent Activity</h3>
          {hasMoreActivities && (
            <button
              onClick={() => void handleLoadMoreActivities()}
              disabled={loadingMoreActivities}
              className="px-3 py-1.5 rounded-lg border border-slate-700 hover:border-violet-500/60 text-xs font-medium text-slate-300 hover:text-white transition-colors disabled:opacity-50"
            >
              {loadingMoreActivities ? 'Loading...' : 'Load More'}
            </button>
          )}
        </div>
        {loading ? (
          <div className="space-y-3">
            {[1, 2, 3].map((n) => (
              <div key={n} className="h-10 rounded-lg bg-slate-800/40 animate-pulse" />
            ))}
          </div>
        ) : activities.length === 0 ? (
          <p className="text-sm text-slate-400 py-4">
            Your completed lessons, speaking sessions, and writing evaluations will appear here.
          </p>
        ) : (
          <div className="divide-y divide-slate-800/80">
            {activities.map((item) => (
              <div key={item.id} className="py-3 flex items-center justify-between gap-4 text-sm">
                <div className="min-w-0">
                  <p className="text-white font-medium truncate">{item.title}</p>
                  <p className="text-xs text-slate-500 capitalize">
                    {item.type}
                    {typeof item.score === 'number' ? ` · ${Math.round(item.score)}% score` : ''}
                  </p>
                </div>
                <span className="font-mono text-xs text-sky-300 tabular-nums whitespace-nowrap">
                  +{item.xpEarned} XP
                </span>
              </div>
            ))}
          </div>
        )}
      </section>
    </div>
  );
}
