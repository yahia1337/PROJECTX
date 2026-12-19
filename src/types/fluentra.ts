export type CefrLevel = 'A1' | 'A2' | 'B1' | 'B2' | 'C1';

export type SkillCategory =
  | 'Speaking'
  | 'Listening'
  | 'Reading'
  | 'Writing'
  | 'Grammar'
  | 'Vocabulary'
  | 'Pronunciation'
  | 'Idioms';

export type UserRole = 'student' | 'teacher' | 'admin';

export type SubscriptionPlan = 'free' | 'pro' | 'cohort';

export interface UserProfile {
  uid: string;
  displayName: string;
  email: string;
  avatarUrl?: string;
  role: UserRole;
  cefrLevel: CefrLevel;
  dailyGoalMinutes: number;
  xp: number;
  streakDays: number;
  lastActiveDate?: string;
  completedLessonsCount?: number;
  vocabularyLearnedCount?: number;
  speakingSessionsCount?: number;
  speakingMinutesToday?: number;
  speakingMinutesDate?: string;
  avgQuizScore?: number;
  grammarAccuracy?: number;
  readingScore?: number;
  writingScore?: number;
  subscriptionPlan: SubscriptionPlan;
  bio?: string;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface QuizQuestion {
  question: string;
  options: string[];
  correctIndex: number;
  explanation: string;
}

export interface LessonItem {
  id: string;
  title: string;
  description: string;
  cefrLevel: CefrLevel;
  category: SkillCategory;
  durationMinutes: number;
  difficultyOrder: number;
  xpReward: number;
  status: 'published' | 'draft';
  contentMarkdown: string;
  objectives?: string[];
  quizQuestions?: QuizQuestion[];
  authorId: string;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface LessonProgressRecord {
  id: string;
  userId: string;
  lessonId: string;
  lessonTitle: string;
  cefrLevel: CefrLevel;
  category: string;
  status: 'in_progress' | 'completed';
  quizScore: number;
  xpEarned: number;
  completedAt?: unknown;
  updatedAt?: unknown;
}

export interface GrammarCorrection {
  original: string;
  corrected: string;
  explanation: string;
}

export interface VocabularySuggestion {
  word: string;
  meaning: string;
  example: string;
}

export interface CoachMessage {
  id: string;
  role: 'user' | 'assistant';
  text: string;
  corrections?: GrammarCorrection[];
  vocabularySuggestions?: VocabularySuggestion[];
  pronunciationTip?: string;
  grammarScore?: number;
  fluencyNote?: string;
  createdAt?: unknown;
}

export interface SpeakingSessionRecord {
  id: string;
  userId: string;
  coachId: string;
  coachName: string;
  scenarioTitle: string;
  cefrLevel: CefrLevel;
  status: 'active' | 'completed';
  messageCount: number;
  durationSeconds: number;
  overallScore: number;
  grammarAccuracy: number;
  summary?: string;
  strengths?: string[];
  focusAreas?: string[];
  xpEarned: number;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface WritingSubmissionRecord {
  id: string;
  userId: string;
  studentName: string;
  promptTitle: string;
  cefrLevel: CefrLevel;
  content: string;
  wordCount: number;
  status: 'submitted' | 'graded';
  aiScore?: number;
  aiFeedback?: string;
  teacherFeedback?: string;
  teacherGrade?: number;
  teacherId?: string;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface AssignmentRecord {
  id: string;
  title: string;
  description: string;
  lessonId?: string;
  cefrLevel: CefrLevel;
  category: string;
  dueDate: string;
  teacherId: string;
  teacherName: string;
  status: 'active' | 'archived';
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface ActivityRecord {
  id: string;
  userId: string;
  type: 'lesson' | 'quiz' | 'speaking' | 'writing' | 'achievement' | 'streak';
  title: string;
  xpEarned: number;
  score?: number;
  createdAt?: unknown;
}

export interface PlatformConfig {
  dailySpeakingLimitMinutes: number;
  dailySpeakingLimitSessions: number;
  allowNewSignups: boolean;
  starterPriceMonthly: number;
  proPriceMonthly: number;
  cohortPriceMonthly: number;
  announcementBanner: string;
  updatedBy: string;
  updatedAt?: unknown;
}

export interface AiUsageLogRecord {
  id: string;
  userId: string;
  feature: 'coach_chat' | 'coach_summary' | 'coach_tts' | 'coach_transcribe' | 'writing_review' | 'quiz_gen';
  model: string;
  estimatedTokens: number;
  createdAt?: unknown;
}

export interface CoachPersona {
  id: string;
  name: string;
  role: string;
  accent: string;
  voice: 'Kore' | 'Puck' | 'Zephyr' | 'Charon' | 'Fenrir';
  style: string;
  avatarUrl: string;
  personaPrompt: string;
  specialty: string;
}

export interface RoleplayScenario {
  id: string;
  title: string;
  context: string;
  prompt: string;
  recommendedLevel: CefrLevel;
  openingLine: string;
}

export const CEFR_LEVELS: Array<{
  code: CefrLevel;
  name: string;
  summary: string;
  vocabularyTarget: string;
  milestone: string;
}> = [
  {
    code: 'A1',
    name: 'Beginner',
    summary: 'Introduce yourself, order food, ask simple directions, and handle daily basics with clarity.',
    vocabularyTarget: '500–800 words',
    milestone: 'Hold a 2-minute everyday exchange',
  },
  {
    code: 'A2',
    name: 'Elementary',
    summary: 'Describe routines, past trips, shopping scenarios, and workplace updates with connected phrases.',
    vocabularyTarget: '1,200–1,800 words',
    milestone: 'Narrate daily plans and past events',
  },
  {
    code: 'B1',
    name: 'Intermediate',
    summary: 'Express opinions, navigate travel surprises, summarize articles, and participate in team meetings.',
    vocabularyTarget: '2,500–3,500 words',
    milestone: 'Sustain spontaneous conversations',
  },
  {
    code: 'B2',
    name: 'Upper Intermediate',
    summary: 'Debate nuanced topics, lead presentations, negotiate professionally, and write structured essays.',
    vocabularyTarget: '4,500–6,000 words',
    milestone: 'Speak fluently with native pacing',
  },
  {
    code: 'C1',
    name: 'Advanced',
    summary: 'Command idiomatic nuance, persuasive rhetoric, executive writing, and effortless spontaneous dialogue.',
    vocabularyTarget: '8,000+ words',
    milestone: 'Operate seamlessly in global teams',
  },
];

export const SKILL_CATEGORIES: SkillCategory[] = [
  'Speaking',
  'Listening',
  'Reading',
  'Writing',
  'Grammar',
  'Vocabulary',
  'Pronunciation',
  'Idioms',
];

export const AI_COACHES: CoachPersona[] = [
  {
    id: 'elena',
    name: 'Elena',
    role: 'Fluency & Clarity Coach',
    accent: 'Neutral British-International',
    voice: 'Kore',
    style: 'Warm, articulate, encouraging British-international English coach',
    avatarUrl: '/src/assets/images/coach_avatar_elena_1797688315243.jpg',
    specialty: 'Everyday fluency, nuanced phrasing & interview confidence',
    personaPrompt:
      'You are Elena, a warm and articulate conversation partner who gently polishes phrasing without breaking conversational momentum.',
  },
  {
    id: 'marcus',
    name: 'Marcus',
    role: 'Executive & Business Coach',
    accent: 'North American Executive',
    voice: 'Charon',
    style: 'Calm, confident, crisp executive communication coach',
    avatarUrl: '/src/assets/images/coach_avatar_marcus_1797688315744.jpg',
    specialty: 'Presentations, stakeholder meetings & persuasive negotiations',
    personaPrompt:
      'You are Marcus, a calm, thoughtful executive communication coach who speaks like a sharp colleague preparing the learner for high-stakes conversations.',
  },
  {
    id: 'aria',
    name: 'Aria',
    role: 'Travel & Culture Partner',
    accent: 'Contemporary Global English',
    voice: 'Zephyr',
    style: 'Friendly, lively, curious everyday conversation partner',
    avatarUrl: '/src/assets/images/coach_avatar_aria_1797688316239.jpg',
    specialty: 'Social storytelling, idioms, cafes, airports & spontaneous small talk',
    personaPrompt:
      'You are Aria, a curious, relaxed friend who loves sharing stories about travel, food, design, and everyday culture while using natural modern English.',
  },
];

export const ROLEPLAY_SCENARIOS: RoleplayScenario[] = [
  {
    id: 'coffee-chat',
    title: 'Morning Coffee & Small Talk',
    context: 'Casual conversation with a new coworker before a team stand-up.',
    prompt: 'Keep it relaxed, natural, and warm. Ask about weekend plans and favorite local spots.',
    recommendedLevel: 'A2',
    openingLine: "Hey! Good morning — looks like we both needed coffee before the meeting. How's your week shaping up so far?",
  },
  {
    id: 'job-interview',
    title: 'Product Role Interview',
    context: 'Behavioral interview for an international company.',
    prompt: 'Act as a thoughtful hiring manager asking follow-up questions about problem-solving and teamwork.',
    recommendedLevel: 'B2',
    openingLine: "Thanks for joining today. To start us off, could you walk me through a project you're particularly proud of and what role you played?",
  },
  {
    id: 'hotel-checkin',
    title: 'Boutique Hotel Check-In',
    context: 'Arriving late in London with a room preference question.',
    prompt: 'Play a helpful hotel receptionist assisting with check-in, breakfast times, and local transit.',
    recommendedLevel: 'A1',
    openingLine: 'Good evening and welcome to the Mercer House! Do you have a reservation under your name today?',
  },
  {
    id: 'client-negotiation',
    title: 'Scope & Timeline Negotiation',
    context: 'Discussing deliverables and deadlines with an overseas client.',
    prompt: 'Play a pragmatic client who values quality and wants clarity on milestones and trade-offs.',
    recommendedLevel: 'C1',
    openingLine: "I reviewed your proposal last night. The direction looks sharp, though our leadership is hoping to pull the launch forward by two weeks — what's your honest read on that?",
  },
  {
    id: 'travel-rebooking',
    title: 'Airport Flight Rebooking',
    context: 'Handling a missed connection calmly at an international gate desk.',
    prompt: 'Play a busy but supportive airline agent helping explore alternative routes and seat options.',
    recommendedLevel: 'B1',
    openingLine: "I see your connection to Amsterdam was delayed. Let me pull up your booking — do you prefer arriving tonight with a stopover, or taking the first direct flight tomorrow morning?",
  },
];

export const WRITING_PROMPTS: Array<{ title: string; level: CefrLevel; prompt: string }> = [
  {
    title: 'My Ideal Weekend Routine',
    level: 'A2',
    prompt: 'Describe how you spend a relaxing Saturday from morning to evening. Use time connectors like first, after that, and finally.',
  },
  {
    title: 'Remote Work vs. Office Collaboration',
    level: 'B2',
    prompt: 'Compare the advantages and trade-offs of hybrid work for creative teams. Take a clear position and support it with two concrete examples.',
  },
  {
    title: 'Persuasive Proposal Email',
    level: 'B1',
    prompt: 'Write a concise professional email proposing a new weekly skill-sharing session to your manager.',
  },
  {
    title: 'AI & The Future of Multilingual Teams',
    level: 'C1',
    prompt: 'Argue why nuanced human communication remains essential even as real-time translation improves across global organizations.',
  },
];

export const DEFAULT_PLATFORM_CONFIG: PlatformConfig = {
  dailySpeakingLimitMinutes: 30,
  dailySpeakingLimitSessions: 12,
  allowNewSignups: true,
  starterPriceMonthly: 0,
  proPriceMonthly: 19,
  cohortPriceMonthly: 49,
  announcementBanner: '',
  updatedBy: 'system',
};

export const BOOTSTRAPPED_ADMIN_EMAIL = 'guys26166@gmail.com';
export const SAFE_ID_REGEX = /^[a-zA-Z0-9_-]+$/;
