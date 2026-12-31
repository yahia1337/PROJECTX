import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import path from 'node:path';
import { AccessToken } from 'livekit-server-sdk';
import WebSocket from 'ws';
import {
  resetConnectCallRegistryForTests,
  validateAttachmentBuffer,
} from '../server/connect/connectRoutes.ts';
import {
  computeAggregatePresence,
  getLastSeenMap,
  resetConnectWsForTests,
} from '../server/connect/connectWs.ts';
import {
  mintLiveKitParticipantToken,
  verifyAndParseLiveKitWebhook,
} from '../server/connect/livekitService.ts';
import {
  canonicalPairIds,
  computeWebRtcRoomCode,
  directConversationId,
  formatDefaultUsername,
  friendshipDocId,
  isValidUsernameFormat,
} from '../src/lib/connectHelpers.ts';
import {
  clearE2eeCachesForTests,
  computePairSafetyCode,
  decodeCompactLastMessageEnvelope,
  decryptAttachmentBytes,
  decryptDirectPayload,
  encodeCompactLastMessageEnvelope,
  encryptAttachmentBytes,
  encryptDirectPayload,
  exportEncryptedKeyBackup,
  generateIdentityKeyPair,
  importEncryptedKeyBackup,
} from '../src/lib/e2ee.ts';
import {
  buildOpenInExternalBrowserUrl,
  consumePendingOAuthReturn,
  decideGoogleAuthStrategy,
  formatFirebaseAuthError,
  isInAppBrowser,
  isStorageOrRedirectError,
  sanitizeOAuthReturnPath,
  savePendingOAuthReturn,
  shouldFallbackToRedirectOnPopupError,
} from '../src/lib/googleAuthFlow.ts';

process.env.NODE_ENV = 'test';
process.env.FLUENTRA_ISOLATED_TEST = '1';
process.env.FLUENTRA_NO_AUTOSTART = '1';

const {
  createFluentraHttpServer,
  resetSecurityStateForTests,
  rewriteFirebaseAuthLocation,
  sanitizeProxySetCookie,
  validateFirebaseAuthProxyTarget,
} = await import('../server.ts');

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
  return `${header}.${payload}.synthetic_sig_connect_suite`;
}

let passed = 0;
function check(name: string, fn: () => void | Promise<void>) {
  return Promise.resolve()
    .then(fn)
    .then(() => {
      passed += 1;
      console.log(`  ✓ ${name}`);
    });
}

async function runTests() {
  console.log('Running Fluentra Connect System & Security Tests...\n');

  // 1. Canonical IDs & Username validation
  await check('Canonical pair IDs and DM conversation IDs are deterministic', () => {
    assert.deepEqual(canonicalPairIds('userB', 'userA'), ['userA', 'userB']);
    assert.equal(friendshipDocId('zUser', 'aUser'), 'aUser_zUser');
    assert.equal(directConversationId('u2', 'u1'), 'dm_u1_u2');
    assert.equal(directConversationId('u1', 'u2'), 'dm_u1_u2');
  });

  await check('Username validation rejects invalid characters and allows clean handles', () => {
    assert.equal(isValidUsernameFormat('elena_usa99'), true);
    assert.equal(isValidUsernameFormat('ab'), false);
    assert.equal(isValidUsernameFormat('bad handle!'), false);
    assert.equal(isValidUsernameFormat('<script>'), false);
    const def = formatDefaultUsername('Sarah Connor!', 'AbC123456789');
    assert.equal(isValidUsernameFormat(def), true);
  });

  // 2. Attachment magic-byte & MIME security checks
  await check('Attachment validator accepts genuine JPEG, PNG, PDF, and plain text', () => {
    const jpeg = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10]);
    const png = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
    const pdf = Buffer.from('%PDF-1.7\n1 0 obj\n', 'ascii');
    const txt = Buffer.from('Hello speaking partner notes!', 'utf8');

    assert.equal(validateAttachmentBuffer('image/jpeg', jpeg).valid, true);
    assert.equal(validateAttachmentBuffer('image/png', png).valid, true);
    assert.equal(validateAttachmentBuffer('application/pdf', pdf).valid, true);
    assert.equal(validateAttachmentBuffer('text/plain', txt).valid, true);
  });

  await check('Attachment validator rejects SVG, mismatched headers, and oversized buffers', () => {
    const svg = Buffer.from('<svg onload="alert(1)"></svg>', 'utf8');
    const fakeJpg = Buffer.from('<html>not a jpg</html>', 'utf8');
    const huge = Buffer.alloc(490 * 1024, 0x41);

    assert.equal(validateAttachmentBuffer('image/svg+xml', svg).valid, false);
    assert.equal(validateAttachmentBuffer('image/jpeg', fakeJpg).valid, false);
    assert.equal(validateAttachmentBuffer('text/plain', huge).valid, false);
    assert.equal(validateAttachmentBuffer('text/plain', Buffer.alloc(0)).valid, false);
  });

  // 3. LiveKit Token Minting & Webhook signature verification
  await check('LiveKit mints host/participant JWT with strict VideoGrant and rejects bad room names', async () => {
    const testCfg = {
      url: 'wss://test-connect.livekit.cloud',
      apiKey: 'devkey_test_12345',
      apiSecret: 'secret_key_for_unit_tests_32chars_min',
      maxParticipants: 8,
    };

    const hostToken = await mintLiveKitParticipantToken({
      roomName: 'fluentra_call_room001',
      identity: 'uid_host',
      displayName: 'Host Learner',
      isHost: true,
      configOverride: testCfg,
    });
    assert.ok(hostToken.token.split('.').length === 3);
    assert.equal(hostToken.wsUrl, testCfg.url);

    await assert.rejects(
      () =>
        mintLiveKitParticipantToken({
          roomName: '../evil_room',
          identity: 'uid_host',
          displayName: 'Host',
          isHost: false,
          configOverride: testCfg,
        }),
      /INVALID_ROOM_NAME/
    );
  });

  await check('LiveKit webhook verifier validates signed payload and rejects forged signatures', async () => {
    const testCfg = {
      url: 'wss://test-connect.livekit.cloud',
      apiKey: 'devkey_test_12345',
      apiSecret: 'secret_key_for_unit_tests_32chars_min',
      maxParticipants: 8,
    };
    const rawBody = JSON.stringify({ event: 'room_finished', room: { name: 'fluentra_call_room001' } });
    const badResult = await verifyAndParseLiveKitWebhook(rawBody, 'Bearer invalid.jwt.sig', testCfg);
    assert.equal(badResult, null);

    // Create valid LiveKit webhook auth token with sha256 claim matching rawBody
    const { createHash } = await import('node:crypto');
    const sha256 = createHash('sha256').update(rawBody).digest('base64');
    const at = new AccessToken(testCfg.apiKey, testCfg.apiSecret, { identity: 'lk_webhook' });
    at.sha256 = sha256;
    const validAuth = await at.toJwt();
    const parsed = await verifyAndParseLiveKitWebhook(rawBody, validAuth, testCfg);
    assert.equal(parsed?.event, 'room_finished');
    assert.equal(parsed?.room?.name, 'fluentra_call_room001');
  });

  // 4. HTTP Security & Consent Gate integration checks
  resetSecurityStateForTests();
  const projectConfig = JSON.parse(
    readFileSync(path.resolve(process.cwd(), 'firebase-applet-config.json'), 'utf8')
  ) as { projectId?: string };
  const projectId = projectConfig.projectId || 'fluentra-457a1';
  const ACTIVE_STUDENT_TOKEN = makeSyntheticJwt('stu_active', 'active@fluentra.app', projectId);
  const PEER_STUDENT_TOKEN = makeSyntheticJwt('stu_peer_1', 'peer1@fluentra.app', projectId);
  const THIRD_STUDENT_TOKEN = makeSyntheticJwt('stu_third', 'third@fluentra.app', projectId);
  const EXPIRED_STUDENT_TOKEN = makeSyntheticJwt('stu_expired', 'expired@fluentra.app', projectId);

  const { httpServer } = createFluentraHttpServer({
    verifyToken: async (token) => {
      if (token === ACTIVE_STUDENT_TOKEN) {
        return { uid: 'stu_active', email: 'active@fluentra.app', emailVerified: true };
      }
      if (token === PEER_STUDENT_TOKEN) {
        return { uid: 'stu_peer_1', email: 'peer1@fluentra.app', emailVerified: true };
      }
      if (token === THIRD_STUDENT_TOKEN) {
        return { uid: 'stu_third', email: 'third@fluentra.app', emailVerified: true };
      }
      if (token === EXPIRED_STUDENT_TOKEN) {
        return { uid: 'stu_expired', email: 'expired@fluentra.app', emailVerified: true };
      }
      return null;
    },
    getTrialState: async (u) => {
      if (u.uid === 'stu_expired') {
        return {
          subscriptionPlan: 'free',
          trialStatus: 'expired',
          subscriptionStatus: 'expired',
          hasUsedTrial: true,
          isExpired: true,
        };
      }
      return {
        subscriptionPlan: 'free',
        trialStatus: 'active',
        subscriptionStatus: 'trial',
        hasUsedTrial: true,
        trialStartedAtMs: Date.now() - 1000,
        trialExpiresAtMs: Date.now() + 71 * 3600 * 1000,
        isExpired: false,
      };
    },
  });

  await new Promise<void>((resolve) => httpServer.listen(0, '127.0.0.1', resolve));
  const addr = httpServer.address() as AddressInfo;
  const baseUrl = `http://127.0.0.1:${addr.port}`;

  try {
    await check('Connect config rejects unauthenticated users and never leaks LiveKit secrets', async () => {
      const unauth = await fetch(`${baseUrl}/api/connect/config`);
      assert.equal(unauth.status, 401);

      const authed = await fetch(`${baseUrl}/api/connect/config`, {
        headers: { Authorization: `Bearer ${ACTIVE_STUDENT_TOKEN}` },
      });
      assert.equal(authed.status, 200);
      const pp = authed.headers.get('permissions-policy') || '';
      assert.match(pp, /display-capture=\(self\)/);
      assert.match(pp, /fullscreen=\(self\)/);
      const data = (await authed.json()) as Record<string, unknown>;
      assert.equal('apiSecret' in data, false);
      assert.equal('apiKey' in data, false);
      assert.equal(typeof data.maxGroupParticipants, 'number');
    });

    await check('Call creation blocks expired free-trial users (403 TRIAL_EXPIRED) and works for active trial users', async () => {
      const expiredResp = await fetch(`${baseUrl}/api/connect/calls/create`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${EXPIRED_STUDENT_TOKEN}`,
        },
        body: JSON.stringify({
          callType: 'video',
          mode: 'direct',
          invitedParticipantIds: ['friend_1'],
        }),
      });
      assert.equal(expiredResp.status, 403);
      const expJson = (await expiredResp.json()) as { code?: string };
      assert.equal(expJson.code, 'TRIAL_EXPIRED');

      const okResp = await fetch(`${baseUrl}/api/connect/calls/create`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${ACTIVE_STUDENT_TOKEN}`,
        },
        body: JSON.stringify({
          callType: 'video',
          mode: 'direct',
          invitedParticipantIds: ['friend_1'],
          hostName: 'Active Learner',
        }),
      });
      assert.equal(okResp.status, 200);
      const okJson = (await okResp.json()) as { ok?: boolean; sessionId?: string; inviteCode?: string };
      assert.equal(okJson.ok, true);
      assert.ok(okJson.sessionId?.startsWith('cs_'));
      assert.ok(okJson.inviteCode?.startsWith('fc_'));
    });

    await check('AI Coach call summary fails closed (403) without explicit multi-participant recordingConsent', async () => {
      const resp = await fetch(`${baseUrl}/api/connect/calls/ai-summary`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${ACTIVE_STUDENT_TOKEN}`,
        },
        body: JSON.stringify({
          sessionId: 'cs_test_1',
          recordingConsent: false,
          consentedParticipantIds: ['stu_active'],
          transcript: 'Speaker: Hello how are you today?',
        }),
      });
      assert.equal(resp.status, 403);
    });

    await check('LiveKit webhook endpoint fails closed when not configured or unsigned', async () => {
      const resp = await fetch(`${baseUrl}/api/connect/livekit-webhook`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/webhook+json' },
        body: JSON.stringify({ event: 'room_finished' }),
      });
      assert.ok(resp.status === 503 || resp.status === 401);
    });

    await check('Duplicate ringing call returns 409 CALL_ALREADY_RINGING and clears on cancel', async () => {
      resetConnectCallRegistryForTests();
      const first = await fetch(`${baseUrl}/api/connect/calls/create`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${ACTIVE_STUDENT_TOKEN}`,
        },
        body: JSON.stringify({
          callType: 'audio',
          mode: 'direct',
          invitedParticipantIds: ['friend_ring_test'],
          hostName: 'Active Learner',
        }),
      });
      assert.equal(first.status, 200);
      const firstData = (await first.json()) as { sessionId?: string };
      assert.ok(firstData.sessionId);

      const dup = await fetch(`${baseUrl}/api/connect/calls/create`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${ACTIVE_STUDENT_TOKEN}`,
        },
        body: JSON.stringify({
          callType: 'video',
          mode: 'direct',
          invitedParticipantIds: ['friend_ring_test'],
          hostName: 'Active Learner',
        }),
      });
      assert.equal(dup.status, 409);
      const dupData = (await dup.json()) as { code?: string };
      assert.equal(dupData.code, 'CALL_ALREADY_RINGING');

      const cancelResp = await fetch(`${baseUrl}/api/connect/calls/respond`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${ACTIVE_STUDENT_TOKEN}`,
        },
        body: JSON.stringify({
          sessionId: firstData.sessionId,
          action: 'cancel',
          displayName: 'Active Learner',
        }),
      });
      assert.equal(cancelResp.status, 200);

      const retry = await fetch(`${baseUrl}/api/connect/calls/create`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${ACTIVE_STUDENT_TOKEN}`,
        },
        body: JSON.stringify({
          callType: 'audio',
          mode: 'direct',
          invitedParticipantIds: ['friend_ring_test'],
          hostName: 'Active Learner',
        }),
      });
      assert.equal(retry.status, 200);
    });

    await check('Joining a call with an invalid invite code fails closed with 404', async () => {
      const resp = await fetch(`${baseUrl}/api/connect/calls/join`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${ACTIVE_STUDENT_TOKEN}`,
        },
        body: JSON.stringify({ inviteCode: 'fc_nonexistent_code_123' }),
      });
      assert.equal(resp.status, 404);
    });

    await check('Multi-device presence aggregation honors priority and invisible privacy mode', () => {
      assert.deepEqual(computeAggregatePresence([]), { status: 'offline', showOnlineStatus: true });
      assert.deepEqual(
        computeAggregatePresence([
          { presence: 'online', showOnlineStatus: false },
          { presence: 'in_call', showOnlineStatus: false },
        ]),
        { status: 'offline', showOnlineStatus: false }
      );
      assert.deepEqual(
        computeAggregatePresence([
          { presence: 'away', showOnlineStatus: true },
          { presence: 'online', showOnlineStatus: true },
        ]),
        { status: 'online', showOnlineStatus: true }
      );
      assert.deepEqual(
        computeAggregatePresence([
          { presence: 'online', showOnlineStatus: true },
          { presence: 'busy', showOnlineStatus: true },
        ]),
        { status: 'busy', showOnlineStatus: true }
      );
      assert.deepEqual(
        computeAggregatePresence([
          { presence: 'busy', showOnlineStatus: true },
          { presence: 'in_call', showOnlineStatus: true },
        ]),
        { status: 'in_call', showOnlineStatus: true }
      );
      const ls = getLastSeenMap(['unknown_uid_xyz']);
      assert.equal(ls['unknown_uid_xyz'], undefined);
    });

    await check('WebRTC screen_share_state relays only to authenticated peers in the same room', async () => {
      const wsUrl = baseUrl.replace(/^http:/, 'ws:') + '/api/webrtc-signal';
      const openClient = () =>
        new Promise<WebSocket>((resolve, reject) => {
          const ws = new WebSocket(wsUrl);
          ws.once('open', () => resolve(ws));
          ws.once('error', reject);
        });
      const waitForType = (ws: WebSocket, expectedType: string, timeoutMs = 2000) =>
        new Promise<Record<string, unknown>>((resolve, reject) => {
          const timer = setTimeout(() => {
            ws.off('message', handler);
            reject(new Error(`Timed out waiting for ${expectedType}`));
          }, timeoutMs);
          const handler = (raw: WebSocket.RawData) => {
            try {
              const parsed = JSON.parse(raw.toString()) as Record<string, unknown>;
              if (parsed.type === expectedType) {
                clearTimeout(timer);
                ws.off('message', handler);
                resolve(parsed);
              }
            } catch {
              // ignore non-JSON
            }
          };
          ws.on('message', handler);
        });

      const peerA = await openClient();
      const peerB = await openClient();
      const peerOtherRoom = await openClient();
      let otherRoomGotShare = false;
      peerOtherRoom.on('message', (raw) => {
        try {
          const parsed = JSON.parse(raw.toString()) as { type?: string };
          if (parsed.type === 'screen_share_state') otherRoomGotShare = true;
        } catch {
          // ignore
        }
      });

      try {
        const roomA = 'SCREENSHARE01';
        const roomB = 'OTHERROOM999';
        const pAJoined = waitForType(peerA, 'joined');
        const pBJoined = waitForType(peerB, 'joined');
        const pOJoined = waitForType(peerOtherRoom, 'joined');

        peerA.send(JSON.stringify({ type: 'join', roomCode: roomA, displayName: 'User A', idToken: ACTIVE_STUDENT_TOKEN }));
        await pAJoined;
        peerB.send(JSON.stringify({ type: 'join', roomCode: roomA, displayName: 'User B', idToken: ACTIVE_STUDENT_TOKEN }));
        peerOtherRoom.send(JSON.stringify({ type: 'join', roomCode: roomB, displayName: 'User C', idToken: ACTIVE_STUDENT_TOKEN }));
        await Promise.all([pBJoined, pOJoined]);

        const startEvt = waitForType(peerB, 'screen_share_state');
        peerA.send(
          JSON.stringify({
            type: 'screen_share_state',
            active: true,
            streamId: 'stream_screen_1',
            trackId: 'track_screen_1',
          })
        );
        const receivedStart = await startEvt;
        assert.equal(receivedStart.active, true);
        assert.equal(receivedStart.streamId, 'stream_screen_1');
        assert.equal(receivedStart.trackId, 'track_screen_1');

        const stopEvt = waitForType(peerB, 'screen_share_state');
        peerA.send(JSON.stringify({ type: 'screen_share_state', active: false, streamId: 'should_clear' }));
        const receivedStop = await stopEvt;
        assert.equal(receivedStop.active, false);
        assert.equal(receivedStop.streamId, '');

        await new Promise((r) => setTimeout(r, 120));
        assert.equal(otherRoomGotShare, false);
      } finally {
        peerA.close();
        peerB.close();
        peerOtherRoom.close();
      }
    });

    await check('Firebase /__/auth proxy validates targets, strips cookie Domain, and rewrites only same-host redirects', () => {
      const host = 'fluentra-457a1.firebaseapp.com';
      const okUrl = validateFirebaseAuthProxyTarget('/__/auth/handler?apiKey=test&mode=select', host);
      assert.equal(okUrl?.toString(), 'https://fluentra-457a1.firebaseapp.com/__/auth/handler?apiKey=test&mode=select');

      // Block open-proxy, traversal, double-encoded traversal, backslash, protocol-relative, and @ tricks
      assert.equal(validateFirebaseAuthProxyTarget('/__/auth', host), null);
      assert.equal(validateFirebaseAuthProxyTarget('/__/auth/../secret', host), null);
      assert.equal(validateFirebaseAuthProxyTarget('/__/auth/..%2Fsecret', host), null);
      assert.equal(validateFirebaseAuthProxyTarget('/__/auth/%252e%252e%252fsecret', host), null);
      assert.equal(validateFirebaseAuthProxyTarget('/__/auth/..\\secret', host), null);
      assert.equal(validateFirebaseAuthProxyTarget('/__/auth//evil.com/x', host), null);
      assert.equal(validateFirebaseAuthProxyTarget('/__/auth/@evil.com/x', host), null);
      assert.equal(validateFirebaseAuthProxyTarget('https://evil.com/__/auth/handler', host), null);
      assert.equal(validateFirebaseAuthProxyTarget('/__/auth/handler', 'evil.com'), null);

      // Strip Domain attribute so cookies become first-party host-only
      assert.equal(
        sanitizeProxySetCookie('__session=abc123; Path=/; Domain=fluentra-457a1.firebaseapp.com; Secure; HttpOnly; SameSite=Lax'),
        '__session=abc123; Path=/; Secure; HttpOnly; SameSite=Lax'
      );

      // Rewrite only matching firebaseapp.com /__/auth/* redirects; preserve external Google OAuth redirects
      assert.equal(
        rewriteFirebaseAuthLocation(
          'https://fluentra-457a1.firebaseapp.com/__/auth/handler?state=xyz',
          host,
          'https://projectx-3-vwsb.onrender.com'
        ),
        'https://projectx-3-vwsb.onrender.com/__/auth/handler?state=xyz'
      );
      assert.equal(
        rewriteFirebaseAuthLocation(
          'https://accounts.google.com/o/oauth2/v2/auth?client_id=123',
          host,
          'https://projectx-3-vwsb.onrender.com'
        ),
        'https://accounts.google.com/o/oauth2/v2/auth?client_id=123'
      );
    });

    await check('Firebase /__/auth HTTP proxy allows GET/POST/OPTIONS, blocks TRACE/DELETE (405) and traversal (400), and caps POST body (413)', async () => {
      const traceStatus = await new Promise<number>((resolve, reject) => {
        const req = http.request(`${baseUrl}/__/auth/handler`, { method: 'TRACE' }, (res) => {
          res.resume();
          resolve(res.statusCode || 0);
        });
        req.on('error', reject);
        req.end();
      });
      assert.equal(traceStatus, 405);

      const badMethod = await fetch(`${baseUrl}/__/auth/handler`, { method: 'DELETE' });
      assert.equal(badMethod.status, 405);
      assert.ok(badMethod.headers.get('allow')?.includes('POST'));

      const traversal = await fetch(`${baseUrl}/__/auth/..%2Fsecret`);
      assert.equal(traversal.status, 400);
      const doubleEncoded = await fetch(`${baseUrl}/__/auth/%252e%252e%252fsecret`);
      assert.equal(doubleEncoded.status, 400);
      const invalidSubpath = await fetch(`${baseUrl}/__/auth`);
      assert.equal(invalidSubpath.status, 400);
      const protoRelative = await fetch(`${baseUrl}/__/auth//evil.com`);
      assert.equal(protoRelative.status, 400);

      const bigPost = await fetch(`${baseUrl}/__/auth/handler`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body: 'x=' + 'a'.repeat(1024 * 1024 + 64),
      });
      assert.equal(bigPost.status, 413);

      // Verify GET, POST, and OPTIONS are forwarded (never rejected with 405),
      // Cache-Control is private, no-store, and COOP is omitted on /__/auth/* so popups keep window.opener
      const getResp = await fetch(`${baseUrl}/__/auth/handler?audit_check=1`);
      assert.notEqual(getResp.status, 405);
      assert.equal(getResp.headers.get('cache-control'), 'private, no-store');
      assert.equal(getResp.headers.get('cross-origin-opener-policy'), null);

      const appTimeResp = await fetch(`${baseUrl}/api/time`);
      assert.equal(appTimeResp.headers.get('cross-origin-opener-policy'), 'same-origin-allow-popups');

      const postResp = await fetch(`${baseUrl}/__/auth/handler`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body: 'state=test',
      });
      assert.notEqual(postResp.status, 405);
      const optResp = await fetch(`${baseUrl}/__/auth/handler`, { method: 'OPTIONS' });
      assert.notEqual(optResp.status, 405);
    });

    await check('Google Auth flow chooses popup on desktop/mobile browsers/iframe, redirect on standalone PWA and in-app WebViews, and safely handles fallbacks, return URLs, and error codes', () => {
      // Desktop Chrome & Edge -> popup
      assert.equal(
        decideGoogleAuthStrategy({
          userAgent: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/131.0.0.0 Safari/537.36',
          isStandalone: false,
          inIframe: false,
          maxTouchPoints: 0,
        }),
        'popup'
      );
      assert.equal(
        decideGoogleAuthStrategy({
          userAgent: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/131.0.0.0 Safari/537.36 Edg/131.0.0.0',
          isStandalone: false,
          inIframe: false,
          maxTouchPoints: 0,
        }),
        'popup'
      );

      // Standard Android Chrome, iOS Safari, and iPadOS Safari -> popup first (avoids cross-origin redirect storage loss)
      assert.equal(
        decideGoogleAuthStrategy({
          userAgent: 'Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 Chrome/131.0.0.0 Mobile Safari/537.36',
          isStandalone: false,
          inIframe: false,
          maxTouchPoints: 5,
        }),
        'popup'
      );
      assert.equal(
        decideGoogleAuthStrategy({
          userAgent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 Safari/604.1',
          isStandalone: false,
          inIframe: false,
          maxTouchPoints: 5,
        }),
        'popup'
      );
      assert.equal(
        decideGoogleAuthStrategy({
          userAgent: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 Safari/605.1.15',
          isStandalone: false,
          inIframe: false,
          maxTouchPoints: 5,
        }),
        'popup'
      );
      // Standalone PWA & in-app WebViews -> redirect
      assert.equal(
        decideGoogleAuthStrategy({
          userAgent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) Mobile/15E148 Instagram',
          isStandalone: true,
          inIframe: false,
          maxTouchPoints: 5,
        }),
        'redirect'
      );
      assert.equal(
        decideGoogleAuthStrategy({
          userAgent: 'Mozilla/5.0 (Linux; Android 14; Pixel 8; wv) AppleWebKit/537.36 Chrome/131.0.0.0 Mobile Safari/537.36',
          isStandalone: false,
          inIframe: false,
          maxTouchPoints: 5,
        }),
        'redirect'
      );

      // Inside embedded iframe -> always popup (accounts.google.com sends X-Frame-Options: DENY)
      assert.equal(
        decideGoogleAuthStrategy({
          userAgent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) Safari/604.1',
          isStandalone: false,
          inIframe: true,
          maxTouchPoints: 5,
        }),
        'popup'
      );

      // Same-origin proxied authDomain on mobile browsers -> redirect (no third-party storage partitioning)
      assert.equal(
        decideGoogleAuthStrategy({
          userAgent: 'Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 Chrome/131.0.0.0 Mobile Safari/537.36',
          isStandalone: false,
          inIframe: false,
          maxTouchPoints: 5,
          storageAvailable: true,
          sameOriginAuthDomain: true,
        }),
        'redirect'
      );
      assert.equal(
        decideGoogleAuthStrategy({
          userAgent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 Safari/604.1',
          isStandalone: false,
          inIframe: false,
          maxTouchPoints: 5,
          storageAvailable: true,
          sameOriginAuthDomain: true,
        }),
        'redirect'
      );
      // Blocked storage -> never redirect (keep popup attempt / error recovery)
      assert.equal(
        decideGoogleAuthStrategy({
          userAgent: 'Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 Chrome/131.0.0.0 Mobile Safari/537.36',
          isStandalone: true,
          inIframe: false,
          maxTouchPoints: 5,
          storageAvailable: false,
          sameOriginAuthDomain: true,
        }),
        'popup'
      );
      // Extended in-app WebView detection vs standard mobile browsers
      assert.equal(isInAppBrowser({ userAgent: 'Mozilla/5.0 Telegram-Android/11.0' }), true);
      assert.equal(isInAppBrowser({ userAgent: 'Mozilla/5.0 [FB_IAB/FB4A;FBAV/450.0.0.0]' }), true);
      assert.equal(isInAppBrowser({ userAgent: 'Mozilla/5.0 BytedanceWebview/d8a21c6' }), true);
      assert.equal(
        isInAppBrowser({
          userAgent: 'Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 Chrome/131.0.0.0 Mobile Safari/537.36',
        }),
        false
      );
      assert.equal(
        isInAppBrowser({
          userAgent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 Version/18.0 Mobile/15E148 Safari/604.1',
        }),
        false
      );

      // Fallback rules: redirect on popup-blocked / unsupported outside iframe with usable storage
      assert.equal(shouldFallbackToRedirectOnPopupError('auth/popup-blocked', { inIframe: false }), true);
      assert.equal(
        shouldFallbackToRedirectOnPopupError('auth/popup-blocked', { inIframe: false, storageAvailable: false }),
        false
      );
      assert.equal(
        shouldFallbackToRedirectOnPopupError('auth/operation-not-supported-in-this-environment', { inIframe: false }),
        true
      );
      assert.equal(shouldFallbackToRedirectOnPopupError('auth/popup-blocked', { inIframe: true }), false);
      assert.equal(shouldFallbackToRedirectOnPopupError('auth/popup-closed-by-user', { inIframe: false }), false);
      assert.equal(shouldFallbackToRedirectOnPopupError('auth/cancelled-popup-request', { inIframe: false }), false);
      assert.equal(shouldFallbackToRedirectOnPopupError('auth/unauthorized-domain', { inIframe: false }), false);

      // Recovery-action classification
      assert.equal(isStorageOrRedirectError({ code: 'auth/missing-initial-state' }), true);
      assert.equal(isStorageOrRedirectError({ code: 'auth/web-storage-unsupported' }), true);
      assert.equal(isStorageOrRedirectError({ code: 'auth/popup-blocked' }), true);
      assert.equal(isStorageOrRedirectError(new Error('Error 403: disallowed_useragent')), true);
      assert.equal(isStorageOrRedirectError(new Error('Error 400: redirect_uri_mismatch')), true);
      assert.equal(isStorageOrRedirectError({ code: 'auth/invalid-credential' }), false);

      // Android in-app Chrome breakout URL
      const androidWvUa = 'Mozilla/5.0 (Linux; Android 13; Pixel 7; wv) AppleWebKit/537.36 Version/4.0 Chrome/116.0.0.0 Mobile Safari/537.36';
      assert.equal(
        buildOpenInExternalBrowserUrl('https://projectx-yahia1337.wasmer.app/login?next=/dashboard', androidWvUa),
        'intent://projectx-yahia1337.wasmer.app/login?next=/dashboard#Intent;scheme=https;package=com.android.chrome;S.browser_fallback_url=https%3A%2F%2Fprojectx-yahia1337.wasmer.app%2Flogin%3Fnext%3D%2Fdashboard;end'
      );
      assert.equal(buildOpenInExternalBrowserUrl('javascript:alert(1)', androidWvUa), null);
      assert.equal(buildOpenInExternalBrowserUrl('http://example.com', androidWvUa), null);
      assert.equal(
        buildOpenInExternalBrowserUrl('https://projectx-yahia1337.wasmer.app/', 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) Instagram 300.0'),
        null
      );
      assert.equal(
        buildOpenInExternalBrowserUrl('https://projectx-yahia1337.wasmer.app/', 'Mozilla/5.0 (Linux; Android 13) AppleWebKit/537.36 Chrome/116.0.0.0 Mobile Safari/537.36'),
        null
      );

      // Pending return path sanitization, storage roundtrip, one-time consumption & TTL
      assert.equal(sanitizeOAuthReturnPath('/dashboard?tab=coach#top'), '/dashboard?tab=coach#top');
      assert.equal(sanitizeOAuthReturnPath('//evil.com/phish'), '/');
      assert.equal(sanitizeOAuthReturnPath('https://evil.com'), '/');

      const store = new Map<string, string>();
      const memStorage = {
        getItem: (k: string) => store.get(k) ?? null,
        setItem: (k: string, v: string) => {
          store.set(k, v);
        },
        removeItem: (k: string) => {
          store.delete(k);
        },
      };
      savePendingOAuthReturn(memStorage, '/?invite=123', 1_000_000);
      const restored = consumePendingOAuthReturn(memStorage, 1_005_000);
      assert.equal(restored?.returnPath, '/?invite=123');
      assert.equal(restored?.returnToWorkspace, true);
      assert.equal(consumePendingOAuthReturn(memStorage, 1_005_001), null);
      savePendingOAuthReturn(memStorage, '/expired', 1_000_000);
      assert.equal(consumePendingOAuthReturn(memStorage, 2_000_000), null);

      // User-safe messages for all required error codes
      const ctx = {
        projectId: 'fluentra-457a1',
        authDomain: 'projectx-4-ixp5.onrender.com',
        hostname: 'projectx-4-ixp5.onrender.com',
      };
      const expectedCodes = [
        'auth/popup-closed-by-user',
        'auth/popup-blocked',
        'auth/cancelled-popup-request',
        'auth/unauthorized-domain',
        'auth/operation-not-allowed',
        'auth/invalid-credential',
        'auth/network-request-failed',
        'auth/redirect-cancelled-by-user',
        'auth/missing-initial-state',
        'auth/web-storage-unsupported',
      ];
      for (const code of expectedCodes) {
        const msg = formatFirebaseAuthError({ code, message: `Firebase: Error (${code}). Stack: internal` }, ctx);
        assert.ok(msg.length > 15, `Expected friendly message for ${code}`);
        assert.ok(!msg.includes('Stack:'), `Must not leak stack trace for ${code}`);
        assert.ok(!msg.includes('AIzaSy'), `Must not leak API key for ${code}`);
      }
    });

    await check('Breakout room WebRTC hash produces unique <=20-char codes without collisions', () => {
      const mainCode = computeWebRtcRoomCode('fluentra_call_cs_1234567890abcd');
      const bo1 = computeWebRtcRoomCode('fluentra_call_cs_1234567890abcd__bo_1');
      const bo2 = computeWebRtcRoomCode('fluentra_call_cs_1234567890abcd__bo_2');
      const otherSession = computeWebRtcRoomCode('fluentra_call_cs_zzzz567890abcd__bo_1');
      for (const code of [mainCode, bo1, bo2, otherSession]) {
        assert.ok(code.length > 0 && code.length <= 20);
        assert.match(code, /^[A-Z0-9]+$/);
      }
      const uniqueSet = new Set([mainCode, bo1, bo2, otherSession]);
      assert.equal(uniqueSet.size, 4);
    });

    await check('POST /api/connect/calls/room-token enforces auth and returns breakout sub-room names', async () => {
      const unauth = await fetch(`${baseUrl}/api/connect/calls/room-token`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ sessionId: 'cs_breakout_test', breakoutId: 'bo_1' }),
      });
      assert.equal(unauth.status, 401);

      const ok = await fetch(`${baseUrl}/api/connect/calls/room-token`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${ACTIVE_STUDENT_TOKEN}`,
        },
        body: JSON.stringify({
          sessionId: 'cs_breakout_test',
          breakoutId: 'bo_1',
          displayName: 'Host',
        }),
      });
      assert.equal(ok.status, 200);
      const body = (await ok.json()) as { ok?: boolean; roomName?: string };
      assert.equal(body.ok, true);
      assert.equal(body.roomName, 'fluentra_call_cs_breakout_test__bo_1');
    });

    await check('Zoom Engine WS orchestrates waiting room, host lock/mute, breakouts, captions, reactions & polls securely', async () => {
      resetConnectWsForTests();
      resetConnectCallRegistryForTests();

      const createResp = await fetch(`${baseUrl}/api/connect/calls/create`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${ACTIVE_STUDENT_TOKEN}`,
        },
        body: JSON.stringify({
          callType: 'video',
          mode: 'group',
          invitedParticipantIds: ['stu_peer_1', 'stu_third'],
          topic: 'Zoom Engine Verification Room',
          maxParticipants: 8,
          waitingRoomEnabled: true,
          hostRole: 'teacher',
          hostName: 'Teacher Host',
        }),
      });
      assert.equal(createResp.status, 200);
      const created = (await createResp.json()) as { sessionId: string };
      const sid = created.sessionId;
      assert.ok(sid);

      const wsUrl = baseUrl.replace(/^http:/, 'ws:') + '/api/connect-ws';
      const connectAuthed = async (token: string, name: string, role = 'student') => {
        const ws = new WebSocket(wsUrl);
        await new Promise<void>((resolve, reject) => {
          ws.once('open', () => resolve());
          ws.once('error', reject);
        });
        const authedPromise = new Promise<void>((resolve, reject) => {
          const timer = setTimeout(() => reject(new Error('WS auth timeout')), 2000);
          const onMsg = (raw: WebSocket.RawData) => {
            const m = JSON.parse(raw.toString()) as { type?: string };
            if (m.type === 'authenticated') {
              clearTimeout(timer);
              ws.off('message', onMsg);
              resolve();
            }
          };
          ws.on('message', onMsg);
        });
        ws.send(JSON.stringify({ type: 'auth', idToken: token, displayName: name, role }));
        await authedPromise;
        return ws;
      };

      const waitForMsg = (
        ws: WebSocket,
        predicate: (m: Record<string, unknown>) => boolean,
        label: string
      ) =>
        new Promise<Record<string, unknown>>((resolve, reject) => {
          const timer = setTimeout(() => {
            ws.off('message', handler);
            reject(new Error(`Timed out waiting for WS message: ${label}`));
          }, 2500);
          const handler = (raw: WebSocket.RawData) => {
            try {
              const m = JSON.parse(raw.toString()) as Record<string, unknown>;
              if (predicate(m)) {
                clearTimeout(timer);
                ws.off('message', handler);
                resolve(m);
              }
            } catch {
              // ignore
            }
          };
          ws.on('message', handler);
        });

      const hostWs = await connectAuthed(ACTIVE_STUDENT_TOKEN, 'Teacher Host', 'teacher');
      const peerWs = await connectAuthed(PEER_STUDENT_TOKEN, 'Student Peer', 'student');
      const thirdWs = await connectAuthed(THIRD_STUDENT_TOKEN, 'Late Student', 'student');

      try {
        // Host joins room
        const hostState1P = waitForMsg(hostWs, (m) => m.type === 'room_state', 'host initial room_state');
        hostWs.send(JSON.stringify({ type: 'room_join', sessionId: sid, waitingRoomEnabled: true, role: 'teacher' }));
        const hostState1 = await hostState1P;
        const r1 = hostState1.room as { waitingRoomEnabled?: boolean; roleByUid?: Record<string, string> };
        assert.equal(r1.waitingRoomEnabled, true);
        assert.equal(r1.roleByUid?.stu_active, 'teacher');

        // Peer attempts join -> enters waiting room
        const peerWaitP = waitForMsg(peerWs, (m) => m.type === 'room_waiting', 'peer waiting screen');
        const hostWaitListP = waitForMsg(
          hostWs,
          (m) => m.type === 'room_state' && Array.isArray((m.room as { waitingUsers?: unknown[] })?.waitingUsers) && ((m.room as { waitingUsers: unknown[] }).waitingUsers.length === 1),
          'host waitingUsers updated'
        );
        peerWs.send(JSON.stringify({ type: 'room_join', sessionId: sid }));
        await Promise.all([peerWaitP, hostWaitListP]);

        // Non-host spoof attempt cannot self-admit or lock room
        peerWs.send(JSON.stringify({ type: 'host_waiting_decision', sessionId: sid, decision: 'admit', targetUid: 'stu_peer_1' }));
        peerWs.send(JSON.stringify({ type: 'host_room_settings', sessionId: sid, locked: true }));
        await new Promise((r) => setTimeout(r, 80));

        // Host admits peer
        const peerAdmitP = waitForMsg(peerWs, (m) => m.type === 'room_admitted', 'peer admitted');
        const hostAdmitStateP = waitForMsg(
          hostWs,
          (m) => m.type === 'room_state' && Array.isArray((m.room as { joinedUids?: string[] })?.joinedUids) && ((m.room as { joinedUids: string[] }).joinedUids.includes('stu_peer_1')),
          'host sees admitted peer'
        );
        hostWs.send(JSON.stringify({ type: 'host_waiting_decision', sessionId: sid, decision: 'admit', targetUid: 'stu_peer_1' }));
        await Promise.all([peerAdmitP, hostAdmitStateP]);

        // Host Mute All -> peer receives force mute
        const forceMuteP = waitForMsg(peerWs, (m) => m.type === 'room_force_mute', 'peer receives force mute');
        hostWs.send(JSON.stringify({ type: 'host_mute_participant', sessionId: sid, all: true }));
        await forceMuteP;

        // Host locks room -> 3rd user rejected both on WS and REST join
        const lockStateP = waitForMsg(
          hostWs,
          (m) => m.type === 'room_state' && (m.room as { locked?: boolean })?.locked === true,
          'room locked'
        );
        hostWs.send(JSON.stringify({ type: 'host_room_settings', sessionId: sid, locked: true }));
        await lockStateP;

        const thirdRejectedP = waitForMsg(thirdWs, (m) => m.type === 'room_rejected', '3rd user rejected by lock');
        thirdWs.send(JSON.stringify({ type: 'room_join', sessionId: sid }));
        await thirdRejectedP;

        // Breakout rooms: create, move peer, broadcast, close_all
        const boOpenP = waitForMsg(
          peerWs,
          (m) => m.type === 'room_state' && (m.room as { breakoutActive?: boolean })?.breakoutActive === true,
          'breakouts open'
        );
        hostWs.send(
          JSON.stringify({
            type: 'host_breakout_manage',
            sessionId: sid,
            action: 'create_and_open',
            rooms: [
              { id: 'bo_1', name: 'Pair Room A', topic: 'Travel' },
              { id: 'bo_2', name: 'Pair Room B', topic: 'Business' },
            ],
          })
        );
        await boOpenP;

        const boMoveP = waitForMsg(
          hostWs,
          (m) =>
            m.type === 'room_state' &&
            Array.isArray((m.room as { breakoutRooms?: Array<{ id: string; participantUids: string[] }> })?.breakoutRooms) &&
            (m.room as { breakoutRooms: Array<{ id: string; participantUids: string[] }> }).breakoutRooms[0]?.participantUids.includes('stu_peer_1'),
          'peer moved to bo_1'
        );
        peerWs.send(JSON.stringify({ type: 'room_breakout_move', sessionId: sid, targetBreakoutId: 'bo_1' }));
        await boMoveP;

        const boBroadcastP = waitForMsg(
          peerWs,
          (m) => m.type === 'room_breakout_broadcast' && m.message === 'Two minutes remaining!',
          'breakout broadcast received'
        );
        hostWs.send(
          JSON.stringify({
            type: 'host_breakout_manage',
            sessionId: sid,
            action: 'broadcast',
            broadcastText: 'Two minutes remaining!',
          })
        );
        await boBroadcastP;

        const boCloseP = waitForMsg(
          peerWs,
          (m) => m.type === 'room_state' && (m.room as { breakoutActive?: boolean })?.breakoutActive === false,
          'breakouts closed'
        );
        hostWs.send(JSON.stringify({ type: 'host_breakout_manage', sessionId: sid, action: 'close_all' }));
        await boCloseP;

        // Live caption, reaction & poll flow
        const capP = waitForMsg(
          hostWs,
          (m) => m.type === 'room_caption' && m.text === 'Hello everyone from breakout!' && m.uid === 'stu_peer_1',
          'live caption relayed'
        );
        peerWs.send(JSON.stringify({ type: 'room_caption', sessionId: sid, text: 'Hello everyone from breakout!', isFinal: true }));
        await capP;

        const rxP = waitForMsg(
          hostWs,
          (m) => m.type === 'room_reaction' && m.emoji === '👏' && m.uid === 'stu_peer_1',
          'reaction relayed'
        );
        peerWs.send(JSON.stringify({ type: 'room_reaction', sessionId: sid, emoji: '👏' }));
        await rxP;

        const pollCreateP = waitForMsg(
          peerWs,
          (m) => m.type === 'room_state' && Boolean((m.room as { activePoll?: { question?: string } })?.activePoll?.question),
          'poll created'
        );
        hostWs.send(
          JSON.stringify({
            type: 'room_poll',
            sessionId: sid,
            action: 'create',
            question: 'Which topic next?',
            options: ['Interviews', 'Daily Fluency'],
          })
        );
        await pollCreateP;

        const pollVoteP = waitForMsg(
          hostWs,
          (m) => {
            const p = (m.room as { activePoll?: { options?: Array<{ voterUids: string[] }> } })?.activePoll;
            return Boolean(p?.options?.[1]?.voterUids?.includes('stu_peer_1'));
          },
          'poll vote synced'
        );
        peerWs.send(JSON.stringify({ type: 'room_poll', sessionId: sid, action: 'vote', optionId: 'opt_2' }));
        await pollVoteP;
      } finally {
        hostWs.close();
        peerWs.close();
        thirdWs.close();
      }
    });

    await check('End-to-End Encryption (ECDH P-256 + HKDF + AES-256-GCM) protects messages, attachments, and passphrase backups', async () => {
      clearE2eeCachesForTests();
      const alice = await generateIdentityKeyPair('alice_uid');
      const bob = await generateIdentityKeyPair('bob_uid');
      const eve = await generateIdentityKeyPair('eve_uid');

      assert.notEqual(alice.keyFingerprint, bob.keyFingerprint);
      const safetyA = await computePairSafetyCode(alice.publicKeySpki, bob.publicKeySpki);
      const safetyB = await computePairSafetyCode(bob.publicKeySpki, alice.publicKeySpki);
      assert.equal(safetyA, safetyB);

      const convId = directConversationId('alice_uid', 'bob_uid');
      const participants = canonicalPairIds('alice_uid', 'bob_uid');
      const secretText = 'Top-secret IELTS prep note: Practice cue card #4 at 10am UTC!';

      const envelope = await encryptDirectPayload({
        conversationId: convId,
        senderUid: 'alice_uid',
        recipientUid: 'bob_uid',
        myIdentity: alice,
        recipientPubKeySpki: bob.publicKeySpki,
        recipientKeyId: bob.keyFingerprint,
        payload: { v: 1, t: secretText, ts: Date.now() },
      });

      assert.equal(envelope.e2eeVersion, 1);
      assert.ok(!envelope.ciphertext.includes('Top-secret'));
      assert.ok(!envelope.ciphertext.includes('IELTS'));

      // Recipient (Bob) decrypts cleanly
      const bobDec = await decryptDirectPayload({
        conversationId: convId,
        senderId: 'alice_uid',
        participantIds: participants,
        currentUid: 'bob_uid',
        localIdentities: [bob],
        envelope,
      });
      assert.equal(bobDec.ok, true);
      if (bobDec.ok) assert.equal(bobDec.payload.t, secretText);

      // Sender (Alice) decrypts her own sent message cleanly
      const aliceDec = await decryptDirectPayload({
        conversationId: convId,
        senderId: 'alice_uid',
        participantIds: participants,
        currentUid: 'alice_uid',
        localIdentities: [alice],
        envelope,
      });
      assert.equal(aliceDec.ok, true);
      if (aliceDec.ok) assert.equal(aliceDec.payload.t, secretText);

      // Unauthorized eavesdropper (Eve) fails with missing_key
      const eveDec = await decryptDirectPayload({
        conversationId: convId,
        senderId: 'alice_uid',
        participantIds: participants,
        currentUid: 'eve_uid',
        localIdentities: [eve],
        envelope,
      });
      assert.equal(eveDec.ok, false);
      if (!eveDec.ok) assert.equal(eveDec.reason, 'missing_key');

      // Ciphertext transplant across conversations fails AAD authentication tag
      const wrongConvDec = await decryptDirectPayload({
        conversationId: 'dm_other_conv',
        senderId: 'alice_uid',
        participantIds: participants,
        currentUid: 'bob_uid',
        localIdentities: [bob],
        envelope,
      });
      assert.equal(wrongConvDec.ok, false);
      if (!wrongConvDec.ok) assert.equal(wrongConvDec.reason, 'tampered');

      // Compact sidebar preview envelope encrypts and decrypts for both peers
      const compact = await encodeCompactLastMessageEnvelope({
        conversationId: convId,
        senderUid: 'alice_uid',
        recipientUid: 'bob_uid',
        myIdentity: alice,
        recipientPubKeySpki: bob.publicKeySpki,
        recipientKeyId: bob.keyFingerprint,
        previewText: secretText,
      });
      assert.ok(!compact.includes('IELTS'));
      const bobPreview = await decodeCompactLastMessageEnvelope({
        compact,
        conversationId: convId,
        currentUid: 'bob_uid',
        localIdentities: [bob],
      });
      assert.equal(bobPreview, secretText.slice(0, 140));

      // Attachment binary encryption & decryption
      const rawFile = new Uint8Array(Buffer.from('Confidential student essay PDF bytes', 'utf8'));
      const encFile = await encryptAttachmentBytes(rawFile);
      assert.ok(!Buffer.from(encFile.encryptedBase64, 'base64').toString('utf8').includes('Confidential'));
      const decFile = await decryptAttachmentBytes({
        encryptedBase64: encFile.encryptedBase64,
        fileKeyB64: encFile.fileKeyB64,
        fileIvB64: encFile.fileIvB64,
      });
      assert.deepEqual(Buffer.from(decFile), Buffer.from(rawFile));

      // Passphrase backup & cross-device restore
      const backupJson = await exportEncryptedKeyBackup(bob, 'correct-horse-battery');
      clearE2eeCachesForTests();
      await assert.rejects(() => importEncryptedKeyBackup('bob_uid', backupJson, 'wrong-passphrase'));
      const restoredBob = await importEncryptedKeyBackup('bob_uid', backupJson, 'correct-horse-battery');
      assert.equal(restoredBob.keyFingerprint, bob.keyFingerprint);
      const bobAfterRestore = await decryptDirectPayload({
        conversationId: convId,
        senderId: 'alice_uid',
        participantIds: participants,
        currentUid: 'bob_uid',
        localIdentities: [restoredBob],
        envelope,
      });
      assert.equal(bobAfterRestore.ok, true);
      if (bobAfterRestore.ok) assert.equal(bobAfterRestore.payload.t, secretText);
    });
  } finally {
    resetConnectCallRegistryForTests();
    resetConnectWsForTests();
    httpServer.close();
  }

  console.log(`\nAll ${passed} Fluentra Connect tests passed!`);
}

runTests().catch((err) => {
  console.error('Connect test failure:', err);
  process.exit(1);
});
