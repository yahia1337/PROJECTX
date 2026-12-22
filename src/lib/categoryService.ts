/**
 * Internal / Local Storage — Category Service & Local Data Cache
 * Matches the System Architecture:
 *   [Core AI Integration: gemini-live.ts] <==> [INTERNAL/LOCAL STORAGE: Category Service | Local Data / Cache]
 */

import { CEFR_LEVELS, SCENARIO_CATEGORIES } from '../types/fluentra';

const CACHE_PREFIX = 'fluentra_cache_v1:';
const PREFS_KEY = 'fluentra_cache_v1:coach_prefs';
const CATEGORIES_KEY = 'fluentra_cache_v1:categories';

interface CacheEnvelope<T> {
  value: T;
  storedAt: number;
  expiresAt: number;
}

export interface CoachLocalPreferences {
  coachId?: string;
  cefrLevel?: string;
  coachingStyle?: string;
  scenarioCategory?: string;
  scenarioId?: string;
  cameraPreferred?: boolean;
}

export interface FluentraCategorySnapshot {
  cefrLevels: string[];
  scenarioCategories: string[];
  lessonCategories: string[];
  syncedAt: string;
}

export const LESSON_CATEGORIES = [
  'Speaking',
  'Listening',
  'Reading',
  'Writing',
  'Grammar',
  'Vocabulary',
  'Pronunciation',
  'Idioms',
];

function isStorageAvailable(): boolean {
  try {
    return typeof window !== 'undefined' && typeof window.localStorage !== 'undefined';
  } catch {
    return false;
  }
}

export function setCache<T>(key: string, value: T, ttlMs = 1000 * 60 * 60 * 24): void {
  if (!isStorageAvailable()) return;
  try {
    const now = Date.now();
    const env: CacheEnvelope<T> = {
      value,
      storedAt: now,
      expiresAt: now + ttlMs,
    };
    window.localStorage.setItem(`${CACHE_PREFIX}${key}`, JSON.stringify(env));
  } catch {
    // Gracefully ignore storage quota issues
  }
}

export function getCache<T>(key: string): T | null {
  if (!isStorageAvailable()) return null;
  try {
    const raw = window.localStorage.getItem(`${CACHE_PREFIX}${key}`);
    if (!raw) return null;
    const env = JSON.parse(raw) as CacheEnvelope<T>;
    if (!env || typeof env.expiresAt !== 'number' || env.expiresAt < Date.now()) {
      window.localStorage.removeItem(`${CACHE_PREFIX}${key}`);
      return null;
    }
    return env.value;
  } catch {
    return null;
  }
}

export function removeCache(key: string): void {
  if (!isStorageAvailable()) return;
  try {
    window.localStorage.removeItem(`${CACHE_PREFIX}${key}`);
  } catch {
    // ignore
  }
}

export const categoryService = {
  getCategories(): FluentraCategorySnapshot {
    const cached = getCache<FluentraCategorySnapshot>('categories');
    if (cached && cached.cefrLevels?.length && cached.scenarioCategories?.length) {
      return cached;
    }
    const fresh: FluentraCategorySnapshot = {
      cefrLevels: CEFR_LEVELS.map((l) => l.code),
      scenarioCategories: [...SCENARIO_CATEGORIES],
      lessonCategories: [...LESSON_CATEGORIES],
      syncedAt: new Date().toISOString(),
    };
    this.saveCategories(fresh);
    return fresh;
  },

  saveCategories(snapshot: FluentraCategorySnapshot): void {
    if (!isStorageAvailable()) return;
    try {
      const env: CacheEnvelope<FluentraCategorySnapshot> = {
        value: snapshot,
        storedAt: Date.now(),
        expiresAt: Date.now() + 1000 * 60 * 60 * 24 * 7,
      };
      window.localStorage.setItem(CATEGORIES_KEY, JSON.stringify(env));
    } catch {
      // ignore
    }
  },

  getCoachPreferences(): CoachLocalPreferences {
    if (!isStorageAvailable()) return {};
    try {
      const raw = window.localStorage.getItem(PREFS_KEY);
      if (!raw) return {};
      const parsed = JSON.parse(raw) as CacheEnvelope<CoachLocalPreferences>;
      return parsed?.value || {};
    } catch {
      return {};
    }
  },

  saveCoachPreferences(patch: CoachLocalPreferences): void {
    if (!isStorageAvailable()) return;
    try {
      const merged = { ...this.getCoachPreferences(), ...patch };
      const env: CacheEnvelope<CoachLocalPreferences> = {
        value: merged,
        storedAt: Date.now(),
        expiresAt: Date.now() + 1000 * 60 * 60 * 24 * 90,
      };
      window.localStorage.setItem(PREFS_KEY, JSON.stringify(env));
    } catch {
      // ignore
    }
  },

  getCacheStats(): { entryCount: number; approxBytes: number; hasCategories: boolean } {
    if (!isStorageAvailable()) {
      return { entryCount: 0, approxBytes: 0, hasCategories: false };
    }
    let entryCount = 0;
    let approxBytes = 0;
    let hasCategories = false;
    try {
      for (let i = 0; i < window.localStorage.length; i++) {
        const k = window.localStorage.key(i);
        if (k && k.startsWith(CACHE_PREFIX)) {
          entryCount += 1;
          const v = window.localStorage.getItem(k) || '';
          approxBytes += k.length + v.length;
          if (k === CATEGORIES_KEY) hasCategories = true;
        }
      }
    } catch {
      // ignore
    }
    return { entryCount, approxBytes, hasCategories };
  },

  clearCache(): void {
    if (!isStorageAvailable()) return;
    try {
      const keysToRemove: string[] = [];
      for (let i = 0; i < window.localStorage.length; i++) {
        const k = window.localStorage.key(i);
        if (k && k.startsWith(CACHE_PREFIX)) keysToRemove.push(k);
      }
      keysToRemove.forEach((k) => window.localStorage.removeItem(k));
    } catch {
      // ignore
    }
  },
};
