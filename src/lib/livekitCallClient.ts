import {
  ConnectionQuality,
  ConnectionState,
  createLocalAudioTrack,
  createLocalVideoTrack,
  LocalAudioTrack,
  LocalVideoTrack,
  Participant,
  RemoteParticipant,
  RemoteTrack,
  Room,
  RoomEvent,
  Track,
  VideoPresets,
} from 'livekit-client';
import { getCurrentIdToken } from './authFetch';

export interface CallParticipantTile {
  identity: string;
  name: string;
  isLocal: boolean;
  isSpeaking: boolean;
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
  onStateChange: (state: 'connecting' | 'connected' | 'reconnecting' | 'disconnected', note?: string) => void;
  onTilesChange: (tiles: CallParticipantTile[]) => void;
  onChatMessage: (msg: InCallChatMessage) => void;
  onError: (msg: string) => void;
  onRoomEndedByHost?: () => void;
}

export interface MediaDeviceOption {
  deviceId: string;
  label: string;
  kind: 'audioinput' | 'videoinput' | 'audiooutput';
}

function mapLkQuality(q: ConnectionQuality): CallParticipantTile['quality'] {
  if (q === ConnectionQuality.Excellent) return 'excellent';
  if (q === ConnectionQuality.Good) return 'good';
  if (q === ConnectionQuality.Poor) return 'poor';
  return 'unknown';
}

export class FluentraCallEngine {
  private room: Room | null = null;
  private localAudioTrack: LocalAudioTrack | null = null;
  private localVideoTrack: LocalVideoTrack | null = null;
  private p2pWs: WebSocket | null = null;
  private p2pPc: RTCPeerConnection | null = null;
  private p2pLocalStream: MediaStream | null = null;
  private p2pRemoteStream: MediaStream | null = null;
  private p2pScreenStream: MediaStream | null = null;
  private mode: 'livekit' | 'p2p_fallback' = 'livekit';
  private localUid = '';
  private localName = 'You';
  private callbacks: CallEngineCallbacks;
  private attachedElements = new Map<string, HTMLMediaElement>();
  private micMuted = false;
  private camMuted = false;
  private screenSharing = false;
  private remotePeerName = 'Speaking Partner';

  constructor(callbacks: CallEngineCallbacks) {
    this.callbacks = callbacks;
  }

  public async connect(params: {
    livekitConfigured: boolean;
    livekitUrl: string | null;
    livekitToken: string | null;
    roomName: string;
    callType: 'audio' | 'video';
    localUid: string;
    localName: string;
  }): Promise<void> {
    this.localUid = params.localUid;
    this.localName = params.localName;
    this.camMuted = params.callType === 'audio';

    if (params.livekitConfigured && params.livekitUrl && params.livekitToken) {
      this.mode = 'livekit';
      await this.connectLiveKit(params.livekitUrl, params.livekitToken, params.callType);
    } else {
      this.mode = 'p2p_fallback';
      await this.connectP2PFallback(params.roomName, params.callType);
    }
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

    room
      .on(RoomEvent.ConnectionStateChanged, (state: ConnectionState) => {
        if (state === ConnectionState.Connected) this.callbacks.onStateChange('connected');
        else if (state === ConnectionState.Reconnecting) this.callbacks.onStateChange('reconnecting', 'Reconnecting media...');
        else if (state === ConnectionState.Disconnected) this.callbacks.onStateChange('disconnected');
      })
      .on(RoomEvent.ParticipantConnected, refresh)
      .on(RoomEvent.ParticipantDisconnected, refresh)
      .on(RoomEvent.TrackSubscribed, (_track: RemoteTrack) => {
        refresh();
      })
      .on(RoomEvent.TrackUnsubscribed, refresh)
      .on(RoomEvent.TrackMuted, refresh)
      .on(RoomEvent.TrackUnmuted, refresh)
      .on(RoomEvent.LocalTrackPublished, refresh)
      .on(RoomEvent.LocalTrackUnpublished, refresh)
      .on(RoomEvent.ActiveSpeakersChanged, refresh)
      .on(RoomEvent.ConnectionQualityChanged, refresh)
      .on(RoomEvent.DataReceived, (payload: Uint8Array, participant?: RemoteParticipant) => {
        try {
          const decoded = JSON.parse(new TextDecoder().decode(payload)) as { type?: string; text?: string; ts?: number };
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
        this.callbacks.onStateChange('disconnected');
      });

    await room.connect(url, token);

    try {
      this.localAudioTrack = await createLocalAudioTrack({
        echoCancellation: true,
        noiseSuppression: true,
        autoGainControl: true,
      });
      await room.localParticipant.publishTrack(this.localAudioTrack);
    } catch {
      this.micMuted = true;
      this.callbacks.onError('Microphone permission denied — joined in listen-only audio.');
    }

    if (callType === 'video') {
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

  private emitLiveKitTiles(): void {
    const room = this.room;
    if (!room) return;
    const allParticipants: Participant[] = [
      room.localParticipant,
      ...Array.from(room.remoteParticipants.values()),
    ];

    const tiles: CallParticipantTile[] = allParticipants.map((p) => {
      const isLocal = p.identity === room.localParticipant.identity;
      const camPub = p.getTrackPublication(Track.Source.Camera);
      const micPub = p.getTrackPublication(Track.Source.Microphone);
      const screenPub = p.getTrackPublication(Track.Source.ScreenShare);

      let videoEl: HTMLVideoElement | null = null;
      if (camPub?.track && !camPub.isMuted) {
        const key = `${p.identity}_cam`;
        let existing = this.attachedElements.get(key) as HTMLVideoElement | undefined;
        if (!existing) {
          existing = camPub.track.attach() as HTMLVideoElement;
          existing.playsInline = true;
          existing.muted = isLocal;
          this.attachedElements.set(key, existing);
        }
        videoEl = existing;
      }

      let screenEl: HTMLVideoElement | null = null;
      if (screenPub?.track) {
        const key = `${p.identity}_screen`;
        let existing = this.attachedElements.get(key) as HTMLVideoElement | undefined;
        if (!existing) {
          existing = screenPub.track.attach() as HTMLVideoElement;
          existing.playsInline = true;
          existing.muted = isLocal;
          this.attachedElements.set(key, existing);
        }
        screenEl = existing;
      }

      // Ensure remote audio track plays seamlessly
      if (!isLocal && micPub?.track && !micPub.isMuted) {
        const audioKey = `${p.identity}_audio`;
        if (!this.attachedElements.has(audioKey)) {
          const audioEl = micPub.track.attach() as HTMLAudioElement;
          audioEl.autoplay = true;
          this.attachedElements.set(audioKey, audioEl);
        }
      }

      return {
        identity: p.identity,
        name: p.name || (isLocal ? this.localName : 'Learner'),
        isLocal,
        isSpeaking: p.isSpeaking,
        audioEnabled: Boolean(micPub && !micPub.isMuted),
        videoEnabled: Boolean(camPub?.track && !camPub.isMuted),
        screenSharing: Boolean(screenPub?.track),
        quality: mapLkQuality(p.connectionQuality),
        videoEl,
        screenEl,
      };
    });

    this.callbacks.onTilesChange(tiles);
  }

  private async connectP2PFallback(roomName: string, callType: 'audio' | 'video'): Promise<void> {
    this.callbacks.onStateChange('connecting', 'Peer-to-peer WebRTC mode (LiveKit server keys optional)');
    try {
      this.p2pLocalStream = await navigator.mediaDevices.getUserMedia({
        audio: { echoCancellation: true, noiseSuppression: true },
        video: callType === 'video' ? { width: { ideal: 1280 }, height: { ideal: 720 } } : false,
      });
    } catch {
      try {
        this.p2pLocalStream = await navigator.mediaDevices.getUserMedia({ audio: true, video: false });
        this.camMuted = true;
      } catch {
        this.p2pLocalStream = new MediaStream();
        this.micMuted = true;
        this.camMuted = true;
        this.callbacks.onError('Camera/Mic permissions unavailable — joined call.');
      }
    }

    this.emitP2PTiles();

    const idToken = await getCurrentIdToken();
    const proto = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
    const ws = new WebSocket(`${proto}//${window.location.host}/api/webrtc-signal`);
    this.p2pWs = ws;

    const cleanCode = roomName.replace(/[^a-zA-Z0-9-]/g, '').slice(0, 20).toUpperCase();

    const createPc = () => {
      const pc = new RTCPeerConnection({
        iceServers: [{ urls: 'stun:stun.l.google.com:19302' }, { urls: 'stun:stun1.l.google.com:19302' }],
      });
      this.p2pPc = pc;
      if (this.p2pLocalStream) {
        this.p2pLocalStream.getTracks().forEach((t) => pc.addTrack(t, this.p2pLocalStream!));
      }
      pc.onicecandidate = (ev) => {
        if (ev.candidate && ws.readyState === WebSocket.OPEN) {
          ws.send(JSON.stringify({ type: 'ice_candidate', candidate: ev.candidate }));
        }
      };
      pc.ontrack = (ev) => {
        if (!this.p2pRemoteStream) this.p2pRemoteStream = new MediaStream();
        this.p2pRemoteStream.addTrack(ev.track);
        this.emitP2PTiles();
      };
      pc.onconnectionstatechange = () => {
        if (pc.connectionState === 'connected') {
          this.callbacks.onStateChange('connected', 'Direct WebRTC P2P Connected');
        } else if (pc.connectionState === 'disconnected') {
          this.callbacks.onStateChange('reconnecting');
        }
      };
      return pc;
    };

    ws.onopen = () => {
      ws.send(JSON.stringify({ type: 'join', roomCode: cleanCode, displayName: this.localName, idToken }));
      this.callbacks.onStateChange('connected', 'Peer-to-peer mode active');
    };

    ws.onmessage = async (ev) => {
      try {
        const msg = JSON.parse(String(ev.data)) as Record<string, unknown>;
        if (msg.type === 'peer_joined') {
          this.remotePeerName = String(msg.displayName || 'Speaking Partner');
          const pc = this.p2pPc || createPc();
          if (msg.shouldOffer) {
            const offer = await pc.createOffer();
            await pc.setLocalDescription(offer);
            ws.send(JSON.stringify({ type: 'offer', sdp: offer.sdp }));
          }
          this.emitP2PTiles();
        } else if (msg.type === 'offer' && typeof msg.sdp === 'string') {
          const pc = this.p2pPc || createPc();
          await pc.setRemoteDescription({ type: 'offer', sdp: msg.sdp });
          const answer = await pc.createAnswer();
          await pc.setLocalDescription(answer);
          ws.send(JSON.stringify({ type: 'answer', sdp: answer.sdp }));
        } else if (msg.type === 'answer' && typeof msg.sdp === 'string' && this.p2pPc) {
          await this.p2pPc.setRemoteDescription({ type: 'answer', sdp: msg.sdp });
        } else if (msg.type === 'ice_candidate' && msg.candidate && this.p2pPc) {
          await this.p2pPc.addIceCandidate(msg.candidate as RTCIceCandidateInit);
        } else if (msg.type === 'chat' && typeof msg.text === 'string') {
          this.callbacks.onChatMessage({
            id: `p2p_${Date.now()}`,
            senderId: 'peer',
            senderName: String(msg.senderName || this.remotePeerName),
            text: msg.text,
            ts: Date.now(),
          });
        } else if (msg.type === 'peer_left') {
          this.p2pRemoteStream = null;
          this.emitP2PTiles();
        }
      } catch {
        // ignore parse errors
      }
    };
  }

  private emitP2PTiles(): void {
    const localVideoEl = document.createElement('video');
    localVideoEl.playsInline = true;
    localVideoEl.muted = true;
    localVideoEl.autoplay = true;
    if (this.p2pLocalStream && this.p2pLocalStream.getVideoTracks().length > 0 && !this.camMuted) {
      localVideoEl.srcObject = this.p2pLocalStream;
    }

    let localScreenEl: HTMLVideoElement | null = null;
    if (this.p2pScreenStream) {
      localScreenEl = document.createElement('video');
      localScreenEl.playsInline = true;
      localScreenEl.muted = true;
      localScreenEl.autoplay = true;
      localScreenEl.srcObject = this.p2pScreenStream;
    }

    const tiles: CallParticipantTile[] = [
      {
        identity: this.localUid,
        name: this.localName,
        isLocal: true,
        isSpeaking: false,
        audioEnabled: !this.micMuted,
        videoEnabled: !this.camMuted && Boolean(this.p2pLocalStream?.getVideoTracks().length),
        screenSharing: this.screenSharing,
        quality: 'good',
        videoEl: !this.camMuted && this.p2pLocalStream?.getVideoTracks().length ? localVideoEl : null,
        screenEl: localScreenEl,
      },
    ];

    if (this.p2pRemoteStream) {
      const remoteVideoEl = document.createElement('video');
      remoteVideoEl.playsInline = true;
      remoteVideoEl.autoplay = true;
      remoteVideoEl.srcObject = this.p2pRemoteStream;
      tiles.push({
        identity: 'remote_peer',
        name: this.remotePeerName,
        isLocal: false,
        isSpeaking: false,
        audioEnabled: this.p2pRemoteStream.getAudioTracks().some((t) => t.enabled),
        videoEnabled: this.p2pRemoteStream.getVideoTracks().some((t) => t.enabled),
        screenSharing: false,
        quality: 'good',
        videoEl: this.p2pRemoteStream.getVideoTracks().length > 0 ? remoteVideoEl : null,
        screenEl: null,
      });
    }

    this.callbacks.onTilesChange(tiles);
  }

  public async toggleMic(): Promise<boolean> {
    this.micMuted = !this.micMuted;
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

  public async toggleCamera(): Promise<boolean> {
    this.camMuted = !this.camMuted;
    if (this.mode === 'livekit' && this.room) {
      await this.room.localParticipant.setCameraEnabled(!this.camMuted);
      this.emitLiveKitTiles();
    } else if (this.p2pLocalStream) {
      const vTracks = this.p2pLocalStream.getVideoTracks();
      if (!this.camMuted && vTracks.length === 0) {
        try {
          const cam = await navigator.mediaDevices.getUserMedia({ video: true });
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

  public async toggleScreenShare(): Promise<boolean> {
    const next = !this.screenSharing;
    if (this.mode === 'livekit' && this.room) {
      try {
        await this.room.localParticipant.setScreenShareEnabled(next, { audio: true });
        this.screenSharing = next;
        this.emitLiveKitTiles();
      } catch {
        this.screenSharing = false;
        this.callbacks.onError('Screen sharing was canceled or not permitted.');
      }
      return this.screenSharing;
    }

    if (next) {
      try {
        const stream = await navigator.mediaDevices.getDisplayMedia({ video: true, audio: false });
        this.p2pScreenStream = stream;
        this.screenSharing = true;
        stream.getVideoTracks()[0]?.addEventListener('ended', () => {
          this.p2pScreenStream = null;
          this.screenSharing = false;
          this.emitP2PTiles();
        });
        this.emitP2PTiles();
      } catch {
        this.screenSharing = false;
      }
    } else {
      this.p2pScreenStream?.getTracks().forEach((t) => t.stop());
      this.p2pScreenStream = null;
      this.screenSharing = false;
      this.emitP2PTiles();
    }
    return this.screenSharing;
  }

  public async switchDevice(kind: 'audioinput' | 'videoinput' | 'audiooutput', deviceId: string): Promise<void> {
    if (this.mode === 'livekit' && this.room) {
      await this.room.switchActiveDevice(kind, deviceId);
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
    this.attachedElements.forEach((el) => {
      try {
        el.srcObject = null;
        el.remove();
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
      await this.room.disconnect().catch(() => null);
      this.room = null;
    }

    this.p2pScreenStream?.getTracks().forEach((t) => t.stop());
    this.p2pLocalStream?.getTracks().forEach((t) => t.stop());
    this.p2pPc?.close();
    if (this.p2pWs && this.p2pWs.readyState <= WebSocket.OPEN) {
      this.p2pWs.close();
    }
    this.p2pScreenStream = null;
    this.p2pLocalStream = null;
    this.p2pRemoteStream = null;
    this.p2pPc = null;
    this.p2pWs = null;
  }
}
