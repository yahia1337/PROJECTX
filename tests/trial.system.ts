import assert from 'node:assert/strict';
import { createHmac } from 'node:crypto';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import type { AddressInfo } from 'node:net';

// Must be set before importing server.ts
process.env.NODE_ENV = 'test';
process.env.FLUENTRA_ISOLATED_TEST = '1';
process.env.FLUENTRA_NO_AUTOSTART = '1';

import {
  isBillingConfigured,
  verifyBillingWebhookSignature,
} from '../server/trial/billingService.ts';
import { resolveEntitlements } from '../server/trial/entitlementService.ts';
import { computeTrialAnalytics } from '../server/trial/trialAuditService.ts';
import { evaluateTrialEligibility } from '../server/trial/trialEligibilityService.ts';
import {
  computeEffectiveTrialExpiryMs,
  TRIAL_DURATION_MS,
} from '../server/trial/trialExpirationService.ts';
import { buildSnapshotFromDoc } from '../server/trial/subscriptionService.ts';
import type { RawUserSubscriptionDoc, TrialRuntimeConfig } from '../server/trial/types.ts';

function makeSyntheticJwt(uid: string, email: string, projectId: string, emailVerified = true): string {
  const nowSec = Math.floor(Date.now() / 1000);
  const header = Buffer.from(JSON.stringify({ alg: 'RS256', typ: 'JWT' })).toString('base64url');
  const payload = Buffer.from(
    JSON.stringify({
      iss: `https://securetoken.google.com/${projectId}`,
      aud: projectId,
      sub: uid,
      uid,
      email,
      email_verified: emailVerified,
      iat: nowSec - 60,
      exp: nowSec + 3600,
    })
  ).toString('base64url');
  return `${header}.${payload}.synthetic_sig_trial_suite`;
}

function makeBaseDoc(uid: string, overrides?: Partial<RawUserSubscriptionDoc>): RawUserSubscriptionDoc {
  return {
    uid,
    role: 'student',
    subscriptionPlan: 'free',
    trialStatus: 'not_started',
    subscriptionStatus: 'trial',
    hasUsedTrial: false,
    trialStartedAtMs: null,
    trialExpiresAtMs: null,
    trialActivationSource: null,
    trialExtensionCount: 0,
    trialLastExtendedAtMs: null,
    trialLastExtendedBy: null,
    subscriptionConvertedAtMs: null,
    billingProvider: null,
    billingStatus: null,
    subscriptionLifecycle: null,
    updateTime: 'v1',
    ...overrides,
  };
}

async function runSuite() {
  const results: Array<{ id: number; name: string; status: 'PASS' }> = [];
  const pass = (id: number, name: string) => {
    results.push({ id, name, status: 'PASS' });
    console.log(`  PASS [${id.toString().padStart(2, '0')}] ${name}`);
  };

  console.log('\n=== FLUENTRA 3-DAY FREE TRIAL SYSTEM TEST SUITE ===\n');

  const projectConfig = JSON.parse(
    readFileSync(path.resolve(process.cwd(), 'firebase-applet-config.json'), 'utf8')
  ) as { projectId: string };
  const projectId = projectConfig.projectId || 'fluentra-457a1';

  let simulatedNowMs = Date.UTC(2026, 5, 1, 12, 0, 0);
  const store = new Map<string, RawUserSubscriptionDoc>();
  let versionSeq = 1;

  store.set('student_new', makeBaseDoc('student_new'));
  store.set('student_concurrent', makeBaseDoc('student_concurrent'));
  store.set('student_tampered', makeBaseDoc('student_tampered', {
    trialStatus: 'active',
    hasUsedTrial: true,
    trialStartedAtMs: simulatedNowMs - 80 * 3600 * 1000,
    // Tampered far-future expiry without any admin extension
    trialExpiresAtMs: simulatedNowMs + 999 * 3600 * 1000,
  }));
  store.set('student_expired_api', makeBaseDoc('student_expired_api', {
    trialStatus: 'active',
    hasUsedTrial: true,
    trialStartedAtMs: simulatedNowMs - 73 * 3600 * 1000,
    trialExpiresAtMs: simulatedNowMs - 3600 * 1000,
  }));
  store.set('admin_user', makeBaseDoc('admin_user', { role: 'admin', subscriptionPlan: 'free' }));
  store.set('teacher_user', makeBaseDoc('teacher_user', { role: 'teacher', subscriptionPlan: 'free' }));

  const STUDENT_NEW_TOKEN = makeSyntheticJwt('student_new', 'new@test.local', projectId);
  const CONCURRENT_TOKEN = makeSyntheticJwt('student_concurrent', 'conc@test.local', projectId);
  const TAMPERED_TOKEN = makeSyntheticJwt('student_tampered', 'tamp@test.local', projectId);
  const EXPIRED_TOKEN = makeSyntheticJwt('student_expired_api', 'exp@test.local', projectId);
  const ADMIN_TOKEN = makeSyntheticJwt('admin_user', 'guys26166@gmail.com', projectId);
  const TEACHER_TOKEN = makeSyntheticJwt('teacher_user', 'teach@test.local', projectId);

  const tokenDir = new Map([
    [STUDENT_NEW_TOKEN, { uid: 'student_new', email: 'new@test.local', emailVerified: true }],
    [CONCURRENT_TOKEN, { uid: 'student_concurrent', email: 'conc@test.local', emailVerified: true }],
    [TAMPERED_TOKEN, { uid: 'student_tampered', email: 'tamp@test.local', emailVerified: true }],
    [EXPIRED_TOKEN, { uid: 'student_expired_api', email: 'exp@test.local', emailVerified: true }],
    [ADMIN_TOKEN, { uid: 'admin_user', email: 'guys26166@gmail.com', emailVerified: true }],
    [TEACHER_TOKEN, { uid: 'teacher_user', email: 'teach@test.local', emailVerified: true }],
  ]);

  const { createFluentraHttpServer, resetSecurityStateForTests } = await import('../server.ts');

  const { httpServer } = createFluentraHttpServer({
    verifyToken: (tok) => tokenDir.get(tok) ?? null,
    resolveRole: (user) => {
      if (user.uid === 'admin_user') return 'admin';
      if (user.uid === 'teacher_user') return 'teacher';
      return 'student';
    },
    getDailySpeakingLimitSeconds: () => 900,
    trialSystem: {
      nowMs: () => simulatedNowMs,
      getUserDoc: async (uid) => {
        const d = store.get(uid);
        return d ? { ...d } : null;
      },
      patchUserDoc: async (uid, patch, expectedUpdateTime) => {
        const cur = store.get(uid);
        if (!cur) return { ok: false, error: 'not_found' };
        if (expectedUpdateTime && cur.updateTime && cur.updateTime !== expectedUpdateTime) {
          return { ok: false, conflict: true, error: 'precondition_failed' };
        }
        versionSeq += 1;
        const next: RawUserSubscriptionDoc = {
          ...cur,
          ...patch,
          updateTime: `v${versionSeq}`,
        };
        store.set(uid, next);
        return { ok: true, doc: { ...next } };
      },
      listUsersForAnalytics: async () => Array.from(store.values()).map((d) => ({ ...d })),
    },
  });

  await new Promise<void>((resolve) => httpServer.listen(0, '127.0.0.1', resolve));
  const port = (httpServer.address() as AddressInfo).port;
  const baseUrl = `http://127.0.0.1:${port}`;
  resetSecurityStateForTests();

  let ipSeq = 1;
  const fetchCsrf = async (ip: string): Promise<string> => {
    const r = await fetch(`${baseUrl}/api/csrf-token`, {
      headers: { Origin: baseUrl, 'X-Fluentra-Test-Ip': ip },
    });
    assert.equal(r.status, 200);
    const d = (await r.json()) as { token: string };
    return d.token;
  };

  const apiFetch = async (
    route: string,
    token: string,
    opts?: { method?: string; body?: unknown; extraHeaders?: Record<string, string> }
  ) => {
    const method = opts?.method || 'GET';
    const ip = `198.51.101.${ipSeq++}`;
    const needsCsrf = method !== 'GET' && method !== 'HEAD' && !route.includes('/webhook');
    const csrfHeaders: Record<string, string> = needsCsrf
      ? {
          'X-Requested-With': 'Fluentra',
          'X-CSRF-Token': await fetchCsrf(ip),
        }
      : {};
    const res = await fetch(`${baseUrl}${route}`, {
      method,
      headers: {
        Origin: baseUrl,
        'X-Fluentra-Test-Ip': ip,
        ...csrfHeaders,
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
        ...(opts?.body !== undefined ? { 'Content-Type': 'application/json' } : {}),
        ...(opts?.extraHeaders || {}),
      },
      body: opts?.body !== undefined ? JSON.stringify(opts.body) : undefined,
    });
    const json = await res.json().catch(() => ({}));
    return { status: res.status, json: json as Record<string, any> };
  };

  try {
    // 1. New student starts in NOT_STARTED (trial does NOT begin on registration)
    const s1 = await apiFetch('/api/subscription/status', STUDENT_NEW_TOKEN);
    assert.equal(s1.status, 200);
    assert.equal(s1.json.lifecycleState, 'NOT_STARTED');
    assert.equal(s1.json.status, 'trial_not_started');
    assert.equal(s1.json.trial.activated, false);
    assert.equal(s1.json.trial.eligible, true);
    pass(1, 'New student initialized in NOT_STARTED without starting trial');

    // 2. Reading status does NOT activate the trial
    const s2 = await apiFetch('/api/trial/status?fresh=1', STUDENT_NEW_TOKEN);
    assert.equal(s2.status, 200);
    assert.equal(s2.json.trialStatus, 'not_started');
    assert.equal(store.get('student_new')?.hasUsedTrial, false);
    pass(2, 'Checking status/landing never prematurely activates trial');

    // 3. First real usage activates the trial once using server timestamps
    const act1 = await apiFetch('/api/trial/activate', STUDENT_NEW_TOKEN, {
      method: 'POST',
      body: { source: 'dashboard' },
    });
    assert.equal(act1.status, 200);
    assert.equal(act1.json.activatedNow, true);
    assert.equal(act1.json.trial.lifecycleState, 'ACTIVE');
    assert.equal(act1.json.trial.hasUsedTrial, true);
    const firstStartMs = act1.json.trial.trialStartedAtMs as number;
    const firstExpMs = act1.json.trial.trialExpiresAtMs as number;
    assert.ok(firstStartMs === simulatedNowMs, 'trialStartedAt should match server clock');
    assert.ok(firstExpMs > firstStartMs && firstExpMs <= firstStartMs + TRIAL_DURATION_MS);
    pass(3, 'First real usage activates 72h free trial with server timestamp');

    // 4. Full unrestricted access & entitlements during active trial
    assert.equal(act1.json.entitlements.tier, 'full');
    assert.equal(act1.json.entitlements.features.ai_coach_live, true);
    assert.equal(act1.json.entitlements.features.cefr_lessons, true);
    assert.equal(act1.json.entitlements.features.writing_lab, true);
    assert.equal(act1.json.entitlements.features.ielts_navigator, true);
    assert.equal(act1.json.entitlements.features.admin_console, false);
    pass(4, 'Active trial grants full unrestricted student learning entitlements');

    // 5. Idempotent replay across logout/refresh/cross-device never resets clock
    simulatedNowMs += 5 * 3600 * 1000;
    const actReplay = await apiFetch('/api/trial/activate', STUDENT_NEW_TOKEN, {
      method: 'POST',
      body: { source: 'coach' },
    });
    assert.equal(actReplay.status, 200);
    assert.equal(actReplay.json.activatedNow, false);
    assert.equal(actReplay.json.trial.trialStartedAtMs, firstStartMs);
    assert.equal(actReplay.json.trial.trialExpiresAtMs, firstExpMs);
    pass(5, 'Replaying activation never restarts or extends the 72h clock');

    // 6. Concurrent activation race condition produces strictly ONE activation
    const concurrentCalls = await Promise.all([
      apiFetch('/api/trial/activate', CONCURRENT_TOKEN, { method: 'POST', body: { source: 'dashboard' } }),
      apiFetch('/api/trial/activate', CONCURRENT_TOKEN, { method: 'POST', body: { source: 'lessons' } }),
      apiFetch('/api/trial/activate', CONCURRENT_TOKEN, { method: 'POST', body: { source: 'coach' } }),
      apiFetch('/api/trial/activate', CONCURRENT_TOKEN, { method: 'POST', body: { source: 'writing' } }),
      apiFetch('/api/trial/activate', CONCURRENT_TOKEN, { method: 'POST', body: { source: 'ielts' } }),
    ]);
    assert.ok(concurrentCalls.every((r) => r.status === 200));
    const uniqueExpiries = new Set(concurrentCalls.map((r) => r.json.trial.trialExpiresAtMs));
    assert.equal(uniqueExpiries.size, 1);
    assert.equal(store.get('student_concurrent')?.hasUsedTrial, true);
    pass(6, 'Concurrent activation calls resolve idempotently to a single expiry');

    // 7. Tampered far-future trialExpiresAt without admin extension is strictly clamped to 72h
    const tamperedSnap = await apiFetch('/api/subscription/status?fresh=1', TAMPERED_TOKEN);
    assert.equal(tamperedSnap.status, 200);
    assert.equal(tamperedSnap.json.lifecycleState, 'EXPIRED');
    assert.equal(tamperedSnap.json.access.isExpired, true);
    assert.equal(tamperedSnap.json.access.hasPremiumAccess, false);
    pass(7, 'Tampered non-extended trialExpiresAt clamped strictly to startedAt + 72h');

    // 8. Exact 72h expiration transitions student_new from ACTIVE -> EXPIRED automatically
    simulatedNowMs = firstExpMs + 1000;
    const afterExpiry = await apiFetch('/api/trial/status?fresh=1', STUDENT_NEW_TOKEN);
    assert.equal(afterExpiry.status, 200);
    assert.equal(afterExpiry.json.isExpired, true);
    assert.equal(afterExpiry.json.lifecycleState, 'EXPIRED');
    assert.equal(afterExpiry.json.entitlements.tier, 'limited');
    assert.equal(afterExpiry.json.entitlements.features.dashboard_overview, true);
    assert.equal(afterExpiry.json.entitlements.features.progress_analytics, true);
    assert.equal(afterExpiry.json.entitlements.features.ai_coach_live, false);
    assert.equal(afterExpiry.json.entitlements.features.ielts_navigator, false);
    pass(8, 'Expiration at 72h transitions to EXPIRED while keeping overview/progress intact');

    // 9. Expired user blocked from premium AI endpoint with 403 TRIAL_EXPIRED
    const blockedAi = await apiFetch('/api/coach/chat', EXPIRED_TOKEN, {
      method: 'POST',
      body: { message: 'Hello coach' },
    });
    assert.equal(blockedAi.status, 403);
    assert.equal(blockedAi.json.code, 'TRIAL_EXPIRED');
    pass(9, 'Backend blocks expired trial accounts from premium AI Coach routes (403 TRIAL_EXPIRED)');

    // 10. Non-admin student blocked from admin trial routes (403)
    const studentExtAttempt = await apiFetch('/api/admin/trial/extend', STUDENT_NEW_TOKEN, {
      method: 'POST',
      body: { targetUserId: 'student_new', extraHours: 72 },
    });
    assert.equal(studentExtAttempt.status, 403);
    const studentAnalyticsAttempt = await apiFetch('/api/admin/trial/analytics', STUDENT_NEW_TOKEN);
    assert.equal(studentAnalyticsAttempt.status, 403);
    pass(10, 'Students cannot access admin trial extension or analytics endpoints');

    // 11. Admin trial extension (+48h) transitions EXPIRED -> ADMIN_EXTENDED & restores access
    const extRes = await apiFetch('/api/admin/trial/extend', ADMIN_TOKEN, {
      method: 'POST',
      body: { targetUserId: 'student_new', extraHours: 48, reason: 'Support courtesy' },
    });
    assert.equal(extRes.status, 200);
    assert.equal(extRes.json.trial.lifecycleState, 'ADMIN_EXTENDED');
    assert.equal(extRes.json.trial.hasPremiumAccess, true);
    assert.equal(extRes.json.trial.trial.extensionCount, 1);
    const extendedExpiry = computeEffectiveTrialExpiryMs(store.get('student_new')!);
    assert.equal(extendedExpiry, simulatedNowMs + 48 * 3600 * 1000);
    pass(11, 'Admin trial extension honors extended expiry and sets ADMIN_EXTENDED');

    // 12. Admin paid conversion restores full access & records conversion timestamp
    const grantRes = await apiFetch('/api/admin/trial/subscription', ADMIN_TOKEN, {
      method: 'POST',
      body: { targetUserId: 'student_expired_api', action: 'grant_paid', plan: 'pro' },
    });
    assert.equal(grantRes.status, 200);
    assert.equal(grantRes.json.trial.lifecycleState, 'CONVERTED_TO_PAID');
    assert.equal(grantRes.json.trial.subscriptionStatus, 'active');
    assert.equal(grantRes.json.trial.hasPremiumAccess, true);
    pass(12, 'Admin paid conversion restores full access and sets CONVERTED_TO_PAID');

    // 13. Admin suspend & cancel immediately revoke access without deleting user record
    const cancelRes = await apiFetch('/api/admin/trial/subscription', ADMIN_TOKEN, {
      method: 'POST',
      body: { targetUserId: 'student_expired_api', action: 'cancel' },
    });
    assert.equal(cancelRes.status, 200);
    assert.equal(cancelRes.json.trial.lifecycleState, 'CANCELLED');
    assert.equal(cancelRes.json.trial.hasPremiumAccess, false);
    assert.ok(store.has('student_expired_api'), 'User record preserved after cancellation');
    pass(13, 'Cancel/suspend revokes premium access while preserving account record');

    // 14. Checkout fails closed honestly when payment provider not configured (never fakes payment)
    const checkoutRes = await apiFetch('/api/subscription/checkout', STUDENT_NEW_TOKEN, {
      method: 'POST',
      body: { plan: 'pro', interval: 'monthly' },
    });
    assert.equal(checkoutRes.status, 503);
    assert.equal(checkoutRes.json.code, 'BILLING_NOT_CONFIGURED');
    pass(14, 'Unconfigured checkout fails closed with 503 BILLING_NOT_CONFIGURED');

    // 15. Webhook HMAC verification: fails closed unconfigured, rejects tampered sig, accepts valid HMAC
    const unconfiguredCfg: TrialRuntimeConfig = {
      firebaseProjectId: projectId,
      firebaseDatabaseId: '(default)',
      billingWebhookSecret: '',
      billingProviderName: '',
      appUrl: baseUrl,
      isIsolatedTestMode: () => true,
      getTestHooks: () => null,
      resolveRole: async () => 'student',
    };
    assert.equal(isBillingConfigured(unconfiguredCfg), false);
    assert.equal(
      verifyBillingWebhookSignature(unconfiguredCfg, '{"ok":true}', 'abc').reason,
      'BILLING_NOT_CONFIGURED'
    );
    const liveWebhookCfg: TrialRuntimeConfig = {
      ...unconfiguredCfg,
      billingWebhookSecret: 'test_hmac_secret_value_at_least_24_chars',
      billingProviderName: 'stripe',
    };
    const payloadStr = JSON.stringify({ id: 'evt_1', type: 'invoice.paid' });
    const validSig = createHmac('sha256', liveWebhookCfg.billingWebhookSecret)
      .update(payloadStr, 'utf8')
      .digest('hex');
    assert.equal(verifyBillingWebhookSignature(liveWebhookCfg, payloadStr, validSig).valid, true);
    assert.equal(
      verifyBillingWebhookSignature(liveWebhookCfg, payloadStr, 'deadbeef').reason,
      'SIGNATURE_MISMATCH'
    );
    const webhookHttp = await apiFetch('/api/subscription/webhook', '', {
      method: 'POST',
      body: { id: 'evt_1' },
    });
    assert.equal(webhookHttp.status, 503);
    pass(15, 'Billing webhook enforces fail-closed HMAC-SHA256 verification');

    // 16. Admin analytics funnel aggregates accurate counts & recent audit events
    const analyticsRes = await apiFetch('/api/admin/trial/analytics', ADMIN_TOKEN);
    assert.equal(analyticsRes.status, 200);
    assert.ok(analyticsRes.json.totalUsers >= 4);
    assert.ok(analyticsRes.json.adminExtendedTrials >= 1);
    assert.ok(Array.isArray(analyticsRes.json.recentEvents) && analyticsRes.json.recentEvents.length > 0);
    const directFunnel = computeTrialAnalytics(Array.from(store.values()), simulatedNowMs, TRIAL_DURATION_MS);
    assert.equal(directFunnel.adminExtendedTrials, analyticsRes.json.adminExtendedTrials);
    pass(16, 'Admin funnel analytics returns accurate lifecycle counts and audit events');

    // 17. Staff (teacher/admin) retain unlimited access & are exempt from student trial
    const teacherRes = await apiFetch('/api/trial/activate', TEACHER_TOKEN, {
      method: 'POST',
      body: { source: 'dashboard' },
    });
    assert.equal(teacherRes.status, 200);
    assert.equal(teacherRes.json.activatedNow, false);
    assert.equal(teacherRes.json.reason, 'staff_exempt');
    assert.equal(teacherRes.json.trial.hasPremiumAccess, true);
    const teacherEnt = resolveEntitlements(buildSnapshotFromDoc(store.get('teacher_user')!, 'teacher', simulatedNowMs), 'teacher');
    assert.equal(teacherEnt.features.teacher_studio, true);
    const elig = evaluateTrialEligibility({ uid: 'u1', email: 'u1@t.local', emailVerified: false }, 'student', makeBaseDoc('u1'));
    assert.equal(elig.eligible, false);
    assert.equal(elig.reason, 'email_not_verified');
    pass(17, 'Staff exempt from trial clock and unverified accounts blocked from trial activation');

    // 18. Static Firestore Security Rules check — anti-tamper guardrails intact
    const rulesSrc = readFileSync(path.resolve(process.cwd(), 'firestore.rules'), 'utf8');
    assert.ok(rulesSrc.includes('isValidOwnerTrialTransition()'), 'Owner trial transition rule present');
    assert.ok(rulesSrc.includes('match /trialAuditLogs/{logId}'), 'Append-only trialAuditLogs rules present');
    assert.ok(rulesSrc.includes('match /trialNotifications/{notifId}'), 'Read-only owner trialNotifications rules present');
    // Ensure owner cannot modify admin-managed metadata fields directly
    const ownerTransitionIdx = rulesSrc.indexOf('function isValidOwnerTrialTransition()');
    const ownerTransitionSlice = rulesSrc.slice(ownerTransitionIdx, ownerTransitionIdx + 1800);
    assert.ok(!ownerTransitionSlice.includes("'trialExtensionCount'"), 'Students cannot edit trialExtensionCount');
    assert.ok(!ownerTransitionSlice.includes("'subscriptionConvertedAt'"), 'Students cannot edit subscriptionConvertedAt');
    assert.ok(!ownerTransitionSlice.includes("'subscriptionLifecycle'"), 'Students cannot edit subscriptionLifecycle');
    assert.ok(!ownerTransitionSlice.includes("'billingStatus'"), 'Students cannot edit billingStatus');
    pass(18, 'Firestore rules enforce immutable trial metadata and append-only audit collections');

    // 19. Verify auth_register & auth_login activation sources + IANA timezone conversion preserves exact UTC expiry
    const {
      formatTrialDate,
      formatGlobalTrialStatusMessage,
      isValidIanaTimezone,
    } = await import('../src/lib/trial.ts');
    const regAct = await apiFetch('/api/trial/activate', STUDENT_NEW_TOKEN, {
      method: 'POST',
      body: { source: 'auth_register' },
    });
    assert.equal(regAct.status, 200);
    // Already active/extended -> must never reset
    assert.equal(regAct.json.activatedNow, false);

    const sampleStartUtc = Date.UTC(2026, 11, 23, 18, 0, 0); // Dec 23, 2026 8:00 PM UTC+2 (Cairo)
    const sampleExpiryUtc = sampleStartUtc + TRIAL_DURATION_MS; // Dec 26, 2026 8:00 PM UTC+2 (Cairo)
    assert.equal(isValidIanaTimezone('Africa/Cairo'), true);
    assert.equal(isValidIanaTimezone('America/New_York'), true);
    assert.equal(isValidIanaTimezone('Asia/Tokyo'), true);
    assert.equal(isValidIanaTimezone('Invalid/Not_A_Zone'), false);

    const cairoExpiry = formatTrialDate(sampleExpiryUtc, 'Africa/Cairo') || '';
    const nyExpiry = formatTrialDate(sampleExpiryUtc, 'America/New_York') || '';
    assert.ok(cairoExpiry.includes('26'), 'Cairo expiry shows Dec 26');
    assert.ok(cairoExpiry !== nyExpiry, 'Different IANA timezones render converted local expiration times');

    const msgDays = formatGlobalTrialStatusMessage((2 * 24 + 14) * 3600 * 1000);
    assert.ok(msgDays.primary.includes('2 Days, 14 Hours Remaining'));
    const msgHours = formatGlobalTrialStatusMessage((18 * 3600 + 35 * 60) * 1000);
    assert.ok(msgHours.primary.includes('18 Hours, 35 Minutes Remaining'));
    const msgMins = formatGlobalTrialStatusMessage(42 * 60 * 1000);
    assert.ok(msgMins.primary.includes('42 Minutes'));

    const layoutSrc = readFileSync(path.resolve(process.cwd(), 'src/components/WorkspaceLayout.tsx'), 'utf8');
    assert.ok(layoutSrc.includes('GlobalTrialStatusBar'), 'WorkspaceLayout mounts GlobalTrialStatusBar');
    assert.ok(!layoutSrc.includes('3-Day Free Trial Ready · Starting full 72h access'), 'Static placeholder message removed');
    pass(19, 'Auth activation sources, IANA timezone conversions & GlobalTrialStatusBar verified');

    console.log(`\nALL ${results.length}/19 FREE TRIAL SYSTEM TESTS PASSED.\n`);
  } finally {
    httpServer.close();
  }
}

runSuite().catch((err) => {
  console.error('\nTRIAL TEST SUITE FAILED:', err);
  process.exit(1);
});
