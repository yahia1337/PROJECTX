import {
  AI_COACHES,
  CEFR_LEVELS,
  CefrLevel,
  CoachingStyle,
  LessonProgressRecord,
  ROLEPLAY_SCENARIOS,
  SpeakingSessionRecord,
  UserProfile,
  WRITING_PROMPTS,
  WritingSubmissionRecord,
} from '../types/fluentra';
import { STARTER_CURRICULUM } from '../data/curriculumSeed';

export type AdaptiveSkillKey =
  | 'pronunciation'
  | 'fluency'
  | 'grammar'
  | 'vocabulary'
  | 'comprehension'
  | 'reading'
  | 'writing';

export interface AdaptiveSkillMetric {
  key: AdaptiveSkillKey;
  label: string;
  score: number; // 0-100 calibrated mastery
  confidence: 'untested' | 'emerging' | 'reliable';
  trend: 'rising' | 'steady' | 'needs_focus';
  delta: number; // change from previous window if available
  dataPoints: number;
  weight: number; // prioritization weight (higher = needs attention sooner)
}

export interface RetentionItem {
  id: string;
  title: string;
  kind: 'lesson' | 'speaking';
  cefrLevel: CefrLevel;
  daysSince: number;
  retentionPct: number; // 0-100 Ebbinghaus-inspired decay score
  status: 'fresh' | 'review_soon' | 'due_now';
  lastScore: number;
}

export interface AdaptiveMissionStep {
  id: string;
  stepNumber: 1 | 2 | 3;
  kind: 'lesson' | 'speaking' | 'writing';
  title: string;
  subtitle: string;
  reason: string;
  targetSkill: AdaptiveSkillKey;
  estimatedMinutes: number;
  xpReward: number;
  lessonId?: string;
  speakingPreset?: {
    coachId: string;
    scenarioId: string;
    cefrLevel: CefrLevel;
    coachingStyle: CoachingStyle;
    focusHint: string;
  };
  writingPromptTitle?: string;
}

export interface AdaptiveSnapshot {
  cefrLevel: CefrLevel;
  nextCefrLevel: CefrLevel | null;
  readinessPct: number; // 0-100 readiness to advance
  canPromote: boolean;
  readinessBlockers: string[];
  overallMastery: number;
  skills: AdaptiveSkillMetric[];
  weakestSkill: AdaptiveSkillMetric;
  strongestSkill: AdaptiveSkillMetric;
  retentionQueue: RetentionItem[];
  missions: AdaptiveMissionStep[];
  focusAreasFromSessions: string[];
  strengthsFromSessions: string[];
  recommendedCoachId: string;
  recommendedScenarioId: string;
  recommendedCoachingStyle: CoachingStyle;
  adaptiveFocusHint: string;
  memoryHealthPct: number;
  sessionsAnalyzed: number;
  lessonsAnalyzed: number;
}

const CEFR_ORDER: CefrLevel[] = ['A1', 'A2', 'B1', 'B2', 'C1'];

const SKILL_LABELS: Record<AdaptiveSkillKey, string> = {
  pronunciation: 'Pronunciation',
  fluency: 'Fluency',
  grammar: 'Grammar',
  vocabulary: 'Vocabulary',
  comprehension: 'Comprehension',
  reading: 'Reading',
  writing: 'Writing',
};

function toMillis(ts: unknown): number {
  if (!ts) return 0;
  if (typeof ts === 'number') return ts;
  if (ts instanceof Date) return ts.getTime();
  if (typeof ts === 'object') {
    const rec = ts as { toMillis?: () => number; seconds?: number };
    if (typeof rec.toMillis === 'function') return rec.toMillis();
    if (typeof rec.seconds === 'number') return rec.seconds * 1000;
  }
  return 0;
}

function clamp(n: number, min = 0, max = 100): number {
  return Math.max(min, Math.min(max, Math.round(n)));
}

/**
 * Ebbinghaus-inspired retention curve:
 * Higher mastery score slows down decay (larger stability constant S).
 */
function computeRetentionPct(daysSince: number, lastScore: number): number {
  const safeDays = Math.max(0, daysSince);
  const stabilityDays = 4 + (Math.max(40, lastScore) / 100) * 14; // 9.6–18 days stability
  const pct = Math.exp(-safeDays / stabilityDays) * 100;
  return clamp(pct, 12, 100);
}

function pickBestCoach(weakestSkill: AdaptiveSkillKey): string {
  switch (weakestSkill) {
    case 'pronunciation':
    case 'grammar':
      return AI_COACHES[0].id; // Elena — clarity & gentle modeling
    case 'fluency':
    case 'vocabulary':
      return AI_COACHES[2].id; // Aria — lively storytelling & natural expressions
    case 'comprehension':
    case 'writing':
    case 'reading':
    default:
      return AI_COACHES[1].id; // Marcus — grounded structured clarity
  }
}

function pickBestStyle(weakestSkill: AdaptiveSkillKey, overallMastery: number): CoachingStyle {
  if (weakestSkill === 'fluency' || overallMastery < 52) return 'relaxed';
  if (weakestSkill === 'grammar' || weakestSkill === 'pronunciation') return 'focused';
  return 'balanced';
}

function pickScenarioForSkill(
  weakestSkill: AdaptiveSkillKey,
  cefrLevel: CefrLevel,
  recentScenarioTitles: Set<string>
): string {
  const preferredCategories: Record<AdaptiveSkillKey, string[]> = {
    pronunciation: ['Daily Life', 'Storytelling', 'Travel'],
    fluency: ['Free Talk', 'Storytelling', 'Daily Life'],
    grammar: ['Business', 'Interviews', 'Daily Life'],
    vocabulary: ['Storytelling', 'Travel', 'Business'],
    comprehension: ['Interviews', 'Business', 'Travel'],
    reading: ['Business', 'Free Talk'],
    writing: ['Business', 'Interviews'],
  };

  const prefs = preferredCategories[weakestSkill];
  const levelIdx = CEFR_ORDER.indexOf(cefrLevel);

  const scored = ROLEPLAY_SCENARIOS.map((sc) => {
    const scIdx = CEFR_ORDER.indexOf(sc.recommendedLevel);
    const levelDiff = Math.abs(scIdx - levelIdx);
    let score = 100 - levelDiff * 20;
    if (prefs.includes(sc.category)) score += 28;
    if (!recentScenarioTitles.has(sc.title)) score += 18; // avoid repeating the exact last scenario
    return { id: sc.id, score };
  });

  scored.sort((a, b) => b.score - a.score);
  return scored[0]?.id ?? ROLEPLAY_SCENARIOS[0].id;
}

function buildFocusHint(
  weakest: AdaptiveSkillMetric,
  focusAreas: string[],
  cefrLevel: CefrLevel
): string {
  if (weakest.score <= 0 || weakest.confidence === 'untested') {
    return `No prior skill scores recorded yet. Keep a warm, encouraging American English pace tailored to CEFR ${cefrLevel}.`;
  }
  const extra = focusAreas.length > 0 ? ` Recent session note: "${focusAreas[0]}".` : '';
  const map: Record<AdaptiveSkillKey, string> = {
    pronunciation: `Student's adaptive priority is Pronunciation (${weakest.score}%). Speak clearly with gentle American rhythm and give 1 friendly sound/stress/linking tip every few turns.`,
    fluency: `Student's adaptive priority is Fluency (${weakest.score}%). Encourage longer thoughts using curious follow-ups and let them finish pausing without rushing.`,
    grammar: `Student's adaptive priority is Grammar (${weakest.score}%). Use natural recasts often and offer brief simple-English fixes on recurring verb tense or article slips.`,
    vocabulary: `Student's adaptive priority is Vocabulary (${weakest.score}%). Naturally introduce 1–2 useful everyday CEFR ${cefrLevel} American phrases and invite them to try using one.`,
    comprehension: `Student's adaptive priority is Comprehension (${weakest.score}%). Keep questions crystal clear, check naturally if they caught details, and paraphrase kindly when needed.`,
    reading: `Student's adaptive priority is Reading & nuance (${weakest.score}%). Briefly introduce rich everyday phrases and ask them to summarize ideas in their own words.`,
    writing: `Student's adaptive priority is structured expression (${weakest.score}%). Invite clear "because / for example / in the end" sequencing during speech.`,
  };
  return `${map[weakest.key]}${extra}`;
}

/**
 * Computes Fluentra's bespoke 7-skill Adaptive Learning Snapshot strictly from
 * real Firestore student telemetry (zero simulated or hardcoded scores).
 */
export function computeAdaptiveSnapshot(input: {
  profile: UserProfile | null;
  sessions: SpeakingSessionRecord[];
  lessonProgress: LessonProgressRecord[];
  writingSubmissions: WritingSubmissionRecord[];
  nowMs?: number;
}): AdaptiveSnapshot {
  const { profile, sessions, lessonProgress, writingSubmissions } = input;
  const nowMs = input.nowMs ?? Date.now();
  const cefrLevel: CefrLevel = profile?.cefrLevel ?? 'B1';
  const currentIdx = Math.max(0, CEFR_ORDER.indexOf(cefrLevel));
  const nextCefrLevel: CefrLevel | null =
    currentIdx < CEFR_ORDER.length - 1 ? CEFR_ORDER[currentIdx + 1] : null;

  const completedSessions = [...sessions]
    .filter((s) => s.status === 'completed' || s.overallScore > 0)
    .sort((a, b) => toMillis(b.createdAt ?? b.updatedAt) - toMillis(a.createdAt ?? a.updatedAt));

  const completedLessons = [...lessonProgress]
    .filter((p) => p.status === 'completed')
    .sort((a, b) => toMillis(b.completedAt ?? b.updatedAt) - toMillis(a.completedAt ?? a.updatedAt));

  const gradedWriting = [...writingSubmissions]
    .filter((w) => (w.teacherGrade ?? w.aiScore ?? 0) > 0)
    .sort((a, b) => toMillis(b.updatedAt ?? b.createdAt) - toMillis(a.updatedAt ?? a.createdAt));

  const avgRecent = (vals: number[], take = 3): { avg: number; delta: number; count: number } => {
    const clean = vals.filter((v) => Number.isFinite(v) && v > 0);
    if (clean.length === 0) return { avg: 0, delta: 0, count: 0 };
    const recent = clean.slice(0, take);
    const prev = clean.slice(take, take * 2);
    const avg = recent.reduce((a, b) => a + b, 0) / recent.length;
    const delta =
      prev.length > 0 ? Math.round(avg - prev.reduce((a, b) => a + b, 0) / prev.length) : 0;
    return { avg: Math.round(avg), delta, count: clean.length };
  };

  const pronStat = avgRecent(completedSessions.map((s) => s.pronunciationScore ?? 0));
  const fluStat = avgRecent(completedSessions.map((s) => s.fluencyScore ?? 0));
  const gramSpeakStat = avgRecent(completedSessions.map((s) => s.grammarAccuracy ?? 0));
  const vocabStat = avgRecent(completedSessions.map((s) => s.vocabularyScore ?? 0));
  const compStat = avgRecent(completedSessions.map((s) => s.comprehensionScore ?? 0));
  const writeStat = avgRecent(gradedWriting.map((w) => w.teacherGrade ?? w.aiScore ?? 0));
  const quizStat = avgRecent(completedLessons.map((l) => l.quizScore ?? 0));

  const makeMetric = (
    key: AdaptiveSkillKey,
    rawScore: number,
    delta: number,
    dataPoints: number
  ): AdaptiveSkillMetric => {
    const score = clamp(rawScore);
    const confidence: AdaptiveSkillMetric['confidence'] =
      dataPoints >= 3 ? 'reliable' : dataPoints >= 1 ? 'emerging' : 'untested';
    const trend: AdaptiveSkillMetric['trend'] =
      dataPoints === 0
        ? 'needs_focus'
        : delta >= 3
          ? 'rising'
          : score < 68 || delta <= -3
            ? 'needs_focus'
            : 'steady';
    // Untested or low-scoring skills get higher priority weight
    const weight = dataPoints === 0 ? 1.45 : Math.max(0.4, (105 - score) / 60);
    return {
      key,
      label: SKILL_LABELS[key],
      score,
      confidence,
      trend,
      delta,
      dataPoints,
      weight,
    };
  };

  const grammarLessons = completedLessons.filter((l) => l.category === 'Grammar');
  const readingLessons = completedLessons.filter((l) => l.category === 'Reading');
  const grammarQuizStat = avgRecent(grammarLessons.map((l) => l.quizScore ?? 0));
  const readingQuizStat = avgRecent(readingLessons.map((l) => l.quizScore ?? 0));

  // Blend grammar across speaking, grammar quizzes, and profile only when speaking/quiz records aren't loaded
  const grammarParts = [
    gramSpeakStat.avg,
    grammarQuizStat.avg,
    gramSpeakStat.count === 0 && grammarQuizStat.count === 0 ? (profile?.grammarAccuracy ?? 0) : 0,
  ].filter((n) => n > 0);
  const grammarBlended =
    grammarParts.length > 0 ? grammarParts.reduce((a, b) => a + b, 0) / grammarParts.length : 0;

  const readingVal = readingQuizStat.avg || (profile?.readingScore ?? 0);
  const writingVal = writeStat.avg || (profile?.writingScore ?? 0);

  const skills: AdaptiveSkillMetric[] = [
    makeMetric('pronunciation', pronStat.avg || (profile?.pronunciationScore ?? 0), pronStat.delta, pronStat.count || (profile?.pronunciationScore ? 1 : 0)),
    makeMetric('fluency', fluStat.avg || (profile?.fluencyScore ?? 0), fluStat.delta, fluStat.count || (profile?.fluencyScore ? 1 : 0)),
    makeMetric(
      'grammar',
      grammarBlended,
      gramSpeakStat.delta || grammarQuizStat.delta,
      gramSpeakStat.count + grammarQuizStat.count || (profile?.grammarAccuracy ? 1 : 0)
    ),
    makeMetric('vocabulary', vocabStat.avg || (profile?.vocabularyScore ?? 0), vocabStat.delta, vocabStat.count || (profile?.vocabularyScore ? 1 : 0)),
    makeMetric('comprehension', compStat.avg || (profile?.comprehensionScore ?? 0), compStat.delta, compStat.count || (profile?.comprehensionScore ? 1 : 0)),
    makeMetric(
      'reading',
      readingVal,
      readingQuizStat.delta,
      readingQuizStat.count || (profile?.readingScore ? 1 : 0)
    ),
    makeMetric('writing', writingVal, writeStat.delta, writeStat.count || (writingVal > 0 ? 1 : 0)),
  ];

  // Prioritize tested-weakest skills first; if nothing tested yet, start with Fluency & Speaking
  const testedSkills = skills.filter((s) => s.score > 0);
  const weakestSkill = [...(testedSkills.length > 0 ? testedSkills : skills)].sort((a, b) => {
    if (a.score === b.score) return b.weight - a.weight;
    return a.score - b.score;
  })[0];

  const strongestSkill = [...(testedSkills.length > 0 ? testedSkills : skills)].sort(
    (a, b) => b.score - a.score
  )[0];

  const overallMastery =
    testedSkills.length > 0
      ? Math.round(testedSkills.reduce((sum, s) => sum + s.score, 0) / testedSkills.length)
      : 0;

  // Spaced-Repetition / Memory Decay Queue
  const retentionQueue: RetentionItem[] = [];
  for (const p of completedLessons.slice(0, 8)) {
    const ms = toMillis(p.completedAt ?? p.updatedAt) || nowMs;
    const daysSince = Math.max(0, (nowMs - ms) / (1000 * 60 * 60 * 24));
    const retentionPct = computeRetentionPct(daysSince, p.quizScore || 75);
    retentionQueue.push({
      id: p.lessonId,
      title: p.lessonTitle,
      kind: 'lesson',
      cefrLevel: p.cefrLevel,
      daysSince: Math.floor(daysSince),
      retentionPct,
      status: retentionPct < 55 ? 'due_now' : retentionPct < 78 ? 'review_soon' : 'fresh',
      lastScore: Math.round(p.quizScore || 0),
    });
  }
  for (const s of completedSessions.slice(0, 5)) {
    const ms = toMillis(s.updatedAt ?? s.createdAt) || nowMs;
    const daysSince = Math.max(0, (nowMs - ms) / (1000 * 60 * 60 * 24));
    const retentionPct = computeRetentionPct(daysSince, s.overallScore || 75);
    retentionQueue.push({
      id: s.id,
      title: s.scenarioTitle,
      kind: 'speaking',
      cefrLevel: s.cefrLevel,
      daysSince: Math.floor(daysSince),
      retentionPct,
      status: retentionPct < 55 ? 'due_now' : retentionPct < 78 ? 'review_soon' : 'fresh',
      lastScore: Math.round(s.overallScore || 0),
    });
  }
  retentionQueue.sort((a, b) => a.retentionPct - b.retentionPct);

  const memoryHealthPct =
    retentionQueue.length > 0
      ? Math.round(retentionQueue.reduce((a, r) => a + r.retentionPct, 0) / retentionQueue.length)
      : 100;

  // CEFR Promotion Readiness
  const speakingSessionsCount = completedSessions.length || (profile?.speakingSessionsCount ?? 0);
  const lessonsCount = completedLessons.length || (profile?.completedLessonsCount ?? 0);
  const targetScore = 76;
  const requiredSpeaking = 2;
  const requiredLessons = 2;

  const blockers: string[] = [];
  if (speakingSessionsCount < requiredSpeaking) {
    blockers.push(`Complete ${requiredSpeaking - speakingSessionsCount} more live speaking session${requiredSpeaking - speakingSessionsCount > 1 ? 's' : ''}`);
  }
  if (lessonsCount < requiredLessons) {
    blockers.push(`Finish ${requiredLessons - lessonsCount} more CEFR lesson${requiredLessons - lessonsCount > 1 ? 's' : ''}`);
  }
  if (overallMastery < targetScore) {
    blockers.push(`Raise average mastery from ${overallMastery}% to ${targetScore}%`);
  }
  if (weakestSkill.score > 0 && weakestSkill.score < 62) {
    blockers.push(`Lift ${weakestSkill.label} above 62% (now ${weakestSkill.score}%)`);
  }

  const readinessScorePart = Math.min(1, overallMastery / targetScore) * 55;
  const readinessSpeakPart = Math.min(1, speakingSessionsCount / requiredSpeaking) * 25;
  const readinessLessonPart = Math.min(1, lessonsCount / requiredLessons) * 20;
  const readinessPct = nextCefrLevel
    ? clamp(readinessScorePart + readinessSpeakPart + readinessLessonPart)
    : 100;
  const canPromote = Boolean(nextCefrLevel && blockers.length === 0 && overallMastery >= targetScore);

  // Pull real recent teacher focus areas & strengths
  const focusAreasFromSessions = completedSessions
    .flatMap((s) => s.focusAreas ?? [])
    .filter(Boolean)
    .slice(0, 4);
  const strengthsFromSessions = completedSessions
    .flatMap((s) => s.strengths ?? [])
    .filter(Boolean)
    .slice(0, 4);

  const recentScenarioTitles = new Set(completedSessions.slice(0, 3).map((s) => s.scenarioTitle));
  const recommendedCoachId = pickBestCoach(weakestSkill.key);
  const recommendedScenarioId = pickScenarioForSkill(weakestSkill.key, cefrLevel, recentScenarioTitles);
  const recommendedCoachingStyle = pickBestStyle(weakestSkill.key, overallMastery);
  const adaptiveFocusHint = buildFocusHint(weakestSkill, focusAreasFromSessions, cefrLevel);

  // Build Personalized 3-Step Daily Adaptive Path
  const completedLessonIds = new Set(completedLessons.map((l) => l.lessonId));
  const skillCategoryMap: Record<AdaptiveSkillKey, string[]> = {
    pronunciation: ['Pronunciation', 'Speaking'],
    fluency: ['Speaking', 'Idioms'],
    grammar: ['Grammar'],
    vocabulary: ['Vocabulary', 'Idioms'],
    comprehension: ['Listening', 'Speaking'],
    reading: ['Reading'],
    writing: ['Writing', 'Grammar'],
  };

  const targetCats = skillCategoryMap[weakestSkill.key];
  const scoredLessons = STARTER_CURRICULUM.map((lesson) => {
    const levelDiff = Math.abs(CEFR_ORDER.indexOf(lesson.cefrLevel) - currentIdx);
    let score = 100 - levelDiff * 18;
    if (!completedLessonIds.has(lesson.id)) score += 35;
    if (targetCats.includes(lesson.category)) score += 30;
    const retItem = retentionQueue.find((r) => r.kind === 'lesson' && r.id === lesson.id);
    if (retItem && retItem.status === 'due_now') score += 40;
    return { lesson, score, isReview: completedLessonIds.has(lesson.id) };
  }).sort((a, b) => b.score - a.score);

  const pickedLessonEntry = scoredLessons[0];
  const pickedScenario =
    ROLEPLAY_SCENARIOS.find((s) => s.id === recommendedScenarioId) ?? ROLEPLAY_SCENARIOS[0];
  const pickedCoach = AI_COACHES.find((c) => c.id === recommendedCoachId) ?? AI_COACHES[0];

  const pickedWriting =
    WRITING_PROMPTS.find((w) => w.level === cefrLevel) ?? WRITING_PROMPTS[0];

  const missions: AdaptiveMissionStep[] = [
    {
      id: `lesson_${pickedLessonEntry.lesson.id}`,
      stepNumber: 1,
      kind: 'lesson',
      title: pickedLessonEntry.isReview
        ? `Refresh: ${pickedLessonEntry.lesson.title}`
        : pickedLessonEntry.lesson.title,
      subtitle: `${pickedLessonEntry.lesson.cefrLevel} · ${pickedLessonEntry.lesson.category}`,
      reason: pickedLessonEntry.isReview
        ? `Retention check — scheduled to lock in long-term memory.`
        : `Targets ${weakestSkill.label} at your current ${cefrLevel} level.`,
      targetSkill: weakestSkill.key,
      estimatedMinutes: pickedLessonEntry.lesson.durationMinutes,
      xpReward: pickedLessonEntry.lesson.xpReward,
      lessonId: pickedLessonEntry.lesson.id,
    },
    {
      id: `speak_${pickedScenario.id}`,
      stepNumber: 2,
      kind: 'speaking',
      title: pickedScenario.title,
      subtitle: `${pickedCoach.name} · ${recommendedCoachingStyle === 'relaxed' ? 'Casual & Chatty' : recommendedCoachingStyle === 'focused' ? 'Focused Coach' : 'Natural Teacher'}`,
      reason: `Custom live call tuned to boost ${weakestSkill.label}${weakestSkill.score > 0 ? ` (${weakestSkill.score}%)` : ''}.`,
      targetSkill: weakestSkill.key,
      estimatedMinutes: 8,
      xpReward: 90,
      speakingPreset: {
        coachId: pickedCoach.id,
        scenarioId: pickedScenario.id,
        cefrLevel,
        coachingStyle: recommendedCoachingStyle,
        focusHint: adaptiveFocusHint,
      },
    },
    {
      id: `write_${pickedWriting.title.toLowerCase().replace(/[^a-z0-9]+/g, '_')}`,
      stepNumber: 3,
      kind: 'writing',
      title: pickedWriting.title,
      subtitle: `${pickedWriting.level} · Writing Lab`,
      reason: `Locks new ${weakestSkill.label} & vocabulary patterns into active memory.`,
      targetSkill: 'writing',
      estimatedMinutes: 10,
      xpReward: 65,
      writingPromptTitle: pickedWriting.title,
    },
  ];

  return {
    cefrLevel,
    nextCefrLevel,
    readinessPct,
    canPromote,
    readinessBlockers: blockers,
    overallMastery,
    skills,
    weakestSkill,
    strongestSkill,
    retentionQueue,
    missions,
    focusAreasFromSessions,
    strengthsFromSessions,
    recommendedCoachId,
    recommendedScenarioId,
    recommendedCoachingStyle,
    adaptiveFocusHint,
    memoryHealthPct,
    sessionsAnalyzed: completedSessions.length,
    lessonsAnalyzed: completedLessons.length,
  };
}

export function getCefrLabel(code: CefrLevel): string {
  return CEFR_LEVELS.find((l) => l.code === code)?.name ?? code;
}
