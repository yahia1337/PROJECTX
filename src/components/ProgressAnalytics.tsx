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
import { collection, getDocs, limit, query, where } from 'firebase/firestore';
import { useAuth } from './AuthContext';
import { db, handleFirestoreError, OperationType } from '../lib/firebase';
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
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    if (!user) return;
    let active = true;
    const load = async () => {
      setLoading(true);
      try {
        const [lpSnap, spSnap, wrSnap] = await Promise.all([
          getDocs(
            query(collection(db, 'lessonProgress'), where('userId', '==', user.uid), limit(50))
          ).catch((err) => handleFirestoreError(err, OperationType.LIST, 'lessonProgress')),
          getDocs(
            query(collection(db, 'speakingSessions'), where('userId', '==', user.uid), limit(30))
          ).catch((err) => handleFirestoreError(err, OperationType.LIST, 'speakingSessions')),
          getDocs(
            query(collection(db, 'writingSubmissions'), where('userId', '==', user.uid), limit(30))
          ).catch((err) => handleFirestoreError(err, OperationType.LIST, 'writingSubmissions')),
        ]);
        if (!active) return;
        setLessons(lpSnap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<LessonProgressRecord, 'id'>) })));
        setSessions(spSnap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<SpeakingSessionRecord, 'id'>) })));
        setWritings(wrSnap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<WritingSubmissionRecord, 'id'>) })));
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

  const speakingAvg =
    sessions.length > 0
      ? Math.round(sessions.reduce((sum, s) => sum + (s.overallScore || 0), 0) / sessions.length)
      : 0;

  const avgField = (key: 'pronunciationScore' | 'fluencyScore' | 'vocabularyScore' | 'comprehensionScore' | 'grammarAccuracy') => {
    const valid = sessions.filter((s) => typeof s[key] === 'number' && (s[key] ?? 0) > 0);
    if (valid.length === 0) return 0;
    return Math.round(valid.reduce((sum, s) => sum + (s[key] || 0), 0) / valid.length);
  };

  const radarData = [
    { subject: 'Pronunciation', score: Math.round(profile?.pronunciationScore || avgField('pronunciationScore')) },
    { subject: 'Fluency', score: Math.round(profile?.fluencyScore || avgField('fluencyScore')) },
    { subject: 'Grammar', score: Math.round(profile?.grammarAccuracy || avgField('grammarAccuracy')) },
    { subject: 'Vocabulary', score: Math.round(profile?.vocabularyScore || avgField('vocabularyScore')) },
    { subject: 'Comprehension', score: Math.round(profile?.comprehensionScore || avgField('comprehensionScore')) },
    { subject: 'Speaking', score: speakingAvg },
  ];

  const quizBars = lessons.slice(0, 8).map((l) => ({
    title: l.lessonTitle.length > 16 ? `${l.lessonTitle.slice(0, 15)}…` : l.lessonTitle,
    score: Math.round(l.quizScore),
  }));

  return (
    <div className="space-y-8">
      {/* Summary Metrics */}
      <section className="grid grid-cols-2 lg:grid-cols-4 gap-4">
        <div className="rounded-xl border border-slate-800 bg-[#0b1026] p-5">
          <p className="text-xs text-slate-400 mb-1">Vocabulary Learned</p>
          <p className="font-display text-2xl font-bold text-white tabular-nums">
            {profile?.vocabularyLearnedCount ?? 0}
          </p>
        </div>
        <div className="rounded-xl border border-slate-800 bg-[#0b1026] p-5">
          <p className="text-xs text-slate-400 mb-1">Speaking Sessions</p>
          <p className="font-display text-2xl font-bold text-white tabular-nums">{sessions.length}</p>
        </div>
        <div className="rounded-xl border border-slate-800 bg-[#0b1026] p-5">
          <p className="text-xs text-slate-400 mb-1">Writing Submissions</p>
          <p className="font-display text-2xl font-bold text-white tabular-nums">{writings.length}</p>
        </div>
        <div className="rounded-xl border border-slate-800 bg-[#0b1026] p-5">
          <p className="text-xs text-slate-400 mb-1">Average Quiz Score</p>
          <p className="font-display text-2xl font-bold text-sky-300 tabular-nums">
            {Math.round(profile?.avgQuizScore ?? 0)}%
          </p>
        </div>
      </section>

      <section className="grid lg:grid-cols-12 gap-6">
        <div className="lg:col-span-5 rounded-2xl border border-slate-800 bg-[#0b1026] p-6">
          <h3 className="font-display text-lg font-bold text-white mb-1">Competency Radar</h3>
          <p className="text-xs text-slate-400 mb-4">Balance across your five core measured dimensions</p>
          <div className="h-72">
            <ResponsiveContainer width="100%" height="100%">
              <RadarChart data={radarData}>
                <PolarGrid stroke="#1e293b" />
                <PolarAngleAxis dataKey="subject" tick={{ fill: '#94a3b8', fontSize: 12 }} />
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
        </div>

        <div className="lg:col-span-7 rounded-2xl border border-slate-800 bg-[#0b1026] p-6">
          <h3 className="font-display text-lg font-bold text-white mb-1">Quiz Score History</h3>
          <p className="text-xs text-slate-400 mb-4">Completed lessons and comprehension scores</p>
          {quizBars.length === 0 ? (
            <div className="h-72 rounded-xl border border-dashed border-slate-800 flex items-center justify-center text-sm text-slate-400">
              {loading ? 'Loading analytics...' : 'Complete lessons to view quiz score trends.'}
            </div>
          ) : (
            <div className="h-72">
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
          )}
        </div>
      </section>

      {/* Speaking Sessions Log */}
      <section className="rounded-2xl border border-slate-800 bg-[#0b1026] p-6">
        <h3 className="font-display text-lg font-bold text-white mb-4">Speaking Sessions Archive</h3>
        {sessions.length === 0 ? (
          <p className="text-sm text-slate-400">No speaking sessions completed yet.</p>
        ) : (
          <div className="overflow-x-auto">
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
                {sessions.map((s) => (
                  <tr key={s.id}>
                    <td className="py-3 pr-4 text-white font-medium">{s.scenarioTitle}</td>
                    <td className="py-3 pr-4 text-slate-300">{s.coachName}</td>
                    <td className="py-3 pr-4 text-slate-400">{s.cefrLevel}</td>
                    <td className="py-3 pr-4 text-slate-300 tabular-nums">
                      {s.pronunciationScore ? `${Math.round(s.pronunciationScore)}%` : '—'}
                    </td>
                    <td className="py-3 pr-4 text-slate-300 tabular-nums">
                      {s.fluencyScore ? `${Math.round(s.fluencyScore)}%` : '—'}
                    </td>
                    <td className="py-3 pr-4 text-slate-300 tabular-nums">{Math.round(s.grammarAccuracy)}%</td>
                    <td className="py-3 pr-4 text-sky-300 tabular-nums">{Math.round(s.overallScore)}%</td>
                    <td className="py-3 text-xs capitalize text-slate-400">{s.status}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </div>
  );
}
