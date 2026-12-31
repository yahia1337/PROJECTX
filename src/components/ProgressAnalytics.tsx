import { useEffect, useState } from 'react';
import {
  PolarAngleAxis,
  PolarGrid,
  Radar,
  RadarChart,
  ResponsiveContainer,
  Tooltip,
  BarChart,
  Bar,
  XAxis,
  YAxis,
} from 'recharts';
import { DocumentData, QueryDocumentSnapshot, where } from 'firebase/firestore';
import { useAuth } from './AuthContext';
import { fetchCollectionCount, fetchPaginatedDocs } from '../lib/firestoreCache';
import {
  LessonProgressRecord,
  SpeakingSessionRecord,
  WritingSubmissionRecord,
} from '../types/fluentra';

export function ProgressAnalytics() {
  const { user, profile } = useAuth();
  const [lessons, setLessons] = useState<LessonProgressRecord[]>([]);
  const [sessions, setSessions] = useState<SpeakingSessionRecord[]>([]);
  const [writings, setWritings] = useState<WritingSubmissionRecord[]>([]);
  const [sessionsCursor, setSessionsCursor] = useState<QueryDocumentSnapshot<DocumentData> | null>(null);
  const [hasMoreSessions, setHasMoreSessions] = useState(false);
  const [loadingMoreSessions, setLoadingMoreSessions] = useState(false);
  const [totalSessionsCount, setTotalSessionsCount] = useState(0);
  const [totalWritingsCount, setTotalWritingsCount] = useState(0);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    if (!user) return;
    let active = true;
    const load = async () => {
      setLoading(true);
      try {
        const [lpPage, spPage, wrPage, spCount, wrCount] = await Promise.all([
          fetchPaginatedDocs<LessonProgressRecord>({
            collectionPath: 'lessonProgress',
            constraints: [where('userId', '==', user.uid)],
            orderByField: 'updatedAt',
            orderDirection: 'desc',
            pageSize: 40,
            cacheKey: `progress:lessons:${user.uid}:p1`,
            ttlMs: 45_000,
            mapDoc: (d) => ({ id: d.id, ...(d.data() as Omit<LessonProgressRecord, 'id'>) }),
          }),
          fetchPaginatedDocs<SpeakingSessionRecord>({
            collectionPath: 'speakingSessions',
            constraints: [where('userId', '==', user.uid)],
            orderByField: 'createdAt',
            orderDirection: 'desc',
            pageSize: 15,
            cacheKey: `progress:sessions:${user.uid}:p1`,
            ttlMs: 45_000,
            mapDoc: (d) => ({ id: d.id, ...(d.data() as Omit<SpeakingSessionRecord, 'id'>) }),
          }),
          fetchPaginatedDocs<WritingSubmissionRecord>({
            collectionPath: 'writingSubmissions',
            constraints: [where('userId', '==', user.uid)],
            orderByField: 'createdAt',
            orderDirection: 'desc',
            pageSize: 20,
            cacheKey: `progress:writings:${user.uid}:p1`,
            ttlMs: 45_000,
            mapDoc: (d) => ({ id: d.id, ...(d.data() as Omit<WritingSubmissionRecord, 'id'>) }),
          }).catch(() => ({ items: [] as WritingSubmissionRecord[], hasMore: false, nextCursor: null, fromCache: false })),
          fetchCollectionCount(`count:sessions:${user.uid}`, 'speakingSessions', [where('userId', '==', user.uid)]),
          fetchCollectionCount(`count:writings:${user.uid}`, 'writingSubmissions', [where('userId', '==', user.uid)]),
        ]);
        if (!active) return;
        setLessons(lpPage.items);
        setSessions(spPage.items);
        setWritings(wrPage.items);
        setSessionsCursor(spPage.nextCursor);
        setHasMoreSessions(spPage.hasMore);
        setTotalSessionsCount(Math.max(spCount, spPage.items.length));
        setTotalWritingsCount(Math.max(wrCount, wrPage.items.length));
      } catch (err) {
        console.error('Progress load error:', err);
      } finally {
        if (active) setLoading(false);
      }
    };
    void load();
    return () => {
      active = false;
    };
  }, [user]);

  const handleLoadMoreSessions = async () => {
    if (!user || !sessionsCursor || loadingMoreSessions) return;
    setLoadingMoreSessions(true);
    try {
      const next = await fetchPaginatedDocs<SpeakingSessionRecord>({
        collectionPath: 'speakingSessions',
        constraints: [where('userId', '==', user.uid)],
        orderByField: 'createdAt',
        orderDirection: 'desc',
        pageSize: 15,
        cursor: sessionsCursor,
        mapDoc: (d) => ({ id: d.id, ...(d.data() as Omit<SpeakingSessionRecord, 'id'>) }),
      });
      setSessions((prev) => [...prev, ...next.items]);
      setSessionsCursor(next.nextCursor);
      setHasMoreSessions(next.hasMore);
    } finally {
      setLoadingMoreSessions(false);
    }
  };

  // Only include genuinely completed / evaluated speaking sessions in score averages
  const completedSessions = sessions.filter((s) => s.status === 'completed' || s.overallScore > 0);
  const completedLessons = lessons.filter((l) => l.status === 'completed' && Number.isFinite(l.quizScore));
  const gradedWritings = writings.filter((w) => {
    const score = w.teacherGrade ?? w.aiScore;
    return typeof score === 'number' && Number.isFinite(score) && score > 0;
  });

  const avgField = (key: 'pronunciationScore' | 'fluencyScore' | 'vocabularyScore' | 'comprehensionScore' | 'grammarAccuracy') => {
    const valid = completedSessions.filter((s) => typeof s[key] === 'number' && (s[key] ?? 0) > 0);
    if (valid.length === 0) return 0;
    return Math.round(valid.reduce((sum, s) => sum + (s[key] || 0), 0) / valid.length);
  };

  const writingAvg =
    gradedWritings.length > 0
      ? Math.round(
          gradedWritings.reduce((sum, w) => sum + (w.teacherGrade ?? w.aiScore ?? 0), 0) /
            gradedWritings.length
        )
      : Math.round(profile?.writingScore ?? 0);

  const trueQuizAvg =
    completedLessons.length > 0
      ? Math.round(
          completedLessons.reduce((sum, l) => sum + l.quizScore, 0) / completedLessons.length
        )
      : Math.round(profile?.avgQuizScore ?? 0);

  // Use true averages from loaded session logs first; fall back to profile only when no logs loaded
  const hasLoadedSessions = completedSessions.length > 0;
  const radarData = [
    { subject: 'Pronunciation', score: hasLoadedSessions ? avgField('pronunciationScore') : Math.round(profile?.pronunciationScore ?? 0) },
    { subject: 'Fluency', score: hasLoadedSessions ? avgField('fluencyScore') : Math.round(profile?.fluencyScore ?? 0) },
    { subject: 'Grammar', score: hasLoadedSessions ? avgField('grammarAccuracy') : Math.round(profile?.grammarAccuracy ?? 0) },
    { subject: 'Vocabulary', score: hasLoadedSessions ? avgField('vocabularyScore') : Math.round(profile?.vocabularyScore ?? 0) },
    { subject: 'Comprehension', score: hasLoadedSessions ? avgField('comprehensionScore') : Math.round(profile?.comprehensionScore ?? 0) },
    { subject: 'Writing', score: writingAvg },
  ];
  const hasMeasuredRadar = radarData.some((d) => d.score > 0);

  // Chronological order (oldest -> newest) so the trend reads naturally left-to-right
  const quizBars = [...completedLessons]
    .slice(0, 8)
    .reverse()
    .map((l) => ({
      title: l.lessonTitle.length > 16 ? `${l.lessonTitle.slice(0, 15)}…` : l.lessonTitle,
      score: Math.round(l.quizScore),
    }));

  const displayedSessionsCount =
    completedSessions.length > 0
      ? Math.max(completedSessions.length, profile?.speakingSessionsCount ?? 0)
      : totalSessionsCount > 0 && sessions.length === 0
        ? totalSessionsCount
        : 0;

  return (
    <div className="space-y-8">
      {/* Summary Metrics */}
      <section className="grid grid-cols-2 lg:grid-cols-4 gap-3 sm:gap-4">
        <div className="rounded-xl border border-slate-800 bg-[#0b1026] p-4 sm:p-5">
          <p className="text-xs text-slate-400 mb-1">Vocabulary Learned</p>
          <p className="font-display text-xl sm:text-2xl font-bold text-white tabular-nums">
            {profile?.vocabularyLearnedCount ?? 0}
          </p>
        </div>
        <div className="rounded-xl border border-slate-800 bg-[#0b1026] p-4 sm:p-5">
          <p className="text-xs text-slate-400 mb-1">Speaking Sessions</p>
          <p className="font-display text-xl sm:text-2xl font-bold text-white tabular-nums">{displayedSessionsCount}</p>
        </div>
        <div className="rounded-xl border border-slate-800 bg-[#0b1026] p-4 sm:p-5">
          <p className="text-xs text-slate-400 mb-1">Writing Submissions</p>
          <p className="font-display text-xl sm:text-2xl font-bold text-white tabular-nums">{totalWritingsCount}</p>
        </div>
        <div className="rounded-xl border border-slate-800 bg-[#0b1026] p-4 sm:p-5">
          <p className="text-xs text-slate-400 mb-1">Average Quiz Score</p>
          <p className="font-display text-xl sm:text-2xl font-bold text-sky-300 tabular-nums">
            {completedLessons.length > 0 || (profile?.completedLessonsCount ?? 0) > 0 ? `${trueQuizAvg}%` : '—'}
          </p>
        </div>
      </section>

      <section className="grid lg:grid-cols-12 gap-5 sm:gap-6">
        <div className="lg:col-span-5 rounded-2xl border border-slate-800 bg-[#0b1026] p-4 sm:p-6">
          <h3 className="font-display text-lg font-bold text-white mb-1">Competency Radar</h3>
          <p className="text-xs text-slate-400 mb-4">
            Measured averages across completed speaking sessions &amp; graded writing
          </p>
          {!hasMeasuredRadar ? (
            <div className="h-60 sm:h-72 rounded-xl border border-dashed border-slate-800 flex items-center justify-center text-center px-6 text-sm text-slate-400">
              {loading
                ? 'Loading measured competency scores...'
                : 'Complete a speaking session or writing review to see your measured skill breakdown.'}
            </div>
          ) : (
            <div className="h-60 sm:h-72">
              <ResponsiveContainer width="100%" height="100%">
                <RadarChart data={radarData} outerRadius="64%" margin={{ top: 8, right: 24, bottom: 8, left: 24 }}>
                  <PolarGrid stroke="#1e293b" />
                  <PolarAngleAxis dataKey="subject" tick={{ fill: '#94a3b8', fontSize: 10 }} />
                  <Tooltip
                    contentStyle={{
                      backgroundColor: '#0c1229',
                      border: '1px solid rgba(148,163,184,0.2)',
                      borderRadius: '8px',
                      fontSize: '12px',
                    }}
                  />
                  <Radar name="Score" dataKey="score" stroke="#8b5cf6" fill="#7c3aed" fillOpacity={0.35} />
                </RadarChart>
              </ResponsiveContainer>
            </div>
          )}
        </div>

        <div className="lg:col-span-7 rounded-2xl border border-slate-800 bg-[#0b1026] p-4 sm:p-6">
          <h3 className="font-display text-lg font-bold text-white mb-1">Quiz Score History</h3>
          <p className="text-xs text-slate-400 mb-4">Completed lessons and comprehension scores (oldest to newest)</p>
          {quizBars.length === 0 ? (
            <div className="h-60 sm:h-72 rounded-xl border border-dashed border-slate-800 flex items-center justify-center text-sm text-slate-400">
              {loading ? 'Loading analytics...' : 'Complete lessons to view quiz score trends.'}
            </div>
          ) : (
            <>
              {/* Mobile-first legible score bars (avoids rotated X-axis crowding on narrow viewports) */}
              <div className="sm:hidden space-y-3">
                {quizBars.slice(-6).map((q, idx) => (
                  <div key={`${q.title}-${idx}`} className="space-y-1.5">
                    <div className="flex items-center justify-between gap-2 text-xs">
                      <span className="text-slate-200 font-medium truncate">{q.title}</span>
                      <span className="font-mono font-bold text-sky-300 tabular-nums shrink-0">{q.score}%</span>
                    </div>
                    <div className="h-2 rounded-full bg-slate-800/90 overflow-hidden">
                      <div
                        className="h-full rounded-full bg-gradient-to-r from-sky-400 to-violet-400 transition-all duration-500"
                        style={{ width: `${Math.max(4, q.score)}%` }}
                      />
                    </div>
                  </div>
                ))}
              </div>

              <div className="hidden sm:block h-72">
                <ResponsiveContainer width="100%" height="100%">
                  <BarChart data={quizBars} margin={{ top: 10, right: 10, left: -18, bottom: 20 }}>
                    <XAxis dataKey="title" stroke="#64748b" fontSize={11} angle={-15} textAnchor="end" interval={0} />
                    <YAxis domain={[0, 100]} stroke="#64748b" fontSize={11} />
                    <Tooltip
                      contentStyle={{
                        backgroundColor: '#0c1229',
                        border: '1px solid rgba(148,163,184,0.2)',
                        borderRadius: '8px',
                        fontSize: '12px',
                      }}
                    />
                    <Bar dataKey="score" fill="#60a5fa" radius={[6, 6, 0, 0]} maxBarSize={44} />
                  </BarChart>
                </ResponsiveContainer>
              </div>
            </>
          )}
        </div>
      </section>

      {/* Speaking Sessions Log */}
      <section className="rounded-2xl border border-slate-800 bg-[#0b1026] p-4 sm:p-6">
        <div className="flex items-center justify-between gap-4 mb-4">
          <h3 className="font-display text-lg font-bold text-white">Speaking Sessions Archive</h3>
          {hasMoreSessions && (
            <button
              onClick={() => void handleLoadMoreSessions()}
              disabled={loadingMoreSessions}
              className="px-3.5 py-2 min-h-[38px] rounded-lg border border-slate-700 hover:border-violet-500/60 text-xs font-medium text-slate-300 hover:text-white transition-colors disabled:opacity-50"
            >
              {loadingMoreSessions ? 'Loading...' : 'Load More'}
            </button>
          )}
        </div>
        {sessions.length === 0 ? (
          <p className="text-sm text-slate-400">No speaking sessions completed yet.</p>
        ) : (
          <>
            {/* Mobile Card List */}
            <div className="md:hidden space-y-3">
              {sessions.map((s) => {
                const isScored = s.status === 'completed' && s.overallScore > 0;
                return (
                  <div key={s.id} className="rounded-xl border border-slate-800 bg-[#080d20] p-4 space-y-2.5">
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0">
                        <p className="text-sm font-semibold text-white truncate">{s.scenarioTitle}</p>
                        <p className="text-xs text-slate-400 mt-0.5">
                          {s.coachName} · Level {s.cefrLevel} · {isScored ? 'Completed' : 'Incomplete'}
                        </p>
                      </div>
                      <span className="font-mono text-sm font-bold text-sky-300 shrink-0 tabular-nums">
                        {isScored ? `${Math.round(s.overallScore)}%` : '—'}
                      </span>
                    </div>
                    <div className="grid grid-cols-3 gap-2 pt-2 border-t border-slate-800/80 text-[11px]">
                      <div>
                        <span className="block text-slate-500">Pronun.</span>
                        <span className="font-mono text-slate-200 tabular-nums">
                          {isScored && s.pronunciationScore ? `${Math.round(s.pronunciationScore)}%` : '—'}
                        </span>
                      </div>
                      <div>
                        <span className="block text-slate-500">Fluency</span>
                        <span className="font-mono text-slate-200 tabular-nums">
                          {isScored && s.fluencyScore ? `${Math.round(s.fluencyScore)}%` : '—'}
                        </span>
                      </div>
                      <div>
                        <span className="block text-slate-500">Grammar</span>
                        <span className="font-mono text-slate-200 tabular-nums">
                          {isScored && s.grammarAccuracy ? `${Math.round(s.grammarAccuracy)}%` : '—'}
                        </span>
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>

            {/* Desktop Table (Unchanged) */}
            <div className="hidden md:block overflow-x-auto">
              <table className="w-full text-left text-sm">
                <thead>
                  <tr className="border-b border-slate-800 text-xs text-slate-400">
                    <th className="py-2.5 pr-4 font-medium">Scenario</th>
                    <th className="py-2.5 pr-4 font-medium">Teacher</th>
                    <th className="py-2.5 pr-4 font-medium">Level</th>
                    <th className="py-2.5 pr-4 font-medium">Pronun.</th>
                    <th className="py-2.5 pr-4 font-medium">Fluency</th>
                    <th className="py-2.5 pr-4 font-medium">Grammar</th>
                    <th className="py-2.5 pr-4 font-medium">Overall</th>
                    <th className="py-2.5 font-medium">Status</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-800/70">
                  {sessions.map((s) => {
                    const isScored = s.status === 'completed' && s.overallScore > 0;
                    return (
                      <tr key={s.id}>
                        <td className="py-3 pr-4 text-white font-medium">{s.scenarioTitle}</td>
                        <td className="py-3 pr-4 text-slate-300">{s.coachName}</td>
                        <td className="py-3 pr-4 text-slate-400">{s.cefrLevel}</td>
                        <td className="py-3 pr-4 text-slate-300 tabular-nums">
                          {isScored && s.pronunciationScore ? `${Math.round(s.pronunciationScore)}%` : '—'}
                        </td>
                        <td className="py-3 pr-4 text-slate-300 tabular-nums">
                          {isScored && s.fluencyScore ? `${Math.round(s.fluencyScore)}%` : '—'}
                        </td>
                        <td className="py-3 pr-4 text-slate-300 tabular-nums">
                          {isScored && s.grammarAccuracy ? `${Math.round(s.grammarAccuracy)}%` : '—'}
                        </td>
                        <td className="py-3 pr-4 text-sky-300 tabular-nums">
                          {isScored ? `${Math.round(s.overallScore)}%` : '—'}
                        </td>
                        <td className="py-3 text-xs capitalize text-slate-400">
                          {isScored ? 'completed' : 'incomplete'}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </>
        )}
      </section>
    </div>
  );
}
