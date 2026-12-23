import type { WorkspaceView } from '../components/WorkspaceLayout';
import { computeAdaptiveSnapshot, type AdaptiveSkillKey } from './adaptiveEngine';
import type {
  ActivityRecord,
  LessonProgressRecord,
  SpeakingSessionRecord,
  UserProfile,
  WritingSubmissionRecord,
} from '../types/fluentra';

export interface RoutineStep {
  id: string;
  order: 1 | 2 | 3;
  phaseLabel: 'Warm-up' | 'Core Practice' | 'Lock It In';
  title: string;
  subtitle: string;
  targetSkillLabel: string;
  estimatedMinutes: number;
  xpReward: number;
  done: boolean;
  targetView: WorkspaceView;
  lessonId?: string;
  ctaLabel: string;
}

export interface GuidedDailyRoutine {
  goalMinutes: number;
  completedMinutesToday: number;
  remainingMinutes: number;
  goalProgressPct: number;
  goalReached: boolean;
  weakestSkillKey: AdaptiveSkillKey;
  weakestSkillLabel: string;
  weakestSkillScore: number;
  hasRecordedScores: boolean;
  coachHeadline: string;
  steps: RoutineStep[];
  nextStep: RoutineStep | null;
}

function createdAtDateString(val: unknown): string {
  if (!val) return '';
  if (typeof (val as { toDate?: () => Date }).toDate === 'function') {
    try {
      return (val as { toDate: () => Date }).toDate().toISOString().slice(0, 10);
    } catch {
      return '';
    }
  }
  if (val instanceof Date) return val.toISOString().slice(0, 10);
  if (typeof val === 'string') return val.slice(0, 10);
  return '';
}

export function buildGuidedDailyRoutine(input: {
  profile: UserProfile | null;
  activities: ActivityRecord[];
  lessonProgress: LessonProgressRecord[];
  sessions?: SpeakingSessionRecord[];
  writingSubmissions?: WritingSubmissionRecord[];
  todayDate: string;
  nowMs?: number;
}): GuidedDailyRoutine {
  const {
    profile,
    activities,
    lessonProgress,
    sessions = [],
    writingSubmissions = [],
    todayDate,
    nowMs = Date.now(),
  } = input;

  const goalMinutes = Math.max(5, Math.min(180, Math.round(profile?.dailyGoalMinutes || 20)));

  const snapshot = computeAdaptiveSnapshot({
    profile,
    sessions,
    lessonProgress,
    writingSubmissions,
    nowMs,
  });

  const testedSkills = snapshot.skills.filter((s) => s.score > 0);
  const hasRecordedScores = testedSkills.length > 0;
  const weakest = snapshot.weakestSkill;

  // Compute today's completed minutes from authoritative speaking seconds + non-speaking activities today
  const speakingMinutesToday =
    profile?.speakingMinutesDate === todayDate
      ? Number.isFinite(Number(profile?.speakingSecondsToday))
        ? Math.max(0, Number(profile?.speakingSecondsToday) / 60)
        : Math.max(0, Number(profile?.speakingMinutesToday) || 0)
      : 0;

  const todaysActivities = activities.filter(
    (act) => createdAtDateString(act.createdAt) === todayDate
  );

  let nonSpeakingMinutes = 0;
  let didLessonToday = false;
  let didSpeakingToday = speakingMinutesToday >= 2;
  let didWritingToday = false;
  let didIeltsToday = false;

  for (const act of todaysActivities) {
    if (act.type === 'lesson' || act.type === 'quiz') {
      nonSpeakingMinutes += 8;
      didLessonToday = true;
    } else if (act.type === 'writing' || act.type === 'assignment') {
      nonSpeakingMinutes += 8;
      didWritingToday = true;
    } else if (act.type === 'ielts') {
      nonSpeakingMinutes += 10;
      didIeltsToday = true;
    } else if (act.type === 'speaking') {
      didSpeakingToday = true;
    }
  }

  const completedMinutesToday = Math.round(speakingMinutesToday + nonSpeakingMinutes);
  const remainingMinutes = Math.max(0, goalMinutes - completedMinutesToday);
  const goalProgressPct = Math.min(100, Math.round((completedMinutesToday / goalMinutes) * 100));

  // Distribute daily goal minutes cleanly across 3 phases (~25% warm-up, ~45% core, ~30% consolidation)
  const warmupMins = Math.max(3, Math.round(goalMinutes * 0.25));
  const coreMins = Math.max(4, Math.round(goalMinutes * 0.45));
  const lockInMins = Math.max(3, goalMinutes - warmupMins - coreMins);

  const [m1, m2, m3] = snapshot.missions;

  const steps: RoutineStep[] = [
    {
      id: m1.id,
      order: 1,
      phaseLabel: 'Warm-up',
      title: m1.title,
      subtitle: hasRecordedScores
        ? `Targets ${weakest.label} (${weakest.score}%) · ${m1.subtitle}`
        : `Diagnostic warm-up · ${m1.subtitle}`,
      targetSkillLabel: weakest.label,
      estimatedMinutes: warmupMins,
      xpReward: m1.xpReward,
      done: didLessonToday,
      targetView: 'lessons',
      lessonId: m1.lessonId,
      ctaLabel: 'Start',
    },
    {
      id: m2.id,
      order: 2,
      phaseLabel: 'Core Practice',
      title: m2.title,
      subtitle: `${m2.subtitle} · Focus on ${weakest.label}`,
      targetSkillLabel: weakest.label,
      estimatedMinutes: coreMins,
      xpReward: m2.xpReward,
      done: didSpeakingToday,
      targetView: 'coach',
      ctaLabel: 'Speak',
    },
    {
      id:
        weakest.key === 'reading' || weakest.key === 'comprehension'
          ? 'ielts_precision_practice'
          : m3.id,
      order: 3,
      phaseLabel: 'Lock It In',
      title:
        weakest.key === 'reading' || weakest.key === 'comprehension'
          ? 'IELTS Navigator Precision Drill'
          : m3.title,
      subtitle:
        weakest.key === 'reading' || weakest.key === 'comprehension'
          ? `Boost ${weakest.label} with structured passages & feedback`
          : m3.subtitle,
      targetSkillLabel:
        weakest.key === 'reading' || weakest.key === 'comprehension' ? weakest.label : 'Writing',
      estimatedMinutes: lockInMins,
      xpReward: m3.xpReward,
      done:
        weakest.key === 'reading' || weakest.key === 'comprehension'
          ? didIeltsToday
          : didWritingToday,
      targetView:
        weakest.key === 'reading' || weakest.key === 'comprehension' ? 'ielts' : 'writing',
      ctaLabel:
        weakest.key === 'reading' || weakest.key === 'comprehension' ? 'Practice' : 'Write',
    },
  ];

  const nextStep = steps.find((s) => !s.done) ?? null;

  const coachHeadline = !hasRecordedScores
    ? `Complete today's ${goalMinutes}-minute baseline routine so Fluentra can calibrate your strongest and weakest skills.`
    : remainingMinutes === 0
      ? `Daily ${goalMinutes}-minute goal hit! Extra focus on ${weakest.label} (${weakest.score}%) builds momentum.`
      : `Prioritizing ${weakest.label} (${weakest.score}%) · ${remainingMinutes} min left to hit today's ${goalMinutes}-min goal.`;

  return {
    goalMinutes,
    completedMinutesToday,
    remainingMinutes,
    goalProgressPct,
    goalReached: remainingMinutes === 0,
    weakestSkillKey: weakest.key,
    weakestSkillLabel: weakest.label,
    weakestSkillScore: weakest.score,
    hasRecordedScores,
    coachHeadline,
    steps,
    nextStep,
  };
}
