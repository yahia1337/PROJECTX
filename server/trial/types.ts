export type CefrRole = 'admin' | 'teacher' | 'student';

export type SubscriptionPlanCode = 'free_trial' | 'free' | 'premium';
export type LegacySubscriptionPlan = 'free' | 'pro' | 'cohort';
export type LegacyTrialStatus = 'not_started' | 'active' | 'expired';
export type LegacySubscriptionStatus = 'trial' | 'expired' | 'active';

export type TrialLifecycleState =
  | 'NOT_STARTED'
  | 'ACTIVE'
  | 'EXPIRED'
  | 'CONVERTED_TO_PAID'
  | 'CANCELLED'
  | 'ADMIN_EXTENDED';

export type SubscriptionSnapshotStatus =
  | 'trial_not_started'
  | 'trial_active'
  | 'trial_expired'
  | 'active'
  | 'cancelled';

export type AccessTier = 'full' | 'limited' | 'none';

export type EntitlementKey =
  | 'dashboard_overview'
  | 'progress_analytics'
  | 'account_settings'
  | 'cefr_lessons'
  | 'ai_coach_live'
  | 'ai_coach_chat'
  | 'writing_lab'
  | 'ielts_navigator'
  | 'adaptive_plan'
  | 'teacher_studio'
  | 'admin_console';

export type TrialNotificationEventType =
  | 'trial_activated'
  | 'trial_48h_remaining'
  | 'trial_24h_remaining'
  | 'trial_6h_remaining'
  | 'trial_expired'
  | 'subscription_activated';

export type TrialAuditEventType =
  | 'trial_eligibility_checked'
  | 'trial_activated'
  | 'trial_activation_replayed'
  | 'trial_expired'
  | 'trial_extended'
  | 'trial_reset_blocked'
  | 'trial_access_denied'
  | 'subscription_converted'
  | 'subscription_suspended'
  | 'subscription_cancelled'
  | 'checkout_requested'
  | 'webhook_received'
  | 'webhook_rejected';

export interface VerifiedTrialUser {
  uid: string;
  email: string;
  emailVerified: boolean;
}

export interface RawUserSubscriptionDoc {
  uid: string;
  role: CefrRole;
  subscriptionPlan: LegacySubscriptionPlan;
  trialStatus: LegacyTrialStatus;
  subscriptionStatus: LegacySubscriptionStatus;
  hasUsedTrial: boolean;
  trialStartedAtMs: number | null;
  trialExpiresAtMs: number | null;
  trialActivationSource: string | null;
  trialExtensionCount: number;
  trialLastExtendedAtMs: number | null;
  trialLastExtendedBy: string | null;
  subscriptionConvertedAtMs: number | null;
  billingProvider: string | null;
  billingStatus: string | null;
  stripeCustomerId?: string | null;
  stripeSubscriptionId?: string | null;
  subscriptionLifecycle: TrialLifecycleState | null;
  updateTime?: string;
}

export interface SubscriptionSnapshot {
  plan: SubscriptionPlanCode;
  legacyPlan: LegacySubscriptionPlan;
  status: SubscriptionSnapshotStatus;
  lifecycleState: TrialLifecycleState;
  trial: {
    eligible: boolean;
    startedAt: string | null;
    expiresAt: string | null;
    startedAtMs: number | null;
    expiresAtMs: number | null;
    activated: boolean;
    consumed: boolean;
    durationHours: number;
    remainingMs: number;
    activationSource: string | null;
    conversionAt: string | null;
    extensionCount: number;
  };
  access: {
    tier: AccessTier;
    hasPremiumAccess: boolean;
    isExpired: boolean;
    lastResolvedAt: string;
  };
  billing: {
    provider: string | null;
    customerId: string | null;
    subscriptionId: string | null;
    currentPeriodEnd: string | null;
    status: string | null;
  };
  // Backward-compatible flat fields consumed by existing UI and security tests
  trialStatus: LegacyTrialStatus;
  subscriptionStatus: LegacySubscriptionStatus;
  subscriptionPlan: LegacySubscriptionPlan;
  hasUsedTrial: boolean;
  trialStartedAtMs: number | null;
  trialExpiresAtMs: number | null;
  remainingMs: number;
  hasPremiumAccess: boolean;
  isExpired: boolean;
  serverNowMs: number;
}

export interface EntitlementMap {
  tier: AccessTier;
  features: Record<EntitlementKey, boolean>;
  resolvedAt: string;
  lifecycleState: TrialLifecycleState;
}

export interface TrialNotificationRecord {
  id: string;
  userId: string;
  eventType: TrialNotificationEventType;
  title: string;
  message: string;
  severity: 'info' | 'warning' | 'alert' | 'success';
  channel: 'in_app' | 'email';
  createdAtMs: number;
  createdAtIso: string;
}

export interface TrialAuditRecord {
  id: string;
  eventType: TrialAuditEventType;
  targetUserId: string;
  actorUserId: string;
  actorRole: CefrRole | 'system';
  summary: string;
  metadata?: Record<string, string | number | boolean | null>;
  createdAtMs: number;
  createdAtIso: string;
}

export interface TrialSystemHooks {
  getUserDoc?: (uid: string) => Promise<RawUserSubscriptionDoc | null>;
  patchUserDoc?: (
    uid: string,
    patch: Partial<RawUserSubscriptionDoc>,
    expectedUpdateTime?: string
  ) => Promise<{ ok: boolean; doc?: RawUserSubscriptionDoc; conflict?: boolean; error?: string }>;
  listUsersForAnalytics?: () => Promise<RawUserSubscriptionDoc[]>;
  nowMs?: () => number;
}

export interface TrialRuntimeConfig {
  firebaseProjectId: string;
  firebaseDatabaseId: string;
  billingWebhookSecret: string;
  billingProviderName: string;
  appUrl: string;
  isIsolatedTestMode: () => boolean;
  getTestHooks: () => TrialSystemHooks | null;
  resolveRole: (user: VerifiedTrialUser, idToken: string) => Promise<CefrRole>;
  getPlatformPricing?: () => Promise<{ proMonthlyUsd: number; cohortMonthlyUsd: number }>;
}
