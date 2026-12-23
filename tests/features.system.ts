import assert from 'node:assert/strict';
import { createHmac } from 'node:crypto';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import type { AddressInfo } from 'node:net';

process.env.NODE_ENV = 'test';
process.env.FLUENTRA_ISOLATED_TEST = '1';
process.env.FLUENTRA_NO_AUTOSTART = '1';

import {
  clearStripeRuntimeStateForTests,
  computePlanPricingCents,
  getVerifiedStripeRecord,
  markWebhookEventIfNew,
  validateCheckoutRequest,
  verifyBillingWebhookSignature,
} from '../server/trial/billingService.ts';
import type { RawUserSubscriptionDoc, TrialRuntimeConfig } from '../server/trial/types.ts';
import { buildScorecardPdfBytes } from '../src/lib/scorecardPdf.ts';
import { buildGuidedDailyRoutine } from '../src/lib/dailyRoutineEngine.ts';
import type { ScorecardRecord, UserProfile } from '../src/types/fluentra.ts';

function makeSyntheticJwt(uid: string, email: string, projectId: string): string {
  const nowSec = Math.floor(Date.now() / 1000);
  const header = Buffer.from(JSON.stringify({ alg: 'RS256', typ: 'JWT' })).toString('base64url');
  const payload = Buffer.from(
    JSON.stringify({
      iss: `https://securetoken.google.com/${projectId}`,
      aud: projectId,
      sub: uid,
      uid,
      email,
      email_verified: true,
      iat: nowSec - 60,
      exp: nowSec + 3600,
    })
  ).toString('base64url');
  return `${header}.${payload}.synthetic_sig_features_suite`;
}

function makeBaseDoc(uid: string, overrides?: Partial<RawUserSubscriptionDoc>): RawUserSubscriptionDoc {
  return {
    uid,
    role: 'student',
    subscriptionPlan: 'free',
    trialStatus: 'active',
    subscriptionStatus: 'trial',
    hasUsedTrial: true,
    trialStartedAtMs: Date.UTC(2026, 5, 1, 10, 0, 0),
    trialExpiresAtMs: Date.UTC(2026, 5, 4, 10, 0, 0),
    trialActivationSource: 'auth_login',
    trialExtensionCount: 0,
    trialLastExtendedAtMs: null,
    trialLastExtendedBy: null,
    subscriptionConvertedAtMs: null,
    billingProvider: null,
    billingStatus: null,
    subscriptionLifecycle: 'ACTIVE',
    updateTime: 'v1',
    ...overrides,
  };
}

function signStripeWebhook(secret: string, rawBody: string, timestampSec: number): string {
  const sig = createHmac('sha256', secret).update(`${timestampSec}.${rawBody}`, 'utf8').digest('hex');
  return `t=${timestampSec},v1=${sig}`;
}

async function runSuite() {
  let passed = 0;
  const pass = (name: string) => {
    passed += 1;
    console.log(`  PASS [${String(passed).padStart(2, '0')}] ${name}`);
  };

  console.log('\n=== FLUENTRA BILLING, PDF SCORECARDS & DAILY ROUTINE TEST SUITE ===\n');

  const prevStripeKey = process.env.STRIPE_SECRET_KEY;
  const prevStripeWebhook = process.env.STRIPE_WEBHOOK_SECRET;
  const prevBillingWebhook = process.env.BILLING_WEBHOOK_SECRET;

  delete process.env.STRIPE_SECRET_KEY;
  delete process.env.STRIPE_WEBHOOK_SECRET;
  delete process.env.BILLING_WEBHOOK_SECRET;
  clearStripeRuntimeStateForTests();

  const webhookSecret = 'whsec_test_fluentra_feature_secret_123456';

  // 1. Billing checkout request & pricing helpers
  {
    assert.deepEqual(validateCheckoutRequest({ plan: 'pro', interval: 'monthly' }), {
      plan: 'pro',
      interval: 'monthly',
    });
    assert.deepEqual(validateCheckoutRequest({ plan: 'cohort', interval: 'annual' }), {
      plan: 'cohort',
      interval: 'annual',
    });
    assert.equal(validateCheckoutRequest({ plan: 'enterprise', interval: 'monthly' }), null);
    assert.equal(computePlanPricingCents('pro', 'monthly', 19, 49), 1900);
    assert.equal(computePlanPricingCents('pro', 'annual', 19, 49), Math.round(19 * 0.8) * 12 * 100);
    assert.equal(computePlanPricingCents('cohort', 'monthly', 19, 59), 5900);
    pass('Checkout validation and monthly/annual pricing math');
  }

  // 2. Stripe-Signature verification unit checks (valid, tampered, expired timestamp, replay)
  {
    const prodLikeCfg: TrialRuntimeConfig = {
      firebaseProjectId: 'fluentra-457a1',
      firebaseDatabaseId: '(default)',
      billingWebhookSecret: webhookSecret,
      billingProviderName: 'stripe',
      appUrl: 'https://fluentra.app',
      isIsolatedTestMode: () => false,
      getTestHooks: () => null,
      resolveRole: async () => 'student',
    };
    const body = JSON.stringify({ id: 'evt_unit_1', type: 'checkout.session.completed' });
    const nowSec = Math.floor(Date.now() / 1000);
    const validSig = signStripeWebhook(webhookSecret, body, nowSec);
    assert.equal(verifyBillingWebhookSignature(prodLikeCfg, body, validSig).valid, true);

    const tampered = signStripeWebhook(webhookSecret, body.replace('evt_unit_1', 'evt_tamper'), nowSec);
    assert.equal(verifyBillingWebhookSignature(prodLikeCfg, body, tampered).valid, false);

    const expiredSig = signStripeWebhook(webhookSecret, body, nowSec - 420);
    const expCheck = verifyBillingWebhookSignature(prodLikeCfg, body, expiredSig);
    assert.equal(expCheck.valid, false);
    assert.equal(expCheck.reason, 'SIGNATURE_TIMESTAMP_EXPIRED');

    assert.equal(markWebhookEventIfNew('evt_dedup_1'), true);
    assert.equal(markWebhookEventIfNew('evt_dedup_1'), false);
    pass('Stripe-Signature verification rejects tampering, stale timestamps, and duplicate events');
  }

  // 3. HTTP Billing & Webhook lifecycle tests against Express server
  const projectConfig = JSON.parse(
    readFileSync(path.resolve(process.cwd(), 'firebase-applet-config.json'), 'utf8')
  ) as { projectId: string };
  const projectId = projectConfig.projectId || 'fluentra-457a1';

  const store = new Map<string, RawUserSubscriptionDoc>();
  store.set('student_pay', makeBaseDoc('student_pay'));
  const PAY_TOKEN = makeSyntheticJwt('student_pay', 'pay@test.local', projectId);

  const { createFluentraHttpServer, resetSecurityStateForTests } = await import('../server.ts');

  const { httpServer } = createFluentraHttpServer({
    verifyToken: (tok) =>
      tok === PAY_TOKEN ? { uid: 'student_pay', email: 'pay@test.local', emailVerified: true } : null,
    resolveRole: () => 'student',
    getDailySpeakingLimitSeconds: () => 900,
    trialSystem: {
      nowMs: () => Date.UTC(2026, 5, 2, 12, 0, 0),
      getUserDoc: async (uid) => (store.get(uid) ? { ...store.get(uid)! } : null),
      patchUserDoc: async (uid, patch) => {
        const cur = store.get(uid);
        if (!cur) return { ok: false, error: 'not_found' };
        const next = { ...cur, ...patch, updateTime: `v_${Date.now()}` };
        store.set(uid, next);
        return { ok: true, doc: { ...next } };
      },
    },
  });

  await new Promise<void>((resolve) => httpServer.listen(0, '127.0.0.1', resolve));
  const port = (httpServer.address() as AddressInfo).port;
  const baseUrl = `http://127.0.0.1:${port}`;
  resetSecurityStateForTests();

  let ipSeq = 1;
  const getCsrf = async (ip: string) => {
    const r = await fetch(`${baseUrl}/api/csrf-token`, {
      headers: { Origin: baseUrl, 'X-Fluentra-Test-Ip': ip },
    });
    const d = (await r.json()) as { token: string };
    return d.token;
  };

  try {
    // 3a. Billing capabilities when STRIPE_SECRET_KEY unset
    {
      const r = await fetch(`${baseUrl}/api/subscription/billing-capabilities`, {
        headers: {
          Origin: baseUrl,
          Authorization: `Bearer ${PAY_TOKEN}`,
          'X-Fluentra-Test-Ip': `198.51.120.${ipSeq++}`,
        },
      });
      assert.equal(r.status, 200);
      const d = (await r.json()) as Record<string, unknown>;
      assert.equal(d.checkoutEnabled, false);
      assert.equal(d.portalEnabled, false);
      assert.equal(d.provider, 'manual');
      pass('Billing capabilities accurately report manual fallback when Stripe keys are absent');
    }

    // 3b. Checkout & verify-session fail closed cleanly when Stripe is unconfigured
    {
      const ip = `198.51.120.${ipSeq++}`;
      const csrf = await getCsrf(ip);
      const badBodyRes = await fetch(`${baseUrl}/api/subscription/checkout`, {
        method: 'POST',
        headers: {
          Origin: baseUrl,
          Authorization: `Bearer ${PAY_TOKEN}`,
          'Content-Type': 'application/json',
          'X-Requested-With': 'Fluentra',
          'X-CSRF-Token': csrf,
          'X-Fluentra-Test-Ip': ip,
        },
        body: JSON.stringify({ plan: 'invalid_plan' }),
      });
      assert.equal(badBodyRes.status, 400);

      const ip2 = `198.51.120.${ipSeq++}`;
      const csrf2 = await getCsrf(ip2);
      const unconfRes = await fetch(`${baseUrl}/api/subscription/checkout`, {
        method: 'POST',
        headers: {
          Origin: baseUrl,
          Authorization: `Bearer ${PAY_TOKEN}`,
          'Content-Type': 'application/json',
          'X-Requested-With': 'Fluentra',
          'X-CSRF-Token': csrf2,
          'X-Fluentra-Test-Ip': ip2,
        },
        body: JSON.stringify({ plan: 'pro', interval: 'monthly' }),
      });
      assert.equal(unconfRes.status, 503);

      const ip3 = `198.51.120.${ipSeq++}`;
      const csrf3 = await getCsrf(ip3);
      const verifyUnconf = await fetch(`${baseUrl}/api/subscription/verify-session`, {
        method: 'POST',
        headers: {
          Origin: baseUrl,
          Authorization: `Bearer ${PAY_TOKEN}`,
          'Content-Type': 'application/json',
          'X-Requested-With': 'Fluentra',
          'X-CSRF-Token': csrf3,
          'X-Fluentra-Test-Ip': ip3,
        },
        body: JSON.stringify({ sessionId: 'cs_test_1234567890' }),
      });
      assert.equal(verifyUnconf.status, 503);

      // Configured Stripe secret validates invalid session ID format with 400
      process.env.STRIPE_SECRET_KEY = 'sk_test_mock_configured_key_value_123';
      const ip4 = `198.51.120.${ipSeq++}`;
      const csrf4 = await getCsrf(ip4);
      const badSess = await fetch(`${baseUrl}/api/subscription/verify-session`, {
        method: 'POST',
        headers: {
          Origin: baseUrl,
          Authorization: `Bearer ${PAY_TOKEN}`,
          'Content-Type': 'application/json',
          'X-Requested-With': 'Fluentra',
          'X-CSRF-Token': csrf4,
          'X-Fluentra-Test-Ip': ip4,
        },
        body: JSON.stringify({ sessionId: 'not_a_stripe_session' }),
      });
      assert.equal(badSess.status, 400);
      delete process.env.STRIPE_SECRET_KEY;
      pass('Checkout, verify-session, and portal validation & fail-closed checks');
    }

    // 3c. /api/webhooks/stripe checkout.session.completed & customer.subscription.deleted
    {
      process.env.STRIPE_WEBHOOK_SECRET = webhookSecret;

      const completedPayload = JSON.stringify({
        id: 'evt_checkout_complete_01',
        type: 'checkout.session.completed',
        data: {
          object: {
            client_reference_id: 'student_pay',
            payment_status: 'paid',
            status: 'complete',
            customer: 'cus_fluentra_999',
            subscription: 'sub_fluentra_888',
            metadata: { uid: 'student_pay', plan: 'pro', interval: 'annual' },
          },
        },
      });
      const nowSec = Math.floor(Date.now() / 1000);
      const badSigRes = await fetch(`${baseUrl}/api/webhooks/stripe`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'stripe-signature': `t=${nowSec},v1=${'0'.repeat(64)}`,
          'X-Fluentra-Test-Ip': `198.51.120.${ipSeq++}`,
        },
        body: completedPayload,
      });
      assert.equal(badSigRes.status, 401);

      const goodSigRes = await fetch(`${baseUrl}/api/webhooks/stripe`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'stripe-signature': signStripeWebhook(webhookSecret, completedPayload, nowSec),
          'X-Fluentra-Test-Ip': `198.51.120.${ipSeq++}`,
        },
        body: completedPayload,
      });
      assert.equal(goodSigRes.status, 200);
      const verifiedRec = getVerifiedStripeRecord('student_pay');
      assert.ok(verifiedRec);
      assert.equal(verifiedRec.plan, 'pro');
      assert.equal(verifiedRec.lifecycleState, 'CONVERTED_TO_PAID');
      assert.equal(verifiedRec.customerId, 'cus_fluentra_999');

      // Confirm /api/subscription/status immediately reflects paid conversion
      const statusRes = await fetch(`${baseUrl}/api/subscription/status?fresh=1`, {
        headers: {
          Origin: baseUrl,
          Authorization: `Bearer ${PAY_TOKEN}`,
          'X-Fluentra-Test-Ip': `198.51.120.${ipSeq++}`,
        },
      });
      assert.equal(statusRes.status, 200);
      const statusJson = (await statusRes.json()) as Record<string, any>;
      assert.equal(statusJson.lifecycleState, 'CONVERTED_TO_PAID');
      assert.equal(statusJson.legacyPlan, 'pro');
      assert.equal(statusJson.billing.customerId, 'cus_fluentra_999');

      // Duplicate event ID is ignored safely
      const dupRes = await fetch(`${baseUrl}/api/webhooks/stripe`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'stripe-signature': signStripeWebhook(webhookSecret, completedPayload, nowSec),
          'X-Fluentra-Test-Ip': `198.51.120.${ipSeq++}`,
        },
        body: completedPayload,
      });
      assert.equal(dupRes.status, 200);
      const dupJson = (await dupRes.json()) as { duplicate?: boolean };
      assert.equal(dupJson.duplicate, true);

      // Subscription cancellation revokes paid access immediately
      const cancelPayload = JSON.stringify({
        id: 'evt_sub_deleted_01',
        type: 'customer.subscription.deleted',
        data: {
          object: {
            id: 'sub_fluentra_888',
            customer: 'cus_fluentra_999',
            status: 'canceled',
            metadata: { plan: 'pro', interval: 'annual' },
          },
        },
      });
      const cancelRes = await fetch(`${baseUrl}/api/webhooks/stripe`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'stripe-signature': signStripeWebhook(webhookSecret, cancelPayload, nowSec),
          'X-Fluentra-Test-Ip': `198.51.120.${ipSeq++}`,
        },
        body: cancelPayload,
      });
      assert.equal(cancelRes.status, 200);

      const postCancelStatus = await fetch(`${baseUrl}/api/subscription/status?fresh=1`, {
        headers: {
          Origin: baseUrl,
          Authorization: `Bearer ${PAY_TOKEN}`,
          'X-Fluentra-Test-Ip': `198.51.120.${ipSeq++}`,
        },
      });
      const postCancelJson = (await postCancelStatus.json()) as Record<string, any>;
      assert.equal(postCancelJson.lifecycleState, 'CANCELLED');
      assert.equal(postCancelJson.access.hasPremiumAccess, false);
      pass('Live Stripe webhook events convert and cancel subscription status end-to-end');
    }
  } finally {
    await new Promise<void>((resolve) => httpServer.close(() => resolve()));
    if (prevStripeKey !== undefined) process.env.STRIPE_SECRET_KEY = prevStripeKey;
    else delete process.env.STRIPE_SECRET_KEY;
    if (prevStripeWebhook !== undefined) process.env.STRIPE_WEBHOOK_SECRET = prevStripeWebhook;
    else delete process.env.STRIPE_WEBHOOK_SECRET;
    if (prevBillingWebhook !== undefined) process.env.BILLING_WEBHOOK_SECRET = prevBillingWebhook;
    else delete process.env.BILLING_WEBHOOK_SECRET;
    clearStripeRuntimeStateForTests();
  }

  // 4. Pure-TypeScript PDF Scorecard Generator
  {
    const sampleScorecard: ScorecardRecord = {
      id: 'sc_test_scorecard_1234567890',
      ownerUid: 'student_pay',
      studentDisplayName: 'Nadia Al-Mansoor — Cohort',
      cefrLevel: 'B2',
      sessionType: 'ielts_speaking',
      title: 'Part 2 & 3 Urban Sustainability Evaluation',
      overallScoreLabel: 'Band 7.5',
      overallScoreNumeric: 83,
      durationSeconds: 740,
      xpEarned: 165,
      metrics: [
        { label: 'Fluency & Coherence', value: 84, maxValue: 100, displayValue: '7.5' },
        { label: 'Lexical Resource', value: 80, maxValue: 100, displayValue: '7.0' },
        { label: 'Grammatical Range', value: 78, maxValue: 100, displayValue: '7.0' },
        { label: 'Pronunciation', value: 86, maxValue: 100, displayValue: '8.0' },
      ],
      summaryText:
        'Strong natural linking phrases across Part 2 cue card delivery with clear consonant endings. Tighten subject-verb agreement in hypothetical conditionals.',
      strengths: ['Smooth signposting across Part 3', 'Natural idiomatic collocations'],
      focusAreas: ['Third conditional consistency', 'Avoid repeating "basically"'],
      corrections: Array.from({ length: 7 }, (_, i) => ({
        original: `Example ${i + 1}: If city invest more in bike lanes, commuters was happier.`,
        corrected: `If the city invested more in bike lanes, commuters would be happier.`,
        explanation: 'Use past simple in the if-clause and would + base verb in the main clause.',
      })),
      isPublic: false,
      createdAtIso: '2026-06-02T12:00:00.000Z',
    };

    const bytes = buildScorecardPdfBytes(sampleScorecard);
    const pdfText = Buffer.from(bytes).toString('latin1');
    assert.ok(pdfText.startsWith('%PDF-1.4\n'), 'PDF must start with %PDF-1.4 header');
    assert.ok(pdfText.trimEnd().endsWith('%%EOF'), 'PDF must end with %%EOF marker');
    assert.ok(pdfText.includes('Nadia Al-Mansoor - Cohort'), 'PDF renders sanitized student display name');
    assert.ok(pdfText.includes('Band 7.5'), 'PDF includes overall score label');
    assert.ok(pdfText.includes('Fluency & Coherence'), 'PDF includes rubric metric label');
    assert.ok(pdfText.includes('/Type /Pages /Kids [5 0 R 6 0 R] /Count 2'), 'PDF paginates long scorecards cleanly across 2 pages');

    // Verify every xref byte offset resolves accurately to `<n> 0 obj`
    const xrefMatch = pdfText.match(/xref\n0 (\d+)\n([\s\S]+?)\ntrailer/);
    assert.ok(xrefMatch, 'PDF xref table exists');
    const lines = xrefMatch[2].split('\n').slice(1);
    for (let i = 0; i < lines.length; i++) {
      const offset = Number(lines[i].slice(0, 10));
      const slice = Buffer.from(bytes).subarray(offset, offset + 12).toString('latin1');
      assert.ok(slice.startsWith(`${i + 1} 0 obj`), `Object ${i + 1} offset must align exactly (${slice})`);
    }
    pass('Pure-TS PDF scorecard builder generates multi-page PDF 1.4 with exact xref byte offsets');
  }

  // 5. Guided Daily Routine Engine
  {
    const baseProfile: UserProfile = {
      uid: 'u_routine_1',
      displayName: 'Alex',
      email: 'alex@test.local',
      role: 'student',
      cefrLevel: 'B1',
      dailyGoalMinutes: 30,
      xp: 450,
      streakDays: 4,
      subscriptionPlan: 'free',
    };

    const untestedRoutine = buildGuidedDailyRoutine({
      profile: baseProfile,
      activities: [],
      lessonProgress: [],
      todayDate: '2026-06-02',
    });
    assert.equal(untestedRoutine.hasRecordedScores, false);
    assert.equal(untestedRoutine.steps.length, 3);
    assert.equal(untestedRoutine.steps.reduce((acc, s) => acc + s.estimatedMinutes, 0), 30);
    assert.equal(untestedRoutine.completedMinutesToday, 0);
    assert.equal(untestedRoutine.nextStep?.phaseLabel, 'Warm-up');

    const skilledProfile: UserProfile = {
      ...baseProfile,
      grammarAccuracy: 44,
      pronunciationScore: 82,
      fluencyScore: 79,
      vocabularyScore: 85,
      comprehensionScore: 80,
      readingScore: 84,
      writingScore: 76,
      speakingSecondsToday: 480, // 8 min today
      speakingMinutesDate: '2026-06-02',
    };
    const activeRoutine = buildGuidedDailyRoutine({
      profile: skilledProfile,
      activities: [
        {
          id: 'a1',
          userId: 'u_routine_1',
          type: 'lesson',
          title: 'Grammar Fix',
          xpEarned: 40,
          createdAt: '2026-06-02T09:15:00.000Z',
        },
      ],
      lessonProgress: [],
      todayDate: '2026-06-02',
    });
    assert.equal(activeRoutine.hasRecordedScores, true);
    assert.equal(activeRoutine.weakestSkillKey, 'grammar');
    assert.equal(activeRoutine.weakestSkillLabel, 'Grammar');
    assert.equal(activeRoutine.weakestSkillScore, 44);
    assert.equal(activeRoutine.steps[0].done, true); // Warm-up lesson done
    assert.equal(activeRoutine.steps[1].done, true); // Core Practice speaking >= 2m done
    assert.equal(activeRoutine.steps[2].done, false); // Lock It In pending
    assert.equal(activeRoutine.nextStep?.phaseLabel, 'Lock It In');
    assert.equal(activeRoutine.completedMinutesToday, 16);
    pass('Guided daily routine calibrates weakest skill, tracks today minutes, and advances phases');
  }

  console.log(`\nALL ${passed} FEATURE SYSTEM CHECKS PASSED.\n`);
}

runSuite().catch((err) => {
  console.error('Feature test suite failed:', err);
  process.exit(1);
});
