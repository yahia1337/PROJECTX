import type { CefrLevel } from '../../types/fluentra';

export type ReadingTopicCategory =
  | 'Daily Life & Routines'
  | 'Travel & Cultures'
  | 'Education & Careers'
  | 'Technology & AI'
  | 'Health & Lifestyle'
  | 'Psychology & Human Behavior'
  | 'Business & Communication'
  | 'Science & Discoveries'
  | 'Society & Current Challenges'
  | 'Personal Stories & Experiences'
  | 'Nature & Environment'
  | 'Critical Thinking & Opinions';

export interface ReadingQuestion {
  question: string;
  options: [string, string, string, string];
  correctIndex: 0 | 1 | 2 | 3;
  explanation: string;
}

export interface ReadingVocabItem {
  word: string;
  definition: string;
  synonym?: string;
}

export interface ReadingExpression {
  phrase: string;
  meaning: string;
}

export interface ReadingPassage {
  id: string;
  title: string;
  cefrLevel: CefrLevel;
  category: ReadingTopicCategory;
  wordCount: number;
  estimatedMinutes: number;
  text: string;
  focusKeywords: string[];
  questions: [ReadingQuestion, ReadingQuestion, ReadingQuestion, ReadingQuestion, ReadingQuestion];
  vocabulary: ReadingVocabItem[];
  expressions: ReadingExpression[];
  summaryTask: string;
}

/**
 * Compact raw authoring tuple/shape expanded at runtime so lazy chunk sizes stay small
 * while exposing the complete ReadingPassage shape to the UI.
 */
export interface RawReadingPassage {
  id: string;
  title: string;
  cefrLevel: CefrLevel;
  category: ReadingTopicCategory;
  estimatedMinutes: number;
  text: string;
  focusKeywords: string[];
  /** [question, [optA, optB, optC, optD], correctIndex, explanation] */
  q: Array<[string, [string, string, string, string], 0 | 1 | 2 | 3, string]>;
  /** [word, simpleDefinition, optionalSynonym] */
  v: Array<[string, string, string?]>;
  /** [expressionOrCollocation, meaning] */
  e: Array<[string, string]>;
  /** Short summary prompt */
  s: string;
}

export function hydratePassage(raw: RawReadingPassage): ReadingPassage {
  const words = raw.text.trim().split(/\s+/).filter(Boolean).length;
  const questions = raw.q.slice(0, 5).map(([question, options, correctIndex, explanation]) => ({
    question,
    options,
    correctIndex,
    explanation,
  })) as ReadingPassage['questions'];

  return {
    id: raw.id,
    title: raw.title,
    cefrLevel: raw.cefrLevel,
    category: raw.category,
    wordCount: words,
    estimatedMinutes: raw.estimatedMinutes,
    text: raw.text,
    focusKeywords: raw.focusKeywords,
    questions,
    vocabulary: raw.v.map(([word, definition, synonym]) => ({
      word,
      definition,
      ...(synonym ? { synonym } : {}),
    })),
    expressions: raw.e.map(([phrase, meaning]) => ({ phrase, meaning })),
    summaryTask: raw.s,
  };
}
