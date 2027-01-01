import { createHash, randomBytes } from 'node:crypto';
import type { Express, Request, RequestHandler, Response } from 'express';
import { GoogleGenAI } from '@google/genai';
import {
  broadcastToUsers,
  clearMeetingRoom,
  getUserPresenceStatus,
  isMeetingLockedForUser,
  isUserAdmittedInMeeting,
  registerMeetingRoomHost,
} from './connectWs.ts';
import {
  endLiveKitRoom,
  getLiveKitRuntimeConfig,
  isLiveKitConfigured,
  mintLiveKitParticipantToken,
  removeLiveKitParticipant,
  verifyAndParseLiveKitWebhook,
} from './livekitService.ts';

const SAFE_ID_RE = /^[a-zA-Z0-9_-]{1,128}$/;
const ALLOWED_CEFR = new Set(['A1', 'A2', 'B1', 'B2', 'C1']);
const ALLOWED_ATTACHMENT_MIMES = new Set([
  'image/jpeg',
  'image/png',
  'image/webp',
  'application/pdf',
  'text/plain',
]);
const MAX_ATTACHMENT_BYTES = 480 * 1024; // ~480KB raw -> fits safely under 700KB base64 Firestore limit

export interface ConnectAuthRequest extends Request {
  authUser?: { uid: string; email: string; emailVerified: boolean };
  authToken?: string;
  rawBody?: string;
}

export interface CallInviteEntry {
  sessionId: string;
  roomName: string;
  hostId: string;
  expiresAtMs: number;
}

const activeInviteCodeRegistry = new Map<string, CallInviteEntry>();

export interface RegisterConnectRoutesOptions {
  app: Express;
  requireFirebaseAuth: RequestHandler;
  verifyTrialAccess: (
    user: { uid: string; email: string; emailVerified: boolean },
    token: string
  ) => Promise<{ allowed: boolean; error?: string }>;
  rateLimiter: RequestHandler;
  webhookRateLimit: RequestHandler;
  firebaseProjectId: string;
  firebaseDatabaseId: string;
  isIsolatedTestMode: () => boolean;
}

function sanitizeText(val: unknown, maxLen: number): string {
  if (typeof val !== 'string') return '';
  return val.replace(/[\u0000-\u001f\u007f<>]+/g, '').trim().slice(0, maxLen);
}

function firestoreDocUrl(projectId: string, dbId: string, path: string): string {
  const encodedPath = path
    .split('/')
    .map((s) => encodeURIComponent(s))
    .join('/');
  return `https://firestore.googleapis.com/v1/projects/${encodeURIComponent(projectId)}/databases/${encodeURIComponent(dbId)}/documents/${encodedPath}`;
}

function toFsValue(val: unknown): Record<string, unknown> {
  if (val === null || val === undefined) return { nullValue: null };
  if (typeof val === 'boolean') return { booleanValue: val };
  if (typeof val === 'number') {
    return Number.isInteger(val) ? { integerValue: String(val) } : { doubleValue: val };
  }
  if (val instanceof Date) {
    return { timestampValue: val.toISOString() };
  }
  if (typeof val === 'string') return { stringValue: val };
  if (Array.isArray(val)) {
    return { arrayValue: { values: val.map((item) => toFsValue(item)) } };
  }
  if (typeof val === 'object') {
    const fields: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(val as Record<string, unknown>)) {
      fields[k] = toFsValue(v);
    }
    return { mapValue: { fields } };
  }
  return { stringValue: String(val) };
}

function fromFsValue(field: unknown): unknown {
  if (!field || typeof field !== 'object') return null;
  const f = field as Record<string, unknown>;
  if ('nullValue' in f) return null;
  if ('booleanValue' in f) return Boolean(f.booleanValue);
  if ('stringValue' in f) return String(f.stringValue);
  if ('integerValue' in f) return Number(f.integerValue);
  if ('doubleValue' in f) return Number(f.doubleValue);
  if ('timestampValue' in f) return String(f.timestampValue);
  if ('arrayValue' in f) {
    const arr = (f.arrayValue as { values?: unknown[] } | undefined)?.values;
    return Array.isArray(arr) ? arr.map(fromFsValue) : [];
  }
  if ('mapValue' in f) {
    const fields = (f.mapValue as { fields?: Record<string, unknown> } | undefined)?.fields || {};
    const obj: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(fields)) {
      obj[k] = fromFsValue(v);
    }
    return obj;
  }
  return null;
}

function parseFsDoc(json: { fields?: Record<string, unknown> }): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(json.fields || {})) {
    out[k] = fromFsValue(v);
  }
  return out;
}

async function fetchFsDoc(
  projectId: string,
  dbId: string,
  docPath: string,
  idToken: string
): Promise<Record<string, unknown> | null> {
  if (!projectId || !dbId) return null;
  try {
    const resp = await fetch(firestoreDocUrl(projectId, dbId, docPath), {
      method: 'GET',
      headers: { Authorization: `Bearer ${idToken}` },
      signal: AbortSignal.timeout(6_000),
    });
    if (!resp.ok) return null;
    const json = (await resp.json()) as { fields?: Record<string, unknown> };
    return parseFsDoc(json);
  } catch {
    return null;
  }
}

async function commitFsDocCreate(
  projectId: string,
  dbId: string,
  docPath: string,
  idToken: string,
  scalarFields: Record<string, unknown>,
  serverTimeFields: string[]
): Promise<boolean> {
  if (!projectId || !dbId) return false;
  const fullName = `projects/${projectId}/databases/${dbId}/documents/${docPath}`;
  const fields: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(scalarFields)) {
    fields[k] = toFsValue(v);
  }
  const updateTransforms = serverTimeFields.map((fieldPath) => ({
    fieldPath,
    setToServerValue: 'REQUEST_TIME',
  }));
  const commitUrl = `https://firestore.googleapis.com/v1/projects/${encodeURIComponent(projectId)}/databases/${encodeURIComponent(dbId)}/documents:commit`;
  const resp = await fetch(commitUrl, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${idToken}`,
    },
    signal: AbortSignal.timeout(8_000),
    body: JSON.stringify({
      writes: [
        {
          update: { name: fullName, fields },
          updateTransforms,
          currentDocument: { exists: false },
        },
      ],
    }),
  });
  if (!resp.ok) {
    const errText = await resp.text().catch(() => '');
    console.error(`[connect] Firestore create failed for ${docPath} (${resp.status}):`, errText.slice(0, 280));
  }
  return resp.ok;
}

async function commitFsDocPatch(
  projectId: string,
  dbId: string,
  docPath: string,
  idToken: string,
  scalarFields: Record<string, unknown>,
  serverTimeFields: string[] = ['updatedAt']
): Promise<boolean> {
  if (!projectId || !dbId) return false;
  const fullName = `projects/${projectId}/databases/${dbId}/documents/${docPath}`;
  const fields: Record<string, unknown> = {};
  const fieldPaths: string[] = [];
  for (const [k, v] of Object.entries(scalarFields)) {
    fields[k] = toFsValue(v);
    fieldPaths.push(k);
  }
  const updateTransforms = serverTimeFields.map((fieldPath) => ({
    fieldPath,
    setToServerValue: 'REQUEST_TIME',
  }));
  const commitUrl = `https://firestore.googleapis.com/v1/projects/${encodeURIComponent(projectId)}/databases/${encodeURIComponent(dbId)}/documents:commit`;
  const resp = await fetch(commitUrl, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${idToken}`,
    },
    signal: AbortSignal.timeout(8_000),
    body: JSON.stringify({
      writes: [
        {
          update: { name: fullName, fields },
          updateMask: { fieldPaths },
          updateTransforms,
          currentDocument: { exists: true },
        },
      ],
    }),
  });
  if (!resp.ok) {
    const errText = await resp.text().catch(() => '');
    console.error(`[connect] Firestore patch failed for ${docPath} (${resp.status}):`, errText.slice(0, 280));
  }
  return resp.ok;
}

async function isBlockedPair(
  projectId: string,
  dbId: string,
  uidA: string,
  uidB: string,
  idToken: string
): Promise<boolean> {
  const [a, b] = await Promise.all([
    fetchFsDoc(projectId, dbId, `userBlocks/${uidA}_${uidB}`, idToken),
    fetchFsDoc(projectId, dbId, `userBlocks/${uidB}_${uidA}`, idToken),
  ]);
  return Boolean(a || b);
}

async function areFriendsPair(
  projectId: string,
  dbId: string,
  uidA: string,
  uidB: string,
  idToken: string
): Promise<boolean> {
  const [minUid, maxUid] = uidA < uidB ? [uidA, uidB] : [uidB, uidA];
  const doc = await fetchFsDoc(projectId, dbId, `friendships/${minUid}_${maxUid}`, idToken);
  return Boolean(doc);
}

export function validateAttachmentBuffer(
  mimeType: string,
  buf: Buffer
): { valid: boolean; reason?: string } {
  if (!ALLOWED_ATTACHMENT_MIMES.has(mimeType)) {
    return { valid: false, reason: 'Unsupported file type. Allowed: JPEG, PNG, WebP, PDF, or TXT.' };
  }
  if (buf.length === 0 || buf.length > MAX_ATTACHMENT_BYTES) {
    return { valid: false, reason: 'Attachment must be between 1 byte and 480 KB.' };
  }
  if (mimeType === 'image/jpeg') {
    if (buf.length < 3 || buf[0] !== 0xff || buf[1] !== 0xd8 || buf[2] !== 0xff) {
      return { valid: false, reason: 'File header does not match JPEG.' };
    }
    return { valid: true };
  }
  if (mimeType === 'image/png') {
    if (
      buf.length < 8 ||
      buf[0] !== 0x89 ||
      buf[1] !== 0x50 ||
      buf[2] !== 0x4e ||
      buf[3] !== 0x47
    ) {
      return { valid: false, reason: 'File header does not match PNG.' };
    }
    return { valid: true };
  }
  if (mimeType === 'image/webp') {
    const riff = buf.subarray(0, 4).toString('ascii');
    const webp = buf.subarray(8, 12).toString('ascii');
    if (buf.length < 12 || riff !== 'RIFF' || webp !== 'WEBP') {
      return { valid: false, reason: 'File header does not match WebP.' };
    }
    return { valid: true };
  }
  if (mimeType === 'application/pdf') {
    const head = buf.subarray(0, 5).toString('ascii');
    if (head !== '%PDF-') {
      return { valid: false, reason: 'File header does not match PDF.' };
    }
    return { valid: true };
  }
  if (mimeType === 'text/plain') {
    if (buf.includes(0)) {
      return { valid: false, reason: 'Binary content is not allowed in plain text files.' };
    }
    return { valid: true };
  }
  return { valid: false, reason: 'Unsupported file type.' };
}

const CALL_RING_TIMEOUT_MS = 45_000;
const activeRingingCallsByPair = new Map<
  string,
  { sessionId: string; expiresAtMs: number; timer: ReturnType<typeof setTimeout> }
>();
const ringingSessionTimers = new Map<
  string,
  { pairKeys: string[]; timer: ReturnType<typeof setTimeout> }
>();

function clearRingingCall(sessionId: string): void {
  const entry = ringingSessionTimers.get(sessionId);
  if (entry) {
    clearTimeout(entry.timer);
    for (const pairKey of entry.pairKeys) {
      const pairEntry = activeRingingCallsByPair.get(pairKey);
      if (pairEntry && pairEntry.sessionId === sessionId) {
        activeRingingCallsByPair.delete(pairKey);
      }
    }
    ringingSessionTimers.delete(sessionId);
  }
}

export function resetConnectCallRegistryForTests(): void {
  for (const [, entry] of ringingSessionTimers) {
    clearTimeout(entry.timer);
  }
  ringingSessionTimers.clear();
  activeRingingCallsByPair.clear();
  activeInviteCodeRegistry.clear();
}

export function registerConnectRoutes(opts: RegisterConnectRoutesOptions): void {
  const {
    app,
    requireFirebaseAuth,
    verifyTrialAccess,
    rateLimiter,
    webhookRateLimit,
    firebaseProjectId,
    firebaseDatabaseId,
    isIsolatedTestMode,
  } = opts;

  // 1. Public-safe Connect runtime capability discovery (NO secrets)
  app.get('/api/connect/config', requireFirebaseAuth, (_req: ConnectAuthRequest, res: Response) => {
    const lk = getLiveKitRuntimeConfig();
    const configured = isLiveKitConfigured(lk);
    res.setHeader('Cache-Control', 'no-store');
    res.json({
      livekitConfigured: configured,
      livekitUrl: configured ? lk.url : null,
      maxGroupParticipants: lk.maxParticipants,
      aiCoachAvailable: Boolean(process.env.GEMINI_API_KEY?.trim()),
      maxAttachmentBytes: MAX_ATTACHMENT_BYTES,
      allowedAttachmentMimes: Array.from(ALLOWED_ATTACHMENT_MIMES),
    });
  });

  // 2. Validate attachment upload before storing in participant-scoped Firestore doc
  app.post(
    '/api/connect/attachments/validate',
    rateLimiter,
    requireFirebaseAuth,
    async (req: ConnectAuthRequest, res: Response) => {
      const authUser = req.authUser;
      const idToken = req.authToken;
      if (!authUser || !idToken || !authUser.emailVerified) {
        res.status(401).json({ error: 'Verified account required to share attachments.' });
        return;
      }

      const body = req.body as {
        conversationId?: unknown;
        fileName?: unknown;
        mimeType?: unknown;
        dataBase64?: unknown;
      };
      const conversationId = sanitizeText(body.conversationId, 128);
      const fileName = sanitizeText(body.fileName, 140).replace(/[^\w.\- ()]/g, '_') || 'attachment';
      const mimeType = sanitizeText(body.mimeType, 80).toLowerCase();
      const rawBase64 = typeof body.dataBase64 === 'string' ? body.dataBase64.trim() : '';

      if (!SAFE_ID_RE.test(conversationId)) {
        res.status(400).json({ error: 'Invalid conversation ID.' });
        return;
      }
      if (!rawBase64 || rawBase64.length > 700_000) {
        res.status(400).json({ error: 'Attachment exceeds the 480 KB safe limit.' });
        return;
      }

      let buf: Buffer;
      try {
        buf = Buffer.from(rawBase64, 'base64');
      } catch {
        res.status(400).json({ error: 'Malformed base64 file data.' });
        return;
      }

      const check = validateAttachmentBuffer(mimeType, buf);
      if (!check.valid) {
        res.status(400).json({ error: check.reason || 'Invalid attachment.' });
        return;
      }

      if (!isIsolatedTestMode()) {
        const conv = await fetchFsDoc(
          firebaseProjectId,
          firebaseDatabaseId,
          `conversations/${conversationId}`,
          idToken
        );
        const participants = Array.isArray(conv?.participantIds) ? (conv.participantIds as string[]) : [];
        if (!participants.includes(authUser.uid)) {
          res.status(403).json({ error: 'You are not a participant of this conversation.' });
          return;
        }
      }

      const sha256 = createHash('sha256').update(buf).digest('hex').slice(0, 16);
      res.json({
        ok: true,
        fileName,
        mimeType,
        sizeBytes: buf.length,
        sha256,
      });
    }
  );

  // 3. Create 1-to-1, Group, or Speaking Partner Call + Mint Host LiveKit Token
  app.post(
    '/api/connect/calls/create',
    rateLimiter,
    requireFirebaseAuth,
    async (req: ConnectAuthRequest, res: Response) => {
      const authUser = req.authUser;
      const idToken = req.authToken;
      if (!authUser || !idToken || !authUser.emailVerified) {
        res.status(401).json({ error: 'Verified account required to start a call.' });
        return;
      }

      const trialCheck = await verifyTrialAccess(authUser, idToken);
      if (!trialCheck.allowed) {
        res.status(403).json({
          code: 'TRIAL_EXPIRED',
          error: trialCheck.error || 'Your 3-day free trial has ended. Subscribe to start calls.',
        });
        return;
      }

      const body = req.body as {
        callType?: unknown;
        mode?: unknown;
        invitedParticipantIds?: unknown;
        hostName?: unknown;
        hostAvatarUrl?: unknown;
        topic?: unknown;
        cefrLevel?: unknown;
        maxParticipants?: unknown;
        waitingRoomEnabled?: unknown;
        hostRole?: unknown;
      };

      const callType = body.callType === 'audio' ? 'audio' : 'video';
      const mode =
        body.mode === 'group' || body.mode === 'speaking_partner' ? body.mode : 'direct';
      const lk = getLiveKitRuntimeConfig();
      const requestedMax = Number(body.maxParticipants);
      const maxParticipants = Number.isFinite(requestedMax)
        ? Math.max(2, Math.min(lk.maxParticipants, Math.floor(requestedMax)))
        : mode === 'group'
          ? lk.maxParticipants
          : 2;

      const rawInvited = Array.isArray(body.invitedParticipantIds) ? body.invitedParticipantIds : [];
      const invitedParticipantIds = Array.from(
        new Set(
          rawInvited
            .filter((x): x is string => typeof x === 'string' && SAFE_ID_RE.test(x) && x !== authUser.uid)
            .slice(0, maxParticipants - 1)
        )
      );

      if (mode === 'direct' && invitedParticipantIds.length !== 1) {
        res.status(400).json({ error: 'Direct calls require exactly one friend recipient.' });
        return;
      }

      const hostName = sanitizeText(body.hostName, 80) || 'Learner';
      const hostAvatarUrl = sanitizeText(body.hostAvatarUrl, 500);
      const topic = sanitizeText(body.topic, 120) || (mode === 'speaking_partner' ? 'English Speaking Practice' : '');
      const cefrLevel =
        typeof body.cefrLevel === 'string' && ALLOWED_CEFR.has(body.cefrLevel)
          ? body.cefrLevel
          : 'B1';

      // Enforce friendship strictly for 1:1 direct calls (plus block/privacy checks for all invites)
      if (!isIsolatedTestMode()) {
        for (const targetUid of invitedParticipantIds) {
          const blocked = await isBlockedPair(firebaseProjectId, firebaseDatabaseId, authUser.uid, targetUid, idToken);
          if (blocked) {
            res.status(403).json({ error: 'Unable to invite this user due to privacy settings.' });
            return;
          }
          if (mode === 'direct') {
            const friends = await areFriendsPair(firebaseProjectId, firebaseDatabaseId, authUser.uid, targetUid, idToken);
            if (!friends) {
              res.status(403).json({ error: 'You must be friends with this student to start a direct call.' });
              return;
            }
          }
          const targetProfile = await fetchFsDoc(
            firebaseProjectId,
            firebaseDatabaseId,
            `publicProfiles/${targetUid}`,
            idToken
          );
          if (targetProfile) {
            const allowFrom = targetProfile.allowCallsFrom;
            if (allowFrom === 'nobody') {
              res.status(403).json({ error: 'This student has disabled incoming calls.' });
              return;
            }
            if (allowFrom === 'friends' && mode !== 'direct') {
              const friends = await areFriendsPair(firebaseProjectId, firebaseDatabaseId, authUser.uid, targetUid, idToken);
              if (!friends) {
                res.status(403).json({ error: 'This student only accepts calls from friends.' });
                return;
              }
            }
          }
        }
      }

      // Prevent duplicate ringing calls to the same recipient & report busy state early
      const nowMs = Date.now();
      for (const targetUid of invitedParticipantIds) {
        const pairKey = `${authUser.uid}->${targetUid}`;
        const existingRing = activeRingingCallsByPair.get(pairKey);
        if (existingRing && existingRing.expiresAtMs > nowMs) {
          res.status(409).json({
            code: 'CALL_ALREADY_RINGING',
            sessionId: existingRing.sessionId,
            error: 'A call to this student is already ringing.',
          });
          return;
        }
        if (mode === 'direct' && getUserPresenceStatus(targetUid) === 'in_call') {
          res.status(409).json({
            code: 'RECIPIENT_BUSY',
            error: 'This student is currently on another call.',
          });
          return;
        }
      }

      const sessionId = `cs_${Date.now().toString(36)}_${randomBytes(5).toString('hex')}`;
      const roomName = `fluentra_call_${sessionId}`;
      const inviteCode = `fc_${randomBytes(6).toString('base64url')}`;
      const inviteExpiresAtMs = Date.now() + 2 * 60 * 60 * 1000;
      const allParticipants = [authUser.uid, ...invitedParticipantIds];

      if (!isIsolatedTestMode()) {
        const persisted = await commitFsDocCreate(
          firebaseProjectId,
          firebaseDatabaseId,
          `callSessions/${sessionId}`,
          idToken,
          {
            roomName,
            callType,
            mode,
            hostId: authUser.uid,
            hostName,
            ...(hostAvatarUrl ? { hostAvatarUrl } : {}),
            ...(topic ? { topic } : {}),
            cefrLevel,
            invitedParticipantIds: allParticipants,
            activeParticipantIds: [authUser.uid],
            status: invitedParticipantIds.length > 0 ? 'ringing' : 'active',
            maxParticipants,
            inviteCode,
            inviteExpiresAt: new Date(inviteExpiresAtMs),
            aiConsentByUid: {},
          },
          ['startedAt', 'createdAt', 'updatedAt']
        );
        if (!persisted) {
          res.status(500).json({ error: 'Unable to persist call session.' });
          return;
        }
      }

      activeInviteCodeRegistry.set(inviteCode, {
        sessionId,
        roomName,
        hostId: authUser.uid,
        expiresAtMs: inviteExpiresAtMs,
      });

      let livekit: { token: string; wsUrl: string; expiresAtMs: number } | null = null;
      if (isLiveKitConfigured(lk)) {
        livekit = await mintLiveKitParticipantToken({
          roomName,
          identity: authUser.uid,
          displayName: hostName,
          isHost: true,
          ttlSeconds: 1800,
          metadata: { cefrLevel, role: 'host' },
          configOverride: lk,
        });
      }

      if (invitedParticipantIds.length > 0) {
        const ringExpiresAtMs = Date.now() + CALL_RING_TIMEOUT_MS;
        const pairKeys = invitedParticipantIds.map((targetUid) => `${authUser.uid}->${targetUid}`);
        const timer = setTimeout(() => {
          clearRingingCall(sessionId);
          broadcastToUsers([authUser.uid, ...invitedParticipantIds], {
            type: 'call_missed',
            sessionId,
            hostId: authUser.uid,
            hostName,
            reason: 'No answer — call timed out.',
          });
        }, CALL_RING_TIMEOUT_MS);
        timer.unref?.();
        ringingSessionTimers.set(sessionId, { pairKeys, timer });
        for (const key of pairKeys) {
          activeRingingCallsByPair.set(key, { sessionId, expiresAtMs: ringExpiresAtMs, timer });
        }

        broadcastToUsers(invitedParticipantIds, {
          type: 'incoming_call',
          sessionId,
          roomName,
          callType,
          mode,
          hostId: authUser.uid,
          hostName,
          hostAvatarUrl,
          topic,
          cefrLevel,
          inviteCode,
          createdAtMs: Date.now(),
          expiresAtMs: ringExpiresAtMs,
        });
      }

      const waitingRoomEnabled = Boolean(body.waitingRoomEnabled);
      const hostRole = body.hostRole === 'teacher' || body.hostRole === 'admin' ? body.hostRole : 'student';
      registerMeetingRoomHost(sessionId, authUser.uid, { waitingRoomEnabled, role: hostRole });

      res.setHeader('Cache-Control', 'no-store');
      res.json({
        ok: true,
        sessionId,
        roomName,
        inviteCode,
        inviteExpiresAtMs,
        maxParticipants,
        waitingRoomEnabled,
        livekitConfigured: Boolean(livekit),
        livekitToken: livekit?.token ?? null,
        livekitUrl: livekit?.wsUrl ?? null,
        tokenExpiresAtMs: livekit?.expiresAtMs ?? null,
      });
    }
  );

  // 4. Join Existing Call (by sessionId or unexpired inviteCode) + Mint Participant LiveKit Token
  app.post(
    '/api/connect/calls/join',
    rateLimiter,
    requireFirebaseAuth,
    async (req: ConnectAuthRequest, res: Response) => {
      const authUser = req.authUser;
      const idToken = req.authToken;
      if (!authUser || !idToken || !authUser.emailVerified) {
        res.status(401).json({ error: 'Verified account required.' });
        return;
      }

      const trialCheck = await verifyTrialAccess(authUser, idToken);
      if (!trialCheck.allowed) {
        res.status(403).json({
          code: 'TRIAL_EXPIRED',
          error: trialCheck.error || 'Your 3-day free trial has ended.',
        });
        return;
      }

      const body = req.body as {
        sessionId?: unknown;
        inviteCode?: unknown;
        displayName?: unknown;
      };
      let sessionId = sanitizeText(body.sessionId, 128);
      const inviteCode = sanitizeText(body.inviteCode, 32);
      const displayName = sanitizeText(body.displayName, 80) || 'Learner';

      if (!sessionId && inviteCode) {
        const entry = activeInviteCodeRegistry.get(inviteCode);
        if (!entry) {
          res.status(404).json({ error: 'Call invite link is invalid or expired.' });
          return;
        }
        if (Date.now() > entry.expiresAtMs) {
          activeInviteCodeRegistry.delete(inviteCode);
          res.status(410).json({ error: 'This invite link has expired.' });
          return;
        }
        sessionId = entry.sessionId;
      }

      if (!SAFE_ID_RE.test(sessionId)) {
        res.status(400).json({ error: 'Valid call session ID required.' });
        return;
      }

      if (isMeetingLockedForUser(sessionId, authUser.uid)) {
        res.status(423).json({ error: 'This meeting has been locked by the host.' });
        return;
      }

      let roomName = `fluentra_call_${sessionId}`;
      let isHost = false;
      let callType: 'audio' | 'video' = 'video';
      let mode = 'direct';
      let topic = '';
      let maxParticipants = getLiveKitRuntimeConfig().maxParticipants;
      let hostId = '';

      if (!isIsolatedTestMode()) {
        const session = await fetchFsDoc(
          firebaseProjectId,
          firebaseDatabaseId,
          `callSessions/${sessionId}`,
          idToken
        );
        if (!session) {
          res.status(404).json({ error: 'Call session not found or access denied.' });
          return;
        }
        const status = String(session.status || '');
        if (status === 'ended' || status === 'declined' || status === 'missed') {
          res.status(410).json({ error: 'This call has already ended.' });
          return;
        }

        hostId = String(session.hostId || '');
        roomName = String(session.roomName || roomName);
        isHost = hostId === authUser.uid;
        callType = session.callType === 'audio' ? 'audio' : 'video';
        mode = String(session.mode || 'direct');
        topic = typeof session.topic === 'string' ? session.topic : '';
        maxParticipants = Number(session.maxParticipants || maxParticipants);

        const invited = Array.isArray(session.invitedParticipantIds)
          ? (session.invitedParticipantIds as string[])
          : [];
        const active = Array.isArray(session.activeParticipantIds)
          ? (session.activeParticipantIds as string[])
          : [];

        const validInvite = Boolean(inviteCode && session.inviteCode === inviteCode);
        if (!isHost && !invited.includes(authUser.uid) && !validInvite) {
          res.status(403).json({ error: 'You are not invited to this call.' });
          return;
        }

        if (validInvite && typeof session.inviteExpiresAt === 'string') {
          const expMs = Date.parse(session.inviteExpiresAt);
          if (Number.isFinite(expMs) && Date.now() > expMs) {
            res.status(410).json({ error: 'This invite link has expired.' });
            return;
          }
        }

        if (hostId && hostId !== authUser.uid) {
          const blocked = await isBlockedPair(firebaseProjectId, firebaseDatabaseId, hostId, authUser.uid, idToken);
          if (blocked) {
            res.status(403).json({ error: 'Unable to join this call.' });
            return;
          }
        }

        if (!active.includes(authUser.uid) && active.length >= maxParticipants) {
          res.status(409).json({ error: `This call is full (${maxParticipants} participants max).` });
          return;
        }

        const nextActive = Array.from(new Set([...active, authUser.uid]));
        clearRingingCall(sessionId);
        await commitFsDocPatch(
          firebaseProjectId,
          firebaseDatabaseId,
          `callSessions/${sessionId}`,
          idToken,
          {
            activeParticipantIds: nextActive,
            status: 'active',
          },
          ['startedAt', 'updatedAt']
        );

        broadcastToUsers(
          invited.filter((u) => u !== authUser.uid),
          {
            type: 'call_participant_joined',
            sessionId,
            uid: authUser.uid,
            displayName,
            activeCount: nextActive.length,
          }
        );
      }

      const lk = getLiveKitRuntimeConfig();
      let livekit: { token: string; wsUrl: string; expiresAtMs: number } | null = null;
      if (isLiveKitConfigured(lk)) {
        livekit = await mintLiveKitParticipantToken({
          roomName,
          identity: authUser.uid,
          displayName,
          isHost,
          ttlSeconds: 1800,
          metadata: { role: isHost ? 'host' : 'participant' },
          configOverride: lk,
        });
      }

      res.setHeader('Cache-Control', 'no-store');
      res.json({
        ok: true,
        sessionId,
        roomName,
        callType,
        mode,
        topic,
        hostId,
        isHost,
        maxParticipants,
        livekitConfigured: Boolean(livekit),
        livekitToken: livekit?.token ?? null,
        livekitUrl: livekit?.wsUrl ?? null,
        tokenExpiresAtMs: livekit?.expiresAtMs ?? null,
      });
    }
  );

  // 5. Respond / Decline / Leave Call
  app.post(
    '/api/connect/calls/respond',
    rateLimiter,
    requireFirebaseAuth,
    async (req: ConnectAuthRequest, res: Response) => {
      const authUser = req.authUser;
      const idToken = req.authToken;
      if (!authUser || !idToken) {
        res.status(401).json({ error: 'Authentication required.' });
        return;
      }

      const body = req.body as { sessionId?: unknown; action?: unknown; displayName?: unknown };
      const sessionId = sanitizeText(body.sessionId, 128);
      const action = String(body.action || '');
      const displayName = sanitizeText(body.displayName, 80) || 'Learner';
      if (!SAFE_ID_RE.test(sessionId) || !['decline', 'busy', 'leave', 'cancel'].includes(action)) {
        res.status(400).json({ error: 'Invalid call response parameters.' });
        return;
      }

      if (sessionId) clearRingingCall(sessionId);

      if (!isIsolatedTestMode()) {
        const session = await fetchFsDoc(
          firebaseProjectId,
          firebaseDatabaseId,
          `callSessions/${sessionId}`,
          idToken
        );
        if (session) {
          const invited = Array.isArray(session.invitedParticipantIds)
            ? (session.invitedParticipantIds as string[])
            : [];
          const active = Array.isArray(session.activeParticipantIds)
            ? (session.activeParticipantIds as string[])
            : [];
          const hostId = String(session.hostId || '');

          if (action === 'decline' || action === 'busy') {
            const nextStatus = invited.length <= 2 ? 'declined' : String(session.status || 'active');
            await commitFsDocPatch(
              firebaseProjectId,
              firebaseDatabaseId,
              `callSessions/${sessionId}`,
              idToken,
              { status: nextStatus },
              nextStatus === 'declined' ? ['endedAt', 'updatedAt'] : ['updatedAt']
            );
            broadcastToUsers(
              invited.filter((u) => u !== authUser.uid),
              {
                type: 'call_declined',
                sessionId,
                uid: authUser.uid,
                displayName,
                reason: action,
              }
            );
          } else if (action === 'cancel' && hostId === authUser.uid) {
            await commitFsDocPatch(
              firebaseProjectId,
              firebaseDatabaseId,
              `callSessions/${sessionId}`,
              idToken,
              { status: 'missed', activeParticipantIds: [] },
              ['endedAt', 'updatedAt']
            );
            broadcastToUsers(
              invited.filter((u) => u !== authUser.uid),
              { type: 'call_ended', sessionId, reason: 'canceled' }
            );
          } else if (action === 'leave') {
            const remaining = active.filter((u) => u !== authUser.uid);
            const shouldEnd = remaining.length === 0 || (hostId === authUser.uid && remaining.length <= 0);
            await commitFsDocPatch(
              firebaseProjectId,
              firebaseDatabaseId,
              `callSessions/${sessionId}`,
              idToken,
              {
                activeParticipantIds: remaining,
                ...(shouldEnd ? { status: 'ended' } : {}),
              },
              shouldEnd ? ['endedAt', 'updatedAt'] : ['updatedAt']
            );
            broadcastToUsers(
              invited.filter((u) => u !== authUser.uid),
              {
                type: shouldEnd ? 'call_ended' : 'call_participant_left',
                sessionId,
                uid: authUser.uid,
                displayName,
              }
            );
          }
        }
      }

      res.json({ ok: true });
    }
  );

  // 6. Host Call Controls (Remove participant, End call for all, Update participant limit)
  app.post(
    '/api/connect/calls/moderate',
    rateLimiter,
    requireFirebaseAuth,
    async (req: ConnectAuthRequest, res: Response) => {
      const authUser = req.authUser;
      const idToken = req.authToken;
      if (!authUser || !idToken) {
        res.status(401).json({ error: 'Authentication required.' });
        return;
      }

      const body = req.body as {
        sessionId?: unknown;
        action?: unknown;
        targetUid?: unknown;
        maxParticipants?: unknown;
      };
      const sessionId = sanitizeText(body.sessionId, 128);
      const action = String(body.action || '');
      if (!SAFE_ID_RE.test(sessionId) || !['remove_participant', 'end_all', 'update_limit'].includes(action)) {
        res.status(400).json({ error: 'Invalid host moderation action.' });
        return;
      }

      const session = isIsolatedTestMode()
        ? {
            hostId: authUser.uid,
            roomName: `fluentra_call_${sessionId}`,
            invitedParticipantIds: [authUser.uid],
            activeParticipantIds: [authUser.uid],
          }
        : await fetchFsDoc(firebaseProjectId, firebaseDatabaseId, `callSessions/${sessionId}`, idToken);

      if (!session) {
        res.status(404).json({ error: 'Call session not found.' });
        return;
      }
      if (session.hostId !== authUser.uid) {
        res.status(403).json({ error: 'Only the meeting host can perform this control.' });
        return;
      }

      const roomName = String(session.roomName || `fluentra_call_${sessionId}`);
      const invited = Array.isArray(session.invitedParticipantIds)
        ? (session.invitedParticipantIds as string[])
        : [];
      const active = Array.isArray(session.activeParticipantIds)
        ? (session.activeParticipantIds as string[])
        : [];

      if (action === 'remove_participant') {
        const targetUid = sanitizeText(body.targetUid, 128);
        if (!SAFE_ID_RE.test(targetUid) || targetUid === authUser.uid) {
          res.status(400).json({ error: 'Invalid target participant ID.' });
          return;
        }
        await removeLiveKitParticipant(roomName, targetUid);
        if (!isIsolatedTestMode()) {
          await commitFsDocPatch(
            firebaseProjectId,
            firebaseDatabaseId,
            `callSessions/${sessionId}`,
            idToken,
            {
              activeParticipantIds: active.filter((u) => u !== targetUid),
              invitedParticipantIds: invited.filter((u) => u !== targetUid),
            },
            ['updatedAt']
          );
        }
        broadcastToUsers([targetUid], {
          type: 'call_kicked',
          sessionId,
          reason: 'Removed by meeting host',
        });
        res.json({ ok: true });
        return;
      }

      if (action === 'update_limit') {
        const lk = getLiveKitRuntimeConfig();
        const nextMax = Number(body.maxParticipants);
        if (!Number.isFinite(nextMax) || nextMax < 2 || nextMax > lk.maxParticipants) {
          res.status(400).json({ error: `Participant limit must be between 2 and ${lk.maxParticipants}.` });
          return;
        }
        if (!isIsolatedTestMode()) {
          await commitFsDocPatch(
            firebaseProjectId,
            firebaseDatabaseId,
            `callSessions/${sessionId}`,
            idToken,
            { maxParticipants: Math.floor(nextMax) },
            ['updatedAt']
          );
        }
        res.json({ ok: true, maxParticipants: Math.floor(nextMax) });
        return;
      }

      // end_all
      await endLiveKitRoom(roomName);
      clearMeetingRoom(sessionId);
      if (!isIsolatedTestMode()) {
        await commitFsDocPatch(
          firebaseProjectId,
          firebaseDatabaseId,
          `callSessions/${sessionId}`,
          idToken,
          { status: 'ended', activeParticipantIds: [] },
          ['endedAt', 'updatedAt']
        );
      }
      broadcastToUsers(
        invited.filter((u) => u !== authUser.uid),
        { type: 'call_ended', sessionId, reason: 'Host ended the call for everyone.' }
      );
      res.json({ ok: true });
    }
  );

  // 6b. Mint LiveKit Token for Main Room or Breakout Sub-Room
  app.post(
    '/api/connect/calls/room-token',
    rateLimiter,
    requireFirebaseAuth,
    async (req: ConnectAuthRequest, res: Response) => {
      const authUser = req.authUser;
      const idToken = req.authToken;
      if (!authUser || !idToken || !authUser.emailVerified) {
        res.status(401).json({ error: 'Verified account required.' });
        return;
      }

      const body = req.body as {
        sessionId?: unknown;
        breakoutId?: unknown;
        displayName?: unknown;
      };
      const sessionId = sanitizeText(body.sessionId, 128);
      const breakoutId = sanitizeText(body.breakoutId, 32).replace(/[^a-zA-Z0-9_-]/g, '');
      const displayName = sanitizeText(body.displayName, 80) || 'Learner';
      if (!SAFE_ID_RE.test(sessionId)) {
        res.status(400).json({ error: 'Valid sessionId required.' });
        return;
      }
      if (!isUserAdmittedInMeeting(sessionId, authUser.uid)) {
        res.status(403).json({ error: 'You must be admitted to this meeting first.' });
        return;
      }

      let baseRoomName = `fluentra_call_${sessionId}`;
      let isHost = false;
      if (!isIsolatedTestMode()) {
        const session = await fetchFsDoc(
          firebaseProjectId,
          firebaseDatabaseId,
          `callSessions/${sessionId}`,
          idToken
        );
        if (!session) {
          res.status(404).json({ error: 'Call session not found.' });
          return;
        }
        const status = String(session.status || '');
        if (status === 'ended' || status === 'declined' || status === 'missed') {
          res.status(410).json({ error: 'Call has ended.' });
          return;
        }
        const invited = Array.isArray(session.invitedParticipantIds) ? (session.invitedParticipantIds as string[]) : [];
        const active = Array.isArray(session.activeParticipantIds) ? (session.activeParticipantIds as string[]) : [];
        isHost = session.hostId === authUser.uid;
        if (!isHost && !invited.includes(authUser.uid) && !active.includes(authUser.uid)) {
          res.status(403).json({ error: 'Not authorized for this session.' });
          return;
        }
        baseRoomName = String(session.roomName || baseRoomName);
      }

      const cleanBo = breakoutId ? (breakoutId.startsWith('bo_') ? breakoutId : `bo_${breakoutId}`) : '';
      const targetRoomName = cleanBo ? `${baseRoomName}__${cleanBo}` : baseRoomName;
      const lk = getLiveKitRuntimeConfig();
      let livekit: { token: string; wsUrl: string; expiresAtMs: number } | null = null;
      if (isLiveKitConfigured(lk)) {
        livekit = await mintLiveKitParticipantToken({
          roomName: targetRoomName,
          identity: authUser.uid,
          displayName,
          isHost,
          ttlSeconds: 1800,
          metadata: { role: isHost ? 'host' : 'participant', ...(breakoutId ? { breakoutId } : {}) },
          configOverride: lk,
        });
      }

      res.setHeader('Cache-Control', 'no-store');
      res.json({
        ok: true,
        roomName: targetRoomName,
        livekitConfigured: Boolean(livekit),
        livekitToken: livekit?.token ?? null,
        livekitUrl: livekit?.wsUrl ?? null,
      });
    }
  );

  // 7. Consent-Gated Optional AI Coach Call Summary & Feedback
  app.post(
    '/api/connect/calls/ai-summary',
    rateLimiter,
    requireFirebaseAuth,
    async (req: ConnectAuthRequest, res: Response) => {
      const authUser = req.authUser;
      const idToken = req.authToken;
      if (!authUser || !idToken || !authUser.emailVerified) {
        res.status(401).json({ error: 'Verified account required.' });
        return;
      }

      const body = req.body as {
        sessionId?: unknown;
        recordingConsent?: unknown;
        consentedParticipantIds?: unknown;
        transcript?: unknown;
        cefrLevel?: unknown;
        topic?: unknown;
      };
      const sessionId = sanitizeText(body.sessionId, 128);
      if (!SAFE_ID_RE.test(sessionId)) {
        res.status(400).json({ error: 'Valid call session ID required.' });
        return;
      }

      const consentedIds = Array.isArray(body.consentedParticipantIds)
        ? body.consentedParticipantIds.filter((x): x is string => typeof x === 'string' && SAFE_ID_RE.test(x))
        : [];

      if (body.recordingConsent !== true || !consentedIds.includes(authUser.uid) || consentedIds.length < 1) {
        res.status(403).json({
          error: 'Explicit AI consent from active participants is required before analyzing a call.',
        });
        return;
      }

      if (!isIsolatedTestMode()) {
        const session = await fetchFsDoc(
          firebaseProjectId,
          firebaseDatabaseId,
          `callSessions/${sessionId}`,
          idToken
        );
        if (!session) {
          res.status(404).json({ error: 'Call session not found.' });
          return;
        }
        const active = Array.isArray(session.activeParticipantIds)
          ? (session.activeParticipantIds as string[])
          : [];
        const consentMap =
          session.aiConsentByUid && typeof session.aiConsentByUid === 'object'
            ? (session.aiConsentByUid as Record<string, boolean>)
            : {};
        const everyActiveConsented = active.every((uid) => consentMap[uid] === true || consentedIds.includes(uid));
        if (!everyActiveConsented) {
          res.status(403).json({
            error: 'All participants currently in the call must opt in before AI analysis runs.',
          });
          return;
        }
      }

      const transcript = sanitizeText(body.transcript, 6000);
      if (transcript.length < 15) {
        res.status(400).json({ error: 'Not enough consented conversation text to analyze yet.' });
        return;
      }

      const rawKey = process.env.GEMINI_API_KEY?.trim() || '';
      const geminiKey =
        ((rawKey.startsWith('"') && rawKey.endsWith('"')) ||
          (rawKey.startsWith("'") && rawKey.endsWith("'"))) &&
        rawKey.length >= 2
          ? rawKey.slice(1, -1).trim()
          : rawKey;
      if (
        !geminiKey ||
        ['MY_GEMINI_API_KEY', 'YOUR_GEMINI_API_KEY', 'REPLACE_ME', 'CHANGEME'].includes(
          geminiKey.toUpperCase()
        )
      ) {
        res.status(503).json({
          code: 'AI_KEY_MISSING',
          error: 'AI Coach analysis is temporarily unavailable.',
        });
        return;
      }

      const cefrLevel =
        typeof body.cefrLevel === 'string' && ALLOWED_CEFR.has(body.cefrLevel) ? body.cefrLevel : 'B1';
      const topic = sanitizeText(body.topic, 120) || 'Conversation practice';

      try {
        const ai = new GoogleGenAI({
          apiKey: geminiKey,
          httpOptions: { headers: { 'User-Agent': 'aistudio-build' } },
        });
        const prompt = `You are Fluentra's supportive English Coach reviewing a peer speaking session (${cefrLevel}, topic: ${topic}).
All speakers explicitly consented to this learning review.
Analyze the transcript below and output strict JSON with:
- summary: 2-3 encouraging, concrete sentences summarizing what they discussed and fluency wins.
- vocabularyUpgrades: array of 3-5 { word, meaning, example } useful for this topic.
- grammarFeedback: array of 2-4 { original, improved, reason } citing real phrases from the transcript.
- nextPracticePrompt: 1 short follow-up prompt.

Transcript:
${transcript}`;

        const interaction = await Promise.race([
          ai.interactions.create({
            model: 'gemini-3.5-flash-lite',
            input: prompt,
            store: false,
            generation_config: { thinking_level: 'minimal' },
            response_format: {
              type: 'text',
              mime_type: 'application/json',
            },
          }),
          new Promise<never>((_, reject) => {
            setTimeout(() => reject(new Error('CONNECT_AI_SUMMARY_TIMEOUT')), 20_000);
          }),
        ]);
        const rawText = interaction.output_text || '{}';
        const parsed = JSON.parse(rawText) as {
          summary?: string;
          vocabularyUpgrades?: Array<{ word: string; meaning: string; example: string }>;
          grammarFeedback?: Array<{ original: string; improved: string; reason: string }>;
          nextPracticePrompt?: string;
        };

        const safeSummary = sanitizeText(parsed.summary, 1500) || 'Great speaking practice session!';
        if (!isIsolatedTestMode()) {
          await commitFsDocPatch(
            firebaseProjectId,
            firebaseDatabaseId,
            `callSessions/${sessionId}`,
            idToken,
            { aiSummaryText: safeSummary },
            ['updatedAt']
          ).catch(() => null);
        }

        res.json({
          ok: true,
          summary: safeSummary,
          vocabularyUpgrades: Array.isArray(parsed.vocabularyUpgrades) ? parsed.vocabularyUpgrades.slice(0, 5) : [],
          grammarFeedback: Array.isArray(parsed.grammarFeedback) ? parsed.grammarFeedback.slice(0, 4) : [],
          nextPracticePrompt: sanitizeText(parsed.nextPracticePrompt, 240) || 'Try summarizing today’s discussion in 60 seconds.',
        });
      } catch (err) {
        console.error('[connect/ai-summary] failed:', err instanceof Error ? err.message : err);
        res.status(502).json({ error: 'Could not generate post-call AI report right now.' });
      }
    }
  );

  // 8. LiveKit Signed Webhook Receiver (rawBody + Authorization verification)
  app.post('/api/connect/livekit-webhook', webhookRateLimit, async (req: ConnectAuthRequest, res: Response) => {
    const cfg = getLiveKitRuntimeConfig();
    if (!isLiveKitConfigured(cfg)) {
      res.status(503).json({ error: 'LiveKit webhook not configured.' });
      return;
    }

    const rawBody = req.rawBody || '';
    const authHeader = req.headers.authorization;
    const event = await verifyAndParseLiveKitWebhook(rawBody, authHeader, cfg);
    if (!event) {
      res.status(401).json({ error: 'Invalid LiveKit webhook signature.' });
      return;
    }

    if (event.event === 'room_finished' && event.room?.name) {
      const roomName = event.room.name;
      for (const [code, entry] of activeInviteCodeRegistry.entries()) {
        if (entry.roomName === roomName) {
          activeInviteCodeRegistry.delete(code);
        }
      }
    }

    res.json({ received: true, event: event.event });
  });
}
