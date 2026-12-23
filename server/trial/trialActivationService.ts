import { commitUserSubscriptionPatch, fetchUserSubscriptionDoc } from './firestoreRest.ts';
import { buildSnapshotFromDoc, clearSubscriptionCache } from './subscriptionService.ts';
import { recordTrialAuditEvent } from './trialAuditService.ts';
import { evaluateTrialEligibility } from './trialEligibilityService.ts';
import { TRIAL_DURATION_MS } from './trialExpirationService.ts';
import { emitIdempotentTrialNotification } from './trialNotificationService.ts';
import type { SubscriptionSnapshot, TrialRuntimeConfig, VerifiedTrialUser } from './types.ts';

export interface ActivationResult {
  activatedNow: boolean;
  reason: string;
  snapshot: SubscriptionSnapshot;
}

// Per-UID in-flight promise deduplication prevents duplicate concurrent activation writes
const inFlightActivations = new Map<string, Promise<ActivationResult>>();

const ALLOWED_SOURCES = new Set([
  'auth_register',
  'auth_login',
  'google_login',
  'dashboard',
  'lessons',
  'coach',
  'writing',
  'ielts',
  'api',
]);

function normalizeActivationSource(raw: unknown): string {
  if (typeof raw !== 'string') return 'auth_login';
  const cleaned = raw.trim().toLowerCase().replace(/[^a-z0-9_-]/g, '');
  return ALLOWED_SOURCES.has(cleaned) ? cleaned : 'auth_login';
}

export async function activateTrialIdempotent(
  cfg: TrialRuntimeConfig,
  user: VerifiedTrialUser,
  idToken: string,
  rawSource?: unknown
): Promise<ActivationResult> {
  const existingPromise = inFlightActivations.get(user.uid);
  if (existingPromise) {
    return await existingPromise;
  }

  const run = async (): Promise<ActivationResult> => {
    const hooks = cfg.isIsolatedTestMode() ? cfg.getTestHooks() : null;
    const nowMs = hooks?.nowMs ? hooks.nowMs() : Date.now();
    const source = normalizeActivationSource(rawSource);
    const role = await cfg.resolveRole(user, idToken);

    if (role === 'admin' || role === 'teacher') {
      return {
        activatedNow: false,
        reason: 'staff_exempt',
        snapshot: buildSnapshotFromDoc(null, role, nowMs),
      };
    }

    const fetched = await fetchUserSubscriptionDoc(cfg, user.uid, idToken);
    if (fetched.status === 'error') {
      return {
        activatedNow: false,
        reason: 'profile_unavailable',
        snapshot: buildSnapshotFromDoc(null, role, nowMs),
      };
    }
    if (fetched.status === 'not_found') {
      return {
        activatedNow: false,
        reason: 'profile_not_initialized',
        snapshot: buildSnapshotFromDoc(null, role, nowMs),
      };
    }

    const liveDoc = fetched.doc;
    const eligibility = evaluateTrialEligibility(user, role, liveDoc);

    if (!eligibility.eligible) {
      if (eligibility.reason === 'already_active' || eligibility.reason === 'already_expired' || eligibility.reason === 'already_consumed') {
        await recordTrialAuditEvent(cfg, {
          eventType: 'trial_activation_replayed',
          targetUserId: user.uid,
          actorUserId: user.uid,
          actorRole: role,
          summary: `Idempotent activation replay returned existing state (${eligibility.reason})`,
          metadata: { source, reason: eligibility.reason },
        });
      }
      return {
        activatedNow: false,
        reason: eligibility.reason,
        snapshot: buildSnapshotFromDoc(liveDoc, role, nowMs),
      };
    }

    // Subtract 5s safety margin so minor clock skew never breaches Firestore rule max +72h cap
    const expiresAtMs = nowMs + TRIAL_DURATION_MS - 5_000;

    const commit = await commitUserSubscriptionPatch(cfg, user.uid, idToken, {
      scalarFields: {
        trialStatus: 'active',
        subscriptionStatus: 'trial',
        hasUsedTrial: true,
      },
      timestampFields: {
        trialExpiresAt: expiresAtMs,
      },
      useServerTimestampFields: ['trialStartedAt', 'updatedAt'],
      expectedUpdateTime: liveDoc.updateTime,
    });

    if (!commit.ok) {
      // If another concurrent request won the atomic precondition, return the authoritative live state
      if (commit.conflict) {
        const latest = await fetchUserSubscriptionDoc(cfg, user.uid, idToken);
        if (latest.status === 'ok') {
          clearSubscriptionCache(user.uid);
          return {
            activatedNow: false,
            reason: 'already_active',
            snapshot: buildSnapshotFromDoc(latest.doc, role, nowMs),
          };
        }
      }
      return {
        activatedNow: false,
        reason: commit.error || 'activation_failed',
        snapshot: buildSnapshotFromDoc(liveDoc, role, nowMs),
      };
    }

    clearSubscriptionCache(user.uid);
    const updatedDoc = commit.doc ?? {
      ...liveDoc,
      trialStatus: 'active' as const,
      subscriptionStatus: 'trial' as const,
      hasUsedTrial: true,
      trialStartedAtMs: nowMs,
      trialExpiresAtMs: expiresAtMs,
      trialActivationSource: source,
    };
    const snapshot = buildSnapshotFromDoc(updatedDoc, role, nowMs);

    await recordTrialAuditEvent(cfg, {
      eventType: 'trial_activated',
      targetUserId: user.uid,
      actorUserId: user.uid,
      actorRole: role,
      summary: `Activated one-time 72h free trial on first usage (${source})`,
      metadata: { source, expiresAtMs },
      idToken,
      persist: true,
    });

    await emitIdempotentTrialNotification(
      cfg,
      user.uid,
      'trial_activated',
      {
        title: 'Fluentra Full Access Trial Started',
        message: 'You have 72 hours of full, unrestricted access to AI Coach, lessons, writing lab, and IELTS prep.',
        severity: 'success',
      },
      idToken
    );

    return {
      activatedNow: true,
      reason: 'activated',
      snapshot,
    };
  };

  const promise = run().finally(() => {
    inFlightActivations.delete(user.uid);
  });
  inFlightActivations.set(user.uid, promise);
  return await promise;
}
