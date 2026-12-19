import { FormEvent, useEffect, useState } from 'react';
import {
  CheckCircle2,
  Database,
  Plus,
  Sparkles,
  Trash2,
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
  addDoc,
  collection,
  deleteDoc,
  doc,
  getDocs,
  limit,
  query,
  serverTimestamp,
  setDoc,
  updateDoc,
} from 'firebase/firestore';
import { useAuth } from './AuthContext';
import { db, handleFirestoreError, OperationType } from '../lib/firebase';
import { logAiUsage } from '../lib/aiUsage';
import { STARTER_CURRICULUM } from '../data/curriculumSeed';
import {
  AssignmentRecord,
  CEFR_LEVELS,
  CefrLevel,
  LessonItem,
  QuizQuestion,
  SKILL_CATEGORIES,
  SkillCategory,
  UserProfile,
  WritingSubmissionRecord,
} from '../types/fluentra';

type TeacherTab = 'students' | 'lessons' | 'assignments' | 'writing';

export function TeacherDashboard() {
  const { user, profile } = useAuth();
  const [tab, setTab] = useState<TeacherTab>('students');
  const [students, setStudents] = useState<UserProfile[]>([]);
  const [lessons, setLessons] = useState<LessonItem[]>([]);
  const [assignments, setAssignments] = useState<AssignmentRecord[]>([]);
  const [submissions, setSubmissions] = useState<WritingSubmissionRecord[]>([]);
  const [loading, setLoading] = useState(true);
  const [notice, setNotice] = useState('');
  const [error, setError] = useState('');

  // Lesson builder state
  const [lTitle, setLTitle] = useState('');
  const [lDesc, setLDesc] = useState('');
  const [lLevel, setLLevel] = useState<CefrLevel>('B1');
  const [lCategory, setLCategory] = useState<SkillCategory>('Grammar');
  const [lDuration, setLDuration] = useState(15);
  const [lXp, setLXp] = useState(80);
  const [lContent, setLContent] = useState('');
  const [lQuiz, setLQuiz] = useState<QuizQuestion[]>([]);
  const [generatingQuiz, setGeneratingQuiz] = useState(false);

  // Assignment state
  const [aTitle, setATitle] = useState('');
  const [aDesc, setADesc] = useState('');
  const [aLevel, setALevel] = useState<CefrLevel>('B1');
  const [aCategory, setACategory] = useState<SkillCategory>('Speaking');
  const [aDue, setADue] = useState(() => {
    const d = new Date();
    d.setDate(d.getDate() + 7);
    return d.toISOString().slice(0, 10);
  });

  // Writing grading state
  const [gradeDrafts, setGradeDrafts] = useState<Record<string, { grade: number; feedback: string }>>({});

  const loadAll = async () => {
    setLoading(true);
    try {
      const [uSnap, lSnap, aSnap, wSnap] = await Promise.all([
        getDocs(query(collection(db, 'users'), limit(50))).catch((err) =>
          handleFirestoreError(err, OperationType.LIST, 'users')
        ),
        getDocs(query(collection(db, 'lessons'), limit(60))).catch((err) =>
          handleFirestoreError(err, OperationType.LIST, 'lessons')
        ),
        getDocs(query(collection(db, 'assignments'), limit(40))).catch((err) =>
          handleFirestoreError(err, OperationType.LIST, 'assignments')
        ),
        getDocs(query(collection(db, 'writingSubmissions'), limit(40))).catch((err) =>
          handleFirestoreError(err, OperationType.LIST, 'writingSubmissions')
        ),
      ]);
      setStudents(uSnap.docs.map((d) => d.data() as UserProfile));
      setLessons(lSnap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<LessonItem, 'id'>) })));
      setAssignments(
        aSnap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<AssignmentRecord, 'id'>) }))
      );
      setSubmissions(
        wSnap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<WritingSubmissionRecord, 'id'>) }))
      );
    } catch (err) {
      console.error('Teacher load error:', err);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void loadAll();
  }, []);

  const flash = (msg: string) => {
    setError('');
    setNotice(msg);
    setTimeout(() => setNotice(''), 4000);
  };

  const handleSeedCurriculum = async () => {
    if (!user) return;
    setError('');
    try {
      for (const item of STARTER_CURRICULUM) {
        await setDoc(doc(db, 'lessons', item.id), {
          title: item.title,
          description: item.description,
          cefrLevel: item.cefrLevel,
          category: item.category,
          durationMinutes: item.durationMinutes,
          difficultyOrder: item.difficultyOrder,
          xpReward: item.xpReward,
          status: item.status,
          contentMarkdown: item.contentMarkdown,
          objectives: item.objectives || [],
          quizQuestions: item.quizQuestions || [],
          authorId: user.uid,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
      }
      flash(`Published ${STARTER_CURRICULUM.length} starter CEFR lessons to Firestore.`);
      await loadAll();
    } catch (err) {
      handleFirestoreError(err, OperationType.WRITE, 'lessons');
    }
  };

  const handleGenerateAiQuiz = async () => {
    if (!lTitle.trim()) {
      setError('Enter a lesson title first so AI can draft aligned quiz questions.');
      return;
    }
    setGeneratingQuiz(true);
    setError('');
    try {
      const res = await fetch('/api/lessons/generate-quiz', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ topic: lTitle.trim(), category: lCategory, cefrLevel: lLevel }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Could not generate quiz.');
      setLQuiz(data.questions || []);
      if (data.usage) {
        void logAiUsage('quiz_gen', data.usage.model, data.usage.estimatedTokens);
      }
      flash(`Generated ${data.questions?.length || 0} CEFR ${lLevel} quiz questions.`);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Quiz generation failed.');
    } finally {
      setGeneratingQuiz(false);
    }
  };

  const handleCreateLesson = async (e: FormEvent) => {
    e.preventDefault();
    if (!user) return;
    if (!lTitle.trim() || !lContent.trim()) {
      setError('Lesson title and content are required.');
      return;
    }
    try {
      await addDoc(collection(db, 'lessons'), {
        title: lTitle.trim().slice(0, 120),
        description: lDesc.trim().slice(0, 400) || `CEFR ${lLevel} ${lCategory} practice lesson.`,
        cefrLevel: lLevel,
        category: lCategory,
        durationMinutes: Math.max(5, Math.min(180, Number(lDuration) || 15)),
        difficultyOrder: lessons.length + 1,
        xpReward: Math.max(10, Math.min(2000, Number(lXp) || 80)),
        status: 'published',
        contentMarkdown: lContent.trim().slice(0, 8000),
        objectives: [`Master ${lCategory.toLowerCase()} concepts at CEFR ${lLevel}`],
        quizQuestions: lQuiz.slice(0, 10),
        authorId: user.uid,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
      setLTitle('');
      setLDesc('');
      setLContent('');
      setLQuiz([]);
      flash('Lesson published to the CEFR curriculum.');
      await loadAll();
    } catch (err) {
      handleFirestoreError(err, OperationType.CREATE, 'lessons');
    }
  };

  const handleDeleteLesson = async (lessonId: string) => {
    try {
      await deleteDoc(doc(db, 'lessons', lessonId));
      setLessons((p) => p.filter((l) => l.id !== lessonId));
      flash('Lesson deleted.');
    } catch (err) {
      handleFirestoreError(err, OperationType.DELETE, `lessons/${lessonId}`);
    }
  };

  const handleCreateAssignment = async (e: FormEvent) => {
    e.preventDefault();
    if (!user || !aTitle.trim()) return;
    try {
      await addDoc(collection(db, 'assignments'), {
        title: aTitle.trim().slice(0, 120),
        description: aDesc.trim().slice(0, 600) || 'Complete this assigned practice task.',
        cefrLevel: aLevel,
        category: aCategory,
        dueDate: aDue,
        teacherId: user.uid,
        teacherName: (profile?.displayName || 'Instructor').slice(0, 80),
        status: 'active',
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
      setATitle('');
      setADesc('');
      flash('Assignment published to learners.');
      await loadAll();
    } catch (err) {
      handleFirestoreError(err, OperationType.CREATE, 'assignments');
    }
  };

  const handleGradeSubmission = async (sub: WritingSubmissionRecord) => {
    if (!user) return;
    const draft = gradeDrafts[sub.id];
    const grade = Math.max(0, Math.min(100, Number(draft?.grade ?? sub.aiScore ?? 85)));
    const feedback = (draft?.feedback || 'Well structured response.').trim().slice(0, 2000);
    try {
      await updateDoc(doc(db, 'writingSubmissions', sub.id), {
        status: 'graded',
        teacherGrade: grade,
        teacherFeedback: feedback,
        teacherId: user.uid,
        updatedAt: serverTimestamp(),
      });
      flash(`Graded submission for ${sub.studentName} (${grade}%).`);
      await loadAll();
    } catch (err) {
      handleFirestoreError(err, OperationType.UPDATE, `writingSubmissions/${sub.id}`);
    }
  };

  const levelDistribution = CEFR_LEVELS.map((l) => ({
    level: l.code,
    count: students.filter((s) => s.cefrLevel === l.code).length,
  }));

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div className="flex flex-wrap items-center gap-1 p-1 rounded-xl bg-[#0b1026] border border-slate-800">
          {(
            [
              ['students', 'Students & Analytics'],
              ['lessons', 'Lesson Builder'],
              ['assignments', 'Assignments'],
              ['writing', `Writing Review (${submissions.filter((s) => s.status === 'submitted').length})`],
            ] as Array<[TeacherTab, string]>
          ).map(([id, label]) => (
            <button
              key={id}
              onClick={() => setTab(id)}
              className={`px-4 py-2 rounded-lg text-xs font-semibold transition-colors whitespace-nowrap ${
                tab === id ? 'bg-violet-600 text-white' : 'text-slate-400 hover:text-white'
              }`}
            >
              {label}
            </button>
          ))}
        </div>

        <button
          onClick={() => void handleSeedCurriculum()}
          className="inline-flex items-center gap-2 px-3.5 py-2 rounded-lg border border-slate-700 hover:border-violet-500/60 text-xs font-medium text-slate-200 transition-colors whitespace-nowrap"
        >
          <Database className="w-3.5 h-3.5 text-sky-300" />
          Sync Starter Curriculum
        </button>
      </div>

      {notice && (
        <div className="rounded-lg bg-emerald-500/10 border border-emerald-500/30 px-4 py-2.5 text-xs text-emerald-200 flex items-center gap-2">
          <CheckCircle2 className="w-4 h-4 shrink-0" />
          {notice}
        </div>
      )}
      {error && (
        <div className="rounded-lg bg-rose-500/10 border border-rose-500/30 px-4 py-2.5 text-xs text-rose-200">
          {error}
        </div>
      )}

      {tab === 'students' && (
        <div className="space-y-6">
          <section className="rounded-2xl border border-slate-800 bg-[#0b1026] p-6">
            <h3 className="font-display text-lg font-bold text-white mb-4">Class CEFR Distribution</h3>
            <div className="h-56">
              <ResponsiveContainer width="100%" height="100%">
                <BarChart data={levelDistribution}>
                  <XAxis dataKey="level" stroke="#64748b" fontSize={12} />
                  <YAxis allowDecimals={false} stroke="#64748b" fontSize={12} />
                  <Tooltip
                    contentStyle={{
                      backgroundColor: '#0c1229',
                      border: '1px solid rgba(148,163,184,0.2)',
                      borderRadius: '8px',
                      fontSize: '12px',
                    }}
                  />
                  <Bar dataKey="count" fill="#7c3aed" radius={[6, 6, 0, 0]} maxBarSize={52} />
                </BarChart>
              </ResponsiveContainer>
            </div>
          </section>

          <section className="rounded-2xl border border-slate-800 bg-[#0b1026] p-6">
            <h3 className="font-display text-lg font-bold text-white mb-4">
              Learner Roster ({students.length})
            </h3>
            {loading ? (
              <p className="text-sm text-slate-400">Loading learners...</p>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-left text-sm">
                  <thead>
                    <tr className="border-b border-slate-800 text-xs text-slate-400">
                      <th className="py-2.5 pr-4 font-medium">Name</th>
                      <th className="py-2.5 pr-4 font-medium">Role</th>
                      <th className="py-2.5 pr-4 font-medium">CEFR</th>
                      <th className="py-2.5 pr-4 font-medium">XP</th>
                      <th className="py-2.5 pr-4 font-medium">Lessons</th>
                      <th className="py-2.5 font-medium">Avg Quiz</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-800/70">
                    {students.map((s) => (
                      <tr key={s.uid}>
                        <td className="py-3 pr-4">
                          <p className="text-white font-medium">{s.displayName}</p>
                          <p className="text-xs text-slate-500">{s.email}</p>
                        </td>
                        <td className="py-3 pr-4 text-xs capitalize text-slate-300">{s.role}</td>
                        <td className="py-3 pr-4 text-violet-300 font-medium">{s.cefrLevel}</td>
                        <td className="py-3 pr-4 text-slate-300 tabular-nums">{s.xp}</td>
                        <td className="py-3 pr-4 text-slate-300 tabular-nums">{s.completedLessonsCount ?? 0}</td>
                        <td className="py-3 text-sky-300 tabular-nums">{Math.round(s.avgQuizScore ?? 0)}%</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </section>
        </div>
      )}

      {tab === 'lessons' && (
        <div className="grid lg:grid-cols-12 gap-6">
          <form
            onSubmit={handleCreateLesson}
            className="lg:col-span-6 rounded-2xl border border-slate-800 bg-[#0b1026] p-6 space-y-4"
          >
            <h3 className="font-display text-lg font-bold text-white">Create New Lesson</h3>
            <input
              type="text"
              value={lTitle}
              onChange={(e) => setLTitle(e.target.value)}
              placeholder="Lesson title"
              required
              maxLength={120}
              className="w-full px-3.5 py-2.5 rounded-lg bg-[#080d20] border border-slate-800 text-sm text-white"
            />
            <input
              type="text"
              value={lDesc}
              onChange={(e) => setLDesc(e.target.value)}
              placeholder="Short summary description"
              maxLength={400}
              className="w-full px-3.5 py-2.5 rounded-lg bg-[#080d20] border border-slate-800 text-sm text-white"
            />
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
              <select
                value={lLevel}
                onChange={(e) => setLLevel(e.target.value as CefrLevel)}
                className="px-3 py-2 rounded-lg bg-[#080d20] border border-slate-800 text-xs text-white"
              >
                {CEFR_LEVELS.map((l) => (
                  <option key={l.code} value={l.code}>
                    {l.code}
                  </option>
                ))}
              </select>
              <select
                value={lCategory}
                onChange={(e) => setLCategory(e.target.value as SkillCategory)}
                className="px-3 py-2 rounded-lg bg-[#080d20] border border-slate-800 text-xs text-white"
              >
                {SKILL_CATEGORIES.map((c) => (
                  <option key={c} value={c}>
                    {c}
                  </option>
                ))}
              </select>
              <input
                type="number"
                min={5}
                max={180}
                value={lDuration}
                onChange={(e) => setLDuration(Number(e.target.value))}
                placeholder="Min"
                className="px-3 py-2 rounded-lg bg-[#080d20] border border-slate-800 text-xs text-white tabular-nums"
              />
              <input
                type="number"
                min={10}
                max={2000}
                value={lXp}
                onChange={(e) => setLXp(Number(e.target.value))}
                placeholder="XP"
                className="px-3 py-2 rounded-lg bg-[#080d20] border border-slate-800 text-xs text-white tabular-nums"
              />
            </div>

            <textarea
              value={lContent}
              onChange={(e) => setLContent(e.target.value)}
              rows={6}
              required
              maxLength={8000}
              placeholder="Write lesson content (supports ## headings, - bullets, > quotes)..."
              className="w-full px-3.5 py-2.5 rounded-lg bg-[#080d20] border border-slate-800 text-sm text-white"
            />

            <div className="flex flex-wrap items-center justify-between gap-3 pt-2">
              <button
                type="button"
                onClick={() => void handleGenerateAiQuiz()}
                disabled={generatingQuiz}
                className="inline-flex items-center gap-2 px-4 py-2 rounded-lg border border-sky-500/40 text-sky-200 hover:bg-sky-500/10 text-xs font-semibold transition-colors"
              >
                <Sparkles className="w-3.5 h-3.5" />
                {generatingQuiz ? 'Drafting Quiz...' : `Draft Quiz with AI (${lQuiz.length})`}
              </button>

              <button
                type="submit"
                className="inline-flex items-center gap-2 px-5 py-2 rounded-lg bg-violet-600 hover:bg-violet-500 text-white text-xs font-semibold transition-colors"
              >
                <Plus className="w-3.5 h-3.5" />
                Publish Lesson
              </button>
            </div>
          </form>

          <section className="lg:col-span-6 rounded-2xl border border-slate-800 bg-[#0b1026] p-6">
            <h3 className="font-display text-lg font-bold text-white mb-4">
              Published Firestore Lessons ({lessons.length})
            </h3>
            {lessons.length === 0 ? (
              <p className="text-sm text-slate-400">
                No custom lessons in Firestore yet. Click &ldquo;Sync Starter Curriculum&rdquo; or create one on the left.
              </p>
            ) : (
              <div className="space-y-3 max-h-[460px] overflow-y-auto pr-1">
                {lessons.map((l) => (
                  <div
                    key={l.id}
                    className="rounded-xl bg-[#080d20] border border-slate-800 p-4 flex items-center justify-between gap-4"
                  >
                    <div className="min-w-0">
                      <p className="text-xs text-slate-400">
                        {l.cefrLevel} · {l.category} · {l.quizQuestions?.length ?? 0} questions
                      </p>
                      <p className="text-sm font-semibold text-white truncate">{l.title}</p>
                    </div>
                    <button
                      onClick={() => void handleDeleteLesson(l.id)}
                      className="p-2 rounded-lg text-slate-400 hover:text-rose-300 hover:bg-rose-500/10 transition-colors"
                      aria-label={`Delete ${l.title}`}
                    >
                      <Trash2 className="w-4 h-4" />
                    </button>
                  </div>
                ))}
              </div>
            )}
          </section>
        </div>
      )}

      {tab === 'assignments' && (
        <div className="grid lg:grid-cols-12 gap-6">
          <form
            onSubmit={handleCreateAssignment}
            className="lg:col-span-5 rounded-2xl border border-slate-800 bg-[#0b1026] p-6 space-y-4"
          >
            <h3 className="font-display text-lg font-bold text-white">Create Assignment</h3>
            <input
              type="text"
              value={aTitle}
              onChange={(e) => setATitle(e.target.value)}
              placeholder="Assignment title"
              required
              maxLength={120}
              className="w-full px-3.5 py-2.5 rounded-lg bg-[#080d20] border border-slate-800 text-sm text-white"
            />
            <textarea
              value={aDesc}
              onChange={(e) => setADesc(e.target.value)}
              rows={4}
              maxLength={600}
              placeholder="Instructions for students..."
              className="w-full px-3.5 py-2.5 rounded-lg bg-[#080d20] border border-slate-800 text-sm text-white"
            />
            <div className="grid grid-cols-3 gap-3">
              <select
                value={aLevel}
                onChange={(e) => setALevel(e.target.value as CefrLevel)}
                className="px-3 py-2 rounded-lg bg-[#080d20] border border-slate-800 text-xs text-white"
              >
                {CEFR_LEVELS.map((l) => (
                  <option key={l.code} value={l.code}>
                    {l.code}
                  </option>
                ))}
              </select>
              <select
                value={aCategory}
                onChange={(e) => setACategory(e.target.value as SkillCategory)}
                className="px-3 py-2 rounded-lg bg-[#080d20] border border-slate-800 text-xs text-white"
              >
                {SKILL_CATEGORIES.map((c) => (
                  <option key={c} value={c}>
                    {c}
                  </option>
                ))}
              </select>
              <input
                type="date"
                value={aDue}
                onChange={(e) => setADue(e.target.value)}
                className="px-3 py-2 rounded-lg bg-[#080d20] border border-slate-800 text-xs text-white"
              />
            </div>
            <button
              type="submit"
              className="w-full py-2.5 rounded-lg bg-violet-600 hover:bg-violet-500 text-white text-sm font-semibold transition-colors"
            >
              Assign to Learners
            </button>
          </form>

          <section className="lg:col-span-7 rounded-2xl border border-slate-800 bg-[#0b1026] p-6 space-y-3">
            <h3 className="font-display text-lg font-bold text-white mb-2">
              Active Assignments ({assignments.length})
            </h3>
            {assignments.length === 0 ? (
              <p className="text-sm text-slate-400">No assignments created yet.</p>
            ) : (
              assignments.map((a) => (
                <div key={a.id} className="rounded-xl bg-[#080d20] border border-slate-800 p-4">
                  <p className="text-xs text-sky-300 mb-1">
                    {a.cefrLevel} · {a.category} · Due {a.dueDate}
                  </p>
                  <p className="text-sm font-semibold text-white">{a.title}</p>
                  <p className="text-xs text-slate-400 mt-1">{a.description}</p>
                </div>
              ))
            )}
          </section>
        </div>
      )}

      {tab === 'writing' && (
        <section className="space-y-4">
          {submissions.length === 0 ? (
            <div className="rounded-2xl border border-slate-800 bg-[#0b1026] p-8 text-center text-sm text-slate-400">
              No student writing submissions awaiting review.
            </div>
          ) : (
            submissions.map((sub) => {
              const draft = gradeDrafts[sub.id] || {
                grade: sub.teacherGrade ?? sub.aiScore ?? 85,
                feedback: sub.teacherFeedback || '',
              };
              return (
                <div key={sub.id} className="rounded-2xl border border-slate-800 bg-[#0b1026] p-6 space-y-4">
                  <div className="flex flex-wrap items-center justify-between gap-3">
                    <div>
                      <p className="text-xs text-slate-400">
                        {sub.studentName} · CEFR {sub.cefrLevel} · {sub.wordCount} words
                      </p>
                      <h4 className="font-display text-base font-bold text-white">{sub.promptTitle}</h4>
                    </div>
                    <span className="text-xs text-sky-300 font-mono tabular-nums">
                      {sub.status === 'graded'
                        ? `Graded: ${Math.round(sub.teacherGrade ?? 0)}%`
                        : `AI est: ${Math.round(sub.aiScore ?? 0)}%`}
                    </span>
                  </div>

                  <p className="rounded-xl bg-[#080d20] border border-slate-800 p-4 text-sm text-slate-300 leading-relaxed whitespace-pre-wrap">
                    {sub.content}
                  </p>

                  <div className="grid sm:grid-cols-12 gap-3 items-center">
                    <input
                      type="number"
                      min={0}
                      max={100}
                      value={draft.grade}
                      onChange={(e) =>
                        setGradeDrafts((p) => ({
                          ...p,
                          [sub.id]: { ...draft, grade: Number(e.target.value) },
                        }))
                      }
                      className="sm:col-span-2 px-3 py-2 rounded-lg bg-[#080d20] border border-slate-700 text-sm text-white tabular-nums"
                    />
                    <input
                      type="text"
                      value={draft.feedback}
                      onChange={(e) =>
                        setGradeDrafts((p) => ({
                          ...p,
                          [sub.id]: { ...draft, feedback: e.target.value },
                        }))
                      }
                      placeholder="Write constructive teacher feedback..."
                      className="sm:col-span-8 px-3 py-2 rounded-lg bg-[#080d20] border border-slate-700 text-sm text-white"
                    />
                    <button
                      onClick={() => void handleGradeSubmission(sub)}
                      className="sm:col-span-2 py-2 rounded-lg bg-violet-600 hover:bg-violet-500 text-white text-xs font-semibold transition-colors"
                    >
                      Save Grade
                    </button>
                  </div>
                </div>
              );
            })
          )}
        </section>
      )}
    </div>
  );
}
