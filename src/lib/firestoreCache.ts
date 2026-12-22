import {
  collection,
  doc,
  documentId,
  DocumentData,
  getCountFromServer,
  getDoc,
  getDocs,
  limit,
  orderBy,
  query,
  QueryConstraint,
  QueryDocumentSnapshot,
  runTransaction,
  serverTimestamp,
  startAfter,
} from 'firebase/firestore';
import { db, handleFirestoreError, OperationType } from './firebase';

interface CacheEntry<T> {
  value: T;
  expiresAt: number;
  storedAt: number;
}

const MAX_CACHE_ENTRIES = 120;
const memoryCache = new Map<string, CacheEntry<unknown>>();
const inflightRequests = new Map<string, Promise<unknown>>();

function touchLru(key: string, entry: CacheEntry<unknown>): void {
  if (memoryCache.has(key)) {
    memoryCache.delete(key);
  } else if (memoryCache.size >= MAX_CACHE_ENTRIES) {
    const oldestKey = memoryCache.keys().next().value;
    if (oldestKey) memoryCache.delete(oldestKey);
  }
  memoryCache.set(key, entry);
}

export function getCachedQuery<T>(key: string): T | null {
  const entry = memoryCache.get(key);
  if (!entry) return null;
  if (Date.now() > entry.expiresAt) {
    memoryCache.delete(key);
    return null;
  }
  touchLru(key, entry);
  return entry.value as T;
}

export function setCachedQuery<T>(key: string, value: T, ttlMs = 60_000): void {
  touchLru(key, {
    value,
    storedAt: Date.now(),
    expiresAt: Date.now() + ttlMs,
  });
}

export function invalidateCachePrefix(prefix: string): void {
  for (const key of Array.from(memoryCache.keys())) {
    if (key.startsWith(prefix)) {
      memoryCache.delete(key);
    }
  }
}

export function clearAllFirestoreCache(): void {
  memoryCache.clear();
  inflightRequests.clear();
}

export function getFirestoreCacheStats(): { entries: number; maxEntries: number } {
  const now = Date.now();
  let valid = 0;
  for (const [k, v] of memoryCache.entries()) {
    if (v.expiresAt > now) valid += 1;
    else memoryCache.delete(k);
  }
  return { entries: valid, maxEntries: MAX_CACHE_ENTRIES };
}

export async function cachedFetch<T>(
  cacheKey: string,
  fetcher: () => Promise<T>,
  ttlMs = 60_000
): Promise<{ data: T; fromCache: boolean }> {
  const hit = getCachedQuery<T>(cacheKey);
  if (hit !== null) {
    return { data: hit, fromCache: true };
  }

  const existingInflight = inflightRequests.get(cacheKey);
  if (existingInflight) {
    const data = (await existingInflight) as T;
    return { data, fromCache: false };
  }

  const promise = fetcher()
    .then((data) => {
      setCachedQuery(cacheKey, data, ttlMs);
      return data;
    })
    .finally(() => {
      inflightRequests.delete(cacheKey);
    });

  inflightRequests.set(cacheKey, promise);
  const data = await promise;
  return { data, fromCache: false };
}

export interface PaginatedResult<T> {
  items: T[];
  hasMore: boolean;
  nextCursor: QueryDocumentSnapshot<DocumentData> | null;
  fromCache: boolean;
}

export interface PaginateQueryOptions<T> {
  collectionPath: string;
  constraints?: QueryConstraint[];
  orderByField: string;
  orderDirection?: 'asc' | 'desc';
  pageSize: number;
  cursor?: QueryDocumentSnapshot<DocumentData> | null;
  mapDoc: (snap: QueryDocumentSnapshot<DocumentData>) => T;
  cacheKey?: string;
  ttlMs?: number;
}

export async function fetchPaginatedDocs<T>(
  options: PaginateQueryOptions<T>
): Promise<PaginatedResult<T>> {
  const {
    collectionPath,
    constraints = [],
    orderByField,
    orderDirection = 'desc',
    pageSize,
    cursor = null,
    mapDoc,
    cacheKey,
    ttlMs = 60_000,
  } = options;

  // Only cache first page when cacheKey is supplied (subsequent cursors stay live-consistent)
  if (!cursor && cacheKey) {
    const cached = getCachedQuery<PaginatedResult<T>>(cacheKey);
    if (cached) {
      return { ...cached, fromCache: true };
    }
  }

  const runOrderedQuery = () => {
    const parts: QueryConstraint[] = [
      ...constraints,
      orderBy(orderByField, orderDirection),
      orderBy(documentId(), orderDirection),
      ...(cursor ? [startAfter(cursor)] : []),
      limit(pageSize + 1),
    ];
    return getDocs(query(collection(db, collectionPath), ...parts));
  };

  let snap;
  try {
    snap = await runOrderedQuery();
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    if (msg.includes('index') || msg.includes('failed-precondition')) {
      // Safe fallback while composite index is provisioning
      const fallbackParts: QueryConstraint[] = [
        ...constraints,
        ...(cursor ? [startAfter(cursor)] : []),
        limit(pageSize + 1),
      ];
      snap = await getDocs(query(collection(db, collectionPath), ...fallbackParts)).catch((e) =>
        handleFirestoreError(e, OperationType.LIST, collectionPath)
      );
    } else {
      handleFirestoreError(err, OperationType.LIST, collectionPath);
    }
  }

  const hasMore = snap.docs.length > pageSize;
  const pageDocs = hasMore ? snap.docs.slice(0, pageSize) : snap.docs;
  const nextCursor = pageDocs.length > 0 ? pageDocs[pageDocs.length - 1] : null;
  const items = pageDocs.map(mapDoc);

  const result: PaginatedResult<T> = {
    items,
    hasMore,
    nextCursor,
    fromCache: false,
  };

  if (!cursor && cacheKey) {
    setCachedQuery(cacheKey, result, ttlMs);
  }

  return result;
}

export async function fetchCollectionCount(
  cacheKey: string,
  collectionPath: string,
  constraints: QueryConstraint[] = []
): Promise<number> {
  const cached = getCachedQuery<number>(cacheKey);
  if (cached !== null) return cached;

  try {
    const snap = await getCountFromServer(query(collection(db, collectionPath), ...constraints));
    const count = snap.data().count;
    setCachedQuery(cacheKey, count, 45_000);
    return count;
  } catch {
    return 0;
  }
}

export const COURSE_SHARD_COUNT = 10;

export async function adjustCourseShard(courseId: string, delta: 1 | -1): Promise<void> {
  const shardId = String(Math.floor(Math.random() * COURSE_SHARD_COUNT));
  const shardRef = doc(db, 'courses', courseId, 'shards', shardId);
  try {
    await runTransaction(db, async (tx) => {
      const snap = await tx.get(shardRef);
      const current = snap.exists() ? Number(snap.data().count || 0) : 0;
      const next = Math.max(0, current + delta);
      if (snap.exists()) {
        tx.update(shardRef, { count: next, updatedAt: serverTimestamp() });
      } else if (delta > 0) {
        tx.set(shardRef, { count: 1, updatedAt: serverTimestamp() });
      }
    });
  } catch {
    // Non-fatal fallback: enrollment doc remains source of truth via getCountFromServer
  }
}

export async function getCourseDistributedCount(courseId: string): Promise<number> {
  const cacheKey = `course-count:${courseId}`;
  const cached = getCachedQuery<number>(cacheKey);
  if (cached !== null) return cached;

  try {
    const shardSnap = await getDocs(collection(db, 'courses', courseId, 'shards'));
    if (!shardSnap.empty) {
      const total = shardSnap.docs.reduce((sum, d) => sum + Number(d.data().count || 0), 0);
      setCachedQuery(cacheKey, total, 30_000);
      return total;
    }
    const courseSnap = await getDoc(doc(db, 'courses', courseId));
    const fallback = courseSnap.exists() ? Number(courseSnap.data().enrolledCount || 0) : 0;
    setCachedQuery(cacheKey, fallback, 30_000);
    return fallback;
  } catch {
    return 0;
  }
}
