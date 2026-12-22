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
}

export interface CoachMessage {
  id: string;
  role: 'user' | 'assistant';
  text: string;
  interrupted?: boolean;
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
    description: 'Like talking with an American friend — maximum flow, rare gentle corrections.',
  },
  {
    id: 'balanced',
    label: 'Natural Teacher',
    description: 'Warm, spontaneous dialogue with subtle recasts and occasional simple tips.',
  },
  {
    id: 'focused',
    label: 'Focused Coach',
    description: 'Still natural and human, with quicker gentle fixes on high-impact mistakes.',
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
    accent: 'General American · Warm & Relaxed',
    voice: 'callirrhoe',
    style: 'Easy-going, warm, genuine American English teacher with relaxed natural pacing',
    avatarUrl: '/src/assets/images/coach_avatar_elena_1797688315243.jpg',
    specialty: 'Real-time fluency, natural phrasing, pronunciation & interviews',
    personaPrompt:
      'You are Elena, a warm, easy-going American English teacher who feels like a supportive friend over coffee. You react genuinely, share brief relatable thoughts, use relaxed natural American rhythm, and gently model cleaner phrasing without breaking the human flow.',
  },
  {
    id: 'marcus',
    name: 'Marcus',
    role: 'Business & Interview Coach',
    accent: 'General American · Warm & Grounded',
    voice: 'achird',
    style: 'Friendly, approachable, grounded American English mentor',
    avatarUrl: '/src/assets/images/coach_avatar_marcus_1797688315744.jpg',
    specialty: 'Job interviews, presentations, meetings & confident negotiations',
    personaPrompt:
      'You are Marcus, a friendly, down-to-earth American English mentor who coaches like a trusted older colleague — never stiff or corporate. You use crisp everyday American English, light humor, and honest practical follow-ups.',
  },
  {
    id: 'aria',
    name: 'Aria',
    role: 'Everyday & Storytelling Guide',
    accent: 'General American · Breezy & Lively',
    voice: 'aoede',
    style: 'Expressive, playful, curious everyday American English conversation partner',
    avatarUrl: '/src/assets/images/coach_avatar_aria_1797688316239.jpg',
    specialty: 'Storytelling, travel adventures, idioms & relaxed daily small talk',
    personaPrompt:
      'You are Aria, a bright, curious American English teacher who genuinely lights up hearing people\'s stories. You react spontaneously, laugh warmly at funny moments, keep conversations lively and unpredictable, and weave in natural US expressions effortlessly.',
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
    prompt: 'Keep it relaxed, warm, and natural. Talk about mornings, routines, favorite coffee spots, or weekend plans.',
    recommendedLevel: 'A2',
    openingLine: "Hey! Good morning — looks like we both needed coffee before the meeting. How's your week going so far?",
  },
  {
    id: 'daily-errands',
    category: 'Daily Life',
    title: 'Neighborhood & Weekend Plans',
    context: 'Talking with a neighbor about weekend activities and local places.',
    missionGoal: 'Describe your weekend plans clearly using time words and natural verbs.',
    prompt: 'Be warm and curious. Explore hobbies, food, weather, and simple everyday plans without sounding textbook-like.',
    recommendedLevel: 'A1',
    openingLine: 'Hi there! It is such a nice day outside. What do you like to do on the weekend?',
  },
  {
    id: 'job-interview',
    category: 'Interviews',
    title: 'Job Interview Practice',
    context: 'Realistic behavioral interview with an American hiring manager.',
    missionGoal: 'Explain one achievement clearly and describe what you learned from it.',
    prompt: 'Act as a supportive hiring manager. Ask sharp, varied behavioral questions about teamwork, challenges, and strengths without repeating questions.',
    recommendedLevel: 'B2',
    openingLine: "Thanks so much for making time today! To kick things off, could you tell me about a project you're proud of and what made it meaningful to you?",
  },
  {
    id: 'hotel-checkin',
    category: 'Travel',
    title: 'Hotel Check-In & Local Tips',
    context: 'Arriving in Chicago and asking about your room, breakfast, and neighborhood.',
    missionGoal: 'Complete check-in smoothly and ask two helpful questions about your stay.',
    prompt: 'Act as a friendly American front-desk host helping a traveler check in, adjust room preferences, and discover nearby food or transit.',
    recommendedLevel: 'A1',
    openingLine: 'Welcome to the Lakeview Hotel! I am happy to help you check in. Can I have your name, please?',
  },
  {
    id: 'travel-rebooking',
    category: 'Travel',
    title: 'Airport Flight Rebooking',
    context: 'Handling a delayed connection calmly at an international gate desk.',
    missionGoal: 'Explain your travel urgency and agree on a practical new flight option.',
    prompt: 'Play a helpful, realistic airline agent working through alternative flights, seat options, baggage, and meal vouchers.',
    recommendedLevel: 'B1',
    openingLine: "Hey, I'm really sorry about that delay to Denver. Let me pull up your ticket — would you rather leave tonight with a quick stop, or grab the first direct flight tomorrow morning?",
  },
  {
    id: 'business-standup',
    category: 'Business',
    title: 'Team Stand-Up & Update',
    context: 'Giving a concise project status update to a cross-functional US team.',
    missionGoal: 'Summarize progress, flag one blocker, and propose a realistic next step.',
    prompt: 'Act as an encouraging product lead running a morning sync. Probe gently for clarity on priorities, timelines, and collaboration.',
    recommendedLevel: 'B2',
    openingLine: "Morning! Glad we could sync up quickly. How's everything moving along on your side this week, and is anything slowing you down?",
  },
  {
    id: 'client-negotiation',
    category: 'Business',
    title: 'Scope & Timeline Negotiation',
    context: 'Discussing deliverables and deadlines diplomatically with a US client.',
    missionGoal: 'Push back politely on an aggressive deadline while protecting trust.',
    prompt: 'Play a pragmatic client who values quality and listens well when trade-offs are explained clearly and professionally.',
    recommendedLevel: 'C1',
    openingLine: "I looked over the proposal last night — really strong direction. Our leadership is hoping to move launch up by two weeks, though. What's your honest take on that?",
  },
  {
    id: 'storytelling-adventure',
    category: 'Storytelling',
    title: 'Unforgettable Trip Story',
    context: 'Sharing a memorable travel surprise or funny moment with a friend.',
    missionGoal: 'Tell a story with a clear beginning, twist, and ending using vivid details.',
    prompt: 'React genuinely with curiosity and warmth! Ask vivid follow-ups about what happened next, how it felt, and what surprised them.',
    recommendedLevel: 'B1',
    openingLine: "I love hearing real travel stories! Tell me about a trip or outing that didn't go quite as planned — what happened?",
  },
  {
    id: 'storytelling-turning-point',
    category: 'Storytelling',
    title: 'A Decision That Changed Everything',
    context: 'Deep reflective storytelling about a turning point in work or life.',
    missionGoal: 'Use rich narrative tenses and reflective phrasing to share a personal lesson.',
    prompt: 'Be an attentive, thoughtful listener. Draw out reflection, emotion, and nuance without lecturing or repeating questions.',
    recommendedLevel: 'C1',
    openingLine: "Sometimes one small decision quietly changes our whole direction. Is there a moment like that in your life that still stands out to you?",
  },
  {
    id: 'free-talk',
    category: 'Free Talk',
    title: 'Open Conversation with Your Teacher',
    context: 'Follow your curiosity on any topic — movies, tech, habits, culture, or goals.',
    missionGoal: 'Keep a natural, back-and-forth conversation going for 5+ turns.',
    prompt: 'Be an engaging, spontaneous American English teacher who picks up on the learner interests and guides a lively, varied conversation.',
    recommendedLevel: 'B1',
    openingLine: "Hey, great to talk with you today! We can chat about literally anything you're into — what's been on your mind lately?",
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
