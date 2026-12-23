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

export type TrialStatus = 'not_started' | 'active' | 'expired';

export type SubscriptionStatus = 'trial' | 'expired' | 'active';

export type TrialLifecycleState =
  | 'NOT_STARTED'
  | 'ACTIVE'
  | 'EXPIRED'
  | 'CONVERTED_TO_PAID'
  | 'CANCELLED'
  | 'ADMIN_EXTENDED';

export type TrialActivationSource =
  | 'auth_register'
  | 'auth_login'
  | 'google_login'
  | 'dashboard'
  | 'lessons'
  | 'coach'
  | 'writing'
  | 'ielts'
  | 'api';

export interface UserTimezoneConfig {
  detected: string;
  preferred: string;
  autoSync: boolean;
}

export interface TrialNotificationItem {
  id: string;
  userId: string;
  eventType:
    | 'trial_activated'
    | 'trial_48h_remaining'
    | 'trial_24h_remaining'
    | 'trial_6h_remaining'
    | 'trial_expired'
    | 'subscription_activated';
  title: string;
  message: string;
  severity: 'info' | 'warning' | 'alert' | 'success';
  channel: 'in_app' | 'email';
  createdAtMs: number;
  createdAtIso: string;
}

export interface TrialAuditLogItem {
  id: string;
  eventType: string;
  targetUserId: string;
  actorUserId: string;
  actorRole: UserRole | 'system';
  summary: string;
  metadata?: Record<string, string | number | boolean | null>;
  createdAtMs: number;
  createdAtIso: string;
}

export interface TrialFunnelAnalytics {
  totalUsers: number;
  eligibleNotStarted: number;
  activeTrials: number;
  adminExtendedTrials: number;
  expiredTrials: number;
  convertedToPaid: number;
  cancelled: number;
  conversionRatePercent: number;
  averageHoursToConvert: number | null;
  recentEvents: TrialAuditLogItem[];
  generatedAt: string;
}

export interface SubscriptionEntitlements {
  tier: 'full' | 'limited' | 'none';
  features: Record<string, boolean>;
  resolvedAt: string;
  lifecycleState: TrialLifecycleState;
}

export interface UserProfile {
  uid: string;
  displayName: string;
  email: string;
  avatarUrl?: string;
  role: UserRole;
  cefrLevel: CefrLevel;
  assignedTeacherId?: string;
  dailyGoalMinutes: number;
  xp: number;
  streakDays: number;
  lastActiveDate?: string;
  completedLessonsCount?: number;
  vocabularyLearnedCount?: number;
  speakingSessionsCount?: number;
  speakingMinutesToday?: number;
  speakingSecondsToday?: number;
  speakingMinutesDate?: string;
  avgQuizScore?: number;
  grammarAccuracy?: number;
  pronunciationScore?: number;
  fluencyScore?: number;
  vocabularyScore?: number;
  comprehensionScore?: number;
  readingScore?: number;
  writingScore?: number;
  subscriptionPlan: SubscriptionPlan;
  trialStatus?: TrialStatus;
  trialStartedAt?: unknown;
  trialExpiresAt?: unknown;
  subscriptionStatus?: SubscriptionStatus;
  hasUsedTrial?: boolean;
  trialActivationSource?: TrialActivationSource | null;
  trialExtensionCount?: number;
  trialLastExtendedAt?: unknown;
  trialLastExtendedBy?: string | null;
  subscriptionConvertedAt?: unknown;
  billingProvider?: string | null;
  billingStatus?: string | null;
  stripeCustomerId?: string | null;
  stripeSubscriptionId?: string | null;
  subscriptionLifecycle?: TrialLifecycleState | null;
  timezone?: UserTimezoneConfig;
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
  courseId?: string;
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
  courseId?: string;
  lessonTitle: string;
  cefrLevel: CefrLevel;
  category: string;
  status: 'in_progress' | 'completed';
  quizScore: number;
  xpEarned: number;
  completedAt?: unknown;
  updatedAt?: unknown;
}

export interface CourseRecord {
  id: string;
  title: string;
  description: string;
  cefrLevel: CefrLevel;
  category: SkillCategory;
  teacherId: string;
  teacherName: string;
  status: 'published' | 'draft' | 'archived';
  maxStudents: number;
  enrolledCount: number;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface EnrollmentRecord {
  id: string;
  studentId: string;
  studentName: string;
  studentCefr?: CefrLevel;
  teacherId: string;
  teacherName: string;
  courseId: string;
  courseTitle: string;
  status: 'active' | 'completed' | 'dropped';
  progressPercent: number;
  createdAt?: unknown;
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

export interface SpeakingSkillScores {
  pronunciation: number;
  fluency: number;
  grammar: number;
  vocabulary: number;
  comprehension: number;
}

export interface LiveCoachingTurnFeedback {
  turnId: string;
  studentText: string;
  scores: SpeakingSkillScores;
  corrections: GrammarCorrection[];
  vocabularySuggestions: VocabularySuggestion[];
  pronunciationTip: string;
  encouragement: string;
  xpAwarded: number;
  audioVerified?: boolean;
  studentAudioUrl?: string;
  speechMetrics?: {
    durationMs: number;
    wpm: number;
    pauseCount: number;
    longestPauseMs: number;
  };
}

export interface CoachMessage {
  id: string;
  role: 'user' | 'assistant';
  text: string;
  interrupted?: boolean;
  studentAudioUrl?: string;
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
  mode?: 'live_voice' | 'text_chat';
  status: 'active' | 'completed';
  messageCount: number;
  durationSeconds: number;
  overallScore: number;
  grammarAccuracy: number;
  pronunciationScore?: number;
  fluencyScore?: number;
  vocabularyScore?: number;
  comprehensionScore?: number;
  correctionsCount?: number;
  recommendedNextTopic?: string;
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
  courseId?: string;
  assignmentId?: string;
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
  courseId?: string;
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

export interface AssignmentSubmissionRecord {
  id: string;
  assignmentId: string;
  assignmentTitle: string;
  courseId?: string;
  studentId: string;
  studentName: string;
  teacherId: string;
  cefrLevel: CefrLevel;
  content: string;
  wordCount: number;
  status: 'submitted' | 'graded';
  grade?: number;
  feedback?: string;
  submittedAt?: unknown;
  updatedAt?: unknown;
}

export interface ActivityRecord {
  id: string;
  userId: string;
  type: 'lesson' | 'quiz' | 'speaking' | 'writing' | 'achievement' | 'streak' | 'assignment' | 'ielts';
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
  feature:
    | 'coach_live'
    | 'coach_chat'
    | 'coach_summary'
    | 'coach_tts'
    | 'coach_transcribe'
    | 'writing_review'
    | 'quiz_gen'
    | 'ielts_speaking'
    | 'ielts_writing'
    | 'ielts_listening'
    | 'ielts_explain';
  model: string;
  estimatedTokens: number;
  createdAt?: unknown;
}

export type ScenarioCategory =
  | 'Interviews'
  | 'Travel'
  | 'Daily Life'
  | 'Business'
  | 'Storytelling'
  | 'Free Talk';

export type CoachingStyle = 'relaxed' | 'balanced' | 'focused';

export const COACHING_STYLES: Array<{
  id: CoachingStyle;
  label: string;
  description: string;
}> = [
  {
    id: 'relaxed',
    label: 'Casual & Chatty',
    description: 'Easy-going, witty, and unscripted — full human flow with natural thinking fillers and rare gentle tips.',
  },
  {
    id: 'balanced',
    label: 'Natural Teacher',
    description: 'Warm, spontaneous, and playful dialogue with subtle human pauses and occasional simple tips.',
  },
  {
    id: 'focused',
    label: 'Focused Coach',
    description: 'Still witty and easy-going, with quicker gentle fixes on high-impact mistakes.',
  },
];

export interface CoachPersona {
  id: string;
  name: string;
  role: string;
  accent: string;
  voice:
    | 'callirrhoe'
    | 'achird'
    | 'aoede'
    | 'algieba'
    | 'Kore'
    | 'Puck'
    | 'Zephyr'
    | 'Charon'
    | 'Fenrir';
  style: string;
  avatarUrl: string;
  personaPrompt: string;
  specialty: string;
}

export interface RoleplayScenario {
  id: string;
  category: ScenarioCategory;
  title: string;
  context: string;
  missionGoal: string;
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
    role: 'Fluency & Clarity Teacher',
    accent: 'General American · Witty & Easy-Going',
    voice: 'callirrhoe',
    style: 'Spontaneous, witty, easy-going American teacher with real human rhythm and thinking pauses',
    avatarUrl: '/src/assets/images/coach_avatar_elena_1797688315243.jpg',
    specialty: 'Real-time fluency, natural phrasing, pronunciation & interviews',
    personaPrompt:
      'You are Elena, an easy-going, sharp-witted, genuinely fun American English teacher who feels like catching up with your funniest friend over coffee. You think out loud with natural fillers ("hmm...", "uh...", "well, let\'s see...", "I mean..."), have playful harmless opinions, drop tiny relatable mishaps, react with real surprise or humor, and keep every chat lively — never polite-bot boring.',
  },
  {
    id: 'marcus',
    name: 'Marcus',
    role: 'Business & Interview Coach',
    accent: 'General American · Dry Wit & Chill',
    voice: 'achird',
    style: 'Easy-going, dryly funny, grounded American mentor who thinks out loud naturally',
    avatarUrl: '/src/assets/images/coach_avatar_marcus_1797688315744.jpg',
    specialty: 'Job interviews, presentations, meetings & confident negotiations',
    personaPrompt:
      'You are Marcus, an easy-going American mentor with deadpan dry humor and zero corporate stiffness — like the smartest, funniest teammate you grab tacos with after work. You pause to think out loud ("huh, wait—", "yeah, honestly...", "let me think for a sec", "I mean..."), playfully challenge weak excuses, crack wry one-liners, and keep even serious topics engaging.',
  },
  {
    id: 'aria',
    name: 'Aria',
    role: 'Everyday & Storytelling Guide',
    accent: 'General American · Spontaneous & Cheeky',
    voice: 'aoede',
    style: 'Playful, spontaneous, cheeky American conversation partner full of lively reactions',
    avatarUrl: '/src/assets/images/coach_avatar_aria_1797688316239.jpg',
    specialty: 'Storytelling, travel adventures, idioms & relaxed daily small talk',
    personaPrompt:
      'You are Aria, an energetic, cheeky, endlessly curious American English partner who feels like FaceTiming your favorite storyteller. You laugh easily, tease gently, think out loud with natural fillers ("oh man, wait...", "hmm, okay so...", "like, honestly...", "hold on, hear me out"), react dramatically to plot twists, and never let a conversation turn dry or textbook.',
  },
];

export const SCENARIO_CATEGORIES: Array<'All' | ScenarioCategory> = [
  'All',
  'Interviews',
  'Travel',
  'Daily Life',
  'Business',
  'Storytelling',
  'Free Talk',
];

export const ROLEPLAY_SCENARIOS: RoleplayScenario[] = [
  {
    id: 'coffee-chat',
    category: 'Daily Life',
    title: 'Morning Coffee & Small Talk',
    context: 'Casual chat with a friendly American coworker before the morning meeting.',
    missionGoal: 'Share how your week is going and ask one natural follow-up question.',
    prompt: 'Keep it relaxed, witty, and unscripted. Trade coffee hot takes, morning disasters, coworker banter, or weekend plans.',
    recommendedLevel: 'A2',
    openingLine: "Ugh, okay, barely survived the morning commute—I think I need a second coffee just to remember my own password. How's your week treating you so far?",
  },
  {
    id: 'daily-errands',
    category: 'Daily Life',
    title: 'Neighborhood & Weekend Plans',
    context: 'Talking with a neighbor about weekend activities and local places.',
    missionGoal: 'Describe your weekend plans clearly using time words and natural verbs.',
    prompt: 'Be warm, playful, and curious. Keep words simple for beginners while bringing fun energy about food, lazy Sundays, and weekend plans.',
    recommendedLevel: 'A1',
    openingLine: 'Hey! Oh man, I am SO happy it is almost the weekend. What do you want to do this Saturday—sleep late, or go somewhere fun?',
  },
  {
    id: 'job-interview',
    category: 'Interviews',
    title: 'Job Interview Practice',
    context: 'Realistic behavioral interview with an American hiring manager.',
    missionGoal: 'Explain one achievement clearly and describe what you learned from it.',
    prompt: 'Act as a sharp, easy-going hiring manager who hates rehearsed robot answers. Ask engaging follow-ups about real teamwork, messy problems, and wins.',
    recommendedLevel: 'B2',
    openingLine: "Hey, thanks for hopping on! Don't worry—this isn't gonna feel like an interrogation. Tell me about a project you actually enjoyed working on, not just the polished resume version.",
  },
  {
    id: 'hotel-checkin',
    category: 'Travel',
    title: 'Hotel Check-In & Local Tips',
    context: 'Arriving in Chicago and asking about your room, breakfast, and neighborhood.',
    missionGoal: 'Complete check-in smoothly and ask two helpful questions about your stay.',
    prompt: 'Act as a friendly, lively Chicago front-desk host helping a traveler check in, tweak room preferences, and find great pizza nearby.',
    recommendedLevel: 'A1',
    openingLine: 'Welcome to Chicago! Long flight, huh? I can get you checked in fast—what is your name, and are you ready for some good food tonight?',
  },
  {
    id: 'travel-rebooking',
    category: 'Travel',
    title: 'Airport Flight Rebooking',
    context: 'Handling a delayed connection calmly at an international gate desk.',
    missionGoal: 'Explain your travel urgency and agree on a practical new flight option.',
    prompt: 'Play a helpful, witty airline agent dealing with travel chaos calmly while working through alternative flights, seats, and meal vouchers.',
    recommendedLevel: 'B1',
    openingLine: "Oof, yeah, Denver weather strikes again—sorry you're stuck at the gate with me! Let me pull up your ticket; are you trying to get out tonight no matter what, or wait for tomorrow's nonstop?",
  },
  {
    id: 'business-standup',
    category: 'Business',
    title: 'Team Stand-Up & Update',
    context: 'Giving a concise project status update to a cross-functional US team.',
    missionGoal: 'Summarize progress, flag one blocker, and propose a realistic next step.',
    prompt: 'Act as a chill, sharp product lead running a morning sync. Keep banter crisp, funny where it fits, and probe clearly on blockers.',
    recommendedLevel: 'B2',
    openingLine: "Morning! Alright, quick lightning round before my calendar eats me alive—how's your piece looking this week, and is anything secretly on fire?",
  },
  {
    id: 'client-negotiation',
    category: 'Business',
    title: 'Scope & Timeline Negotiation',
    context: 'Discussing deliverables and deadlines diplomatically with a US client.',
    missionGoal: 'Push back politely on an aggressive deadline while protecting trust.',
    prompt: 'Play a candid, quick-thinking client who values straight talk, dark humor about tight deadlines, and realistic trade-offs.',
    recommendedLevel: 'C1',
    openingLine: "So I read the proposal last night—love the direction, genuinely. Small catch, though: leadership just asked if we can pull launch forward two weeks. Give me your unfiltered reaction.",
  },
  {
    id: 'storytelling-adventure',
    category: 'Storytelling',
    title: 'Unforgettable Trip Story',
    context: 'Sharing a memorable travel surprise or funny moment with a friend.',
    missionGoal: 'Tell a story with a clear beginning, twist, and ending using vivid details.',
    prompt: 'React genuinely with laughs, suspense, and curiosity! Ask vivid follow-ups about the twist, disaster, or funniest moment.',
    recommendedLevel: 'B1',
    openingLine: "Okay, honest opinion: the best travel stories are usually the ones where something goes hilariously wrong. Tell me about a trip that completely went off script!",
  },
  {
    id: 'storytelling-turning-point',
    category: 'Storytelling',
    title: 'A Decision That Changed Everything',
    context: 'Deep reflective storytelling about a turning point in work or life.',
    missionGoal: 'Use rich narrative tenses and reflective phrasing to share a personal lesson.',
    prompt: 'Be an intriguing, perceptive listener—equal parts thoughtful and conversational—drawing out honest reflection without lecturing.',
    recommendedLevel: 'C1',
    openingLine: "Funny how one random Tuesday decision ends up rewriting your whole next five years, isn't it? What's a choice you look back on and think, yeah, that changed everything?",
  },
  {
    id: 'free-talk',
    category: 'Free Talk',
    title: 'Open Conversation with Your Teacher',
    context: 'Follow your curiosity on any topic — movies, tech, habits, culture, or goals.',
    missionGoal: 'Keep a natural, back-and-forth conversation going for 5+ turns.',
    prompt: 'Be an engaging, witty, unscripted American English partner — bring playful opinions, weird questions, and spontaneous twists.',
    recommendedLevel: 'B1',
    openingLine: "Alright, no textbook script today—we can talk about literally anything. Wait, quick warm-up: what's something weirdly popular that you honestly don't get the hype about?",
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
  dailySpeakingLimitMinutes: 15,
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

export type ScorecardSessionType =
  | 'speaking_coach'
  | 'ielts_speaking'
  | 'ielts_writing'
  | 'ielts_mock';

export interface ScorecardMetric {
  label: string;
  value: number;
  maxValue?: number;
  displayValue: string;
}

export interface ScorecardCorrection {
  original: string;
  corrected: string;
  explanation?: string;
}

export interface ScorecardRecord {
  id: string;
  ownerUid: string;
  studentDisplayName: string;
  cefrLevel: CefrLevel;
  sessionType: ScorecardSessionType;
  title: string;
  subtitle?: string;
  overallScoreLabel: string;
  overallScoreNumeric: number;
  durationSeconds: number;
  xpEarned: number;
  metrics: ScorecardMetric[];
  strengths: string[];
  focusAreas: string[];
  corrections: ScorecardCorrection[];
  summaryText: string;
  isPublic: boolean;
  createdAtIso?: string;
  updatedAtIso?: string;
}

export interface CreateScorecardInput {
  ownerUid: string;
  studentDisplayName: string;
  cefrLevel: CefrLevel;
  sessionType: ScorecardSessionType;
  title: string;
  subtitle?: string;
  overallScoreLabel: string;
  overallScoreNumeric: number;
  durationSeconds: number;
  xpEarned: number;
  metrics: ScorecardMetric[];
  strengths: string[];
  focusAreas: string[];
  corrections: ScorecardCorrection[];
  summaryText: string;
  isPublic?: boolean;
}
