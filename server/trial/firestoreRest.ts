import type {
  CefrRole,
  LegacySubscriptionPlan,
  LegacySubscriptionStatus,
  LegacyTrialStatus,
  RawUserSubscriptionDoc,
  TrialAuditRecord,
  TrialLifecycleState,
  TrialNotificationRecord,
  TrialRuntimeConfig,
} from './types.ts';

function parseString(field: unknown): string | null {
  if (!field || typeof field !== 'object') return null;
  const val = (field as { stringValue?: unknown }).stringValue;
  return typeof val === 'string' ? val : null;
}

function parseBool(field: unknown): boolean | null {
  if (!field || typeof field !== 'object') return null;
  const val = (field as { booleanValue?: unknown }).booleanValue;
  return typeof val === 'boolean' ? val : null;
}

function parseIntValue(field: unknown): number | null {
  if (!field || typeof field !== 'object') return null;
  const obj = field as { integerValue?: unknown; doubleValue?: unknown };
  if (typeof obj.integerValue === 'string' || typeof obj.integerValue === 'number') {
    const n = Number(obj.integerValue);
    return Number.isFinite(n) ? Math.floor(n) : null;
  }
  if (typeof obj.doubleValue === 'number' && Number.isFinite(obj.doubleValue)) {
    return Math.floor(obj.doubleValue);
  }
  return null;
}

function parseTimestampMs(field: unknown): number | null {
  if (!field || typeof field !== 'object') return null;
  const ts = (field as { timestampValue?: unknown }).timestampValue;
  if (typeof ts !== 'string') return null;
  const parsed = Date.parse(ts);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : null;
}

function toFirestoreValue(val: unknown): Record<string, unknown> {
  if (val === null || val === undefined) return { nullValue: null };
  if (typeof val === 'boolean') return { booleanValue: val };
  if (typeof val === 'number') {
    return Number.isInteger(val) ? { integerValue: String(val) } : { doubleValue: val };
  }
  if (typeof val === 'string') return { stringValue: val };
  return { stringValue: String(val) };
}

function parseLifecycle(raw: string | null): TrialLifecycleState | null {
  if (
    raw === 'NOT_STARTED' ||
    raw === 'ACTIVE' ||
    raw === 'EXPIRED' ||
    raw === 'CONVERTED_TO_PAID' ||
    raw === 'CANCELLED' ||
    raw === 'ADMIN_EXTENDED'
  ) {
    return raw;
  }
  return null;
}

export function parseFirestoreUserDoc(
  uid: string,
  docJson: { fields?: Record<string, unknown>; updateTime?: string }
): RawUserSubscriptionDoc {
  const fields = docJson.fields || {};
  const rawRole = parseString(fields.role);
  const role: CefrRole = rawRole === 'admin' || rawRole === 'teacher' ? rawRole : 'student';

  const rawPlan = parseString(fields.subscriptionPlan);
  const subscriptionPlan: LegacySubscriptionPlan =
    rawPlan === 'pro' || rawPlan === 'cohort' ? rawPlan : 'free';

  const rawTrial = parseString(fields.trialStatus);
  const trialStatus: LegacyTrialStatus =
    rawTrial === 'active' || rawTrial === 'expired' || rawTrial === 'not_started'
      ? rawTrial
      : 'not_started';

  const rawSub = parseString(fields.subscriptionStatus);
  const subscriptionStatus: LegacySubscriptionStatus =
    rawSub === 'active' || rawSub === 'expired' || rawSub === 'trial'
      ? rawSub
      : subscriptionPlan === 'pro' || subscriptionPlan === 'cohort'
        ? 'active'
        : trialStatus === 'expired'
          ? 'expired'
          : 'trial';

  const hasUsedTrial = Boolean(parseBool(fields.hasUsedTrial) ?? trialStatus !== 'not_started');

  return {
    uid,
    role,
    subscriptionPlan,
    trialStatus,
    subscriptionStatus,
    hasUsedTrial,
    trialStartedAtMs: parseTimestampMs(fields.trialStartedAt),
    trialExpiresAtMs: parseTimestampMs(fields.trialExpiresAt),
    trialActivationSource: parseString(fields.trialActivationSource),
    trialExtensionCount: Math.max(0, parseIntValue(fields.trialExtensionCount) ?? 0),
    trialLastExtendedAtMs: parseTimestampMs(fields.trialLastExtendedAt),
    trialLastExtendedBy: parseString(fields.trialLastExtendedBy),
    subscriptionConvertedAtMs: parseTimestampMs(fields.subscriptionConvertedAt),
    billingProvider: parseString(fields.billingProvider),
    billingStatus: parseString(fields.billingStatus),
    stripeCustomerId: parseString(fields.stripeCustomerId),
    stripeSubscriptionId: parseString(fields.stripeSubscriptionId),
    subscriptionLifecycle: parseLifecycle(parseString(fields.subscriptionLifecycle)),
    updateTime: docJson.updateTime,
  };
}

function docBaseUrl(cfg: TrialRuntimeConfig): string {
  return `https://firestore.googleapis.com/v1/projects/${encodeURIComponent(cfg.firebaseProjectId)}/databases/${encodeURIComponent(cfg.firebaseDatabaseId)}/documents`;
}

export async function fetchUserSubscriptionDoc(
  cfg: TrialRuntimeConfig,
  uid: string,
  idToken: string
): Promise<{ status: 'ok'; doc: RawUserSubscriptionDoc } | { status: 'not_found' } | { status: 'error' }> {
  const hooks = cfg.isIsolatedTestMode() ? cfg.getTestHooks() : null;
  if (hooks?.getUserDoc) {
    const doc = await hooks.getUserDoc(uid);
    return doc ? { status: 'ok', doc } : { status: 'not_found' };
  }

  if (!cfg.firebaseProjectId || !cfg.firebaseDatabaseId) {
    return { status: 'error' };
  }

  try {
    const url = `${docBaseUrl(cfg)}/users/${encodeURIComponent(uid)}`;
    const resp = await fetch(url, {
      method: 'GET',
      headers: { Authorization: `Bearer ${idToken}` },
      signal: AbortSignal.timeout(6_000),
    });
    if (resp.status === 404) return { status: 'not_found' };
    if (!resp.ok) return { status: 'error' };
    const json = (await resp.json()) as { fields?: Record<string, unknown>; updateTime?: string };
    return { status: 'ok', doc: parseFirestoreUserDoc(uid, json) };
  } catch {
    return { status: 'error' };
  }
}

export interface CommitPatchOptions {
  useServerTimestampFields?: string[];
  timestampFields?: Record<string, number | null>;
  scalarFields?: Record<string, string | number | boolean | null>;
  expectedUpdateTime?: string;
}

export async function commitUserSubscriptionPatch(
  cfg: TrialRuntimeConfig,
  uid: string,
  idToken: string,
  options: CommitPatchOptions
): Promise<{ ok: boolean; doc?: RawUserSubscriptionDoc; conflict?: boolean; error?: string }> {
  const hooks = cfg.isIsolatedTestMode() ? cfg.getTestHooks() : null;
  if (hooks?.patchUserDoc) {
    const patch: Partial<RawUserSubscriptionDoc> = {};
    const now = hooks.nowMs ? hooks.nowMs() : Date.now();
    for (const [k, v] of Object.entries(options.scalarFields || {})) {
      (patch as Record<string, unknown>)[k] = v;
    }
    for (const [k, v] of Object.entries(options.timestampFields || {})) {
      if (k === 'trialStartedAt') patch.trialStartedAtMs = v;
      if (k === 'trialExpiresAt') patch.trialExpiresAtMs = v;
      if (k === 'trialLastExtendedAt') patch.trialLastExtendedAtMs = v;
      if (k === 'subscriptionConvertedAt') patch.subscriptionConvertedAtMs = v;
    }
    for (const fieldName of options.useServerTimestampFields || []) {
      if (fieldName === 'trialStartedAt') patch.trialStartedAtMs = now;
      if (fieldName === 'trialExpiresAt') patch.trialExpiresAtMs = now;
      if (fieldName === 'trialLastExtendedAt') patch.trialLastExtendedAtMs = now;
      if (fieldName === 'subscriptionConvertedAt') patch.subscriptionConvertedAtMs = now;
    }
    return await hooks.patchUserDoc(uid, patch, options.expectedUpdateTime);
  }

  if (!cfg.firebaseProjectId || !cfg.firebaseDatabaseId) {
    return { ok: false, error: 'Database configuration unavailable.' };
  }

  const documentPath = `projects/${cfg.firebaseProjectId}/databases/${cfg.firebaseDatabaseId}/documents/users/${uid}`;
  const fields: Record<string, unknown> = {};
  const fieldPaths: string[] = [];
  const fieldTransforms: Array<Record<string, unknown>> = [];

  for (const [key, val] of Object.entries(options.scalarFields || {})) {
    fields[key] = toFirestoreValue(val);
    fieldPaths.push(key);
  }
  for (const [key, ms] of Object.entries(options.timestampFields || {})) {
    fields[key] = ms === null ? { nullValue: null } : { timestampValue: new Date(ms).toISOString() };
    fieldPaths.push(key);
  }
  for (const fieldPath of options.useServerTimestampFields || []) {
    fieldTransforms.push({ fieldPath, setToServerValue: 'REQUEST_TIME' });
  }

  const writeOp: Record<string, unknown> = {
    update: {
      name: documentPath,
      fields,
    },
    updateMask: { fieldPaths },
  };
  if (fieldTransforms.length > 0) {
    writeOp.updateTransforms = fieldTransforms;
  }
  if (options.expectedUpdateTime) {
    writeOp.currentDocument = { updateTime: options.expectedUpdateTime };
  } else {
    writeOp.currentDocument = { exists: true };
  }

  try {
    const commitUrl = `${docBaseUrl(cfg)}:commit`;
    const resp = await fetch(commitUrl, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${idToken}`,
      },
      signal: AbortSignal.timeout(8_000),
      body: JSON.stringify({ writes: [writeOp] }),
    });

    if (resp.status === 400 || resp.status === 409) {
      const bodyText = await resp.text().catch(() => '');
      if (bodyText.includes('FAILED_PRECONDITION') || bodyText.includes('ABORTED') || resp.status === 409) {
        return { ok: false, conflict: true, error: 'Concurrent state modification detected.' };
      }
      return { ok: false, error: 'Database rejected subscription update.' };
    }
    if (!resp.ok) {
      return { ok: false, error: 'Unable to update subscription record.' };
    }

    const refreshed = await fetchUserSubscriptionDoc(cfg, uid, idToken);
    if (refreshed.status === 'ok') {
      return { ok: true, doc: refreshed.doc };
    }
    return { ok: true };
  } catch {
    return { ok: false, error: 'Network error while updating subscription record.' };
  }
}

export async function listUsersSubscriptionDocs(
  cfg: TrialRuntimeConfig,
  adminIdToken: string,
  pageSize = 200
): Promise<RawUserSubscriptionDoc[]> {
  const hooks = cfg.isIsolatedTestMode() ? cfg.getTestHooks() : null;
  if (hooks?.listUsersForAnalytics) {
    return await hooks.listUsersForAnalytics();
  }
  if (!cfg.firebaseProjectId || !cfg.firebaseDatabaseId) {
    return [];
  }
  try {
    const clamped = Math.max(1, Math.min(300, Math.floor(pageSize)));
    const url = `${docBaseUrl(cfg)}/users?pageSize=${clamped}`;
    const resp = await fetch(url, {
      method: 'GET',
      headers: { Authorization: `Bearer ${adminIdToken}` },
      signal: AbortSignal.timeout(10_000),
    });
    if (!resp.ok) return [];
    const data = (await resp.json()) as {
      documents?: Array<{ name?: string; fields?: Record<string, unknown>; updateTime?: string }>;
    };
    return (data.documents || []).map((d) => {
      const uid = (d.name || '').split('/').pop() || 'unknown';
      return parseFirestoreUserDoc(uid, d);
    });
  } catch {
    return [];
  }
}

export async function persistTrialAuditDoc(
  cfg: TrialRuntimeConfig,
  record: TrialAuditRecord,
  idToken: string
): Promise<void> {
  if (cfg.isIsolatedTestMode() || !cfg.firebaseProjectId || !cfg.firebaseDatabaseId) {
    return;
  }
  try {
    const docId = record.id.replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 128);
    const url = `${docBaseUrl(cfg)}/trialAuditLogs?documentId=${encodeURIComponent(docId)}`;
    const fields: Record<string, unknown> = {
      eventType: { stringValue: record.eventType },
      targetUserId: { stringValue: record.targetUserId.slice(0, 128) },
      actorUserId: { stringValue: record.actorUserId.slice(0, 128) },
      actorRole: { stringValue: record.actorRole },
      summary: { stringValue: record.summary.slice(0, 240) },
      createdAt: { timestampValue: new Date(record.createdAtMs).toISOString() },
    };
    if (record.metadata) {
      const metaMap: Record<string, unknown> = {};
      for (const [k, v] of Object.entries(record.metadata).slice(0, 8)) {
        metaMap[k.slice(0, 40)] = toFirestoreValue(v);
      }
      fields.metadata = { mapValue: { fields: metaMap } };
    }
    await fetch(url, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${idToken}`,
      },
      signal: AbortSignal.timeout(5_000),
      body: JSON.stringify({ fields }),
    }).catch(() => null);
  } catch {
    // Audit persistence must never block core API responses
  }
}

export async function persistTrialNotificationDoc(
  cfg: TrialRuntimeConfig,
  record: TrialNotificationRecord,
  idToken: string
): Promise<void> {
  if (cfg.isIsolatedTestMode() || !cfg.firebaseProjectId || !cfg.firebaseDatabaseId) {
    return;
  }
  try {
    const docId = `${record.userId}_${record.eventType}`.replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 128);
    const url = `${docBaseUrl(cfg)}/trialNotifications?documentId=${encodeURIComponent(docId)}`;
    await fetch(url, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${idToken}`,
      },
      signal: AbortSignal.timeout(5_000),
      body: JSON.stringify({
        fields: {
          userId: { stringValue: record.userId.slice(0, 128) },
          eventType: { stringValue: record.eventType },
          title: { stringValue: record.title.slice(0, 120) },
          message: { stringValue: record.message.slice(0, 320) },
          severity: { stringValue: record.severity },
          channel: { stringValue: record.channel },
          createdAt: { timestampValue: new Date(record.createdAtMs).toISOString() },
        },
      }),
    }).catch(() => null);
  } catch {
    // Duplicate deterministic notification docs return 409 and are safely ignored
  }
}
