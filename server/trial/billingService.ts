import { createHmac, timingSafeEqual } from 'node:crypto';
import type { LegacySubscriptionPlan, TrialLifecycleState, TrialRuntimeConfig } from './types.ts';

export type BillingInterval = 'monthly' | 'annual';
export type BillingPlanId = 'pro' | 'cohort';

export interface BillingCheckoutRequest {
  plan: BillingPlanId;
  interval: BillingInterval;
}

export interface BillingWebhookVerification {
  valid: boolean;
  reason?: string;
}

export interface VerifiedStripeBillingRecord {
  uid: string;
  plan: BillingPlanId;
  interval: BillingInterval;
  lifecycleState: TrialLifecycleState;
  billingStatus: string;
  customerId: string | null;
  subscriptionId: string | null;
  currentPeriodEndIso: string | null;
  convertedAtMs: number;
  updatedAtMs: number;
}

export interface StripeCheckoutSessionResult {
  id: string;
  url: string;
  amountCents: number;
  currency: 'usd';
}

export interface StripeVerifiedSessionOutcome {
  paid: boolean;
  uid: string | null;
  email: string | null;
  plan: BillingPlanId;
  interval: BillingInterval;
  customerId: string | null;
  subscriptionId: string | null;
  currentPeriodEndIso: string | null;
  paymentStatus: string;
  status: string;
}

const STRIPE_API_BASE = 'https://api.stripe.com/v1';
const SAFE_UID_RE = /^[a-zA-Z0-9_-]{1,128}$/;

// Server-authoritative in-memory ledger keyed by Firebase UID & Stripe Customer ID.
// Keeps Stripe paid conversions enforced immediately in Express routes even if
// FIREBASE_SERVICE_ACCOUNT_JSON is not yet set for asynchronous webhook Firestore writes.
const verifiedStripeByUid = new Map<string, VerifiedStripeBillingRecord>();
const uidByStripeCustomerId = new Map<string, string>();
const processedWebhookEventIds = new Set<string>();

export function clearStripeRuntimeStateForTests(): void {
  verifiedStripeByUid.clear();
  uidByStripeCustomerId.clear();
  processedWebhookEventIds.clear();
}

export function getStripeSecretKey(): string {
  return process.env.STRIPE_SECRET_KEY?.trim() || '';
}

export function getStripeWebhookSecret(cfg?: TrialRuntimeConfig): string {
  return (
    process.env.STRIPE_WEBHOOK_SECRET?.trim() ||
    cfg?.billingWebhookSecret?.trim() ||
    process.env.BILLING_WEBHOOK_SECRET?.trim() ||
    ''
  );
}

export function isStripeCheckoutConfigured(): boolean {
  const key = getStripeSecretKey();
  return Boolean(key && key.length >= 16 && !key.includes('YOUR_') && !key.includes('MY_'));
}

export function isBillingConfigured(cfg: TrialRuntimeConfig): boolean {
  const webhookSecret = getStripeWebhookSecret(cfg);
  return Boolean(
    (webhookSecret && webhookSecret.length >= 16) ||
      isStripeCheckoutConfigured()
  );
}

function getConfiguredPriceId(plan: BillingPlanId, interval: BillingInterval): string {
  if (plan === 'pro' && interval === 'monthly') return process.env.STRIPE_PRICE_PRO_MONTHLY?.trim() || '';
  if (plan === 'pro' && interval === 'annual') return process.env.STRIPE_PRICE_PRO_ANNUAL?.trim() || '';
  if (plan === 'cohort' && interval === 'monthly') return process.env.STRIPE_PRICE_COHORT_MONTHLY?.trim() || '';
  return process.env.STRIPE_PRICE_COHORT_ANNUAL?.trim() || '';
}

/**
 * Verifies Stripe-Signature (`t=...,v1=...`) OR legacy HMAC-SHA256 (`sha256=<hex>` / `<hex>`)
 * using constant-time comparison. Always fails closed when unconfigured.
 */
export function verifyBillingWebhookSignature(
  cfg: TrialRuntimeConfig,
  rawBody: string,
  providedSignatureHeader: string | undefined
): BillingWebhookVerification {
  const secret = getStripeWebhookSecret(cfg);
  if (!secret || secret.length < 16) {
    return { valid: false, reason: 'BILLING_NOT_CONFIGURED' };
  }
  if (!providedSignatureHeader || typeof providedSignatureHeader !== 'string') {
    return { valid: false, reason: 'MISSING_SIGNATURE' };
  }

  const trimmed = providedSignatureHeader.trim();
  if (!trimmed || trimmed.length > 512) {
    return { valid: false, reason: 'INVALID_SIGNATURE_FORMAT' };
  }

  // Format 1: Official Stripe-Signature header -> "t=1700000000,v1=<hex>,..."
  if (trimmed.includes('t=') && trimmed.includes('v1=')) {
    const parts = trimmed.split(',');
    let timestampStr = '';
    const v1Sigs: string[] = [];
    for (const part of parts) {
      const [k, v] = part.split('=');
      if (k?.trim() === 't' && v) timestampStr = v.trim();
      if (k?.trim() === 'v1' && v) v1Sigs.push(v.trim().toLowerCase());
    }
    const tsSec = Number(timestampStr);
    if (!Number.isFinite(tsSec) || tsSec <= 0 || v1Sigs.length === 0) {
      return { valid: false, reason: 'INVALID_STRIPE_SIGNATURE_HEADER' };
    }
    const nowSec = Math.floor(Date.now() / 1000);
    if (!cfg.isIsolatedTestMode() && Math.abs(nowSec - tsSec) > 300) {
      return { valid: false, reason: 'SIGNATURE_TIMESTAMP_EXPIRED' };
    }

    const signedPayload = `${timestampStr}.${rawBody}`;
    const expectedHex = createHmac('sha256', secret).update(signedPayload, 'utf8').digest('hex').toLowerCase();
    const expectedBuf = Buffer.from(expectedHex, 'utf8');

    for (const sig of v1Sigs) {
      const sigBuf = Buffer.from(sig, 'utf8');
      if (sigBuf.length === expectedBuf.length && timingSafeEqual(expectedBuf, sigBuf)) {
        return { valid: true };
      }
    }
    return { valid: false, reason: 'SIGNATURE_MISMATCH' };
  }

  // Format 2: Generic hex HMAC-SHA256 (`sha256=<hex>` or `<hex>`)
  const normalized = trimmed.replace(/^sha256=/i, '').toLowerCase();
  const expectedHex = createHmac('sha256', secret).update(rawBody, 'utf8').digest('hex').toLowerCase();

  const expectedBuf = Buffer.from(expectedHex, 'utf8');
  const providedBuf = Buffer.from(normalized, 'utf8');
  if (expectedBuf.length !== providedBuf.length) {
    return { valid: false, reason: 'SIGNATURE_MISMATCH' };
  }
  return timingSafeEqual(expectedBuf, providedBuf)
    ? { valid: true }
    : { valid: false, reason: 'SIGNATURE_MISMATCH' };
}

export function validateCheckoutRequest(body: unknown): BillingCheckoutRequest | null {
  if (!body || typeof body !== 'object') return null;
  const raw = body as { plan?: unknown; interval?: unknown };
  const plan = raw.plan === 'pro' || raw.plan === 'cohort' ? raw.plan : null;
  const interval = raw.interval === 'monthly' || raw.interval === 'annual' ? raw.interval : 'monthly';
  if (!plan) return null;
  return { plan, interval };
}

export function computePlanPricingCents(
  plan: BillingPlanId,
  interval: BillingInterval,
  proMonthlyUsd: number,
  cohortMonthlyUsd: number
): number {
  const safeMonthly =
    plan === 'cohort'
      ? Math.max(5, Math.min(999, Math.round(cohortMonthlyUsd || 49)))
      : Math.max(5, Math.min(999, Math.round(proMonthlyUsd || 19)));
  if (interval === 'annual') {
    const discountedMonthly = Math.round(safeMonthly * 0.8);
    return discountedMonthly * 12 * 100;
  }
  return safeMonthly * 100;
}

export function recordVerifiedStripeRecord(record: VerifiedStripeBillingRecord): void {
  verifiedStripeByUid.set(record.uid, record);
  if (record.customerId) {
    uidByStripeCustomerId.set(record.customerId, record.uid);
  }
}

export function getVerifiedStripeRecord(uid: string): VerifiedStripeBillingRecord | null {
  return verifiedStripeByUid.get(uid) ?? null;
}

export function resolveUidForStripeCustomer(customerId: string | null | undefined): string | null {
  if (!customerId) return null;
  return uidByStripeCustomerId.get(customerId) ?? null;
}

export function markWebhookEventIfNew(eventId: string): boolean {
  if (!eventId) return true;
  if (processedWebhookEventIds.has(eventId)) return false;
  if (processedWebhookEventIds.size > 5000) {
    const first = processedWebhookEventIds.values().next().value;
    if (first) processedWebhookEventIds.delete(first);
  }
  processedWebhookEventIds.add(eventId);
  return true;
}

export function mapPlanFromMetadata(raw: unknown): BillingPlanId {
  return raw === 'cohort' ? 'cohort' : 'pro';
}

export function mapIntervalFromMetadata(raw: unknown): BillingInterval {
  return raw === 'annual' ? 'annual' : 'monthly';
}

export async function createStripeCheckoutSession(params: {
  uid: string;
  email: string;
  plan: BillingPlanId;
  interval: BillingInterval;
  proMonthlyUsd: number;
  cohortMonthlyUsd: number;
  successUrl: string;
  cancelUrl: string;
}): Promise<StripeCheckoutSessionResult> {
  const secretKey = getStripeSecretKey();
  if (!secretKey) {
    throw new Error('BILLING_NOT_CONFIGURED');
  }

  const amountCents = computePlanPricingCents(
    params.plan,
    params.interval,
    params.proMonthlyUsd,
    params.cohortMonthlyUsd
  );
  const configuredPriceId = getConfiguredPriceId(params.plan, params.interval);

  const form = new URLSearchParams();
  form.set('mode', 'subscription');
  form.set('success_url', params.successUrl);
  form.set('cancel_url', params.cancelUrl);
  form.set('client_reference_id', params.uid);
  if (params.email) {
    form.set('customer_email', params.email);
  }
  form.set('allow_promotion_codes', 'true');
  form.set('metadata[uid]', params.uid);
  form.set('metadata[plan]', params.plan);
  form.set('metadata[interval]', params.interval);
  form.set('subscription_data[metadata][uid]', params.uid);
  form.set('subscription_data[metadata][plan]', params.plan);
  form.set('subscription_data[metadata][interval]', params.interval);

  if (configuredPriceId) {
    form.set('line_items[0][price]', configuredPriceId);
    form.set('line_items[0][quantity]', '1');
  } else {
    const planLabel = params.plan === 'cohort' ? 'Fluentra Cohort' : 'Fluentra Pro';
    form.set('line_items[0][price_data][currency]', 'usd');
    form.set('line_items[0][price_data][unit_amount]', String(amountCents));
    form.set('line_items[0][price_data][recurring][interval]', params.interval === 'annual' ? 'year' : 'month');
    form.set(
      'line_items[0][price_data][product_data][name]',
      `${planLabel} (${params.interval === 'annual' ? 'Annual' : 'Monthly'})`
    );
    form.set(
      'line_items[0][price_data][product_data][description]',
      params.plan === 'cohort'
        ? 'Full Fluentra AI Fluency + Teacher Cohort Coaching & Graded Assignments'
        : 'Unlimited AI Speaking Coach, IELTS Navigator, Writing Lab & CEFR Curriculum'
    );
    form.set('line_items[0][quantity]', '1');
  }

  const resp = await fetch(`${STRIPE_API_BASE}/checkout/sessions`, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${secretKey}`,
      'Content-Type': 'application/x-www-form-urlencoded',
    },
    signal: AbortSignal.timeout(12_000),
    body: form.toString(),
  });

  const json = (await resp.json().catch(() => ({}))) as {
    id?: string;
    url?: string;
    error?: { message?: string };
  };

  if (!resp.ok || !json.id || !json.url) {
    throw new Error(json.error?.message || 'Unable to start Stripe Checkout session.');
  }

  return {
    id: json.id,
    url: json.url,
    amountCents,
    currency: 'usd',
  };
}

export async function retrieveStripeCheckoutSession(
  sessionId: string
): Promise<StripeVerifiedSessionOutcome> {
  const secretKey = getStripeSecretKey();
  if (!secretKey) {
    throw new Error('BILLING_NOT_CONFIGURED');
  }
  if (!/^cs_(test|live)_[a-zA-Z0-9_]{8,160}$/.test(sessionId)) {
    throw new Error('INVALID_SESSION_ID');
  }

  const url = `${STRIPE_API_BASE}/checkout/sessions/${encodeURIComponent(sessionId)}?expand[]=subscription`;
  const resp = await fetch(url, {
    method: 'GET',
    headers: { Authorization: `Bearer ${secretKey}` },
    signal: AbortSignal.timeout(10_000),
  });
  const json = (await resp.json().catch(() => ({}))) as {
    id?: string;
    client_reference_id?: string | null;
    customer?: string | { id?: string } | null;
    customer_email?: string | null;
    customer_details?: { email?: string | null } | null;
    payment_status?: string;
    status?: string;
    metadata?: Record<string, string>;
    subscription?:
      | string
      | {
          id?: string;
          status?: string;
          current_period_end?: number;
          metadata?: Record<string, string>;
        }
      | null;
    error?: { message?: string };
  };

  if (!resp.ok || !json.id) {
    throw new Error(json.error?.message || 'Could not retrieve Stripe Checkout session.');
  }

  const subObj = typeof json.subscription === 'object' && json.subscription ? json.subscription : null;
  const subId = typeof json.subscription === 'string' ? json.subscription : subObj?.id ?? null;
  const customerId =
    typeof json.customer === 'string'
      ? json.customer
      : json.customer && typeof json.customer === 'object'
        ? json.customer.id ?? null
        : null;
  const rawUid = json.client_reference_id || json.metadata?.uid || subObj?.metadata?.uid || null;
  const uid = rawUid && SAFE_UID_RE.test(rawUid) ? rawUid : null;
  const plan = mapPlanFromMetadata(json.metadata?.plan || subObj?.metadata?.plan);
  const interval = mapIntervalFromMetadata(json.metadata?.interval || subObj?.metadata?.interval);
  const periodEndIso =
    subObj?.current_period_end && Number.isFinite(subObj.current_period_end)
      ? new Date(subObj.current_period_end * 1000).toISOString()
      : null;

  const paid =
    json.payment_status === 'paid' ||
    json.payment_status === 'no_payment_required' ||
    subObj?.status === 'active' ||
    subObj?.status === 'trialing';

  return {
    paid,
    uid,
    email: json.customer_details?.email || json.customer_email || null,
    plan,
    interval,
    customerId,
    subscriptionId: subId,
    currentPeriodEndIso: periodEndIso,
    paymentStatus: json.payment_status || 'unpaid',
    status: json.status || 'open',
  };
}

export async function createStripePortalSession(
  customerId: string,
  returnUrl: string
): Promise<string> {
  const secretKey = getStripeSecretKey();
  if (!secretKey) {
    throw new Error('BILLING_NOT_CONFIGURED');
  }

  const form = new URLSearchParams();
  form.set('customer', customerId);
  form.set('return_url', returnUrl);

  const resp = await fetch(`${STRIPE_API_BASE}/billing_portal/sessions`, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${secretKey}`,
      'Content-Type': 'application/x-www-form-urlencoded',
    },
    signal: AbortSignal.timeout(10_000),
    body: form.toString(),
  });
  const json = (await resp.json().catch(() => ({}))) as {
    url?: string;
    error?: { message?: string };
  };
  if (!resp.ok || !json.url) {
    throw new Error(json.error?.message || 'Unable to open Stripe billing portal.');
  }
  return json.url;
}

export function normalizeSubscriptionPlan(raw: unknown): LegacySubscriptionPlan {
  return raw === 'cohort' ? 'cohort' : raw === 'pro' ? 'pro' : 'free';
}
