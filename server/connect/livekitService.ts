import {
  AccessToken,
  RoomServiceClient,
  WebhookReceiver,
  type WebhookEvent,
} from 'livekit-server-sdk';

export interface LiveKitRuntimeConfig {
  url: string;
  apiKey: string;
  apiSecret: string;
  maxParticipants: number;
}

const ROOM_NAME_RE = /^fluentra_call_[a-zA-Z0-9_-]{4,110}$/;
const IDENTITY_RE = /^[a-zA-Z0-9_-]{1,128}$/;

export function getLiveKitRuntimeConfig(): LiveKitRuntimeConfig {
  const rawUrl = (process.env.LIVEKIT_URL || '').trim();
  const apiKey = (process.env.LIVEKIT_API_KEY || '').trim();
  const apiSecret = (process.env.LIVEKIT_API_SECRET || '').trim();
  const rawMax = Number(process.env.CONNECT_MAX_PARTICIPANTS || 8);
  const maxParticipants = Number.isFinite(rawMax)
    ? Math.max(2, Math.min(16, Math.floor(rawMax)))
    : 8;

  return {
    url: rawUrl,
    apiKey,
    apiSecret,
    maxParticipants,
  };
}

export function isLiveKitConfigured(cfg = getLiveKitRuntimeConfig()): boolean {
  return Boolean(
    cfg.url &&
      (cfg.url.startsWith('wss://') || cfg.url.startsWith('ws://') || cfg.url.startsWith('https://')) &&
      cfg.apiKey.length >= 4 &&
      cfg.apiSecret.length >= 8
  );
}

export function getLiveKitHttpUrl(wsUrl: string): string {
  if (wsUrl.startsWith('wss://')) return `https://${wsUrl.slice('wss://'.length)}`;
  if (wsUrl.startsWith('ws://')) return `http://${wsUrl.slice('ws://'.length)}`;
  return wsUrl;
}

export async function mintLiveKitParticipantToken(params: {
  roomName: string;
  identity: string;
  displayName: string;
  isHost: boolean;
  canPublish?: boolean;
  ttlSeconds?: number;
  metadata?: Record<string, string>;
  configOverride?: LiveKitRuntimeConfig;
}): Promise<{ token: string; wsUrl: string; expiresAtMs: number }> {
  const cfg = params.configOverride ?? getLiveKitRuntimeConfig();
  if (!isLiveKitConfigured(cfg)) {
    throw new Error('LIVEKIT_NOT_CONFIGURED');
  }
  if (!ROOM_NAME_RE.test(params.roomName)) {
    throw new Error('INVALID_ROOM_NAME');
  }
  if (!IDENTITY_RE.test(params.identity)) {
    throw new Error('INVALID_IDENTITY');
  }

  const ttlSeconds = Math.max(120, Math.min(3600, Math.floor(params.ttlSeconds ?? 1800)));
  const cleanName = params.displayName.replace(/[\r\n\t]+/g, ' ').trim().slice(0, 80) || 'Learner';
  const at = new AccessToken(cfg.apiKey, cfg.apiSecret, {
    identity: params.identity,
    name: cleanName,
    ttl: ttlSeconds,
    metadata: params.metadata ? JSON.stringify(params.metadata) : undefined,
  });

  at.addGrant({
    roomJoin: true,
    room: params.roomName,
    canPublish: params.canPublish !== false,
    canSubscribe: true,
    canPublishData: true,
    roomAdmin: Boolean(params.isHost),
  });

  const token = await at.toJwt();
  return {
    token,
    wsUrl: cfg.url,
    expiresAtMs: Date.now() + ttlSeconds * 1000,
  };
}

export async function removeLiveKitParticipant(
  roomName: string,
  targetIdentity: string,
  configOverride?: LiveKitRuntimeConfig
): Promise<boolean> {
  const cfg = configOverride ?? getLiveKitRuntimeConfig();
  if (!isLiveKitConfigured(cfg)) return false;
  if (!ROOM_NAME_RE.test(roomName) || !IDENTITY_RE.test(targetIdentity)) return false;
  try {
    const client = new RoomServiceClient(getLiveKitHttpUrl(cfg.url), cfg.apiKey, cfg.apiSecret);
    await client.removeParticipant(roomName, targetIdentity);
    return true;
  } catch {
    return false;
  }
}

export async function endLiveKitRoom(
  roomName: string,
  configOverride?: LiveKitRuntimeConfig
): Promise<boolean> {
  const cfg = configOverride ?? getLiveKitRuntimeConfig();
  if (!isLiveKitConfigured(cfg)) return false;
  if (!ROOM_NAME_RE.test(roomName)) return false;
  try {
    const client = new RoomServiceClient(getLiveKitHttpUrl(cfg.url), cfg.apiKey, cfg.apiSecret);
    await client.deleteRoom(roomName);
    return true;
  } catch {
    return false;
  }
}

export async function verifyAndParseLiveKitWebhook(
  rawBody: string,
  authHeader: string | undefined,
  configOverride?: LiveKitRuntimeConfig
): Promise<WebhookEvent | null> {
  const cfg = configOverride ?? getLiveKitRuntimeConfig();
  if (!isLiveKitConfigured(cfg) || !rawBody || !authHeader) {
    return null;
  }
  try {
    const receiver = new WebhookReceiver(cfg.apiKey, cfg.apiSecret);
    return await receiver.receive(rawBody, authHeader);
  } catch {
    return null;
  }
}
