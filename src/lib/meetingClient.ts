import {
  createLocalAudioTrack,
  createLocalVideoTrack,
  LocalAudioTrack,
  LocalVideoTrack,
  Participant,
  Room,
  RoomEvent,
  Track,
  VideoPresets,
} from 'livekit-client';
import type {
  CreateMeetingInput,
  HostMeetingSummary,
  MeetingChatMessage,
  MeetingJoinResponse,
  MeetingParticipant,
  MeetingRole,
  MeetingRoomStatePayload,
  PublicMeetingInfo,
} from '../types/meeting';
import { buildMeetingInvitationText, buildMeetingUrl } from '../types/meeting';
import { authFetch } from './authFetch';
import { resolveWsUrl } from './wsUrl';

export class MeetingApiError extends Error {
  status: number;
  code?: string;

  constructor(message: string, status: number, code?: string) {
    super(message);
    this.name = 'MeetingApiError';
    this.status = status;
    this.code = code;
  }
}

export interface StoredMeetingSession {
  meetingId: string;
  participantId: string;
  meetToken: string;
  displayName: string;
  role: MeetingRole;
  isGuest: boolean;
  entryState: 'admitted' | 'waiting';
  livekitConfigured: boolean;
  livekitUrl: string | null;
  livekitToken: string | null;
  preferredMicMuted?: boolean;
  preferredCamOff?: boolean;
  preferredAudioInputId?: string;
  preferredVideoInputId?: string;
  savedAtMs: number;
}

const SESSION_KEY_PREFIX = 'fluentra_meet_session_v1:';
const SESSION_MAX_AGE_MS = 6 * 60 * 60 * 1000;

export function saveMeetingSession(session: StoredMeetingSession): void {
  if (typeof window === 'undefined') return;
  try {
    window.sessionStorage.setItem(
      `${SESSION_KEY_PREFIX}${session.meetingId}`,
      JSON.stringify(session)
    );
  } catch {
    // Ignore storage quota/privacy mode failures.
  }
}

export function loadMeetingSession(meetingId: string): StoredMeetingSession | null {
  if (typeof window === 'undefined' || !meetingId) return null;
  try {
    const raw = window.sessionStorage.getItem(`${SESSION_KEY_PREFIX}${meetingId}`);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as StoredMeetingSession;
    if (
      !parsed ||
      parsed.meetingId !== meetingId ||
      typeof parsed.meetToken !== 'string' ||
      !parsed.meetToken ||
      typeof parsed.participantId !== 'string' ||
      Date.now() - Number(parsed.savedAtMs || 0) > SESSION_MAX_AGE_MS
    ) {
      window.sessionStorage.removeItem(`${SESSION_KEY_PREFIX}${meetingId}`);
      return null;
    }
    return parsed;
  } catch {
    return null;
  }
}

export function clearMeetingSession(meetingId: string): void {
  if (typeof window === 'undefined' || !meetingId) return;
  try {
    window.sessionStorage.removeItem(`${SESSION_KEY_PREFIX}${meetingId}`);
  } catch {
    // Ignore storage failures.
  }
}

async function parseJsonOrThrow<T>(res: Response): Promise<T> {
  let payload: Record<string, unknown> = {};
  try {
    payload = (await res.json()) as Record<string, unknown>;
  } catch {
    payload = {};
  }
  if (!res.ok) {
    const message =
      typeof payload.error === 'string' && payload.error.trim()
        ? payload.error
        : `Request failed (${res.status}).`;
    const code = typeof payload.code === 'string' ? payload.code : undefined;
    throw new MeetingApiError(message, res.status, code);
  }
  return payload as T;
}

export async function createMeeting(
  input: CreateMeetingInput & {
    hostName?: string;
    hostAvatarUrl?: string;
    regeneratePersonalId?: boolean;
  }
): Promise<{ meeting: HostMeetingSummary; reused: boolean }> {
  const res = await authFetch('/api/meetings', {
    method: 'POST',
    body: JSON.stringify(input),
  });
  const data = await parseJsonOrThrow<{ ok: true; meeting: HostMeetingSummary; reused: boolean }>(
    res
  );
  return { meeting: data.meeting, reused: Boolean(data.reused) };
}

export async function fetchMyMeetings(): Promise<HostMeetingSummary[]> {
  const res = await authFetch('/api/meetings/mine', { method: 'GET' });
  const data = await parseJsonOrThrow<{ ok: true; meetings: HostMeetingSummary[] }>(res);
  return Array.isArray(data.meetings) ? data.meetings : [];
}

export async function fetchPublicMeeting(
  meetingId: string
): Promise<PublicMeetingInfo & { passcodePreview?: string }> {
  const res = await authFetch(`/api/meetings/${encodeURIComponent(meetingId)}`, {
    method: 'GET',
  });
  const data = await parseJsonOrThrow<{
    ok: true;
    meeting: PublicMeetingInfo & { passcodePreview?: string };
  }>(res);
  return data.meeting;
}

export async function joinMeeting(
  meetingId: string,
  params: {
    displayName: string;
    avatarUrl?: string;
    passcode?: string;
    existingMeetToken?: string;
  }
): Promise<MeetingJoinResponse> {
  const res = await authFetch(`/api/meetings/${encodeURIComponent(meetingId)}/join`, {
    method: 'POST',
    body: JSON.stringify(params),
  });
  return parseJsonOrThrow<MeetingJoinResponse>(res);
}

export async function updateMeetingSettings(
  meetingId: string,
  settings: {
    locked?: boolean;
    waitingRoomEnabled?: boolean;
    allowGuests?: boolean;
    requireAuth?: boolean;
    title?: string;
  }
): Promise<PublicMeetingInfo & { passcodePreview?: string }> {
  const res = await authFetch(`/api/meetings/${encodeURIComponent(meetingId)}/settings`, {
    method: 'POST',
    body: JSON.stringify(settings),
  });
  const data = await parseJsonOrThrow<{
    ok: true;
    meeting: PublicMeetingInfo & { passcodePreview?: string };
  }>(res);
  return data.meeting;
}

export async function endMeetingByHost(meetingId: string): Promise<void> {
  const res = await authFetch(`/api/meetings/${encodeURIComponent(meetingId)}/end`, {
    method: 'POST',
    body: JSON.stringify({}),
  });
  await parseJsonOrThrow<{ ok: true }>(res);
}

export async function copyTextSafe(text: string): Promise<boolean> {
  if (typeof window === 'undefined') return false;
  try {
    if (navigator.clipboard && typeof navigator.clipboard.writeText === 'function') {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch {
    // Fallback below
  }
  try {
    const textarea = document.createElement('textarea');
    textarea.value = text;
    textarea.setAttribute('readonly', '');
    textarea.style.position = 'fixed';
    textarea.style.opacity = '0';
    textarea.style.pointerEvents = 'none';
    document.body.appendChild(textarea);
    textarea.select();
    const ok = document.execCommand('copy');
    document.body.removeChild(textarea);
    return ok;
  } catch {
    return false;
  }
}

export async function shareMeetingNative(opts: {
  title: string;
  hostName: string;
  meetingId: string;
  passcode?: string | null;
}): Promise<'shared' | 'copied' | 'failed'> {
  const url = buildMeetingUrl(opts.meetingId, 'entry');
  const text = buildMeetingInvitationText(opts);
  if (typeof navigator !== 'undefined' && typeof navigator.share === 'function') {
    try {
      await navigator.share({
        title: `Fluentra Meeting: ${opts.title}`,
        text,
        url,
      });
      return 'shared';
    } catch (err) {
      if (err instanceof Error && err.name === 'AbortError') {
        return 'shared';
      }
      // Fall through to clipboard copy if share API fails for non-abort reasons
    }
  }
  const copied = await copyTextSafe(text);
  return copied ? 'copied' : 'failed';
}

export interface MeetingMediaTile {
  participantId: string;
  displayName: string;
  avatarUrl?: string;
  role: MeetingRole;
  isGuest: boolean;
  isLocal: boolean;
  micMuted: boolean;
  camOff: boolean;
  screenSharing: boolean;
  handRaised: boolean;
  isSpeaking: boolean;
  videoEl: HTMLVideoElement | null;
  screenEl: HTMLVideoElement | null;
}

export interface MeetingSessionCallbacks {
  onConnectionChange: (
    state: 'connecting' | 'waiting' | 'connected' | 'reconnecting' | 'disconnected'
  ) => void;
  onRoomState: (room: MeetingRoomStatePayload) => void;
  onTilesChange: (tiles: MeetingMediaTile[]) => void;
  onChatMessage: (msg: MeetingChatMessage) => void;
  onRoleChanged: (role: MeetingRole) => void;
  onForceMuted: (byName: string) => void;
  onRemoved: (reason: string) => void;
  onRejected: (reason: string) => void;
  onMeetingEnded: (reason: string) => void;
  onError: (message: string) => void;
}

interface RemotePeerEntry {
  participantId: string;
  displayName: string;
  pc: RTCPeerConnection;
  makingOffer: boolean;
  ignoreOffer: boolean;
  isPolite: boolean;
  camStream: MediaStream | null;
  screenStream: MediaStream | null;
  audioStream: MediaStream | null;
  videoTracks: Array<{ track: MediaStreamTrack; streamIds: string[] }>;
  screenSenders: RTCRtpSender[];
  videoEl: HTMLVideoElement | null;
  screenEl: HTMLVideoElement | null;
  audioEl: HTMLAudioElement | null;
  analyser: AnalyserNode | null;
  audioLevel: number;
}

const RTC_CONFIG: RTCConfiguration = {
  iceServers: [
    { urls: 'stun:stun.l.google.com:19302' },
    { urls: 'stun:stun1.l.google.com:19302' },
    { urls: 'stun:stun2.l.google.com:19302' },
    { urls: 'stun:stun.stunprotocol.org:3478' },
    { urls: 'stun:stun.services.mozilla.com' },
  ],
};

export class MeetingSessionClient {
  private callbacks: MeetingSessionCallbacks;
  private ws: WebSocket | null = null;
  private heartbeatTimer: number | null = null;
  private reconnectTimer: number | null = null;
  private reconnectAttempts = 0;
  private destroyed = false;
  private terminalClosed = false;

  private meetToken = '';
  private meetingId = '';
  private localParticipantId = '';
  private localDisplayName = 'You';
  private localRole: MeetingRole = 'participant';
  private localIsGuest = false;
  private admitted = false;

  private micMuted = false;
  private camOff = false;
  private screenSharing = false;
  private handRaised = false;
  private preferredAudioInputId = '';
  private preferredVideoInputId = '';

  private roomState: MeetingRoomStatePayload | null = null;
  private peerInfoMap = new Map<string, MeetingParticipant>();

  // Media mode: LiveKit SFU when server keys are configured, else direct WebRTC mesh
  private livekitConfigured = false;
  private livekitUrl: string | null = null;
  private livekitToken: string | null = null;
  private livekitRoom: Room | null = null;
  private lkLocalAudio: LocalAudioTrack | null = null;
  private lkLocalVideo: LocalVideoTrack | null = null;
  private lkAttached = new Map<string, { el: HTMLMediaElement; trackId: string }>();

  // P2P mesh state
  private localStream: MediaStream | null = null;
  private localScreenStream: MediaStream | null = null;
  private localVideoEl: HTMLVideoElement | null = null;
  private localScreenEl: HTMLVideoElement | null = null;
  private remotePeers = new Map<string, RemotePeerEntry>();

  // Audio activity meter
  private audioCtx: AudioContext | null = null;
  private localAnalyser: AnalyserNode | null = null;
  private localAudioLevel = 0;
  private meterTimer: number | null = null;

  constructor(callbacks: MeetingSessionCallbacks) {
    this.callbacks = callbacks;
  }

  public async connect(params: {
    meetingId: string;
    meetToken: string;
    participantId: string;
    displayName: string;
    role: MeetingRole;
    isGuest: boolean;
    livekitConfigured: boolean;
    livekitUrl: string | null;
    livekitToken: string | null;
    initialMicMuted?: boolean;
    initialCamOff?: boolean;
    audioInputId?: string;
    videoInputId?: string;
  }): Promise<void> {
    this.destroyed = false;
    this.terminalClosed = false;
    this.meetingId = params.meetingId;
    this.meetToken = params.meetToken;
    this.localParticipantId = params.participantId;
    this.localDisplayName = params.displayName;
    this.localRole = params.role;
    this.localIsGuest = params.isGuest;
    this.livekitConfigured = params.livekitConfigured;
    this.livekitUrl = params.livekitUrl;
    this.livekitToken = params.livekitToken;
    this.micMuted = Boolean(params.initialMicMuted);
    this.camOff = Boolean(params.initialCamOff);
    this.preferredAudioInputId = params.audioInputId || '';
    this.preferredVideoInputId = params.videoInputId || '';

    this.callbacks.onConnectionChange('connecting');
    this.openWebSocket();
  }

  private openWebSocket(): void {
    if (this.destroyed || this.terminalClosed) return;
    if (this.ws) {
      try {
        this.ws.onclose = null;
        this.ws.close();
      } catch {
        // ignore
      }
      this.ws = null;
    }

    const ws = new WebSocket(resolveWsUrl('/api/meet-ws'));
    this.ws = ws;

    ws.onopen = () => {
      this.reconnectAttempts = 0;
      this.sendWs({
        type: 'join',
        meetToken: this.meetToken,
        micMuted: this.micMuted,
        camOff: this.camOff,
      });
      this.startHeartbeat();
    };

    ws.onmessage = (ev) => {
      void this.handleWsMessage(String(ev.data || ''));
    };

    ws.onerror = () => {
      // onclose handles reconnect cleanly
    };

    ws.onclose = () => {
      this.stopHeartbeat();
      if (this.destroyed || this.terminalClosed) {
        this.callbacks.onConnectionChange('disconnected');
        return;
      }
      this.callbacks.onConnectionChange('reconnecting');
      const delay = Math.min(8000, 1000 * Math.pow(1.6, this.reconnectAttempts));
      this.reconnectAttempts += 1;
      if (this.reconnectTimer !== null) window.clearTimeout(this.reconnectTimer);
      this.reconnectTimer = window.setTimeout(() => {
        this.openWebSocket();
      }, delay);
    };
  }

  private sendWs(payload: Record<string, unknown>): void {
    if (this.ws && this.ws.readyState === WebSocket.OPEN) {
      this.ws.send(JSON.stringify(payload));
    }
  }

  private startHeartbeat(): void {
    this.stopHeartbeat();
    this.heartbeatTimer = window.setInterval(() => {
      this.sendWs({ type: 'ping' });
    }, 25_000);
  }

  private stopHeartbeat(): void {
    if (this.heartbeatTimer !== null) {
      window.clearInterval(this.heartbeatTimer);
      this.heartbeatTimer = null;
    }
  }

  private async handleWsMessage(raw: string): Promise<void> {
    let msg: Record<string, unknown>;
    try {
      msg = JSON.parse(raw) as Record<string, unknown>;
    } catch {
      return;
    }
    const type = String(msg.type || '');

    if (type === 'waiting_room') {
      this.admitted = false;
      this.callbacks.onConnectionChange('waiting');
      return;
    }

    if (type === 'joined' || type === 'admitted') {
      this.admitted = true;
      if (typeof msg.role === 'string') {
        this.localRole = msg.role as MeetingRole;
        this.callbacks.onRoleChanged(this.localRole);
      }
      if (msg.livekitConfigured && typeof msg.livekitUrl === 'string' && typeof msg.livekitToken === 'string') {
        this.livekitConfigured = true;
        this.livekitUrl = msg.livekitUrl;
        this.livekitToken = msg.livekitToken;
      }
      if (msg.room && typeof msg.room === 'object') {
        this.applyRoomState(msg.room as MeetingRoomStatePayload, true);
      }
      this.callbacks.onConnectionChange('connected');

      if (this.livekitConfigured && this.livekitUrl && this.livekitToken) {
        await this.ensureLiveKitConnected();
      } else {
        await this.ensureLocalP2PMedia();
        const peers = Array.isArray(msg.peers) ? (msg.peers as Array<{ participantId: string; displayName: string }>) : [];
        for (const p of peers) {
          if (p.participantId && p.participantId !== this.localParticipantId) {
            this.ensureRemotePeer(p.participantId, p.displayName || 'Participant');
          }
        }
        this.emitTiles();
      }
      return;
    }

    if (type === 'room_state' && msg.room && typeof msg.room === 'object') {
      this.applyRoomState(msg.room as MeetingRoomStatePayload, false);
      return;
    }

    if (type === 'peer_joined') {
      const pid = String(msg.participantId || '');
      const name = String(msg.displayName || 'Participant');
      if (pid && pid !== this.localParticipantId && !this.livekitConfigured) {
        this.ensureRemotePeer(pid, name);
        this.emitTiles();
      }
      return;
    }

    if (type === 'peer_left') {
      const pid = String(msg.participantId || '');
      if (pid) {
        this.closeRemotePeer(pid);
        this.peerInfoMap.delete(pid);
        this.emitTiles();
      }
      return;
    }

    if (type === 'chat_message' && msg.message && typeof msg.message === 'object') {
      this.callbacks.onChatMessage(msg.message as MeetingChatMessage);
      return;
    }

    if (type === 'webrtc_offer' || type === 'webrtc_answer' || type === 'webrtc_ice') {
      if (this.livekitConfigured) return;
      await this.handleWebRtcSignal(msg);
      return;
    }

    if (type === 'force_mute') {
      const byName = typeof msg.byName === 'string' ? msg.byName : 'Host';
      await this.setMicMuted(true, false);
      this.callbacks.onForceMuted(byName);
      return;
    }

    if (type === 'role_changed' && typeof msg.role === 'string') {
      this.localRole = msg.role as MeetingRole;
      this.callbacks.onRoleChanged(this.localRole);
      return;
    }

    if (type === 'removed') {
      this.terminalClosed = true;
      const reason = typeof msg.reason === 'string' ? msg.reason : 'You were removed by the host.';
      this.callbacks.onRemoved(reason);
      this.destroy();
      return;
    }

    if (type === 'rejected') {
      this.terminalClosed = true;
      const reason = typeof msg.reason === 'string' ? msg.reason : 'The host declined your request to join.';
      this.callbacks.onRejected(reason);
      this.destroy();
      return;
    }

    if (type === 'meeting_ended') {
      this.terminalClosed = true;
      const reason = typeof msg.reason === 'string' ? msg.reason : 'The meeting has ended.';
      this.callbacks.onMeetingEnded(reason);
      this.destroy();
      return;
    }

    if (type === 'error') {
      const code = typeof msg.code === 'string' ? msg.code : '';
      const message = typeof msg.message === 'string' ? msg.message : 'Meeting connection error.';
      if (code === 'INVALID_TOKEN') {
        this.terminalClosed = true;
      }
      this.callbacks.onError(message);
    }
  }

  private applyRoomState(room: MeetingRoomStatePayload, includeInitialChat: boolean): void {
    this.roomState = room;
    this.peerInfoMap.clear();
    for (const p of room.participants || []) {
      this.peerInfoMap.set(p.participantId, p);
      if (p.participantId === this.localParticipantId && p.role !== this.localRole) {
        this.localRole = p.role;
        this.callbacks.onRoleChanged(p.role);
      }
    }
    this.callbacks.onRoomState(room);
    if (includeInitialChat && Array.isArray(room.chatHistory)) {
      for (const chat of room.chatHistory) {
        this.callbacks.onChatMessage(chat);
      }
    }
    if (!this.livekitConfigured) {
      for (const [, entry] of this.remotePeers) {
        const info = this.peerInfoMap.get(entry.participantId);
        if (info) {
          entry.displayName = info.displayName;
          this.reconcilePeerVideoTracks(entry, info.screenSharing);
        }
      }
    }
    this.emitTiles();
  }

  // ===== LiveKit SFU Mode =====
  private async ensureLiveKitConnected(): Promise<void> {
    if (this.livekitRoom || !this.livekitUrl || !this.livekitToken) return;
    const room = new Room({
      adaptiveStream: true,
      dynacast: true,
      videoCaptureDefaults: { resolution: VideoPresets.h720.resolution },
    });
    this.livekitRoom = room;

    const refresh = () => this.emitTiles();
    room
      .on(RoomEvent.ParticipantConnected, refresh)
      .on(RoomEvent.ParticipantDisconnected, refresh)
      .on(RoomEvent.TrackSubscribed, refresh)
      .on(RoomEvent.TrackUnsubscribed, refresh)
      .on(RoomEvent.TrackPublished, refresh)
      .on(RoomEvent.TrackUnpublished, refresh)
      .on(RoomEvent.TrackMuted, refresh)
      .on(RoomEvent.TrackUnmuted, refresh)
      .on(RoomEvent.LocalTrackPublished, refresh)
      .on(RoomEvent.LocalTrackUnpublished, refresh)
      .on(RoomEvent.ActiveSpeakersChanged, refresh);

    try {
      await room.connect(this.livekitUrl, this.livekitToken);
    } catch {
      this.livekitRoom = null;
      this.livekitConfigured = false;
      this.callbacks.onError('Could not connect to media server — switching to peer-to-peer mode.');
      await this.ensureLocalP2PMedia();
      if (this.roomState) {
        for (const p of this.roomState.participants) {
          if (p.participantId !== this.localParticipantId) {
            this.ensureRemotePeer(p.participantId, p.displayName);
          }
        }
      }
      this.emitTiles();
      return;
    }

    if (!this.micMuted) {
      try {
        this.lkLocalAudio = await createLocalAudioTrack({
          echoCancellation: true,
          noiseSuppression: true,
          autoGainControl: true,
          ...(this.preferredAudioInputId ? { deviceId: this.preferredAudioInputId } : {}),
        });
        await room.localParticipant.publishTrack(this.lkLocalAudio);
      } catch {
        this.micMuted = true;
        this.callbacks.onError('Microphone unavailable — joined in listen-only mode.');
      }
    }

    if (!this.camOff) {
      try {
        this.lkLocalVideo = await createLocalVideoTrack({
          resolution: VideoPresets.h720.resolution,
          ...(this.preferredVideoInputId ? { deviceId: this.preferredVideoInputId } : {}),
        });
        await room.localParticipant.publishTrack(this.lkLocalVideo);
      } catch {
        this.camOff = true;
      }
    }

    this.sendMediaState();
    this.emitTiles();
  }

  private getOrAttachLkEl(
    key: string,
    track: { attach: () => HTMLMediaElement; sid?: string; mediaStreamTrack?: MediaStreamTrack },
    configure: (el: HTMLMediaElement) => void
  ): HTMLMediaElement {
    const trackId = track.mediaStreamTrack?.id || track.sid || 'track';
    const existing = this.lkAttached.get(key);
    if (existing && existing.trackId === trackId) return existing.el;
    if (existing) {
      try {
        existing.el.srcObject = null;
        existing.el.remove();
      } catch {
        // ignore
      }
      this.lkAttached.delete(key);
    }
    const el = track.attach();
    configure(el);
    this.lkAttached.set(key, { el, trackId });
    return el;
  }

  // ===== Multi-Peer WebRTC Mesh Mode =====
  private async ensureLocalP2PMedia(): Promise<void> {
    if (this.localStream) return;
    const audioConstraint: MediaTrackConstraints | boolean = {
      echoCancellation: true,
      noiseSuppression: true,
      autoGainControl: true,
      ...(this.preferredAudioInputId ? { deviceId: { ideal: this.preferredAudioInputId } } : {}),
    };
    const videoConstraint: MediaTrackConstraints | boolean = this.camOff
      ? false
      : {
          width: { ideal: 1280 },
          height: { ideal: 720 },
          ...(this.preferredVideoInputId ? { deviceId: { ideal: this.preferredVideoInputId } } : {}),
        };

    try {
      this.localStream = await navigator.mediaDevices.getUserMedia({
        audio: audioConstraint,
        video: videoConstraint,
      });
    } catch {
      try {
        this.localStream = await navigator.mediaDevices.getUserMedia({
          audio: audioConstraint,
          video: false,
        });
        this.camOff = true;
      } catch {
        this.localStream = new MediaStream();
        this.micMuted = true;
        this.camOff = true;
        this.callbacks.onError('Camera/microphone unavailable — joined meeting in listen-only mode.');
      }
    }

    this.localStream.getAudioTracks().forEach((t) => {
      t.enabled = !this.micMuted;
    });
    this.localStream.getVideoTracks().forEach((t) => {
      t.enabled = !this.camOff;
    });
    if (this.localStream.getAudioTracks().length > 0) {
      this.attachLocalAnalyser(this.localStream);
    }
    this.sendMediaState();
  }

  private ensureRemotePeer(participantId: string, displayName: string): RemotePeerEntry {
    const existing = this.remotePeers.get(participantId);
    if (existing) {
      existing.displayName = displayName;
      return existing;
    }

    const pc = new RTCPeerConnection(RTC_CONFIG);
    const shouldOffer = this.localParticipantId.localeCompare(participantId) < 0;
    const entry: RemotePeerEntry = {
      participantId,
      displayName,
      pc,
      makingOffer: false,
      ignoreOffer: false,
      isPolite: !shouldOffer,
      camStream: null,
      screenStream: null,
      audioStream: null,
      videoTracks: [],
      screenSenders: [],
      videoEl: null,
      screenEl: null,
      audioEl: null,
      analyser: null,
      audioLevel: 0,
    };
    this.remotePeers.set(participantId, entry);

    if (this.localStream) {
      this.localStream.getTracks().forEach((track) => {
        pc.addTrack(track, this.localStream!);
      });
    }
    if (this.localScreenStream) {
      this.localScreenStream.getTracks().forEach((track) => {
        entry.screenSenders.push(pc.addTrack(track, this.localScreenStream!));
      });
    }

    pc.onicecandidate = (ev) => {
      if (ev.candidate) {
        this.sendWs({
          type: 'webrtc_ice',
          to: participantId,
          candidate: ev.candidate,
        });
      }
    };

    pc.onnegotiationneeded = async () => {
      if (entry.makingOffer || pc.signalingState !== 'stable') return;
      try {
        entry.makingOffer = true;
        await pc.setLocalDescription();
        if (pc.localDescription?.sdp) {
          this.sendWs({
            type: 'webrtc_offer',
            to: participantId,
            sdp: pc.localDescription.sdp,
          });
        }
      } catch {
        // ignore transient negotiation collisions
      } finally {
        entry.makingOffer = false;
      }
    };

    pc.ontrack = (ev) => {
      const track = ev.track;
      const streamIds = ev.streams.map((s) => s.id);
      if (track.kind === 'audio') {
        if (!entry.audioStream) entry.audioStream = new MediaStream();
        if (!entry.audioStream.getTrackById(track.id)) {
          entry.audioStream.addTrack(track);
        }
        this.ensureRemoteAudioEl(entry);
        this.attachRemoteAnalyser(entry, entry.audioStream);
      } else if (track.kind === 'video') {
        entry.videoTracks = entry.videoTracks.filter(
          (vt) => vt.track.id !== track.id && vt.track.readyState !== 'ended'
        );
        entry.videoTracks.push({ track, streamIds });
        track.addEventListener('ended', () => {
          entry.videoTracks = entry.videoTracks.filter((vt) => vt.track.id !== track.id);
          const info = this.peerInfoMap.get(entry.participantId);
          this.reconcilePeerVideoTracks(entry, Boolean(info?.screenSharing));
          this.emitTiles();
        });
        const info = this.peerInfoMap.get(entry.participantId);
        this.reconcilePeerVideoTracks(entry, Boolean(info?.screenSharing));
      }
      this.emitTiles();
    };

    if (shouldOffer) {
      queueMicrotask(() => {
        if (this.destroyed || !this.remotePeers.has(participantId)) return;
        if (entry.makingOffer || pc.signalingState !== 'stable') return;
        entry.makingOffer = true;
        void pc
          .createOffer()
          .then((offer) => pc.setLocalDescription(offer).then(() => offer))
          .then((offer) => {
            if (offer.sdp) {
              this.sendWs({ type: 'webrtc_offer', to: participantId, sdp: offer.sdp });
            }
          })
          .catch(() => null)
          .finally(() => {
            entry.makingOffer = false;
          });
      });
    }

    return entry;
  }

  private reconcilePeerVideoTracks(entry: RemotePeerEntry, isScreenSharing: boolean): void {
    const alive = entry.videoTracks.filter((vt) => vt.track.readyState !== 'ended');
    entry.videoTracks = alive;
    if (isScreenSharing && alive.length >= 2) {
      entry.camStream = new MediaStream([alive[0].track]);
      entry.screenStream = new MediaStream([alive[alive.length - 1].track]);
    } else if (isScreenSharing && alive.length === 1) {
      entry.camStream = null;
      entry.screenStream = new MediaStream([alive[0].track]);
    } else if (alive.length >= 1) {
      entry.camStream = new MediaStream([alive[0].track]);
      entry.screenStream = null;
    } else {
      entry.camStream = null;
      entry.screenStream = null;
    }
  }

  private async handleWebRtcSignal(msg: Record<string, unknown>): Promise<void> {
    const fromPid = typeof msg.from === 'string' ? msg.from : '';
    if (!fromPid || fromPid === this.localParticipantId) return;
    const fromName = typeof msg.fromName === 'string' ? msg.fromName : 'Participant';
    await this.ensureLocalP2PMedia();
    const entry = this.ensureRemotePeer(fromPid, fromName);
    const pc = entry.pc;

    try {
      if (msg.type === 'webrtc_offer' && typeof msg.sdp === 'string') {
        const offerCollision = entry.makingOffer || pc.signalingState !== 'stable';
        entry.ignoreOffer = !entry.isPolite && offerCollision;
        if (entry.ignoreOffer) return;
        if (offerCollision) {
          await Promise.all([
            pc.setLocalDescription({ type: 'rollback' }),
            pc.setRemoteDescription({ type: 'offer', sdp: msg.sdp }),
          ]);
        } else {
          await pc.setRemoteDescription({ type: 'offer', sdp: msg.sdp });
        }
        const answer = await pc.createAnswer();
        await pc.setLocalDescription(answer);
        if (answer.sdp) {
          this.sendWs({ type: 'webrtc_answer', to: fromPid, sdp: answer.sdp });
        }
      } else if (msg.type === 'webrtc_answer' && typeof msg.sdp === 'string') {
        if (pc.signalingState === 'have-local-offer') {
          await pc.setRemoteDescription({ type: 'answer', sdp: msg.sdp });
        }
      } else if (msg.type === 'webrtc_ice' && msg.candidate) {
        try {
          await pc.addIceCandidate(msg.candidate as RTCIceCandidateInit);
        } catch {
          // ignore stale candidates during renegotiation
        }
      }
    } catch {
      // ignore transient SDP race
    }
  }

  private ensureRemoteAudioEl(entry: RemotePeerEntry): void {
    if (!entry.audioStream || typeof document === 'undefined') return;
    if (!entry.audioEl) {
      const a = document.createElement('audio');
      a.autoplay = true;
      a.style.display = 'none';
      document.body.appendChild(a);
      entry.audioEl = a;
    }
    if (entry.audioEl.srcObject !== entry.audioStream) {
      entry.audioEl.srcObject = entry.audioStream;
    }
    void entry.audioEl.play().catch(() => null);
  }

  private closeRemotePeer(participantId: string): void {
    const entry = this.remotePeers.get(participantId);
    if (!entry) return;
    this.remotePeers.delete(participantId);
    try {
      entry.pc.close();
    } catch {
      // ignore
    }
    if (entry.videoEl) {
      entry.videoEl.srcObject = null;
      entry.videoEl = null;
    }
    if (entry.screenEl) {
      entry.screenEl.srcObject = null;
      entry.screenEl = null;
    }
    if (entry.audioEl) {
      entry.audioEl.srcObject = null;
      entry.audioEl.remove();
      entry.audioEl = null;
    }
  }

  // ===== Audio Speaking Level Meter =====
  private ensureAudioCtx(): AudioContext | null {
    if (typeof window === 'undefined') return null;
    try {
      const Ctx =
        window.AudioContext ||
        (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
      if (!Ctx) return null;
      if (!this.audioCtx) this.audioCtx = new Ctx();
      if (this.audioCtx.state === 'suspended') {
        void this.audioCtx.resume().catch(() => null);
      }
      return this.audioCtx;
    } catch {
      return null;
    }
  }

  private attachLocalAnalyser(stream: MediaStream): void {
    const ctx = this.ensureAudioCtx();
    if (!ctx || stream.getAudioTracks().length === 0) return;
    try {
      const src = ctx.createMediaStreamSource(stream);
      const analyser = ctx.createAnalyser();
      analyser.fftSize = 256;
      src.connect(analyser);
      this.localAnalyser = analyser;
      this.startMeter();
    } catch {
      // ignore
    }
  }

  private attachRemoteAnalyser(entry: RemotePeerEntry, stream: MediaStream): void {
    const ctx = this.ensureAudioCtx();
    if (!ctx || stream.getAudioTracks().length === 0) return;
    try {
      const src = ctx.createMediaStreamSource(stream);
      const analyser = ctx.createAnalyser();
      analyser.fftSize = 256;
      src.connect(analyser);
      entry.analyser = analyser;
      this.startMeter();
    } catch {
      // ignore
    }
  }

  private readLevel(analyser: AnalyserNode): number {
    const data = new Uint8Array(analyser.fftSize);
    analyser.getByteTimeDomainData(data);
    let sum = 0;
    for (let i = 0; i < data.length; i += 1) {
      const v = (data[i] - 128) / 128;
      sum += v * v;
    }
    return Math.min(1, Math.sqrt(sum / data.length) * 5.2);
  }

  private startMeter(): void {
    if (this.meterTimer !== null || typeof window === 'undefined') return;
    this.meterTimer = window.setInterval(() => {
      if (this.livekitConfigured) return;
      let changed = false;
      const nextLocal =
        this.localAnalyser && !this.micMuted ? this.readLevel(this.localAnalyser) : 0;
      if ((nextLocal > 0.14) !== (this.localAudioLevel > 0.14)) {
        changed = true;
      }
      this.localAudioLevel = nextLocal;

      for (const [, entry] of this.remotePeers) {
        const nextRemote = entry.analyser ? this.readLevel(entry.analyser) : 0;
        if ((nextRemote > 0.14) !== (entry.audioLevel > 0.14)) {
          changed = true;
        }
        entry.audioLevel = nextRemote;
      }
      if (changed) this.emitTiles();
    }, 220);
  }

  private ensureVideoEl(
    current: HTMLVideoElement | null,
    stream: MediaStream | null,
    muted: boolean
  ): HTMLVideoElement | null {
    if (!stream || stream.getVideoTracks().length === 0) {
      if (current) current.srcObject = null;
      return null;
    }
    const el = current || document.createElement('video');
    el.playsInline = true;
    el.autoplay = true;
    el.muted = muted;
    if (el.srcObject !== stream) {
      el.srcObject = stream;
    }
    return el;
  }

  private emitTiles(): void {
    if (this.livekitRoom && this.livekitConfigured) {
      const room = this.livekitRoom;
      const activeKeys = new Set<string>();
      const participants: Participant[] = [
        room.localParticipant,
        ...Array.from(room.remoteParticipants.values()),
      ];
      const tiles: MeetingMediaTile[] = participants.map((p) => {
        const isLocal = p.identity === room.localParticipant.identity;
        const info = this.peerInfoMap.get(p.identity);
        const camPub = p.getTrackPublication(Track.Source.Camera);
        const micPub = p.getTrackPublication(Track.Source.Microphone);
        const screenPub = p.getTrackPublication(Track.Source.ScreenShare);
        const screenAudioPub = p.getTrackPublication(Track.Source.ScreenShareAudio);

        let videoEl: HTMLVideoElement | null = null;
        if (camPub?.track && !camPub.isMuted) {
          const k = `${p.identity}_cam`;
          activeKeys.add(k);
          videoEl = this.getOrAttachLkEl(k, camPub.track, (el) => {
            const v = el as HTMLVideoElement;
            v.playsInline = true;
            v.autoplay = true;
            v.muted = isLocal;
          }) as HTMLVideoElement;
        }
        let screenEl: HTMLVideoElement | null = null;
        if (screenPub?.track && !screenPub.isMuted) {
          const k = `${p.identity}_scr`;
          activeKeys.add(k);
          screenEl = this.getOrAttachLkEl(k, screenPub.track, (el) => {
            const v = el as HTMLVideoElement;
            v.playsInline = true;
            v.autoplay = true;
            v.muted = isLocal;
          }) as HTMLVideoElement;
        }
        if (!isLocal && micPub?.track && !micPub.isMuted) {
          const ak = `${p.identity}_aud`;
          activeKeys.add(ak);
          this.getOrAttachLkEl(ak, micPub.track, (el) => {
            (el as HTMLAudioElement).autoplay = true;
          });
        }
        if (!isLocal && screenAudioPub?.track && !screenAudioPub.isMuted) {
          const sk = `${p.identity}_saud`;
          activeKeys.add(sk);
          this.getOrAttachLkEl(sk, screenAudioPub.track, (el) => {
            (el as HTMLAudioElement).autoplay = true;
          });
        }

        return {
          participantId: p.identity,
          displayName: info?.displayName || p.name || (isLocal ? this.localDisplayName : 'Participant'),
          avatarUrl: info?.avatarUrl,
          role: info?.role || (isLocal ? this.localRole : 'participant'),
          isGuest: info?.isGuest ?? (isLocal ? this.localIsGuest : false),
          isLocal,
          micMuted: isLocal ? this.micMuted : Boolean(!micPub || micPub.isMuted),
          camOff: isLocal ? this.camOff : Boolean(!camPub?.track || camPub.isMuted),
          screenSharing: Boolean(screenPub?.track && !screenPub.isMuted),
          handRaised: info?.handRaised ?? (isLocal ? this.handRaised : false),
          isSpeaking: p.isSpeaking,
          videoEl,
          screenEl,
        };
      });

      for (const [key, item] of this.lkAttached.entries()) {
        if (!activeKeys.has(key)) {
          try {
            item.el.srcObject = null;
            item.el.remove();
          } catch {
            // ignore
          }
          this.lkAttached.delete(key);
        }
      }
      this.callbacks.onTilesChange(tiles);
      return;
    }

    // P2P Mesh tiles
    const localInfo = this.peerInfoMap.get(this.localParticipantId);
    const hasLocalCam = !this.camOff && Boolean(this.localStream?.getVideoTracks().length);
    this.localVideoEl = this.ensureVideoEl(
      this.localVideoEl,
      hasLocalCam ? this.localStream : null,
      true
    );
    this.localScreenEl = this.ensureVideoEl(
      this.localScreenEl,
      this.screenSharing ? this.localScreenStream : null,
      true
    );

    const tiles: MeetingMediaTile[] = [
      {
        participantId: this.localParticipantId,
        displayName: this.localDisplayName,
        avatarUrl: localInfo?.avatarUrl,
        role: this.localRole,
        isGuest: this.localIsGuest,
        isLocal: true,
        micMuted: this.micMuted,
        camOff: !hasLocalCam,
        screenSharing: this.screenSharing && Boolean(this.localScreenEl),
        handRaised: this.handRaised,
        isSpeaking: !this.micMuted && this.localAudioLevel > 0.14,
        videoEl: hasLocalCam ? this.localVideoEl : null,
        screenEl: this.localScreenEl,
      },
    ];

    const seen = new Set<string>([this.localParticipantId]);
    const list: MeetingParticipant[] = this.roomState?.participants || [];

    for (const p of list) {
      if (p.participantId === this.localParticipantId || seen.has(p.participantId)) continue;
      seen.add(p.participantId);
      const entry = this.remotePeers.get(p.participantId);
      const vEl = entry
        ? this.ensureVideoEl(entry.videoEl, !p.camOff ? entry.camStream : null, true)
        : null;
      const sEl = entry
        ? this.ensureVideoEl(entry.screenEl, p.screenSharing ? entry.screenStream : null, true)
        : null;
      if (entry) {
        entry.videoEl = vEl;
        entry.screenEl = sEl;
      }
      tiles.push({
        participantId: p.participantId,
        displayName: p.displayName,
        avatarUrl: p.avatarUrl,
        role: p.role,
        isGuest: p.isGuest,
        isLocal: false,
        micMuted: p.micMuted,
        camOff: p.camOff || !vEl,
        screenSharing: p.screenSharing && Boolean(sEl),
        handRaised: p.handRaised,
        isSpeaking: Boolean(!p.micMuted && entry && entry.audioLevel > 0.14),
        videoEl: vEl,
        screenEl: sEl,
      });
    }

    this.callbacks.onTilesChange(tiles);
  }

  private sendMediaState(): void {
    this.sendWs({
      type: 'media_state',
      micMuted: this.micMuted,
      camOff: this.camOff,
      screenSharing: this.screenSharing,
      handRaised: this.handRaised,
    });
  }

  // ===== Public Controls =====
  public async setMicMuted(muted: boolean, notify = true): Promise<boolean> {
    this.micMuted = muted;
    if (this.livekitRoom && this.livekitConfigured) {
      try {
        await this.livekitRoom.localParticipant.setMicrophoneEnabled(!muted);
      } catch {
        this.micMuted = true;
      }
    } else if (this.localStream) {
      const tracks = this.localStream.getAudioTracks();
      if (!muted && tracks.length === 0) {
        try {
          const s = await navigator.mediaDevices.getUserMedia({
            audio: this.preferredAudioInputId
              ? { deviceId: { ideal: this.preferredAudioInputId } }
              : true,
          });
          const track = s.getAudioTracks()[0];
          if (track) {
            this.localStream.addTrack(track);
            for (const [, entry] of this.remotePeers) {
              entry.pc.addTrack(track, this.localStream);
            }
            this.attachLocalAnalyser(this.localStream);
          }
        } catch {
          this.micMuted = true;
          this.callbacks.onError('Could not enable microphone.');
        }
      } else {
        tracks.forEach((t) => {
          t.enabled = !muted;
        });
      }
    }
    if (notify) this.sendMediaState();
    this.emitTiles();
    return !this.micMuted;
  }

  public async toggleMic(): Promise<boolean> {
    return this.setMicMuted(!this.micMuted);
  }

  public async toggleCam(): Promise<boolean> {
    this.camOff = !this.camOff;
    if (this.livekitRoom && this.livekitConfigured) {
      try {
        await this.livekitRoom.localParticipant.setCameraEnabled(!this.camOff);
      } catch {
        this.camOff = true;
        this.callbacks.onError('Could not turn on camera.');
      }
    } else if (this.localStream) {
      const tracks = this.localStream.getVideoTracks();
      if (!this.camOff && tracks.length === 0) {
        try {
          const s = await navigator.mediaDevices.getUserMedia({
            video: {
              width: { ideal: 1280 },
              height: { ideal: 720 },
              ...(this.preferredVideoInputId
                ? { deviceId: { ideal: this.preferredVideoInputId } }
                : {}),
            },
          });
          const track = s.getVideoTracks()[0];
          if (track) {
            this.localStream.addTrack(track);
            for (const [, entry] of this.remotePeers) {
              entry.pc.addTrack(track, this.localStream);
            }
          }
        } catch {
          this.camOff = true;
          this.callbacks.onError('Camera permission was denied or unavailable.');
        }
      } else {
        tracks.forEach((t) => {
          t.enabled = !this.camOff;
        });
      }
    }
    this.sendMediaState();
    this.emitTiles();
    return !this.camOff;
  }

  public async startScreenShare(): Promise<boolean> {
    if (this.screenSharing) return true;

    const inIframe = (() => {
      try {
        return typeof window !== 'undefined' && window.self !== window.top;
      } catch {
        return true;
      }
    })();

    if (this.livekitRoom && this.livekitConfigured) {
      try {
        await this.livekitRoom.localParticipant.setScreenShareEnabled(true, {
          audio: true,
          contentHint: 'detail',
        });
        this.screenSharing = true;
        const pub = this.livekitRoom.localParticipant.getTrackPublication(Track.Source.ScreenShare);
        pub?.track?.mediaStreamTrack?.addEventListener('ended', () => {
          void this.stopScreenShare();
        });
        this.sendMediaState();
        this.emitTiles();
        return true;
      } catch (err) {
        const name = err instanceof Error ? err.name : '';
        const msg = err instanceof Error ? err.message : String(err || '');
        const lower = msg.toLowerCase();
        if (
          lower.includes('permissions policy') ||
          lower.includes('feature policy') ||
          lower.includes('disallowed') ||
          (inIframe && (name === 'NotAllowedError' || name === 'SecurityError'))
        ) {
          this.callbacks.onError(
            'Screen sharing is restricted inside embedded preview frames. Open this meeting in a new browser tab to share your screen.'
          );
        } else if (name === 'NotAllowedError' || name === 'AbortError') {
          this.callbacks.onError('Screen sharing was canceled or denied.');
        } else {
          this.callbacks.onError('Could not start screen sharing: ' + (msg || 'unknown error'));
        }
        return false;
      }
    }

    if (
      typeof navigator === 'undefined' ||
      !navigator.mediaDevices ||
      typeof navigator.mediaDevices.getDisplayMedia !== 'function'
    ) {
      const ua = typeof navigator !== 'undefined' ? navigator.userAgent || '' : '';
      const isMobile = /Android|iPhone|iPad|iPod/i.test(ua);
      if (isMobile) {
        this.callbacks.onError(
          'Mobile phone browsers do not support web screen broadcast. Please join on desktop Chrome or Edge to share your screen.'
        );
      } else {
        this.callbacks.onError('Screen sharing is not supported in this browser. Please try desktop Chrome, Edge, or Safari.');
      }
      return false;
    }

    try {
      let stream: MediaStream;
      try {
        stream = await navigator.mediaDevices.getDisplayMedia({
          video: { frameRate: { ideal: 15, max: 30 } },
          audio: false,
        });
      } catch (err1) {
        const errName = err1 instanceof Error ? err1.name : '';
        if (errName === 'TypeError' || errName === 'OverconstrainedError' || errName === 'NotSupportedError') {
          stream = await navigator.mediaDevices.getDisplayMedia({
            video: true,
            audio: false,
          });
        } else {
          throw err1;
        }
      }

      const vTrack = stream.getVideoTracks()[0];
      if (!vTrack) {
        stream.getTracks().forEach((t) => t.stop());
        this.callbacks.onError('No video track was captured from screen share.');
        return false;
      }
      this.localScreenStream = stream;
      this.screenSharing = true;
      vTrack.addEventListener('ended', () => {
        void this.stopScreenShare();
      });

      this.sendMediaState();
      for (const [, entry] of this.remotePeers) {
        stream.getTracks().forEach((t) => {
          entry.screenSenders.push(entry.pc.addTrack(t, stream));
        });
      }
      this.emitTiles();
      return true;
    } catch (err) {
      const name = err instanceof Error ? err.name : '';
      const msg = err instanceof Error ? err.message : String(err || '');
      const lower = msg.toLowerCase();
      if (
        lower.includes('permissions policy') ||
        lower.includes('feature policy') ||
        lower.includes('disallowed') ||
        (inIframe && (name === 'NotAllowedError' || name === 'SecurityError'))
      ) {
        this.callbacks.onError(
          'Screen sharing is restricted inside embedded preview frames. Open this meeting in a new browser tab to share your screen.'
        );
      } else if (name === 'NotAllowedError' || name === 'AbortError') {
        this.callbacks.onError('Screen sharing permission was canceled or denied.');
      } else {
        this.callbacks.onError('Screen sharing failed: ' + (msg || 'unknown error'));
      }
      return false;
    }
  }

  public async stopScreenShare(): Promise<void> {
    if (!this.screenSharing && !this.localScreenStream) return;
    if (this.livekitRoom && this.livekitConfigured) {
      try {
        await this.livekitRoom.localParticipant.setScreenShareEnabled(false);
      } catch {
        // ignore
      }
    } else {
      for (const [, entry] of this.remotePeers) {
        for (const sender of entry.screenSenders) {
          try {
            entry.pc.removeTrack(sender);
          } catch {
            // ignore
          }
        }
        entry.screenSenders = [];
      }
      if (this.localScreenStream) {
        this.localScreenStream.getTracks().forEach((t) => t.stop());
        this.localScreenStream = null;
      }
    }
    this.screenSharing = false;
    this.sendMediaState();
    this.emitTiles();
  }

  public async toggleScreenShare(): Promise<boolean> {
    if (this.screenSharing) {
      await this.stopScreenShare();
      return false;
    }
    return this.startScreenShare();
  }

  public setHandRaised(raised: boolean): void {
    this.handRaised = raised;
    this.sendMediaState();
    this.emitTiles();
  }

  public async switchDevice(kind: 'audioinput' | 'videoinput', deviceId: string): Promise<void> {
    if (kind === 'audioinput') this.preferredAudioInputId = deviceId;
    else this.preferredVideoInputId = deviceId;

    if (this.livekitRoom && this.livekitConfigured) {
      await this.livekitRoom.switchActiveDevice(kind, deviceId).catch(() => null);
      return;
    }

    if (!this.localStream || typeof navigator === 'undefined') return;
    try {
      const stream = await navigator.mediaDevices.getUserMedia(
        kind === 'audioinput'
          ? { audio: { deviceId: { exact: deviceId } } }
          : { video: { deviceId: { exact: deviceId }, width: { ideal: 1280 }, height: { ideal: 720 } } }
      );
      const newTrack =
        kind === 'audioinput' ? stream.getAudioTracks()[0] : stream.getVideoTracks()[0];
      if (!newTrack) return;
      if (kind === 'audioinput') newTrack.enabled = !this.micMuted;
      else newTrack.enabled = !this.camOff;

      const oldTracks =
        kind === 'audioinput'
          ? this.localStream.getAudioTracks()
          : this.localStream.getVideoTracks();
      for (const old of oldTracks) {
        this.localStream.removeTrack(old);
        old.stop();
      }
      this.localStream.addTrack(newTrack);

      const expectedKind = kind === 'audioinput' ? 'audio' : 'video';
      for (const [, entry] of this.remotePeers) {
        const sender = entry.pc
          .getSenders()
          .find((s) => s.track && s.track.kind === expectedKind && !entry.screenSenders.includes(s));
        if (sender) {
          await sender.replaceTrack(newTrack).catch(() => null);
        } else {
          entry.pc.addTrack(newTrack, this.localStream);
        }
      }
      this.emitTiles();
    } catch {
      this.callbacks.onError('Could not switch media device.');
    }
  }

  public sendChat(text: string): void {
    const clean = text.trim();
    if (!clean) return;
    this.sendWs({ type: 'chat_message', text: clean });
  }

  public sendWaitingDecision(
    decision: 'admit' | 'admit_all' | 'reject',
    targetParticipantId?: string
  ): void {
    this.sendWs({
      type: 'waiting_decision',
      decision,
      ...(targetParticipantId ? { targetParticipantId } : {}),
    });
  }

  public updateHostSettings(settings: {
    locked?: boolean;
    waitingRoomEnabled?: boolean;
    allowGuests?: boolean;
    requireAuth?: boolean;
  }): void {
    this.sendWs({ type: 'host_settings', ...settings });
  }

  public muteParticipant(targetParticipantId: string): void {
    this.sendWs({ type: 'host_mute', targetParticipantId });
  }

  public muteAll(): void {
    this.sendWs({ type: 'host_mute', all: true });
  }

  public removeParticipant(targetParticipantId: string): void {
    this.sendWs({ type: 'host_remove', targetParticipantId });
  }

  public setCoHost(targetParticipantId: string, assign: boolean): void {
    this.sendWs({ type: 'host_cohost', targetParticipantId, assign });
  }

  public endMeetingForAll(): void {
    this.sendWs({ type: 'host_end_all' });
  }

  public leave(): void {
    this.terminalClosed = true;
    if (this.admitted) {
      this.sendWs({ type: 'leave' });
    }
    this.destroy();
  }

  public destroy(): void {
    this.destroyed = true;
    this.stopHeartbeat();
    if (this.reconnectTimer !== null) {
      window.clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }
    if (this.meterTimer !== null) {
      window.clearInterval(this.meterTimer);
      this.meterTimer = null;
    }
    if (this.ws) {
      try {
        this.ws.onclose = null;
        this.ws.close();
      } catch {
        // ignore
      }
      this.ws = null;
    }
    for (const pid of Array.from(this.remotePeers.keys())) {
      this.closeRemotePeer(pid);
    }
    if (this.localScreenStream) {
      this.localScreenStream.getTracks().forEach((t) => t.stop());
      this.localScreenStream = null;
    }
    if (this.localStream) {
      this.localStream.getTracks().forEach((t) => t.stop());
      this.localStream = null;
    }
    if (this.localVideoEl) {
      this.localVideoEl.srcObject = null;
      this.localVideoEl = null;
    }
    if (this.localScreenEl) {
      this.localScreenEl.srcObject = null;
      this.localScreenEl = null;
    }
    if (this.livekitRoom) {
      void this.livekitRoom.disconnect().catch(() => null);
      this.livekitRoom = null;
    }
    this.lkLocalAudio?.stop();
    this.lkLocalVideo?.stop();
    this.lkLocalAudio = null;
    this.lkLocalVideo = null;
    for (const [, entry] of this.lkAttached) {
      try {
        entry.el.srcObject = null;
        entry.el.remove();
      } catch {
        // ignore
      }
    }
    this.lkAttached.clear();
    if (this.audioCtx) {
      void this.audioCtx.close().catch(() => null);
      this.audioCtx = null;
    }
    this.localAnalyser = null;
  }
}
