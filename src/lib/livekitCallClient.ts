import {
  ConnectionQuality,
  ConnectionState,
  createLocalAudioTrack,
  createLocalVideoTrack,
  LocalAudioTrack,
  LocalTrackPublication,
  LocalVideoTrack,
  Participant,
  RemoteParticipant,
  RemoteTrack,
  RemoteTrackPublication,
  Room,
  RoomEvent,
  Track,
  VideoPresets,
} from 'livekit-client';
import { getCurrentIdToken } from './authFetch';
import { computeWebRtcRoomCode } from './connectHelpers';
import { resolveWsUrl } from './wsUrl';

export { computeWebRtcRoomCode };

export type ScreenShareState =
  | 'idle'
  | 'requesting'
  | 'selecting'
  | 'sharing'
  | 'stopped'
  | 'denied'
  | 'unsupported'
  | 'failed';

export interface CallParticipantTile {
  identity: string;
  name: string;
  isLocal: boolean;
  isSpeaking: boolean;
  audioLevel?: number;
  audioEnabled: boolean;
  videoEnabled: boolean;
  screenSharing: boolean;
  quality: 'excellent' | 'good' | 'poor' | 'unknown';
  videoEl: HTMLVideoElement | null;
  screenEl: HTMLVideoElement | null;
  audioTrack?: MediaStreamTrack | null;
}

export interface InCallChatMessage {
  id: string;
  senderId: string;
  senderName: string;
  text: string;
  ts: number;
}

export interface CallEngineCallbacks {
  onStateChange: (
    state: 'connecting' | 'connected' | 'reconnecting' | 'disconnected' | 'failed',
    note?: string
  ) => void;
  onTilesChange: (tiles: CallParticipantTile[]) => void;
  onChatMessage: (msg: InCallChatMessage) => void;
  onError: (msg: string) => void;
  onScreenShareStateChange?: (state: ScreenShareState, detail?: string) => void;
  onRoomEndedByHost?: () => void;
}

export interface MediaDeviceOption {
  deviceId: string;
  label: string;
  kind: 'audioinput' | 'videoinput' | 'audiooutput';
}

export function checkScreenShareSupport(): {
  supported: boolean;
  reason?: string;
  blockedByPolicy?: boolean;
  inIframe?: boolean;
} {
  if (typeof window === 'undefined' || typeof navigator === 'undefined') {
    return { supported: false, reason: 'Screen sharing is only available in a browser.' };
  }
  const inIframe = (() => {
    try {
      return window.self !== window.top;
    } catch {
      return true;
    }
  })();

  if (!window.isSecureContext) {
    return {
      supported: false,
      inIframe,
      reason: 'Screen sharing requires a secure HTTPS connection.',
    };
  }
  const hasGetDisplayMedia =
    Boolean(navigator.mediaDevices) &&
    typeof navigator.mediaDevices.getDisplayMedia === 'function';
  if (!hasGetDisplayMedia) {
    const ua = navigator.userAgent || '';
    const isIOS = /iPad|iPhone|iPod/i.test(ua);
    const isAndroid = /Android/i.test(ua);
    if (isIOS) {
      return {
        supported: false,
        inIframe,
        reason: 'Screen sharing is not supported by iOS phone browsers. Please join on desktop Chrome, Edge, or Safari to share your screen.',
      };
    }
    if (isAndroid) {
      return {
        supported: false,
        inIframe,
        reason: 'Screen sharing is not supported by mobile phone browsers. Try Chrome or Edge on desktop.',
      };
    }
    return {
      supported: false,
      inIframe,
      reason: 'Your browser does not support screen sharing. Try the latest Chrome or Edge on desktop.',
    };
  }

  // Detect Permissions Policy restriction (commonly inside embedded preview iframes)
  const docWithPolicy = document as Document & {
    featurePolicy?: { allowsFeature?: (name: string) => boolean };
    permissionsPolicy?: { allowsFeature?: (name: string) => boolean };
  };
  const policy = docWithPolicy.permissionsPolicy || docWithPolicy.featurePolicy;
  if (policy && typeof policy.allowsFeature === 'function') {
    try {
      if (!policy.allowsFeature('display-capture')) {
        return {
          supported: false,
          blockedByPolicy: true,
          inIframe,
          reason: inIframe
            ? 'Screen sharing is restricted inside this embedded window. Open Fluentra in a new browser tab to share your screen.'
            : 'Screen sharing is blocked by this page’s browser permissions policy.',
        };
      }
    } catch {
      // ignore feature-policy inspection errors
    }
  }

  return { supported: true, inIframe };
}

function classifyScreenShareError(err: unknown): { state: ScreenShareState; message: string } {
  const name = err instanceof Error ? err.name : '';
  const msg = err instanceof Error ? err.message : String(err || '');
  const lower = msg.toLowerCase();
  const inIframe = (() => {
    try {
      return typeof window !== 'undefined' && window.self !== window.top;
    } catch {
      return true;
    }
  })();

  if (
    lower.includes('permissions policy') ||
    lower.includes('feature policy') ||
    lower.includes('disallowed') ||
    (inIframe && (name === 'NotAllowedError' || name === 'SecurityError'))
  ) {
    return {
      state: 'denied',
      message: 'Screen sharing is restricted inside embedded preview frames. Open Fluentra in a standalone browser tab to share your screen.',
    };
  }
  if (name === 'NotAllowedError' || name === 'PermissionDeniedError' || name === 'AbortError') {
    return {
      state: 'denied',
      message: 'Screen sharing permission was canceled or denied in browser prompt.',
    };
  }
  if (name === 'NotSupportedError') {
    return {
      state: 'unsupported',
      message: 'Screen sharing is not supported by this browser or mobile device.',
    };
  }
  if (name === 'NotFoundError') {
    return {
      state: 'failed',
      message: 'No screen, window, or browser tab was available to share.',
    };
  }
  if (name === 'InvalidStateError') {
    return {
      state: 'failed',
      message: 'Join the active call first, then click Share Screen.',
    };
  }
  return {
    state: 'failed',
    message: msg ? `Could not start screen sharing: ${msg}` : 'Could not start screen sharing.',
  };
}

function mapLkQuality(q: ConnectionQuality): CallParticipantTile['quality'] {
  if (q === ConnectionQuality.Excellent) return 'excellent';
  if (q === ConnectionQuality.Good) return 'good';
  if (q === ConnectionQuality.Poor) return 'poor';
  return 'unknown';
}

interface AttachedEntry {
  el: HTMLMediaElement;
  trackId: string;
}

export class FluentraCallEngine {
  private room: Room | null = null;
  private localAudioTrack: LocalAudioTrack | null = null;
  private localVideoTrack: LocalVideoTrack | null = null;
  private boundScreenEndedTrack: MediaStreamTrack | null = null;
  private boundScreenEndedHandler: (() => void) | null = null;

  // P2P fallback state
  private p2pWs: WebSocket | null = null;
  private p2pPc: RTCPeerConnection | null = null;
  private p2pLocalStream: MediaStream | null = null;
  private p2pRemoteCamStream: MediaStream | null = null;
  private p2pRemoteAudioStream: MediaStream | null = null;
  private p2pRemoteScreenStream: MediaStream | null = null;
  private p2pRemoteVideoTracks: Array<{ track: MediaStreamTrack; streamIds: string[] }> = [];
  private p2pRemoteScreenStreamId = '';
  private p2pRemoteScreenTrackId = '';
  private p2pScreenStream: MediaStream | null = null;
  private p2pScreenSenders: RTCRtpSender[] = [];
  private p2pLocalVideoEl: HTMLVideoElement | null = null;
  private p2pLocalScreenEl: HTMLVideoElement | null = null;
  private p2pRemoteVideoEl: HTMLVideoElement | null = null;
  private p2pRemoteScreenEl: HTMLVideoElement | null = null;
  private p2pRemoteAudioEl: HTMLAudioElement | null = null;
  private p2pMakingOffer = false;
  private p2pIgnoreOffer = false;
  private p2pIsPolite = true;
  private p2pPeerJoined = false;

  private mode: 'livekit' | 'p2p_fallback' = 'livekit';
  private localUid = '';
  private localName = 'You';
  private callbacks: CallEngineCallbacks;
  private attachedElements = new Map<string, AttachedEntry>();
  private micMuted = false;
  private camMuted = false;
  private screenSharing = false;
  private screenShareState: ScreenShareState = 'idle';
  private remotePeerName = 'Speaking Partner';
  private remoteScreenActive = false;

  private localAudioLevel = 0;
  private remoteAudioLevel = 0;
  private audioCtx: AudioContext | null = null;
  private localAnalyser: AnalyserNode | null = null;
  private remoteAnalyser: AnalyserNode | null = null;
  private audioMeterTimer: number | null = null;
  private lastCallType: 'audio' | 'video' = 'video';

  constructor(callbacks: CallEngineCallbacks) {
    this.callbacks = callbacks;
  }

  private setScreenState(state: ScreenShareState, detail?: string): void {
    this.screenShareState = state;
    this.callbacks.onScreenShareStateChange?.(state, detail);
  }

  public getScreenShareState(): ScreenShareState {
    return this.screenShareState;
  }

  private startP2PAudioMeter(): void {
    if (this.audioMeterTimer !== null || typeof window === 'undefined') return;
    this.audioMeterTimer = window.setInterval(() => {
      let changed = false;
      if (this.localAnalyser && !this.micMuted) {
        const data = new Uint8Array(this.localAnalyser.fftSize);
        this.localAnalyser.getByteTimeDomainData(data);
        let sum = 0;
        for (let i = 0; i < data.length; i += 1) {
          const v = (data[i] - 128) / 128;
          sum += v * v;
        }
        const rms = Math.sqrt(sum / data.length);
        const level = Math.min(1, rms * 5.5);
        if (Math.abs(level - this.localAudioLevel) > 0.08) {
          this.localAudioLevel = level;
          changed = true;
        }
      } else if (this.localAudioLevel > 0) {
        this.localAudioLevel = 0;
        changed = true;
      }

      if (this.remoteAnalyser) {
        const data = new Uint8Array(this.remoteAnalyser.fftSize);
        this.remoteAnalyser.getByteTimeDomainData(data);
        let sum = 0;
        for (let i = 0; i < data.length; i += 1) {
          const v = (data[i] - 128) / 128;
          sum += v * v;
        }
        const rms = Math.sqrt(sum / data.length);
        const level = Math.min(1, rms * 5.5);
        if (Math.abs(level - this.remoteAudioLevel) > 0.08) {
          this.remoteAudioLevel = level;
          changed = true;
        }
      }

      if (changed && this.mode === 'p2p_fallback') {
        this.emitP2PTiles();
      }
    }, 180);
  }

  private attachAudioAnalyser(stream: MediaStream, target: 'local' | 'remote'): void {
    if (typeof window === 'undefined' || stream.getAudioTracks().length === 0) return;
    try {
      const Ctx = window.AudioContext || (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
      if (!Ctx) return;
      if (!this.audioCtx) this.audioCtx = new Ctx();
      if (this.audioCtx.state === 'suspended') {
        void this.audioCtx.resume().catch(() => null);
      }
      const src = this.audioCtx.createMediaStreamSource(stream);
      const analyser = this.audioCtx.createAnalyser();
      analyser.fftSize = 256;
      src.connect(analyser);
      if (target === 'local') this.localAnalyser = analyser;
      else this.remoteAnalyser = analyser;
      this.startP2PAudioMeter();
    } catch {
      // ignore AudioContext restriction errors
    }
  }

  private stopAudioMeter(): void {
    if (this.audioMeterTimer !== null) {
      window.clearInterval(this.audioMeterTimer);
      this.audioMeterTimer = null;
    }
    this.localAnalyser = null;
    this.remoteAnalyser = null;
    this.localAudioLevel = 0;
    this.remoteAudioLevel = 0;
    if (this.audioCtx) {
      void this.audioCtx.close().catch(() => null);
      this.audioCtx = null;
    }
  }

  public async connect(params: {
    livekitConfigured: boolean;
    livekitUrl: string | null;
    livekitToken: string | null;
    roomName: string;
    callType: 'audio' | 'video';
    localUid: string;
    localName: string;
    initialMicMuted?: boolean;
    initialCamMuted?: boolean;
  }): Promise<void> {
    this.localUid = params.localUid;
    this.localName = params.localName;
    this.lastCallType = params.callType;
    this.micMuted = Boolean(params.initialMicMuted);
    this.camMuted = params.initialCamMuted ?? (params.callType === 'audio');
    this.screenSharing = false;
    this.setScreenState('idle');

    if (params.livekitConfigured && params.livekitUrl && params.livekitToken) {
      this.mode = 'livekit';
      await this.connectLiveKit(params.livekitUrl, params.livekitToken, params.callType);
    } else {
      this.mode = 'p2p_fallback';
      await this.connectP2PFallback(params.roomName, params.callType);
    }
  }

  public async switchRoomMedia(params: {
    livekitConfigured: boolean;
    livekitUrl: string | null;
    livekitToken: string | null;
    roomName: string;
  }): Promise<void> {
    const keepMicMuted = this.micMuted;
    const keepCamMuted = this.camMuted;
    const keepType = this.lastCallType;
    const keepUid = this.localUid;
    const keepName = this.localName;
    await this.disconnect();
    await this.connect({
      ...params,
      callType: keepType,
      localUid: keepUid,
      localName: keepName,
      initialMicMuted: keepMicMuted,
      initialCamMuted: keepCamMuted,
    });
  }

  private unbindLkScreenEnded(): void {
    if (this.boundScreenEndedTrack && this.boundScreenEndedHandler) {
      this.boundScreenEndedTrack.removeEventListener('ended', this.boundScreenEndedHandler);
    }
    this.boundScreenEndedTrack = null;
    this.boundScreenEndedHandler = null;
  }

  private async connectLiveKit(url: string, token: string, callType: 'audio' | 'video'): Promise<void> {
    this.callbacks.onStateChange('connecting');
    const room = new Room({
      adaptiveStream: true,
      dynacast: true,
      videoCaptureDefaults: {
        resolution: VideoPresets.h720.resolution,
      },
    });
    this.room = room;

    const refresh = () => this.emitLiveKitTiles();

    const syncLocalScreenPub = (pub?: LocalTrackPublication) => {
      if (!pub || pub.source !== Track.Source.ScreenShare) return;
      const mst = pub.track?.mediaStreamTrack;
      if (mst && mst !== this.boundScreenEndedTrack) {
        this.unbindLkScreenEnded();
        this.boundScreenEndedTrack = mst;
        this.boundScreenEndedHandler = () => {
          void this.stopScreenShare();
        };
        mst.addEventListener('ended', this.boundScreenEndedHandler);
      }
      this.screenSharing = Boolean(pub.track && !pub.isMuted);
      if (this.screenSharing) {
        this.setScreenState('sharing', 'Sharing your screen');
      }
      refresh();
    };

    room
      .on(RoomEvent.ConnectionStateChanged, (state: ConnectionState) => {
        if (state === ConnectionState.Connected) {
          this.callbacks.onStateChange('connected');
        } else if (state === ConnectionState.Reconnecting) {
          this.callbacks.onStateChange('reconnecting', 'Reconnecting media...');
        } else if (state === ConnectionState.Disconnected) {
          this.unbindLkScreenEnded();
          if (this.screenSharing) {
            this.screenSharing = false;
            this.setScreenState('stopped', 'Screen sharing ended because the call disconnected.');
          }
          this.callbacks.onStateChange('disconnected');
        }
      })
      .on(RoomEvent.ParticipantConnected, refresh)
      .on(RoomEvent.ParticipantDisconnected, refresh)
      .on(RoomEvent.TrackSubscribed, (_track: RemoteTrack, _pub: RemoteTrackPublication) => {
        refresh();
      })
      .on(RoomEvent.TrackUnsubscribed, refresh)
      .on(RoomEvent.TrackPublished, refresh)
      .on(RoomEvent.TrackUnpublished, refresh)
      .on(RoomEvent.TrackMuted, refresh)
      .on(RoomEvent.TrackUnmuted, refresh)
      .on(RoomEvent.LocalTrackPublished, (pub: LocalTrackPublication) => {
        if (pub.source === Track.Source.ScreenShare) {
          syncLocalScreenPub(pub);
        } else {
          refresh();
        }
      })
      .on(RoomEvent.LocalTrackUnpublished, (pub: LocalTrackPublication) => {
        if (pub.source === Track.Source.ScreenShare) {
          this.unbindLkScreenEnded();
          this.screenSharing = false;
          this.setScreenState('stopped', 'Screen sharing stopped.');
        }
        refresh();
      })
      .on(RoomEvent.ActiveSpeakersChanged, refresh)
      .on(RoomEvent.ConnectionQualityChanged, refresh)
      .on(RoomEvent.DataReceived, (payload: Uint8Array, participant?: RemoteParticipant) => {
        try {
          const decoded = JSON.parse(new TextDecoder().decode(payload)) as {
            type?: string;
            text?: string;
            ts?: number;
          };
          if (decoded.type === 'chat' && decoded.text) {
            this.callbacks.onChatMessage({
              id: `lk_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
              senderId: participant?.identity || 'peer',
              senderName: participant?.name || 'Participant',
              text: decoded.text.slice(0, 500),
              ts: decoded.ts || Date.now(),
            });
          }
        } catch {
          // ignore malformed data packets
        }
      })
      .on(RoomEvent.Disconnected, () => {
        this.unbindLkScreenEnded();
        if (this.screenSharing) {
          this.screenSharing = false;
          this.setScreenState('stopped', 'Screen sharing stopped.');
        }
        this.callbacks.onStateChange('disconnected');
      });

    try {
      await room.connect(url, token);
    } catch (err) {
      this.callbacks.onStateChange('failed', 'Could not connect to media server.');
      throw err;
    }

    try {
      if (!this.micMuted) {
        this.localAudioTrack = await createLocalAudioTrack({
          echoCancellation: true,
          noiseSuppression: true,
          autoGainControl: true,
        });
        await room.localParticipant.publishTrack(this.localAudioTrack);
      } else {
        await room.localParticipant.setMicrophoneEnabled(false);
      }
    } catch {
      this.micMuted = true;
      this.callbacks.onError('Microphone permission denied — joined in listen-only audio.');
    }

    if (callType === 'video' && !this.camMuted) {
      try {
        this.localVideoTrack = await createLocalVideoTrack({
          resolution: VideoPresets.h720.resolution,
        });
        await room.localParticipant.publishTrack(this.localVideoTrack);
        this.camMuted = false;
      } catch {
        this.camMuted = true;
      }
    }

    this.callbacks.onStateChange('connected');
    refresh();
  }

  private getOrAttachMediaElement(
    key: string,
    track: { attach: () => HTMLMediaElement; sid?: string; mediaStreamTrack?: MediaStreamTrack },
    configure: (el: HTMLMediaElement) => void
  ): HTMLMediaElement {
    const trackId = track.mediaStreamTrack?.id || track.sid || 'track';
    const existing = this.attachedElements.get(key);
    if (existing && existing.trackId === trackId) {
      return existing.el;
    }
    if (existing) {
      try {
        existing.el.srcObject = null;
        existing.el.remove();
      } catch {
        // ignore cleanup errors
      }
      this.attachedElements.delete(key);
    }
    const el = track.attach();
    configure(el);
    this.attachedElements.set(key, { el, trackId });
    return el;
  }

  private emitLiveKitTiles(): void {
    const room = this.room;
    if (!room) return;
    const allParticipants: Participant[] = [
      room.localParticipant,
      ...Array.from(room.remoteParticipants.values()),
    ];

    const activeElementKeys = new Set<string>();

    const tiles: CallParticipantTile[] = allParticipants.map((p) => {
      const isLocal = p.identity === room.localParticipant.identity;
      const camPub = p.getTrackPublication(Track.Source.Camera);
      const micPub = p.getTrackPublication(Track.Source.Microphone);
      const screenPub = p.getTrackPublication(Track.Source.ScreenShare);
      const screenAudioPub = p.getTrackPublication(Track.Source.ScreenShareAudio);

      let videoEl: HTMLVideoElement | null = null;
      if (camPub?.track && !camPub.isMuted) {
        const key = `${p.identity}_cam`;
        activeElementKeys.add(key);
        videoEl = this.getOrAttachMediaElement(key, camPub.track, (el) => {
          const v = el as HTMLVideoElement;
          v.playsInline = true;
          v.autoplay = true;
          v.muted = isLocal;
        }) as HTMLVideoElement;
      }

      let screenEl: HTMLVideoElement | null = null;
      if (screenPub?.track && !screenPub.isMuted) {
        const key = `${p.identity}_screen`;
        activeElementKeys.add(key);
        screenEl = this.getOrAttachMediaElement(key, screenPub.track, (el) => {
          const v = el as HTMLVideoElement;
          v.playsInline = true;
          v.autoplay = true;
          v.muted = isLocal;
        }) as HTMLVideoElement;
      }

      // Attach remote microphone audio seamlessly
      if (!isLocal && micPub?.track && !micPub.isMuted) {
        const audioKey = `${p.identity}_audio`;
        activeElementKeys.add(audioKey);
        this.getOrAttachMediaElement(audioKey, micPub.track, (el) => {
          const a = el as HTMLAudioElement;
          a.autoplay = true;
        });
      }

      // Attach remote shared-tab/system audio seamlessly
      if (!isLocal && screenAudioPub?.track && !screenAudioPub.isMuted) {
        const sAudioKey = `${p.identity}_screen_audio`;
        activeElementKeys.add(sAudioKey);
        this.getOrAttachMediaElement(sAudioKey, screenAudioPub.track, (el) => {
          const a = el as HTMLAudioElement;
          a.autoplay = true;
        });
      }

      return {
        identity: p.identity,
        name: p.name || (isLocal ? this.localName : 'Learner'),
        isLocal,
        isSpeaking: p.isSpeaking,
        audioEnabled: Boolean(micPub && !micPub.isMuted),
        videoEnabled: Boolean(camPub?.track && !camPub.isMuted),
        screenSharing: Boolean(screenPub?.track && !screenPub.isMuted),
        quality: mapLkQuality(p.connectionQuality),
        videoEl,
        screenEl,
      };
    });

    // Clean up detached media elements for departed participants or unsubscribed/replaced tracks
    for (const [key, entry] of this.attachedElements.entries()) {
      if (!activeElementKeys.has(key)) {
        try {
          entry.el.srcObject = null;
          entry.el.remove();
        } catch {
          // ignore cleanup errors
        }
        this.attachedElements.delete(key);
      }
    }

    this.callbacks.onTilesChange(tiles);
  }

  private reconcileP2PRemoteStreams(): void {
    const camTracks: MediaStreamTrack[] = [];
    const screenTracks: MediaStreamTrack[] = [];

    for (const entry of this.p2pRemoteVideoTracks) {
      if (entry.track.readyState === 'ended') continue;
      const matchesExplicitScreen =
        this.remoteScreenActive &&
        ((this.p2pRemoteScreenTrackId && entry.track.id === this.p2pRemoteScreenTrackId) ||
          (this.p2pRemoteScreenStreamId && entry.streamIds.includes(this.p2pRemoteScreenStreamId)));

      if (matchesExplicitScreen) {
        screenTracks.push(entry.track);
      } else {
        camTracks.push(entry.track);
      }
    }

    // Fallback: if remote explicitly signaled screen active, treat the latest additional video track as screen
    if (this.remoteScreenActive && screenTracks.length === 0 && camTracks.length >= 2) {
      const last = camTracks.pop();
      if (last) screenTracks.push(last);
    } else if (
      this.remoteScreenActive &&
      screenTracks.length === 0 &&
      camTracks.length === 1 &&
      !this.p2pRemoteScreenTrackId
    ) {
      const only = camTracks.pop();
      if (only) screenTracks.push(only);
    }

    this.p2pRemoteCamStream = camTracks.length > 0 ? new MediaStream(camTracks) : null;
    this.p2pRemoteScreenStream = screenTracks.length > 0 ? new MediaStream(screenTracks) : null;
  }

  private sendP2PScreenShareState(active: boolean, streamId = '', trackId = ''): void {
    if (this.p2pWs?.readyState === WebSocket.OPEN) {
      this.p2pWs.send(
        JSON.stringify({
          type: 'screen_share_state',
          active,
          streamId: active ? streamId : '',
          trackId: active ? trackId : '',
        })
      );
    }
  }

  private async connectP2PFallback(roomName: string, callType: 'audio' | 'video'): Promise<void> {
    this.callbacks.onStateChange('connecting', 'Peer-to-peer WebRTC mode (LiveKit server keys optional)');
    try {
      this.p2pLocalStream = await navigator.mediaDevices.getUserMedia({
        audio: { echoCancellation: true, noiseSuppression: true },
        video: callType === 'video' ? { width: { ideal: 1280 }, height: { ideal: 720 } } : false,
      });
      this.p2pLocalStream.getAudioTracks().forEach((t) => {
        t.enabled = !this.micMuted;
      });
      this.p2pLocalStream.getVideoTracks().forEach((t) => {
        t.enabled = !this.camMuted;
      });
      this.attachAudioAnalyser(this.p2pLocalStream, 'local');
    } catch {
      try {
        this.p2pLocalStream = await navigator.mediaDevices.getUserMedia({ audio: true, video: false });
        this.camMuted = true;
        this.p2pLocalStream.getAudioTracks().forEach((t) => {
          t.enabled = !this.micMuted;
        });
        this.attachAudioAnalyser(this.p2pLocalStream, 'local');
      } catch {
        this.p2pLocalStream = new MediaStream();
        this.micMuted = true;
        this.camMuted = true;
        this.callbacks.onError('Camera/Mic permissions unavailable — joined call.');
      }
    }

    this.emitP2PTiles();

    const idToken = await getCurrentIdToken();
    const ws = new WebSocket(resolveWsUrl('/api/webrtc-signal'));
    this.p2pWs = ws;

    const cleanCode = computeWebRtcRoomCode(roomName);

    const createPc = () => {
      if (this.p2pPc) return this.p2pPc;
      const pc = new RTCPeerConnection({
        iceServers: [
          { urls: 'stun:stun.l.google.com:19302' },
          { urls: 'stun:stun1.l.google.com:19302' },
          { urls: 'stun:stun2.l.google.com:19302' },
          { urls: 'stun:stun.stunprotocol.org:3478' },
          { urls: 'stun:stun.services.mozilla.com' },
        ],
      });
      this.p2pPc = pc;
      this.p2pScreenSenders = [];

      if (this.p2pLocalStream) {
        this.p2pLocalStream.getTracks().forEach((t) => pc.addTrack(t, this.p2pLocalStream!));
      }
      if (this.p2pScreenStream) {
        this.p2pScreenStream.getTracks().forEach((t) => {
          const sender = pc.addTrack(t, this.p2pScreenStream!);
          this.p2pScreenSenders.push(sender);
        });
      }

      pc.onicecandidate = (ev) => {
        if (ev.candidate && ws.readyState === WebSocket.OPEN) {
          ws.send(JSON.stringify({ type: 'ice_candidate', candidate: ev.candidate }));
        }
      };

      pc.onnegotiationneeded = async () => {
        if (!this.p2pPeerJoined || ws.readyState !== WebSocket.OPEN) return;
        if (this.p2pMakingOffer || pc.signalingState !== 'stable') return;
        try {
          this.p2pMakingOffer = true;
          await pc.setLocalDescription();
          if (pc.localDescription?.sdp) {
            ws.send(JSON.stringify({ type: 'offer', sdp: pc.localDescription.sdp }));
          }
        } catch {
          // ignore transient negotiation errors
        } finally {
          this.p2pMakingOffer = false;
        }
      };

      pc.ontrack = (ev) => {
        const track = ev.track;
        const streamIds = ev.streams.map((s) => s.id);

        if (track.kind === 'audio') {
          if (!this.p2pRemoteAudioStream) this.p2pRemoteAudioStream = new MediaStream();
          if (!this.p2pRemoteAudioStream.getTrackById(track.id)) {
            this.p2pRemoteAudioStream.addTrack(track);
          }
          this.attachAudioAnalyser(this.p2pRemoteAudioStream, 'remote');
          this.ensureP2PRemoteAudioPlaying();
        } else if (track.kind === 'video') {
          this.p2pRemoteVideoTracks = this.p2pRemoteVideoTracks.filter(
            (e) => e.track.id !== track.id && e.track.readyState !== 'ended'
          );
          this.p2pRemoteVideoTracks.push({ track, streamIds });
          track.addEventListener('ended', () => {
            this.p2pRemoteVideoTracks = this.p2pRemoteVideoTracks.filter((e) => e.track.id !== track.id);
            this.reconcileP2PRemoteStreams();
            this.emitP2PTiles();
          });
          this.reconcileP2PRemoteStreams();
        }
        this.emitP2PTiles();
      };

      pc.onconnectionstatechange = () => {
        if (pc.connectionState === 'connected') {
          this.callbacks.onStateChange('connected', 'Direct WebRTC P2P Connected');
        } else if (pc.connectionState === 'disconnected') {
          this.callbacks.onStateChange('reconnecting', 'Reconnecting peer audio/video...');
        } else if (pc.connectionState === 'failed') {
          this.callbacks.onStateChange('failed', 'Peer connection failed. Try again or enable LiveKit.');
        }
      };
      return pc;
    };

    ws.onopen = () => {
      ws.send(JSON.stringify({ type: 'join', roomCode: cleanCode, displayName: this.localName, idToken }));
      this.callbacks.onStateChange('connecting', 'Waiting for peer to connect...');
    };

    ws.onerror = () => {
      this.callbacks.onStateChange('failed', 'Signaling connection failed.');
    };

    ws.onclose = () => {
      this.p2pPeerJoined = false;
      if (this.screenSharing && this.mode === 'p2p_fallback') {
        void this.stopScreenShare();
      }
    };

    ws.onmessage = async (ev) => {
      try {
        const msg = JSON.parse(String(ev.data)) as Record<string, unknown>;
        if (msg.type === 'peer_joined') {
          this.remotePeerName = String(msg.displayName || 'Speaking Partner');
          this.p2pPeerJoined = true;
          this.p2pIsPolite = !Boolean(msg.shouldOffer);
          const pc = createPc();
          // Re-announce active local screen share to the newly joined peer
          if (this.p2pScreenStream) {
            const vTrack = this.p2pScreenStream.getVideoTracks()[0];
            if (vTrack) {
              this.sendP2PScreenShareState(true, this.p2pScreenStream.id, vTrack.id);
            }
          }
          if (msg.shouldOffer && !this.p2pMakingOffer && pc.signalingState === 'stable') {
            this.p2pMakingOffer = true;
            try {
              const offer = await pc.createOffer();
              await pc.setLocalDescription(offer);
              if (pc.localDescription?.sdp) {
                ws.send(JSON.stringify({ type: 'offer', sdp: pc.localDescription.sdp }));
              }
            } finally {
              this.p2pMakingOffer = false;
            }
          }
          this.emitP2PTiles();
        } else if (msg.type === 'offer' && typeof msg.sdp === 'string') {
          const pc = createPc();
          const offerCollision = this.p2pMakingOffer || pc.signalingState !== 'stable';
          this.p2pIgnoreOffer = !this.p2pIsPolite && offerCollision;
          if (this.p2pIgnoreOffer) return;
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
          ws.send(JSON.stringify({ type: 'answer', sdp: answer.sdp }));
        } else if (msg.type === 'answer' && typeof msg.sdp === 'string' && this.p2pPc) {
          if (this.p2pPc.signalingState === 'have-local-offer') {
            await this.p2pPc.setRemoteDescription({ type: 'answer', sdp: msg.sdp });
          }
        } else if (msg.type === 'ice_candidate' && msg.candidate && this.p2pPc) {
          try {
            await this.p2pPc.addIceCandidate(msg.candidate as RTCIceCandidateInit);
          } catch {
            if (!this.p2pIgnoreOffer) {
              // ignore stale ICE candidates during renegotiation
            }
          }
        } else if (msg.type === 'screen_share_state') {
          this.remoteScreenActive = Boolean(msg.active);
          this.p2pRemoteScreenStreamId = typeof msg.streamId === 'string' ? msg.streamId : '';
          this.p2pRemoteScreenTrackId = typeof msg.trackId === 'string' ? msg.trackId : '';
          this.reconcileP2PRemoteStreams();
          this.emitP2PTiles();
        } else if (msg.type === 'chat' && typeof msg.text === 'string') {
          this.callbacks.onChatMessage({
            id: `p2p_${Date.now()}`,
            senderId: 'peer',
            senderName: String(msg.senderName || this.remotePeerName),
            text: msg.text,
            ts: Date.now(),
          });
        } else if (msg.type === 'peer_left') {
          this.p2pPeerJoined = false;
          this.remoteScreenActive = false;
          this.p2pRemoteScreenStreamId = '';
          this.p2pRemoteScreenTrackId = '';
          this.p2pRemoteVideoTracks = [];
          this.p2pRemoteCamStream = null;
          this.p2pRemoteAudioStream = null;
          this.p2pRemoteScreenStream = null;
          if (this.p2pPc) {
            this.p2pPc.close();
            this.p2pPc = null;
            this.p2pScreenSenders = [];
          }
          if (this.p2pRemoteAudioEl) {
            this.p2pRemoteAudioEl.srcObject = null;
            this.p2pRemoteAudioEl.remove();
            this.p2pRemoteAudioEl = null;
          }
          this.emitP2PTiles();
        }
      } catch {
        // ignore malformed signaling frames
      }
    };
  }

  private ensureP2PRemoteAudioPlaying(): void {
    if (!this.p2pRemoteAudioStream) return;
    if (!this.p2pRemoteAudioEl) {
      const a = document.createElement('audio');
      a.autoplay = true;
      a.style.display = 'none';
      document.body.appendChild(a);
      this.p2pRemoteAudioEl = a;
    }
    if (this.p2pRemoteAudioEl.srcObject !== this.p2pRemoteAudioStream) {
      this.p2pRemoteAudioEl.srcObject = this.p2pRemoteAudioStream;
    }
    void this.p2pRemoteAudioEl.play().catch(() => null);
  }

  private ensureVideoEl(
    current: HTMLVideoElement | null,
    stream: MediaStream | null,
    muted: boolean
  ): HTMLVideoElement | null {
    if (!stream || stream.getVideoTracks().length === 0) {
      if (current) {
        current.srcObject = null;
      }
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

  private emitP2PTiles(): void {
    const hasLocalCam = !this.camMuted && Boolean(this.p2pLocalStream?.getVideoTracks().length);
    this.p2pLocalVideoEl = this.ensureVideoEl(
      this.p2pLocalVideoEl,
      hasLocalCam ? this.p2pLocalStream : null,
      true
    );
    this.p2pLocalScreenEl = this.ensureVideoEl(
      this.p2pLocalScreenEl,
      this.p2pScreenStream,
      true
    );

    const tiles: CallParticipantTile[] = [
      {
        identity: this.localUid,
        name: this.localName,
        isLocal: true,
        isSpeaking: !this.micMuted && this.localAudioLevel > 0.14,
        audioLevel: !this.micMuted ? this.localAudioLevel : 0,
        audioEnabled: !this.micMuted,
        videoEnabled: hasLocalCam,
        screenSharing: this.screenSharing && Boolean(this.p2pLocalScreenEl),
        quality: 'good',
        videoEl: hasLocalCam ? this.p2pLocalVideoEl : null,
        screenEl: this.p2pLocalScreenEl,
      },
    ];

    const hasRemotePeer =
      Boolean(this.p2pRemoteCamStream) ||
      Boolean(this.p2pRemoteAudioStream) ||
      Boolean(this.p2pRemoteScreenStream) ||
      this.p2pPc?.connectionState === 'connected';

    if (hasRemotePeer) {
      this.p2pRemoteVideoEl = this.ensureVideoEl(
        this.p2pRemoteVideoEl,
        this.p2pRemoteCamStream,
        true // audio plays via dedicated p2pRemoteAudioEl so remote audio continues when cam is off
      );
      this.p2pRemoteScreenEl = this.ensureVideoEl(
        this.p2pRemoteScreenEl,
        this.p2pRemoteScreenStream,
        true // keep video muted for reliable autoplay; remote/shared audio plays via p2pRemoteAudioEl
      );

      const remoteAudOn = Boolean(this.p2pRemoteAudioStream?.getAudioTracks().some((t) => t.enabled));
      tiles.push({
        identity: 'remote_peer',
        name: this.remotePeerName,
        isLocal: false,
        isSpeaking: remoteAudOn && this.remoteAudioLevel > 0.14,
        audioLevel: remoteAudOn ? this.remoteAudioLevel : 0,
        audioEnabled: remoteAudOn,
        videoEnabled: Boolean(this.p2pRemoteCamStream?.getVideoTracks().some((t) => t.enabled)),
        screenSharing: this.remoteScreenActive && Boolean(this.p2pRemoteScreenEl),
        quality: 'good',
        videoEl: this.p2pRemoteVideoEl,
        screenEl: this.p2pRemoteScreenEl,
      });
    }

    this.callbacks.onTilesChange(tiles);
  }

  public async setMicMuted(muted: boolean): Promise<boolean> {
    this.micMuted = muted;
    if (this.mode === 'livekit' && this.room) {
      await this.room.localParticipant.setMicrophoneEnabled(!this.micMuted);
      this.emitLiveKitTiles();
    } else if (this.p2pLocalStream) {
      this.p2pLocalStream.getAudioTracks().forEach((t) => {
        t.enabled = !this.micMuted;
      });
      this.emitP2PTiles();
    }
    return !this.micMuted;
  }

  public async setAudioProcessing(opts: { noiseSuppression: boolean; echoCancellation: boolean }): Promise<void> {
    const tracks: MediaStreamTrack[] = [];
    if (this.localAudioTrack?.mediaStreamTrack) tracks.push(this.localAudioTrack.mediaStreamTrack);
    if (this.p2pLocalStream) tracks.push(...this.p2pLocalStream.getAudioTracks());
    for (const t of tracks) {
      await t
        .applyConstraints({
          noiseSuppression: opts.noiseSuppression,
          echoCancellation: opts.echoCancellation,
          autoGainControl: true,
        })
        .catch(() => null);
    }
  }

  public async toggleMic(): Promise<boolean> {
    return this.setMicMuted(!this.micMuted);
  }

  public async toggleCamera(): Promise<boolean> {
    this.camMuted = !this.camMuted;
    if (this.mode === 'livekit' && this.room) {
      await this.room.localParticipant.setCameraEnabled(!this.camMuted);
      this.emitLiveKitTiles();
    } else if (this.p2pLocalStream) {
      const vTracks = this.p2pLocalStream.getVideoTracks();
      if (!this.camMuted && vTracks.length === 0) {
        try {
          const cam = await navigator.mediaDevices.getUserMedia({ video: { width: { ideal: 1280 }, height: { ideal: 720 } } });
          const track = cam.getVideoTracks()[0];
          if (track) {
            this.p2pLocalStream.addTrack(track);
            if (this.p2pPc) this.p2pPc.addTrack(track, this.p2pLocalStream);
          }
        } catch {
          this.camMuted = true;
        }
      } else {
        vTracks.forEach((t) => {
          t.enabled = !this.camMuted;
        });
      }
      this.emitP2PTiles();
    }
    return !this.camMuted;
  }

  public async startScreenShare(): Promise<boolean> {
    if (this.screenSharing) return true;

    const support = checkScreenShareSupport();
    // Only bail early when HTTPS or getDisplayMedia is genuinely missing;
    // still try the browser call if experimental featurePolicy reports false so we get the real error or succeed.
    if (!support.supported && !support.blockedByPolicy) {
      this.setScreenState('unsupported', support.reason);
      if (support.reason) this.callbacks.onError(support.reason);
      return false;
    }

    this.setScreenState('requesting', 'Requesting screen sharing permission...');

    if (this.mode === 'livekit') {
      const room = this.room;
      if (!room) {
        this.setScreenState('failed', 'Call is not connected yet.');
        this.callbacks.onError('Call is not connected yet. Please wait a moment and try again.');
        return false;
      }

      this.setScreenState('selecting', 'Select a screen, window, or browser tab to share.');
      try {
        // Call LiveKit SDK synchronously from the user click handler to preserve transient activation
        await room.localParticipant.setScreenShareEnabled(true, {
          audio: true,
          contentHint: 'detail',
        });
        const pub = room.localParticipant.getTrackPublication(Track.Source.ScreenShare);
        if (!pub?.track) {
          this.screenSharing = false;
          this.setScreenState('failed', 'Screen share track could not be published.');
          this.callbacks.onError('Screen share track could not be published.');
          return false;
        }
        const mst = pub.track.mediaStreamTrack;
        if (mst) {
          this.unbindLkScreenEnded();
          this.boundScreenEndedTrack = mst;
          this.boundScreenEndedHandler = () => {
            void this.stopScreenShare();
          };
          mst.addEventListener('ended', this.boundScreenEndedHandler);
        }
        this.screenSharing = true;
        this.setScreenState('sharing', 'Sharing your screen with the room.');
        this.emitLiveKitTiles();
        return true;
      } catch (err) {
        this.screenSharing = false;
        const classified = classifyScreenShareError(err);
        this.setScreenState(classified.state, classified.message);
        this.callbacks.onError(classified.message);
        return false;
      }
    }

    // Real P2P WebRTC fallback screen sharing with track publication & SDP renegotiation
    this.setScreenState('selecting', 'Select a screen, window, or browser tab to share.');
    try {
      let stream: MediaStream;
      try {
        stream = await navigator.mediaDevices.getDisplayMedia({
          video: { frameRate: { ideal: 15, max: 30 } },
          audio: true,
        });
      } catch (firstErr) {
        const errName = firstErr instanceof Error ? firstErr.name : '';
        if (errName === 'TypeError' || errName === 'OverconstrainedError' || errName === 'NotSupportedError') {
          stream = await navigator.mediaDevices.getDisplayMedia({
            video: true,
            audio: false,
          });
        } else {
          throw firstErr;
        }
      }

      const videoTrack = stream.getVideoTracks()[0];
      if (!videoTrack) {
        stream.getTracks().forEach((t) => t.stop());
        this.setScreenState('failed', 'No video track was captured.');
        this.callbacks.onError('No screen video track was captured.');
        return false;
      }
      if ('contentHint' in videoTrack) {
        try {
          videoTrack.contentHint = 'detail';
        } catch {
          // ignore unsupported contentHint
        }
      }

      this.p2pScreenStream = stream;
      this.screenSharing = true;

      // Cleanly handle the browser's native "Stop sharing" control
      videoTrack.addEventListener('ended', () => {
        void this.stopScreenShare();
      });

      // Announce screen stream/track IDs to peer before/during renegotiation so receiver routes it to screenEl
      this.sendP2PScreenShareState(true, stream.id, videoTrack.id);

      // Attach screen tracks onto the active RTCPeerConnection (triggers onnegotiationneeded)
      if (this.p2pPc) {
        stream.getTracks().forEach((t) => {
          const sender = this.p2pPc!.addTrack(t, stream);
          this.p2pScreenSenders.push(sender);
        });
        // Guarantee renegotiation runs if peer is already connected and onnegotiationneeded hasn't fired
        if (
          this.p2pPeerJoined &&
          this.p2pWs?.readyState === WebSocket.OPEN &&
          !this.p2pMakingOffer &&
          this.p2pPc.signalingState === 'stable'
        ) {
          queueMicrotask(() => {
            if (
              !this.p2pPc ||
              !this.p2pPeerJoined ||
              this.p2pMakingOffer ||
              this.p2pPc.signalingState !== 'stable' ||
              this.p2pWs?.readyState !== WebSocket.OPEN
            ) {
              return;
            }
            this.p2pMakingOffer = true;
            void this.p2pPc
              .createOffer()
              .then((offer) => this.p2pPc!.setLocalDescription(offer).then(() => offer))
              .then((offer) => {
                if (this.p2pWs?.readyState === WebSocket.OPEN && offer.sdp) {
                  this.p2pWs.send(JSON.stringify({ type: 'offer', sdp: offer.sdp }));
                }
              })
              .catch(() => null)
              .finally(() => {
                this.p2pMakingOffer = false;
              });
          });
        }
      }

      this.setScreenState('sharing', 'Sharing your screen.');
      this.emitP2PTiles();
      return true;
    } catch (err) {
      this.screenSharing = false;
      this.p2pScreenStream = null;
      const classified = classifyScreenShareError(err);
      this.setScreenState(classified.state, classified.message);
      this.callbacks.onError(classified.message);
      return false;
    }
  }

  public async stopScreenShare(): Promise<void> {
    if (this.mode === 'livekit' && this.room) {
      this.unbindLkScreenEnded();
      try {
        await this.room.localParticipant.setScreenShareEnabled(false);
      } catch {
        // ignore if already stopped by browser
      }
      this.screenSharing = false;
      this.setScreenState('stopped', 'Screen sharing stopped.');
      this.emitLiveKitTiles();
      return;
    }

    const hadScreen = Boolean(this.p2pScreenStream) || this.screenSharing;
    if (this.p2pPc && this.p2pScreenSenders.length > 0) {
      for (const sender of this.p2pScreenSenders) {
        try {
          this.p2pPc.removeTrack(sender);
        } catch {
          // ignore if peer connection already closed
        }
      }
      this.p2pScreenSenders = [];
    }

    if (this.p2pScreenStream) {
      this.p2pScreenStream.getTracks().forEach((t) => t.stop());
      this.p2pScreenStream = null;
    }

    this.screenSharing = false;
    if (hadScreen) {
      this.sendP2PScreenShareState(false);
      this.setScreenState('stopped', 'Screen sharing stopped.');
    }
    this.emitP2PTiles();
  }

  public async toggleScreenShare(): Promise<boolean> {
    if (this.screenSharing) {
      await this.stopScreenShare();
      return false;
    }
    return this.startScreenShare();
  }

  public async switchDevice(kind: 'audioinput' | 'videoinput' | 'audiooutput', deviceId: string): Promise<void> {
    if (this.mode === 'livekit' && this.room) {
      await this.room.switchActiveDevice(kind, deviceId);
    } else if (kind === 'audiooutput' && this.p2pRemoteAudioEl && 'setSinkId' in this.p2pRemoteAudioEl) {
      try {
        await (this.p2pRemoteAudioEl as HTMLAudioElement & { setSinkId: (id: string) => Promise<void> }).setSinkId(
          deviceId
        );
      } catch {
        // ignore unsupported sink switching
      }
    }
  }

  public async listMediaDevices(): Promise<MediaDeviceOption[]> {
    try {
      const devices = await navigator.mediaDevices.enumerateDevices();
      return devices
        .filter((d): d is MediaDeviceInfo & { kind: 'audioinput' | 'videoinput' | 'audiooutput' } =>
          d.kind === 'audioinput' || d.kind === 'videoinput' || d.kind === 'audiooutput'
        )
        .map((d, idx) => ({
          deviceId: d.deviceId,
          label: d.label || `${d.kind.replace('input', ' In').replace('output', ' Out')} ${idx + 1}`,
          kind: d.kind,
        }));
    } catch {
      return [];
    }
  }

  public async sendChatMessage(text: string): Promise<void> {
    const clean = text.trim().slice(0, 500);
    if (!clean) return;
    if (this.mode === 'livekit' && this.room) {
      const data = new TextEncoder().encode(JSON.stringify({ type: 'chat', text: clean, ts: Date.now() }));
      await this.room.localParticipant.publishData(data, { reliable: true });
    } else if (this.p2pWs?.readyState === WebSocket.OPEN) {
      this.p2pWs.send(JSON.stringify({ type: 'chat', text: clean }));
    }
  }

  public async disconnect(): Promise<void> {
    this.stopAudioMeter();
    this.unbindLkScreenEnded();

    if (this.screenSharing) {
      this.sendP2PScreenShareState(false);
    }

    this.attachedElements.forEach((entry) => {
      try {
        entry.el.srcObject = null;
        entry.el.remove();
      } catch {
        // ignore
      }
    });
    this.attachedElements.clear();

    this.localAudioTrack?.stop();
    this.localVideoTrack?.stop();
    this.localAudioTrack = null;
    this.localVideoTrack = null;

    if (this.room) {
      try {
        if (this.screenSharing) {
          await this.room.localParticipant.setScreenShareEnabled(false).catch(() => null);
        }
      } catch {
        // ignore
      }
      await this.room.disconnect().catch(() => null);
      this.room = null;
    }

    this.p2pScreenStream?.getTracks().forEach((t) => t.stop());
    this.p2pLocalStream?.getTracks().forEach((t) => t.stop());
    this.p2pScreenSenders = [];
    this.p2pPc?.close();
    if (this.p2pWs && this.p2pWs.readyState <= WebSocket.OPEN) {
      this.p2pWs.close();
    }

    if (this.p2pRemoteAudioEl) {
      this.p2pRemoteAudioEl.srcObject = null;
      this.p2pRemoteAudioEl.remove();
      this.p2pRemoteAudioEl = null;
    }
    this.p2pLocalVideoEl = null;
    this.p2pLocalScreenEl = null;
    this.p2pRemoteVideoEl = null;
    this.p2pRemoteScreenEl = null;

    this.p2pScreenStream = null;
    this.p2pLocalStream = null;
    this.p2pRemoteCamStream = null;
    this.p2pRemoteAudioStream = null;
    this.p2pRemoteScreenStream = null;
    this.p2pRemoteVideoTracks = [];
    this.remoteScreenActive = false;
    this.p2pRemoteScreenStreamId = '';
    this.p2pRemoteScreenTrackId = '';
    this.p2pPc = null;
    this.p2pWs = null;
    this.screenSharing = false;
    this.setScreenState('idle');
  }
}
