import { CefrLevel } from './fluentra';

export type IeltsTrack = 'academic' | 'general';
export type IeltsSkill = 'speaking' | 'reading' | 'writing' | 'listening';
export type IeltsModuleKind = IeltsSkill | 'mock';
export type IeltsDifficultyTier = 'foundation' | 'standard' | 'advanced';

export interface IeltsSpeakingCriteria {
  fluencyCoherence: number;
  lexicalResource: number;
  grammaticalRange: number;
  pronunciation: number;
}

export interface IeltsWritingCriteria {
  taskResponse: number;
  coherenceCohesion: number;
  lexicalResource: number;
  grammaticalRange: number;
}

export interface IeltsSpeakingSet {
  id: string;
  track: IeltsTrack;
  difficulty: IeltsDifficultyTier;
  title: string;
  theme: string;
  cefrTarget: CefrLevel;
  estimatedMinutes: number;
  part1: {
    topic: string;
    questions: string[];
  };
  part2: {
    cueCardTitle: string;
    promptLead: string;
    bulletPoints: string[];
    closingQuestion: string;
  };
  part3: {
    topic: string;
    questions: string[];
  };
  targetVocabulary: Array<{ phrase: string; meaning: string; bandTip: string }>;
}

export type IeltsReadingQuestionType =
  | 'tfng'
  | 'ynng'
  | 'heading_match'
  | 'mcq'
  | 'summary_gap';

export interface IeltsReadingQuestion {
  id: string;
  number: number;
  type: IeltsReadingQuestionType;
  prompt: string;
  options?: string[];
  maxWords?: number;
  acceptedAnswers: string[];
  paragraphRef: string;
  rationale: string;
}

export interface IeltsReadingPassage {
  id: string;
  track: IeltsTrack;
  difficulty: IeltsDifficultyTier;
  title: string;
  subtitle: string;
  topic: string;
  cefrTarget: CefrLevel;
  recommendedMinutes: number;
  paragraphs: Array<{ label: string; text: string }>;
  headingBank?: string[];
  questions: IeltsReadingQuestion[];
}

export interface IeltsWritingChartSpec {
  chartType: 'bar' | 'line';
  title: string;
  unit: string;
  xKey: string;
  series: Array<{ key: string; label: string; color: string }>;
  data: Array<Record<string, string | number>>;
}

export interface IeltsWritingTask {
  id: string;
  taskNumber: 1 | 2;
  track: IeltsTrack;
  difficulty: IeltsDifficultyTier;
  title: string;
  category: string;
  cefrTarget: CefrLevel;
  recommendedMinutes: number;
  minWords: number;
  prompt: string;
  bulletRequirements?: string[];
  chartSpec?: IeltsWritingChartSpec;
  planningChecklist: string[];
  band8VocabularyBank: string[];
}

export type IeltsListeningQuestionType = 'form_gap' | 'mcq' | 'match';

export interface IeltsListeningLine {
  speaker: string;
  voice: 'Kore' | 'Puck' | 'Zephyr' | 'Charon' | 'Fenrir';
  style: string;
  text: string;
}

export interface IeltsListeningQuestion {
  id: string;
  number: number;
  type: IeltsListeningQuestionType;
  prompt: string;
  options?: string[];
  maxWords?: number;
  acceptedAnswers: string[];
  evidenceLineIndex: number;
  rationale: string;
}

export interface IeltsListeningSection {
  id: string;
  sectionNumber: 1 | 2 | 3 | 4;
  track: 'both';
  difficulty: IeltsDifficultyTier;
  title: string;
  context: string;
  cefrTarget: CefrLevel;
  recommendedMinutes: number;
  speakers: Array<{ speaker: string; voice: 'Kore' | 'Puck' | 'Zephyr' | 'Charon' | 'Fenrir' }>;
  scriptLines: IeltsListeningLine[];
  questions: IeltsListeningQuestion[];
}

export interface IeltsProgressRecord {
  userId: string;
  preferredTrack: IeltsTrack;
  targetBand: number;
  overallPracticeBand: number;
  speakingBand: number;
  readingBand: number;
  writingBand: number;
  listeningBand: number;
  speakingCriteria?: IeltsSpeakingCriteria;
  writingCriteria?: IeltsWritingCriteria;
  attemptsCount: number;
  mockExamsCount: number;
  completedModuleIds: string[];
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface IeltsAttemptRecord {
  id: string;
  userId: string;
  track: IeltsTrack;
  module: IeltsModuleKind;
  taskId: string;
  title: string;
  difficulty: IeltsDifficultyTier;
  simulationMode: boolean;
  practiceBand: number;
  accuracyPct?: number;
  rawScore?: number;
  maxScore?: number;
  wordCount?: number;
  durationSeconds: number;
  criteria?: Record<string, number>;
  summary: string;
  strengths: string[];
  improvements: string[];
  xpEarned: number;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface IeltsSpeakingEvaluation {
  practiceBand: number;
  cefrEquivalent: string;
  criteria: IeltsSpeakingCriteria;
  examinerSummary: string;
  strengths: string[];
  improvements: string[];
  grammarCorrections: Array<{ original: string; corrected: string; explanation: string }>;
  vocabularyUpgrades: Array<{ basic: string; band8: string; example: string }>;
  nextFocusTip: string;
}

export interface IeltsWritingEvaluation {
  practiceBand: number;
  cefrEquivalent: string;
  wordCount: number;
  underWordTarget: boolean;
  criteria: IeltsWritingCriteria;
  examinerSummary: string;
  strengths: string[];
  improvements: string[];
  grammarCorrections: Array<{ original: string; corrected: string; reason: string }>;
  lexicalUpgrades: Array<{ original: string; band8Alternative: string; note: string }>;
  modelRevisionExcerpt: string;
}

/**
 * Official IELTS half-band rounding:
 * Averages ending in .25 round up to .5; averages ending in .75 round up to the next whole band.
 */
export function roundToHalfBand(raw: number): number {
  if (!Number.isFinite(raw)) return 0;
  const clamped = Math.max(1.0, Math.min(9.0, raw));
  return Math.round(clamped * 2) / 2;
}

export function formatBand(band: number | null | undefined): string {
  if (typeof band !== 'number' || !Number.isFinite(band) || band <= 0) return '—';
  return band.toFixed(1);
}

export function cefrToIeltsRange(cefr: CefrLevel): { min: number; max: number; label: string } {
  switch (cefr) {
    case 'A1':
      return { min: 2.0, max: 3.0, label: 'Band 2.0–3.0' };
    case 'A2':
      return { min: 3.5, max: 4.0, label: 'Band 3.5–4.0' };
    case 'B1':
      return { min: 4.5, max: 5.5, label: 'Band 4.5–5.5' };
    case 'B2':
      return { min: 6.0, max: 6.5, label: 'Band 6.0–6.5' };
    case 'C1':
      return { min: 7.0, max: 8.5, label: 'Band 7.0–8.5' };
  }
}

export function ieltsBandToCefr(band: number): string {
  if (band >= 8.5) return 'C2 Mastery';
  if (band >= 7.0) return 'C1 Advanced';
  if (band >= 5.5) return 'B2 Upper-Int';
  if (band >= 4.0) return 'B1 Intermediate';
  if (band > 0) return 'A2 Elementary';
  return 'Untested';
}

/**
 * Transparent accuracy-to-practice-band converter calibrated for passage/section difficulty.
 * Clearly labeled in UI as a Practice Estimate rather than an official IELTS score.
 */
export function accuracyToIeltsBand(
  accuracyPct: number,
  track: IeltsTrack,
  module: 'reading' | 'listening',
  difficulty: IeltsDifficultyTier
): number {
  const pct = Math.max(0, Math.min(100, accuracyPct));
  const raw40 = (pct / 100) * 40;

  let baseBand = 4.0;
  if (module === 'reading' && track === 'general') {
    if (raw40 >= 39) baseBand = 9.0;
    else if (raw40 >= 37) baseBand = 8.5;
    else if (raw40 >= 36) baseBand = 8.0;
    else if (raw40 >= 34) baseBand = 7.5;
    else if (raw40 >= 32) baseBand = 7.0;
    else if (raw40 >= 30) baseBand = 6.5;
    else if (raw40 >= 27) baseBand = 6.0;
    else if (raw40 >= 23) baseBand = 5.5;
    else if (raw40 >= 19) baseBand = 5.0;
    else if (raw40 >= 15) baseBand = 4.5;
    else if (raw40 >= 12) baseBand = 4.0;
    else baseBand = 3.5;
  } else {
    // Academic Reading & IELTS Listening standard 40-item conversion curve
    if (raw40 >= 39) baseBand = 9.0;
    else if (raw40 >= 37) baseBand = 8.5;
    else if (raw40 >= 35) baseBand = 8.0;
    else if (raw40 >= 33) baseBand = 7.5;
    else if (raw40 >= 30) baseBand = 7.0;
    else if (raw40 >= 27) baseBand = 6.5;
    else if (raw40 >= 23) baseBand = 6.0;
    else if (raw40 >= 19) baseBand = 5.5;
    else if (raw40 >= 15) baseBand = 5.0;
    else if (raw40 >= 12) baseBand = 4.5;
    else if (raw40 >= 9) baseBand = 4.0;
    else baseBand = 3.5;
  }

  // Calibration ceiling for shorter foundation/standard practice sets so warm-ups do not overclaim Band 9.0
  const difficultyCap = difficulty === 'foundation' ? 7.0 : difficulty === 'standard' ? 8.0 : 9.0;
  return roundToHalfBand(Math.min(difficultyCap, baseBand));
}

export function normalizeShortAnswer(input: string): string {
  return input
    .toLowerCase()
    .trim()
    .replace(/[.,/#!$%^&*;:{}=\-_`~()'"]/g, ' ')
    .replace(/\s+/g, ' ');
}

export function isAcceptedIeltsAnswer(userAnswer: string, acceptedAnswers: string[], maxWords?: number): boolean {
  const cleanUser = normalizeShortAnswer(userAnswer);
  if (!cleanUser) return false;
  if (maxWords && cleanUser.split(' ').filter(Boolean).length > maxWords) {
    return false;
  }
  return acceptedAnswers.some((ans) => normalizeShortAnswer(ans) === cleanUser);
}
