export type HrJobTrackId =
  | 'customer_service'
  | 'call_center'
  | 'sales_support'
  | 'tech_support'
  | 'office_admin'
  | 'mixed';

export type HrRecruiterMood = 'warm' | 'professional' | 'fast_paced' | 'skeptical';
export type HrCefrLevel = 'A2' | 'B1' | 'B2' | 'C1';

export interface HrJobTrack {
  id: HrJobTrackId;
  label: string;
  shortLabel: string;
  description: string;
  companyName: string;
  roleTitle: string;
}

export interface HrRecruiterPersona {
  id: string;
  name: string;
  title: string;
  company: string;
  accentHint: string;
  voicePitch: number;
  voiceRateOffset: number;
  mood: HrRecruiterMood;
  moodLabel: string;
  avatarInitials: string;
  colorClass: string;
}

export interface HrConversationTurn {
  question: string;
  answer: string;
  isCurveball?: boolean;
  questionType?: string;
}

export interface HrVerdictReport {
  id: string;
  createdAt: number;
  decision: 'yes' | 'no';
  headline: string;
  message: string;
  overallScore: number;
  scores: {
    englishProficiency: number;
    fluencyAndClarity: number;
    confidenceAndTone: number;
    answerRelevance: number;
  };
  strengths: string[];
  improvements: string[];
  questionReviews: Array<{
    question: string;
    yourAnswer: string;
    feedback: string;
    betterAnswer: string;
  }>;
  trackLabel: string;
  recruiterName: string;
  cefrLevel: HrCefrLevel;
  questionCount: number;
}

export const HR_JOB_TRACKS: HrJobTrack[] = [
  {
    id: 'customer_service',
    label: 'Customer Service',
    shortLabel: 'Customer Service',
    description: 'Empathy, calm answers, handling upset callers, and clear English.',
    companyName: 'Northstar Care',
    roleTitle: 'Customer Service Representative',
  },
  {
    id: 'call_center',
    label: 'Call Center Agent',
    shortLabel: 'Call Center',
    description: 'Phone poise, fast thinking, night shifts, KPIs, and polite phrasing.',
    companyName: 'GlobalDesk Connect',
    roleTitle: 'International Call Center Agent',
  },
  {
    id: 'sales_support',
    label: 'Sales & Account Support',
    shortLabel: 'Sales Support',
    description: 'Persuasion, objection handling, confidence, and staying upbeat.',
    companyName: 'BrightLine Solutions',
    roleTitle: 'Inside Sales & Support Specialist',
  },
  {
    id: 'tech_support',
    label: 'Technical Support',
    shortLabel: 'Tech Support',
    description: 'Explaining steps simply to confused callers without jargon.',
    companyName: 'CloudBridge Systems',
    roleTitle: 'Tier 1 Technical Support Associate',
  },
  {
    id: 'office_admin',
    label: 'Office & Admin',
    shortLabel: 'Office Admin',
    description: 'Organization, teamwork, priorities, and professional email/call skills.',
    companyName: 'Harborview Group',
    roleTitle: 'Operations & Admin Coordinator',
  },
  {
    id: 'mixed',
    label: 'Surprise Me (Any HR Call)',
    shortLabel: 'Surprise Me',
    description: 'Unpredictable mix of classic and curveball HR screening questions.',
    companyName: 'Meridian Partners',
    roleTitle: 'Client Support Associate',
  },
];

export const HR_RECRUITER_POOL: Omit<HrRecruiterPersona, 'company'>[] = [
  {
    id: 'rachel',
    name: 'Rachel Bennett',
    title: 'Senior Talent Specialist',
    accentHint: 'en-US',
    voicePitch: 1.04,
    voiceRateOffset: 0,
    mood: 'warm',
    moodLabel: 'Warm & Encouraging',
    avatarInitials: 'RB',
    colorClass: 'from-violet-600 to-sky-500',
  },
  {
    id: 'david',
    name: 'David Mercer',
    title: 'HR Screening Manager',
    accentHint: 'en-US',
    voicePitch: 0.92,
    voiceRateOffset: -0.02,
    mood: 'professional',
    moodLabel: 'Calm & Professional',
    avatarInitials: 'DM',
    colorClass: 'from-sky-600 to-indigo-500',
  },
  {
    id: 'hannah',
    name: 'Hannah Park',
    title: 'Recruiting Lead',
    accentHint: 'en-US',
    voicePitch: 1.06,
    voiceRateOffset: 0.06,
    mood: 'fast_paced',
    moodLabel: 'Fast-Paced & Busy',
    avatarInitials: 'HP',
    colorClass: 'from-amber-500 to-rose-500',
  },
  {
    id: 'omar',
    name: 'Omar Patel',
    title: 'Operations Hiring Partner',
    accentHint: 'en-GB',
    voicePitch: 0.95,
    voiceRateOffset: 0.01,
    mood: 'skeptical',
    moodLabel: 'Direct & Detail-Focused',
    avatarInitials: 'OP',
    colorClass: 'from-emerald-600 to-teal-500',
  },
  {
    id: 'claire',
    name: 'Claire Hughes',
    title: 'People & Culture Coordinator',
    accentHint: 'en-GB',
    voicePitch: 1.02,
    voiceRateOffset: -0.01,
    mood: 'warm',
    moodLabel: 'Warm & Friendly',
    avatarInitials: 'CH',
    colorClass: 'from-rose-500 to-violet-600',
  },
];

export const HR_MOOD_OPTIONS: Array<{ id: HrRecruiterMood | 'random'; label: string; hint: string }> = [
  { id: 'random', label: 'Random HR Mood', hint: 'Most realistic' },
  { id: 'warm', label: 'Warm', hint: 'Friendly tone' },
  { id: 'professional', label: 'Neutral', hint: 'Standard call' },
  { id: 'fast_paced', label: 'Busy & Fast', hint: 'Quick pace' },
  { id: 'skeptical', label: 'Direct', hint: 'Probing follow-ups' },
];

const OPENING_QUESTIONS: Record<HrCefrLevel, string[]> = {
  A2: [
    'Can you tell me a little bit about yourself?',
    'Why do you want this job with our company?',
    'Tell me about one job or project you liked doing.',
  ],
  B1: [
    'To get started, could you tell me about yourself and why you applied today?',
    'Walk me through your background briefly — what kind of work have you been doing lately?',
    'Thanks for picking up! Tell me a bit about yourself and what makes you a good fit for this role.',
  ],
  B2: [
    'To kick things off, give me a quick overview of your background and what caught your eye about this role.',
    'Thanks for hopping on a quick call! Tell me about yourself in about a minute — focus on what you want me to remember.',
    'I have your name right here, but I’d rather hear it from you: who are you professionally, and why this team?',
  ],
  C1: [
    'Let’s jump straight in — walk me through the thread connecting your recent experience to this role in under ninety seconds.',
    'Before we dive into specifics, pitch yourself briefly: what brings you to this call today, and why now?',
    'Thanks for taking my call. Give me the headline version of your background and what you bring to a fast-moving team.',
  ],
};

export const UNEXPECTED_CURVEBALL_EXAMPLES: string[] = [
  'Why should we NOT hire you?',
  'Your manager asks you to cover a last-minute weekend shift in two hours — how do you answer?',
  'Tell me about a real mistake you made recently and didn’t expect.',
  'If I asked your last teammate or teacher to complain about one habit of yours, what would they say?',
  'Convince me you will still sound genuinely polite on your 70th call of the day.',
  'Explain what your favorite app does to someone who has never used a smartphone — in two sentences.',
  'A caller tells you your English is hard to understand. How do you respond without freezing up?',
  'What would you do during your very first week if nobody had time to train you properly?',
  'Tell me something about yourself that is NOT on your CV.',
  'Give me a quick answer: would you rather be fast or 100% accurate — and why?',
];

export function normalizeHrCefr(level?: string): HrCefrLevel {
  const up = String(level || 'B1').toUpperCase();
  if (up === 'A1' || up === 'A2') return 'A2';
  if (up === 'B2') return 'B2';
  if (up === 'C1' || up === 'C2') return 'C1';
  return 'B1';
}

export function getHrTrackById(id: HrJobTrackId): HrJobTrack {
  return HR_JOB_TRACKS.find((t) => t.id === id) || HR_JOB_TRACKS[0];
}

export function pickRecruiter(
  track: HrJobTrack,
  moodPref: HrRecruiterMood | 'random'
): HrRecruiterPersona {
  const pool =
    moodPref === 'random'
      ? HR_RECRUITER_POOL
      : HR_RECRUITER_POOL.filter((r) => r.mood === moodPref);
  const candidates = pool.length > 0 ? pool : HR_RECRUITER_POOL;
  const chosen = candidates[Math.floor(Math.random() * candidates.length)];
  return {
    ...chosen,
    company: track.companyName,
  };
}

export function buildOpeningGreeting(
  recruiter: HrRecruiterPersona,
  track: HrJobTrack,
  cefrLevel: HrCefrLevel
): { greeting: string; question: string } {
  const questions = OPENING_QUESTIONS[cefrLevel] || OPENING_QUESTIONS.B1;
  const question = questions[Math.floor(Math.random() * questions.length)];

  const introByMood: Record<HrRecruiterMood, string> = {
    warm: `Hi! This is ${recruiter.name} calling from ${track.companyName} about the ${track.roleTitle} role. Thanks so much for making time — don't be nervous, we'll just chat naturally.`,
    professional: `Hello, this is ${recruiter.name} from the HR team at ${track.companyName}. I'm calling regarding your application for the ${track.roleTitle} position.`,
    fast_paced: `Hey there, ${recruiter.name} calling from ${track.companyName} — I've got about ten minutes between calls to screen for our ${track.roleTitle} opening, so let's keep it crisp.`,
    skeptical: `Good afternoon, ${recruiter.name} from ${track.companyName} HR. I'm doing quick phone screens for our ${track.roleTitle} role today to check communication skills and job readiness.`,
  };

  return {
    greeting: introByMood[recruiter.mood],
    question,
  };
}

const HISTORY_STORAGE_KEY_PREFIX = 'fluentra_hr_interview_history_v1_';
const MAX_HISTORY_ITEMS = 5;

export function loadHrHistory(uid?: string): HrVerdictReport[] {
  if (typeof window === 'undefined') return [];
  try {
    const raw = window.localStorage.getItem(`${HISTORY_STORAGE_KEY_PREFIX}${uid || 'anon'}`);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed.slice(0, MAX_HISTORY_ITEMS) : [];
  } catch {
    return [];
  }
}

export function saveHrHistoryItem(uid: string | undefined, report: HrVerdictReport): HrVerdictReport[] {
  if (typeof window === 'undefined') return [report];
  const existing = loadHrHistory(uid);
  const next = [report, ...existing.filter((item) => item.id !== report.id)].slice(0, MAX_HISTORY_ITEMS);
  try {
    window.localStorage.setItem(`${HISTORY_STORAGE_KEY_PREFIX}${uid || 'anon'}`, JSON.stringify(next));
  } catch {
    // Ignore storage quota issues safely
  }
  return next;
}
