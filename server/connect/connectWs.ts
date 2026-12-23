import type { IncomingMessage } from 'node:http';
import type { Server } from 'node:http';
import { WebSocketServer, type RawData, type WebSocket as WsSocket } from 'ws';

export interface ConnectVerifiedUser {
  uid: string;
  email: string;
  emailVerified: boolean;
}

export type PresenceStatus = 'online' | 'in_call' | 'offline';

interface ConnectPeerSocket {
  ws: WsSocket;
  uid: string;
  displayName: string;
  presence: PresenceStatus;
  showOnlineStatus: boolean;
  lastHeartbeatMs: number;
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
const userPresenceState = new Map<string, { status: PresenceStatus; showOnlineStatus: boolean; updatedAtMs: number }>();
const SAFE_ID_RE = /^[a-zA-Z0-9_-]{1,128}$/;

function sanitizeShort(val: unknown, maxLen: number): string {
  if (typeof val !== 'string') return '';
  return val.replace(/[\u0000-\u001f\u007f<>]+/g, '').trim().slice(0, maxLen);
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

export function resetConnectWsForTests(): void {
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
    let friendWatchList: string[] = [];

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
      const set = uidSockets.get(uid);
      if (set) {
        set.delete(peerRef);
        if (set.size === 0) {
          uidSockets.delete(uid);
          userPresenceState.set(uid, {
            status: 'offline',
            showOnlineStatus: peerRef.showOnlineStatus,
            updatedAtMs: Date.now(),
          });
          if (friendWatchList.length > 0 && peerRef.showOnlineStatus) {
            broadcastToUsers(friendWatchList, {
              type: 'presence_update',
              uid,
              status: 'offline',
            });
          }
        }
      }
      peerRef = null;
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
        const initialPresence: PresenceStatus =
          msg.presence === 'in_call' ? 'in_call' : showOnlineStatus ? 'online' : 'offline';

        if (Array.isArray(msg.friendUids)) {
          friendWatchList = msg.friendUids
            .filter((x): x is string => typeof x === 'string' && SAFE_ID_RE.test(x) && x !== verified.uid)
            .slice(0, 120);
        }

        if (peerRef) cleanup();
        peerRef = {
          ws,
          uid: verified.uid,
          displayName,
          presence: initialPresence,
          showOnlineStatus,
          lastHeartbeatMs: Date.now(),
        };

        let set = uidSockets.get(verified.uid);
        if (!set) {
          set = new Set();
          uidSockets.set(verified.uid, set);
        }
        set.add(peerRef);

        userPresenceState.set(verified.uid, {
          status: initialPresence,
          showOnlineStatus,
          updatedAtMs: Date.now(),
        });

        sendJson(ws, {
          type: 'authenticated',
          uid: verified.uid,
          presenceMap: getOnlinePresenceMap(friendWatchList),
        });

        if (showOnlineStatus && friendWatchList.length > 0) {
          broadcastToUsers(friendWatchList, {
            type: 'presence_update',
            uid: verified.uid,
            status: initialPresence,
          });
        }
        return;
      }

      if (!peerRef) {
        sendJson(ws, { type: 'error', message: 'Authenticate first.' });
        return;
      }

      peerRef.lastHeartbeatMs = Date.now();

      if (type === 'ping') {
        sendJson(ws, { type: 'pong', ts: Date.now() });
        return;
      }

      if (type === 'watch_friends' && Array.isArray(msg.friendUids)) {
        friendWatchList = msg.friendUids
          .filter((x): x is string => typeof x === 'string' && SAFE_ID_RE.test(x) && x !== peerRef!.uid)
          .slice(0, 120);
        sendJson(ws, {
          type: 'presence_snapshot',
          presenceMap: getOnlinePresenceMap(friendWatchList),
        });
        return;
      }

      if (type === 'presence') {
        const showOnlineStatus = msg.showOnlineStatus !== false;
        const requested: PresenceStatus =
          msg.status === 'in_call' || msg.status === 'online' || msg.status === 'offline'
            ? msg.status
            : 'online';
        const effective: PresenceStatus = showOnlineStatus ? requested : 'offline';
        peerRef.showOnlineStatus = showOnlineStatus;
        peerRef.presence = effective;
        userPresenceState.set(peerRef.uid, {
          status: effective,
          showOnlineStatus,
          updatedAtMs: Date.now(),
        });
        if (friendWatchList.length > 0) {
          broadcastToUsers(friendWatchList, {
            type: 'presence_update',
            uid: peerRef.uid,
            status: effective,
          });
        }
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
