import type { CefrRole, RawUserSubscriptionDoc, VerifiedTrialUser } from './types.ts';

export interface TrialEligibilityResult {
  eligible: boolean;
  reason:
    | 'eligible'
    | 'email_not_verified'
    | 'staff_exempt'
    | 'already_paid'
    | 'already_active'
    | 'already_consumed'
    | 'already_expired';
}

export function evaluateTrialEligibility(
  user: VerifiedTrialUser,
  role: CefrRole,
  doc: RawUserSubscriptionDoc | null
): TrialEligibilityResult {
  if (role === 'admin' || role === 'teacher') {
    return { eligible: false, reason: 'staff_exempt' };
  }
  if (!user.emailVerified) {
    return { eligible: false, reason: 'email_not_verified' };
  }
  if (!doc) {
    return { eligible: true, reason: 'eligible' };
  }
  if (
    doc.subscriptionPlan === 'pro' ||
    doc.subscriptionPlan === 'cohort' ||
    doc.subscriptionStatus === 'active' ||
    doc.subscriptionLifecycle === 'CONVERTED_TO_PAID'
  ) {
    return { eligible: false, reason: 'already_paid' };
  }
  if (doc.trialStatus === 'expired' || doc.subscriptionStatus === 'expired') {
    return { eligible: false, reason: 'already_expired' };
  }
  if (doc.trialStatus === 'active' || doc.subscriptionLifecycle === 'ADMIN_EXTENDED') {
    return { eligible: false, reason: 'already_active' };
  }
  if (doc.hasUsedTrial || doc.trialStartedAtMs !== null) {
    return { eligible: false, reason: 'already_consumed' };
  }
  return { eligible: true, reason: 'eligible' };
}
