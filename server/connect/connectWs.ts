import type { IncomingMessage } from 'node:http';
import type { Server } from 'node:http';
import { WebSocketServer, type RawData, type WebSocket as WsSocket } from 'ws';

export interface ConnectVerifiedUser {
  uid: string;
  email: string;
  emailVerified: boolean;
}

export type PresenceStatus = 'online' | 'away' | 'busy' | 'in_call' | 'offline';

interface ConnectPeerSocket {
  ws: WsSocket;
  uid: string;
  displayName: string;
  presence: PresenceStatus;
  showOnlineStatus: boolean;
  lastHeartbeatMs: number;
  friendWatchList: string[];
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
const SAFE_ID_RE = /^[a-zA-Z0-9_-]{1,128}$/;
const STALE_SOCKET_TIMEOUT_MS = 75_000;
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

    const cleanup = () => {
      clearTimeout(authTimeout);
      if (!peerRef) return;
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
      }
    });

    ws.on('close', cleanup);
    ws.on('error', cleanup);
  });
}
