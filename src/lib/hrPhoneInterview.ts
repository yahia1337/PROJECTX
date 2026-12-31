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
    'Before we talk about the job, how’s your day going — and what made you click apply today?',
    'So tell me in your own words: what kind of work do you actually enjoy doing?',
    'Just casually, what’s one thing you did recently that you felt really proud of?',
  ],
  B1: [
    'Forget the formal speech for a second — what’s been keeping you busy lately, and why did this role catch your eye?',
    'I’ve got your details open, though I’d way rather hear it from you: what kind of work makes you forget to check the clock?',
    'Easy opener — if we ended up working together, what should I know about you first?',
  ],
  B2: [
    'Skip the rehearsed intro — tell me what you’ve actually been excited about lately and why this team felt worth a call.',
    'Honest question to kick us off: what’s one thing on your mind when you picture a job you wouldn’t want to quit in six months?',
    'Before we get into anything serious, give me the real version — how did you end up interested in this kind of role?',
  ],
  C1: [
    'Let’s skip the usual resume pitch — what’s a problem you actually like solving that made you want to talk to us?',
    'I’m curious right out of the gate: what kind of work drains your energy fast, and what does the opposite?',
    'No textbook answers needed — what’s the honest story behind why you’re looking at this move right now?',
  ],
};

export const UNEXPECTED_CURVEBALL_EXAMPLES: string[] = [
  'What’s something totally normal about a job that secretly drives you crazy?',
  'Your manager texts asking if you can jump on a sudden shift in two hours — what’s your honest first thought and reply?',
  'Tell me about a time you messed something up and couldn’t blame anyone else — how did you handle the awkward part?',
  'If I grabbed a coffee with someone you worked closely with, what’s the first funny or annoying habit they’d mention?',
  'It’s hour seven, everyone’s tired, and a caller snaps at you over something tiny — how do you stay real without snapping back?',
  'Explain what your favorite app does to your grandparent in two simple sentences.',
  'Someone politely interrupts and says they didn’t catch your English — how do you handle it smoothly without panicking?',
  'Suppose nobody had time to train you properly in week one. What would you actually do on day two?',
  'Give me one real thing about you that would never show up on a CV.',
  'Quick gut call: if you had to pick one under pressure — being fast or being 100% accurate — which wins for you and why?',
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
    warm: `Hey! It’s ${recruiter.name} over at ${track.companyName}. Thanks for picking up — seriously, relax, this is just a normal chat about the ${track.roleTitle} opening.`,
    professional: `Hi, it’s ${recruiter.name} from ${track.companyName}. Really glad we connected for a few minutes to talk through the ${track.roleTitle} role.`,
    fast_paced: `Hey there, ${recruiter.name} calling from ${track.companyName}! Just grabbed ten minutes between meetings to chat about our ${track.roleTitle} role, so let’s jump right in.`,
    skeptical: `Hey, ${recruiter.name} from ${track.companyName} here. I’m keeping these quick and real today — I just want to hear how you think and talk.`,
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
