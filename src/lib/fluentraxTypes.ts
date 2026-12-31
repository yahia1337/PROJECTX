export type FluentraXCefrLevel = 'A2' | 'B1' | 'B2' | 'C1' | 'C2';

export type FluentraXFocusId =
  | 'behavioral'
  | 'career_story'
  | 'problem_solving'
  | 'leadership'
  | 'customer_client'
  | 'technical'
  | 'custom';

export type FluentraXPersonaId =
  | 'curious_hm'
  | 'warm_founder'
  | 'sharp_lead'
  | 'executive_partner';

export interface FluentraXPersona {
  id: FluentraXPersonaId;
  name: string;
  role: string;
  styleLabel: string;
  description: string;
  initials: string;
  accentClass: string;
  accentHint: string;
  voicePitch: number;
  voiceRate: number;
}

export interface FluentraXFocusOption {
  id: FluentraXFocusId;
  label: string;
  description: string;
}

export const FLUENTRAX_PERSONAS: FluentraXPersona[] = [
  {
    id: 'curious_hm',
    name: 'Hannah Brooks',
    role: 'Hiring Manager',
    styleLabel: 'Genuinely curious',
    description: 'Listens closely, picks up unexpected threads in your story, and asks "wait, tell me more about that."',
    initials: 'HB',
    accentClass: 'bg-sky-600/25 border-sky-500/40 text-sky-200',
    accentHint: 'en-US',
    voicePitch: 1.04,
    voiceRate: 0.98,
  },
  {
    id: 'warm_founder',
    name: 'Daniel Okafor',
    role: 'Co-Founder & CEO',
    styleLabel: 'Conversational & human',
    description: 'Zero stiff interview jargon. Explores how you actually think, learn from mistakes, and care about your craft.',
    initials: 'DO',
    accentClass: 'bg-emerald-600/25 border-emerald-500/40 text-emerald-200',
    accentHint: 'en-GB',
    voicePitch: 0.94,
    voiceRate: 0.96,
  },
  {
    id: 'sharp_lead',
    name: 'Maya Krishnan',
    role: 'Principal Team Lead',
    styleLabel: 'Sharp follow-ups',
    description: 'Warm but razor-sharp. Spots vague claims immediately and politely asks for specifics, numbers, and trade-offs.',
    initials: 'MK',
    accentClass: 'bg-violet-600/25 border-violet-500/40 text-violet-200',
    accentHint: 'en-US',
    voicePitch: 1.02,
    voiceRate: 1.0,
  },
  {
    id: 'executive_partner',
    name: 'Claire Bennett',
    role: 'VP of Operations',
    styleLabel: 'Executive composure',
    description: 'Explores clarity under pressure, ownership, strategic judgment, and how concisely you land a point.',
    initials: 'CB',
    accentClass: 'bg-amber-600/25 border-amber-500/40 text-amber-200',
    accentHint: 'en-GB',
    voicePitch: 0.96,
    voiceRate: 0.95,
  },
];

export const FLUENTRAX_FOCUS_OPTIONS: FluentraXFocusOption[] = [
  {
    id: 'behavioral',
    label: 'Behavioral & Stories',
    description: 'Real moments, teamwork, ambiguity, conflict, and lessons learned.',
  },
  {
    id: 'career_story',
    label: 'Career Story & Fit',
    description: 'Your path, pivots, motivation, strengths, and what drives you.',
  },
  {
    id: 'problem_solving',
    label: 'Thinking & Decisions',
    description: 'How you untangle messy problems, weigh trade-offs, and adapt.',
  },
  {
    id: 'leadership',
    label: 'Ownership & Leadership',
    description: 'Influencing others, hard calls, accountability, and mentorship.',
  },
  {
    id: 'customer_client',
    label: 'Client & People Skills',
    description: 'De-escalation, empathy, expectation setting, and clear communication.',
  },
  {
    id: 'technical',
    label: 'Domain & Role Depth',
    description: 'Walkthroughs of real work, tools, judgment calls, and impact.',
  },
  {
    id: 'custom',
    label: 'Custom Scenario',
    description: 'Paste a job description or focus area below for tailored navigation.',
  },
];

export interface FluentraXFillerCount {
  word: string;
  count: number;
}

export interface FluentraXGrammarSlip {
  quote: string;
  fix: string;
  reason: string;
}

export interface FluentraXRoboticAlert {
  quote: string;
  whyRobotic: string;
  naturalVersion: string;
}

export interface FluentraXVocabSwap {
  original: string;
  upgrade: string;
}

export interface FluentraXFieldNotes {
  fillersFound: FluentraXFillerCount[];
  grammarAndPhrasingSlips: FluentraXGrammarSlip[];
  roboticAlerts: FluentraXRoboticAlert[];
  missedDetails: string[];
  strongSignals: string[];
  deliveryNotes: string[];
  curiosityHook: string;
  vocabularyUpgrades: FluentraXVocabSwap[];
}

export interface FluentraXTurn {
  turnIndex: number;
  question: string;
  answer: string;
  inputMode: 'voice' | 'text';
  reaction: string;
  followedThread: string;
  questionIntent: string;
  fieldNotes: FluentraXFieldNotes;
  answeredAt: number;
}

export interface FluentraXSessionConfig {
  candidateName: string;
  targetRole: string;
  companyContext: string;
  focus: FluentraXFocusId;
  personaId: FluentraXPersonaId;
  cefrLevel: FluentraXCefrLevel;
  backgroundNotes: string;
}

export interface FluentraXDimensionScore {
  name: string;
  score: number;
  evidence: string;
  howToRaise: string;
}

export interface FluentraXReportFiller {
  word: string;
  count: number;
  impactNote: string;
}

export interface FluentraXReportHedging {
  phrase: string;
  count: number;
  strongerAlternative: string;
}

export interface FluentraXReportGrammarItem {
  quote: string;
  issue: string;
  fix: string;
  rule: string;
}

export interface FluentraXReportRoboticItem {
  quote: string;
  whyRobotic: string;
  humanRewrite: string;
}

export interface FluentraXReportThreadItem {
  thread: string;
  candidateHandling: string;
  verdict: 'strong' | 'partial' | 'missed';
  coachingTip: string;
}

export interface FluentraXReportTurnBreakdown {
  turnIndex: number;
  question: string;
  candidateQuote: string;
  subtextNoticed: string;
  issues: string[];
  naturalRewrite: string;
  interviewerWanted: string;
  phraseUpgrades: string[];
}

export interface FluentraXReportVocabItem {
  weakPhrase: string;
  strongerPhrase: string;
  exampleInYourStory: string;
}

export interface FluentraXReportStudyStep {
  priorityTitle: string;
  timeframe: string;
  specificDrill: string;
  successMetric: string;
}

export interface FluentraXReportRetryQuestion {
  question: string;
  whyPractice: string;
  targetSkill: string;
}

export interface FluentraXReport {
  id: string;
  createdAt: number;
  durationSeconds: number;
  candidateName: string;
  targetRole: string;
  companyContext: string;
  focusLabel: string;
  cefrLevel: FluentraXCefrLevel;
  personaName: string;
  personaRole: string;
  turnsCount: number;
  readinessLabel: 'Strong Hire Signal' | 'Almost Ready' | 'Developing Foundation' | 'Early Practice';
  overallScore: number;
  executiveSummary: string;
  standoutMoment: {
    quote: string;
    whyItWorked: string;
  };
  biggestBlindSpot: {
    summary: string;
    exactMoment: string;
    fixStrategy: string;
  };
  dimensions: FluentraXDimensionScore[];
  strengths: string[];
  roboticAudit: FluentraXReportRoboticItem[];
  microObservations: {
    fillerTally: FluentraXReportFiller[];
    hedgingAndWeakOpeners: FluentraXReportHedging[];
    grammarAndWordChoice: FluentraXReportGrammarItem[];
    missedSubQuestions: string[];
    deliveryAndPacingNotes: string[];
    repeatedPhrases: string[];
  };
  threadNavigationMap: FluentraXReportThreadItem[];
  turnBreakdowns: FluentraXReportTurnBreakdown[];
  vocabularyBank: FluentraXReportVocabItem[];
  studyPlan: FluentraXReportStudyStep[];
  retryQuestions: FluentraXReportRetryQuestion[];
}

export function getFluentraXPersona(id: FluentraXPersonaId): FluentraXPersona {
  return FLUENTRAX_PERSONAS.find((p) => p.id === id) || FLUENTRAX_PERSONAS[0];
}

export function getFluentraXFocus(id: FluentraXFocusId): FluentraXFocusOption {
  return FLUENTRAX_FOCUS_OPTIONS.find((f) => f.id === id) || FLUENTRAX_FOCUS_OPTIONS[0];
}

export function normalizeFluentraXCefr(raw?: string | null): FluentraXCefrLevel {
  const up = (raw || '').trim().toUpperCase();
  if (up === 'A2' || up === 'B1' || up === 'B2' || up === 'C1' || up === 'C2') {
    return up;
  }
  return 'B2';
}

const HISTORY_STORAGE_PREFIX = 'fluentrax_reports_v1_';
const MAX_STORED_REPORTS = 12;

export function loadFluentraXHistory(userId?: string): FluentraXReport[] {
  if (typeof window === 'undefined') return [];
  const key = `${HISTORY_STORAGE_PREFIX}${userId || 'guest'}`;
  try {
    const raw = window.localStorage.getItem(key);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? (parsed as FluentraXReport[]).slice(0, MAX_STORED_REPORTS) : [];
  } catch {
    return [];
  }
}

export function saveFluentraXReport(userId: string | undefined, report: FluentraXReport): FluentraXReport[] {
  if (typeof window === 'undefined') return [report];
  const key = `${HISTORY_STORAGE_PREFIX}${userId || 'guest'}`;
  const current = loadFluentraXHistory(userId).filter((r) => r.id !== report.id);
  const next = [report, ...current].slice(0, MAX_STORED_REPORTS);
  try {
    window.localStorage.setItem(key, JSON.stringify(next));
  } catch {
    // Ignore storage quota restrictions cleanly
  }
  return next;
}

export function deleteFluentraXReport(userId: string | undefined, reportId: string): FluentraXReport[] {
  if (typeof window === 'undefined') return [];
  const key = `${HISTORY_STORAGE_PREFIX}${userId || 'guest'}`;
  const next = loadFluentraXHistory(userId).filter((r) => r.id !== reportId);
  try {
    window.localStorage.setItem(key, JSON.stringify(next));
  } catch {
    // Ignore storage errors
  }
  return next;
}
