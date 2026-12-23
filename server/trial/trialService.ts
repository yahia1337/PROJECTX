import type { Express, Request, RequestHandler, Response } from 'express';
import {
  clearStripeRuntimeStateForTests,
  createStripeCheckoutSession,
  createStripePortalSession,
  getVerifiedStripeRecord,
  isBillingConfigured,
  isStripeCheckoutConfigured,
  mapIntervalFromMetadata,
  mapPlanFromMetadata,
  markWebhookEventIfNew,
  recordVerifiedStripeRecord,
  resolveUidForStripeCustomer,
  retrieveStripeCheckoutSession,
  validateCheckoutRequest,
  verifyBillingWebhookSignature,
} from './billingService.ts';
import { resolveEntitlements } from './entitlementService.ts';
import {
  getServerFirestoreAccessToken,
  resetServerTokenCacheForTests,
} from './firebaseAdminToken.ts';
import {
  commitUserSubscriptionPatch,
  fetchUserSubscriptionDoc,
  listUsersSubscriptionDocs,
  persistTrialNotificationDoc,
} from './firestoreRest.ts';
import {
  buildSnapshotFromDoc,
  clearSubscriptionCache,
  resolveSubscriptionState,
} from './subscriptionService.ts';
import { activateTrialIdempotent } from './trialActivationService.ts';
import {
  clearTrialAuditBuffer,
  computeTrialAnalytics,
  getRecentTrialAuditEvents,
  recordTrialAuditEvent,
} from './trialAuditService.ts';
import {
  clearSyncedExpiredUidsForTests,
  computeEffectiveTrialExpiryMs,
  TRIAL_DURATION_MS,
} from './trialExpirationService.ts';
import {
  clearTrialNotificationsForTests,
  evaluateMilestoneNotifications,
  getUserTrialNotifications,
} from './trialNotificationService.ts';
import type {
  CefrRole,
  SubscriptionSnapshot,
  TrialRuntimeConfig,
  VerifiedTrialUser,
} from './types.ts';

const SAFE_ID_RE = /^[a-zA-Z0-9_-]{1,128}$/;

export interface TrialAuthenticatedRequest extends Request {
  authUser?: VerifiedTrialUser;
  authToken?: string;
  authRole?: CefrRole;
  rawBody?: string;
}

export interface RegisterTrialRoutesOptions {
  app: Express;
  requireFirebaseAuth: RequestHandler;
  requireAdminAuth: RequestHandler;
  activationRateLimit: RequestHandler;
  adminRateLimit: RequestHandler;
  webhookRateLimit: RequestHandler;
  checkoutRateLimit: RequestHandler;
}

export function createTrialService(cfg: TrialRuntimeConfig) {
  function resetForTests(): void {
    if (!cfg.isIsolatedTestMode()) {
      throw new Error('resetForTests can only run inside isolated test mode.');
    }
    clearSubscriptionCache();
    clearTrialAuditBuffer();
    clearTrialNotificationsForTests();
    clearSyncedExpiredUidsForTests();
    clearStripeRuntimeStateForTests();
    resetServerTokenCacheForTests();
  }

  function resolveSafeBaseUrl(req: TrialAuthenticatedRequest): string {
    if (cfg.appUrl && /^https?:\/\//i.test(cfg.appUrl)) {
      return cfg.appUrl.replace(/\/+$/, '');
    }
    const proto = (req.header('x-forwarded-proto') || req.protocol || 'https').split(',')[0].trim();
    const host = (req.header('x-forwarded-host') || req.header('host') || 'localhost:3000').split(',')[0].trim();
    const safeProto = proto === 'http' || proto === 'https' ? proto : 'https';
    return `${safeProto}://${host}`;
  }

  async function applyVerifiedBillingState(params: {
    uid: string;
    plan: 'pro' | 'cohort';
    interval: 'monthly' | 'annual';
    lifecycleState: 'CONVERTED_TO_PAID' | 'CANCELLED' | 'EXPIRED';
    billingStatus: string;
    customerId: string | null;
    subscriptionId: string | null;
    currentPeriodEndIso?: string | null;
    actorUserId: string;
    actorRole: CefrRole | 'system';
    summary: string;
  }): Promise<void> {
    const nowMs = Date.now();
    const isPaid = params.lifecycleState === 'CONVERTED_TO_PAID';
    recordVerifiedStripeRecord({
      uid: params.uid,
      plan: params.plan,
      interval: params.interval,
      lifecycleState: params.lifecycleState,
      billingStatus: params.billingStatus,
      customerId: params.customerId,
      subscriptionId: params.subscriptionId,
      currentPeriodEndIso: params.currentPeriodEndIso ?? null,
      convertedAtMs: nowMs,
      updatedAtMs: nowMs,
    });
    clearSubscriptionCache(params.uid);

    const adminToken = await getServerFirestoreAccessToken();
    if (adminToken) {
      const fetched = await fetchUserSubscriptionDoc(cfg, params.uid, adminToken);
      if (fetched.status === 'ok') {
        await commitUserSubscriptionPatch(cfg, params.uid, adminToken, {
          scalarFields: {
            subscriptionPlan: isPaid ? params.plan : 'free',
            subscriptionStatus: isPaid ? 'active' : 'expired',
            trialStatus: isPaid ? fetched.doc.trialStatus : 'expired',
            subscriptionLifecycle: params.lifecycleState,
            billingProvider: 'stripe',
            billingStatus: params.billingStatus,
            ...(params.customerId ? { stripeCustomerId: params.customerId } : {}),
            ...(params.subscriptionId ? { stripeSubscriptionId: params.subscriptionId } : {}),
          },
          timestampFields: isPaid && !fetched.doc.subscriptionConvertedAtMs ? { subscriptionConvertedAt: nowMs } : {},
          useServerTimestampFields: ['updatedAt'],
          expectedUpdateTime: fetched.doc.updateTime,
        });
        if (isPaid) {
          await persistTrialNotificationDoc(
            cfg,
            {
              id: `${params.uid}_subscription_activated`,
              userId: params.uid,
              eventType: 'subscription_activated',
              title: 'Fluentra Paid Subscription Active',
              message: `Your ${params.plan === 'cohort' ? 'Fluentra Cohort' : 'Fluentra Pro'} subscription is live. All AI labs and features are unlocked.`,
              severity: 'success',
              channel: 'in_app',
              createdAtMs: nowMs,
              createdAtIso: new Date(nowMs).toISOString(),
            },
            adminToken
          );
        }
      }
    }

    await recordTrialAuditEvent(cfg, {
      eventType: isPaid
        ? 'subscription_converted'
        : params.lifecycleState === 'CANCELLED'
          ? 'subscription_cancelled'
          : 'subscription_suspended',
      targetUserId: params.uid,
      actorUserId: params.actorUserId,
      actorRole: params.actorRole,
      summary: params.summary,
      metadata: {
        plan: isPaid ? params.plan : 'free',
        interval: params.interval,
        provider: 'stripe',
        billingStatus: params.billingStatus,
      },
      idToken: adminToken ?? undefined,
      persist: Boolean(adminToken),
    });
  }

  async function resolveState(
    user: VerifiedTrialUser,
    idToken: string,
    options?: { bypassCache?: boolean; syncExpiry?: boolean }
  ): Promise<{ snapshot: SubscriptionSnapshot; role: CefrRole }> {
    const res = await resolveSubscriptionState(cfg, user, idToken, options);
    return { snapshot: res.snapshot, role: res.role };
  }

  function registerRoutes(opts: RegisterTrialRoutesOptions): void {
    const {
      app,
      requireFirebaseAuth,
      requireAdminAuth,
      activationRateLimit,
      adminRateLimit,
      webhookRateLimit,
      checkoutRateLimit,
    } = opts;

    // 1. Idempotent First-Usage Trial Activation
    app.post(
      '/api/trial/activate',
      activationRateLimit,
      requireFirebaseAuth,
      async (req: TrialAuthenticatedRequest, res: Response) => {
        if (!req.authUser || !req.authToken) {
          res.status(401).json({ error: 'Authentication required.' });
          return;
        }
        const source = (req.body as { source?: unknown } | undefined)?.source;
        const result = await activateTrialIdempotent(cfg, req.authUser, req.authToken, source);
        const role = await cfg.resolveRole(req.authUser, req.authToken);
        const notifications = await evaluateMilestoneNotifications(
          cfg,
          req.authUser.uid,
          result.snapshot,
          req.authToken
        );
        res.setHeader('Cache-Control', 'no-store');
        res.json({
          ok: true,
          activatedNow: result.activatedNow,
          reason: result.reason,
          trial: result.snapshot,
          entitlements: resolveEntitlements(result.snapshot, role),
          notifications,
        });
      }
    );

    // 2. Authoritative Trial Status (backward-compatible flat + nested fields)
    app.get(
      '/api/trial/status',
      requireFirebaseAuth,
      async (req: TrialAuthenticatedRequest, res: Response) => {
        if (!req.authUser || !req.authToken) {
          res.status(401).json({ error: 'Authentication required.' });
          return;
        }
        const bypass = req.query.fresh === '1';
        const { snapshot, role } = await resolveSubscriptionState(cfg, req.authUser, req.authToken, {
          bypassCache: bypass,
          syncExpiry: true,
        });
        const notifications = await evaluateMilestoneNotifications(
          cfg,
          req.authUser.uid,
          snapshot,
          req.authToken
        );
        res.setHeader('Cache-Control', 'no-store');
        res.json({
          ...snapshot,
          entitlements: resolveEntitlements(snapshot, role),
          notifications,
        });
      }
    );

    // 3. Structured Subscription Status (Section 5 canonical shape)
    app.get(
      '/api/subscription/status',
      requireFirebaseAuth,
      async (req: TrialAuthenticatedRequest, res: Response) => {
        if (!req.authUser || !req.authToken) {
          res.status(401).json({ error: 'Authentication required.' });
          return;
        }
        const bypass = req.query.fresh === '1';
        const { snapshot } = await resolveSubscriptionState(cfg, req.authUser, req.authToken, {
          bypassCache: bypass,
          syncExpiry: true,
        });
        res.setHeader('Cache-Control', 'no-store');
        res.json({
          plan: snapshot.plan,
          legacyPlan: snapshot.legacyPlan,
          status: snapshot.status,
          lifecycleState: snapshot.lifecycleState,
          trial: snapshot.trial,
          access: snapshot.access,
          billing: snapshot.billing,
          serverNowMs: snapshot.serverNowMs,
        });
      }
    );

    // 4. Centralized Feature Entitlements
    app.get(
      '/api/subscription/entitlements',
      requireFirebaseAuth,
      async (req: TrialAuthenticatedRequest, res: Response) => {
        if (!req.authUser || !req.authToken) {
          res.status(401).json({ error: 'Authentication required.' });
          return;
        }
        const { snapshot, role } = await resolveSubscriptionState(cfg, req.authUser, req.authToken, {
          bypassCache: req.query.fresh === '1',
          syncExpiry: true,
        });
        res.setHeader('Cache-Control', 'no-store');
        res.json(resolveEntitlements(snapshot, role));
      }
    );

    // 5. Idempotent Trial Notifications for Signed-In User
    app.get(
      '/api/trial/notifications',
      requireFirebaseAuth,
      async (req: TrialAuthenticatedRequest, res: Response) => {
        if (!req.authUser || !req.authToken) {
          res.status(401).json({ error: 'Authentication required.' });
          return;
        }
        const { snapshot } = await resolveSubscriptionState(cfg, req.authUser, req.authToken, {
          syncExpiry: false,
        });
        const notifications = await evaluateMilestoneNotifications(
          cfg,
          req.authUser.uid,
          snapshot,
          req.authToken
        );
        res.setHeader('Cache-Control', 'no-store');
        res.json({ notifications: notifications.length > 0 ? notifications : getUserTrialNotifications(req.authUser.uid) });
      }
    );

    // 6a. Public/Authenticated Billing Capabilities & Pricing Summary
    app.get(
      '/api/subscription/billing-capabilities',
      requireFirebaseAuth,
      async (_req: TrialAuthenticatedRequest, res: Response) => {
        const pricing = cfg.getPlatformPricing
          ? await cfg.getPlatformPricing()
          : { proMonthlyUsd: 19, cohortMonthlyUsd: 49 };
        res.setHeader('Cache-Control', 'no-store');
        res.json({
          checkoutEnabled: isStripeCheckoutConfigured(),
          portalEnabled: isStripeCheckoutConfigured(),
          provider: isStripeCheckoutConfigured() ? 'stripe' : 'manual',
          proMonthlyUsd: pricing.proMonthlyUsd,
          cohortMonthlyUsd: pricing.cohortMonthlyUsd,
          annualDiscountPercent: 20,
        });
      }
    );

    // 6b. Live Stripe Checkout Session Creation (fails closed 503 if unconfigured)
    app.post(
      '/api/subscription/checkout',
      checkoutRateLimit,
      requireFirebaseAuth,
      async (req: TrialAuthenticatedRequest, res: Response) => {
        if (!req.authUser || !req.authToken) {
          res.status(401).json({ error: 'Authentication required.' });
          return;
        }
        const parsed = validateCheckoutRequest(req.body);
        if (!parsed) {
          res.status(400).json({ error: 'Please select a valid subscription plan (pro or cohort) and interval (monthly or annual).' });
          return;
        }
        await recordTrialAuditEvent(cfg, {
          eventType: 'checkout_requested',
          targetUserId: req.authUser.uid,
          actorUserId: req.authUser.uid,
          actorRole: 'student',
          summary: `Checkout requested for ${parsed.plan} (${parsed.interval})`,
          metadata: { plan: parsed.plan, interval: parsed.interval, billingConfigured: isBillingConfigured(cfg) },
        });
        if (!isBillingConfigured(cfg) || !isStripeCheckoutConfigured()) {
          res.status(503).json({
            code: 'BILLING_NOT_CONFIGURED',
            error: 'Automated online checkout is not yet configured. Please contact our team to activate your subscription.',
            plan: parsed.plan,
            interval: parsed.interval,
          });
          return;
        }

        try {
          const pricing = cfg.getPlatformPricing
            ? await cfg.getPlatformPricing()
            : { proMonthlyUsd: 19, cohortMonthlyUsd: 49 };
          const baseUrl = resolveSafeBaseUrl(req);
          const session = await createStripeCheckoutSession({
            uid: req.authUser.uid,
            email: req.authUser.email,
            plan: parsed.plan,
            interval: parsed.interval,
            proMonthlyUsd: pricing.proMonthlyUsd,
            cohortMonthlyUsd: pricing.cohortMonthlyUsd,
            successUrl: `${baseUrl}/?checkout=success&session_id={CHECKOUT_SESSION_ID}`,
            cancelUrl: `${baseUrl}/?checkout=cancelled`,
          });
          res.setHeader('Cache-Control', 'no-store');
          res.json({
            ok: true,
            provider: 'stripe',
            sessionId: session.id,
            checkoutUrl: session.url,
            plan: parsed.plan,
            interval: parsed.interval,
            amountCents: session.amountCents,
            currency: session.currency,
          });
        } catch (err) {
          res.status(502).json({
            code: 'STRIPE_CHECKOUT_ERROR',
            error: err instanceof Error ? err.message : 'Unable to start Stripe Checkout right now.',
          });
        }
      }
    );

    // 6c. Verify Completed Stripe Checkout Session on Return Redirect
    app.post(
      '/api/subscription/verify-session',
      checkoutRateLimit,
      requireFirebaseAuth,
      async (req: TrialAuthenticatedRequest, res: Response) => {
        if (!req.authUser || !req.authToken) {
          res.status(401).json({ error: 'Authentication required.' });
          return;
        }
        if (!isStripeCheckoutConfigured()) {
          res.status(503).json({
            code: 'BILLING_NOT_CONFIGURED',
            error: 'Stripe billing is not configured on this server.',
          });
          return;
        }
        const sessionId = typeof (req.body as { sessionId?: unknown } | undefined)?.sessionId === 'string'
          ? (req.body as { sessionId: string }).sessionId.trim()
          : '';
        if (!/^cs_(test|live)_[a-zA-Z0-9_]{8,160}$/.test(sessionId)) {
          res.status(400).json({ error: 'Invalid Stripe session identifier.' });
          return;
        }

        try {
          const outcome = await retrieveStripeCheckoutSession(sessionId);
          if (outcome.uid && outcome.uid !== req.authUser.uid) {
            res.status(403).json({ error: 'This checkout session belongs to another learner account.' });
            return;
          }
          if (!outcome.paid) {
            res.status(402).json({
              code: 'PAYMENT_PENDING',
              error: 'Payment has not completed yet. Please finish checkout or refresh in a few seconds.',
              paymentStatus: outcome.paymentStatus,
            });
            return;
          }

          await applyVerifiedBillingState({
            uid: req.authUser.uid,
            plan: outcome.plan,
            interval: outcome.interval,
            lifecycleState: 'CONVERTED_TO_PAID',
            billingStatus: 'active',
            customerId: outcome.customerId,
            subscriptionId: outcome.subscriptionId,
            currentPeriodEndIso: outcome.currentPeriodEndIso,
            actorUserId: req.authUser.uid,
            actorRole: 'student',
            summary: `Verified Stripe Checkout conversion (${outcome.plan}, ${outcome.interval})`,
          });

          const { snapshot, role } = await resolveSubscriptionState(cfg, req.authUser, req.authToken, {
            bypassCache: true,
            syncExpiry: false,
          });
          res.setHeader('Cache-Control', 'no-store');
          res.json({
            ok: true,
            trial: snapshot,
            entitlements: resolveEntitlements(snapshot, role),
          });
        } catch (err) {
          res.status(502).json({
            code: 'STRIPE_VERIFY_FAILED',
            error: err instanceof Error ? err.message : 'Unable to verify Stripe payment session.',
          });
        }
      }
    );

    // 6d. Stripe Customer Billing Portal for Active Paid Subscribers
    app.post(
      '/api/subscription/portal',
      checkoutRateLimit,
      requireFirebaseAuth,
      async (req: TrialAuthenticatedRequest, res: Response) => {
        if (!req.authUser || !req.authToken) {
          res.status(401).json({ error: 'Authentication required.' });
          return;
        }
        if (!isStripeCheckoutConfigured()) {
          res.status(503).json({
            code: 'BILLING_NOT_CONFIGURED',
            error: 'Stripe Billing Portal is not configured.',
          });
          return;
        }

        const { snapshot } = await resolveSubscriptionState(cfg, req.authUser, req.authToken, {
          bypassCache: true,
          syncExpiry: false,
        });
        const cachedBilling = getVerifiedStripeRecord(req.authUser.uid);
        const customerId = snapshot.billing.customerId || cachedBilling?.customerId || null;
        if (!customerId) {
          res.status(404).json({
            code: 'NO_STRIPE_CUSTOMER',
            error: 'No Stripe billing customer is linked to this account yet.',
          });
          return;
        }

        try {
          const baseUrl = resolveSafeBaseUrl(req);
          const portalUrl = await createStripePortalSession(customerId, `${baseUrl}/?checkout=portal_return`);
          res.setHeader('Cache-Control', 'no-store');
          res.json({ ok: true, portalUrl });
        } catch (err) {
          res.status(502).json({
            code: 'STRIPE_PORTAL_ERROR',
            error: err instanceof Error ? err.message : 'Unable to open Stripe billing portal.',
          });
        }
      }
    );

    // 7. Payment Provider Webhook Endpoint (Stripe-Signature + HMAC verified, fail-closed)
    const handleBillingWebhook = async (req: TrialAuthenticatedRequest, res: Response) => {
      const rawBody = typeof req.rawBody === 'string' ? req.rawBody : JSON.stringify(req.body || {});
      const sigHeader =
        req.header('stripe-signature') ||
        req.header('x-fluentra-signature') ||
        req.header('x-webhook-signature');
      const verification = verifyBillingWebhookSignature(cfg, rawBody, sigHeader);
      if (!verification.valid) {
        await recordTrialAuditEvent(cfg, {
          eventType: 'webhook_rejected',
          targetUserId: 'webhook',
          actorUserId: 'external',
          actorRole: 'system',
          summary: `Rejected billing webhook (${verification.reason || 'invalid'})`,
        });
        const status = verification.reason === 'BILLING_NOT_CONFIGURED' ? 503 : 401;
        res.status(status).json({ error: 'Webhook verification failed.', code: verification.reason || 'INVALID_SIGNATURE' });
        return;
      }

      let eventPayload: {
        id?: string;
        type?: string;
        data?: { object?: Record<string, unknown> };
      } = {};
      try {
        eventPayload = JSON.parse(rawBody) as typeof eventPayload;
      } catch {
        res.status(400).json({ error: 'Invalid webhook JSON.' });
        return;
      }

      const eventId = typeof eventPayload.id === 'string' ? eventPayload.id : '';
      if (eventId && !markWebhookEventIfNew(eventId)) {
        res.json({ received: true, duplicate: true });
        return;
      }

      const eventType = typeof eventPayload.type === 'string' ? eventPayload.type : 'unknown';
      const obj = eventPayload.data?.object ?? {};

      if (eventType === 'checkout.session.completed') {
        const meta = (obj.metadata as Record<string, unknown> | undefined) ?? {};
        const uid =
          (typeof obj.client_reference_id === 'string' && SAFE_ID_RE.test(obj.client_reference_id)
            ? obj.client_reference_id
            : null) ||
          (typeof meta.uid === 'string' && SAFE_ID_RE.test(meta.uid) ? meta.uid : null);
        const paymentStatus = typeof obj.payment_status === 'string' ? obj.payment_status : '';
        if (uid && (paymentStatus === 'paid' || paymentStatus === 'no_payment_required' || obj.status === 'complete')) {
          await applyVerifiedBillingState({
            uid,
            plan: mapPlanFromMetadata(meta.plan),
            interval: mapIntervalFromMetadata(meta.interval),
            lifecycleState: 'CONVERTED_TO_PAID',
            billingStatus: 'active',
            customerId: typeof obj.customer === 'string' ? obj.customer : null,
            subscriptionId: typeof obj.subscription === 'string' ? obj.subscription : null,
            actorUserId: 'stripe_webhook',
            actorRole: 'system',
            summary: `Stripe checkout completed (${eventId || 'evt'})`,
          });
        }
      } else if (
        eventType === 'customer.subscription.updated' ||
        eventType === 'customer.subscription.deleted'
      ) {
        const meta = (obj.metadata as Record<string, unknown> | undefined) ?? {};
        const customerId = typeof obj.customer === 'string' ? obj.customer : null;
        const uid =
          (typeof meta.uid === 'string' && SAFE_ID_RE.test(meta.uid) ? meta.uid : null) ||
          resolveUidForStripeCustomer(customerId);
        if (uid) {
          const subStatus = typeof obj.status === 'string' ? obj.status : '';
          const periodEndSec = Number(obj.current_period_end);
          const periodEndIso =
            Number.isFinite(periodEndSec) && periodEndSec > 0
              ? new Date(periodEndSec * 1000).toISOString()
              : null;
          const isCancelled =
            eventType === 'customer.subscription.deleted' ||
            subStatus === 'canceled' ||
            subStatus === 'unpaid' ||
            subStatus === 'incomplete_expired';
          await applyVerifiedBillingState({
            uid,
            plan: mapPlanFromMetadata(meta.plan),
            interval: mapIntervalFromMetadata(meta.interval),
            lifecycleState: isCancelled ? 'CANCELLED' : 'CONVERTED_TO_PAID',
            billingStatus: subStatus || (isCancelled ? 'cancelled' : 'active'),
            customerId,
            subscriptionId: typeof obj.id === 'string' ? obj.id : null,
            currentPeriodEndIso: periodEndIso,
            actorUserId: 'stripe_webhook',
            actorRole: 'system',
            summary: `Stripe subscription ${eventType} (${subStatus || 'synced'})`,
          });
        }
      } else if (eventType === 'invoice.payment_failed') {
        const customerId = typeof obj.customer === 'string' ? obj.customer : null;
        const uid = resolveUidForStripeCustomer(customerId);
        if (uid) {
          const existing = getVerifiedStripeRecord(uid);
          if (existing) {
            recordVerifiedStripeRecord({
              ...existing,
              billingStatus: 'past_due',
              updatedAtMs: Date.now(),
            });
            clearSubscriptionCache(uid);
          }
        }
      }

      await recordTrialAuditEvent(cfg, {
        eventType: 'webhook_received',
        targetUserId: 'webhook',
        actorUserId: 'provider',
        actorRole: 'system',
        summary: `Verified billing webhook ${eventType} from ${cfg.billingProviderName || 'stripe'}`,
      });
      res.json({ received: true });
    };

    app.post('/api/subscription/webhook', webhookRateLimit, handleBillingWebhook);
    app.post('/api/webhooks/stripe', webhookRateLimit, handleBillingWebhook);

    // 8. Admin: Extend Student Trial Securely
    app.post(
      '/api/admin/trial/extend',
      adminRateLimit,
      requireAdminAuth,
      async (req: TrialAuthenticatedRequest, res: Response) => {
        if (!req.authUser || !req.authToken) {
          res.status(401).json({ error: 'Authentication required.' });
          return;
        }
        const body = (req.body || {}) as {
          targetUserId?: unknown;
          extraHours?: unknown;
          reason?: unknown;
        };
        const targetUid = typeof body.targetUserId === 'string' ? body.targetUserId.trim() : '';
        const extraHours = Number(body.extraHours);
        const reason = typeof body.reason === 'string' ? body.reason.trim().slice(0, 160) : 'Admin goodwill extension';

        if (!SAFE_ID_RE.test(targetUid)) {
          res.status(400).json({ error: 'Valid targetUserId is required.' });
          return;
        }
        if (!Number.isFinite(extraHours) || extraHours < 1 || extraHours > 720) {
          res.status(400).json({ error: 'extraHours must be between 1 and 720 (30 days).' });
          return;
        }

        const fetched = await fetchUserSubscriptionDoc(cfg, targetUid, req.authToken);
        if (fetched.status !== 'ok') {
          res.status(fetched.status === 'not_found' ? 404 : 502).json({
            error: fetched.status === 'not_found' ? 'Target user profile not found.' : 'Unable to read target user profile.',
          });
          return;
        }

        const nowMs = cfg.isIsolatedTestMode() && cfg.getTestHooks()?.nowMs
          ? cfg.getTestHooks()!.nowMs!()
          : Date.now();
        const existingExpiry = computeEffectiveTrialExpiryMs(fetched.doc);
        const baseMs = Math.max(nowMs, existingExpiry ?? nowMs);
        const roundedHours = Math.round(extraHours);
        const newExpiresAtMs = baseMs + roundedHours * 60 * 60 * 1000;
        const nextExtCount = (fetched.doc.trialExtensionCount || 0) + 1;

        const commit = await commitUserSubscriptionPatch(cfg, targetUid, req.authToken, {
          scalarFields: {
            trialStatus: 'active',
            subscriptionStatus: 'trial',
            hasUsedTrial: true,
            trialExtensionCount: nextExtCount,
            trialLastExtendedBy: req.authUser.uid,
            subscriptionLifecycle: 'ADMIN_EXTENDED',
          },
          timestampFields: {
            trialExpiresAt: newExpiresAtMs,
            trialLastExtendedAt: nowMs,
            ...(fetched.doc.trialStartedAtMs === null ? { trialStartedAt: nowMs } : {}),
          },
          useServerTimestampFields: ['updatedAt'],
          expectedUpdateTime: fetched.doc.updateTime,
        });

        if (!commit.ok) {
          res.status(commit.conflict ? 409 : 502).json({ error: commit.error || 'Could not extend trial.' });
          return;
        }

        clearSubscriptionCache(targetUid);
        const audit = await recordTrialAuditEvent(cfg, {
          eventType: 'trial_extended',
          targetUserId: targetUid,
          actorUserId: req.authUser.uid,
          actorRole: 'admin',
          summary: `Extended trial by ${roundedHours}h (${reason})`,
          metadata: { extraHours: roundedHours, extensionCount: nextExtCount, newExpiresAtMs },
          idToken: req.authToken,
          persist: true,
        });

        const updatedDoc = commit.doc ?? {
          ...fetched.doc,
          trialStatus: 'active' as const,
          subscriptionStatus: 'trial' as const,
          hasUsedTrial: true,
          trialStartedAtMs: fetched.doc.trialStartedAtMs ?? nowMs,
          trialExpiresAtMs: newExpiresAtMs,
          trialExtensionCount: nextExtCount,
          trialLastExtendedAtMs: nowMs,
          trialLastExtendedBy: req.authUser.uid,
          subscriptionLifecycle: 'ADMIN_EXTENDED' as const,
        };

        res.json({
          ok: true,
          trial: buildSnapshotFromDoc(updatedDoc, updatedDoc.role, nowMs),
          audit,
        });
      }
    );

    // 9. Admin: Grant Paid Plan or Suspend / Revert Access
    app.post(
      '/api/admin/trial/subscription',
      adminRateLimit,
      requireAdminAuth,
      async (req: TrialAuthenticatedRequest, res: Response) => {
        if (!req.authUser || !req.authToken) {
          res.status(401).json({ error: 'Authentication required.' });
          return;
        }
        const body = (req.body || {}) as {
          targetUserId?: unknown;
          plan?: unknown;
          action?: unknown;
        };
        const targetUid = typeof body.targetUserId === 'string' ? body.targetUserId.trim() : '';
        if (!SAFE_ID_RE.test(targetUid)) {
          res.status(400).json({ error: 'Valid targetUserId is required.' });
          return;
        }
        const action =
          body.action === 'grant_paid' || body.action === 'suspend' || body.action === 'cancel'
            ? body.action
            : null;
        if (!action) {
          res.status(400).json({ error: 'action must be grant_paid, suspend, or cancel.' });
          return;
        }
        const plan = body.plan === 'cohort' ? 'cohort' : 'pro';

        const fetched = await fetchUserSubscriptionDoc(cfg, targetUid, req.authToken);
        if (fetched.status !== 'ok') {
          res.status(fetched.status === 'not_found' ? 404 : 502).json({
            error: fetched.status === 'not_found' ? 'Target user profile not found.' : 'Unable to read target user profile.',
          });
          return;
        }
        const nowMs = cfg.isIsolatedTestMode() && cfg.getTestHooks()?.nowMs
          ? cfg.getTestHooks()!.nowMs!()
          : Date.now();

        const isPaidAction = action === 'grant_paid';
        const isCancel = action === 'cancel';
        const commit = await commitUserSubscriptionPatch(cfg, targetUid, req.authToken, {
          scalarFields: {
            subscriptionPlan: isPaidAction ? plan : 'free',
            subscriptionStatus: isPaidAction ? 'active' : 'expired',
            trialStatus: isPaidAction ? fetched.doc.trialStatus : 'expired',
            subscriptionLifecycle: isPaidAction
              ? 'CONVERTED_TO_PAID'
              : isCancel
                ? 'CANCELLED'
                : 'EXPIRED',
            billingStatus: isPaidAction ? 'active' : isCancel ? 'cancelled' : 'suspended',
          },
          timestampFields: isPaidAction ? { subscriptionConvertedAt: nowMs } : {},
          useServerTimestampFields: ['updatedAt'],
          expectedUpdateTime: fetched.doc.updateTime,
        });

        if (!commit.ok) {
          res.status(commit.conflict ? 409 : 502).json({ error: commit.error || 'Could not update subscription.' });
          return;
        }

        clearSubscriptionCache(targetUid);
        const audit = await recordTrialAuditEvent(cfg, {
          eventType: isPaidAction
            ? 'subscription_converted'
            : isCancel
              ? 'subscription_cancelled'
              : 'subscription_suspended',
          targetUserId: targetUid,
          actorUserId: req.authUser.uid,
          actorRole: 'admin',
          summary: isPaidAction
            ? `Admin granted ${plan} paid subscription`
            : isCancel
              ? 'Admin cancelled subscription access'
              : 'Admin suspended subscription access',
          metadata: { action, plan: isPaidAction ? plan : 'free' },
          idToken: req.authToken,
          persist: true,
        });

        const updatedDoc = commit.doc ?? {
          ...fetched.doc,
          subscriptionPlan: (isPaidAction ? plan : 'free') as 'free' | 'pro' | 'cohort',
          subscriptionStatus: (isPaidAction ? 'active' : 'expired') as 'active' | 'expired',
          trialStatus: isPaidAction ? fetched.doc.trialStatus : ('expired' as const),
          subscriptionLifecycle: (isPaidAction ? 'CONVERTED_TO_PAID' : isCancel ? 'CANCELLED' : 'EXPIRED') as
            | 'CONVERTED_TO_PAID'
            | 'CANCELLED'
            | 'EXPIRED',
          subscriptionConvertedAtMs: isPaidAction ? nowMs : fetched.doc.subscriptionConvertedAtMs,
        };

        res.json({
          ok: true,
          trial: buildSnapshotFromDoc(updatedDoc, updatedDoc.role, nowMs),
          audit,
        });
      }
    );

    // 10. Admin: Funnel Analytics & Audit Events
    app.get(
      '/api/admin/trial/analytics',
      adminRateLimit,
      requireAdminAuth,
      async (req: TrialAuthenticatedRequest, res: Response) => {
        if (!req.authToken) {
          res.status(401).json({ error: 'Authentication required.' });
          return;
        }
        const nowMs = cfg.isIsolatedTestMode() && cfg.getTestHooks()?.nowMs
          ? cfg.getTestHooks()!.nowMs!()
          : Date.now();
        const docs = await listUsersSubscriptionDocs(cfg, req.authToken, 200);
        const analytics = computeTrialAnalytics(docs, nowMs, TRIAL_DURATION_MS);
        res.setHeader('Cache-Control', 'no-store');
        res.json({
          ...analytics,
          recentEvents: getRecentTrialAuditEvents(40),
        });
      }
    );
  }

  return {
    resolveState,
    registerRoutes,
    resetForTests,
    recordTrialAuditEvent: (input: Parameters<typeof recordTrialAuditEvent>[1]) =>
      recordTrialAuditEvent(cfg, input),
    clearSubscriptionCache,
    isBillingConfigured: () => isBillingConfigured(cfg),
  };
}
