import assert from 'node:assert/strict';
import type { AddressInfo } from 'node:net';
import WebSocket from 'ws';

process.env.NODE_ENV = 'test';
process.env.FLUENTRA_ISOLATED_TEST = '1';
process.env.FLUENTRA_NO_AUTOSTART = '1';

import {
  buildMeetingInvitationText,
  extractMeetingIdFromInput,
  MEETING_ID_RE,
} from '../src/types/meeting.ts';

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
  return `${header}.${payload}.synthetic_sig_meet_suite`;
}

function connectWs(
  wsUrl: string,
  origin: string,
  ip: string
): Promise<{
  ws: WebSocket;
  next: (predicate: (msg: Record<string, unknown>) => boolean, timeoutMs?: number) => Promise<Record<string, unknown>>;
  send: (payload: Record<string, unknown>) => void;
}> {
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(wsUrl, {
      headers: {
        Origin: origin,
        'X-Fluentra-Test-Ip': ip,
      },
    });
    const queue: Record<string, unknown>[] = [];
    const waiters: Array<{
      pred: (msg: Record<string, unknown>) => boolean;
      res: (msg: Record<string, unknown>) => void;
      rej: (err: Error) => void;
      timer: NodeJS.Timeout;
    }> = [];

    ws.on('message', (raw) => {
      let msg: Record<string, unknown>;
      try {
        msg = JSON.parse(raw.toString()) as Record<string, unknown>;
      } catch {
        return;
      }
      const idx = waiters.findIndex((w) => w.pred(msg));
      if (idx >= 0) {
        const w = waiters.splice(idx, 1)[0];
        clearTimeout(w.timer);
        w.res(msg);
      } else {
        queue.push(msg);
      }
    });

    ws.once('open', () => {
      resolve({
        ws,
        send: (payload) => ws.send(JSON.stringify(payload)),
        next: (predicate, timeoutMs = 4000) => {
          const existingIdx = queue.findIndex(predicate);
          if (existingIdx >= 0) {
            return Promise.resolve(queue.splice(existingIdx, 1)[0]);
          }
          return new Promise((res, rej) => {
            const timer = setTimeout(() => {
              const i = waiters.findIndex((x) => x.timer === timer);
              if (i >= 0) waiters.splice(i, 1);
              rej(new Error(`Timed out waiting for WS message after ${timeoutMs}ms`));
            }, timeoutMs);
            waiters.push({ pred: predicate, res, rej, timer });
          });
        },
      });
    });

    ws.once('error', reject);
  });
}

async function run() {
  let passed = 0;
  const pass = (name: string) => {
    passed += 1;
    console.log(`  PASS [${String(passed).padStart(2, '0')}] ${name}`);
  };

  console.log('\n=== FLUENTRA ZOOM-STYLE MEETING LINKS & WEBRTC SIGNALING TEST SUITE ===\n');

  const projectId = process.env.FIREBASE_PROJECT_ID || 'fluentra-457a1';
  const HOST_UID = 'host_uid_secret_123';
  const MEMBER_UID = 'member_uid_456';
  const HOST_TOKEN = makeSyntheticJwt(HOST_UID, 'host@test.local', projectId);
  const MEMBER_TOKEN = makeSyntheticJwt(MEMBER_UID, 'member@test.local', projectId);

  const { createFluentraHttpServer, resetSecurityStateForTests } = await import('../server.ts');

  const { httpServer } = createFluentraHttpServer({
    verifyToken: (tok) => {
      if (tok === HOST_TOKEN) return { uid: HOST_UID, email: 'host@test.local', emailVerified: true };
      if (tok === MEMBER_TOKEN) return { uid: MEMBER_UID, email: 'member@test.local', emailVerified: true };
      return null;
    },
    resolveRole: () => 'student',
    getDailySpeakingLimitSeconds: () => 900,
  });

  await new Promise<void>((resolve) => httpServer.listen(0, '127.0.0.1', resolve));
  const port = (httpServer.address() as AddressInfo).port;
  const baseUrl = `http://127.0.0.1:${port}`;
  const wsUrl = `ws://127.0.0.1:${port}/api/meet-ws`;
  resetSecurityStateForTests();

  let ipSeq = 10;
  const nextIp = () => `203.0.113.${ipSeq++}`;
  const getCsrf = async (ip: string) => {
    const r = await fetch(`${baseUrl}/api/csrf-token`, {
      headers: { Origin: baseUrl, 'X-Fluentra-Test-Ip': ip },
    });
    const d = (await r.json()) as { token: string };
    return d.token;
  };
  const postJson = async (
    path: string,
    body: Record<string, unknown>,
    opts?: { token?: string; ip?: string }
  ) => {
    const ip = opts?.ip || nextIp();
    const csrf = await getCsrf(ip);
    return fetch(`${baseUrl}${path}`, {
      method: 'POST',
      headers: {
        Origin: baseUrl,
        'Content-Type': 'application/json',
        'X-Requested-With': 'Fluentra',
        'X-CSRF-Token': csrf,
        'X-Fluentra-Test-Ip': ip,
        ...(opts?.token ? { Authorization: `Bearer ${opts.token}` } : {}),
      },
      body: JSON.stringify(body),
    });
  };

  try {
    // 1. Invitation formatting and URL parser helpers
    {
      const txt = buildMeetingInvitationText({
        title: 'Fluency Sync',
        hostName: 'Alex Host',
        meetingId: 'AbC123Xy9Z',
        passcode: 'FLU99',
      });
      assert.ok(txt.includes("You're invited to a Fluentra meeting!"));
      assert.ok(txt.includes('Meeting: Fluency Sync'));
      assert.ok(txt.includes('Host: Alex Host'));
      assert.ok(txt.includes('/meet/AbC123Xy9Z'));
      assert.ok(txt.includes('Passcode: FLU99'));
      assert.equal(extractMeetingIdFromInput('https://fluentra.app/meet/AbC123Xy9Z/lobby?x=1'), 'AbC123Xy9Z');
      assert.equal(extractMeetingIdFromInput('AbC123Xy9Z'), 'AbC123Xy9Z');
      assert.equal(extractMeetingIdFromInput('not a link'), null);
      pass('Invitation text format and meeting link parser match specification');
    }

    // 2. Unauthenticated user cannot create meetings
    {
      const r = await postJson('/api/meetings', { title: 'Nope', type: 'instant' });
      assert.equal(r.status, 401);
      pass('Unauthenticated meeting creation rejected with 401');
    }

    // 3. Create instant, scheduled, and personal rooms (reuse + regenerate)
    let personalId = '';
    {
      const p1 = await postJson(
        '/api/meetings',
        { title: 'Alex Personal Room', type: 'personal', passcode: 'ROOM77', waitingRoomEnabled: true },
        { token: HOST_TOKEN }
      );
      assert.equal(p1.status, 201);
      const p1Json = (await p1.json()) as { meeting: { meetingId: string; passcodePreview: string } };
      assert.ok(MEETING_ID_RE.test(p1Json.meeting.meetingId));
      personalId = p1Json.meeting.meetingId;

      const p2 = await postJson(
        '/api/meetings',
        { title: 'Alex Personal Room Updated', type: 'personal' },
        { token: HOST_TOKEN }
      );
      assert.equal(p2.status, 200);
      const p2Json = (await p2.json()) as { meeting: { meetingId: string }; reused: boolean };
      assert.equal(p2Json.reused, true);
      assert.equal(p2Json.meeting.meetingId, personalId);

      const p3 = await postJson(
        '/api/meetings',
        { title: 'Alex Personal Room Fresh', type: 'personal', regeneratePersonalId: true },
        { token: HOST_TOKEN }
      );
      assert.equal(p3.status, 201);
      const p3Json = (await p3.json()) as { meeting: { meetingId: string }; reused: boolean };
      assert.equal(p3Json.reused, false);
      assert.notEqual(p3Json.meeting.meetingId, personalId);

      const sched = await postJson(
        '/api/meetings',
        {
          title: 'IELTS Prep Live',
          type: 'scheduled',
          scheduledAtIso: new Date(Date.now() + 3600_000).toISOString(),
          durationMinutes: 45,
        },
        { token: HOST_TOKEN }
      );
      assert.equal(sched.status, 201);
      pass('Instant, scheduled, and personal meeting room reuse/regeneration verified');
    }

    // 4. Public GET hides raw UIDs and passcode hash/preview
    const instantRes = await postJson(
      '/api/meetings',
      {
        title: 'Secure Live Room',
        type: 'instant',
        passcode: 'SAFE2026',
        allowGuests: true,
        waitingRoomEnabled: true,
        hostName: 'Alex Host',
      },
      { token: HOST_TOKEN }
    );
    assert.equal(instantRes.status, 201);
    const instantJson = (await instantRes.json()) as { meeting: { meetingId: string } };
    const meetingId = instantJson.meeting.meetingId;
    {
      const pubRes = await fetch(`${baseUrl}/api/meetings/${meetingId}`, {
        headers: { Origin: baseUrl, 'X-Fluentra-Test-Ip': nextIp() },
      });
      assert.equal(pubRes.status, 200);
      const rawText = await pubRes.text();
      assert.equal(rawText.includes(HOST_UID), false);
      assert.equal(rawText.includes('SAFE2026'), false);
      assert.equal(rawText.includes('passcodePreview'), false);
      assert.equal(rawText.includes('hash'), false);
      pass('Public meeting metadata exposes zero internal UIDs or passcode values');
    }

    // 5. Passcode validation & brute-force lockout
    {
      const attackerIp = nextIp();
      const missing = await postJson(
        `/api/meetings/${meetingId}/join`,
        { displayName: 'Intruder' },
        { ip: attackerIp }
      );
      assert.equal(missing.status, 403);
      assert.equal(((await missing.json()) as { code: string }).code, 'PASSCODE_REQUIRED');

      for (let i = 0; i < 6; i += 1) {
        const bad = await postJson(
          `/api/meetings/${meetingId}/join`,
          { displayName: 'Intruder', passcode: `WRONG${i}` },
          { ip: attackerIp }
        );
        assert.equal(bad.status, 403);
      }
      const locked = await postJson(
        `/api/meetings/${meetingId}/join`,
        { displayName: 'Intruder', passcode: 'SAFE2026' },
        { ip: attackerIp }
      );
      assert.equal(locked.status, 429);
      assert.equal(((await locked.json()) as { code: string }).code, 'PASSCODE_LOCKED');
      pass('Passcode check and per-IP brute-force lockout enforced');
    }

    // 6. requireAuth & allowGuests enforcement
    {
      const authOnlyRes = await postJson(
        '/api/meetings',
        { title: 'Members Only', type: 'instant', requireAuth: true },
        { token: HOST_TOKEN }
      );
      const authOnlyId = ((await authOnlyRes.json()) as { meeting: { meetingId: string } }).meeting.meetingId;
      const g1 = await postJson(`/api/meetings/${authOnlyId}/join`, { displayName: 'Guest Bob' });
      assert.equal(g1.status, 401);
      assert.equal(((await g1.json()) as { code: string }).code, 'AUTH_REQUIRED');

      const noGuestRes = await postJson(
        '/api/meetings',
        { title: 'No Guests', type: 'instant', allowGuests: false, requireAuth: false },
        { token: HOST_TOKEN }
      );
      const noGuestId = ((await noGuestRes.json()) as { meeting: { meetingId: string } }).meeting.meetingId;
      const g2 = await postJson(`/api/meetings/${noGuestId}/join`, { displayName: 'Guest Eve' });
      assert.equal(g2.status, 403);
      assert.equal(((await g2.json()) as { code: string }).code, 'GUESTS_DISABLED');
      pass('requireAuth (401) and allowGuests=false (403) enforced server-side');
    }

    // 7. Full Multi-Client Real WebSocket Flow (Host + Guest + Member/Co-Host)
    {
      const hostJoinRes = await postJson(
        `/api/meetings/${meetingId}/join`,
        { displayName: 'Alex Host' },
        { token: HOST_TOKEN }
      );
      assert.equal(hostJoinRes.status, 200);
      const hostJoin = (await hostJoinRes.json()) as {
        participantId: string;
        meetToken: string;
        entryState: string;
        role: string;
      };
      assert.equal(hostJoin.role, 'host');
      assert.equal(hostJoin.entryState, 'admitted');

      const guestJoinRes = await postJson(`/api/meetings/${meetingId}/join`, {
        displayName: 'Maya Guest',
        passcode: 'SAFE2026',
      });
      assert.equal(guestJoinRes.status, 200);
      const guestJoin = (await guestJoinRes.json()) as {
        participantId: string;
        meetToken: string;
        entryState: string;
        isGuest: boolean;
      };
      assert.equal(guestJoin.isGuest, true);
      assert.equal(guestJoin.entryState, 'waiting');

      const memberJoinRes = await postJson(
        `/api/meetings/${meetingId}/join`,
        { displayName: 'Sam Member', passcode: 'SAFE2026' },
        { token: MEMBER_TOKEN }
      );
      assert.equal(memberJoinRes.status, 200);
      const memberJoin = (await memberJoinRes.json()) as {
        participantId: string;
        meetToken: string;
        entryState: string;
      };
      assert.equal(memberJoin.entryState, 'waiting');

      const hostWs = await connectWs(wsUrl, baseUrl, nextIp());
      const guestWs = await connectWs(wsUrl, baseUrl, nextIp());
      const memberWs = await connectWs(wsUrl, baseUrl, nextIp());

      try {
        hostWs.send({ type: 'join', meetToken: hostJoin.meetToken });
        const hostJoined = await hostWs.next((m) => m.type === 'joined');
        assert.equal(hostJoined.role, 'host');

        guestWs.send({ type: 'join', meetToken: guestJoin.meetToken });
        await guestWs.next((m) => m.type === 'waiting_room');

        memberWs.send({ type: 'join', meetToken: memberJoin.meetToken });
        await memberWs.next((m) => m.type === 'waiting_room');

        // Host sees both in waiting list & admits both
        const waitState = await hostWs.next(
          (m) =>
            m.type === 'room_state' &&
            Array.isArray((m.room as { waitingList?: unknown[] }).waitingList) &&
            ((m.room as { waitingList: unknown[] }).waitingList.length === 2)
        );
        assert.ok(waitState);

        hostWs.send({ type: 'waiting_decision', decision: 'admit_all' });
        await guestWs.next((m) => m.type === 'admitted');
        await memberWs.next((m) => m.type === 'admitted');
        pass('Waiting room holds guest & member until host admits them');

        // Real WebRTC Offer/Answer/ICE relay between Host and Guest
        hostWs.send({ type: 'webrtc_offer', to: guestJoin.participantId, sdp: 'v=0-fake-offer-sdp' });
        const gotOffer = await guestWs.next((m) => m.type === 'webrtc_offer');
        assert.equal(gotOffer.from, hostJoin.participantId);
        assert.equal(gotOffer.sdp, 'v=0-fake-offer-sdp');

        guestWs.send({ type: 'webrtc_answer', to: hostJoin.participantId, sdp: 'v=0-fake-answer-sdp' });
        const gotAnswer = await hostWs.next((m) => m.type === 'webrtc_answer');
        assert.equal(gotAnswer.from, guestJoin.participantId);
        assert.equal(gotAnswer.sdp, 'v=0-fake-answer-sdp');

        hostWs.send({
          type: 'webrtc_ice',
          to: guestJoin.participantId,
          candidate: { candidate: 'candidate:1 1 UDP 2122252543 192.0.2.1 50000 typ host' },
        });
        const gotIce = await guestWs.next((m) => m.type === 'webrtc_ice');
        assert.equal(gotIce.from, hostJoin.participantId);
        pass('Multi-peer WebRTC offer/answer/ICE relay works between host and guest');

        // Chat broadcast
        guestWs.send({ type: 'chat_message', text: 'Hello everyone!' });
        const hostChat = await hostWs.next((m) => m.type === 'chat_message');
        assert.equal((hostChat.message as { text: string }).text, 'Hello everyone!');
        pass('In-meeting chat broadcasts live to admitted participants');

        // Force mute guest
        hostWs.send({ type: 'host_mute', targetParticipantId: guestJoin.participantId });
        const muted = await guestWs.next((m) => m.type === 'force_mute');
        assert.equal(muted.byName, 'Alex Host');

        // Promote member to co-host & verify co-host can lock meeting
        hostWs.send({ type: 'host_cohost', targetParticipantId: memberJoin.participantId, assign: true });
        const roleEv = await memberWs.next((m) => m.type === 'role_changed');
        assert.equal(roleEv.role, 'cohost');

        memberWs.send({ type: 'host_settings', locked: true });
        await hostWs.next(
          (m) => m.type === 'room_state' && Boolean((m.room as { locked?: boolean }).locked) === true
        );
        const lateJoin = await postJson(`/api/meetings/${meetingId}/join`, {
          displayName: 'Late Comer',
          passcode: 'SAFE2026',
        });
        assert.equal(lateJoin.status, 423);
        assert.equal(((await lateJoin.json()) as { code: string }).code, 'MEETING_LOCKED');
        pass('Host mute, co-host promotion, and meeting lock (423) enforced server-side');

        // Remove guest & confirm rejoin is blocked
        hostWs.send({ type: 'host_remove', targetParticipantId: guestJoin.participantId });
        await guestWs.next((m) => m.type === 'removed');
        const rejoinBlocked = await postJson(`/api/meetings/${meetingId}/join`, {
          displayName: 'Maya Guest',
          passcode: 'SAFE2026',
          existingMeetToken: guestJoin.meetToken,
        });
        assert.equal(rejoinBlocked.status, 403);
        assert.equal(((await rejoinBlocked.json()) as { code: string }).code, 'PARTICIPANT_REMOVED');

        // Host ends meeting for everyone
        hostWs.send({ type: 'host_end_all' });
        await memberWs.next((m) => m.type === 'meeting_ended');
        const afterEnd = await postJson(`/api/meetings/${meetingId}/join`, {
          displayName: 'After End',
          passcode: 'SAFE2026',
        });
        assert.equal(afterEnd.status, 410);
        assert.equal(((await afterEnd.json()) as { code: string }).code, 'MEETING_ENDED');
        pass('Participant removal blocks rejoin and End-for-Everyone closes all sessions');
      } finally {
        hostWs.ws.close();
        guestWs.ws.close();
        memberWs.ws.close();
      }
    }

    console.log(`\nALL ${passed} MEETING LINK TESTS PASSED.\n`);
  } finally {
    await new Promise<void>((resolve) => httpServer.close(() => resolve()));
  }
}

run().catch((err) => {
  console.error('\nMEETING LINKS TEST FAILED:', err);
  process.exit(1);
});
