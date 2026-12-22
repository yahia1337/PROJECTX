import { useEffect, useState } from 'react';
import {
  ArrowRight,
  Award,
  BookOpen,
  CheckCircle2,
  Compass,
  Flame,
  Mic,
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
import { fetchPaginatedDocs } from '../lib/firestoreCache';
import { todayDateString } from '../lib/firebase';
import {
  ActivityRecord,
  CEFR_LEVELS,
  CefrLevel,
  EnrollmentRecord,
  LessonProgressRecord,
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
  const [loading, setLoading] = useState(true);
  const [editingGoal, setEditingGoal] = useState(false);
  const [goalDraft, setGoalDraft] = useState(profile?.dailyGoalMinutes ?? 20);
  const [levelDraft, setLevelDraft] = useState<CefrLevel>(profile?.cefrLevel ?? 'B1');
  const [savingGoal, setSavingGoal] = useState(false);

  useEffect(() => {
    if (!user) return;
    let active = true;
    const load = async () => {
      setLoading(true);
      try {
        const [actPage, progPage, enrollPage] = await Promise.all([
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
        ]);
        if (!active) return;
        setActivities(actPage.items);
        setActCursor(actPage.nextCursor);
        setHasMoreActivities(actPage.hasMore);
        setProgressDocs(progPage.items);
        setEnrollments(enrollPage.items.filter((e) => e.status !== 'dropped'));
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
  const dailyChallenges = [
    {
      title: 'Practice live speaking (15 min goal)',
      xp: 40,
      done: profile?.speakingMinutesDate === today && (profile?.speakingMinutesToday ?? 0) > 0,
      action: () => onNavigate('coach'),
      cta: 'Speak',
    },
    {
      title: 'Finish one CEFR lesson quiz',
      xp: 60,
      done: completedCount >= 1,
      action: () => (onStartLesson ? onStartLesson(recommendedLesson.id) : onNavigate('lessons')),
      cta: 'Start',
    },
    {
      title: 'Draft a short writing reflection',
      xp: 50,
      done: (profile?.writingScore ?? 0) > 0,
      action: () => onNavigate('writing'),
      cta: 'Write',
    },
  ];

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
    <div className="space-y-8">
      {/* Welcome Banner */}
      <section className="rounded-2xl border border-slate-800 bg-gradient-to-br from-[#0e1533] via-[#0b1026] to-[#131032] p-6 lg:p-8 flex flex-col lg:flex-row lg:items-center justify-between gap-6">
        <div>
          <p className="text-xs font-medium text-sky-300 tracking-wide mb-2">
            Level {profile?.cefrLevel || 'B1'} · Daily Goal {profile?.dailyGoalMinutes || 20} min
          </p>
          <h2 className="font-display text-2xl lg:text-3xl font-bold text-white tracking-tight mb-2">
            Welcome back, {profile?.displayName?.split(' ')[0] || 'Learner'}.
          </h2>
          <p className="text-sm text-slate-300 max-w-xl leading-relaxed">
            Your next recommended step is <span className="text-white font-semibold">{recommendedLesson.title}</span> ({recommendedLesson.cefrLevel} · {recommendedLesson.category}).
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-3 shrink-0">
          <button
            onClick={() => (onStartLesson ? onStartLesson(recommendedLesson.id) : onNavigate('lessons'))}
            className="inline-flex items-center gap-2 px-5 py-2.5 rounded-lg bg-violet-600 hover:bg-violet-500 text-white text-sm font-semibold transition-colors whitespace-nowrap"
          >
            Continue Learning
            <ArrowRight className="w-4 h-4" />
          </button>
          <button
            onClick={() => onNavigate('coach')}
            className="inline-flex items-center gap-2 px-4 py-2.5 rounded-lg border border-slate-700 hover:border-slate-500 text-slate-200 hover:text-white text-sm font-semibold transition-colors whitespace-nowrap"
          >
            <Mic className="w-4 h-4 text-sky-300" />
            Speaking Coach
          </button>
          <button
            onClick={() => onNavigate('ielts')}
            className="inline-flex items-center gap-2 px-4 py-2.5 rounded-lg border border-violet-500/40 bg-violet-600/15 hover:bg-violet-600/25 text-violet-100 text-sm font-semibold transition-colors whitespace-nowrap"
          >
            <Compass className="w-4 h-4 text-violet-300" />
            IELTS Navigator
          </button>
          <button
            onClick={() => {
              setGoalDraft(profile?.dailyGoalMinutes ?? 20);
              setLevelDraft(profile?.cefrLevel ?? 'B1');
              setEditingGoal((prev) => !prev);
            }}
            aria-label="Adjust learning goal and CEFR level"
            className="p-2.5 rounded-lg border border-slate-700 text-slate-300 hover:text-white hover:border-slate-500 transition-colors"
          >
            <Settings2 className="w-4 h-4" />
          </button>
        </div>
      </section>

      {/* Inline Goal / CEFR Editor */}
      {editingGoal && (
        <section className="rounded-xl border border-violet-500/40 bg-[#0d132c] p-5 flex flex-wrap items-end gap-4">
          <div>
            <label className="block text-xs text-slate-400 mb-1.5">Current CEFR Level</label>
            <select
              value={levelDraft}
              onChange={(e) => setLevelDraft(e.target.value as CefrLevel)}
              className="px-3.5 py-2 rounded-lg bg-[#080d20] border border-slate-700 text-sm text-white focus:outline-none focus:border-violet-500"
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
              className="w-28 px-3.5 py-2 rounded-lg bg-[#080d20] border border-slate-700 text-sm text-white tabular-nums focus:outline-none focus:border-violet-500"
            />
          </div>
          <button
            onClick={() => void handleSaveGoal()}
            disabled={savingGoal}
            className="px-4 py-2 rounded-lg bg-violet-600 hover:bg-violet-500 text-white text-xs font-semibold transition-colors"
          >
            {savingGoal ? 'Saving...' : 'Save Preferences'}
          </button>
          <button
            onClick={() => setEditingGoal(false)}
            className="px-3 py-2 text-xs text-slate-400 hover:text-white"
          >
            Cancel
          </button>
        </section>
      )}

      {/* Key KPI Strip */}
      <section className="grid grid-cols-2 lg:grid-cols-4 gap-4">
        <div className="rounded-xl border border-slate-800 bg-[#0b1026] p-5">
          <p className="text-xs text-slate-400 mb-2">Overall Progress</p>
          <p className="font-display text-2xl font-bold text-white tabular-nums">{overallPct}%</p>
          <div className="mt-3 h-1.5 rounded-full bg-slate-800 overflow-hidden">
            <div className="h-full bg-violet-500 rounded-full" style={{ width: `${overallPct}%` }} />
          </div>
        </div>

        <div className="rounded-xl border border-slate-800 bg-[#0b1026] p-5">
          <p className="text-xs text-slate-400 mb-2 flex items-center gap-1.5">
            <Flame className="w-3.5 h-3.5 text-amber-400" />
            Learning Streak
          </p>
          <p className="font-display text-2xl font-bold text-white tabular-nums">
            {profile?.streakDays ?? 1} <span className="text-sm font-normal text-slate-400">days</span>
          </p>
          <p className="text-xs text-slate-500 mt-2">Keep practicing daily</p>
        </div>

        <div className="rounded-xl border border-slate-800 bg-[#0b1026] p-5">
          <p className="text-xs text-slate-400 mb-2 flex items-center gap-1.5">
            <BookOpen className="w-3.5 h-3.5 text-sky-400" />
            Lessons Completed
          </p>
          <p className="font-display text-2xl font-bold text-white tabular-nums">
            {completedCount} <span className="text-sm font-normal text-slate-400">/ {totalCurriculum}</span>
          </p>
          <p className="text-xs text-slate-500 mt-2">Core CEFR catalog</p>
        </div>

        <div className="rounded-xl border border-slate-800 bg-[#0b1026] p-5">
          <p className="text-xs text-slate-400 mb-2 flex items-center gap-1.5">
            <Award className="w-3.5 h-3.5 text-violet-400" />
            Total XP Earned
          </p>
          <p className="font-display text-2xl font-bold text-white tabular-nums">
            {profile?.xp ?? 0}
          </p>
          <p className="text-xs text-slate-500 mt-2">
            {profile?.speakingSessionsCount ?? 0} speaking sessions
          </p>
        </div>
      </section>

      {/* Main Content Split */}
      <section className="grid lg:grid-cols-12 gap-6">
        {/* Skill Breakdown Chart */}
        <div className="lg:col-span-7 rounded-2xl border border-slate-800 bg-[#0b1026] p-6">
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
            <div className="h-60">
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
          ) : (
            <div className="h-60 rounded-xl border border-dashed border-slate-800 flex flex-col items-center justify-center text-center p-6">
              <PenTool className="w-7 h-7 text-slate-600 mb-3" />
              <p className="text-sm font-medium text-slate-300">No skill scores logged yet</p>
              <p className="text-xs text-slate-500 mt-1 max-w-sm">
                Complete your first lesson quiz, AI speaking session, or writing review to populate your personal skill chart.
              </p>
            </div>
          )}
        </div>

        {/* Daily Challenges */}
        <div className="lg:col-span-5 rounded-2xl border border-slate-800 bg-[#0b1026] p-6">
          <h3 className="font-display text-lg font-bold text-white mb-1">Daily Challenges</h3>
          <p className="text-xs text-slate-400 mb-5">Small focused goals to keep fluency moving</p>

          <div className="space-y-3">
            {dailyChallenges.map((c) => (
              <div
                key={c.title}
                className="flex items-center justify-between gap-3 py-3 border-b border-slate-800/80 last:border-b-0"
              >
                <div className="flex items-start gap-3 min-w-0">
                  <CheckCircle2
                    className={`w-4 h-4 shrink-0 mt-0.5 ${c.done ? 'text-emerald-400' : 'text-slate-600'}`}
                  />
                  <div className="min-w-0">
                    <p className={`text-sm font-medium truncate ${c.done ? 'text-slate-400 line-through' : 'text-white'}`}>
                      {c.title}
                    </p>
                    <p className="text-xs text-slate-500 font-mono tabular-nums">+{c.xp} XP</p>
                  </div>
                </div>
                {!c.done && (
                  <button
                    onClick={c.action}
                    className="px-3 py-1.5 rounded-md bg-white/5 hover:bg-violet-600 text-xs font-medium text-white transition-colors whitespace-nowrap shrink-0"
                  >
                    {c.cta}
                  </button>
                )}
              </div>
            ))}
          </div>

          <div className="mt-6 pt-5 border-t border-slate-800">
            <p className="text-xs font-medium text-slate-400 mb-3">Achievements</p>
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

      {/* Enrolled Courses Strip */}
      {enrollments.length > 0 && (
        <section className="rounded-2xl border border-slate-800 bg-[#0b1026] p-6">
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
      <section className="rounded-2xl border border-slate-800 bg-[#0b1026] p-6">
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
