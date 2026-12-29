import type { CefrLevel } from '../../types/fluentra';
import { hydratePassage, type ReadingPassage } from './types';

export type {
  ReadingPassage,
  ReadingQuestion,
  ReadingVocabItem,
  ReadingExpression,
  ReadingTopicCategory,
} from './types';

export const READING_LEVEL_COUNTS: Record<CefrLevel, number> = {
  A1: 50,
  A2: 50,
  B1: 50,
  B2: 50,
  C1: 50,
};

export const TOTAL_READING_PASSAGES = 250;

const levelCache = new Map<CefrLevel, ReadingPassage[]>();

async function importLevelParts(level: CefrLevel): Promise<ReadingPassage[]> {
  switch (level) {
    case 'A1': {
      const [p1, p2, p3, p4, p5] = await Promise.all([
        import('./a1/part1'),
        import('./a1/part2'),
        import('./a1/part3'),
        import('./a1/part4'),
        import('./a1/part5'),
      ]);
      return [...p1.A1_PART_1, ...p2.A1_PART_2, ...p3.A1_PART_3, ...p4.A1_PART_4, ...p5.A1_PART_5].map(hydratePassage);
    }
    case 'A2': {
      const [p1, p2, p3, p4, p5] = await Promise.all([
        import('./a2/part1'),
        import('./a2/part2'),
        import('./a2/part3'),
        import('./a2/part4'),
        import('./a2/part5'),
      ]);
      return [...p1.A2_PART_1, ...p2.A2_PART_2, ...p3.A2_PART_3, ...p4.A2_PART_4, ...p5.A2_PART_5].map(hydratePassage);
    }
    case 'B1': {
      const [p1, p2, p3, p4, p5] = await Promise.all([
        import('./b1/part1'),
        import('./b1/part2'),
        import('./b1/part3'),
        import('./b1/part4'),
        import('./b1/part5'),
      ]);
      return [...p1.B1_PART_1, ...p2.B1_PART_2, ...p3.B1_PART_3, ...p4.B1_PART_4, ...p5.B1_PART_5].map(hydratePassage);
    }
    case 'B2': {
      const [p1, p2, p3, p4, p5] = await Promise.all([
        import('./b2/part1'),
        import('./b2/part2'),
        import('./b2/part3'),
        import('./b2/part4'),
        import('./b2/part5'),
      ]);
      return [...p1.B2_PART_1, ...p2.B2_PART_2, ...p3.B2_PART_3, ...p4.B2_PART_4, ...p5.B2_PART_5].map(hydratePassage);
    }
    case 'C1': {
      const [p1, p2, p3, p4, p5] = await Promise.all([
        import('./c1/part1'),
        import('./c1/part2'),
        import('./c1/part3'),
        import('./c1/part4'),
        import('./c1/part5'),
      ]);
      return [...p1.C1_PART_1, ...p2.C1_PART_2, ...p3.C1_PART_3, ...p4.C1_PART_4, ...p5.C1_PART_5].map(hydratePassage);
    }
  }
}

export async function loadReadingPassagesByLevel(level: CefrLevel): Promise<ReadingPassage[]> {
  const cached = levelCache.get(level);
  if (cached) return cached;
  const loaded = await importLevelParts(level);
  levelCache.set(level, loaded);
  return loaded;
}

export async function loadAllReadingPassages(): Promise<ReadingPassage[]> {
  const levels: CefrLevel[] = ['A1', 'A2', 'B1', 'B2', 'C1'];
  const groups = await Promise.all(levels.map((l) => loadReadingPassagesByLevel(l)));
  return groups.flat();
}
