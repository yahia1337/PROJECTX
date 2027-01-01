import { FormEvent, useCallback, useEffect, useState } from 'react';
import {
  CheckCircle2,
  Database,
  GraduationCap,
  Plus,
  Sparkles,
  Trash2,
  UserPlus,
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
  DocumentData,
  QueryDocumentSnapshot,
  serverTimestamp,
  setDoc,
  updateDoc,
  where,
} from 'firebase/firestore';
import { useAuth } from './AuthContext';
import { authFetch } from '../lib/authFetch';
import { db, handleFirestoreError, OperationType, sanitizeDocId } from '../lib/firebase';
import {
  adjustCourseShard,
  fetchCollectionCount,
  fetchPaginatedDocs,
  invalidateCachePrefix,
} from '../lib/firestoreCache';
import { logAiUsage } from '../lib/aiUsage';
import { STARTER_CURRICULUM } from '../data/curriculumSeed';
import {
  AssignmentRecord,
  AssignmentSubmissionRecord,
  CEFR_LEVELS,
  CefrLevel,
  CourseRecord,
  EnrollmentRecord,
  LessonItem,
  QuizQuestion,
  SKILL_CATEGORIES,
  SkillCategory,
  UserProfile,
  WritingSubmissionRecord,
} from '../types/fluentra';
import { ClassErrorHeatmap } from './teacher/ClassErrorHeatmap';

type TeacherTab = 'students' | 'courses' | 'lessons' | 'assignments' | 'writing' | 'heatmaps';

export function TeacherDashboard() {
  const { user, profile, isAdmin } = useAuth();
  const [tab, setTab] = useState<TeacherTab>('students');

  const [students, setStudents] = useState<UserProfile[]>([]);
  const [studentsCursor, setStudentsCursor] = useState<QueryDocumentSnapshot<DocumentData> | null>(null);
  const [hasMoreStudents, setHasMoreStudents] = useState(false);
  const [totalStudentsCount, setTotalStudentsCount] = useState(0);

  const [courses, setCourses] = useState<CourseRecord[]>([]);
  const [enrollments, setEnrollments] = useState<EnrollmentRecord[]>([]);
  const [lessons, setLessons] = useState<LessonItem[]>([]);
  const [lessonsCursor, setLessonsCursor] = useState<QueryDocumentSnapshot<DocumentData> | null>(null);
  const [hasMoreLessons, setHasMoreLessons] = useState(false);

  const [assignments, setAssignments] = useState<AssignmentRecord[]>([]);
  const [assignmentSubs, setAssignmentSubs] = useState<AssignmentSubmissionRecord[]>([]);
  const [submissions, setSubmissions] = useState<WritingSubmissionRecord[]>([]);

  const [loading, setLoading] = useState(true);
  const [notice, setNotice] = useState('');
  const [error, setError] = useState('');

  // Course builder + enrollment state
  const [cTitle, setCTitle] = useState('');
  const [cDesc, setCDesc] = useState('');
  const [cLevel, setCLevel] = useState<CefrLevel>('B1');
  const [cCategory, setCCategory] = useState<SkillCategory>('Speaking');
  const [cMaxStudents, setCMaxStudents] = useState(60);
  const [enrollStudentUid, setEnrollStudentUid] = useState('');
  const [enrollCourseId, setEnrollCourseId] = useState('');

  // Lesson builder state
  const [lTitle, setLTitle] = useState('');
  const [lDesc, setLDesc] = useState('');
  const [lLevel, setLLevel] = useState<CefrLevel>('B1');
  const [lCategory, setLCategory] = useState<SkillCategory>('Grammar');
  const [lCourseId, setLCourseId] = useState('');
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
  const [aCourseId, setACourseId] = useState('');
  const [aDue, setADue] = useState(() => {
    const d = new Date();
    d.setDate(d.getDate() + 7);
    return d.toISOString().slice(0, 10);
  });

  // Grading state (writing & assignment submissions)
  const [gradeDrafts, setGradeDrafts] = useState<Record<string, { grade: number; feedback: string }>>({});
  const [assignGradeDrafts, setAssignGradeDrafts] = useState<
    Record<string, { grade: number; feedback: string }>
  >({});

  const loadAll = useCallback(async () => {
    if (!user) return;
    setLoading(true);
    try {
      const courseConstraints = isAdmin ? [] : [where('teacherId', '==', user.uid)];
      const lessonConstraints = isAdmin ? [] : [where('authorId', '==', user.uid)];
      const assignmentConstraints = isAdmin ? [] : [where('teacherId', '==', user.uid)];
      const enrollConstraints = isAdmin ? [] : [where('teacherId', '==', user.uid)];
      const subConstraints = isAdmin ? [] : [where('teacherId', '==', user.uid)];

      const [
        uPage,
        uTotal,
        cPage,
        ePage,
        lPage,
        aPage,
        asPage,
        wPage,
      ] = await Promise.all([
        fetchPaginatedDocs<UserProfile>({
          collectionPath: 'users',
          orderByField: 'xp',
          orderDirection: 'desc',
          pageSize: 25,
          cacheKey: `teacher:users:${user.uid}:p1`,
          ttlMs: 30_000,
          mapDoc: (d) => d.data() as UserProfile,
        }),
        fetchCollectionCount(`teacher:users:count:${user.uid}`, 'users'),
        fetchPaginatedDocs<CourseRecord>({
          collectionPath: 'courses',
          constraints: courseConstraints,
          orderByField: 'createdAt',
          orderDirection: 'desc',
          pageSize: 25,
          cacheKey: `teacher:courses:${user.uid}:p1`,
          ttlMs: 30_000,
          mapDoc: (d) => ({ id: d.id, ...(d.data() as Omit<CourseRecord, 'id'>) }),
        }).catch(() => ({ items: [] as CourseRecord[], hasMore: false, nextCursor: null, fromCache: false })),
        fetchPaginatedDocs<EnrollmentRecord>({
          collectionPath: 'enrollments',
          constraints: enrollConstraints,
          orderByField: 'updatedAt',
          orderDirection: 'desc',
          pageSize: 30,
          cacheKey: `teacher:enrollments:${user.uid}:p1`,
          ttlMs: 30_000,
          mapDoc: (d) => ({ id: d.id, ...(d.data() as Omit<EnrollmentRecord, 'id'>) }),
        }).catch(() => ({ items: [] as EnrollmentRecord[], hasMore: false, nextCursor: null, fromCache: false })),
        fetchPaginatedDocs<LessonItem>({
          collectionPath: 'lessons',
          constraints: lessonConstraints,
          orderByField: 'createdAt',
          orderDirection: 'desc',
          pageSize: 30,
          cacheKey: `teacher:lessons:${user.uid}:p1`,
          ttlMs: 30_000,
          mapDoc: (d) => ({ id: d.id, ...(d.data() as Omit<LessonItem, 'id'>) }),
        }),
        fetchPaginatedDocs<AssignmentRecord>({
          collectionPath: 'assignments',
          constraints: assignmentConstraints,
          orderByField: 'createdAt',
          orderDirection: 'desc',
          pageSize: 25,
          cacheKey: `teacher:assignments:${user.uid}:p1`,
          ttlMs: 30_000,
          mapDoc: (d) => ({ id: d.id, ...(d.data() as Omit<AssignmentRecord, 'id'>) }),
        }),
        fetchPaginatedDocs<AssignmentSubmissionRecord>({
          collectionPath: 'assignmentSubmissions',
          constraints: subConstraints,
          orderByField: 'updatedAt',
          orderDirection: 'desc',
          pageSize: 25,
          cacheKey: `teacher:assignSubs:${user.uid}:p1`,
          ttlMs: 30_000,
          mapDoc: (d) => ({ id: d.id, ...(d.data() as Omit<AssignmentSubmissionRecord, 'id'>) }),
        }).catch(() => ({ items: [] as AssignmentSubmissionRecord[], hasMore: false, nextCursor: null, fromCache: false })),
        fetchPaginatedDocs<WritingSubmissionRecord>({
          collectionPath: 'writingSubmissions',
          orderByField: 'updatedAt',
          orderDirection: 'desc',
          pageSize: 25,
          cacheKey: `teacher:writings:${user.uid}:p1`,
          ttlMs: 30_000,
          mapDoc: (d) => ({ id: d.id, ...(d.data() as Omit<WritingSubmissionRecord, 'id'>) }),
        }),
      ]);

      setStudents(uPage.items);
      setStudentsCursor(uPage.nextCursor);
      setHasMoreStudents(uPage.hasMore);
      setTotalStudentsCount(Math.max(uTotal, uPage.items.length));

      setCourses(cPage.items);
      setEnrollments(ePage.items);
      setLessons(lPage.items);
      setLessonsCursor(lPage.nextCursor);
      setHasMoreLessons(lPage.hasMore);

      setAssignments(aPage.items);
      setAssignmentSubs(asPage.items);
      setSubmissions(wPage.items);
    } catch (err) {
      console.error('Teacher load error:', err);
    } finally {
      setLoading(false);
    }
  }, [isAdmin, user]);

  useEffect(() => {
    void loadAll();
  }, [loadAll]);

  const flash = (msg: string) => {
    setError('');
    setNotice(msg);
    setTimeout(() => setNotice(''), 4000);
  };

  const handleLoadMoreStudents = async () => {
    if (!studentsCursor) return;
    const next = await fetchPaginatedDocs<UserProfile>({
      collectionPath: 'users',
      orderByField: 'xp',
      orderDirection: 'desc',
      pageSize: 25,
      cursor: studentsCursor,
      mapDoc: (d) => d.data() as UserProfile,
    });
    setStudents((p) => [...p, ...next.items]);
    setStudentsCursor(next.nextCursor);
    setHasMoreStudents(next.hasMore);
  };

  const handleLoadMoreLessons = async () => {
    if (!user || !lessonsCursor) return;
    const next = await fetchPaginatedDocs<LessonItem>({
      collectionPath: 'lessons',
      constraints: isAdmin ? [] : [where('authorId', '==', user.uid)],
      orderByField: 'createdAt',
      orderDirection: 'desc',
      pageSize: 30,
      cursor: lessonsCursor,
      mapDoc: (d) => ({ id: d.id, ...(d.data() as Omit<LessonItem, 'id'>) }),
    });
    setLessons((p) => [...p, ...next.items]);
    setLessonsCursor(next.nextCursor);
    setHasMoreLessons(next.hasMore);
  };

  const handleCreateCourse = async (e: FormEvent) => {
    e.preventDefault();
    if (!user || !cTitle.trim()) return;
    try {
      await addDoc(collection(db, 'courses'), {
        title: cTitle.trim().slice(0, 120),
        description: cDesc.trim().slice(0, 600) || `CEFR ${cLevel} ${cCategory} cohort course.`,
        cefrLevel: cLevel,
        category: cCategory,
        teacherId: user.uid,
        teacherName: (profile?.displayName || 'Instructor').slice(0, 80),
        status: 'published',
        maxStudents: Math.max(1, Math.min(5000, Number(cMaxStudents) || 60)),
        enrolledCount: 0,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
      setCTitle('');
      setCDesc('');
      invalidateCachePrefix('courses:');
      invalidateCachePrefix('teacher:courses:');
      flash('Course published and ready for student enrollments.');
      await loadAll();
    } catch (err) {
      handleFirestoreError(err, OperationType.CREATE, 'courses');
    }
  };

  const handleDeleteCourse = async (courseId: string) => {
    try {
      await deleteDoc(doc(db, 'courses', courseId));
      setCourses((p) => p.filter((c) => c.id !== courseId));
      invalidateCachePrefix('courses:');
      invalidateCachePrefix('teacher:courses:');
      flash('Course deleted.');
    } catch (err) {
      handleFirestoreError(err, OperationType.DELETE, `courses/${courseId}`);
    }
  };

  const handleEnrollStudentManually = async (e: FormEvent) => {
    e.preventDefault();
    if (!user || !enrollStudentUid || !enrollCourseId) return;
    const student = students.find((s) => s.uid === enrollStudentUid);
    const course = courses.find((c) => c.id === enrollCourseId);
    if (!student || !course) return;
    const enrollmentId = sanitizeDocId(`${student.uid}_${course.id}`);
    try {
      await setDoc(doc(db, 'enrollments', enrollmentId), {
        studentId: student.uid,
        studentName: student.displayName.slice(0, 80),
        studentCefr: student.cefrLevel,
        teacherId: course.teacherId,
        teacherName: course.teacherName,
        courseId: course.id,
        courseTitle: course.title.slice(0, 120),
        status: 'active',
        progressPercent: 0,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
      void adjustCourseShard(course.id, 1);
      invalidateCachePrefix('enrollments:');
      invalidateCachePrefix('teacher:enrollments:');
      flash(`Enrolled ${student.displayName} in "${course.title}".`);
      await loadAll();
    } catch (err) {
      handleFirestoreError(err, OperationType.CREATE, `enrollments/${enrollmentId}`);
    }
  };

  const handleAssignToMyCohort = async (student: UserProfile) => {
    if (!user) return;
    try {
      await updateDoc(doc(db, 'users', student.uid), {
        assignedTeacherId: user.uid,
        updatedAt: serverTimestamp(),
      });
      setStudents((prev) =>
        prev.map((s) => (s.uid === student.uid ? { ...s, assignedTeacherId: user.uid } : s))
      );
      invalidateCachePrefix('teacher:users:');
      flash(`Linked ${student.displayName} to your cohort.`);
    } catch (err) {
      handleFirestoreError(err, OperationType.UPDATE, `users/${student.uid}`);
    }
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
      invalidateCachePrefix('lessons:');
      invalidateCachePrefix('teacher:lessons:');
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
      const res = await authFetch('/api/lessons/generate-quiz', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ topic: lTitle.trim(), category: lCategory, cefrLevel: lLevel }),
      });
      const data = await res.json().catch(() => ({}));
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
        ...(lCourseId ? { courseId: lCourseId } : {}),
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
      invalidateCachePrefix('lessons:');
      invalidateCachePrefix('teacher:lessons:');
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
      invalidateCachePrefix('lessons:');
      invalidateCachePrefix('teacher:lessons:');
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
        ...(aCourseId ? { courseId: aCourseId } : {}),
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
      invalidateCachePrefix('assignments:');
      invalidateCachePrefix('teacher:assignments:');
      flash('Assignment published to learners.');
      await loadAll();
    } catch (err) {
      handleFirestoreError(err, OperationType.CREATE, 'assignments');
    }
  };

  const handleGradeAssignmentSubmission = async (sub: AssignmentSubmissionRecord) => {
    const draft = assignGradeDrafts[sub.id];
    const grade = Math.max(0, Math.min(100, Number(draft?.grade ?? sub.grade ?? 90)));
    const feedback = (draft?.feedback || sub.feedback || 'Great work completing this assignment.').trim().slice(0, 2000);
    try {
      await updateDoc(doc(db, 'assignmentSubmissions', sub.id), {
        status: 'graded',
        grade,
        feedback,
        updatedAt: serverTimestamp(),
      });
      invalidateCachePrefix('assignmentSubmissions:');
      invalidateCachePrefix('teacher:assignSubs:');
      flash(`Graded assignment for ${sub.studentName} (${grade}%).`);
      await loadAll();
    } catch (err) {
      handleFirestoreError(err, OperationType.UPDATE, `assignmentSubmissions/${sub.id}`);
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
      invalidateCachePrefix('teacher:writings:');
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

  const pendingReviewsCount =
    submissions.filter((s) => s.status === 'submitted').length +
    assignmentSubs.filter((s) => s.status === 'submitted').length;

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-2.5 sm:gap-4">
        <div className="flex items-center gap-1 p-1 rounded-xl bg-[#0b1026] border border-slate-800 overflow-x-auto no-scrollbar max-w-full flex-nowrap">
          {(
            [
              ['students', `Students (${totalStudentsCount})`],
              ['heatmaps', 'Class Error Heatmap'],
              ['courses', `Courses & Cohorts (${courses.length})`],
              ['lessons', 'Lesson Builder'],
              ['assignments', 'Assignments'],
              ['writing', `Submissions (${pendingReviewsCount})`],
            ] as Array<[TeacherTab, string]>
          ).map(([id, label]) => (
            <button
              key={id}
              onClick={() => setTab(id)}
              className={`px-3 sm:px-4 py-1.5 sm:py-2 min-h-[38px] rounded-lg text-xs font-semibold transition-colors whitespace-nowrap ${
                tab === id ? 'bg-violet-600 text-white' : 'text-slate-400 hover:text-white'
              }`}
            >
              {label}
            </button>
          ))}
        </div>

        <button
          onClick={() => void handleSeedCurriculum()}
          className="inline-flex items-center gap-2 px-3.5 py-2 min-h-[38px] rounded-lg border border-slate-700 hover:border-violet-500/60 text-xs font-medium text-slate-200 transition-colors whitespace-nowrap"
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
        <div className="space-y-5 sm:space-y-6">
          <section className="rounded-2xl border border-slate-800 bg-[#0b1026] p-4 sm:p-6">
            <h3 className="font-display text-base sm:text-lg font-bold text-white mb-4">Class CEFR Distribution</h3>
            <div className="h-48 sm:h-56">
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

          <section className="rounded-2xl border border-slate-800 bg-[#0b1026] p-4 sm:p-6">
            <div className="flex flex-wrap items-center justify-between gap-3 mb-4">
              <h3 className="font-display text-base sm:text-lg font-bold text-white">
                Learner Roster ({students.length} / {totalStudentsCount})
              </h3>
              {hasMoreStudents && (
                <button
                  onClick={() => void handleLoadMoreStudents()}
                  className="px-3.5 py-1.5 rounded-lg border border-slate-700 hover:border-violet-500/60 text-xs font-medium text-slate-300 hover:text-white transition-colors"
                >
                  Load More Students
                </button>
              )}
            </div>
            {loading ? (
              <p className="text-sm text-slate-400">Loading learners...</p>
            ) : (
              <>
                {/* Mobile Responsive Learner Cards */}
                <div className="md:hidden space-y-3">
                  {students.map((s) => {
                    const linkedToMe = s.assignedTeacherId === user?.uid;
                    return (
                      <div
                        key={s.uid}
                        className="rounded-xl border border-slate-800 bg-[#080d20] p-4 space-y-3"
                      >
                        <div className="flex items-start justify-between gap-3">
                          <div className="min-w-0">
                            <p className="text-sm font-semibold text-white truncate">{s.displayName}</p>
                            <p className="text-xs text-slate-500 truncate">{s.email}</p>
                          </div>
                          <span className="text-xs font-mono font-semibold text-violet-300 shrink-0 capitalize">
                            {s.role} · {s.cefrLevel}
                          </span>
                        </div>
                        <div className="grid grid-cols-3 gap-2 pt-2 border-t border-slate-800/80 text-xs tabular-nums">
                          <div>
                            <p className="text-[10px] text-slate-500">XP</p>
                            <p className="font-semibold text-slate-200">{s.xp}</p>
                          </div>
                          <div>
                            <p className="text-[10px] text-slate-500">Lessons</p>
                            <p className="font-semibold text-slate-200">{s.completedLessonsCount ?? 0}</p>
                          </div>
                          <div>
                            <p className="text-[10px] text-slate-500">Avg Quiz</p>
                            <p className="font-semibold text-sky-300">{Math.round(s.avgQuizScore ?? 0)}%</p>
                          </div>
                        </div>
                        {s.role === 'student' && !linkedToMe ? (
                          <button
                            onClick={() => void handleAssignToMyCohort(s)}
                            className="w-full min-h-[44px] inline-flex items-center justify-center gap-1.5 px-3 py-2 rounded-lg border border-slate-700 hover:border-violet-500/60 text-xs font-medium text-slate-200"
                          >
                            <UserPlus className="w-3.5 h-3.5" />
                            Link Cohort
                          </button>
                        ) : linkedToMe ? (
                          <p className="text-xs text-emerald-300 font-medium pt-1">In Your Cohort</p>
                        ) : null}
                      </div>
                    );
                  })}
                </div>

                {/* Desktop Table */}
                <div className="hidden md:block overflow-x-auto">
                  <table className="w-full text-left text-sm">
                    <thead>
                      <tr className="border-b border-slate-800 text-xs text-slate-400">
                        <th className="py-2.5 pr-4 font-medium">Name</th>
                        <th className="py-2.5 pr-4 font-medium">Role</th>
                        <th className="py-2.5 pr-4 font-medium">CEFR</th>
                        <th className="py-2.5 pr-4 font-medium">XP</th>
                        <th className="py-2.5 pr-4 font-medium">Lessons</th>
                        <th className="py-2.5 pr-4 font-medium">Avg Quiz</th>
                        <th className="py-2.5 font-medium">Cohort Link</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-800/70">
                      {students.map((s) => {
                        const linkedToMe = s.assignedTeacherId === user?.uid;
                        return (
                          <tr key={s.uid}>
                            <td className="py-3 pr-4">
                              <p className="text-white font-medium">{s.displayName}</p>
                              <p className="text-xs text-slate-500">{s.email}</p>
                            </td>
                            <td className="py-3 pr-4 text-xs capitalize text-slate-300">{s.role}</td>
                            <td className="py-3 pr-4 text-violet-300 font-medium">{s.cefrLevel}</td>
                            <td className="py-3 pr-4 text-slate-300 tabular-nums">{s.xp}</td>
                            <td className="py-3 pr-4 text-slate-300 tabular-nums">{s.completedLessonsCount ?? 0}</td>
                            <td className="py-3 pr-4 text-sky-300 tabular-nums">{Math.round(s.avgQuizScore ?? 0)}%</td>
                            <td className="py-3">
                              {s.role === 'student' && !linkedToMe ? (
                                <button
                                  onClick={() => void handleAssignToMyCohort(s)}
                                  className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md border border-slate-700 hover:border-violet-500/60 text-xs text-slate-300 hover:text-white"
                                >
                                  <UserPlus className="w-3 h-3" />
                                  Link Cohort
                                </button>
                              ) : linkedToMe ? (
                                <span className="text-xs text-emerald-300 font-medium">In Your Cohort</span>
                              ) : (
                                <span className="text-xs text-slate-500">—</span>
                              )}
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
      )}

      {tab === 'courses' && (
        <div className="grid lg:grid-cols-12 gap-5 sm:gap-6">
          <div className="lg:col-span-5 space-y-5 sm:space-y-6">
            <form
              onSubmit={handleCreateCourse}
              className="rounded-2xl border border-slate-800 bg-[#0b1026] p-4 sm:p-6 space-y-4"
            >
              <h3 className="font-display text-lg font-bold text-white flex items-center gap-2">
                <GraduationCap className="w-5 h-5 text-sky-300" />
                Create Course
              </h3>
              <input
                type="text"
                value={cTitle}
                onChange={(e) => setCTitle(e.target.value)}
                placeholder="Course title (e.g., B2 Business Speaking Cohort)"
                required
                maxLength={120}
                className="w-full px-3.5 py-2.5 rounded-lg bg-[#080d20] border border-slate-800 text-sm text-white"
              />
              <textarea
                value={cDesc}
                onChange={(e) => setCDesc(e.target.value)}
                rows={3}
                maxLength={600}
                placeholder="Course overview and goals..."
                className="w-full px-3.5 py-2.5 rounded-lg bg-[#080d20] border border-slate-800 text-sm text-white"
              />
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <select
                  value={cLevel}
                  onChange={(e) => setCLevel(e.target.value as CefrLevel)}
                  className="px-3 py-2 rounded-lg bg-[#080d20] border border-slate-800 text-xs text-white"
                >
                  {CEFR_LEVELS.map((l) => (
                    <option key={l.code} value={l.code}>
                      {l.code}
                    </option>
                  ))}
                </select>
                <select
                  value={cCategory}
                  onChange={(e) => setCCategory(e.target.value as SkillCategory)}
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
                  min={1}
                  max={5000}
                  value={cMaxStudents}
                  onChange={(e) => setCMaxStudents(Number(e.target.value))}
                  placeholder="Max"
                  className="px-3 py-2 rounded-lg bg-[#080d20] border border-slate-800 text-xs text-white tabular-nums"
                />
              </div>
              <button
                type="submit"
                className="w-full py-2.5 rounded-lg bg-violet-600 hover:bg-violet-500 text-white text-sm font-semibold transition-colors"
              >
                Publish Course
              </button>
            </form>

            {courses.length > 0 && students.length > 0 && (
              <form
                onSubmit={handleEnrollStudentManually}
                className="rounded-2xl border border-slate-800 bg-[#0b1026] p-4 sm:p-6 space-y-4"
              >
                <h3 className="font-display text-base font-bold text-white">Enroll Student in Course</h3>
                <select
                  value={enrollCourseId}
                  onChange={(e) => setEnrollCourseId(e.target.value)}
                  required
                  className="w-full px-3 py-2.5 rounded-lg bg-[#080d20] border border-slate-800 text-xs text-white"
                >
                  <option value="">Select course...</option>
                  {courses.map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.title} ({c.cefrLevel})
                    </option>
                  ))}
                </select>
                <select
                  value={enrollStudentUid}
                  onChange={(e) => setEnrollStudentUid(e.target.value)}
                  required
                  className="w-full px-3 py-2.5 rounded-lg bg-[#080d20] border border-slate-800 text-xs text-white"
                >
                  <option value="">Select student...</option>
                  {students
                    .filter((s) => s.role === 'student')
                    .map((s) => (
                      <option key={s.uid} value={s.uid}>
                        {s.displayName} ({s.cefrLevel})
                      </option>
                    ))}
                </select>
                <button
                  type="submit"
                  className="w-full py-2 rounded-lg border border-sky-500/40 text-sky-200 hover:bg-sky-500/10 text-xs font-semibold transition-colors"
                >
                  Add Enrollment Link
                </button>
              </form>
            )}
          </div>

          <div className="lg:col-span-7 space-y-5 sm:space-y-6">
            <section className="rounded-2xl border border-slate-800 bg-[#0b1026] p-4 sm:p-6 space-y-3">
              <h3 className="font-display text-base sm:text-lg font-bold text-white">Your Courses ({courses.length})</h3>
              {courses.length === 0 ? (
                <p className="text-sm text-slate-400">No courses created yet. Create one on the left.</p>
              ) : (
                courses.map((c) => {
                  const activeCount = enrollments.filter(
                    (e) => e.courseId === c.id && e.status === 'active'
                  ).length;
                  return (
                    <div
                      key={c.id}
                      className="rounded-xl bg-[#080d20] border border-slate-800 p-3.5 sm:p-4 flex items-center justify-between gap-4"
                    >
                      <div className="min-w-0">
                        <p className="text-xs text-sky-300 mb-1">
                          {c.cefrLevel} · {c.category} · {activeCount} enrolled / {c.maxStudents} cap
                        </p>
                        <p className="text-sm font-semibold text-white truncate">{c.title}</p>
                        <p className="text-xs text-slate-400 line-clamp-1 mt-0.5">{c.description}</p>
                      </div>
                      <button
                        onClick={() => void handleDeleteCourse(c.id)}
                        className="p-2 rounded-lg text-slate-400 hover:text-rose-300 hover:bg-rose-500/10 transition-colors shrink-0"
                        aria-label={`Delete ${c.title}`}
                      >
                        <Trash2 className="w-4 h-4" />
                      </button>
                    </div>
                  );
                })
              )}
            </section>

            <section className="rounded-2xl border border-slate-800 bg-[#0b1026] p-4 sm:p-6 space-y-3">
              <h3 className="font-display text-lg font-bold text-white">
                Course Enrollments ({enrollments.length})
              </h3>
              {enrollments.length === 0 ? (
                <p className="text-sm text-slate-400">No students enrolled in your courses yet.</p>
              ) : (
                <div className="divide-y divide-slate-800/70">
                  {enrollments.map((en) => (
                    <div key={en.id} className="py-3 flex items-center justify-between gap-4 text-xs">
                      <div>
                        <p className="text-sm font-medium text-white">{en.studentName}</p>
                        <p className="text-slate-400">
                          {en.courseTitle} · {en.studentCefr || 'B1'}
                        </p>
                      </div>
                      <span className="font-mono text-sky-300 capitalize">
                        {en.status} · {Math.round(en.progressPercent)}%
                      </span>
                    </div>
                  ))}
                </div>
              )}
            </section>
          </div>
        </div>
      )}

      {tab === 'lessons' && (
        <div className="grid lg:grid-cols-12 gap-5 sm:gap-6">
          <form
            onSubmit={handleCreateLesson}
            className="lg:col-span-6 rounded-2xl border border-slate-800 bg-[#0b1026] p-4 sm:p-6 space-y-4"
          >
            <h3 className="font-display text-base sm:text-lg font-bold text-white">Create New Lesson</h3>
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
            {courses.length > 0 && (
              <select
                value={lCourseId}
                onChange={(e) => setLCourseId(e.target.value)}
                className="w-full px-3.5 py-2.5 rounded-lg bg-[#080d20] border border-slate-800 text-xs text-white"
              >
                <option value="">Standalone CEFR curriculum (no course link)</option>
                {courses.map((c) => (
                  <option key={c.id} value={c.id}>
                    Link to Course: {c.title}
                  </option>
                ))}
              </select>
            )}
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

          <section className="lg:col-span-6 rounded-2xl border border-slate-800 bg-[#0b1026] p-4 sm:p-6">
            <div className="flex items-center justify-between gap-3 mb-4">
              <h3 className="font-display text-base sm:text-lg font-bold text-white">
                Your Published Lessons ({lessons.length})
              </h3>
              {hasMoreLessons && (
                <button
                  onClick={() => void handleLoadMoreLessons()}
                  className="text-xs text-sky-300 hover:text-white"
                >
                  Load More
                </button>
              )}
            </div>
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
        <div className="grid lg:grid-cols-12 gap-5 sm:gap-6">
          <form
            onSubmit={handleCreateAssignment}
            className="lg:col-span-5 rounded-2xl border border-slate-800 bg-[#0b1026] p-4 sm:p-6 space-y-4"
          >
            <h3 className="font-display text-base sm:text-lg font-bold text-white">Create Assignment</h3>
            <input
              type="text"
              value={aTitle}
              onChange={(e) => setATitle(e.target.value)}
              placeholder="Assignment title"
              required
              maxLength={120}
              className="w-full px-3.5 py-2.5 rounded-lg bg-[#080d20] border border-slate-800 text-sm text-white"
            />
            {courses.length > 0 && (
              <select
                value={aCourseId}
                onChange={(e) => setACourseId(e.target.value)}
                className="w-full px-3.5 py-2.5 rounded-lg bg-[#080d20] border border-slate-800 text-xs text-white"
              >
                <option value="">General class assignment (all learners)</option>
                {courses.map((c) => (
                  <option key={c.id} value={c.id}>
                    Course: {c.title}
                  </option>
                ))}
              </select>
            )}
            <textarea
              value={aDesc}
              onChange={(e) => setADesc(e.target.value)}
              rows={4}
              maxLength={600}
              placeholder="Instructions for students..."
              className="w-full px-3.5 py-2.5 rounded-lg bg-[#080d20] border border-slate-800 text-sm text-white"
            />
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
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

          <section className="lg:col-span-7 rounded-2xl border border-slate-800 bg-[#0b1026] p-4 sm:p-6 space-y-3">
            <h3 className="font-display text-base sm:text-lg font-bold text-white mb-2">
              Your Assignments ({assignments.length})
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
        <section className="space-y-6">
          {assignmentSubs.length > 0 && (
            <div className="space-y-4">
              <h3 className="font-display text-base font-bold text-white">
                Assignment Submissions ({assignmentSubs.length})
              </h3>
              {assignmentSubs.map((sub) => {
                const draft = assignGradeDrafts[sub.id] || {
                  grade: sub.grade ?? 90,
                  feedback: sub.feedback || '',
                };
                return (
                  <div key={sub.id} className="rounded-2xl border border-slate-800 bg-[#0b1026] p-4 sm:p-6 space-y-3.5 sm:space-y-4">
                    <div className="flex flex-wrap items-center justify-between gap-3">
                      <div>
                        <p className="text-xs text-slate-400">
                          {sub.studentName} · CEFR {sub.cefrLevel} · {sub.wordCount} words
                        </p>
                        <h4 className="font-display text-base font-bold text-white">{sub.assignmentTitle}</h4>
                      </div>
                      <span className="text-xs text-sky-300 font-mono tabular-nums">
                        {sub.status === 'graded'
                          ? `Graded: ${Math.round(sub.grade ?? 0)}%`
                          : 'Awaiting review'}
                      </span>
                    </div>
                    <p className="rounded-xl bg-[#080d20] border border-slate-800 p-3.5 sm:p-4 text-sm text-slate-300 leading-relaxed whitespace-pre-wrap">
                      {sub.content}
                    </p>
                    <div className="grid sm:grid-cols-12 gap-3 items-center">
                      <input
                        type="number"
                        min={0}
                        max={100}
                        value={draft.grade}
                        onChange={(e) =>
                          setAssignGradeDrafts((p) => ({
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
                          setAssignGradeDrafts((p) => ({
                            ...p,
                            [sub.id]: { ...draft, feedback: e.target.value },
                          }))
                        }
                        placeholder="Write assignment feedback..."
                        className="sm:col-span-8 px-3 py-2 rounded-lg bg-[#080d20] border border-slate-700 text-sm text-white"
                      />
                      <button
                        onClick={() => void handleGradeAssignmentSubmission(sub)}
                        className="sm:col-span-2 min-h-[40px] py-2 rounded-lg bg-violet-600 hover:bg-violet-500 text-white text-xs font-semibold transition-colors"
                      >
                        Save Grade
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>
          )}

          <div className="space-y-4">
            <h3 className="font-display text-base font-bold text-white">
              Writing Lab Submissions ({submissions.length})
            </h3>
            {submissions.length === 0 ? (
              <div className="rounded-2xl border border-slate-800 bg-[#0b1026] p-5 sm:p-8 text-center text-sm text-slate-400">
                No student writing submissions awaiting review.
              </div>
            ) : (
              submissions.map((sub) => {
                const draft = gradeDrafts[sub.id] || {
                  grade: sub.teacherGrade ?? sub.aiScore ?? 85,
                  feedback: sub.teacherFeedback || '',
                };
                return (
                  <div key={sub.id} className="rounded-2xl border border-slate-800 bg-[#0b1026] p-4 sm:p-6 space-y-3.5 sm:space-y-4">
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
          </div>
        </section>
      )}

      {tab === 'heatmaps' && (
        <ClassErrorHeatmap
          students={students}
          courses={courses}
          currentTeacherId={user?.uid || ''}
          teacherName={profile?.displayName || 'Instructor'}
          onAssignmentCreated={(msg) => flash(msg)}
        />
      )}
    </div>
  );
}
