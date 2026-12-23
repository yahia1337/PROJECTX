import { getVerifiedStripeRecord } from './billingService.ts';
import { fetchUserSubscriptionDoc } from './firestoreRest.ts';
import {
  computeEffectiveTrialExpiryMs,
  isDocTrialExpired,
  syncExpiredStatusIfNeeded,
  TRIAL_DURATION_HOURS,
  TRIAL_DURATION_MS,
} from './trialExpirationService.ts';
import type {
  AccessTier,
  CefrRole,
  RawUserSubscriptionDoc,
  SubscriptionPlanCode,
  SubscriptionSnapshot,
  SubscriptionSnapshotStatus,
  TrialLifecycleState,
  TrialRuntimeConfig,
  VerifiedTrialUser,
} from './types.ts';

const subscriptionCache = new Map<string, { snapshot: SubscriptionSnapshot; expiresAt: number }>();

export function clearSubscriptionCache(uid?: string): void {
  if (uid) {
    subscriptionCache.delete(uid);
  } else {
    subscriptionCache.clear();
  }
}

export function buildSnapshotFromDoc(
  doc: RawUserSubscriptionDoc | null,
  role: CefrRole,
  serverNowMs: number
): SubscriptionSnapshot {
  const isoNow = new Date(serverNowMs).toISOString();

  if (role === 'admin' || role === 'teacher') {
    return {
      plan: 'premium',
      legacyPlan: 'cohort',
      status: 'active',
      lifecycleState: 'CONVERTED_TO_PAID',
      trial: {
        eligible: false,
        startedAt: null,
        expiresAt: null,
        startedAtMs: null,
        expiresAtMs: null,
        activated: false,
        consumed: false,
        durationHours: TRIAL_DURATION_HOURS,
        remainingMs: 0,
        activationSource: null,
        conversionAt: null,
        extensionCount: 0,
      },
      access: {
        tier: 'full',
        hasPremiumAccess: true,
        isExpired: false,
        lastResolvedAt: isoNow,
      },
      billing: {
        provider: null,
        customerId: null,
        subscriptionId: null,
        currentPeriodEnd: null,
        status: 'staff_exempt',
      },
      trialStatus: 'not_started',
      subscriptionStatus: 'active',
      subscriptionPlan: 'cohort',
      hasUsedTrial: false,
      trialStartedAtMs: null,
      trialExpiresAtMs: null,
      remainingMs: 0,
      hasPremiumAccess: true,
      isExpired: false,
      serverNowMs,
    };
  }

  if (!doc) {
    return {
      plan: 'free_trial',
      legacyPlan: 'free',
      status: 'trial_not_started',
      lifecycleState: 'NOT_STARTED',
      trial: {
        eligible: true,
        startedAt: null,
        expiresAt: null,
        startedAtMs: null,
        expiresAtMs: null,
        activated: false,
        consumed: false,
        durationHours: TRIAL_DURATION_HOURS,
        remainingMs: TRIAL_DURATION_MS,
        activationSource: null,
        conversionAt: null,
        extensionCount: 0,
      },
      access: {
        tier: 'full',
        hasPremiumAccess: true,
        isExpired: false,
        lastResolvedAt: isoNow,
      },
      billing: {
        provider: null,
        customerId: null,
        subscriptionId: null,
        currentPeriodEnd: null,
        status: null,
      },
      trialStatus: 'not_started',
      subscriptionStatus: 'trial',
      subscriptionPlan: 'free',
      hasUsedTrial: false,
      trialStartedAtMs: null,
      trialExpiresAtMs: null,
      remainingMs: TRIAL_DURATION_MS,
      hasPremiumAccess: true,
      isExpired: false,
      serverNowMs,
    };
  }

  const isCancelled = doc.subscriptionLifecycle === 'CANCELLED';
  const isPaid =
    !isCancelled &&
    (doc.subscriptionPlan === 'pro' ||
      doc.subscriptionPlan === 'cohort' ||
      doc.subscriptionStatus === 'active' ||
      doc.subscriptionLifecycle === 'CONVERTED_TO_PAID');
  const isExtended = doc.trialExtensionCount > 0 || doc.subscriptionLifecycle === 'ADMIN_EXTENDED';
  const effectiveExpiresMs = computeEffectiveTrialExpiryMs(doc);
  const expired = isDocTrialExpired(doc, serverNowMs);

  let lifecycleState: TrialLifecycleState;
  let status: SubscriptionSnapshotStatus;
  let plan: SubscriptionPlanCode;
  let tier: AccessTier;

  if (isCancelled) {
    lifecycleState = 'CANCELLED';
    status = 'cancelled';
    plan = 'free';
    tier = 'limited';
  } else if (isPaid) {
    lifecycleState = 'CONVERTED_TO_PAID';
    status = 'active';
    plan = 'premium';
    tier = 'full';
  } else if (expired) {
    lifecycleState = 'EXPIRED';
    status = 'trial_expired';
    plan = 'free';
    tier = 'limited';
  } else if (isExtended && effectiveExpiresMs !== null) {
    lifecycleState = 'ADMIN_EXTENDED';
    status = 'trial_active';
    plan = 'free_trial';
    tier = 'full';
  } else if (doc.trialStatus === 'active' && effectiveExpiresMs !== null) {
    lifecycleState = 'ACTIVE';
    status = 'trial_active';
    plan = 'free_trial';
    tier = 'full';
  } else {
    lifecycleState = 'NOT_STARTED';
    status = 'trial_not_started';
    plan = 'free_trial';
    tier = 'full';
  }

  const remainingMs =
    !isPaid && !expired && !isCancelled && effectiveExpiresMs !== null
      ? Math.max(0, effectiveExpiresMs - serverNowMs)
      : lifecycleState === 'NOT_STARTED'
        ? TRIAL_DURATION_MS
        : 0;

  const hasPremiumAccess = isPaid || (!expired && !isCancelled);
  const activated = Boolean(doc.trialStartedAtMs !== null || doc.hasUsedTrial || doc.trialStatus !== 'not_started');

  return {
    plan,
    legacyPlan: doc.subscriptionPlan,
    status,
    lifecycleState,
    trial: {
      eligible: !activated && !isPaid && !isCancelled,
      startedAt: doc.trialStartedAtMs !== null ? new Date(doc.trialStartedAtMs).toISOString() : null,
      expiresAt: effectiveExpiresMs !== null ? new Date(effectiveExpiresMs).toISOString() : null,
      startedAtMs: doc.trialStartedAtMs,
      expiresAtMs: effectiveExpiresMs,
      activated,
      consumed: Boolean(doc.hasUsedTrial || activated),
      durationHours: TRIAL_DURATION_HOURS + doc.trialExtensionCount * 24,
      remainingMs,
      activationSource: doc.trialActivationSource,
      conversionAt: doc.subscriptionConvertedAtMs !== null ? new Date(doc.subscriptionConvertedAtMs).toISOString() : null,
      extensionCount: doc.trialExtensionCount,
    },
    access: {
      tier,
      hasPremiumAccess,
      isExpired: expired || isCancelled,
      lastResolvedAt: isoNow,
    },
    billing: {
      provider: doc.billingProvider,
      customerId: doc.stripeCustomerId ?? null,
      subscriptionId: doc.stripeSubscriptionId ?? null,
      currentPeriodEnd: null,
      status: doc.billingStatus ?? (isPaid ? 'active' : isCancelled ? 'cancelled' : null),
    },
    trialStatus: expired || isCancelled ? 'expired' : doc.trialStatus,
    subscriptionStatus: isPaid ? 'active' : expired || isCancelled ? 'expired' : 'trial',
    subscriptionPlan: doc.subscriptionPlan,
    hasUsedTrial: Boolean(doc.hasUsedTrial || activated),
    trialStartedAtMs: doc.trialStartedAtMs,
    trialExpiresAtMs: effectiveExpiresMs,
    remainingMs,
    hasPremiumAccess,
    isExpired: expired || isCancelled,
    serverNowMs,
  };
}

export async function resolveSubscriptionState(
  cfg: TrialRuntimeConfig,
  user: VerifiedTrialUser,
  idToken: string,
  options?: { bypassCache?: boolean; syncExpiry?: boolean }
): Promise<{ snapshot: SubscriptionSnapshot; role: CefrRole; doc: RawUserSubscriptionDoc | null }> {
  const hooks = cfg.isIsolatedTestMode() ? cfg.getTestHooks() : null;
  const serverNowMs = hooks?.nowMs ? hooks.nowMs() : Date.now();
  const role = await cfg.resolveRole(user, idToken);

  if (role === 'admin' || role === 'teacher') {
    return { snapshot: buildSnapshotFromDoc(null, role, serverNowMs), role, doc: null };
  }

  if (!options?.bypassCache && !hooks?.getUserDoc) {
    const cached = subscriptionCache.get(user.uid);
    if (cached && cached.expiresAt > serverNowMs) {
      const s = cached.snapshot;
      const expiredNow =
        s.isExpired ||
        (s.subscriptionStatus !== 'active' &&
          s.trialExpiresAtMs !== null &&
          serverNowMs >= s.trialExpiresAtMs);
      const freshRemaining =
        !expiredNow && s.trialExpiresAtMs !== null
          ? Math.max(0, s.trialExpiresAtMs - serverNowMs)
          : s.lifecycleState === 'NOT_STARTED'
            ? TRIAL_DURATION_MS
            : 0;
      return {
        snapshot: {
          ...s,
          lifecycleState: expiredNow ? 'EXPIRED' : s.lifecycleState,
          status: expiredNow ? 'trial_expired' : s.status,
          trialStatus: expiredNow ? 'expired' : s.trialStatus,
          subscriptionStatus: expiredNow ? 'expired' : s.subscriptionStatus,
          plan: expiredNow ? 'free' : s.plan,
          remainingMs: freshRemaining,
          hasPremiumAccess: !expiredNow,
          isExpired: expiredNow,
          trial: { ...s.trial, remainingMs: freshRemaining },
          access: {
            ...s.access,
            tier: expiredNow ? 'limited' : s.access.tier,
            hasPremiumAccess: !expiredNow,
            isExpired: expiredNow,
            lastResolvedAt: new Date(serverNowMs).toISOString(),
          },
          serverNowMs,
        },
        role,
        doc: null,
      };
    }
  }

  const fetched = await fetchUserSubscriptionDoc(cfg, user.uid, idToken);
  if (fetched.status === 'error') {
    // Fail-closed for any UID previously known to be expired
    const prior = subscriptionCache.get(user.uid);
    if (prior?.snapshot.isExpired) {
      return {
        snapshot: { ...prior.snapshot, serverNowMs },
        role,
        doc: null,
      };
    }
    return {
      snapshot: buildSnapshotFromDoc(null, role, serverNowMs),
      role,
      doc: null,
    };
  }

  const rawDoc = fetched.status === 'ok' ? fetched.doc : null;
  const stripeOverride = getVerifiedStripeRecord(user.uid);
  const effectiveDoc: RawUserSubscriptionDoc | null = stripeOverride
    ? {
        ...(rawDoc ?? {
          uid: user.uid,
          role,
          subscriptionPlan: 'free',
          trialStatus: 'active',
          subscriptionStatus: 'trial',
          hasUsedTrial: true,
          trialStartedAtMs: serverNowMs,
          trialExpiresAtMs: serverNowMs + TRIAL_DURATION_MS,
          trialActivationSource: 'api',
          trialExtensionCount: 0,
          trialLastExtendedAtMs: null,
          trialLastExtendedBy: null,
          subscriptionConvertedAtMs: null,
          billingProvider: 'stripe',
          billingStatus: 'active',
          subscriptionLifecycle: 'CONVERTED_TO_PAID',
        }),
        subscriptionPlan:
          stripeOverride.lifecycleState === 'CANCELLED' ? 'free' : stripeOverride.plan,
        subscriptionStatus:
          stripeOverride.lifecycleState === 'CANCELLED' ? 'expired' : 'active',
        subscriptionLifecycle: stripeOverride.lifecycleState,
        billingProvider: 'stripe',
        billingStatus: stripeOverride.billingStatus,
        stripeCustomerId: stripeOverride.customerId,
        stripeSubscriptionId: stripeOverride.subscriptionId,
        subscriptionConvertedAtMs:
          rawDoc?.subscriptionConvertedAtMs ?? stripeOverride.convertedAtMs,
      }
    : rawDoc;

  const doc = effectiveDoc;
  const snapshot = buildSnapshotFromDoc(doc, role, serverNowMs);
  if (stripeOverride?.currentPeriodEndIso) {
    snapshot.billing.currentPeriodEnd = stripeOverride.currentPeriodEndIso;
  }

  // Never cache an active trial past its exact expiration moment (max 15s TTL)
  const maxTtl = 15_000;
  const expiryCap =
    !snapshot.isExpired && snapshot.subscriptionStatus !== 'active' && snapshot.trialExpiresAtMs !== null
      ? Math.max(0, Math.min(maxTtl, snapshot.trialExpiresAtMs - serverNowMs))
      : maxTtl;
  if (expiryCap > 0 && !hooks?.getUserDoc) {
    subscriptionCache.set(user.uid, { snapshot, expiresAt: serverNowMs + expiryCap });
  }

  if (options?.syncExpiry && doc && snapshot.isExpired) {
    void syncExpiredStatusIfNeeded(cfg, user.uid, doc, idToken, serverNowMs);
  }

  return { snapshot, role, doc };
}
