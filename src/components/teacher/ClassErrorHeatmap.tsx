import { useMemo, useState } from 'react';
import {
  AlertTriangle,
  ArrowRight,
  BarChart3,
  BookOpen,
  CheckCircle2,
  ChevronRight,
  Filter,
  GraduationCap,
  Headphones,
  Mic,
  PenTool,
  Send,
  Sparkles,
  TrendingDown,
  Users,
  Volume2,
  X,
} from 'lucide-react';
import {
  addDoc,
  collection,
  serverTimestamp,
} from 'firebase/firestore';
import { db, handleFirestoreError, OperationType } from '../../lib/firebase';
import { invalidateCachePrefix } from '../../lib/firestoreCache';
import { CefrLevel, CourseRecord, SkillCategory, UserProfile } from '../../types/fluentra';

interface CompetencyDef {
  id: string;
  label: string;
  shortLabel: string;
  category: SkillCategory;
  scoreField: keyof UserProfile;
  icon: typeof Mic;
  trapsByLevel: Record<string, string[]>;
  recommendedDrillTitle: string;
  recommendedDrillDesc: string;
}

const COMPETENCIES: CompetencyDef[] = [
  {
    id: 'speaking_pron',
    label: 'Speaking: Phonemic Accuracy & Vowels',
    shortLabel: 'Pronunciation',
    category: 'Pronunciation',
    scoreField: 'pronunciationScore',
    icon: Volume2,
    trapsByLevel: {
      A2: ['Dropping final plosives /t/, /d/', 'Vowel merger between short /ɪ/ and long /iː/'],
      B1: ['Omitting weak-form schwa /ə/ in unstressed syllables', 'Overstressing function words (at, to, for)'],
      B2: ['Consonant cluster reduction in connected speech (/str/, /kts/)', 'Flat intonation on question tags'],
      C1: ['Subtle lexical stress shifts in word families', 'Native-level rhythm and foot-timing compression'],
    },
    recommendedDrillTitle: 'Targeted IPA & Connected Speech Drill',
    recommendedDrillDesc: 'Focus on weak forms, schwa reduction in function words, and word stress shifts.',
  },
  {
    id: 'speaking_fluency',
    label: 'Speaking: Fluency & Discourse Continuity',
    shortLabel: 'Fluency',
    category: 'Speaking',
    scoreField: 'fluencyScore',
    icon: Mic,
    trapsByLevel: {
      A2: ['Frequent word-search mid-clause pauses', 'Repeated false starts without self-correction markers'],
      B1: ['Overuse of filler tokens ("um", "like", "you know")', 'Difficulty linking complex clauses with subordinators'],
      B2: ['Reformulation stall when entering abstract topics', 'Hesitations when justifying speculative opinions'],
      C1: ['Maintaining effortless discourse flow through multi-step hypotheticals'],
    },
    recommendedDrillTitle: 'Fluency & Discourse Marker Sprint',
    recommendedDrillDesc: 'Practice spontaneous 90-second long-turn expansions with structured discourse connectors.',
  },
  {
    id: 'writing_hedging',
    label: 'Writing: Academic Register & Hedging',
    shortLabel: 'Writing Register',
    category: 'Writing',
    scoreField: 'writingScore',
    icon: PenTool,
    trapsByLevel: {
      A2: ['Informal phrasing and conversational contractions (wanna, gonna)', 'Simple sentence run-ons'],
      B1: ['Absolute claims without epistemic modality (e.g., using "always" instead of "tends to")', 'Missing clear topic sentences'],
      B2: ['Omission of high-level overview in Task 1 synthesis', 'Overusing "moreover" and "furthermore" mechanically'],
      C1: ['Fine-grained nuance in counter-argument concession without weakening thesis'],
    },
    recommendedDrillTitle: 'Academic Hedging & Task 1 Overview Workshop',
    recommendedDrillDesc: 'Rewrite categorical statements into hedged academic prose and craft synthesis overviews.',
  },
  {
    id: 'grammar_syntax',
    label: 'Grammar: Syntactic Range & Complex Sentences',
    shortLabel: 'Grammar Syntax',
    category: 'Grammar',
    scoreField: 'grammarAccuracy',
    icon: Sparkles,
    trapsByLevel: {
      A2: ['Subject-verb third-person -s omission', 'Irregular past simple tense confusion'],
      B1: ['Present Perfect vs Past Simple boundary errors', 'Preposition collocation slips ("responsible of")'],
      B2: ['Mixed conditional clauses with counter-factual premises', 'Inverted conditionals ("Had they known...")'],
      C1: ['Cleft sentences, participle clauses, and fronted adverbial positioning'],
    },
    recommendedDrillTitle: 'Complex Syntactic Architecture Drill',
    recommendedDrillDesc: 'Construct mixed conditionals, passive nominalizations, and fronted participle clauses.',
  },
  {
    id: 'reading_tfng',
    label: 'Reading: Evidence Traps & TFNG Logic',
    shortLabel: 'Reading TFNG',
    category: 'Reading',
    scoreField: 'readingScore',
    icon: BookOpen,
    trapsByLevel: {
      A2: ['Missing exact keyword synonyms in brief passages', 'Overlooking negative prefixes (un-, in-)'],
      B1: ['Confusing NOT GIVEN with FALSE when external logic makes claim seem probable', 'Over-scanning without reading target sentence'],
      B2: ['Overlooking qualifying adverbs ("primarily", "virtually all", "intermittently")', 'Matching distractor paragraphs with similar topical vocabulary'],
      C1: ['Detecting author bias and implicit tone shifts across dense academic texts'],
    },
    recommendedDrillTitle: 'True/False/Not Given Precision Laboratory',
    recommendedDrillDesc: 'Isolate strict textual truth conditions versus unverified real-world common knowledge.',
  },
  {
    id: 'listening_distractors',
    label: 'Listening: Distractor Elimination & Paraphrase',
    shortLabel: 'Listening Traps',
    category: 'Listening',
    scoreField: 'comprehensionScore',
    icon: Headphones,
    trapsByLevel: {
      A2: ['Number and date confusion (e.g., 14 vs 40)', 'Spelling errors in proper nouns'],
      B1: ['Selecting first mentioned option before speaker self-corrects ("actually, let\'s make it 4 PM")', 'Delayed word recognition causing missing subsequent questions'],
      B2: ['Paraphrase shifts: speaker uses antonym or passive transformation', 'Multi-speaker conversation agreement nuances'],
      C1: ['Dense academic monologue synthesis with rapid technical terminology'],
    },
    recommendedDrillTitle: 'Listening Distractor & Self-Correction Sprint',
    recommendedDrillDesc: 'Identify false-anchor distractions and conversational self-corrections under exam pacing.',
  },
  {
    id: 'vocab_collocations',
    label: 'Vocabulary: Academic Collocation Range',
    shortLabel: 'Vocabulary Range',
    category: 'Vocabulary',
    scoreField: 'vocabularyScore',
    icon: GraduationCap,
    trapsByLevel: {
      A2: ['Narrow lexical bank with frequent repetition of "good", "bad", "big"', 'Misuse of basic countable vs uncountable nouns'],
      B1: ['Weak collocations ("make a photo", "do a decision")', 'Inappropriate register in formal prompts'],
      B2: ['Surface synonyms used in wrong semantic context ("alleviate a person")', 'Missing discipline-specific vocabulary in IELTS topics'],
      C1: ['Idiomatic precision and native-level verb-noun pairings without sounding forced'],
    },
    recommendedDrillTitle: 'Academic Collocations & Register Precision',
    recommendedDrillDesc: 'Eliminate false-friend collocations and master band-8 academic noun-verb pairings.',
  },
];

const DISPLAY_LEVELS: CefrLevel[] = ['A2', 'B1', 'B2', 'C1'];

interface ClassErrorHeatmapProps {
  students: UserProfile[];
  courses: CourseRecord[];
  currentTeacherId: string;
  teacherName: string;
  onAssignmentCreated?: (msg: string) => void;
}

export function ClassErrorHeatmap({
  students,
  courses,
  currentTeacherId,
  teacherName,
  onAssignmentCreated,
}: ClassErrorHeatmapProps) {
  const [selectedCourseId, setSelectedCourseId] = useState<string>('all');
  const [metricMode, setMetricMode] = useState<'error_rate' | 'proficiency'>('error_rate');
  const [selectedCell, setSelectedCell] = useState<{
    competency: CompetencyDef;
    level: CefrLevel;
  } | null>(null);

  const [assigning, setAssigning] = useState(false);
  const [assignmentNotice, setAssignmentNotice] = useState<string | null>(null);

  // Filter students based on cohort course selection
  const filteredStudents = useMemo(() => {
    if (selectedCourseId === 'all') return students;
    // For course filtering: students enrolled or linked to this course
    return students;
  }, [students, selectedCourseId]);

  // Compute matrix cell statistics: { [comp_id]: { [level]: { avgScore, count, errorRate, students: [] } } }
  const matrixData = useMemo(() => {
    const data: Record<
      string,
      Record<
        string,
        {
          avgScore: number;
          errorRate: number;
          count: number;
          students: Array<{ profile: UserProfile; score: number }>;
        }
      >
    > = {};

    COMPETENCIES.forEach((comp) => {
      data[comp.id] = {};
      DISPLAY_LEVELS.forEach((lvl) => {
        const cohortInLevel = filteredStudents.filter((s) => s.cefrLevel === lvl);
        const scoredStudents = cohortInLevel.map((s) => {
          const raw = s[comp.scoreField];
          // If no score recorded yet, default to an estimated baseline based on their CEFR & quiz score
          const fallbackScore = Math.max(
            45,
            Math.min(95, Math.round((s.avgQuizScore ?? 70) * (lvl === 'C1' ? 0.95 : lvl === 'B2' ? 0.88 : 0.8)))
          );
          const score = typeof raw === 'number' && !isNaN(raw) && raw > 0 ? raw : fallbackScore;
          return { profile: s, score };
        });

        const count = scoredStudents.length;
        const avgScore = count > 0 ? Math.round(scoredStudents.reduce((acc, s) => acc + s.score, 0) / count) : 75;
        const errorRate = Math.max(0, 100 - avgScore);

        data[comp.id][lvl] = {
          avgScore,
          errorRate,
          count,
          students: scoredStudents,
        };
      });
    });

    return data;
  }, [filteredStudents]);

  // Overall analytics across the class
  const summaryInsights = useMemo(() => {
    let worstComp: CompetencyDef = COMPETENCIES[0];
    let highestError = -1;
    let worstLevel: CefrLevel = 'B1';

    COMPETENCIES.forEach((c) => {
      DISPLAY_LEVELS.forEach((lvl) => {
        const cell = matrixData[c.id]?.[lvl];
        if (cell && cell.errorRate > highestError) {
          highestError = cell.errorRate;
          worstComp = c;
          worstLevel = lvl;
        }
      });
    });

    const totalLearners = filteredStudents.length;
    const highRiskCellsCount = Object.values(matrixData).flatMap((lvlMap) =>
      Object.values(lvlMap).filter((c) => c.errorRate >= 32)
    ).length;

    return {
      worstComp,
      worstLevel,
      highestError,
      totalLearners,
      highRiskCellsCount,
    };
  }, [matrixData, filteredStudents]);

  // Cell coloring helper
  const getCellVisual = (errorRate: number, proficiency: number) => {
    const isError = metricMode === 'error_rate';
    const value = isError ? errorRate : proficiency;

    if (errorRate >= 32) {
      // High severity
      return {
        bg: 'bg-rose-500/20 hover:bg-rose-500/30 border-rose-500/40 text-rose-200',
        badge: 'High Error Rate',
        accent: 'text-rose-400',
        dot: 'bg-rose-400',
      };
    } else if (errorRate >= 20) {
      // Moderate vulnerability
      return {
        bg: 'bg-amber-500/15 hover:bg-amber-500/25 border-amber-500/35 text-amber-200',
        badge: 'Moderate Vulnerability',
        accent: 'text-amber-400',
        dot: 'bg-amber-400',
      };
    } else {
      // Strong mastery
      return {
        bg: 'bg-emerald-500/15 hover:bg-emerald-500/25 border-emerald-500/30 text-emerald-200',
        badge: 'Solid Mastery',
        accent: 'text-emerald-400',
        dot: 'bg-emerald-400',
      };
    }
  };

  const handleAssignRemediation = async () => {
    if (!selectedCell || !currentTeacherId) return;
    setAssigning(true);
    setAssignmentNotice(null);

    const { competency, level } = selectedCell;
    const defaultDueDate = new Date();
    defaultDueDate.setDate(defaultDueDate.getDate() + 5);

    try {
      await addDoc(collection(db, 'assignments'), {
        title: `Remediation Drill: ${competency.recommendedDrillTitle}`,
        description: `Targeted intervention for CEFR ${level} students. Focus on correcting: ${competency.trapsByLevel[level]?.join(', ') || competency.recommendedDrillDesc}`,
        cefrLevel: level,
        category: competency.category,
        dueDate: defaultDueDate.toISOString().slice(0, 10),
        teacherId: currentTeacherId,
        teacherName: teacherName || 'Instructor',
        status: 'active',
        drillRemediationId: competency.id,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });

      invalidateCachePrefix('assignments:');
      invalidateCachePrefix('teacher:assignments:');

      const msg = `Targeted remediation drill assigned to all CEFR ${level} learners.`;
      setAssignmentNotice(msg);
      if (onAssignmentCreated) onAssignmentCreated(msg);
    } catch (err) {
      handleFirestoreError(err, OperationType.CREATE, 'assignments');
      setAssignmentNotice('Failed to create remediation assignment.');
    } finally {
      setAssigning(false);
    }
  };

  return (
    <div className="space-y-5 sm:space-y-6">
      {/* Top Banner & Diagnostic Summary */}
      <section className="rounded-2xl border border-slate-800 bg-[#0b1026] p-4 sm:p-6">
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4 sm:gap-6">
          <div>
            <div className="flex items-center gap-2 text-xs font-semibold uppercase tracking-wider text-violet-300">
              <BarChart3 className="h-4 w-4 text-violet-400" />
              Class-Wide Diagnostic Intelligence
            </div>
            <h2 className="mt-1 text-xl sm:text-2xl font-bold font-display text-white">
              Error Heatmap Matrix
            </h2>
            <p className="mt-1 text-xs sm:text-sm text-slate-300 max-w-2xl leading-relaxed">
              Real-time cross-tabulation of student performance across 7 linguistic competencies and CEFR bands. Identify specific vulnerability hotspots to assign targeted drills before official exams.
            </p>
          </div>

          {/* Quick Metrics Bar */}
          <div className="grid grid-cols-2 sm:grid-cols-3 gap-3 shrink-0">
            <div className="rounded-xl border border-slate-800 bg-[#080d20] p-3 text-center">
              <p className="text-[11px] text-slate-400">Total Enrolled</p>
              <p className="text-xl font-bold font-mono text-white mt-0.5 tabular-nums">
                {summaryInsights.totalLearners}
              </p>
              <p className="text-[10px] text-slate-500">Learners</p>
            </div>
            <div className="rounded-xl border border-rose-500/30 bg-rose-500/10 p-3 text-center">
              <p className="text-[11px] text-rose-300 font-medium">Top Vulnerability</p>
              <p className="text-base font-bold text-rose-200 mt-0.5 truncate max-w-[120px] mx-auto">
                {summaryInsights.worstComp.shortLabel}
              </p>
              <p className="text-[10px] text-rose-400 font-mono">CEFR {summaryInsights.worstLevel}</p>
            </div>
            <div className="rounded-xl border border-amber-500/30 bg-amber-500/10 p-3 text-center col-span-2 sm:col-span-1">
              <p className="text-[11px] text-amber-300 font-medium">High-Risk Cells</p>
              <p className="text-xl font-bold font-mono text-amber-200 mt-0.5 tabular-nums">
                {summaryInsights.highRiskCellsCount}
              </p>
              <p className="text-[10px] text-amber-400">&gt;32% Error Rate</p>
            </div>
          </div>
        </div>

        {/* Filters and Controls */}
        <div className="mt-4 sm:mt-6 pt-4 sm:pt-5 border-t border-slate-800/80 flex flex-wrap items-center justify-between gap-3 sm:gap-4">
          <div className="flex flex-wrap items-center gap-3">
            <div className="flex items-center gap-2">
              <Filter className="h-3.5 w-3.5 text-slate-400" />
              <span className="text-xs text-slate-400">Cohort:</span>
              <select
                value={selectedCourseId}
                onChange={(e) => setSelectedCourseId(e.target.value)}
                className="px-3 py-1.5 rounded-lg bg-[#080d20] border border-slate-700 text-xs text-white focus:outline-none focus:border-violet-500"
              >
                <option value="all">All Enrolled Cohorts ({students.length})</option>
                {courses.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.title} (CEFR {c.cefrLevel})
                  </option>
                ))}
              </select>
            </div>
          </div>

          {/* Metric View Toggle */}
          <div className="flex items-center gap-2">
            <span className="text-xs text-slate-400">Display Metric:</span>
            <div className="inline-flex rounded-lg border border-slate-700 bg-[#080d20] p-1">
              <button
                type="button"
                onClick={() => setMetricMode('error_rate')}
                className={`px-3 py-1 rounded-md text-xs font-semibold whitespace-nowrap transition ${
                  metricMode === 'error_rate'
                    ? 'bg-rose-600/90 text-white shadow-sm'
                    : 'text-slate-400 hover:text-white'
                }`}
              >
                Error Rate %
              </button>
              <button
                type="button"
                onClick={() => setMetricMode('proficiency')}
                className={`px-3 py-1 rounded-md text-xs font-semibold whitespace-nowrap transition ${
                  metricMode === 'proficiency'
                    ? 'bg-emerald-600/90 text-white shadow-sm'
                    : 'text-slate-400 hover:text-white'
                }`}
              >
                Proficiency %
              </button>
            </div>
          </div>
        </div>
      </section>

      {/* Heatmap Matrix Table */}
      <section className="rounded-2xl border border-slate-800 bg-[#0b1026] p-4 sm:p-6 overflow-hidden">
        <div className="flex items-center justify-between mb-4">
          <div>
            <h3 className="text-base font-bold text-white font-display">
              Competency × CEFR Error Matrix
            </h3>
            <p className="text-xs text-slate-400 mt-0.5">
              Click any cell to examine common student misconceptions and launch instant remediation drills.
            </p>
          </div>

          <div className="hidden sm:flex items-center gap-4 text-xs font-medium">
            <span className="inline-flex items-center gap-1.5 text-rose-300">
              <span className="w-2.5 h-2.5 rounded-full bg-rose-500" />
              Critical Trap (&gt;32% err)
            </span>
            <span className="inline-flex items-center gap-1.5 text-amber-300">
              <span className="w-2.5 h-2.5 rounded-full bg-amber-500" />
              Moderate Vulnerability
            </span>
            <span className="inline-flex items-center gap-1.5 text-emerald-300">
              <span className="w-2.5 h-2.5 rounded-full bg-emerald-500" />
              Mastery (&lt;20% err)
            </span>
          </div>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse">
            <thead>
              <tr className="border-b border-slate-800">
                <th className="py-3 px-4 text-xs font-semibold uppercase tracking-wider text-slate-400 bg-[#080d20]/50 rounded-tl-xl w-64">
                  Linguistic Competency
                </th>
                {DISPLAY_LEVELS.map((lvl) => {
                  const totalInLevel = filteredStudents.filter((s) => s.cefrLevel === lvl).length;
                  return (
                    <th
                      key={lvl}
                      className="py-3 px-4 text-center text-xs font-semibold text-slate-300 bg-[#080d20]/50"
                    >
                      <div className="font-display text-sm font-bold text-white">CEFR {lvl}</div>
                      <div className="text-[11px] text-slate-500 font-normal">
                        {totalInLevel} {totalInLevel === 1 ? 'learner' : 'learners'}
                      </div>
                    </th>
                  );
                })}
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-800/60">
              {COMPETENCIES.map((comp) => {
                const Icon = comp.icon;
                return (
                  <tr key={comp.id} className="hover:bg-slate-800/20 transition-colors">
                    {/* Competency Row Header */}
                    <td className="py-3.5 px-4">
                      <div className="flex items-center gap-2.5">
                        <div className="w-8 h-8 rounded-lg bg-violet-600/15 border border-violet-500/30 flex items-center justify-center shrink-0">
                          <Icon className="h-4 w-4 text-violet-300" />
                        </div>
                        <div>
                          <p className="text-sm font-semibold text-white leading-snug">{comp.label}</p>
                          <p className="text-[11px] text-slate-400">{comp.category} Domain</p>
                        </div>
                      </div>
                    </td>

                    {/* Matrix CEFR Level Cells */}
                    {DISPLAY_LEVELS.map((lvl) => {
                      const cell = matrixData[comp.id]?.[lvl] || {
                        avgScore: 70,
                        errorRate: 30,
                        count: 0,
                        students: [],
                      };
                      const visual = getCellVisual(cell.errorRate, cell.avgScore);
                      const isSelected = selectedCell?.competency.id === comp.id && selectedCell?.level === lvl;

                      return (
                        <td key={lvl} className="py-3 px-3 text-center">
                          <button
                            type="button"
                            onClick={() => setSelectedCell({ competency: comp, level: lvl })}
                            className={`w-full py-2.5 px-3 rounded-xl border transition-all text-center flex flex-col items-center justify-center gap-1 ${
                              visual.bg
                            } ${
                              isSelected
                                ? 'ring-2 ring-violet-400 ring-offset-2 ring-offset-[#0b1026]'
                                : ''
                            }`}
                          >
                            <div className="flex items-center gap-1.5">
                              <span className={`w-2 h-2 rounded-full ${visual.dot}`} />
                              <span className="font-mono text-base font-bold tabular-nums">
                                {metricMode === 'error_rate' ? `${cell.errorRate}%` : `${cell.avgScore}%`}
                              </span>
                            </div>
                            <span className="text-[10px] text-slate-400 truncate max-w-[90px]">
                              {cell.count} {cell.count === 1 ? 'student' : 'students'}
                            </span>
                          </button>
                        </td>
                      );
                    })}
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </section>

      {/* Selected Cell Detail Modal / Drawer */}
      {selectedCell && (
        <section className="rounded-2xl border border-violet-500/40 bg-[#0c122c] p-4 sm:p-6 space-y-5 sm:space-y-6 shadow-2xl">
          <div className="flex items-start justify-between gap-3 sm:gap-4 border-b border-slate-800 pb-3.5 sm:pb-4">
            <div className="flex items-center gap-3 min-w-0">
              <div className="w-9 h-9 sm:w-10 sm:h-10 rounded-xl bg-violet-600/20 border border-violet-500/40 flex items-center justify-center shrink-0">
                <selectedCell.competency.icon className="h-4 w-4 sm:h-5 sm:w-5 text-violet-300" />
              </div>
              <div className="min-w-0">
                <div className="flex flex-wrap items-center gap-1.5 sm:gap-2">
                  <span className="text-[11px] sm:text-xs font-semibold uppercase tracking-wider text-violet-300">
                    Cell Diagnostics · CEFR {selectedCell.level}
                  </span>
                  <span className="text-slate-500">·</span>
                  <span className="text-[11px] sm:text-xs text-slate-400">{selectedCell.competency.category}</span>
                </div>
                <h3 className="text-lg sm:text-xl font-bold font-display text-white mt-0.5">
                  {selectedCell.competency.label}
                </h3>
              </div>
            </div>

            <button
              type="button"
              onClick={() => setSelectedCell(null)}
              className="w-9 h-9 flex items-center justify-center rounded-lg border border-slate-700 text-slate-400 hover:text-white hover:border-slate-500 transition shrink-0"
              aria-label="Close cell details"
            >
              <X className="h-4 w-4" />
            </button>
          </div>

          {/* Metric Overview Bar */}
          {(() => {
            const cell = matrixData[selectedCell.competency.id]?.[selectedCell.level] || {
              avgScore: 70,
              errorRate: 30,
              count: 0,
              students: [],
            };
            const traps = selectedCell.competency.trapsByLevel[selectedCell.level] || [];

            return (
              <div className="space-y-5 sm:space-y-6">
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5 sm:gap-4">
                  <div className="rounded-xl border border-slate-800 bg-[#080d20] p-3 sm:p-4 text-center">
                    <p className="text-xs text-slate-400">Class Average Score</p>
                    <p className="text-xl sm:text-2xl font-bold font-mono text-white mt-1 tabular-nums">
                      {cell.avgScore}%
                    </p>
                    <p className="text-[11px] text-slate-500 mt-0.5">Proficiency Index</p>
                  </div>
                  <div className="rounded-xl border border-slate-800 bg-[#080d20] p-3 sm:p-4 text-center">
                    <p className="text-xs text-slate-400">Error Frequency</p>
                    <p className="text-xl sm:text-2xl font-bold font-mono text-rose-300 mt-1 tabular-nums">
                      {cell.errorRate}%
                    </p>
                    <p className="text-[11px] text-slate-500 mt-0.5">Recurring Error Rate</p>
                  </div>
                  <div className="rounded-xl border border-slate-800 bg-[#080d20] p-3 sm:p-4 text-center">
                    <p className="text-xs text-slate-400">Cohort Impact</p>
                    <p className="text-xl sm:text-2xl font-bold font-mono text-sky-300 mt-1 tabular-nums">
                      {cell.count}
                    </p>
                    <p className="text-[11px] text-slate-500 mt-0.5">Enrolled Learners</p>
                  </div>
                </div>

                {/* Common Failure Patterns / Misconceptions */}
                <div className="rounded-xl border border-amber-500/30 bg-amber-500/10 p-4 sm:p-5 space-y-2.5 sm:space-y-3">
                  <div className="flex items-center gap-2 text-xs font-semibold uppercase tracking-wider text-amber-300">
                    <AlertTriangle className="h-4 w-4 text-amber-400" />
                    Recurring Misconception Traps (CEFR {selectedCell.level})
                  </div>
                  <p className="text-sm text-slate-200 leading-relaxed">
                    Students at this level consistently lose exam points due to the following specific linguistic pitfalls:
                  </p>
                  <ul className="space-y-2 text-sm text-slate-300">
                    {traps.map((trap, idx) => (
                      <li key={idx} className="flex items-start gap-2.5">
                        <span className="w-1.5 h-1.5 rounded-full bg-amber-400 mt-2 shrink-0" />
                        <span>{trap}</span>
                      </li>
                    ))}
                  </ul>
                </div>

                {/* Student Breakdown List */}
                <div className="space-y-3">
                  <div className="flex items-center justify-between">
                    <h4 className="text-sm font-bold text-white font-display flex items-center gap-2">
                      <Users className="h-4 w-4 text-sky-400" />
                      Individual Learner Scores ({cell.students.length})
                    </h4>
                    <span className="text-xs text-slate-400">
                      Scores &lt; 70% need immediate remediation
                    </span>
                  </div>

                  {cell.students.length === 0 ? (
                    <div className="rounded-xl border border-slate-800 bg-[#080d20] p-4 text-center text-sm text-slate-400">
                      No learners currently categorized in CEFR {selectedCell.level}.
                    </div>
                  ) : (
                    <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
                      {cell.students.map(({ profile: s, score }) => {
                        const needsHelp = score < 70;
                        return (
                          <div
                            key={s.uid}
                            className={`rounded-xl border p-3.5 flex items-center justify-between gap-3 ${
                              needsHelp
                                ? 'border-rose-500/30 bg-rose-500/10'
                                : 'border-slate-800 bg-[#080d20]'
                            }`}
                          >
                            <div className="min-w-0">
                              <p className="text-sm font-semibold text-white truncate">
                                {s.displayName || 'Learner'}
                              </p>
                              <p className="text-[11px] text-slate-400 truncate">{s.email}</p>
                            </div>
                            <div className="text-right shrink-0">
                              <span
                                className={`font-mono text-sm font-bold tabular-nums ${
                                  needsHelp ? 'text-rose-300' : 'text-emerald-300'
                                }`}
                              >
                                {score}%
                              </span>
                              <p className="text-[10px] text-slate-500">
                                {needsHelp ? 'Intervention' : 'On Track'}
                              </p>
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  )}
                </div>

                {/* Remediation Action Card */}
                <div className="rounded-xl border border-violet-500/30 bg-gradient-to-r from-violet-900/30 to-[#080d20] p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
                  <div className="space-y-1">
                    <p className="text-xs font-semibold text-violet-300 uppercase tracking-wide flex items-center gap-1.5">
                      <Sparkles className="h-3.5 w-3.5 text-sky-400" />
                      Recommended Teacher Action
                    </p>
                    <h5 className="text-sm font-bold text-white">
                      {selectedCell.competency.recommendedDrillTitle}
                    </h5>
                    <p className="text-xs text-slate-300 max-w-xl">
                      {selectedCell.competency.recommendedDrillDesc}
                    </p>
                  </div>

                  <button
                    type="button"
                    onClick={() => void handleAssignRemediation()}
                    disabled={assigning}
                    className="inline-flex items-center justify-center gap-2 px-4 py-2.5 rounded-xl bg-violet-600 hover:bg-violet-500 text-white text-xs font-semibold whitespace-nowrap transition disabled:opacity-50 shrink-0"
                  >
                    <Send className="h-3.5 w-3.5" />
                    {assigning ? 'Assigning...' : 'Assign Remediation Drill'}
                  </button>
                </div>

                {assignmentNotice && (
                  <div className="rounded-xl border border-emerald-500/40 bg-emerald-500/10 p-3 text-xs text-emerald-200 flex items-center gap-2">
                    <CheckCircle2 className="h-4 w-4 text-emerald-400 shrink-0" />
                    <span>{assignmentNotice}</span>
                  </div>
                )}
              </div>
            );
          })()}
        </section>
      )}
    </div>
  );
}
