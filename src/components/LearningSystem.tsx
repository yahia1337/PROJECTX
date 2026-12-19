import { useEffect, useMemo, useState } from 'react';
import {
  ArrowLeft,
  BookOpen,
  CheckCircle2,
  Clock,
  Search,
  Trophy,
} from 'lucide-react';
import {
  addDoc,
  collection,
  doc,
  getDocs,
  limit,
  query,
  serverTimestamp,
  setDoc,
  where,
} from 'firebase/firestore';
import { useAuth } from './AuthContext';
import { db, handleFirestoreError, OperationType, sanitizeDocId } from '../lib/firebase';
import { STARTER_CURRICULUM } from '../data/curriculumSeed';
import { sound } from '../lib/sound';
import {
  AssignmentRecord,
  CEFR_LEVELS,
  CefrLevel,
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
  const [progressMap, setProgressMap] = useState<Record<string, LessonProgressRecord>>({});
  const [assignments, setAssignments] = useState<AssignmentRecord[]>([]);
  const [selectedLevel, setSelectedLevel] = useState<CefrLevel | 'ALL'>('ALL');
  const [selectedCategory, setSelectedCategory] = useState<SkillCategory | 'ALL'>('ALL');
  const [searchQuery, setSearchQuery] = useState('');
  const [activeLesson, setActiveLesson] = useState<LessonItem | null>(null);
  const [answers, setAnswers] = useState<Record<number, number>>({});
  const [quizResult, setQuizResult] = useState<{ score: number; submitted: boolean } | null>(null);
  const [saving, setSaving] = useState(false);
  const [saveNotice, setSaveNotice] = useState('');

  useEffect(() => {
    if (!user) return;
    let active = true;
    const loadData = async () => {
      try {
        const [lessonsSnap, progSnap, assignSnap] = await Promise.all([
          getDocs(
            query(
              collection(db, 'lessons'),
              where('status', '==', 'published'),
              limit(60)
            )
          ).catch(() => null),
          getDocs(
            query(collection(db, 'lessonProgress'), where('userId', '==', user.uid), limit(60))
          ).catch((err) => {
            handleFirestoreError(err, OperationType.LIST, 'lessonProgress');
          }),
          getDocs(
            query(collection(db, 'assignments'), where('status', '==', 'active'), limit(10))
          ).catch(() => null),
        ]);

        if (!active) return;

        // Merge Firestore published lessons with starter curriculum (Firestore overrides matching IDs)
        const mergedMap = new Map<string, LessonItem>();
        for (const s of STARTER_CURRICULUM) {
          mergedMap.set(s.id, { ...s });
        }
        if (lessonsSnap) {
          for (const d of lessonsSnap.docs) {
            mergedMap.set(d.id, { id: d.id, ...(d.data() as Omit<LessonItem, 'id'>) });
          }
        }
        const merged = Array.from(mergedMap.values()).sort(
          (a, b) => a.difficultyOrder - b.difficultyOrder
        );
        setLessons(merged);

        const pMap: Record<string, LessonProgressRecord> = {};
        if (progSnap) {
          for (const d of progSnap.docs) {
            const data = d.data() as Omit<LessonProgressRecord, 'id'>;
            pMap[data.lessonId] = { id: d.id, ...data };
          }
        }
        setProgressMap(pMap);

        if (assignSnap) {
          setAssignments(
            assignSnap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<AssignmentRecord, 'id'>) }))
          );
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
  }, [lessons, selectedLevel, selectedCategory, searchQuery]);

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

      const prevCount = profile?.completedLessonsCount ?? 0;
      const newCount = alreadyDone ? prevCount : prevCount + 1;
      const prevAvg = profile?.avgQuizScore ?? score;
      const nextAvg = Math.round((prevAvg + score) / 2);

      const categoryPatch: Partial<typeof profile> = {
        xp: (profile?.xp ?? 0) + earnedXp,
        completedLessonsCount: newCount,
        avgQuizScore: nextAvg,
        vocabularyLearnedCount:
          (profile?.vocabularyLearnedCount ?? 0) + (alreadyDone ? 0 : 8),
      };

      if (activeLesson.category === 'Grammar') {
        categoryPatch.grammarAccuracy = Math.round(((profile?.grammarAccuracy || score) + score) / 2);
      }
      if (activeLesson.category === 'Reading') {
        categoryPatch.readingScore = Math.round(((profile?.readingScore || score) + score) / 2);
      }

      await updateLocalAndRemoteProfile(categoryPatch as Record<string, number>);

      setProgressMap((prev) => ({
        ...prev,
        [activeLesson.id]: {
          id: progressId,
          ...progressPayload,
        },
      }));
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

    return (
      <div className="space-y-6 max-w-4xl">
        <button
          onClick={() => setActiveLesson(null)}
          className="inline-flex items-center gap-2 text-sm text-slate-400 hover:text-white transition-colors"
        >
          <ArrowLeft className="w-4 h-4" />
          Back to CEFR Curriculum
        </button>

        <article className="rounded-2xl border border-slate-800 bg-[#0b1026] p-6 lg:p-10">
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
          <div className="space-y-3 text-slate-200 leading-relaxed text-[15px] mb-10">
            {activeLesson.contentMarkdown.split('\n').map((line, i) => {
              const t = line.trim();
              if (!t) return <div key={i} className="h-2" />;
              if (t.startsWith('## ')) {
                return (
                  <h3 key={i} className="font-display text-xl font-bold text-white pt-3">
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
                    className="rounded-lg bg-violet-950/30 border border-violet-500/20 px-4 py-3 text-slate-200 italic"
                  >
                    {t.slice(2).replace(/\*/g, '')}
                  </blockquote>
                );
              }
              if (t.startsWith('|')) {
                const cells = t.split('|').filter((c) => c.trim() !== '');
                if (cells.every((c) => /^[\s-:]+$/.test(c))) return null;
                return (
                  <div key={i} className="grid grid-cols-3 gap-3 text-xs border-b border-slate-800 py-2">
                    {cells.map((cell, ci) => (
                      <span key={ci} className={ci === 1 ? 'text-sky-300 font-medium' : 'text-slate-300'}>
                        {cell.replace(/\*\*/g, '')}
                      </span>
                    ))}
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
                              className={`text-left px-4 py-2.5 rounded-lg border text-sm transition-colors ${style}`}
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

                <div className="flex flex-wrap items-center gap-4">
                  {!quizResult?.submitted ? (
                    <button
                      onClick={() => void handleSubmitQuiz()}
                      disabled={!allAnswered || saving}
                      className="px-6 py-2.5 rounded-lg bg-violet-600 hover:bg-violet-500 text-white text-sm font-semibold transition-colors disabled:opacity-50"
                    >
                      {saving ? 'Saving Result...' : 'Submit Quiz & Complete Lesson'}
                    </button>
                  ) : (
                    <button
                      onClick={() => setActiveLesson(null)}
                      className="inline-flex items-center gap-2 px-6 py-2.5 rounded-lg bg-violet-600 hover:bg-violet-500 text-white text-sm font-semibold transition-colors"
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
      {/* Teacher Assignments Strip */}
      {assignments.length > 0 && (
        <section className="rounded-2xl border border-violet-500/30 bg-violet-950/20 p-5">
          <p className="text-xs font-semibold text-violet-300 mb-3">Active Assignments from Your Teacher</p>
          <div className="grid md:grid-cols-2 lg:grid-cols-3 gap-3">
            {assignments.slice(0, 3).map((a) => (
              <div key={a.id} className="rounded-lg bg-[#0b1026] border border-slate-800 p-4">
                <p className="text-xs text-slate-400 mb-1">
                  {a.cefrLevel} · {a.category} · Due {a.dueDate}
                </p>
                <p className="text-sm font-semibold text-white mb-1">{a.title}</p>
                <p className="text-xs text-slate-400 line-clamp-2">{a.description}</p>
              </div>
            ))}
          </div>
        </section>
      )}

      {/* Filter Toolbar */}
      <section className="space-y-4">
        <div className="flex flex-col md:flex-row md:items-center justify-between gap-4">
          <div className="flex flex-wrap items-center gap-1 p-1 rounded-xl bg-[#0b1026] border border-slate-800">
            <button
              onClick={() => setSelectedLevel('ALL')}
              className={`px-3 py-1.5 rounded-lg text-xs font-semibold transition-colors whitespace-nowrap ${
                selectedLevel === 'ALL' ? 'bg-violet-600 text-white' : 'text-slate-400 hover:text-white'
              }`}
            >
              All Levels
            </button>
            {CEFR_LEVELS.map((l) => (
              <button
                key={l.code}
                onClick={() => setSelectedLevel(l.code)}
                className={`px-3 py-1.5 rounded-lg text-xs font-semibold transition-colors whitespace-nowrap ${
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
              className="w-full pl-9 pr-3 py-2 rounded-lg bg-[#0b1026] border border-slate-800 text-sm text-white placeholder-slate-500 focus:outline-none focus:border-violet-500"
            />
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            onClick={() => setSelectedCategory('ALL')}
            className={`text-xs px-3 py-1.5 rounded-md border transition-colors whitespace-nowrap ${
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
              className={`text-xs px-3 py-1.5 rounded-md border transition-colors whitespace-nowrap ${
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
        <div className="grid md:grid-cols-2 lg:grid-cols-3 gap-5">
          {filteredLessons.map((lesson) => {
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
                className="rounded-2xl border border-slate-800 bg-[#0b1026] hover:border-violet-500/50 p-6 flex flex-col justify-between transition-colors cursor-pointer"
              >
                <div>
                  <div className="flex items-center justify-between gap-2 text-xs text-slate-400 mb-3">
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
                  <h3 className="font-display text-lg font-bold text-white mb-2 leading-snug">
                    {lesson.title}
                  </h3>
                  <p className="text-sm text-slate-400 leading-relaxed line-clamp-2 mb-6">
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
      )}
    </div>
  );
}
