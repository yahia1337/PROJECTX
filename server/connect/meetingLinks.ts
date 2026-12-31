import { createHmac, randomBytes, scryptSync, timingSafeEqual } from 'node:crypto';
import type { IncomingMessage, Server } from 'node:http';
import type { Express, Request, RequestHandler, Response } from 'express';
import { WebSocketServer, type RawData, type WebSocket as WsSocket } from 'ws';
import {
  endLiveKitRoom,
  getLiveKitRuntimeConfig,
  isLiveKitConfigured,
  mintLiveKitParticipantToken,
  removeLiveKitParticipant,
} from './livekitService.ts';

export type ServerMeetingType = 'instant' | 'scheduled' | 'personal';
export type ServerMeetingStatus = 'active' | 'scheduled' | 'ended';
export type ServerMeetingRole = 'host' | 'cohost' | 'participant';

interface PasscodeRecord {
  salt: string;
  hash: string;
}

interface StoredMeetingParticipant {
  participantId: string;
  uid: string | null;
  displayName: string;
  avatarUrl?: string;
  role: ServerMeetingRole;
  isGuest: boolean;
  micMuted: boolean;
  camOff: boolean;
  screenSharing: boolean;
  handRaised: boolean;
  joinedAtMs: number;
}

interface StoredWaitingEntry {
  participantId: string;
  uid: string | null;
  displayName: string;
  avatarUrl?: string;
  isGuest: boolean;
  requestedAtMs: number;
}

interface StoredChatMessage {
  id: string;
  participantId: string;
  senderName: string;
  senderRole: ServerMeetingRole;
  text: string;
  ts: number;
}

interface StoredMeeting {
  meetingId: string;
  roomName: string;
  title: string;
  hostUid: string;
  hostName: string;
  hostAvatarUrl?: string;
  type: ServerMeetingType;
  status: ServerMeetingStatus;
  scheduledAtIso: string | null;
  durationMinutes: number | null;
  expiresAtMs: number | null;
  passcode: PasscodeRecord | null;
  hostPasscodePreview: string | null;
  allowGuests: boolean;
  requireAuth: boolean;
  waitingRoomEnabled: boolean;
  locked: boolean;
  maxParticipants: number;
  createdAtMs: number;
  coHostParticipantIds: Set<string>;
  coHostUids: Set<string>;
  admittedParticipantIds: Set<string>;
  kickedParticipantIds: Set<string>;
  kickedUids: Set<string>;
  participants: Map<string, StoredMeetingParticipant>;
  waitingList: Map<string, StoredWaitingEntry>;
  chatHistory: StoredChatMessage[];
  failedPasscodesByIp: Map<string, { count: number; lockedUntilMs: number }>;
}

interface MeetWsClient {
  ws: WsSocket;
  meetingId: string;
  participantId: string;
  uid: string | null;
  displayName: string;
  avatarUrl?: string;
  role: ServerMeetingRole;
  isGuest: boolean;
  admitted: boolean;
  lastHeartbeatMs: number;
}

interface MeetTokenPayload {
  mid: string;
  pid: string;
  uid: string | null;
  name: string;
  av?: string;
  guest: boolean;
  role: ServerMeetingRole;
  exp: number;
}

export interface MeetingAuthUser {
  uid: string;
  email: string;
  emailVerified: boolean;
}

export interface MeetingAuthRequest extends Request {
  authUser?: MeetingAuthUser;
  authToken?: string;
}

export interface RegisterMeetingLinkRoutesOptions {
  app: Express;
  requireFirebaseAuth: RequestHandler;
  verifyIdToken: (idToken: string) => Promise<MeetingAuthUser | null>;
  createRateLimiter: RequestHandler;
  joinRateLimiter: RequestHandler;
  isIsolatedTestMode: () => boolean;
  getClientIp: (req: Request | IncomingMessage) => string;
}

export interface AttachMeetWsOptions {
  httpServer: Server;
  isAllowedOrigin: (req: IncomingMessage, isWs?: boolean) => boolean;
  checkRateLimit: (bucket: string, ip: string, max: number, windowMs: number) => { allowed: boolean };
  getClientIp: (req: IncomingMessage) => string;
  recordSecurityEvent: (
    eventType: string,
    severity: 'low' | 'medium' | 'high',
    ip: string,
    path: string,
    detail: string
  ) => void;
  isIsolatedTestMode: () => boolean;
}

const MEETING_ID_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnpqrstuvwxyz23456789';
const MEETING_ID_RE = /^[A-Za-z0-9]{8,16}$/;
const SAFE_AVATAR_RE = /^https:\/\/[^\s"'<>]+$/i;
const MAX_CHAT_HISTORY = 100;
const MEET_TOKEN_TTL_MS = 6 * 60 * 60 * 1000;
const MAX_PASSCODE_FAILURES = 6;
const PASSCODE_LOCK_MS = 5 * 60 * 1000;

const MEET_TOKEN_SECRET = process.env.MEET_TOKEN_SECRET?.trim() || randomBytes(32).toString('hex');

const meetingsById = new Map<string, StoredMeeting>();
const personalMeetingIdByHostUid = new Map<string, string>();
const wsClientsByMeetingId = new Map<string, Set<MeetWsClient>>();
let meetStaleTimer: NodeJS.Timeout | null = null;

function generateSecureMeetingId(length = 10): string {
  const bytes = randomBytes(length * 2);
  let out = '';
  for (let i = 0; i < bytes.length && out.length < length; i += 1) {
    out += MEETING_ID_ALPHABET[bytes[i] % MEETING_ID_ALPHABET.length];
  }
  while (out.length < length) {
    out += MEETING_ID_ALPHABET[randomBytes(1)[0] % MEETING_ID_ALPHABET.length];
  }
  return out;
}

function allocateUniqueMeetingId(): string {
  for (let attempt = 0; attempt < 20; attempt += 1) {
    const candidate = generateSecureMeetingId(10);
    if (!meetingsById.has(candidate)) return candidate;
  }
  return generateSecureMeetingId(12);
}

function sanitizeText(val: unknown, maxLen: number): string {
  if (typeof val !== 'string') return '';
  return val.replace(/[\u0000-\u001f\u007f<>]+/g, '').trim().slice(0, maxLen);
}

function sanitizeAvatarUrl(val: unknown): string | undefined {
  if (typeof val !== 'string') return undefined;
  const trimmed = val.trim().slice(0, 500);
  if (!trimmed || !SAFE_AVATAR_RE.test(trimmed)) return undefined;
  return trimmed;
}

function hashPasscode(passcode: string): PasscodeRecord {
  const salt = randomBytes(16).toString('hex');
  const hash = scryptSync(passcode, salt, 32).toString('hex');
  return { salt, hash };
}

function verifyPasscode(record: PasscodeRecord, candidate: string): boolean {
  try {
    const actual = scryptSync(candidate, record.salt, 32);
    const expected = Buffer.from(record.hash, 'hex');
    if (actual.length !== expected.length) return false;
    return timingSafeEqual(actual, expected);
  } catch {
    return false;
  }
}

function signMeetToken(payload: MeetTokenPayload): string {
  const encoded = Buffer.from(JSON.stringify(payload), 'utf8').toString('base64url');
  const sig = createHmac('sha256', MEET_TOKEN_SECRET).update(encoded).digest('base64url');
  return `${encoded}.${sig}`;
}

function verifyMeetToken(token: string): MeetTokenPayload | null {
  if (!token || typeof token !== 'string') return null;
  const parts = token.split('.');
  if (parts.length !== 2) return null;
  const [encoded, sig] = parts;
  if (!encoded || !sig) return null;
  try {
    const expected = createHmac('sha256', MEET_TOKEN_SECRET).update(encoded).digest();
    const provided = Buffer.from(sig, 'base64url');
    if (expected.length !== provided.length || !timingSafeEqual(expected, provided)) {
      return null;
    }
    const parsed = JSON.parse(Buffer.from(encoded, 'base64url').toString('utf8')) as MeetTokenPayload;
    if (
      !parsed ||
      typeof parsed.mid !== 'string' ||
      !MEETING_ID_RE.test(parsed.mid) ||
      typeof parsed.pid !== 'string' ||
      !parsed.pid.startsWith('mp_') ||
      typeof parsed.exp !== 'number' ||
      Date.now() > parsed.exp
    ) {
      return null;
    }
    return parsed;
  } catch {
    return null;
  }
}

function isMeetingExpired(m: StoredMeeting): boolean {
  return Boolean(m.expiresAtMs !== null && Date.now() > m.expiresAtMs);
}

function getEffectiveRole(m: StoredMeeting, uid: string | null, participantId: string): ServerMeetingRole {
  if (uid && uid === m.hostUid) return 'host';
  if ((uid && m.coHostUids.has(uid)) || m.coHostParticipantIds.has(participantId)) return 'cohost';
  return 'participant';
}

function isModeratorRole(role: ServerMeetingRole): boolean {
  return role === 'host' || role === 'cohost';
}

function toPublicMeetingInfo(
  m: StoredMeeting,
  viewerUid: string | null = null,
  viewerPid: string | null = null
) {
  const lk = getLiveKitRuntimeConfig();
  const isHost = Boolean(viewerUid && viewerUid === m.hostUid);
  const isCoHost = Boolean(
    (viewerUid && m.coHostUids.has(viewerUid)) ||
      (viewerPid && m.coHostParticipantIds.has(viewerPid))
  );
  return {
    meetingId: m.meetingId,
    title: m.title,
    hostName: m.hostName,
    ...(m.hostAvatarUrl ? { hostAvatarUrl: m.hostAvatarUrl } : {}),
    type: m.type,
    status: m.status,
    scheduledAtIso: m.scheduledAtIso,
    durationMinutes: m.durationMinutes,
    expiresAtMs: m.expiresAtMs,
    isExpired: isMeetingExpired(m),
    requiresPasscode: Boolean(m.passcode),
    allowGuests: m.allowGuests,
    requireAuth: m.requireAuth,
    waitingRoomEnabled: m.waitingRoomEnabled,
    locked: m.locked,
    maxParticipants: m.maxParticipants,
    participantCount: m.participants.size,
    isHost,
    isCoHost,
    livekitConfigured: isLiveKitConfigured(lk),
    createdAtMs: m.createdAtMs,
  };
}

function toHostMeetingSummary(m: StoredMeeting) {
  return {
    ...toPublicMeetingInfo(m, m.hostUid, null),
    ...(m.hostPasscodePreview ? { passcodePreview: m.hostPasscodePreview } : {}),
  };
}

function serializeRoomState(m: StoredMeeting, includeWaitingList: boolean, includeChat = false) {
  return {
    meetingId: m.meetingId,
    title: m.title,
    hostName: m.hostName,
    ...(m.hostAvatarUrl ? { hostAvatarUrl: m.hostAvatarUrl } : {}),
    type: m.type,
    status: m.status,
    locked: m.locked,
    allowGuests: m.allowGuests,
    requireAuth: m.requireAuth,
    waitingRoomEnabled: m.waitingRoomEnabled,
    maxParticipants: m.maxParticipants,
    expiresAtMs: m.expiresAtMs,
    participants: Array.from(m.participants.values()).map((p) => ({
      participantId: p.participantId,
      displayName: p.displayName,
      ...(p.avatarUrl ? { avatarUrl: p.avatarUrl } : {}),
      role: getEffectiveRole(m, p.uid, p.participantId),
      isGuest: p.isGuest,
      micMuted: p.micMuted,
      camOff: p.camOff,
      screenSharing: p.screenSharing,
      handRaised: p.handRaised,
      joinedAtMs: p.joinedAtMs,
    })),
    waitingList: includeWaitingList
      ? Array.from(m.waitingList.values()).map((w) => ({
          participantId: w.participantId,
          displayName: w.displayName,
          isGuest: w.isGuest,
          requestedAtMs: w.requestedAtMs,
        }))
      : [],
    ...(includeChat ? { chatHistory: m.chatHistory.slice(-MAX_CHAT_HISTORY) } : {}),
  };
}

function sendMeetJson(ws: WsSocket, payload: Record<string, unknown>): void {
  if (ws.readyState === ws.OPEN) {
    ws.send(JSON.stringify(payload));
  }
}

function broadcastMeetingState(m: StoredMeeting): void {
  const clients = wsClientsByMeetingId.get(m.meetingId);
  if (!clients || clients.size === 0) return;
  const modPayload = JSON.stringify({
    type: 'room_state',
    room: serializeRoomState(m, true, false),
  });
  const memberPayload = JSON.stringify({
    type: 'room_state',
    room: serializeRoomState(m, false, false),
  });
  for (const client of clients) {
    if (client.ws.readyState !== client.ws.OPEN || !client.admitted) continue;
    const role = getEffectiveRole(m, client.uid, client.participantId);
    client.role = role;
    client.ws.send(isModeratorRole(role) ? modPayload : memberPayload);
  }
}

function broadcastToMeetingAdmitted(
  meetingId: string,
  payload: Record<string, unknown>,
  excludeParticipantId?: string
): void {
  const clients = wsClientsByMeetingId.get(meetingId);
  if (!clients) return;
  const raw = JSON.stringify(payload);
  for (const client of clients) {
    if (!client.admitted || client.ws.readyState !== client.ws.OPEN) continue;
    if (excludeParticipantId && client.participantId === excludeParticipantId) continue;
    client.ws.send(raw);
  }
}

function findMeetingWsClients(meetingId: string, participantId: string): MeetWsClient[] {
  const clients = wsClientsByMeetingId.get(meetingId);
  if (!clients) return [];
  const out: MeetWsClient[] = [];
  for (const client of clients) {
    if (client.participantId === participantId) out.push(client);
  }
  return out;
}

async function resolveOptionalAuthUser(
  req: Request,
  verifyIdToken: (idToken: string) => Promise<MeetingAuthUser | null>
): Promise<MeetingAuthUser | null> {
  const authHeader = req.headers.authorization;
  if (!authHeader || typeof authHeader !== 'string' || !authHeader.startsWith('Bearer ')) {
    return null;
  }
  const token = authHeader.slice('Bearer '.length).trim();
  if (!token) return null;
  return await verifyIdToken(token);
}

export function resetMeetingLinksForTests(): void {
  if (meetStaleTimer) {
    clearInterval(meetStaleTimer);
    meetStaleTimer = null;
  }
  for (const set of wsClientsByMeetingId.values()) {
    for (const c of set) {
      try {
        c.ws.close();
      } catch {
        // ignore
      }
    }
  }
  wsClientsByMeetingId.clear();
  meetingsById.clear();
  personalMeetingIdByHostUid.clear();
}

export function registerMeetingLinkRoutes(opts: RegisterMeetingLinkRoutesOptions): void {
  const { app, requireFirebaseAuth, verifyIdToken, createRateLimiter, joinRateLimiter, getClientIp } = opts;

  // 1. Create a Zoom-style meeting link (instant, scheduled, or personal reusable room)
  app.post(
    '/api/meetings',
    createRateLimiter,
    requireFirebaseAuth,
    (req: MeetingAuthRequest, res: Response) => {
      const authUser = req.authUser;
      if (!authUser) {
        res.status(401).json({ error: 'Sign in to create a meeting link.' });
        return;
      }

      const body = req.body as {
        title?: unknown;
        type?: unknown;
        scheduledAtIso?: unknown;
        durationMinutes?: unknown;
        passcode?: unknown;
        expiresInHours?: unknown;
        maxParticipants?: unknown;
        allowGuests?: unknown;
        requireAuth?: unknown;
        waitingRoomEnabled?: unknown;
        hostName?: unknown;
        hostAvatarUrl?: unknown;
        regeneratePersonalId?: unknown;
      };

      const type: ServerMeetingType =
        body.type === 'scheduled' || body.type === 'personal' ? body.type : 'instant';
      const title =
        sanitizeText(body.title, 120) ||
        (type === 'personal'
          ? 'Personal Meeting Room'
          : type === 'scheduled'
            ? 'Scheduled Fluentra Meeting'
            : 'Fluentra Instant Meeting');
      const hostName = sanitizeText(body.hostName, 80) || authUser.email.split('@')[0] || 'Fluentra Host';
      const hostAvatarUrl = sanitizeAvatarUrl(body.hostAvatarUrl);

      const lk = getLiveKitRuntimeConfig();
      const maxAllowed = Math.max(8, lk.maxParticipants);
      const requestedMax = Number(body.maxParticipants);
      const maxParticipants = Number.isFinite(requestedMax)
        ? Math.max(2, Math.min(maxAllowed, Math.floor(requestedMax)))
        : Math.min(8, maxAllowed);

      const requireAuth = Boolean(body.requireAuth);
      const allowGuests = requireAuth ? false : body.allowGuests !== false;
      const waitingRoomEnabled = Boolean(body.waitingRoomEnabled);

      const rawPasscode = typeof body.passcode === 'string' ? body.passcode.trim().slice(0, 32) : '';
      if (rawPasscode && rawPasscode.length < 4) {
        res.status(400).json({ error: 'Passcode must be at least 4 characters (or leave empty).' });
        return;
      }

      let scheduledAtIso: string | null = null;
      let durationMinutes: number | null = null;
      if (type === 'scheduled') {
        if (typeof body.scheduledAtIso === 'string' && body.scheduledAtIso.trim()) {
          const parsed = Date.parse(body.scheduledAtIso.trim());
          if (!Number.isFinite(parsed)) {
            res.status(400).json({ error: 'Invalid scheduled date/time.' });
            return;
          }
          scheduledAtIso = new Date(parsed).toISOString();
        } else {
          scheduledAtIso = new Date(Date.now() + 60 * 60 * 1000).toISOString();
        }
        const dur = Number(body.durationMinutes);
        durationMinutes = Number.isFinite(dur) ? Math.max(15, Math.min(480, Math.floor(dur))) : 60;
      }

      let expiresAtMs: number | null = null;
      if (type !== 'personal') {
        if (body.expiresInHours === null) {
          expiresAtMs = null;
        } else {
          const hrs = Number(body.expiresInHours);
          const safeHrs = Number.isFinite(hrs) && hrs > 0 ? Math.min(24 * 30, hrs) : 24;
          if (type === 'scheduled' && scheduledAtIso) {
            const schedMs = Date.parse(scheduledAtIso);
            expiresAtMs = Math.max(Date.now(), schedMs) + safeHrs * 60 * 60 * 1000;
          } else {
            expiresAtMs = Date.now() + safeHrs * 60 * 60 * 1000;
          }
        }
      }

      // Reuse Personal Meeting Room per host unless regenerate requested
      if (type === 'personal' && !body.regeneratePersonalId) {
        const existingId = personalMeetingIdByHostUid.get(authUser.uid);
        const existing = existingId ? meetingsById.get(existingId) : undefined;
        if (existing && existing.hostUid === authUser.uid) {
          existing.title = title;
          existing.hostName = hostName;
          existing.hostAvatarUrl = hostAvatarUrl;
          existing.allowGuests = allowGuests;
          existing.requireAuth = requireAuth;
          existing.waitingRoomEnabled = waitingRoomEnabled;
          existing.maxParticipants = maxParticipants;
          existing.status = 'active';
          existing.locked = false;
          existing.expiresAtMs = null;
          if (rawPasscode) {
            existing.passcode = hashPasscode(rawPasscode);
            existing.hostPasscodePreview = rawPasscode;
          } else if (body.passcode === '') {
            existing.passcode = null;
            existing.hostPasscodePreview = null;
          }
          res.setHeader('Cache-Control', 'no-store');
          res.status(200).json({ ok: true, meeting: toHostMeetingSummary(existing), reused: true });
          return;
        }
      }

      const meetingId = allocateUniqueMeetingId();
      const meeting: StoredMeeting = {
        meetingId,
        roomName: `fluentra_call_meet_${meetingId}`,
        title,
        hostUid: authUser.uid,
        hostName,
        ...(hostAvatarUrl ? { hostAvatarUrl } : {}),
        type,
        status: type === 'scheduled' ? 'scheduled' : 'active',
        scheduledAtIso,
        durationMinutes,
        expiresAtMs,
        passcode: rawPasscode ? hashPasscode(rawPasscode) : null,
        hostPasscodePreview: rawPasscode || null,
        allowGuests,
        requireAuth,
        waitingRoomEnabled,
        locked: false,
        maxParticipants,
        createdAtMs: Date.now(),
        coHostParticipantIds: new Set(),
        coHostUids: new Set(),
        admittedParticipantIds: new Set(),
        kickedParticipantIds: new Set(),
        kickedUids: new Set(),
        participants: new Map(),
        waitingList: new Map(),
        chatHistory: [],
        failedPasscodesByIp: new Map(),
      };

      meetingsById.set(meetingId, meeting);
      if (type === 'personal') {
        const oldId = personalMeetingIdByHostUid.get(authUser.uid);
        if (oldId && oldId !== meetingId) {
          meetingsById.delete(oldId);
        }
        personalMeetingIdByHostUid.set(authUser.uid, meetingId);
      }

      res.setHeader('Cache-Control', 'no-store');
      res.status(201).json({ ok: true, meeting: toHostMeetingSummary(meeting), reused: false });
    }
  );

  // 2. Host's own meetings list (Instant, Scheduled, Personal Room)
  app.get(
    '/api/meetings/mine',
    requireFirebaseAuth,
    (req: MeetingAuthRequest, res: Response) => {
      const authUser = req.authUser;
      if (!authUser) {
        res.status(401).json({ error: 'Authentication required.' });
        return;
      }
      const list = Array.from(meetingsById.values())
        .filter((m) => m.hostUid === authUser.uid)
        .sort((a, b) => {
          if (a.type === 'personal' && b.type !== 'personal') return -1;
          if (b.type === 'personal' && a.type !== 'personal') return 1;
          return b.createdAtMs - a.createdAtMs;
        })
        .slice(0, 30)
        .map(toHostMeetingSummary);

      res.setHeader('Cache-Control', 'no-store');
      res.json({ ok: true, meetings: list });
    }
  );

  // 3. Public meeting metadata lookup (NO internal UIDs, NO passcode hash/value)
  app.get('/api/meetings/:meetingId', async (req: Request, res: Response) => {
    const meetingId = sanitizeText(req.params.meetingId, 20);
    if (!MEETING_ID_RE.test(meetingId)) {
      res.status(400).json({ error: 'Invalid meeting link format.' });
      return;
    }
    const meeting = meetingsById.get(meetingId);
    if (!meeting) {
      res.status(404).json({ error: 'Meeting not found or no longer available.' });
      return;
    }

    const viewer = await resolveOptionalAuthUser(req, verifyIdToken);
    res.setHeader('Cache-Control', 'no-store');
    res.json({
      ok: true,
      meeting:
        viewer && viewer.uid === meeting.hostUid
          ? toHostMeetingSummary(meeting)
          : toPublicMeetingInfo(meeting, viewer?.uid ?? null),
    });
  });

  // 4. Join meeting (supports BOTH authenticated Fluentra users and guests when permitted)
  app.post('/api/meetings/:meetingId/join', joinRateLimiter, async (req: Request, res: Response) => {
    const meetingId = sanitizeText(req.params.meetingId, 20);
    if (!MEETING_ID_RE.test(meetingId)) {
      res.status(400).json({ error: 'Invalid meeting link format.' });
      return;
    }
    const meeting = meetingsById.get(meetingId);
    if (!meeting) {
      res.status(404).json({ error: 'Meeting not found or no longer available.' });
      return;
    }
    if (meeting.status === 'ended') {
      res.status(410).json({ code: 'MEETING_ENDED', error: 'This meeting has been ended by the host.' });
      return;
    }
    if (isMeetingExpired(meeting)) {
      res.status(410).json({ code: 'MEETING_EXPIRED', error: 'This meeting link has expired.' });
      return;
    }

    const viewer = await resolveOptionalAuthUser(req, verifyIdToken);
    const body = req.body as {
      displayName?: unknown;
      avatarUrl?: unknown;
      passcode?: unknown;
      existingMeetToken?: unknown;
    };

    const existingPayload =
      typeof body.existingMeetToken === 'string' ? verifyMeetToken(body.existingMeetToken) : null;
    const validExisting =
      existingPayload && existingPayload.mid === meeting.meetingId ? existingPayload : null;

    const isHost = Boolean(viewer && viewer.uid === meeting.hostUid);
    const isCoHost = Boolean(
      (viewer && meeting.coHostUids.has(viewer.uid)) ||
        (validExisting && meeting.coHostParticipantIds.has(validExisting.pid))
    );
    const isModerator = isHost || isCoHost;

    // Require sign-in enforcement
    if (!viewer && meeting.requireAuth) {
      res.status(401).json({
        code: 'AUTH_REQUIRED',
        error: 'The host requires participants to sign in with a Fluentra account to join this meeting.',
      });
      return;
    }

    // Guest access enforcement
    if (!viewer && !meeting.allowGuests) {
      res.status(403).json({
        code: 'GUESTS_DISABLED',
        error: 'Guest access is disabled for this meeting. Please sign in to continue.',
      });
      return;
    }

    // Check if kicked
    if (
      !isHost &&
      ((viewer && meeting.kickedUids.has(viewer.uid)) ||
        (validExisting && meeting.kickedParticipantIds.has(validExisting.pid)))
    ) {
      res.status(403).json({
        code: 'PARTICIPANT_REMOVED',
        error: 'You were removed from this meeting by the host.',
      });
      return;
    }

    // Meeting lock enforcement
    const alreadyAdmitted = Boolean(validExisting && meeting.admittedParticipantIds.has(validExisting.pid));
    if (meeting.locked && !isModerator && !alreadyAdmitted) {
      res.status(423).json({
        code: 'MEETING_LOCKED',
        error: 'This meeting is currently locked by the host.',
      });
      return;
    }

    // Passcode enforcement (host/cohost and already-admitted reconnects bypass)
    const ip = getClientIp(req);
    if (meeting.passcode && !isModerator && !alreadyAdmitted) {
      const failState = meeting.failedPasscodesByIp.get(ip);
      if (failState && Date.now() < failState.lockedUntilMs) {
        res.status(429).json({
          code: 'PASSCODE_LOCKED',
          error: 'Too many incorrect passcode attempts. Please wait a few minutes and try again.',
        });
        return;
      }
      const candidate = typeof body.passcode === 'string' ? body.passcode.trim() : '';
      if (!candidate) {
        res.status(403).json({
          code: 'PASSCODE_REQUIRED',
          error: 'Please enter the meeting passcode to join.',
        });
        return;
      }
      if (!verifyPasscode(meeting.passcode, candidate)) {
        const nextCount = (failState?.count || 0) + 1;
        meeting.failedPasscodesByIp.set(ip, {
          count: nextCount,
          lockedUntilMs: nextCount >= MAX_PASSCODE_FAILURES ? Date.now() + PASSCODE_LOCK_MS : 0,
        });
        res.status(403).json({
          code: 'INVALID_PASSCODE',
          error: 'Incorrect meeting passcode.',
        });
        return;
      }
      meeting.failedPasscodesByIp.delete(ip);
    }

    const displayName =
      sanitizeText(body.displayName, 60) ||
      (viewer ? viewer.email.split('@')[0] : '') ||
      (isHost ? meeting.hostName : '');
    if (!displayName || displayName.length < 2) {
      res.status(400).json({ error: 'Please enter a display name (at least 2 characters).' });
      return;
    }

    const avatarUrl = sanitizeAvatarUrl(body.avatarUrl) || (isHost ? meeting.hostAvatarUrl : undefined);
    const participantId = validExisting?.pid || `mp_${randomBytes(8).toString('hex')}`;
    const role: ServerMeetingRole = getEffectiveRole(meeting, viewer?.uid ?? null, participantId);

    // Capacity check (only for new entrants not already in room)
    if (
      !isModerator &&
      !meeting.participants.has(participantId) &&
      meeting.participants.size >= meeting.maxParticipants
    ) {
      res.status(409).json({
        code: 'MEETING_FULL',
        error: `This meeting has reached its limit of ${meeting.maxParticipants} participants.`,
      });
      return;
    }

    const entryState: 'admitted' | 'waiting' =
      isModerator || alreadyAdmitted || !meeting.waitingRoomEnabled ? 'admitted' : 'waiting';

    if (entryState === 'admitted') {
      meeting.admittedParticipantIds.add(participantId);
      if (meeting.status === 'scheduled' && isHost) {
        meeting.status = 'active';
      }
    }

    const meetToken = signMeetToken({
      mid: meeting.meetingId,
      pid: participantId,
      uid: viewer?.uid ?? null,
      name: displayName,
      ...(avatarUrl ? { av: avatarUrl } : {}),
      guest: !viewer,
      role,
      exp: Date.now() + MEET_TOKEN_TTL_MS,
    });

    const lk = getLiveKitRuntimeConfig();
    let livekit: { token: string; wsUrl: string } | null = null;
    if (entryState === 'admitted' && isLiveKitConfigured(lk)) {
      livekit = await mintLiveKitParticipantToken({
        roomName: meeting.roomName,
        identity: participantId,
        displayName,
        isHost: isModeratorRole(role),
        ttlSeconds: 3600,
        metadata: { role, isGuest: String(!viewer) },
        configOverride: lk,
      });
    }

    res.setHeader('Cache-Control', 'no-store');
    res.json({
      ok: true,
      meetingId: meeting.meetingId,
      participantId,
      meetToken,
      role,
      isGuest: !viewer,
      displayName,
      entryState,
      meeting: isHost
        ? toHostMeetingSummary(meeting)
        : toPublicMeetingInfo(meeting, viewer?.uid ?? null, participantId),
      livekitConfigured: Boolean(livekit),
      livekitUrl: livekit?.wsUrl ?? null,
      livekitToken: livekit?.token ?? null,
    });
  });

  // 5. Update meeting settings (host or cohost for lock/waiting room; host only for guest/auth/passcode)
  app.post(
    '/api/meetings/:meetingId/settings',
    requireFirebaseAuth,
    (req: MeetingAuthRequest, res: Response) => {
      const authUser = req.authUser;
      const meetingId = sanitizeText(req.params.meetingId, 20);
      const meeting = meetingsById.get(meetingId);
      if (!meeting || !authUser) {
        res.status(404).json({ error: 'Meeting not found.' });
        return;
      }
      const isHost = meeting.hostUid === authUser.uid;
      const isCoHost = meeting.coHostUids.has(authUser.uid);
      if (!isHost && !isCoHost) {
        res.status(403).json({ error: 'Only the host or co-host can change meeting settings.' });
        return;
      }

      const body = req.body as {
        locked?: unknown;
        waitingRoomEnabled?: unknown;
        allowGuests?: unknown;
        requireAuth?: unknown;
        title?: unknown;
      };

      if (typeof body.locked === 'boolean') meeting.locked = body.locked;
      if (typeof body.waitingRoomEnabled === 'boolean') {
        meeting.waitingRoomEnabled = body.waitingRoomEnabled;
      }
      if (isHost) {
        if (typeof body.requireAuth === 'boolean') {
          meeting.requireAuth = body.requireAuth;
          if (meeting.requireAuth) meeting.allowGuests = false;
        }
        if (typeof body.allowGuests === 'boolean' && !meeting.requireAuth) {
          meeting.allowGuests = body.allowGuests;
        }
        if (typeof body.title === 'string') {
          const t = sanitizeText(body.title, 120);
          if (t) meeting.title = t;
        }
      }

      broadcastMeetingState(meeting);
      res.setHeader('Cache-Control', 'no-store');
      res.json({ ok: true, meeting: isHost ? toHostMeetingSummary(meeting) : toPublicMeetingInfo(meeting, authUser.uid) });
    }
  );

  // 6. End meeting for everyone (host only)
  app.post(
    '/api/meetings/:meetingId/end',
    requireFirebaseAuth,
    async (req: MeetingAuthRequest, res: Response) => {
      const authUser = req.authUser;
      const meetingId = sanitizeText(req.params.meetingId, 20);
      const meeting = meetingsById.get(meetingId);
      if (!meeting || !authUser) {
        res.status(404).json({ error: 'Meeting not found.' });
        return;
      }
      if (meeting.hostUid !== authUser.uid) {
        res.status(403).json({ error: 'Only the host can end the meeting for everyone.' });
        return;
      }

      await endMeetingInternal(meeting, 'The host ended the meeting for everyone.');
      res.json({ ok: true });
    }
  );
}

async function endMeetingInternal(meeting: StoredMeeting, reason: string): Promise<void> {
  meeting.status = 'ended';
  await endLiveKitRoom(meeting.roomName).catch(() => false);
  const clients = wsClientsByMeetingId.get(meeting.meetingId);
  if (clients) {
    for (const c of Array.from(clients)) {
      sendMeetJson(c.ws, { type: 'meeting_ended', meetingId: meeting.meetingId, reason });
      try {
        c.ws.close(1000, 'Meeting ended');
      } catch {
        // ignore
      }
    }
    wsClientsByMeetingId.delete(meeting.meetingId);
  }
  meeting.participants.clear();
  meeting.waitingList.clear();
}

export function attachMeetWebSocket(opts: AttachMeetWsOptions): void {
  const meetWss = new WebSocketServer({
    noServer: true,
    maxPayload: 256 * 1024,
  });

  if (!meetStaleTimer && !opts.isIsolatedTestMode()) {
    meetStaleTimer = setInterval(() => {
      const now = Date.now();
      for (const [mid, set] of Array.from(wsClientsByMeetingId.entries())) {
        const meeting = meetingsById.get(mid);
        for (const c of Array.from(set)) {
          if (now - c.lastHeartbeatMs > 90_000 || c.ws.readyState >= c.ws.CLOSING) {
            set.delete(c);
            if (meeting) {
              meeting.participants.delete(c.participantId);
              meeting.waitingList.delete(c.participantId);
            }
          }
        }
        if (set.size === 0) wsClientsByMeetingId.delete(mid);
        if (meeting) broadcastMeetingState(meeting);
      }
    }, 30_000);
    meetStaleTimer.unref?.();
  }

  opts.httpServer.on('upgrade', (req, socket, head) => {
    socket.on('error', () => {
      try {
        socket.destroy();
      } catch {
        // ignore
      }
    });
    try {
      const host = req.headers.host || 'localhost';
      const url = new URL(req.url || '/', `http://${host}`);
      if (url.pathname !== '/api/meet-ws') return;

      const ip = opts.getClientIp(req);
      if (!opts.isAllowedOrigin(req, true)) {
        opts.recordSecurityEvent('origin_block', 'high', ip, '/api/meet-ws', 'Rejected cross-origin meeting WS upgrade');
        socket.write('HTTP/1.1 403 Forbidden\r\n\r\n');
        socket.destroy();
        return;
      }

      const rl = opts.checkRateLimit('ws_meet', ip, 40, 60_000);
      if (!rl.allowed) {
        opts.recordSecurityEvent('ws_limit', 'medium', ip, '/api/meet-ws', 'Meeting WS rate limit exceeded');
        socket.write('HTTP/1.1 429 Too Many Requests\r\n\r\n');
        socket.destroy();
        return;
      }

      meetWss.handleUpgrade(req, socket, head, (ws) => {
        meetWss.emit('connection', ws, req);
      });
    } catch {
      socket.destroy();
    }
  });

  meetWss.on('connection', (ws: WsSocket) => {
    let client: MeetWsClient | null = null;

    const authDeadline = setTimeout(() => {
      if (!client && ws.readyState === ws.OPEN) {
        sendMeetJson(ws, { type: 'error', message: 'Authentication timed out.' });
        ws.close();
      }
    }, 8_000);

    const detachClient = () => {
      clearTimeout(authDeadline);
      if (!client) return;
      const active = client;
      client = null;
      const set = wsClientsByMeetingId.get(active.meetingId);
      if (set) {
        set.delete(active);
        if (set.size === 0) wsClientsByMeetingId.delete(active.meetingId);
      }
      const meeting = meetingsById.get(active.meetingId);
      if (!meeting) return;
      const stillConnected = findMeetingWsClients(active.meetingId, active.participantId).length > 0;
      if (!stillConnected) {
        meeting.participants.delete(active.participantId);
        meeting.waitingList.delete(active.participantId);
        broadcastToMeetingAdmitted(active.meetingId, {
          type: 'peer_left',
          participantId: active.participantId,
          displayName: active.displayName,
        });
        broadcastMeetingState(meeting);
      }
    };

    ws.on('message', async (rawData: RawData) => {
      let msg: Record<string, unknown>;
      try {
        msg = JSON.parse(rawData.toString()) as Record<string, unknown>;
      } catch {
        return;
      }
      const type = String(msg.type || '');

      if (type === 'join') {
        const token = typeof msg.meetToken === 'string' ? msg.meetToken : '';
        const payload = verifyMeetToken(token);
        if (!payload) {
          sendMeetJson(ws, { type: 'error', code: 'INVALID_TOKEN', message: 'Meeting session token is invalid or expired.' });
          ws.close();
          return;
        }
        const meeting = meetingsById.get(payload.mid);
        if (!meeting || meeting.status === 'ended' || isMeetingExpired(meeting)) {
          sendMeetJson(ws, { type: 'meeting_ended', meetingId: payload.mid, reason: 'This meeting is no longer active.' });
          ws.close();
          return;
        }
        if (meeting.kickedParticipantIds.has(payload.pid) || (payload.uid && meeting.kickedUids.has(payload.uid))) {
          sendMeetJson(ws, { type: 'removed', reason: 'You were removed from this meeting.' });
          ws.close();
          return;
        }

        clearTimeout(authDeadline);
        if (client) detachClient();

        const role = getEffectiveRole(meeting, payload.uid, payload.pid);
        const moderator = isModeratorRole(role);
        const admitted = moderator || meeting.admittedParticipantIds.has(payload.pid) || !meeting.waitingRoomEnabled;

        client = {
          ws,
          meetingId: meeting.meetingId,
          participantId: payload.pid,
          uid: payload.uid,
          displayName: payload.name,
          avatarUrl: payload.av,
          role,
          isGuest: payload.guest,
          admitted,
          lastHeartbeatMs: Date.now(),
        };

        let set = wsClientsByMeetingId.get(meeting.meetingId);
        if (!set) {
          set = new Set();
          wsClientsByMeetingId.set(meeting.meetingId, set);
        }
        set.add(client);

        if (!admitted) {
          meeting.waitingList.set(payload.pid, {
            participantId: payload.pid,
            uid: payload.uid,
            displayName: payload.name,
            avatarUrl: payload.av,
            isGuest: payload.guest,
            requestedAtMs: Date.now(),
          });
          sendMeetJson(ws, {
            type: 'waiting_room',
            meetingId: meeting.meetingId,
            title: meeting.title,
            hostName: meeting.hostName,
          });
          broadcastMeetingState(meeting);
          return;
        }

        meeting.admittedParticipantIds.add(payload.pid);
        meeting.waitingList.delete(payload.pid);
        meeting.participants.set(payload.pid, {
          participantId: payload.pid,
          uid: payload.uid,
          displayName: payload.name,
          avatarUrl: payload.av,
          role,
          isGuest: payload.guest,
          micMuted: Boolean(msg.micMuted),
          camOff: Boolean(msg.camOff),
          screenSharing: false,
          handRaised: false,
          joinedAtMs: Date.now(),
        });

        const existingPeers = Array.from(meeting.participants.values())
          .filter((p) => p.participantId !== payload.pid)
          .map((p) => ({
            participantId: p.participantId,
            displayName: p.displayName,
            role: getEffectiveRole(meeting, p.uid, p.participantId),
            isGuest: p.isGuest,
          }));

        sendMeetJson(ws, {
          type: 'joined',
          participantId: payload.pid,
          role,
          room: serializeRoomState(meeting, moderator, true),
          peers: existingPeers,
        });

        broadcastToMeetingAdmitted(
          meeting.meetingId,
          {
            type: 'peer_joined',
            participantId: payload.pid,
            displayName: payload.name,
            role,
            isGuest: payload.guest,
          },
          payload.pid
        );
        broadcastMeetingState(meeting);
        return;
      }

      if (!client) {
        sendMeetJson(ws, { type: 'error', message: 'Join with a valid meeting token first.' });
        return;
      }
      client.lastHeartbeatMs = Date.now();
      const meeting = meetingsById.get(client.meetingId);
      if (!meeting) return;

      if (type === 'ping') {
        sendMeetJson(ws, { type: 'pong', ts: Date.now() });
        return;
      }

      if (type === 'leave') {
        detachClient();
        return;
      }

      // Only admitted participants can signal WebRTC, update media state, or chat
      if (!client.admitted) return;

      const currentRole = getEffectiveRole(meeting, client.uid, client.participantId);
      client.role = currentRole;
      const isMod = isModeratorRole(currentRole);

      if (type === 'media_state') {
        const p = meeting.participants.get(client.participantId);
        if (p) {
          if (typeof msg.micMuted === 'boolean') p.micMuted = msg.micMuted;
          if (typeof msg.camOff === 'boolean') p.camOff = msg.camOff;
          if (typeof msg.screenSharing === 'boolean') p.screenSharing = msg.screenSharing;
          if (typeof msg.handRaised === 'boolean') p.handRaised = msg.handRaised;
          broadcastMeetingState(meeting);
        }
        return;
      }

      if (type === 'chat_message') {
        const text = sanitizeText(msg.text, 600);
        if (!text) return;
        const chatMsg: StoredChatMessage = {
          id: `cm_${Date.now().toString(36)}_${randomBytes(3).toString('hex')}`,
          participantId: client.participantId,
          senderName: client.displayName,
          senderRole: currentRole,
          text,
          ts: Date.now(),
        };
        meeting.chatHistory.push(chatMsg);
        if (meeting.chatHistory.length > MAX_CHAT_HISTORY) {
          meeting.chatHistory.splice(0, meeting.chatHistory.length - MAX_CHAT_HISTORY);
        }
        broadcastToMeetingAdmitted(meeting.meetingId, {
          type: 'chat_message',
          message: chatMsg,
        });
        return;
      }

      // Direct peer-to-peer WebRTC mesh signaling (glare-free, multi-participant!)
      if (type === 'webrtc_offer' || type === 'webrtc_answer' || type === 'webrtc_ice') {
        const toParticipantId = typeof msg.to === 'string' ? msg.to : '';
        if (!toParticipantId || toParticipantId === client.participantId) return;
        const targets = findMeetingWsClients(meeting.meetingId, toParticipantId);
        for (const t of targets) {
          if (!t.admitted) continue;
          sendMeetJson(t.ws, {
            type,
            from: client.participantId,
            fromName: client.displayName,
            ...(type === 'webrtc_ice' ? { candidate: msg.candidate } : { sdp: msg.sdp }),
          });
        }
        return;
      }

      // Host / Co-Host Controls
      if (type === 'waiting_decision' && isMod) {
        const decision = String(msg.decision || '');
        const lk = getLiveKitRuntimeConfig();

        const admitOne = async (targetPid: string) => {
          const w = meeting.waitingList.get(targetPid);
          if (!w) return;
          meeting.waitingList.delete(targetPid);
          meeting.admittedParticipantIds.add(targetPid);
          const role = getEffectiveRole(meeting, w.uid, targetPid);
          meeting.participants.set(targetPid, {
            participantId: targetPid,
            uid: w.uid,
            displayName: w.displayName,
            avatarUrl: w.avatarUrl,
            role,
            isGuest: w.isGuest,
            micMuted: false,
            camOff: false,
            screenSharing: false,
            handRaised: false,
            joinedAtMs: Date.now(),
          });

          let livekit: { token: string; wsUrl: string } | null = null;
          if (isLiveKitConfigured(lk)) {
            livekit = await mintLiveKitParticipantToken({
              roomName: meeting.roomName,
              identity: targetPid,
              displayName: w.displayName,
              isHost: isModeratorRole(role),
              ttlSeconds: 3600,
              metadata: { role, isGuest: String(w.isGuest) },
              configOverride: lk,
            }).catch(() => null);
          }

          const targetSockets = findMeetingWsClients(meeting.meetingId, targetPid);
          const existingPeers = Array.from(meeting.participants.values())
            .filter((p) => p.participantId !== targetPid)
            .map((p) => ({
              participantId: p.participantId,
              displayName: p.displayName,
              role: getEffectiveRole(meeting, p.uid, p.participantId),
              isGuest: p.isGuest,
            }));

          for (const ts of targetSockets) {
            ts.admitted = true;
            sendMeetJson(ts.ws, {
              type: 'admitted',
              meetingId: meeting.meetingId,
              room: serializeRoomState(meeting, isModeratorRole(role), true),
              peers: existingPeers,
              livekitConfigured: Boolean(livekit),
              livekitUrl: livekit?.wsUrl ?? null,
              livekitToken: livekit?.token ?? null,
            });
          }

          broadcastToMeetingAdmitted(
            meeting.meetingId,
            {
              type: 'peer_joined',
              participantId: targetPid,
              displayName: w.displayName,
              role,
              isGuest: w.isGuest,
            },
            targetPid
          );
        };

        if (decision === 'admit_all') {
          const ids = Array.from(meeting.waitingList.keys());
          for (const id of ids) {
            await admitOne(id);
          }
          broadcastMeetingState(meeting);
        } else if (decision === 'admit' && typeof msg.targetParticipantId === 'string') {
          await admitOne(msg.targetParticipantId);
          broadcastMeetingState(meeting);
        } else if (decision === 'reject' && typeof msg.targetParticipantId === 'string') {
          const targetPid = msg.targetParticipantId;
          meeting.waitingList.delete(targetPid);
          const targetSockets = findMeetingWsClients(meeting.meetingId, targetPid);
          for (const ts of targetSockets) {
            sendMeetJson(ts.ws, {
              type: 'rejected',
              reason: 'The host declined your request to join.',
            });
            try {
              ts.ws.close(1000, 'Rejected');
            } catch {
              // ignore
            }
          }
          broadcastMeetingState(meeting);
        }
        return;
      }

      if (type === 'host_settings' && isMod) {
        if (typeof msg.locked === 'boolean') meeting.locked = msg.locked;
        if (typeof msg.waitingRoomEnabled === 'boolean') {
          meeting.waitingRoomEnabled = msg.waitingRoomEnabled;
        }
        if (currentRole === 'host') {
          if (typeof msg.requireAuth === 'boolean') {
            meeting.requireAuth = msg.requireAuth;
            if (meeting.requireAuth) meeting.allowGuests = false;
          }
          if (typeof msg.allowGuests === 'boolean' && !meeting.requireAuth) {
            meeting.allowGuests = msg.allowGuests;
          }
        }
        broadcastMeetingState(meeting);
        return;
      }

      if (type === 'host_mute' && isMod) {
        const muteAll = Boolean(msg.all);
        if (muteAll) {
          for (const p of meeting.participants.values()) {
            if (p.participantId === client.participantId || p.role === 'host') continue;
            p.micMuted = true;
            for (const ts of findMeetingWsClients(meeting.meetingId, p.participantId)) {
              sendMeetJson(ts.ws, { type: 'force_mute', byName: client.displayName });
            }
          }
          broadcastMeetingState(meeting);
        } else if (typeof msg.targetParticipantId === 'string') {
          const target = meeting.participants.get(msg.targetParticipantId);
          if (!target || target.role === 'host') return;
          target.micMuted = true;
          for (const ts of findMeetingWsClients(meeting.meetingId, target.participantId)) {
            sendMeetJson(ts.ws, { type: 'force_mute', byName: client.displayName });
          }
          broadcastMeetingState(meeting);
        }
        return;
      }

      if (type === 'host_remove' && isMod && typeof msg.targetParticipantId === 'string') {
        const targetPid = msg.targetParticipantId;
        const target = meeting.participants.get(targetPid);
        if (!target || target.role === 'host' || targetPid === client.participantId) return;
        meeting.kickedParticipantIds.add(targetPid);
        if (target.uid) meeting.kickedUids.add(target.uid);
        meeting.admittedParticipantIds.delete(targetPid);
        meeting.coHostParticipantIds.delete(targetPid);
        if (target.uid) meeting.coHostUids.delete(target.uid);
        meeting.participants.delete(targetPid);
        meeting.waitingList.delete(targetPid);
        await removeLiveKitParticipant(meeting.roomName, targetPid).catch(() => false);
        for (const ts of findMeetingWsClients(meeting.meetingId, targetPid)) {
          sendMeetJson(ts.ws, { type: 'removed', reason: 'Removed by meeting host.' });
          try {
            ts.ws.close(1000, 'Removed');
          } catch {
            // ignore
          }
        }
        broadcastToMeetingAdmitted(meeting.meetingId, {
          type: 'peer_left',
          participantId: targetPid,
          displayName: target.displayName,
        });
        broadcastMeetingState(meeting);
        return;
      }

      if (type === 'host_cohost' && currentRole === 'host' && typeof msg.targetParticipantId === 'string') {
        const targetPid = msg.targetParticipantId;
        const target = meeting.participants.get(targetPid);
        if (!target || target.role === 'host') return;
        const assign = Boolean(msg.assign);
        if (assign) {
          meeting.coHostParticipantIds.add(targetPid);
          if (target.uid) meeting.coHostUids.add(target.uid);
          target.role = 'cohost';
        } else {
          meeting.coHostParticipantIds.delete(targetPid);
          if (target.uid) meeting.coHostUids.delete(target.uid);
          target.role = 'participant';
        }
        for (const ts of findMeetingWsClients(meeting.meetingId, targetPid)) {
          ts.role = target.role;
          sendMeetJson(ts.ws, { type: 'role_changed', role: target.role });
        }
        broadcastMeetingState(meeting);
        return;
      }

      if (type === 'host_end_all' && currentRole === 'host') {
        await endMeetingInternal(meeting, 'The host ended the meeting for everyone.');
      }
    });

    ws.on('close', detachClient);
    ws.on('error', detachClient);
  });
}
