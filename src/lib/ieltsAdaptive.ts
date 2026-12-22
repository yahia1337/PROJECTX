import {
  IELTS_LISTENING_SECTIONS,
  IELTS_READING_PASSAGES,
  IELTS_SPEAKING_SETS,
  IELTS_WRITING_TASKS,
} from '../data/ieltsContent';
import { CefrLevel, UserProfile } from '../types/fluentra';
import {
  IeltsAttemptRecord,
  IeltsDifficultyTier,
  IeltsProgressRecord,
  IeltsSkill,
  IeltsTrack,
  cefrToIeltsRange,
  formatBand,
  ieltsBandToCefr,
  roundToHalfBand,
} from '../types/ielts';

export interface IeltsRecommendationItem {
  id: string;
  skill: IeltsSkill;
  taskId: string;
  title: string;
  difficulty: IeltsDifficultyTier;
  estimatedMinutes: number;
  reason: string;
  priority: 'primary' | 'secondary';
}

export interface IeltsNavigatorSnapshot {
  preferredTrack: IeltsTrack;
  targetBand: number;
  overallPracticeBand: number; // 0 if no skill tested yet
  testedSkillsCount: number;
  skillBands: Record<IeltsSkill, number>; // 0 if untested
  weakestSkill: IeltsSkill | null;
  strongestSkill: IeltsSkill | null;
  weakestCriterion: { label: string; band: number; skill: IeltsSkill } | null;
  recommendedDifficulty: IeltsDifficultyTier;
  cefrCurrent: CefrLevel;
  cefrTypicalBandRange: string;
  estimatedCefrFromIelts: string;
  targetGap: number | null;
  readinessSummary: string;
  recommendations: IeltsRecommendationItem[];
  vocabularyFocus: string[];
  grammarFocus: string[];
}

const DIFFICULTY_RANK: Record<IeltsDifficultyTier, number> = {
  foundation: 1,
  standard: 2,
  advanced: 3,
};

function defaultDifficultyFromProfile(
  cefr: CefrLevel,
  overallBand: number
): IeltsDifficultyTier {
  if (overallBand > 0) {
    if (overallBand >= 7.0) return 'advanced';
    if (overallBand >= 5.5) return 'standard';
    return 'foundation';
  }
  if (cefr === 'C1') return 'advanced';
  if (cefr === 'B2') return 'standard';
  return 'foundation';
}

function pickClosestItem<T extends { id: string; difficulty: IeltsDifficultyTier }>(
  items: T[],
  desired: IeltsDifficultyTier,
  completedIds: Set<string>
): T {
  const uncompleted = items.filter((item) => !completedIds.has(item.id));
  const pool = uncompleted.length > 0 ? uncompleted : items;
  const targetRank = DIFFICULTY_RANK[desired];
  return [...pool].sort(
    (a, b) =>
      Math.abs(DIFFICULTY_RANK[a.difficulty] - targetRank) -
      Math.abs(DIFFICULTY_RANK[b.difficulty] - targetRank)
  )[0];
}

export function buildIeltsNavigatorSnapshot(params: {
  profile: UserProfile | null;
  progress: IeltsProgressRecord | null;
  attempts: IeltsAttemptRecord[];
  activeTrack: IeltsTrack;
  targetBand: number;
}): IeltsNavigatorSnapshot {
  const { profile, progress, attempts, activeTrack, targetBand } = params;
  const cefrCurrent: CefrLevel = profile?.cefrLevel ?? 'B1';
  const cefrRange = cefrToIeltsRange(cefrCurrent);

  const skillBands: Record<IeltsSkill, number> = {
    speaking: progress?.speakingBand ?? 0,
    reading: progress?.readingBand ?? 0,
    writing: progress?.writingBand ?? 0,
    listening: progress?.listeningBand ?? 0,
  };

  // Backfill from latest attempts if progress document hasn't aggregated yet
  (['speaking', 'reading', 'writing', 'listening'] as IeltsSkill[]).forEach((skill) => {
    if (skillBands[skill] <= 0) {
      const latest = attempts.find((a) => a.module === skill && a.practiceBand > 0);
      if (latest) {
        skillBands[skill] = latest.practiceBand;
      }
    }
  });

  const testedEntries = (Object.entries(skillBands) as Array<[IeltsSkill, number]>).filter(
    ([, band]) => band > 0
  );
  const testedSkillsCount = testedEntries.length;

  const overallPracticeBand =
    testedSkillsCount > 0
      ? roundToHalfBand(
          testedEntries.reduce((acc, [, band]) => acc + band, 0) / testedSkillsCount
        )
      : 0;

  const sortedByBand = [...testedEntries].sort((a, b) => a[1] - b[1]);
  const weakestSkill = sortedByBand.length > 0 ? sortedByBand[0][0] : null;
  const strongestSkill =
    sortedByBand.length > 0 ? sortedByBand[sortedByBand.length - 1][0] : null;

  // Identify weakest granular criterion from Speaking or Writing evaluations
  const criterionList: Array<{ label: string; band: number; skill: IeltsSkill }> = [];
  if (progress?.speakingCriteria) {
    criterionList.push(
      { label: 'Fluency & Coherence', band: progress.speakingCriteria.fluencyCoherence, skill: 'speaking' },
      { label: 'Spoken Lexical Resource', band: progress.speakingCriteria.lexicalResource, skill: 'speaking' },
      { label: 'Spoken Grammatical Range', band: progress.speakingCriteria.grammaticalRange, skill: 'speaking' },
      { label: 'Pronunciation & Intelligibility', band: progress.speakingCriteria.pronunciation, skill: 'speaking' }
    );
  }
  if (progress?.writingCriteria) {
    criterionList.push(
      { label: 'Task Achievement / Response', band: progress.writingCriteria.taskResponse, skill: 'writing' },
      { label: 'Coherence & Cohesion', band: progress.writingCriteria.coherenceCohesion, skill: 'writing' },
      { label: 'Academic Lexical Resource', band: progress.writingCriteria.lexicalResource, skill: 'writing' },
      { label: 'Written Grammatical Accuracy', band: progress.writingCriteria.grammaticalRange, skill: 'writing' }
    );
  }
  const validCriteria = criterionList.filter((c) => Number.isFinite(c.band) && c.band > 0);
  const weakestCriterion =
    validCriteria.length > 0
      ? [...validCriteria].sort((a, b) => a.band - b.band)[0]
      : null;

  const recommendedDifficulty = defaultDifficultyFromProfile(cefrCurrent, overallPracticeBand);
  const completedSet = new Set<string>(progress?.completedModuleIds ?? []);

  // Build prioritized "Practice Next" study queue
  const trackSpeaking = IELTS_SPEAKING_SETS.filter((s) => s.track === activeTrack);
  const trackReading = IELTS_READING_PASSAGES.filter((r) => r.track === activeTrack);
  const trackWriting = IELTS_WRITING_TASKS.filter((w) => w.track === activeTrack);

  const skillOrder: IeltsSkill[] = (() => {
    const untested = (['listening', 'reading', 'writing', 'speaking'] as IeltsSkill[]).filter(
      (s) => skillBands[s] <= 0
    );
    const testedAsc = sortedByBand.map(([s]) => s);
    return [...untested, ...testedAsc];
  })();

  const recommendations: IeltsRecommendationItem[] = [];
  for (let i = 0; i < skillOrder.length && recommendations.length < 3; i++) {
    const skill = skillOrder[i];
    const isUntested = skillBands[skill] <= 0;
    const desiredTier: IeltsDifficultyTier =
      !isUntested && skillBands[skill] >= 7.0
        ? 'advanced'
        : !isUntested && skillBands[skill] < 5.5
          ? 'foundation'
          : recommendedDifficulty;

    if (skill === 'speaking') {
      const picked = pickClosestItem(trackSpeaking, desiredTier, completedSet);
      recommendations.push({
        id: `rec_${skill}_${picked.id}`,
        skill,
        taskId: picked.id,
        title: picked.title,
        difficulty: picked.difficulty,
        estimatedMinutes: picked.estimatedMinutes,
        reason: isUntested
          ? 'Establish a speaking baseline across Parts 1, 2, and 3.'
          : `Lift Speaking from Band ${formatBand(skillBands.speaking)} toward ${formatBand(targetBand)}.`,
        priority: i === 0 ? 'primary' : 'secondary',
      });
    } else if (skill === 'reading') {
      const picked = pickClosestItem(trackReading, desiredTier, completedSet);
      recommendations.push({
        id: `rec_${skill}_${picked.id}`,
        skill,
        taskId: picked.id,
        title: picked.title,
        difficulty: picked.difficulty,
        estimatedMinutes: picked.recommendedMinutes,
        reason: isUntested
          ? 'Complete your first timed Reading passage to calibrate TFNG & summary precision.'
          : `Strengthen Reading accuracy from Band ${formatBand(skillBands.reading)} toward ${formatBand(targetBand)}.`,
        priority: i === 0 ? 'primary' : 'secondary',
      });
    } else if (skill === 'writing') {
      const picked = pickClosestItem(trackWriting, desiredTier, completedSet);
      recommendations.push({
        id: `rec_${skill}_${picked.id}`,
        skill,
        taskId: picked.id,
        title: picked.title,
        difficulty: picked.difficulty,
        estimatedMinutes: picked.recommendedMinutes,
        reason: isUntested
          ? 'Submit a timed Writing task for 4-criterion Band diagnostics.'
          : `Improve Writing structure & lexical precision from Band ${formatBand(skillBands.writing)}.`,
        priority: i === 0 ? 'primary' : 'secondary',
      });
    } else {
      const picked = pickClosestItem(IELTS_LISTENING_SECTIONS, desiredTier, completedSet);
      recommendations.push({
        id: `rec_${skill}_${picked.id}`,
        skill,
        taskId: picked.id,
        title: picked.title,
        difficulty: picked.difficulty,
        estimatedMinutes: picked.recommendedMinutes,
        reason: isUntested
          ? 'Run a listening audio check to establish your comprehension band.'
          : `Sharpen exact detail capture from Band ${formatBand(skillBands.listening)}.`,
        priority: i === 0 ? 'primary' : 'secondary',
      });
    }
  }

  // Targeted vocabulary & grammar advice based on CEFR + weakest criterion + attempt improvements
  const vocabularyFocus: string[] = [];
  const grammarFocus: string[] = [];

  if (cefrCurrent === 'A1' || cefrCurrent === 'A2' || (overallPracticeBand > 0 && overallPracticeBand < 5.5)) {
    vocabularyFocus.push(
      'Build high-frequency topic collocations (education, housing, transport, work schedules).',
      'Replace repetitive adjectives ("good", "bad", "big") with precise descriptors ("reliable", "demanding", "substantial").'
    );
    grammarFocus.push(
      'Lock in consistent past-simple vs. present-perfect tense control across stories.',
      'Use clear reason/contrast connectors ("because", "although", "whereas") to connect clauses smoothly.'
    );
  } else if (cefrCurrent === 'B1' || (overallPracticeBand >= 5.5 && overallPracticeBand < 7.0)) {
    vocabularyFocus.push(
      'Adopt accurate verb-noun collocations ("mitigate risks", "allocate funding", "adopt habits") rather than isolated rare words.',
      'Use neutral hedging phrases in Task 2 and Speaking Part 3 ("to a large extent", "tends to outweigh").'
    );
    grammarFocus.push(
      'Vary sentence openings with subordinate and non-defining relative clauses (", which accelerates...").',
      'Check subject-verb agreement with uncountable abstract nouns (research, equipment, accommodation).'
    );
  } else {
    vocabularyFocus.push(
      'Deploy nuanced academic stance and register consistently across Part 3 abstract answers and Task 2.',
      'Master precise comparison language for Task 1 data trends ("more than doubled", "narrowed marginally").'
    );
    grammarFocus.push(
      'Incorporate inversion, mixed conditionals, and participle clauses cleanly without overcomplicating.',
      'Maintain cohesive referencing across paragraphs using concise nominalization.'
    );
  }

  if (weakestCriterion?.label.toLowerCase().includes('coherence')) {
    grammarFocus.unshift('Use one clear central topic per paragraph with cohesive pronoun/demonstrative links ("This shift...").');
  }
  if (weakestCriterion?.label.toLowerCase().includes('lexical')) {
    vocabularyFocus.unshift('Focus on paraphrasing question keywords accurately without repeating prompt wording.');
  }

  const targetGap =
    overallPracticeBand > 0 ? Number((targetBand - overallPracticeBand).toFixed(1)) : null;

  const readinessSummary = (() => {
    if (testedSkillsCount === 0) {
      return `Your Fluentra CEFR profile (${cefrCurrent}) typically aligns with ${cefrRange.label}. Complete one module in each skill or run a Mock Exam to measure your live IELTS practice estimate.`;
    }
    if (testedSkillsCount < 4) {
      return `Practice Estimate: Band ${formatBand(overallPracticeBand)} across ${testedSkillsCount}/4 tested skills. Complete ${4 - testedSkillsCount} remaining skill${4 - testedSkillsCount === 1 ? '' : 's'} for a full 4-skill diagnostic.`;
    }
    if (targetGap !== null && targetGap <= 0) {
      return `All 4 skills tested — your Practice Band (${formatBand(overallPracticeBand)}) already meets or exceeds your Band ${formatBand(targetBand)} goal. Keep sharpening with Advanced sets and full Exam Simulation.`;
    }
    return `All 4 skills tested — you are ${targetGap?.toFixed(1)} band below your ${formatBand(targetBand)} goal, with the highest score-gain potential in ${weakestSkill ?? 'your next focus module'}.`;
  })();

  return {
    preferredTrack: activeTrack,
    targetBand,
    overallPracticeBand,
    testedSkillsCount,
    skillBands,
    weakestSkill,
    strongestSkill,
    weakestCriterion,
    recommendedDifficulty,
    cefrCurrent,
    cefrTypicalBandRange: cefrRange.label,
    estimatedCefrFromIelts: ieltsBandToCefr(overallPracticeBand),
    targetGap,
    readinessSummary,
    recommendations,
    vocabularyFocus: vocabularyFocus.slice(0, 3),
    grammarFocus: grammarFocus.slice(0, 3),
  };
}
