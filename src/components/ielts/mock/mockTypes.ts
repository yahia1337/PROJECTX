import {
  IeltsListeningQuestionType,
  IeltsReadingQuestionType,
  IeltsSkill,
  IeltsSpeakingEvaluation,
  IeltsTrack,
  IeltsWritingCriteria,
  IeltsWritingEvaluation,
  IeltsWritingTask,
  roundToHalfBand,
} from '../../../types/ielts';

export type MockSimulationFormat = 'full' | 'focused';

export interface MockSectionTimingPlan {
  listeningSeconds: number;
  readingSeconds: number;
  writingSeconds: number;
  speakingSeconds: number;
}

export const MOCK_TIMING_PLANS: Record<MockSimulationFormat, MockSectionTimingPlan> = {
  full: {
    listeningSeconds: 30 * 60,
    readingSeconds: 60 * 60,
    writingSeconds: 60 * 60,
    speakingSeconds: 14 * 60,
  },
  focused: {
    listeningSeconds: 10 * 60,
    readingSeconds: 20 * 60,
    writingSeconds: 30 * 60,
    speakingSeconds: 10 * 60,
  },
};

export interface MockListeningItemOutcome {
  globalNumber: number;
  sectionNumber: 1 | 2 | 3 | 4;
  sectionTitle: string;
  questionId: string;
  type: IeltsListeningQuestionType;
  prompt: string;
  userAnswer: string;
  acceptedAnswers: string[];
  correct: boolean;
  evidenceLine: string;
  rationale: string;
}

export interface MockListeningSectionStat {
  sectionNumber: 1 | 2 | 3 | 4;
  title: string;
  rawScore: number;
  maxScore: number;
  accuracyPct: number;
  practiceBand: number;
}

export interface MockListeningBreakdown {
  practiceBand: number;
  rawScore: number;
  maxScore: number;
  accuracyPct: number;
  durationSeconds: number;
  allottedSeconds: number;
  timedOut: boolean;
  sectionStats: MockListeningSectionStat[];
  byQuestionType: Array<{
    type: IeltsListeningQuestionType;
    label: string;
    correct: number;
    total: number;
    accuracyPct: number;
  }>;
  items: MockListeningItemOutcome[];
}

export interface MockReadingItemOutcome {
  globalNumber: number;
  passageIndex: number;
  passageTitle: string;
  questionId: string;
  type: IeltsReadingQuestionType;
  prompt: string;
  userAnswer: string;
  acceptedAnswers: string[];
  correct: boolean;
  paragraphRef: string;
  rationale: string;
}

export interface MockReadingPassageStat {
  passageIndex: number;
  passageId: string;
  title: string;
  rawScore: number;
  maxScore: number;
  accuracyPct: number;
  practiceBand: number;
}

export interface MockReadingBreakdown {
  practiceBand: number;
  rawScore: number;
  maxScore: number;
  accuracyPct: number;
  durationSeconds: number;
  allottedSeconds: number;
  timedOut: boolean;
  passageStats: MockReadingPassageStat[];
  byQuestionType: Array<{
    type: IeltsReadingQuestionType;
    label: string;
    correct: number;
    total: number;
    accuracyPct: number;
  }>;
  items: MockReadingItemOutcome[];
}

export interface MockWritingTaskOutcome {
  task: IeltsWritingTask;
  weight: number;
  responseText: string;
  wordCount: number;
  skippedOrMinimal: boolean;
  evaluation: IeltsWritingEvaluation;
}

export interface MockWritingBreakdown {
  practiceBand: number;
  combinedCriteria: IeltsWritingCriteria;
  totalWordCount: number;
  durationSeconds: number;
  allottedSeconds: number;
  timedOut: boolean;
  task1?: MockWritingTaskOutcome;
  task2: MockWritingTaskOutcome;
}

export interface MockSpeakingBreakdown {
  title: string;
  practiceBand: number;
  durationSeconds: number;
  allottedSeconds: number;
  evaluation: IeltsSpeakingEvaluation;
}

export interface MockFullScoreReport {
  format: MockSimulationFormat;
  track: IeltsTrack;
  completedAtIso: string;
  overallPracticeBand: number;
  cefrEquivalent: string;
  targetBand: number;
  totalDurationSeconds: number;
  allottedTotalSeconds: number;
  listening: MockListeningBreakdown;
  reading: MockReadingBreakdown;
  writing: MockWritingBreakdown;
  speaking: MockSpeakingBreakdown;
}

export function combineWritingTasksBand(
  task1: IeltsWritingEvaluation | null,
  task2: IeltsWritingEvaluation
): { band: number; criteria: IeltsWritingCriteria } {
  if (!task1) {
    return {
      band: roundToHalfBand(task2.practiceBand),
      criteria: { ...task2.criteria },
    };
  }
  const weightedBand = roundToHalfBand((task1.practiceBand + 2 * task2.practiceBand) / 3);
  const criteria: IeltsWritingCriteria = {
    taskResponse: roundToHalfBand(
      (task1.criteria.taskResponse + 2 * task2.criteria.taskResponse) / 3
    ),
    coherenceCohesion: roundToHalfBand(
      (task1.criteria.coherenceCohesion + 2 * task2.criteria.coherenceCohesion) / 3
    ),
    lexicalResource: roundToHalfBand(
      (task1.criteria.lexicalResource + 2 * task2.criteria.lexicalResource) / 3
    ),
    grammaticalRange: roundToHalfBand(
      (task1.criteria.grammaticalRange + 2 * task2.criteria.grammaticalRange) / 3
    ),
  };
  return { band: weightedBand, criteria };
}

export function buildMockScoreNarrative(report: MockFullScoreReport): {
  strengths: string[];
  improvements: string[];
  weakestSkill: IeltsSkill;
  strongestSkill: IeltsSkill;
  weakestSubCriterion: { area: string; band: number; advice: string } | null;
} {
  const skills: Array<{ skill: IeltsSkill; band: number }> = [
    { skill: 'listening', band: report.listening.practiceBand },
    { skill: 'reading', band: report.reading.practiceBand },
    { skill: 'writing', band: report.writing.practiceBand },
    { skill: 'speaking', band: report.speaking.practiceBand },
  ];
  const sorted = [...skills].sort((a, b) => a.band - b.band);
  const weakestSkill = sorted[0].skill;
  const strongestSkill = sorted[sorted.length - 1].skill;

  const criterionCandidates: Array<{ area: string; band: number; advice: string }> = [
    {
      area: 'Writing · Task Achievement / Response',
      band: report.writing.combinedCriteria.taskResponse,
      advice: 'Ensure Task 1 includes a clear overview and Task 2 develops every part of the prompt with specific evidence.',
    },
    {
      area: 'Writing · Coherence & Cohesion',
      band: report.writing.combinedCriteria.coherenceCohesion,
      advice: 'Anchor each body paragraph with one clear topic sentence and vary referencing beyond mechanical linkers.',
    },
    {
      area: 'Writing · Lexical Resource',
      band: report.writing.combinedCriteria.lexicalResource,
      advice: 'Replace repetitive general verbs with accurate academic or formal collocations.',
    },
    {
      area: 'Writing · Grammatical Range & Accuracy',
      band: report.writing.combinedCriteria.grammaticalRange,
      advice: 'Proofread complex clauses, subject-verb agreement, and punctuation in the final 4 minutes.',
    },
    {
      area: 'Speaking · Fluency & Coherence',
      band: report.speaking.evaluation.criteria.fluencyCoherence,
      advice: 'Extend Part 2 and Part 3 turns using natural discourse markers rather than stopping after one sentence.',
    },
    {
      area: 'Speaking · Lexical Resource',
      band: report.speaking.evaluation.criteria.lexicalResource,
      advice: 'Paraphrase prompt keywords naturally and weave in topic-specific idioms or collocations.',
    },
    {
      area: 'Speaking · Grammatical Range',
      band: report.speaking.evaluation.criteria.grammaticalRange,
      advice: 'Mix tense shifts cleanly (past narration vs present reflection and conditionals) across Part 2/3.',
    },
    {
      area: 'Speaking · Pronunciation',
      band: report.speaking.evaluation.criteria.pronunciation,
      advice: 'Maintain steady phrasing, word stress, and sentence-level intonation on contrast clauses.',
    },
  ];
  const weakestSubCriterion =
    criterionCandidates.sort((a, b) => a.band - b.band)[0] ?? null;

  const strengths: string[] = [
    `Strongest simulated section: ${strongestSkill.toUpperCase()} (Band ${sorted[sorted.length - 1].band.toFixed(1)}).`,
    `Listening accuracy: ${report.listening.rawScore}/${report.listening.maxScore} (${report.listening.accuracyPct}%).`,
    `Reading accuracy: ${report.reading.rawScore}/${report.reading.maxScore} (${report.reading.accuracyPct}%).`,
  ];

  const improvements: string[] = [
    `Highest-leverage gain: lift ${weakestSkill.toUpperCase()} (Band ${sorted[0].band.toFixed(1)}) toward your ${report.targetBand.toFixed(1)} target.`,
  ];
  if (weakestSubCriterion) {
    improvements.push(`${weakestSubCriterion.area} (Band ${weakestSubCriterion.band.toFixed(1)}): ${weakestSubCriterion.advice}`);
  }
  const worstListeningFmt = [...report.listening.byQuestionType].sort(
    (a, b) => a.accuracyPct - b.accuracyPct
  )[0];
  if (worstListeningFmt && worstListeningFmt.accuracyPct < 75) {
    improvements.push(
      `Listening ${worstListeningFmt.label}: ${worstListeningFmt.accuracyPct}% accuracy — drill distractor spotting.`
    );
  }
  const worstReadingFmt = [...report.reading.byQuestionType].sort(
    (a, b) => a.accuracyPct - b.accuracyPct
  )[0];
  if (worstReadingFmt && worstReadingFmt.accuracyPct < 75) {
    improvements.push(
      `Reading ${worstReadingFmt.label}: ${worstReadingFmt.accuracyPct}% accuracy — verify paragraph evidence before committing.`
    );
  }

  return {
    strengths: strengths.slice(0, 6),
    improvements: improvements.slice(0, 6),
    weakestSkill,
    strongestSkill,
    weakestSubCriterion,
  };
}

export function exportMockReportMarkdown(report: MockFullScoreReport, candidateName: string): string {
  const mins = Math.max(1, Math.round(report.totalDurationSeconds / 60));
  const lines: string[] = [
    `# Fluentra IELTS Timed Mock Examination Report`,
    ``,
    `- Candidate: ${candidateName}`,
    `- Module Track: ${report.track === 'academic' ? 'Academic' : 'General Training'}`,
    `- Simulation Format: ${report.format === 'full' ? 'Full-Length Standard Exam' : 'Focused 4-Skill Mock'}`,
    `- Date: ${new Date(report.completedAtIso).toLocaleString()}`,
    `- Total Time Used: ${mins} min`,
    `- Overall Practice Band Estimate: ${report.overallPracticeBand.toFixed(1)} (${report.cefrEquivalent})`,
    `- Target Band: ${report.targetBand.toFixed(1)}`,
    ``,
    `> Notice: This is a simulated Practice Band Estimate for study guidance, not an official IELTS test score.`,
    ``,
    `## Section Bands`,
    `- Listening: ${report.listening.practiceBand.toFixed(1)} (${report.listening.rawScore}/${report.listening.maxScore}, ${report.listening.accuracyPct}%)`,
    `- Reading: ${report.reading.practiceBand.toFixed(1)} (${report.reading.rawScore}/${report.reading.maxScore}, ${report.reading.accuracyPct}%)`,
    `- Writing: ${report.writing.practiceBand.toFixed(1)} (${report.writing.totalWordCount} total words)`,
    `- Speaking: ${report.speaking.practiceBand.toFixed(1)}`,
    ``,
    `## Writing Criteria (Weighted)`,
    `- Task Achievement / Response: ${report.writing.combinedCriteria.taskResponse.toFixed(1)}`,
    `- Coherence & Cohesion: ${report.writing.combinedCriteria.coherenceCohesion.toFixed(1)}`,
    `- Lexical Resource: ${report.writing.combinedCriteria.lexicalResource.toFixed(1)}`,
    `- Grammatical Range & Accuracy: ${report.writing.combinedCriteria.grammaticalRange.toFixed(1)}`,
    ``,
    `## Speaking Criteria`,
    `- Fluency & Coherence: ${report.speaking.evaluation.criteria.fluencyCoherence.toFixed(1)}`,
    `- Lexical Resource: ${report.speaking.evaluation.criteria.lexicalResource.toFixed(1)}`,
    `- Grammatical Range & Accuracy: ${report.speaking.evaluation.criteria.grammaticalRange.toFixed(1)}`,
    `- Pronunciation: ${report.speaking.evaluation.criteria.pronunciation.toFixed(1)}`,
    ``,
    `## Examiner Summaries`,
    `- Writing Task 2: ${report.writing.task2.evaluation.examinerSummary}`,
    ...(report.writing.task1
      ? [`- Writing Task 1: ${report.writing.task1.evaluation.examinerSummary}`]
      : []),
    `- Speaking: ${report.speaking.evaluation.examinerSummary}`,
  ];
  return lines.join('\n');
}
