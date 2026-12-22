import {
  collection,
  doc,
  documentId,
  DocumentData,
  getDocs,
  limit,
  orderBy,
  Query,
  query,
  QueryDocumentSnapshot,
  QuerySnapshot,
  startAfter,
  Timestamp,
  writeBatch,
} from 'firebase/firestore';
import { activeFirebaseConfig, db } from './firebase';
import { clearAllFirestoreCache } from './firestoreCache';
import { SAFE_ID_REGEX } from '../types/fluentra';

export const BACKUP_COLLECTIONS = [
  'platformConfig',
  'courses',
  'lessons',
  'assignments',
  'enrollments',
  'assignmentSubmissions',
  'writingSubmissions',
  'lessonProgress',
  'users',
  'teachers',
  'admins',
] as const;

export type BackupCollectionName = (typeof BACKUP_COLLECTIONS)[number];

export interface BackupDocumentRecord {
  id: string;
  data: Record<string, unknown>;
}

export interface FluentraBackupBundle {
  schemaVersion: 'fluentra-db-v1';
  projectId: string;
  exportedAt: string;
  exportedBy: string;
  totalDocuments: number;
  counts: Record<string, number>;
  sha256: string;
  collections: Record<string, BackupDocumentRecord[]>;
}

export interface VerifiedBackupPreview {
  bundle: FluentraBackupBundle;
  checksumValid: boolean;
  availableCollections: Array<{ name: string; count: number }>;
}

export interface RestoreExecutionSummary {
  restoredCount: number;
  skippedCount: number;
  perCollection: Record<string, number>;
  errors: string[];
}

function serializeValue(val: unknown): unknown {
  if (val === null || val === undefined) return val;
  if (val instanceof Timestamp) {
    return { __fsTimestamp: val.toDate().toISOString() };
  }
  if (
    typeof val === 'object' &&
    'seconds' in (val as Record<string, unknown>) &&
    'nanoseconds' in (val as Record<string, unknown>) &&
    typeof (val as { toDate?: () => Date }).toDate === 'function'
  ) {
    return { __fsTimestamp: (val as { toDate: () => Date }).toDate().toISOString() };
  }
  if (Array.isArray(val)) {
    return val.map(serializeValue);
  }
  if (typeof val === 'object') {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(val as Record<string, unknown>)) {
      if (v !== undefined) out[k] = serializeValue(v);
    }
    return out;
  }
  return val;
}

function deserializeValue(val: unknown): unknown {
  if (val === null || val === undefined) return val;
  if (Array.isArray(val)) {
    return val.map(deserializeValue);
  }
  if (typeof val === 'object') {
    const rec = val as Record<string, unknown>;
    const keys = Object.keys(rec);
    if (keys.length === 1 && keys[0] === '__fsTimestamp' && typeof rec.__fsTimestamp === 'string') {
      const parsed = new Date(rec.__fsTimestamp);
      return Number.isNaN(parsed.getTime()) ? Timestamp.now() : Timestamp.fromDate(parsed);
    }
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(rec)) {
      out[k] = deserializeValue(v);
    }
    return out;
  }
  return val;
}

export async function computePayloadSha256(payload: unknown): Promise<string> {
  const bytes = new TextEncoder().encode(JSON.stringify(payload));
  const digest = await window.crypto.subtle.digest('SHA-256', bytes);
  return Array.from(new Uint8Array(digest))
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
}

async function fetchCollectionPaged(
  collectionName: string,
  maxDocs = 1000
): Promise<BackupDocumentRecord[]> {
  const docsOut: BackupDocumentRecord[] = [];
  let cursor: QueryDocumentSnapshot<DocumentData> | null = null;
  const pageSize = 250;

  while (docsOut.length < maxDocs) {
    const q: Query<DocumentData> = cursor
      ? query(
          collection(db, collectionName),
          orderBy(documentId()),
          startAfter(cursor),
          limit(pageSize)
        )
      : query(collection(db, collectionName), orderBy(documentId()), limit(pageSize));
    const snap: QuerySnapshot<DocumentData> = await getDocs(q);
    if (snap.empty) break;

    for (const d of snap.docs) {
      docsOut.push({
        id: d.id,
        data: serializeValue(d.data()) as Record<string, unknown>,
      });
    }

    if (snap.docs.length < pageSize) break;
    cursor = snap.docs[snap.docs.length - 1];
  }

  return docsOut;
}

export async function createDatabaseBackupSnapshot(
  exportedBy: string,
  selectedCollections: readonly string[] = BACKUP_COLLECTIONS
): Promise<FluentraBackupBundle> {
  const collections: Record<string, BackupDocumentRecord[]> = {};
  const counts: Record<string, number> = {};
  let totalDocuments = 0;

  for (const name of selectedCollections) {
    try {
      const records = await fetchCollectionPaged(name);
      collections[name] = records;
      counts[name] = records.length;
      totalDocuments += records.length;
    } catch {
      collections[name] = [];
      counts[name] = 0;
    }
  }

  const exportedAt = new Date().toISOString();
  const corePayload = {
    schemaVersion: 'fluentra-db-v1' as const,
    projectId: activeFirebaseConfig.projectId,
    exportedAt,
    exportedBy,
    collections,
  };
  const sha256 = await computePayloadSha256(corePayload);

  return {
    ...corePayload,
    totalDocuments,
    counts,
    sha256,
  };
}

export async function parseAndVerifyBackupBundle(rawJson: string): Promise<VerifiedBackupPreview> {
  let parsed: unknown;
  try {
    parsed = JSON.parse(rawJson);
  } catch {
    throw new Error('Invalid JSON file. Please select an unmodified Fluentra backup snapshot.');
  }

  if (!parsed || typeof parsed !== 'object') {
    throw new Error('Malformed backup structure.');
  }

  const candidate = parsed as Partial<FluentraBackupBundle>;
  if (candidate.schemaVersion !== 'fluentra-db-v1') {
    throw new Error('Unsupported backup schema version.');
  }
  if (!candidate.collections || typeof candidate.collections !== 'object') {
    throw new Error('Backup bundle does not contain collections data.');
  }
  if (typeof candidate.sha256 !== 'string' || !/^[a-f0-9]{64}$/i.test(candidate.sha256)) {
    throw new Error('Backup bundle is missing a valid SHA-256 integrity signature.');
  }

  const corePayload = {
    schemaVersion: candidate.schemaVersion,
    projectId: candidate.projectId,
    exportedAt: candidate.exportedAt,
    exportedBy: candidate.exportedBy,
    collections: candidate.collections,
  };
  const expectedSha256 = await computePayloadSha256(corePayload);
  const checksumValid = expectedSha256.toLowerCase() === candidate.sha256.toLowerCase();

  const availableCollections = Object.entries(candidate.collections).map(([name, records]) => ({
    name,
    count: Array.isArray(records) ? records.length : 0,
  }));

  return {
    bundle: candidate as FluentraBackupBundle,
    checksumValid,
    availableCollections,
  };
}

export async function restoreDatabaseBackupBundle(
  bundle: FluentraBackupBundle,
  targetCollections: string[],
  onProgress?: (msg: string) => void
): Promise<RestoreExecutionSummary> {
  const allowedSet = new Set<string>(BACKUP_COLLECTIONS);
  let restoredCount = 0;
  let skippedCount = 0;
  const perCollection: Record<string, number> = {};
  const errors: string[] = [];

  for (const colName of targetCollections) {
    if (!allowedSet.has(colName)) {
      skippedCount += 1;
      continue;
    }
    const records = bundle.collections[colName];
    if (!Array.isArray(records) || records.length === 0) {
      perCollection[colName] = 0;
      continue;
    }

    onProgress?.(`Restoring ${colName} (${records.length} docs)...`);
    let colRestored = 0;

    // Chunk into batches of 300 writes (well below Firestore's 500-op batch ceiling)
    for (let i = 0; i < records.length; i += 300) {
      const chunk = records.slice(i, i + 300);
      const batch = writeBatch(db);
      let opsInBatch = 0;

      for (const rec of chunk) {
        if (!rec || typeof rec.id !== 'string' || !SAFE_ID_REGEX.test(rec.id)) {
          skippedCount += 1;
          continue;
        }
        if (colName === 'platformConfig' && rec.id !== 'settings') {
          skippedCount += 1;
          continue;
        }
        if (!rec.data || typeof rec.data !== 'object') {
          skippedCount += 1;
          continue;
        }
        const hydrated = deserializeValue(rec.data) as Record<string, unknown>;
        batch.set(doc(db, colName, rec.id), hydrated, { merge: true });
        opsInBatch += 1;
      }

      if (opsInBatch > 0) {
        try {
          await batch.commit();
          colRestored += opsInBatch;
          restoredCount += opsInBatch;
        } catch (err) {
          const msg = err instanceof Error ? err.message : String(err);
          errors.push(`${colName} batch ${Math.floor(i / 300) + 1}: ${msg}`);
        }
      }
    }
    perCollection[colName] = colRestored;
  }

  clearAllFirestoreCache();
  return {
    restoredCount,
    skippedCount,
    perCollection,
    errors,
  };
}
