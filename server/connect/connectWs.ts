import type { IncomingMessage } from 'node:http';
import type { Server } from 'node:http';
import { WebSocketServer, type RawData, type WebSocket as WsSocket } from 'ws';

export interface ConnectVerifiedUser {
  uid: string;
  email: string;
  emailVerified: boolean;
}

export type PresenceStatus = 'online' | 'away' | 'busy' | 'in_call' | 'offline';
export type MeetingUserRole = 'student' | 'teacher' | 'admin';

export interface BreakoutRoomState {
  id: string;
  name: string;
  topic?: string;
  participantUids: string[];
}

export interface WaitingUserEntry {
  uid: string;
  displayName: string;
  requestedAtMs: number;
}

export interface RoomPollOption {
  id: string;
  text: string;
  voterUids: string[];
}

export interface RoomPollState {
  id: string;
  question: string;
  options: RoomPollOption[];
  createdByUid: string;
  createdByName: string;
  closed: boolean;
  createdAtMs: number;
}

interface ServerMeetingRoom {
  sessionId: string;
  hostUid: string;
  locked: boolean;
  waitingRoomEnabled: boolean;
  muteAllLocked: boolean;
  spotlightUid: string | null;
  waitingUsers: Map<string, WaitingUserEntry>;
  admittedUids: Set<string>;
  joinedUids: Set<string>;
  breakoutActive: boolean;
  breakoutRooms: BreakoutRoomState[];
  activePoll: RoomPollState | null;
  roleByUid: Map<string, MeetingUserRole>;
  lastBroadcast: { message: string; senderName: string; ts: number } | null;
}

interface ConnectPeerSocket {
  ws: WsSocket;
  uid: string;
  displayName: string;
  role: MeetingUserRole;
  presence: PresenceStatus;
  showOnlineStatus: boolean;
  lastHeartbeatMs: number;
  friendWatchList: string[];
  activeSessionId?: string;
}

export interface AttachConnectWsOptions {
  httpServer: Server;
  verifyIdToken: (idToken: string) => Promise<ConnectVerifiedUser | null>;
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

const uidSockets = new Map<string, Set<ConnectPeerSocket>>();
const userPresenceState = new Map<
  string,
  { status: PresenceStatus; showOnlineStatus: boolean; updatedAtMs: number; lastSeenAtMs: number }
>();
const meetingRooms = new Map<string, ServerMeetingRoom>();

const SAFE_ID_RE = /^[a-zA-Z0-9_-]{1,128}$/;
const STALE_SOCKET_TIMEOUT_MS = 75_000;
const ALLOWED_REACTION_EMOJIS = new Set(['👍', '👏', '❤️', '🎉', '🔥', '🤔', '💡', '✅']);
const PRESENCE_PRIORITY: Record<PresenceStatus, number> = {
  in_call: 4,
  busy: 3,
  online: 2,
  away: 1,
  offline: 0,
};

let staleReaperTimer: NodeJS.Timeout | null = null;

function sanitizeShort(val: unknown, maxLen: number): string {
  if (typeof val !== 'string') return '';
  return val.replace(/[\u0000-\u001f\u007f<>]+/g, '').trim().slice(0, maxLen);
}

function normalizeRole(val: unknown): MeetingUserRole {
  if (val === 'teacher' || val === 'admin') return val;
  return 'student';
}

function normalizePresence(val: unknown, showOnlineStatus: boolean): PresenceStatus {
  if (!showOnlineStatus) return 'offline';
  if (
    val === 'online' ||
    val === 'away' ||
    val === 'busy' ||
    val === 'in_call' ||
    val === 'offline'
  ) {
    return val;
  }
  return 'online';
}

function getOrCreateMeetingRoom(sessionId: string, fallbackHostUid: string): ServerMeetingRoom {
  let room = meetingRooms.get(sessionId);
  if (!room) {
    room = {
      sessionId,
      hostUid: fallbackHostUid,
      locked: false,
      waitingRoomEnabled: false,
      muteAllLocked: false,
      spotlightUid: null,
      waitingUsers: new Map(),
      admittedUids: new Set(fallbackHostUid ? [fallbackHostUid] : []),
      joinedUids: new Set(),
      breakoutActive: false,
      breakoutRooms: [],
      activePoll: null,
      roleByUid: new Map(),
      lastBroadcast: null,
    };
    meetingRooms.set(sessionId, room);
  } else if (!room.hostUid && fallbackHostUid) {
    room.hostUid = fallbackHostUid;
    room.admittedUids.add(fallbackHostUid);
  }
  return room;
}

export function registerMeetingRoomHost(
  sessionId: string,
  hostUid: string,
  opts?: { waitingRoomEnabled?: boolean; role?: MeetingUserRole }
): void {
  if (!SAFE_ID_RE.test(sessionId) || !SAFE_ID_RE.test(hostUid)) return;
  const room = getOrCreateMeetingRoom(sessionId, hostUid);
  room.hostUid = hostUid;
  room.admittedUids.add(hostUid);
  if (typeof opts?.waitingRoomEnabled === 'boolean') {
    room.waitingRoomEnabled = opts.waitingRoomEnabled;
  }
  if (opts?.role) {
    room.roleByUid.set(hostUid, opts.role);
  }
}

export function isMeetingLockedForUser(sessionId: string, uid: string): boolean {
  const room = meetingRooms.get(sessionId);
  if (!room || !room.locked) return false;
  if (uid === room.hostUid || room.admittedUids.has(uid)) return false;
  return true;
}

export function isUserAdmittedInMeeting(sessionId: string, uid: string): boolean {
  const room = meetingRooms.get(sessionId);
  if (!room) return true; // If WS state hasn't been initialized yet (e.g., direct REST call) allow REST auth check
  return uid === room.hostUid || room.admittedUids.has(uid);
}

export function clearMeetingRoom(sessionId: string): void {
  meetingRooms.delete(sessionId);
}

function serializeMeetingRoom(room: ServerMeetingRoom, includeWaitingList: boolean): Record<string, unknown> {
  const roleObj: Record<string, MeetingUserRole> = {};
  for (const [k, v] of room.roleByUid.entries()) {
    roleObj[k] = v;
  }
  return {
    sessionId: room.sessionId,
    hostUid: room.hostUid,
    locked: room.locked,
    waitingRoomEnabled: room.waitingRoomEnabled,
    muteAllLocked: room.muteAllLocked,
    spotlightUid: room.spotlightUid,
    waitingUsers: includeWaitingList ? Array.from(room.waitingUsers.values()) : [],
    admittedUids: Array.from(room.admittedUids),
    joinedUids: Array.from(room.joinedUids),
    breakoutActive: room.breakoutActive,
    breakoutRooms: room.breakoutRooms,
    activePoll: room.activePoll,
    roleByUid: roleObj,
    lastBroadcast: room.lastBroadcast,
  };
}

function broadcastRoomState(room: ServerMeetingRoom): void {
  const recipients = Array.from(new Set([room.hostUid, ...room.joinedUids, ...room.admittedUids])).filter(Boolean);
  for (const uid of recipients) {
    const isHost = uid === room.hostUid;
    broadcastToUsers([uid], {
      type: 'room_state',
      room: serializeMeetingRoom(room, isHost),
    });
  }
}

/**
 * Aggregates presence across all active device sockets for a user so closing
 * one tab/phone never flips them offline while another device is still active.
 */
export function computeAggregatePresence(
  sockets: Iterable<Pick<ConnectPeerSocket, 'presence' | 'showOnlineStatus'>>
): { status: PresenceStatus; showOnlineStatus: boolean } {
  let bestStatus: PresenceStatus = 'offline';
  let bestPriority = -1;
  let anyVisible = false;
  let count = 0;

  for (const s of sockets) {
    count += 1;
    if (!s.showOnlineStatus) continue;
    anyVisible = true;
    const pr = PRESENCE_PRIORITY[s.presence] ?? 0;
    if (pr > bestPriority) {
      bestPriority = pr;
      bestStatus = s.presence;
    }
  }

  if (count === 0) return { status: 'offline', showOnlineStatus: true };
  if (!anyVisible) return { status: 'offline', showOnlineStatus: false };
  return { status: bestStatus, showOnlineStatus: true };
}

function syncAndBroadcastUserPresence(uid: string, fallbackWatchList: string[] = []): void {
  const peers = uidSockets.get(uid);
  const now = Date.now();
  const existing = userPresenceState.get(uid);
  const watchers = new Set<string>(fallbackWatchList);
  if (peers) {
    for (const p of peers) {
      for (const w of p.friendWatchList) watchers.add(w);
    }
  }

  const agg = peers && peers.size > 0
    ? computeAggregatePresence(peers)
    : { status: 'offline' as PresenceStatus, showOnlineStatus: existing?.showOnlineStatus !== false };

  const lastSeenAtMs = now;
  userPresenceState.set(uid, {
    status: agg.status,
    showOnlineStatus: agg.showOnlineStatus,
    updatedAtMs: now,
    lastSeenAtMs,
  });

  if (watchers.size > 0 && (agg.showOnlineStatus || existing?.showOnlineStatus !== false)) {
    broadcastToUsers(Array.from(watchers), {
      type: 'presence_update',
      uid,
      status: agg.showOnlineStatus ? agg.status : 'offline',
      lastSeenAtMs: agg.showOnlineStatus ? lastSeenAtMs : undefined,
    });
  }
}

function sendJson(ws: WsSocket, payload: Record<string, unknown>): void {
  if (ws.readyState === ws.OPEN) {
    ws.send(JSON.stringify(payload));
  }
}

export function broadcastToUsers(recipientUids: string[], payload: Record<string, unknown>): void {
  const seen = new Set<string>();
  for (const uid of recipientUids) {
    if (!uid || seen.has(uid)) continue;
    seen.add(uid);
    const peers = uidSockets.get(uid);
    if (!peers) continue;
    for (const peer of peers) {
      sendJson(peer.ws, payload);
    }
  }
}

export function getOnlinePresenceMap(uids: string[]): Record<string, PresenceStatus> {
  const out: Record<string, PresenceStatus> = {};
  for (const uid of uids) {
    const state = userPresenceState.get(uid);
    if (!state || !state.showOnlineStatus) {
      out[uid] = 'offline';
    } else {
      out[uid] = state.status;
    }
  }
  return out;
}

export function getLastSeenMap(uids: string[]): Record<string, number> {
  const out: Record<string, number> = {};
  for (const uid of uids) {
    const state = userPresenceState.get(uid);
    if (state && state.showOnlineStatus && state.lastSeenAtMs > 0) {
      out[uid] = state.lastSeenAtMs;
    }
  }
  return out;
}

export function getUserPresenceStatus(uid: string): PresenceStatus {
  const state = userPresenceState.get(uid);
  if (!state || !state.showOnlineStatus) return 'offline';
  return state.status;
}

export function resetConnectWsForTests(): void {
  if (staleReaperTimer) {
    clearInterval(staleReaperTimer);
    staleReaperTimer = null;
  }
  for (const peers of uidSockets.values()) {
    for (const p of peers) {
      try {
        p.ws.close();
      } catch {
        // ignore
      }
    }
  }
  uidSockets.clear();
  userPresenceState.clear();
  meetingRooms.clear();
}

export function attachConnectWebSocket(opts: AttachConnectWsOptions): void {
  const connectWss = new WebSocketServer({
    noServer: true,
    maxPayload: 64 * 1024,
  });

  if (!staleReaperTimer && !opts.isIsolatedTestMode()) {
    staleReaperTimer = setInterval(() => {
      const now = Date.now();
      for (const [uid, peers] of Array.from(uidSockets.entries())) {
        let removedAny = false;
        const watchers: string[] = [];
        for (const p of Array.from(peers)) {
          if (now - p.lastHeartbeatMs > STALE_SOCKET_TIMEOUT_MS || p.ws.readyState >= p.ws.CLOSING) {
            watchers.push(...p.friendWatchList);
            peers.delete(p);
            removedAny = true;
            try {
              p.ws.terminate();
            } catch {
              // ignore
            }
          }
        }
        if (peers.size === 0) uidSockets.delete(uid);
        if (removedAny) syncAndBroadcastUserPresence(uid, watchers);
      }
    }, 30_000);
    staleReaperTimer.unref?.();
  }

  opts.httpServer.on('upgrade', (req, socket, head) => {
    socket.on('error', () => {
      try {
        socket.destroy();
      } catch {
        // ignore socket cleanup error
      }
    });
    try {
      const host = req.headers.host || 'localhost';
      const url = new URL(req.url || '/', `http://${host}`);
      if (url.pathname !== '/api/connect-ws') {
        return;
      }

      const ip = opts.getClientIp(req);
      if (!opts.isAllowedOrigin(req, true)) {
        opts.recordSecurityEvent('origin_block', 'high', ip, '/api/connect-ws', 'Rejected cross-origin Connect WS upgrade');
        socket.write('HTTP/1.1 403 Forbidden\r\n\r\n');
        socket.destroy();
        return;
      }

      const rl = opts.checkRateLimit('ws_connect', ip, 24, 60_000);
      if (!rl.allowed) {
        opts.recordSecurityEvent('ws_limit', 'medium', ip, '/api/connect-ws', 'Connect WebSocket rate limit exceeded');
        socket.write('HTTP/1.1 429 Too Many Requests\r\n\r\n');
        socket.destroy();
        return;
      }

      connectWss.handleUpgrade(req, socket, head, (ws) => {
        connectWss.emit('connection', ws, req);
      });
    } catch {
      socket.destroy();
    }
  });

  connectWss.on('connection', (ws: WsSocket, upgradeReq: IncomingMessage) => {
    const connIp = opts.getClientIp(upgradeReq);
    let peerRef: ConnectPeerSocket | null = null;

    const authTimeout = setTimeout(() => {
      if (!peerRef && ws.readyState === ws.OPEN) {
        opts.recordSecurityEvent('session_anomaly', 'medium', connIp, '/api/connect-ws', 'Unauthenticated Connect WS closed');
        sendJson(ws, { type: 'error', message: 'Authentication deadline exceeded.' });
        ws.close();
      }
    }, opts.isIsolatedTestMode() ? 450 : 6000);

    const leaveRoomForPeer = (p: ConnectPeerSocket) => {
      if (!p.activeSessionId) return;
      const room = meetingRooms.get(p.activeSessionId);
      p.activeSessionId = undefined;
      if (!room) return;
      room.joinedUids.delete(p.uid);
      room.waitingUsers.delete(p.uid);
      for (const b of room.breakoutRooms) {
        b.participantUids = b.participantUids.filter((u) => u !== p.uid);
      }
      if (room.spotlightUid === p.uid) {
        room.spotlightUid = null;
      }
      if (room.joinedUids.size === 0 && room.waitingUsers.size === 0) {
        meetingRooms.delete(room.sessionId);
      } else {
        broadcastRoomState(room);
      }
    };

    const cleanup = () => {
      clearTimeout(authTimeout);
      if (!peerRef) return;
      leaveRoomForPeer(peerRef);
      const uid = peerRef.uid;
      const watchers = peerRef.friendWatchList;
      const set = uidSockets.get(uid);
      if (set) {
        set.delete(peerRef);
        if (set.size === 0) uidSockets.delete(uid);
      }
      peerRef = null;
      syncAndBroadcastUserPresence(uid, watchers);
    };

    ws.on('message', async (rawData: RawData) => {
      let msg: Record<string, unknown>;
      try {
        msg = JSON.parse(rawData.toString()) as Record<string, unknown>;
      } catch {
        return;
      }

      const type = String(msg.type || '');

      if (type === 'auth') {
        const idToken = typeof msg.idToken === 'string' ? msg.idToken : '';
        const verified = idToken ? await opts.verifyIdToken(idToken) : null;
        if (!verified || !verified.emailVerified) {
          opts.recordSecurityEvent('auth_denied', 'medium', connIp, '/api/connect-ws', 'Invalid or unverified Connect WS auth');
          sendJson(ws, { type: 'error', message: 'Verified account required.' });
          ws.close();
          return;
        }
        clearTimeout(authTimeout);

        const displayName = sanitizeShort(msg.displayName, 80) || 'Learner';
        const role = normalizeRole(msg.role);
        const showOnlineStatus = msg.showOnlineStatus !== false;
        const initialPresence = normalizePresence(msg.presence, showOnlineStatus);
        const friendWatchList = Array.isArray(msg.friendUids)
          ? msg.friendUids
              .filter((x): x is string => typeof x === 'string' && SAFE_ID_RE.test(x) && x !== verified.uid)
              .slice(0, 120)
          : [];

        if (peerRef) cleanup();
        peerRef = {
          ws,
          uid: verified.uid,
          displayName,
          role,
          presence: initialPresence,
          showOnlineStatus,
          lastHeartbeatMs: Date.now(),
          friendWatchList,
        };

        let set = uidSockets.get(verified.uid);
        if (!set) {
          set = new Set();
          uidSockets.set(verified.uid, set);
        }
        set.add(peerRef);

        syncAndBroadcastUserPresence(verified.uid, friendWatchList);

        sendJson(ws, {
          type: 'authenticated',
          uid: verified.uid,
          presenceMap: getOnlinePresenceMap(friendWatchList),
          lastSeenMap: getLastSeenMap(friendWatchList),
        });
        return;
      }

      if (!peerRef) {
        sendJson(ws, { type: 'error', message: 'Authenticate first.' });
        return;
      }

      peerRef.lastHeartbeatMs = Date.now();

      if (type === 'ping') {
        const existing = userPresenceState.get(peerRef.uid);
        if (existing) existing.lastSeenAtMs = Date.now();
        sendJson(ws, { type: 'pong', ts: Date.now() });
        return;
      }

      if (type === 'watch_friends' && Array.isArray(msg.friendUids)) {
        peerRef.friendWatchList = msg.friendUids
          .filter((x): x is string => typeof x === 'string' && SAFE_ID_RE.test(x) && x !== peerRef!.uid)
          .slice(0, 120);
        sendJson(ws, {
          type: 'presence_snapshot',
          presenceMap: getOnlinePresenceMap(peerRef.friendWatchList),
          lastSeenMap: getLastSeenMap(peerRef.friendWatchList),
        });
        return;
      }

      if (type === 'presence') {
        const showOnlineStatus = msg.showOnlineStatus !== false;
        const effective = normalizePresence(msg.status, showOnlineStatus);
        peerRef.showOnlineStatus = showOnlineStatus;
        peerRef.presence = effective;
        if (typeof msg.role === 'string') {
          peerRef.role = normalizeRole(msg.role);
        }
        syncAndBroadcastUserPresence(peerRef.uid, peerRef.friendWatchList);
        return;
      }

      if (type === 'typing' && typeof msg.recipientUid === 'string' && SAFE_ID_RE.test(msg.recipientUid)) {
        const conversationId = sanitizeShort(msg.conversationId, 128);
        if (!conversationId || msg.recipientUid === peerRef.uid) return;
        broadcastToUsers([msg.recipientUid], {
          type: 'typing',
          conversationId,
          senderUid: peerRef.uid,
          senderName: peerRef.displayName,
          isTyping: Boolean(msg.isTyping),
          ts: Date.now(),
        });
        return;
      }

      if (type === 'notify_user' && typeof msg.recipientUid === 'string' && SAFE_ID_RE.test(msg.recipientUid)) {
        if (msg.recipientUid === peerRef.uid) return;
        const eventKind = sanitizeShort(msg.eventKind, 40);
        if (!['friend_request', 'friend_accepted', 'message', 'speaking_invite'].includes(eventKind)) {
          return;
        }
        broadcastToUsers([msg.recipientUid], {
          type: 'connect_notification',
          eventKind,
          senderUid: peerRef.uid,
          senderName: peerRef.displayName,
          targetId: sanitizeShort(msg.targetId, 128),
          preview: sanitizeShort(msg.preview, 140),
          ts: Date.now(),
        });
        return;
      }

      if (type === 'raise_hand' && Array.isArray(msg.recipientUids)) {
        const sessionId = sanitizeShort(msg.sessionId, 128);
        const targets = msg.recipientUids
          .filter((x): x is string => typeof x === 'string' && SAFE_ID_RE.test(x) && x !== peerRef!.uid)
          .slice(0, 24);
        if (sessionId && targets.length > 0) {
          broadcastToUsers(targets, {
            type: 'call_raise_hand',
            sessionId,
            uid: peerRef.uid,
            displayName: peerRef.displayName,
            raised: Boolean(msg.raised),
          });
        }
        return;
      }

      if (type === 'ai_consent' && Array.isArray(msg.recipientUids)) {
        const sessionId = sanitizeShort(msg.sessionId, 128);
        const targets = msg.recipientUids
          .filter((x): x is string => typeof x === 'string' && SAFE_ID_RE.test(x) && x !== peerRef!.uid)
          .slice(0, 24);
        if (sessionId && targets.length > 0) {
          broadcastToUsers(targets, {
            type: 'call_ai_consent',
            sessionId,
            uid: peerRef.uid,
            consented: Boolean(msg.consented),
          });
        }
        return;
      }

      // ---- ZOOM ENGINE: AUTHORITATIVE IN-MEETING REAL-TIME SYNC ----
      if (type === 'room_join') {
        const sessionId = sanitizeShort(msg.sessionId, 128);
        if (!SAFE_ID_RE.test(sessionId)) return;
        if (peerRef.activeSessionId && peerRef.activeSessionId !== sessionId) {
          leaveRoomForPeer(peerRef);
        }

        const existingRoom = meetingRooms.get(sessionId);
        // Never allow client message to overwrite an established server-registered host
        const requestedHost = typeof msg.hostUid === 'string' && SAFE_ID_RE.test(msg.hostUid) ? msg.hostUid : peerRef.uid;
        const room = existingRoom || getOrCreateMeetingRoom(sessionId, requestedHost);
        const role = typeof msg.role === 'string' ? normalizeRole(msg.role) : peerRef.role;
        room.roleByUid.set(peerRef.uid, role);

        if (peerRef.uid === room.hostUid && typeof msg.waitingRoomEnabled === 'boolean') {
          room.waitingRoomEnabled = msg.waitingRoomEnabled;
        }

        if (room.locked && peerRef.uid !== room.hostUid && !room.admittedUids.has(peerRef.uid)) {
          sendJson(ws, {
            type: 'room_rejected',
            sessionId,
            reason: 'This meeting is locked by the host.',
          });
          return;
        }

        peerRef.activeSessionId = sessionId;

        if (room.waitingRoomEnabled && peerRef.uid !== room.hostUid && !room.admittedUids.has(peerRef.uid)) {
          room.waitingUsers.set(peerRef.uid, {
            uid: peerRef.uid,
            displayName: peerRef.displayName,
            requestedAtMs: Date.now(),
          });
          sendJson(ws, {
            type: 'room_waiting',
            sessionId,
            hostUid: room.hostUid,
          });
          broadcastRoomState(room);
          return;
        }

        room.waitingUsers.delete(peerRef.uid);
        room.admittedUids.add(peerRef.uid);
        room.joinedUids.add(peerRef.uid);
        broadcastRoomState(room);
        return;
      }

      if (type === 'room_leave') {
        leaveRoomForPeer(peerRef);
        return;
      }

      if (type === 'host_waiting_decision') {
        const sessionId = sanitizeShort(msg.sessionId, 128);
        const room = meetingRooms.get(sessionId);
        if (!room || room.hostUid !== peerRef.uid) return;
        const decision = String(msg.decision || '');

        if (decision === 'admit_all') {
          const admittedNow: string[] = [];
          for (const [wUid] of room.waitingUsers) {
            room.waitingUsers.delete(wUid);
            room.admittedUids.add(wUid);
            room.joinedUids.add(wUid);
            admittedNow.push(wUid);
          }
          broadcastRoomState(room);
          if (admittedNow.length > 0) {
            broadcastToUsers(admittedNow, { type: 'room_admitted', sessionId });
          }
          return;
        }

        const targetUid = sanitizeShort(msg.targetUid, 128);
        if (!SAFE_ID_RE.test(targetUid)) return;
        if (decision === 'admit') {
          room.waitingUsers.delete(targetUid);
          room.admittedUids.add(targetUid);
          room.joinedUids.add(targetUid);
          broadcastToUsers([targetUid], { type: 'room_admitted', sessionId });
          broadcastRoomState(room);
        } else if (decision === 'reject') {
          room.waitingUsers.delete(targetUid);
          room.admittedUids.delete(targetUid);
          room.joinedUids.delete(targetUid);
          broadcastToUsers([targetUid], {
            type: 'room_rejected',
            sessionId,
            reason: 'The host did not admit you to this meeting.',
          });
          broadcastRoomState(room);
        }
        return;
      }

      if (type === 'host_room_settings') {
        const sessionId = sanitizeShort(msg.sessionId, 128);
        const room = meetingRooms.get(sessionId);
        if (!room || room.hostUid !== peerRef.uid) return;

        if (typeof msg.locked === 'boolean') room.locked = msg.locked;
        if (typeof msg.waitingRoomEnabled === 'boolean') room.waitingRoomEnabled = msg.waitingRoomEnabled;
        if (typeof msg.muteAllLocked === 'boolean') room.muteAllLocked = msg.muteAllLocked;
        if (msg.spotlightUid === null) {
          room.spotlightUid = null;
        } else if (typeof msg.spotlightUid === 'string' && SAFE_ID_RE.test(msg.spotlightUid)) {
          room.spotlightUid = msg.spotlightUid;
        }
        broadcastRoomState(room);
        return;
      }

      if (type === 'host_mute_participant') {
        const sessionId = sanitizeShort(msg.sessionId, 128);
        const room = meetingRooms.get(sessionId);
        if (!room || room.hostUid !== peerRef.uid) return;
        const muteAll = Boolean(msg.all);
        if (muteAll) {
          const targets = Array.from(room.joinedUids).filter((u) => u !== peerRef!.uid);
          if (targets.length > 0) {
            broadcastToUsers(targets, {
              type: 'room_force_mute',
              sessionId,
              mutedByHost: peerRef.displayName,
            });
          }
        } else if (typeof msg.targetUid === 'string' && SAFE_ID_RE.test(msg.targetUid) && msg.targetUid !== peerRef.uid) {
          broadcastToUsers([msg.targetUid], {
            type: 'room_force_mute',
            sessionId,
            mutedByHost: peerRef.displayName,
          });
        }
        return;
      }

      if (type === 'host_breakout_manage') {
        const sessionId = sanitizeShort(msg.sessionId, 128);
        const room = meetingRooms.get(sessionId);
        if (!room || room.hostUid !== peerRef.uid) return;
        const action = String(msg.action || '');

        if (action === 'create_and_open') {
          const rawRooms = Array.isArray(msg.rooms) ? msg.rooms.slice(0, 6) : [];
          const nextRooms: BreakoutRoomState[] = [];
          for (let idx = 0; idx < rawRooms.length; idx += 1) {
            const r = rawRooms[idx] as { id?: unknown; name?: unknown; topic?: unknown; participantUids?: unknown };
            const rid = sanitizeShort(r.id, 32).replace(/[^a-zA-Z0-9_-]/g, '') || `bo_${idx + 1}`;
            const rname = sanitizeShort(r.name, 48) || `Breakout Room ${idx + 1}`;
            const rtopic = sanitizeShort(r.topic, 80);
            const pUids = Array.isArray(r.participantUids)
              ? r.participantUids.filter((u): u is string => typeof u === 'string' && SAFE_ID_RE.test(u))
              : [];
            nextRooms.push({
              id: rid,
              name: rname,
              ...(rtopic ? { topic: rtopic } : {}),
              participantUids: Array.from(new Set(pUids)),
            });
          }
          if (nextRooms.length === 0) {
            nextRooms.push(
              { id: 'bo_1', name: 'Breakout Room 1', topic: 'Fluency Pair Practice', participantUids: [] },
              { id: 'bo_2', name: 'Breakout Room 2', topic: 'Vocabulary & Dialogue', participantUids: [] }
            );
          }
          room.breakoutRooms = nextRooms;
          room.breakoutActive = true;
          room.lastBroadcast = null;
          broadcastRoomState(room);
        } else if (action === 'broadcast') {
          const broadcastText = sanitizeShort(msg.broadcastText, 240);
          if (!broadcastText) return;
          room.lastBroadcast = {
            message: broadcastText,
            senderName: peerRef.displayName,
            ts: Date.now(),
          };
          const targets = Array.from(new Set([room.hostUid, ...room.joinedUids])).filter(Boolean);
          broadcastToUsers(targets, {
            type: 'room_breakout_broadcast',
            sessionId,
            message: broadcastText,
            senderName: peerRef.displayName,
            ts: room.lastBroadcast.ts,
          });
          broadcastRoomState(room);
        } else if (action === 'close_all') {
          room.breakoutActive = false;
          for (const b of room.breakoutRooms) {
            b.participantUids = [];
          }
          broadcastRoomState(room);
        }
        return;
      }

      if (type === 'room_breakout_move') {
        const sessionId = sanitizeShort(msg.sessionId, 128);
        const room = meetingRooms.get(sessionId);
        if (!room || !room.breakoutActive) return;
        const targetUid =
          room.hostUid === peerRef.uid && typeof msg.targetUid === 'string' && SAFE_ID_RE.test(msg.targetUid)
            ? msg.targetUid
            : peerRef.uid;
        if (!room.admittedUids.has(targetUid)) return;
        const targetBreakoutId =
          typeof msg.targetBreakoutId === 'string' ? sanitizeShort(msg.targetBreakoutId, 32) : null;

        for (const b of room.breakoutRooms) {
          b.participantUids = b.participantUids.filter((u) => u !== targetUid);
          if (targetBreakoutId && b.id === targetBreakoutId) {
            b.participantUids.push(targetUid);
          }
        }
        broadcastRoomState(room);
        return;
      }

      if (type === 'room_caption') {
        const sessionId = sanitizeShort(msg.sessionId, 128);
        const room = meetingRooms.get(sessionId);
        if (!room || (!room.admittedUids.has(peerRef.uid) && room.hostUid !== peerRef.uid)) return;
        const text = sanitizeShort(msg.text, 400);
        if (!text) return;
        const targets = Array.from(room.joinedUids).filter((u) => u !== peerRef!.uid);
        if (targets.length > 0) {
          broadcastToUsers(targets, {
            type: 'room_caption',
            sessionId,
            uid: peerRef.uid,
            displayName: peerRef.displayName,
            text,
            isFinal: Boolean(msg.isFinal),
            ts: Date.now(),
          });
        }
        return;
      }

      if (type === 'room_reaction') {
        const sessionId = sanitizeShort(msg.sessionId, 128);
        const room = meetingRooms.get(sessionId);
        if (!room || (!room.admittedUids.has(peerRef.uid) && room.hostUid !== peerRef.uid)) return;
        const emoji = typeof msg.emoji === 'string' ? msg.emoji.trim() : '';
        if (!ALLOWED_REACTION_EMOJIS.has(emoji)) return;
        const targets = Array.from(room.joinedUids);
        broadcastToUsers(targets, {
          type: 'room_reaction',
          sessionId,
          uid: peerRef.uid,
          displayName: peerRef.displayName,
          emoji,
          ts: Date.now(),
        });
        return;
      }

      if (type === 'room_poll') {
        const sessionId = sanitizeShort(msg.sessionId, 128);
        const room = meetingRooms.get(sessionId);
        if (!room || (!room.admittedUids.has(peerRef.uid) && room.hostUid !== peerRef.uid)) return;
        const action = String(msg.action || '');
        if (action === 'create' && room.hostUid === peerRef.uid) {
          const question = sanitizeShort(msg.question, 160);
          const rawOpts = Array.isArray(msg.options) ? msg.options : [];
          const cleanOpts = rawOpts
            .map((o) => sanitizeShort(o, 80))
            .filter((o) => o.length > 0)
            .slice(0, 5);
          if (!question || cleanOpts.length < 2) return;
          room.activePoll = {
            id: `poll_${Date.now().toString(36)}`,
            question,
            options: cleanOpts.map((text, idx) => ({
              id: `opt_${idx + 1}`,
              text,
              voterUids: [],
            })),
            createdByUid: peerRef.uid,
            createdByName: peerRef.displayName,
            closed: false,
            createdAtMs: Date.now(),
          };
          broadcastRoomState(room);
        } else if (action === 'vote' && room.activePoll && !room.activePoll.closed) {
          const optionId = sanitizeShort(msg.optionId, 32);
          const targetOpt = room.activePoll.options.find((o) => o.id === optionId);
          if (!targetOpt) return;
          for (const opt of room.activePoll.options) {
            opt.voterUids = opt.voterUids.filter((u) => u !== peerRef!.uid);
          }
          targetOpt.voterUids.push(peerRef.uid);
          broadcastRoomState(room);
        } else if (action === 'close' && room.hostUid === peerRef.uid && room.activePoll) {
          room.activePoll.closed = true;
          broadcastRoomState(room);
        }
      }
    });

    ws.on('close', cleanup);
    ws.on('error', cleanup);
  });
}
