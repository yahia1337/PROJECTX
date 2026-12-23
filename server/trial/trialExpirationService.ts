import { commitUserSubscriptionPatch } from './firestoreRest.ts';
import { recordTrialAuditEvent } from './trialAuditService.ts';
import type { RawUserSubscriptionDoc, TrialRuntimeConfig } from './types.ts';

export const TRIAL_DURATION_HOURS = 72;
export const TRIAL_DURATION_MS = TRIAL_DURATION_HOURS * 60 * 60 * 1000;

export function computeEffectiveTrialExpiryMs(doc: RawUserSubscriptionDoc): number | null {
  const startedMs = doc.trialStartedAtMs;
  const rawExpiresMs = doc.trialExpiresAtMs;
  const isAdminExtended = doc.trialExtensionCount > 0 || doc.subscriptionLifecycle === 'ADMIN_EXTENDED';

  if (isAdminExtended) {
    return rawExpiresMs ?? (startedMs !== null ? startedMs + TRIAL_DURATION_MS : null);
  }
  if (startedMs !== null && rawExpiresMs !== null) {
    // Non-extended student trials can NEVER exceed exactly 72 hours past server trialStartedAt
    return Math.min(rawExpiresMs, startedMs + TRIAL_DURATION_MS);
  }
  return rawExpiresMs ?? (startedMs !== null ? startedMs + TRIAL_DURATION_MS : null);
}

export function isDocTrialExpired(doc: RawUserSubscriptionDoc, nowMs: number): boolean {
  const isPaid =
    doc.subscriptionPlan === 'pro' ||
    doc.subscriptionPlan === 'cohort' ||
    doc.subscriptionStatus === 'active' ||
    doc.subscriptionLifecycle === 'CONVERTED_TO_PAID';
  if (isPaid) return false;
  if (doc.subscriptionLifecycle === 'CANCELLED') return true;

  const effectiveExpiresAt = computeEffectiveTrialExpiryMs(doc);
  if (doc.trialStatus === 'expired' || doc.subscriptionStatus === 'expired') return true;
  if (effectiveExpiresAt !== null && nowMs >= effectiveExpiresAt) return true;
  if (doc.hasUsedTrial && doc.trialStatus !== 'not_started' && effectiveExpiresAt === null) return true;
  return false;
}

// Track UIDs already synchronized to avoid redundant Firestore writes on every API call
const syncedExpiredUids = new Set<string>();

export function clearSyncedExpiredUidsForTests(): void {
  syncedExpiredUids.clear();
}

export async function syncExpiredStatusIfNeeded(
  cfg: TrialRuntimeConfig,
  uid: string,
  doc: RawUserSubscriptionDoc,
  idToken: string,
  nowMs: number
): Promise<void> {
  if (!isDocTrialExpired(doc, nowMs)) return;
  if (doc.trialStatus === 'expired' && doc.subscriptionStatus === 'expired') {
    syncedExpiredUids.add(uid);
    return;
  }
  if (syncedExpiredUids.has(uid)) return;
  syncedExpiredUids.add(uid);

  const res = await commitUserSubscriptionPatch(cfg, uid, idToken, {
    scalarFields: {
      trialStatus: 'expired',
      subscriptionStatus: 'expired',
    },
    expectedUpdateTime: doc.updateTime,
  });

  if (res.ok) {
    await recordTrialAuditEvent(cfg, {
      eventType: 'trial_expired',
      targetUserId: uid,
      actorUserId: 'system',
      actorRole: 'system',
      summary: 'Trial automatically transitioned to EXPIRED at 72h boundary',
      idToken,
      persist: true,
    });
  } else {
    // Allow retry on next call if transient error occurred
    syncedExpiredUids.delete(uid);
  }
}
