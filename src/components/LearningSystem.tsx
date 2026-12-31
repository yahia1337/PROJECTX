import { FormEvent, useEffect, useMemo, useState } from 'react';
import {
  ArrowLeft,
  BookOpen,
  CheckCircle2,
  Clock,
  GraduationCap,
  Search,
  Send,
  Trophy,
} from 'lucide-react';
import {
  addDoc,
  collection,
  deleteDoc,
  doc,
  serverTimestamp,
  setDoc,
  where,
} from 'firebase/firestore';
import { useAuth } from './AuthContext';
import { PaginationBar } from './PaginationBar';
import { db, handleFirestoreError, OperationType, sanitizeDocId } from '../lib/firebase';
import {
  adjustCourseShard,
  fetchPaginatedDocs,
  invalidateCachePrefix,
} from '../lib/firestoreCache';
import { STARTER_CURRICULUM } from '../data/curriculumSeed';
import { sound } from '../lib/sound';
import {
  AssignmentRecord,
  AssignmentSubmissionRecord,
  CEFR_LEVELS,
  CefrLevel,
  CourseRecord,
  EnrollmentRecord,
  LessonItem,
  LessonProgressRecord,
  SKILL_CATEGORIES,
  SkillCategory,
} from '../types/fluentra';

interface LearningSystemProps {
  initialLessonId?: string | null;
  onClearInitialLesson?: () => void;
}

export function LearningSystem({ initialLessonId, onClearInitialLesson }: LearningSystemProps) {
  const { user, profile, isVerified, updateLocalAndRemoteProfile } = useAuth();
  const [lessons, setLessons] = useState<LessonItem[]>(
    STARTER_CURRICULUM.map((l) => ({ ...l }))
  );
  const [courses, setCourses] = useState<CourseRecord[]>([]);
  const [enrollments, setEnrollments] = useState<Record<string, EnrollmentRecord>>({});
  const [progressMap, setProgressMap] = useState<Record<string, LessonProgressRecord>>({});
  const [assignments, setAssignments] = useState<AssignmentRecord[]>([]);
  const [submissionsMap, setSubmissionsMap] = useState<Record<string, AssignmentSubmissionRecord>>({});
  const [selectedCourseId, setSelectedCourseId] = useState<string>('ALL');
  const [selectedLevel, setSelectedLevel] = useState<CefrLevel | 'ALL'>('ALL');
  const [selectedCategory, setSelectedCategory] = useState<SkillCategory | 'ALL'>('ALL');
  const [searchQuery, setSearchQuery] = useState('');
  const [currentPage, setCurrentPage] = useState(1);
  const LESSONS_PER_PAGE = 6;

  // Active lesson view
  const [activeLesson, setActiveLesson] = useState<LessonItem | null>(null);
  const [answers, setAnswers] = useState<Record<number, number>>({});
  const [quizResult, setQuizResult] = useState<{ score: number; submitted: boolean } | null>(null);
  const [saving, setSaving] = useState(false);
  const [saveNotice, setSaveNotice] = useState('');

  // Active assignment submission drawer
  const [activeAssignment, setActiveAssignment] = useState<AssignmentRecord | null>(null);
  const [assignmentDraft, setAssignmentDraft] = useState('');
  const [submittingAssignment, setSubmittingAssignment] = useState(false);
  const [courseBusyId, setCourseBusyId] = useState<string | null>(null);
  const [hubNotice, setHubNotice] = useState('');

  useEffect(() => {
    if (!user) return;
    let active = true;
    const loadData = async () => {
      try {
        const [lessonsPage, coursesPage, enrollPage, progPage, assignPage, subPage] = await Promise.all([
          fetchPaginatedDocs<LessonItem>({
            collectionPath: 'lessons',
            constraints: [where('status', '==', 'published')],
            orderByField: 'difficultyOrder',
            orderDirection: 'asc',
            pageSize: 60,
            cacheKey: 'lessons:published:p1',
            ttlMs: 120_000,
            mapDoc: (d) => ({ id: d.id, ...(d.data() as Omit<LessonItem, 'id'>) }),
          }).catch(() => null),
          fetchPaginatedDocs<CourseRecord>({
            collectionPath: 'courses',
            constraints: [where('status', '==', 'published')],
            orderByField: 'createdAt',
            orderDirection: 'desc',
            pageSize: 20,
            cacheKey: 'courses:published:p1',
            ttlMs: 120_000,
            mapDoc: (d) => ({ id: d.id, ...(d.data() as Omit<CourseRecord, 'id'>) }),
          }).catch(() => null),
          fetchPaginatedDocs<EnrollmentRecord>({
            collectionPath: 'enrollments',
            constraints: [where('studentId', '==', user.uid)],
            orderByField: 'updatedAt',
            orderDirection: 'desc',
            pageSize: 30,
            cacheKey: `enrollments:student:${user.uid}:p1`,
            ttlMs: 45_000,
            mapDoc: (d) => ({ id: d.id, ...(d.data() as Omit<EnrollmentRecord, 'id'>) }),
          }).catch(() => null),
          fetchPaginatedDocs<LessonProgressRecord>({
            collectionPath: 'lessonProgress',
            constraints: [where('userId', '==', user.uid)],
            orderByField: 'updatedAt',
            orderDirection: 'desc',
            pageSize: 60,
            cacheKey: `lessonProgress:${user.uid}:p1`,
            ttlMs: 45_000,
            mapDoc: (d) => ({ id: d.id, ...(d.data() as Omit<LessonProgressRecord, 'id'>) }),
          }).catch((err) => {
            handleFirestoreError(err, OperationType.LIST, 'lessonProgress');
          }),
          fetchPaginatedDocs<AssignmentRecord>({
            collectionPath: 'assignments',
            constraints: [where('status', '==', 'active')],
            orderByField: 'dueDate',
            orderDirection: 'asc',
            pageSize: 18,
            cacheKey: 'assignments:active:p1',
            ttlMs: 60_000,
            mapDoc: (d) => ({ id: d.id, ...(d.data() as Omit<AssignmentRecord, 'id'>) }),
          }).catch(() => null),
          fetchPaginatedDocs<AssignmentSubmissionRecord>({
            collectionPath: 'assignmentSubmissions',
            constraints: [where('studentId', '==', user.uid)],
            orderByField: 'updatedAt',
            orderDirection: 'desc',
            pageSize: 30,
            cacheKey: `assignmentSubmissions:student:${user.uid}:p1`,
            ttlMs: 45_000,
            mapDoc: (d) => ({ id: d.id, ...(d.data() as Omit<AssignmentSubmissionRecord, 'id'>) }),
          }).catch(() => null),
        ]);

        if (!active) return;

        // Merge Firestore published lessons with starter curriculum (Firestore overrides matching IDs)
        const mergedMap = new Map<string, LessonItem>();
        for (const s of STARTER_CURRICULUM) {
          mergedMap.set(s.id, { ...s });
        }
        if (lessonsPage) {
          for (const item of lessonsPage.items) {
            mergedMap.set(item.id, item);
          }
        }
        const merged = Array.from(mergedMap.values()).sort(
          (a, b) => a.difficultyOrder - b.difficultyOrder
        );
        setLessons(merged);

        if (coursesPage) {
          setCourses(coursesPage.items);
        }

        if (enrollPage) {
          const eMap: Record<string, EnrollmentRecord> = {};
          for (const e of enrollPage.items) {
            if (e.status !== 'dropped') eMap[e.courseId] = e;
          }
          setEnrollments(eMap);
        }

        const pMap: Record<string, LessonProgressRecord> = {};
        if (progPage) {
          for (const item of progPage.items) {
            pMap[item.lessonId] = item;
          }
        }
        setProgressMap(pMap);

        if (assignPage) {
          setAssignments(assignPage.items);
        }

        if (subPage) {
          const sMap: Record<string, AssignmentSubmissionRecord> = {};
          for (const s of subPage.items) {
            sMap[s.assignmentId] = s;
          }
          setSubmissionsMap(sMap);
        }
      } catch (err) {
        console.error('Error loading learning hub:', err);
      }
    };
    void loadData();
    return () => {
      active = false;
    };
  }, [user]);

  useEffect(() => {
    if (initialLessonId && lessons.length > 0) {
      const target = lessons.find((l) => l.id === initialLessonId);
      if (target) {
        setActiveLesson(target);
        setAnswers({});
        setQuizResult(null);
        setSaveNotice('');
        onClearInitialLesson?.();
      }
    }
  }, [initialLessonId, lessons, onClearInitialLesson]);

  const filteredLessons = useMemo(() => {
    return lessons.filter((l) => {
      if (selectedCourseId !== 'ALL' && l.courseId !== selectedCourseId) return false;
      if (selectedLevel !== 'ALL' && l.cefrLevel !== selectedLevel) return false;
      if (selectedCategory !== 'ALL' && l.category !== selectedCategory) return false;
      if (
        searchQuery.trim() &&
        !`${l.title} ${l.description} ${l.category}`.toLowerCase().includes(searchQuery.toLowerCase())
      ) {
        return false;
      }
      return true;
    });
  }, [lessons, selectedCourseId, selectedLevel, selectedCategory, searchQuery]);

  useEffect(() => {
    setCurrentPage(1);
  }, [selectedCourseId, selectedLevel, selectedCategory, searchQuery]);

  const totalLessonPages = Math.max(1, Math.ceil(filteredLessons.length / LESSONS_PER_PAGE));
  const safePage = Math.min(currentPage, totalLessonPages);
  const visibleLessons = filteredLessons.slice((safePage - 1) * LESSONS_PER_PAGE, safePage * LESSONS_PER_PAGE);

  const handleToggleEnroll = async (course: CourseRecord) => {
    if (!user) return;
    if (!isVerified) {
      setHubNotice('Verify your email first to enroll in courses.');
      return;
    }
    setCourseBusyId(course.id);
    setHubNotice('');
    const enrollmentId = sanitizeDocId(`${user.uid}_${course.id}`);
    const existing = enrollments[course.id];

    try {
      if (existing) {
        await deleteDoc(doc(db, 'enrollments', enrollmentId));
        void adjustCourseShard(course.id, -1);
        setEnrollments((prev) => {
          const copy = { ...prev };
          delete copy[course.id];
          return copy;
        });
        if (selectedCourseId === course.id) setSelectedCourseId('ALL');
        invalidateCachePrefix('enrollments:');
        setHubNotice(`Left course "${course.title}".`);
      } else {
        const record: Omit<EnrollmentRecord, 'id'> = {
          studentId: user.uid,
          studentName: (profile?.displayName || 'Learner').slice(0, 80),
          studentCefr: profile?.cefrLevel || 'B1',
          teacherId: course.teacherId,
          teacherName: course.teacherName,
          courseId: course.id,
          courseTitle: course.title.slice(0, 120),
          status: 'active',
          progressPercent: 0,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        };
        await setDoc(doc(db, 'enrollments', enrollmentId), record);
        void adjustCourseShard(course.id, 1);
        setEnrollments((prev) => ({
          ...prev,
          [course.id]: { id: enrollmentId, ...record },
        }));
        invalidateCachePrefix('enrollments:');
        sound.playSuccess();
        setHubNotice(`Enrolled in "${course.title}" with ${course.teacherName}.`);
      }
    } catch (err) {
      handleFirestoreError(err, OperationType.WRITE, `enrollments/${enrollmentId}`);
    } finally {
      setCourseBusyId(null);
    }
  };

  const handleSubmitAssignment = async (e: FormEvent) => {
    e.preventDefault();
    if (!user || !activeAssignment) return;
    const text = assignmentDraft.trim();
    if (text.length < 15) {
      setHubNotice('Please write at least 15 characters before submitting your assignment.');
      return;
    }
    if (!isVerified) {
      setHubNotice('Please verify your email address before submitting assignments.');
      return;
    }
    setSubmittingAssignment(true);
    setHubNotice('');

    const submissionId = sanitizeDocId(`${activeAssignment.id}_${user.uid}`);
    const wordCount = Math.max(1, text.split(/\s+/).length);
    const alreadySubmitted = Boolean(submissionsMap[activeAssignment.id]);

    try {
      const payload = {
        assignmentId: activeAssignment.id,
        assignmentTitle: activeAssignment.title.slice(0, 120),
        ...(activeAssignment.courseId ? { courseId: activeAssignment.courseId } : {}),
        studentId: user.uid,
        studentName: (profile?.displayName || 'Learner').slice(0, 80),
        teacherId: activeAssignment.teacherId,
        cefrLevel: activeAssignment.cefrLevel,
        content: text.slice(0, 5000),
        wordCount: Math.min(2000, wordCount),
        status: 'submitted' as const,
        ...(alreadySubmitted
          ? { updatedAt: serverTimestamp() }
          : { submittedAt: serverTimestamp(), updatedAt: serverTimestamp() }),
      };

      await setDoc(doc(db, 'assignmentSubmissions', submissionId), payload, { merge: alreadySubmitted });

      if (!alreadySubmitted) {
        await addDoc(collection(db, 'activities'), {
          userId: user.uid,
          type: 'assignment',
          title: `Submitted assignment: ${activeAssignment.title}`.slice(0, 160),
          xpEarned: 40,
          createdAt: serverTimestamp(),
        });
        await updateLocalAndRemoteProfile({
          xp: (profile?.xp ?? 0) + 40,
        });
      }

      setSubmissionsMap((prev) => ({
        ...prev,
        [activeAssignment.id]: {
          id: submissionId,
          ...payload,
        },
      }));
      invalidateCachePrefix('assignmentSubmissions:');
      invalidateCachePrefix(`activities:${user.uid}`);
      sound.playSuccess();
      setHubNotice(
        alreadySubmitted
          ? 'Updated assignment submission.'
          : 'Assignment submitted to your teacher (+40 XP)!'
      );
      setActiveAssignment(null);
      setAssignmentDraft('');
    } catch (err) {
      handleFirestoreError(err, OperationType.WRITE, `assignmentSubmissions/${submissionId}`);
    } finally {
      setSubmittingAssignment(false);
    }
  };

  const handleOpenLesson = (lesson: LessonItem) => {
    setActiveLesson(lesson);
    setAnswers({});
    setQuizResult(null);
    setSaveNotice('');
  };

  const handleSubmitQuiz = async () => {
    if (!activeLesson || !user) return;
    const questions = activeLesson.quizQuestions || [];
    let score = 100;
    if (questions.length > 0) {
      let correct = 0;
      questions.forEach((q, idx) => {
        if (answers[idx] === q.correctIndex) correct += 1;
      });
      score = Math.round((correct / questions.length) * 100);
    }

    setQuizResult({ score, submitted: true });
    sound.playSuccess();
    const alreadyDone = progressMap[activeLesson.id]?.status === 'completed';
    const earnedXp = alreadyDone ? Math.round(activeLesson.xpReward * 0.25) : activeLesson.xpReward;

    if (!isVerified) {
      setSaveNotice('Quiz scored locally. Verify your email to save progress permanently.');
      return;
    }

    setSaving(true);
    try {
      const progressId = sanitizeDocId(`${user.uid}_${activeLesson.id}`);
      const progressPayload = {
        userId: user.uid,
        lessonId: activeLesson.id,
        ...(activeLesson.courseId ? { courseId: activeLesson.courseId } : {}),
        lessonTitle: activeLesson.title.slice(0, 120),
        cefrLevel: activeLesson.cefrLevel,
        category: activeLesson.category,
        status: 'completed' as const,
        quizScore: score,
        xpEarned: earnedXp,
        completedAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      };

      await setDoc(doc(db, 'lessonProgress', progressId), progressPayload);

      await addDoc(collection(db, 'activities'), {
        userId: user.uid,
        type: 'lesson',
        title: `Completed: ${activeLesson.title}`.slice(0, 160),
        xpEarned: earnedXp,
        score,
        createdAt: serverTimestamp(),
      });

      const nextProgressMap = {
        ...progressMap,
        [activeLesson.id]: {
          id: progressId,
          ...progressPayload,
        },
      };
      const completedEntries = Object.values(nextProgressMap).filter(
        (p) => p.status === 'completed' && Number.isFinite(p.quizScore)
      );
      const prevCount = profile?.completedLessonsCount ?? 0;
      const newCount = alreadyDone ? prevCount : prevCount + 1;
      const prevAvg = profile?.avgQuizScore ?? 0;
      const nextAvg =
        completedEntries.length > 0
          ? Math.round(
              completedEntries.reduce((sum, p) => sum + p.quizScore, 0) / completedEntries.length
            )
          : prevCount > 0 && prevAvg > 0
            ? Math.round((prevAvg * prevCount + score) / (prevCount + 1))
            : score;

      const categoryPatch: Partial<typeof profile> = {
        xp: (profile?.xp ?? 0) + earnedXp,
        completedLessonsCount: newCount,
        avgQuizScore: nextAvg,
        vocabularyLearnedCount:
          (profile?.vocabularyLearnedCount ?? 0) + (alreadyDone ? 0 : 8),
      };

      if (activeLesson.category === 'Grammar') {
        const prevGrammar = profile?.grammarAccuracy ?? 0;
        categoryPatch.grammarAccuracy =
          prevGrammar > 0 ? Math.round((prevGrammar + score) / 2) : score;
      }
      if (activeLesson.category === 'Reading') {
        const prevReading = profile?.readingScore ?? 0;
        categoryPatch.readingScore =
          prevReading > 0 ? Math.round((prevReading + score) / 2) : score;
      }

      await updateLocalAndRemoteProfile(categoryPatch as Record<string, number>);

      setProgressMap((prev) => ({
        ...prev,
        [activeLesson.id]: {
          id: progressId,
          ...progressPayload,
        },
      }));
      invalidateCachePrefix(`lessonProgress:${user.uid}`);
      invalidateCachePrefix(`activities:${user.uid}`);
      invalidateCachePrefix(`progress:lessons:${user.uid}`);
      setSaveNotice(`Progress saved! You earned +${earnedXp} XP.`);
    } catch (err) {
      console.error('Error saving quiz progress:', err);
      setSaveNotice('Unable to save progress right now. Please try again.');
    } finally {
      setSaving(false);
    }
  };

  if (activeLesson) {
    const questions = activeLesson.quizQuestions || [];
    const allAnswered = questions.length === 0 || questions.every((_, i) => answers[i] !== undefined);

    const answeredCount = questions.filter((_, i) => answers[i] !== undefined).length;

    return (
      <div className="space-y-5 sm:space-y-6 max-w-4xl">
        <button
          onClick={() => setActiveLesson(null)}
          className="inline-flex items-center gap-2 min-h-[44px] px-1 text-sm text-slate-400 hover:text-white transition-colors"
        >
          <ArrowLeft className="w-4 h-4" />
          Back to CEFR Curriculum
        </button>

        <article className="rounded-2xl border border-slate-800 bg-[#0b1026] p-4 sm:p-6 lg:p-10">
          <div className="flex flex-wrap items-center gap-2 text-xs text-slate-400 mb-3">
            <span className="text-violet-300 font-medium">{activeLesson.cefrLevel}</span>
            <span>·</span>
            <span>{activeLesson.category}</span>
            <span>·</span>
            <span>{activeLesson.durationMinutes} min</span>
            <span>·</span>
            <span className="font-mono text-sky-300">+{activeLesson.xpReward} XP</span>
          </div>

          <h2 className="font-display text-2xl lg:text-3xl font-bold text-white tracking-tight mb-3">
            {activeLesson.title}
          </h2>
          <p className="text-sm text-slate-300 leading-relaxed mb-6">{activeLesson.description}</p>

          {activeLesson.objectives && activeLesson.objectives.length > 0 && (
            <div className="rounded-xl bg-[#080d20] border border-slate-800 p-5 mb-8">
              <p className="text-xs font-semibold text-sky-300 mb-3">Lesson Objectives</p>
              <ul className="space-y-2 text-sm text-slate-300">
                {activeLesson.objectives.map((obj) => (
                  <li key={obj} className="flex items-start gap-2">
                    <CheckCircle2 className="w-4 h-4 text-violet-400 shrink-0 mt-0.5" />
                    <span>{obj}</span>
                  </li>
                ))}
              </ul>
            </div>
          )}

          {/* Clean Readable Markdown Renderer */}
          <div className="space-y-3.5 text-slate-200 leading-[1.7] max-w-[65ch] text-[15px] sm:text-base mb-10">
            {activeLesson.contentMarkdown.split('\n').map((line, i) => {
              const t = line.trim();
              if (!t) return <div key={i} className="h-2" />;
              if (t.startsWith('## ')) {
                return (
                  <h3 key={i} className="font-display text-lg sm:text-xl font-bold text-white pt-3">
                    {t.slice(3)}
                  </h3>
                );
              }
              if (t.startsWith('### ')) {
                return (
                  <h4 key={i} className="font-display text-base font-semibold text-violet-200 pt-2">
                    {t.slice(4)}
                  </h4>
                );
              }
              if (t.startsWith('> ')) {
                return (
                  <blockquote
                    key={i}
                    className="rounded-xl bg-violet-950/30 border border-violet-500/20 px-4 py-3 text-slate-200 italic text-sm sm:text-[15px]"
                  >
                    {t.slice(2).replace(/\*/g, '')}
                  </blockquote>
                );
              }
              if (t.startsWith('|')) {
                const cells = t.split('|').filter((c) => c.trim() !== '');
                if (cells.every((c) => /^[\s-:]+$/.test(c))) return null;
                return (
                  <div key={i} className="overflow-x-auto">
                    <div className="grid grid-cols-3 gap-3 min-w-[260px] text-xs border-b border-slate-800 py-2">
                      {cells.map((cell, ci) => (
                        <span key={ci} className={ci === 1 ? 'text-sky-300 font-medium' : 'text-slate-300'}>
                          {cell.replace(/\*\*/g, '')}
                        </span>
                      ))}
                    </div>
                  </div>
                );
              }
              if (t.startsWith('- ') || /^\d+\.\s/.test(t)) {
                return (
                  <p key={i} className="pl-4 text-slate-300">
                    • {t.replace(/^(-|\d+\.)\s+/, '').replace(/\*\*/g, '')}
                  </p>
                );
              }
              return (
                <p key={i} className="text-slate-300">
                  {t.replace(/\*\*/g, '')}
                </p>
              );
            })}
          </div>

          {/* Interactive Quiz */}
          <div className="pt-8 border-t border-slate-800">
            <div className="flex items-center justify-between gap-4 mb-5">
              <div>
                <h3 className="font-display text-xl font-bold text-white">Knowledge Check</h3>
                <p className="text-xs text-slate-400 mt-0.5">
                  Complete the quiz to record mastery and earn XP
                </p>
              </div>
              {quizResult?.submitted && (
                <span className="font-mono text-sm font-semibold text-sky-300 tabular-nums">
                  Score: {quizResult.score}%
                </span>
              )}
            </div>

            {questions.length === 0 ? (
              <button
                onClick={() => void handleSubmitQuiz()}
                disabled={saving}
                className="px-5 py-2.5 rounded-lg bg-violet-600 hover:bg-violet-500 text-white text-sm font-semibold transition-colors"
              >
                {saving ? 'Saving...' : 'Mark Lesson Complete'}
              </button>
            ) : (
              <div className="space-y-6">
                {questions.map((q, qi) => {
                  const chosen = answers[qi];
                  return (
                    <div key={qi} className="rounded-xl bg-[#080d20] border border-slate-800 p-5">
                      <p className="text-sm font-semibold text-white mb-4">
                        {qi + 1}. {q.question}
                      </p>
                      <div className="grid sm:grid-cols-2 gap-2.5">
                        {q.options.map((opt, oi) => {
                          const isSelected = chosen === oi;
                          const isCorrect = q.correctIndex === oi;
                          let style = 'border-slate-700 bg-[#0b1026] text-slate-300 hover:border-slate-500';
                          if (quizResult?.submitted) {
                            if (isCorrect) style = 'border-emerald-500/60 bg-emerald-500/15 text-emerald-100';
                            else if (isSelected && !isCorrect) style = 'border-rose-500/60 bg-rose-500/15 text-rose-100';
                          } else if (isSelected) {
                            style = 'border-violet-500 bg-violet-600/20 text-white';
                          }
                          return (
                            <button
                              key={oi}
                              type="button"
                              disabled={quizResult?.submitted}
                              onClick={() => setAnswers((p) => ({ ...p, [qi]: oi }))}
                              className={`text-left px-4 py-3 min-h-[44px] rounded-xl border text-sm transition-colors ${style}`}
                            >
                              {opt}
                            </button>
                          );
                        })}
                      </div>
                      {quizResult?.submitted && (
                        <p className="mt-3 text-xs text-slate-400 leading-relaxed">
                          Explanation: {q.explanation}
                        </p>
                      )}
                    </div>
                  );
                })}

                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                  {!quizResult?.submitted ? (
                    <>
                      <span className="text-xs text-slate-400 tabular-nums">
                        Answered {answeredCount} / {questions.length}
                      </span>
                      <button
                        onClick={() => void handleSubmitQuiz()}
                        disabled={!allAnswered || saving}
                        className="w-full sm:w-auto min-h-[44px] px-6 py-2.5 rounded-xl bg-violet-600 hover:bg-violet-500 text-white text-sm font-semibold transition-colors disabled:opacity-50"
                      >
                        {saving ? 'Saving Result...' : 'Submit Quiz & Complete Lesson'}
                      </button>
                    </>
                  ) : (
                    <button
                      onClick={() => setActiveLesson(null)}
                      className="w-full sm:w-auto min-h-[44px] inline-flex items-center justify-center gap-2 px-6 py-2.5 rounded-xl bg-violet-600 hover:bg-violet-500 text-white text-sm font-semibold transition-colors"
                    >
                      <Trophy className="w-4 h-4" />
                      Back to Curriculum
                    </button>
                  )}

                  {saveNotice && (
                    <span className="text-xs text-emerald-300">{saveNotice}</span>
                  )}
                </div>
              </div>
            )}
          </div>
        </article>
      </div>
    );
  }

  return (
    <div className="space-y-8">
      {hubNotice && (
        <div className="rounded-xl bg-emerald-500/10 border border-emerald-500/30 px-4 py-3 text-xs text-emerald-200 flex items-center gap-2">
          <CheckCircle2 className="w-4 h-4 shrink-0" />
          <span>{hubNotice}</span>
        </div>
      )}

      {/* Teacher Courses Catalog & Enrollment */}
      {courses.length > 0 && (
        <section className="rounded-2xl border border-slate-800 bg-[#0b1026] p-5 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-2">
              <GraduationCap className="w-4 h-4 text-sky-300" />
              <h3 className="font-display text-base font-bold text-white">Guided Teacher Courses</h3>
            </div>
            {selectedCourseId !== 'ALL' && (
              <button
                onClick={() => setSelectedCourseId('ALL')}
                className="text-xs text-sky-300 hover:text-white"
              >
                Show all courses
              </button>
            )}
          </div>

          <div className="flex overflow-x-auto no-scrollbar snap-rail -mx-4 px-4 gap-3 md:mx-0 md:px-0 md:grid md:grid-cols-2 lg:grid-cols-3">
            {courses.map((course) => {
              const enrolled = Boolean(enrollments[course.id]);
              const isSelected = selectedCourseId === course.id;
              return (
                <div
                  key={course.id}
                  className={`w-[80vw] max-w-[300px] shrink-0 snap-start md:w-auto md:max-w-none rounded-xl border p-4 flex flex-col justify-between gap-3 transition-colors ${
                    isSelected
                      ? 'border-violet-500 bg-violet-950/20'
                      : 'border-slate-800 bg-[#080d20]'
                  }`}
                >
                  <div>
                    <p className="text-xs text-sky-300 mb-1">
                      {course.cefrLevel} · {course.category} · {course.teacherName}
                    </p>
                    <p className="text-sm font-semibold text-white mb-1">{course.title}</p>
                    <p className="text-xs text-slate-400 line-clamp-2">{course.description}</p>
                  </div>
                  <div className="flex items-center justify-between gap-2 pt-2 border-t border-slate-800/80">
                    <button
                      onClick={() => setSelectedCourseId(isSelected ? 'ALL' : course.id)}
                      className="min-h-[40px] px-2 -ml-2 rounded-lg text-xs text-slate-300 hover:text-white font-medium"
                    >
                      {isSelected ? 'Clear Filter' : 'Filter Lessons'}
                    </button>
                    <button
                      onClick={() => void handleToggleEnroll(course)}
                      disabled={courseBusyId === course.id}
                      className={`min-h-[40px] px-3.5 py-2 rounded-lg text-xs font-semibold transition-colors ${
                        enrolled
                          ? 'bg-emerald-500/15 text-emerald-200 border border-emerald-500/40'
                          : 'bg-violet-600 hover:bg-violet-500 text-white'
                      }`}
                    >
                      {courseBusyId === course.id
                        ? 'Updating...'
                        : enrolled
                          ? 'Enrolled'
                          : 'Enroll'}
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        </section>
      )}

      {/* Teacher Assignments Strip + Interactive Submission */}
      {assignments.length > 0 && (
        <section className="rounded-2xl border border-violet-500/30 bg-violet-950/20 p-4 sm:p-5 space-y-3.5 sm:space-y-4">
          <p className="text-xs font-semibold text-violet-300">Active Assignments from Your Teacher</p>
          <div className="flex overflow-x-auto no-scrollbar snap-rail -mx-4 px-4 gap-3 md:mx-0 md:px-0 md:grid md:grid-cols-2 lg:grid-cols-3">
            {assignments.slice(0, 6).map((a) => {
              const sub = submissionsMap[a.id];
              return (
                <div key={a.id} className="w-[80vw] max-w-[300px] shrink-0 snap-start md:w-auto md:max-w-none rounded-xl bg-[#0b1026] border border-slate-800 p-4 flex flex-col justify-between gap-3">
                  <div>
                    <p className="text-xs text-slate-400 mb-1">
                      {a.cefrLevel} · {a.category} · Due {a.dueDate}
                    </p>
                    <p className="text-sm font-semibold text-white mb-1">{a.title}</p>
                    <p className="text-xs text-slate-400 line-clamp-2">{a.description}</p>
                  </div>

                  {sub ? (
                    <div className="pt-2 border-t border-slate-800/80 space-y-1">
                      <div className="flex items-center justify-between text-xs min-h-[36px]">
                        <span className="text-emerald-300 font-medium capitalize">
                          {sub.status === 'graded' && typeof sub.grade === 'number'
                            ? `Graded: ${Math.round(sub.grade)}%`
                            : 'Submitted'}
                        </span>
                        {sub.status === 'submitted' && (
                          <button
                            onClick={() => {
                              setActiveAssignment(a);
                              setAssignmentDraft(sub.content);
                            }}
                            className="min-h-[38px] px-2 -mr-2 rounded-lg text-sky-300 hover:text-white font-medium"
                          >
                            Edit Response
                          </button>
                        )}
                      </div>
                      {sub.feedback && (
                        <p className="text-[11px] text-slate-300 line-clamp-2">
                          Feedback: {sub.feedback}
                        </p>
                      )}
                    </div>
                  ) : (
                    <button
                      onClick={() => {
                        setActiveAssignment(a);
                        setAssignmentDraft('');
                      }}
                      className="w-full min-h-[42px] py-2 rounded-lg bg-violet-600/25 hover:bg-violet-600 text-violet-100 text-xs font-semibold border border-violet-500/40 transition-colors"
                    >
                      Submit Assignment
                    </button>
                  )}
                </div>
              );
            })}
          </div>

          {activeAssignment && (
            <form
              onSubmit={handleSubmitAssignment}
              className="rounded-xl border border-violet-500/40 bg-[#0b1026] p-4 sm:p-5 space-y-3"
            >
              <div className="flex items-center justify-between gap-3">
                <div>
                  <p className="text-xs text-sky-300">
                    Submitting to {activeAssignment.teacherName} · {activeAssignment.cefrLevel}
                  </p>
                  <h4 className="font-display text-sm font-bold text-white">{activeAssignment.title}</h4>
                </div>
                <button
                  type="button"
                  onClick={() => setActiveAssignment(null)}
                  className="min-h-[40px] px-2 text-xs text-slate-400 hover:text-white"
                >
                  Cancel
                </button>
              </div>
              <textarea
                value={assignmentDraft}
                onChange={(e) => setAssignmentDraft(e.target.value)}
                rows={4}
                required
                maxLength={5000}
                placeholder="Write your assignment response here..."
                className="w-full px-3.5 py-2.5 rounded-lg bg-[#080d20] border border-slate-700 text-sm text-white placeholder-slate-500 focus:outline-none focus:border-violet-500"
              />
              <div className="flex justify-end">
                <button
                  type="submit"
                  disabled={submittingAssignment}
                  className="w-full sm:w-auto min-h-[44px] inline-flex items-center justify-center gap-2 px-4 py-2 rounded-lg bg-violet-600 hover:bg-violet-500 text-white text-xs font-semibold transition-colors disabled:opacity-50"
                >
                  <Send className="w-3.5 h-3.5" />
                  {submittingAssignment ? 'Submitting...' : 'Send to Teacher'}
                </button>
              </div>
            </form>
          )}
        </section>
      )}

      {/* Filter Toolbar */}
      <section className="space-y-3.5 sm:space-y-4">
        <div className="flex flex-col md:flex-row md:items-center justify-between gap-3 sm:gap-4">
          <div className="flex items-center gap-1 p-1 rounded-xl bg-[#0b1026] border border-slate-800 overflow-x-auto no-scrollbar snap-rail max-w-full">
            <button
              onClick={() => {
                setSelectedLevel('ALL');
                setCurrentPage(1);
              }}
              className={`px-3 py-2 min-h-[40px] shrink-0 snap-start rounded-lg text-xs font-semibold transition-colors whitespace-nowrap ${
                selectedLevel === 'ALL' ? 'bg-violet-600 text-white' : 'text-slate-400 hover:text-white'
              }`}
            >
              All Levels
            </button>
            {CEFR_LEVELS.map((l) => (
              <button
                key={l.code}
                onClick={() => {
                  setSelectedLevel(l.code);
                  setCurrentPage(1);
                }}
                className={`px-3 py-2 min-h-[40px] shrink-0 snap-start rounded-lg text-xs font-semibold transition-colors whitespace-nowrap ${
                  selectedLevel === l.code ? 'bg-violet-600 text-white' : 'text-slate-400 hover:text-white'
                }`}
              >
                {l.code}
              </button>
            ))}
          </div>

          <div className="relative w-full md:w-72">
            <Search className="w-4 h-4 text-slate-500 absolute left-3 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Search lessons..."
              className="w-full min-h-[44px] pl-9 pr-3 py-2 rounded-xl bg-[#0b1026] border border-slate-800 text-sm text-white placeholder-slate-500 focus:outline-none focus:border-violet-500"
            />
          </div>
        </div>

        <div className="flex items-center gap-2 overflow-x-auto no-scrollbar snap-rail pb-1 sm:pb-0 sm:flex-wrap max-w-full">
          <button
            onClick={() => setSelectedCategory('ALL')}
            className={`text-xs px-3.5 py-2 min-h-[40px] shrink-0 snap-start rounded-xl border transition-colors whitespace-nowrap ${
              selectedCategory === 'ALL'
                ? 'border-sky-500/50 bg-sky-500/15 text-sky-200'
                : 'border-slate-800 text-slate-400 hover:text-white'
            }`}
          >
            All Skills
          </button>
          {SKILL_CATEGORIES.map((cat) => (
            <button
              key={cat}
              onClick={() => setSelectedCategory(cat)}
              className={`text-xs px-3.5 py-2 min-h-[40px] shrink-0 snap-start rounded-xl border transition-colors whitespace-nowrap ${
                selectedCategory === cat
                  ? 'border-sky-500/50 bg-sky-500/15 text-sky-200'
                  : 'border-slate-800 text-slate-400 hover:text-white'
              }`}
            >
              {cat}
            </button>
          ))}
        </div>
      </section>

      {/* Lesson Grid */}
      {filteredLessons.length === 0 ? (
        <div className="rounded-2xl border border-dashed border-slate-800 p-12 text-center">
          <BookOpen className="w-8 h-8 text-slate-600 mx-auto mb-3" />
          <p className="text-sm font-medium text-white">No lessons match these filters</p>
          <p className="text-xs text-slate-400 mt-1">Try switching CEFR level or clearing your search query.</p>
        </div>
      ) : (
        <div className="space-y-5 sm:space-y-6">
          <div className="grid md:grid-cols-2 lg:grid-cols-3 gap-3.5 sm:gap-5">
            {visibleLessons.map((lesson) => {
              const prog = progressMap[lesson.id];
              const isCompleted = prog?.status === 'completed';
              return (
                <div
                  key={lesson.id}
                  onClick={() => handleOpenLesson(lesson)}
                  role="button"
                  tabIndex={0}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' || e.key === ' ') handleOpenLesson(lesson);
                  }}
                  className="rounded-2xl border border-slate-800 bg-[#0b1026] hover:border-violet-500/50 p-4 sm:p-6 flex flex-col justify-between transition-colors cursor-pointer"
                >
                  <div>
                    <div className="flex items-center justify-between gap-2 text-xs text-slate-400 mb-2.5 sm:mb-3">
                      <span>
                        {lesson.cefrLevel} · {lesson.category}
                      </span>
                      {isCompleted && (
                        <span className="inline-flex items-center gap-1 text-emerald-400 font-medium">
                          <CheckCircle2 className="w-3.5 h-3.5" />
                          {Math.round(prog.quizScore)}%
                        </span>
                      )}
                    </div>
                    <h3 className="font-display text-base sm:text-lg font-bold text-white mb-1.5 sm:mb-2 leading-snug">
                      {lesson.title}
                    </h3>
                    <p className="text-xs sm:text-sm text-slate-400 leading-relaxed line-clamp-2 mb-4 sm:mb-6">
                      {lesson.description}
                    </p>
                  </div>

                  <div className="pt-4 border-t border-slate-800/80 flex items-center justify-between text-xs text-slate-400">
                    <span className="inline-flex items-center gap-1.5">
                      <Clock className="w-3.5 h-3.5" />
                      {lesson.durationMinutes} min
                    </span>
                    <span className="font-mono text-sky-300 tabular-nums">+{lesson.xpReward} XP</span>
                  </div>
                </div>
              );
            })}
          </div>

          <PaginationBar
            currentPage={safePage}
            totalItems={filteredLessons.length}
            pageSize={LESSONS_PER_PAGE}
            onPageChange={(page) => {
              setCurrentPage(page);
              if (typeof window !== 'undefined') {
                window.scrollTo({ top: 0, behavior: 'smooth' });
              }
            }}
            itemLabel="lessons"
          />
        </div>
      )}
    </div>
  );
}
