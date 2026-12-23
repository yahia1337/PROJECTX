import { randomBytes } from 'node:crypto';
import { persistTrialAuditDoc } from './firestoreRest.ts';
import type {
  CefrRole,
  RawUserSubscriptionDoc,
  TrialAuditEventType,
  TrialAuditRecord,
  TrialRuntimeConfig,
} from './types.ts';

const MAX_IN_MEMORY_AUDIT = 250;
const auditLogBuffer: TrialAuditRecord[] = [];

export function clearTrialAuditBuffer(): void {
  auditLogBuffer.length = 0;
}

export function getRecentTrialAuditEvents(limitCount = 50): TrialAuditRecord[] {
  const clamped = Math.max(1, Math.min(200, Math.floor(limitCount)));
  return auditLogBuffer.slice(-clamped).reverse();
}

export async function recordTrialAuditEvent(
  cfg: TrialRuntimeConfig,
  input: {
    eventType: TrialAuditEventType;
    targetUserId: string;
    actorUserId: string;
    actorRole: CefrRole | 'system';
    summary: string;
    metadata?: Record<string, string | number | boolean | null>;
    idToken?: string;
    persist?: boolean;
  }
): Promise<TrialAuditRecord> {
  const now = cfg.isIsolatedTestMode() && cfg.getTestHooks()?.nowMs
    ? cfg.getTestHooks()!.nowMs!()
    : Date.now();
  const id = `ta_${now.toString(36)}_${randomBytes(6).toString('hex')}`;
  const record: TrialAuditRecord = {
    id,
    eventType: input.eventType,
    targetUserId: input.targetUserId.slice(0, 128),
    actorUserId: input.actorUserId.slice(0, 128),
    actorRole: input.actorRole,
    summary: input.summary.slice(0, 240),
    ...(input.metadata ? { metadata: input.metadata } : {}),
    createdAtMs: now,
    createdAtIso: new Date(now).toISOString(),
  };

  auditLogBuffer.push(record);
  if (auditLogBuffer.length > MAX_IN_MEMORY_AUDIT) {
    auditLogBuffer.splice(0, auditLogBuffer.length - MAX_IN_MEMORY_AUDIT);
  }

  if (input.persist && input.idToken) {
    void persistTrialAuditDoc(cfg, record, input.idToken);
  }

  return record;
}

export interface TrialFunnelAnalytics {
  totalUsers: number;
  eligibleNotStarted: number;
  activeTrials: number;
  adminExtendedTrials: number;
  expiredTrials: number;
  convertedToPaid: number;
  cancelled: number;
  conversionRatePercent: number;
  averageHoursToConvert: number | null;
  recentEvents: TrialAuditRecord[];
  generatedAt: string;
}

export function computeTrialAnalytics(
  docs: RawUserSubscriptionDoc[],
  nowMs: number,
  trialDurationMs: number
): TrialFunnelAnalytics {
  let eligibleNotStarted = 0;
  let activeTrials = 0;
  let adminExtendedTrials = 0;
  let expiredTrials = 0;
  let convertedToPaid = 0;
  let cancelled = 0;
  let totalConversionHours = 0;
  let conversionSamples = 0;

  for (const d of docs) {
    if (d.role === 'admin' || d.role === 'teacher') continue;
    if (d.subscriptionLifecycle === 'CANCELLED') {
      cancelled += 1;
      continue;
    }
    if (
      d.subscriptionPlan === 'pro' ||
      d.subscriptionPlan === 'cohort' ||
      d.subscriptionStatus === 'active' ||
      d.subscriptionLifecycle === 'CONVERTED_TO_PAID'
    ) {
      convertedToPaid += 1;
      if (d.trialStartedAtMs !== null && d.subscriptionConvertedAtMs !== null && d.subscriptionConvertedAtMs >= d.trialStartedAtMs) {
        totalConversionHours += (d.subscriptionConvertedAtMs - d.trialStartedAtMs) / 3_600_000;
        conversionSamples += 1;
      }
      continue;
    }
    const isExtended = d.trialExtensionCount > 0 && d.trialExpiresAtMs !== null;
    const effectiveExpiresAt =
      isExtended || d.trialStartedAtMs === null || d.trialExpiresAtMs === null
        ? d.trialExpiresAtMs ?? (d.trialStartedAtMs !== null ? d.trialStartedAtMs + trialDurationMs : null)
        : Math.min(d.trialExpiresAtMs, d.trialStartedAtMs + trialDurationMs);

    if (
      d.trialStatus === 'expired' ||
      d.subscriptionStatus === 'expired' ||
      (effectiveExpiresAt !== null && nowMs >= effectiveExpiresAt) ||
      (d.hasUsedTrial && d.trialStatus !== 'not_started' && effectiveExpiresAt === null)
    ) {
      expiredTrials += 1;
    } else if (isExtended && effectiveExpiresAt !== null && nowMs < effectiveExpiresAt) {
      adminExtendedTrials += 1;
    } else if (d.trialStatus === 'active' && effectiveExpiresAt !== null) {
      activeTrials += 1;
    } else {
      eligibleNotStarted += 1;
    }
  }

  const startedTotal = activeTrials + adminExtendedTrials + expiredTrials + convertedToPaid;
  const conversionRatePercent =
    startedTotal > 0 ? Math.round((convertedToPaid / startedTotal) * 1000) / 10 : 0;

  return {
    totalUsers: docs.filter((d) => d.role === 'student').length,
    eligibleNotStarted,
    activeTrials,
    adminExtendedTrials,
    expiredTrials,
    convertedToPaid,
    cancelled,
    conversionRatePercent,
    averageHoursToConvert:
      conversionSamples > 0 ? Math.round((totalConversionHours / conversionSamples) * 10) / 10 : null,
    recentEvents: getRecentTrialAuditEvents(40),
    generatedAt: new Date(nowMs).toISOString(),
  };
}
