import {
  collection,
  doc,
  getDoc,
  getDocs,
  limit,
  orderBy,
  query,
  serverTimestamp,
  setDoc,
  updateDoc,
  where,
} from 'firebase/firestore';
import { db } from './firebase';
import { sanitizeText } from './sanitize';
import type {
  CefrLevel,
  CreateScorecardInput,
  ScorecardCorrection,
  ScorecardMetric,
  ScorecardRecord,
  ScorecardSessionType,
} from '../types/fluentra';

const VALID_CEFR = new Set<CefrLevel>(['A1', 'A2', 'B1', 'B2', 'C1']);
const VALID_SESSION_TYPES = new Set<ScorecardSessionType>([
  'speaking_coach',
  'ielts_speaking',
  'ielts_writing',
  'ielts_mock',
]);
const SCORECARD_ID_RE = /^sc_[a-zA-Z0-9_-]{15,58}$/;

export function generateScorecardId(): string {
  const alphabet = 'abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789';
  const bytes = new Uint8Array(22);
  if (typeof crypto !== 'undefined' && typeof crypto.getRandomValues === 'function') {
    crypto.getRandomValues(bytes);
  } else {
    for (let i = 0; i < bytes.length; i++) {
      bytes[i] = Math.floor(Math.random() * 256);
    }
  }
  let suffix = '';
  for (let i = 0; i < bytes.length; i++) {
    suffix += alphabet[bytes[i] % alphabet.length];
  }
  return `sc_${suffix}`;
}

export function isValidScorecardId(id: string): boolean {
  return SCORECARD_ID_RE.test(id);
}

function parseIsoTimestamp(val: unknown): string | undefined {
  if (!val) return undefined;
  if (typeof (val as { toDate?: () => Date }).toDate === 'function') {
    try {
      return (val as { toDate: () => Date }).toDate().toISOString();
    } catch {
      return undefined;
    }
  }
  if (typeof val === 'string') return val;
  return undefined;
}

function sanitizeScorecardMetrics(raw: unknown): ScorecardMetric[] {
  if (!Array.isArray(raw)) return [];
  return raw.slice(0, 8).map((item) => {
    const obj = (item && typeof item === 'object' ? item : {}) as Record<string, unknown>;
    const val = Number(obj.value);
    const maxVal = Number(obj.maxValue);
    return {
      label: sanitizeText(String(obj.label || 'Skill'), 48) || 'Skill',
      value: Number.isFinite(val) ? Math.max(0, Math.min(100, val)) : 0,
      ...(Number.isFinite(maxVal) && maxVal > 0 ? { maxValue: maxVal } : {}),
      displayValue: sanitizeText(String(obj.displayValue || `${Math.round(val || 0)}%`), 24) || '0%',
    };
  });
}

function sanitizeCorrections(raw: unknown): ScorecardCorrection[] {
  if (!Array.isArray(raw)) return [];
  return raw.slice(0, 8).map((item) => {
    const obj = (item && typeof item === 'object' ? item : {}) as Record<string, unknown>;
    const exp = sanitizeText(String(obj.explanation || ''), 260);
    return {
      original: sanitizeText(String(obj.original || ''), 240),
      corrected: sanitizeText(String(obj.corrected || ''), 240),
      ...(exp ? { explanation: exp } : {}),
    };
  }).filter((c) => c.original || c.corrected);
}

function normalizeScorecardDoc(id: string, raw: Record<string, unknown>): ScorecardRecord {
  const cefr = VALID_CEFR.has(raw.cefrLevel as CefrLevel) ? (raw.cefrLevel as CefrLevel) : 'B1';
  const sessionType = VALID_SESSION_TYPES.has(raw.sessionType as ScorecardSessionType)
    ? (raw.sessionType as ScorecardSessionType)
    : 'speaking_coach';

  return {
    id,
    ownerUid: String(raw.ownerUid || ''),
    studentDisplayName: sanitizeText(String(raw.studentDisplayName || 'Fluentra Learner'), 80) || 'Fluentra Learner',
    cefrLevel: cefr,
    sessionType,
    title: sanitizeText(String(raw.title || 'Practice Session'), 140) || 'Practice Session',
    subtitle: sanitizeText(String(raw.subtitle || ''), 160) || undefined,
    overallScoreLabel: sanitizeText(String(raw.overallScoreLabel || '0%'), 32) || '0%',
    overallScoreNumeric: Math.max(0, Math.min(100, Number(raw.overallScoreNumeric) || 0)),
    durationSeconds: Math.max(0, Math.min(18000, Math.round(Number(raw.durationSeconds) || 0))),
    xpEarned: Math.max(0, Math.min(2500, Math.round(Number(raw.xpEarned) || 0))),
    metrics: sanitizeScorecardMetrics(raw.metrics),
    strengths: Array.isArray(raw.strengths)
      ? raw.strengths.slice(0, 6).map((s) => sanitizeText(String(s), 200)).filter(Boolean)
      : [],
    focusAreas: Array.isArray(raw.focusAreas)
      ? raw.focusAreas.slice(0, 6).map((s) => sanitizeText(String(s), 200)).filter(Boolean)
      : [],
    corrections: sanitizeCorrections(raw.corrections),
    summaryText: sanitizeText(String(raw.summaryText || ''), 1500),
    isPublic: Boolean(raw.isPublic),
    createdAtIso: parseIsoTimestamp(raw.createdAt),
    updatedAtIso: parseIsoTimestamp(raw.updatedAt),
  };
}

export async function createAndSaveScorecard(input: CreateScorecardInput): Promise<ScorecardRecord> {
  const scorecardId = generateScorecardId();
  const payload = {
    ownerUid: input.ownerUid,
    studentDisplayName: sanitizeText(input.studentDisplayName, 80) || 'Fluentra Learner',
    cefrLevel: VALID_CEFR.has(input.cefrLevel) ? input.cefrLevel : 'B1',
    sessionType: input.sessionType,
    title: sanitizeText(input.title, 140) || 'Fluentra Session',
    ...(input.subtitle ? { subtitle: sanitizeText(input.subtitle, 160) } : {}),
    overallScoreLabel: sanitizeText(input.overallScoreLabel, 32) || '0%',
    overallScoreNumeric: Math.max(0, Math.min(100, Number(input.overallScoreNumeric) || 0)),
    durationSeconds: Math.max(0, Math.min(18000, Math.round(input.durationSeconds || 0))),
    xpEarned: Math.max(0, Math.min(2500, Math.round(input.xpEarned || 0))),
    metrics: sanitizeScorecardMetrics(input.metrics),
    strengths: input.strengths.slice(0, 6).map((s) => sanitizeText(s, 200)).filter(Boolean),
    focusAreas: input.focusAreas.slice(0, 6).map((s) => sanitizeText(s, 200)).filter(Boolean),
    corrections: sanitizeCorrections(input.corrections),
    summaryText: sanitizeText(input.summaryText, 1500),
    isPublic: Boolean(input.isPublic),
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  };

  await setDoc(doc(db, 'scorecards', scorecardId), payload);

  const nowIso = new Date().toISOString();
  return normalizeScorecardDoc(scorecardId, {
    ...payload,
    createdAt: nowIso,
    updatedAt: nowIso,
  });
}

export async function setScorecardPublicStatus(scorecardId: string, isPublic: boolean): Promise<void> {
  if (!isValidScorecardId(scorecardId)) {
    throw new Error('Invalid scorecard reference.');
  }
  await updateDoc(doc(db, 'scorecards', scorecardId), {
    isPublic,
    updatedAt: serverTimestamp(),
  });
}

export async function fetchScorecardById(scorecardId: string): Promise<ScorecardRecord | null> {
  if (!isValidScorecardId(scorecardId)) return null;
  const snap = await getDoc(doc(db, 'scorecards', scorecardId));
  if (!snap.exists()) return null;
  return normalizeScorecardDoc(snap.id, snap.data() as Record<string, unknown>);
}

export async function listMyScorecards(uid: string, maxCount = 8): Promise<ScorecardRecord[]> {
  if (!uid) return [];
  const q = query(
    collection(db, 'scorecards'),
    where('ownerUid', '==', uid),
    orderBy('createdAt', 'desc'),
    limit(Math.max(1, Math.min(20, maxCount)))
  );
  const snap = await getDocs(q);
  return snap.docs.map((d) => normalizeScorecardDoc(d.id, d.data() as Record<string, unknown>));
}

export function buildPublicScorecardUrl(scorecardId: string): string {
  const origin = typeof window !== 'undefined' ? window.location.origin : '';
  return `${origin}/?scorecard=${encodeURIComponent(scorecardId)}`;
}
