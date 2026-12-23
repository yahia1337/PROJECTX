export type CoachSessionMode = 'normal' | 'interview';
export type InterviewFeedbackMode = 'real_interview' | 'practice';
export type InterviewRoleplayPhase = 'hr_interview' | 'customer_scenario';
export type CustomerScenarioId =
  | 'internet_outage'
  | 'double_charge'
  | 'immediate_refund'
  | 'impatient_interrupter';
export type InterviewQuestionCategory =
  | 'PERSONAL'
  | 'CUSTOMER_SERVICE'
  | 'BEHAVIORAL'
  | 'PROFESSIONAL';

export interface InterviewConfigPayload {
  mode: CoachSessionMode;
  feedbackMode?: InterviewFeedbackMode;
  phase?: InterviewRoleplayPhase;
  activeScenarioId?: CustomerScenarioId;
}

export interface InterviewTurnMetrics {
  confidence: number;
  professionalism: number;
  relevance: number;
  problemSolving: number;
  improvedAnswer: string;
  vocabAlternatives: string[];
}

export interface InterviewMistakeItem {
  issue: string;
  explanation: string;
}

export interface InterviewCoachingBreakdown {
  originalAnswer: string;
  mistakesAndExplanations: InterviewMistakeItem[];
  improvedNaturalAnswer: string;
  vocabularyAlternatives: string[];
  modelResponse: string;
  recommendations: string[];
}

export interface InterviewHighlightAnswer {
  quote: string;
  reason: string;
}

export interface InterviewCompletionReport {
  overallScore: number;
  customerServiceReadinessScore: number;
  customerServiceReadiness: string;
  englishCommunication: string;
  grammarAndVocabulary: string;
  pronunciationAndFluency: string;
  strongestAnswer: InterviewHighlightAnswer;
  weakestAnswer: InterviewHighlightAnswer;
  breakdowns: InterviewCoachingBreakdown[];
  practiceExercises: string[];
}

export interface CustomerScenarioDefinition {
  id: CustomerScenarioId;
  title: string;
  shortLabel: string;
  customerName: string;
  mood: string;
  summary: string;
  deescalationGoal: string;
  triggerPattern: RegExp;
  openingLines: Record<'A2' | 'B1' | 'B2' | 'C1', string>;
  coachingFocus: string;
}

export interface InterviewQuestionItem {
  id: string;
  category: InterviewQuestionCategory;
  baseQuestion: string;
  adapted: Record<'A2' | 'B1' | 'B2' | 'C1', string>;
}

export function normalizeInterviewCefr(level?: string): 'A2' | 'B1' | 'B2' | 'C1' {
  const up = String(level || 'B1').toUpperCase();
  if (up === 'A1' || up === 'A2') return 'A2';
  if (up === 'B2') return 'B2';
  if (up === 'C1' || up === 'C2') return 'C1';
  return 'B1';
}

export const CUSTOMER_SCENARIOS: CustomerScenarioDefinition[] = [
  {
    id: 'internet_outage',
    title: 'Angry Customer: Internet Outage',
    shortLabel: 'Internet Outage',
    customerName: 'Jordan',
    mood: 'Frustrated & urgent',
    summary: 'Customer lost home internet right before an important work meeting and demands a fix now.',
    deescalationGoal: 'Empathize sincerely, take ownership, confirm account details, and outline clear next steps.',
    triggerPattern: /\b(internet|wifi|wi-fi|outage|connection|offline|network down|no service)\b/i,
    openingLines: {
      A2: "Hi! My internet stopped working ten minutes ago. I have a work meeting right now. What can you do to help me?",
      B1: "Hello, my home internet just went out right before an important meeting! I pay every month for this. Why is it down, and how fast can you fix it?",
      B2: "Look, I'm really frustrated right now—my internet dropped in the middle of a client call, and this is the second time this month. I need to know what you're going to do about this immediately.",
      C1: "I've been on hold and my fiber connection just died in the middle of a board presentation. Honestly, this level of reliability is unacceptable—walk me through how you're going to resolve this and make it right today.",
    },
    coachingFocus: 'Acknowledge impact first, avoid blaming the customer, and offer a clear timeline or backup step.',
  },
  {
    id: 'double_charge',
    title: 'Frustrated Customer: Double Charge',
    shortLabel: 'Double Charge',
    customerName: 'Taylor',
    mood: 'Worried & upset',
    summary: 'Customer sees two identical billing charges on their bank statement and worries about overdraft fees.',
    deescalationGoal: 'Reassure calmly, explain verification steps clearly, and give a realistic refund timeline.',
    triggerPattern: /\b(double charge|charged twice|two charges|duplicate charge|billing error|billed twice)\b/i,
    openingLines: {
      A2: "Hi, I checked my bank card today and you charged me two times for the same order. I need my money back, please.",
      B1: "Hey, I'm upset because I just saw two identical charges from your company on my card! That's a lot of money. Can you fix this right away?",
      B2: "I just opened my banking app and saw I was billed twice this morning. If that extra charge clears, it's going to mess up my rent payment. How did this happen and when will the money be back?",
      C1: "I'm looking at my statement and there are two posted charges for the exact same subscription renewal. I need clarity immediately on whether one is a pending hold, when the reversal hits, and what you'll do if my bank hits me with an overdraft fee.",
    },
    coachingFocus: 'Stay calm and transparent about timelines without making promises outside policy.',
  },
  {
    id: 'immediate_refund',
    title: 'Demanding Customer: Immediate Refund',
    shortLabel: 'Immediate Refund',
    customerName: 'Morgan',
    mood: 'Assertive & demanding',
    summary: 'Customer insists on an instant full refund even though the item is outside the standard return window.',
    deescalationGoal: 'Validate their frustration, communicate policy politely without sounding robotic, and offer realistic alternatives.',
    triggerPattern: /\b(immediate refund|refund right now|demand a refund|money back now|instant refund|full refund)\b/i,
    openingLines: {
      A2: "Hello. I don't want this product anymore. I want a full refund today, right now.",
      B1: "Hi, I bought this item five weeks ago and I'm not happy with it. I want my full refund processed immediately—no excuses, please.",
      B2: "I've already explained this twice in chat: I want an immediate refund back to my card today. Don't read me a policy script—just tell me how you're going to approve this.",
      C1: "I'm a loyal customer who has spent thousands here over the past two years. I expect an immediate refund issued right now—not store credit, not a ticket number. What are you empowered to do for me?",
    },
    coachingFocus: 'Balance empathy with firm, polite boundaries and pivot smoothly to constructive alternatives.',
  },
  {
    id: 'impatient_interrupter',
    title: 'Impatient Customer: Constant Interruptions',
    shortLabel: 'Impatient Caller',
    customerName: 'Casey',
    mood: 'Rushed & impatient',
    summary: 'Customer keeps cutting you off, pushes for quick answers, and gets irritated by long explanations.',
    deescalationGoal: 'Keep responses crisp, politely regain control of the conversation, and confirm agreement step by step.',
    triggerPattern: /\b(impatient|interrupt|interrupts|interrupting|cutting me off|won't listen|rude caller)\b/i,
    openingLines: {
      A2: "Hi, sorry, I am in a big hurry! My order is late. Tell me fast—where is it?",
      B1: "Yeah, hi—look, I only have two minutes, so don't give me a long speech. Where is my package and why isn't it here yet?",
      B2: "Listen, I don't have time for a bunch of verification questions—my delivery was supposed to arrive yesterday. Just give me the bottom line right now!",
      C1: "Before you even start your greeting, I'm stepping into a meeting in ninety seconds. Skip the scripted apologies, stop making me repeat myself, and give me an exact answer on my delayed shipment.",
    },
    coachingFocus: 'Match their urgency with brief, structured sentences and calm, respectful pacing.',
  },
];

export const INTERVIEW_QUESTION_BANK: InterviewQuestionItem[] = [
  // PERSONAL
  {
    id: 'pers_about',
    category: 'PERSONAL',
    baseQuestion: 'Tell me about yourself.',
    adapted: {
      A2: 'Can you tell me a little about yourself and your experience?',
      B1: 'To start us off, could you tell me a little about yourself?',
      B2: 'To kick things off, tell me about yourself and what led you to apply for this customer service role.',
      C1: "To start off, walk me through your background and what makes you excited about stepping into an international customer service role here.",
    },
  },
  {
    id: 'pers_why_cs',
    category: 'PERSONAL',
    baseQuestion: 'Why do you want to work in customer service?',
    adapted: {
      A2: 'Why do you want to work helping customers?',
      B1: 'Why do you want to work in customer service?',
      B2: 'What draws you specifically to working in customer service?',
      C1: 'What genuinely motivates you to build a career in customer support and high-touch service?',
    },
  },
  {
    id: 'pers_why_hire',
    category: 'PERSONAL',
    baseQuestion: 'Why should we hire you?',
    adapted: {
      A2: 'Why would you be a good person for this job?',
      B1: 'Why should we hire you for our support team?',
      B2: 'What makes you stand out as the right hire for this team?',
      C1: "If you had to pitch yourself in thirty seconds, why should we hire you over other strong candidates?",
    },
  },
  {
    id: 'pers_strengths_weaknesses',
    category: 'PERSONAL',
    baseQuestion: 'What are your strengths and weaknesses?',
    adapted: {
      A2: 'What is one thing you are very good at, and one thing you want to improve?',
      B1: 'What would you say are your biggest strengths and one weakness you are working on?',
      B2: 'Tell me about your core strengths and one area of weakness you have actively been improving.',
      C1: 'What key strengths would you bring to the floor on day one, and what blind spot or weakness are you intentionally developing?',
    },
  },
  // CUSTOMER_SERVICE
  {
    id: 'cs_angry',
    category: 'CUSTOMER_SERVICE',
    baseQuestion: 'How would you handle an angry customer?',
    adapted: {
      A2: 'How do you help a customer who is very angry?',
      B1: 'How would you handle an angry or upset customer on the phone?',
      B2: 'Walk me through how you would calm down an angry customer and move toward a solution.',
      C1: 'Take me step by step through how you de-escalate an irate customer while protecting both customer trust and company policy.',
    },
  },
  {
    id: 'cs_excellence',
    category: 'CUSTOMER_SERVICE',
    baseQuestion: 'What does excellent customer service mean to you?',
    adapted: {
      A2: 'What does good customer service mean to you?',
      B1: 'In your opinion, what does excellent customer service mean?',
      B2: 'What does excellent customer service really look like to you in practice?',
      C1: 'How do you distinguish merely acceptable support from truly memorable, excellent customer service?',
    },
  },
  {
    id: 'cs_impossible',
    category: 'CUSTOMER_SERVICE',
    baseQuestion: 'What would you do if a customer asked for a solution you cannot give?',
    adapted: {
      A2: 'What do you say if a customer asks for something you cannot give them?',
      B1: 'How would you handle a customer who asks for a solution that goes against company rules?',
      B2: 'Suppose a customer demands a solution you are not allowed to offer. How would you handle that conversation?',
      C1: 'When a customer pushes firmly for an exception or outcome you simply cannot authorize, how do you say no without losing rapport?',
    },
  },
  {
    id: 'cs_refuses_listen',
    category: 'CUSTOMER_SERVICE',
    baseQuestion: 'How would you handle a customer who refuses to listen?',
    adapted: {
      A2: 'What can you do when a customer keeps talking and does not listen to you?',
      B1: 'How would you stay calm and handle a customer who refuses to listen to your explanation?',
      B2: 'How do you regain control of a call when a customer keeps interrupting and refuses to listen?',
      C1: 'Tell me how you navigate a conversation with a customer who is speaking over you and unwilling to hear policy or troubleshooting steps.',
    },
  },
  // BEHAVIORAL
  {
    id: 'beh_pressure',
    category: 'BEHAVIORAL',
    baseQuestion: 'Tell me about a time you worked under pressure.',
    adapted: {
      A2: 'Can you tell me about a very busy or stressful day at work or school, and what you did?',
      B1: 'Tell me about a time when you had to work under a lot of pressure.',
      B2: 'Give me an example of a high-pressure situation you faced and how you handled it.',
      C1: 'Walk me through a time when competing deadlines or intense pressure put your composure to the test. What actions did you take and what was the outcome?',
    },
  },
  {
    id: 'beh_challenge',
    category: 'BEHAVIORAL',
    baseQuestion: 'Tell me about a challenging situation you handled.',
    adapted: {
      A2: 'Tell me about a hard problem you had to solve and how you fixed it.',
      B1: 'Tell me about a challenging situation with a person or task and how you solved it.',
      B2: 'Describe a challenging problem you encountered and the steps you took to resolve it.',
      C1: 'Tell me about a complex or ambiguous challenge you owned from start to finish. How did you decide what to do, and what did you learn?',
    },
  },
  {
    id: 'beh_criticism',
    category: 'BEHAVIORAL',
    baseQuestion: 'How do you handle criticism or negative feedback?',
    adapted: {
      A2: 'How do you feel when a manager tells you to fix something?',
      B1: 'How do you usually handle criticism or negative feedback from a supervisor?',
      B2: 'Tell me how you react when you receive constructive criticism or tough feedback at work.',
      C1: 'How do you process sharp or critical feedback in the moment and turn it into measurable improvement?',
    },
  },
  // PROFESSIONAL
  {
    id: 'prof_night_shifts',
    category: 'PROFESSIONAL',
    baseQuestion: 'Are you comfortable working night shifts?',
    adapted: {
      A2: 'Can you work at night or on different schedules if needed?',
      B1: 'Our global customers call around the clock—are you comfortable working night shifts or flexible hours?',
      B2: 'Because we support international customers, schedules rotate. How comfortable are you with working night shifts?',
      C1: 'Supporting global time zones often involves night or rotating shifts. How would you structure your routine to maintain consistency and energy on those shifts?',
    },
  },
  {
    id: 'prof_repetitive',
    category: 'PROFESSIONAL',
    baseQuestion: 'How do you manage repetitive tasks?',
    adapted: {
      A2: 'In this job you answer similar questions every day. How do you stay happy and focused?',
      B1: 'Some support questions repeat every day. How do you stay focused and friendly during repetitive tasks?',
      B2: 'How do you stay sharp, accurate, and genuinely empathetic when handling high volumes of repetitive requests?',
      C1: 'High-volume support involves substantial repetition. What habits keep your quality and warmth consistent on the fiftieth similar ticket of the day?',
    },
  },
  {
    id: 'prof_targets',
    category: 'PROFESSIONAL',
    baseQuestion: 'How do you handle performance targets?',
    adapted: {
      A2: 'How do you feel about daily goals, like helping a certain number of customers?',
      B1: 'How do you handle performance targets like response time and customer satisfaction scores?',
      B2: 'We measure metrics like average handle time and CSAT. How do you balance speed targets with great service?',
      C1: 'How do you balance strict KPIs—such as average handle time, first-contact resolution, and CSAT—without making customers feel rushed?',
    },
  },
];

export interface DetectedInterviewIntent {
  action: 'enter' | 'exit' | 'switch_scenario' | 'none';
  phase?: InterviewRoleplayPhase;
  scenarioId?: CustomerScenarioId;
  feedbackMode?: InterviewFeedbackMode;
}

const EXIT_INTERVIEW_PATTERN =
  /\b(exit|leave|stop|end|quit)\s+(the\s+)?(interview|roleplay|role-play|simulation|recruiter\s+mode)\b|\bback\s+to\s+(normal|regular|everyday)\s*(mode|chat|coach|conversation)?\b|\bswitch\s+to\s+normal\b|\bnormal\s+mode\b/i;

const ENTER_INTERVIEW_PATTERN =
  /\b(customer\s+service|call\s+center|customer\s+support|support\s+agent|cs)\s+(job\s+)?(interview|roleplay|role-play|practice|prep)\b|\b(let'?s|want\s+to|wanna|can\s+we|please)\s+(do|practice|start|try|run)\s+(a\s+)?(job|mock|customer\s+service|call\s+center)\s+interview\b|\bprepare\s+me\s+for\s+(a\s+)?(call\s+center|customer\s+service|customer\s+support|job)\b|\bact\s+(as|like)\s+(an?\s+)?(hr|hiring|job)\s*(recruiter|manager|interviewer)\b|\binterview\s+me\b|\bmock\s+interview\b/i;

const PRACTICE_HINT_PATTERN = /\b(practice\s+mode|give\s+me\s+feedback\s+after\s+each|coach\s+me\s+as\s+we\s+go)\b/i;
const REAL_HINT_PATTERN = /\b(real\s+interview|no\s+interruptions|feedback\s+at\s+the\s+end|just\s+like\s+a\s+real)\b/i;

export function detectInterviewRoleplayIntent(
  text: string,
  currentlyInInterview: boolean
): DetectedInterviewIntent {
  const clean = String(text || '').trim();
  if (!clean) return { action: 'none' };

  if (currentlyInInterview && EXIT_INTERVIEW_PATTERN.test(clean)) {
    return { action: 'exit' };
  }

  // Check explicit customer scenario switch intent
  const asksForScenario =
    /\b(angry\s+customer|customer\s+scenario|roleplay\s+a\s+customer|act\s+as\s+(a\s+)?(angry|frustrated|impatient|demanding)\s+customer|pretend\s+you('?re|\s+are)\s+(a\s+)?customer|practice\s+handling|simulate\s+(a\s+)?call)\b/i.test(
      clean
    );

  if (asksForScenario || (currentlyInInterview && /\bswitch\s+to\b|\btry\s+the\b|\bnext\s+scenario\b/i.test(clean))) {
    const matched = CUSTOMER_SCENARIOS.find((s) => s.triggerPattern.test(clean));
    if (matched) {
      return {
        action: currentlyInInterview ? 'switch_scenario' : 'enter',
        phase: 'customer_scenario',
        scenarioId: matched.id,
        feedbackMode: PRACTICE_HINT_PATTERN.test(clean)
          ? 'practice'
          : REAL_HINT_PATTERN.test(clean)
            ? 'real_interview'
            : undefined,
      };
    }
  }

  if (!currentlyInInterview && ENTER_INTERVIEW_PATTERN.test(clean)) {
    const matchedScenario = asksForScenario
      ? CUSTOMER_SCENARIOS.find((s) => s.triggerPattern.test(clean))
      : undefined;
    return {
      action: 'enter',
      phase: matchedScenario ? 'customer_scenario' : 'hr_interview',
      scenarioId: matchedScenario?.id,
      feedbackMode: PRACTICE_HINT_PATTERN.test(clean)
        ? 'practice'
        : REAL_HINT_PATTERN.test(clean)
          ? 'real_interview'
          : undefined,
    };
  }

  if (!currentlyInInterview && EXIT_INTERVIEW_PATTERN.test(clean)) {
    return { action: 'none' };
  }

  return { action: 'none' };
}

export function getCustomerScenarioById(id?: string): CustomerScenarioDefinition {
  return CUSTOMER_SCENARIOS.find((s) => s.id === id) || CUSTOMER_SCENARIOS[0];
}

export function getInterviewOpeningLine(
  config: InterviewConfigPayload,
  cefrLevel: string,
  coachName: string
): string {
  const level = normalizeInterviewCefr(cefrLevel);
  if (config.phase === 'customer_scenario') {
    const scenario = getCustomerScenarioById(config.activeScenarioId);
    return scenario.openingLines[level];
  }

  if (level === 'A2') {
    return `Hello! I'm ${coachName}, an HR recruiter here. Today I will ask you a few easy questions about customer service, one at a time. Take your time. First question: can you tell me a little about yourself?`;
  }
  if (level === 'B2') {
    return `Hi, I'm ${coachName} with the Talent Acquisition team at GlobalDesk Support. Thanks for taking the time today—we'll cover a few personal, customer service, and situational questions one at a time so it feels like a real conversation. To kick things off, tell me a bit about yourself and what sparked your interest in customer service.`;
  }
  if (level === 'C1') {
    return `Good to meet you—I'm ${coachName}, Senior Talent Partner here at GlobalDesk Support. Over the next few minutes, I'll walk us through a realistic customer service interview covering your background, service philosophy, behavioral scenarios, and shift readiness—one question at a time, with natural follow-ups. Let's dive in: walk me through your background and what makes you excited about this role.`;
  }
  return `Hi there! I'm ${coachName}, an HR recruiter at GlobalDesk Support. Thanks for joining me today. I'll ask you a few interview questions one at a time and listen to your answers just like a real interview. Ready? To start off, could you tell me a little about yourself?`;
}

export function getInterviewModeDisplayTitle(config: InterviewConfigPayload): string {
  if (config.mode !== 'interview') return '';
  if (config.phase === 'customer_scenario') {
    const scenario = getCustomerScenarioById(config.activeScenarioId);
    return `Customer Scenario: ${scenario.shortLabel}`;
  }
  return 'Customer Service Interview';
}
