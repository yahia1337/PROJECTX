/**
 * Real browser WebRTC peer-to-peer audio engine for Fluentra.
 * - Uses native RTCPeerConnection with Opus codec preference, AEC/NS/AGC mic capture
 * - Connects via WebSocket signaling relay at /api/webrtc-signal
 * - Exposes live WebRTC getStats() metrics (RTT ms, jitter ms, packet loss %, bitrate kbps, codec)
 * - Includes real-time local & remote audio level meters
 */

export type WebRtcConnectionState =
  | 'idle'
  | 'connecting'
  | 'waiting'
  | 'connected'
  | 'reconnecting'
  | 'failed'
  | 'closed';

export interface WebRtcStatsSnapshot {
  rttMs: number | null;
  jitterMs: number | null;
  packetLossPct: number | null;
  bitrateKbps: number | null;
  codec: string;
  candidateType: string;
}

export interface WebRtcPeerMessage {
  id: string;
  sender: 'local' | 'remote';
  senderName: string;
  text: string;
  timestamp: number;
}

export interface WebRtcRoomCallbacks {
  onStateChange?: (state: WebRtcConnectionState) => void;
  onRemotePeerChange?: (peerName: string | null) => void;
  onStats?: (stats: WebRtcStatsSnapshot) => void;
  onLocalLevel?: (level: number) => void;
  onRemoteLevel?: (level: number) => void;
  onChatMessage?: (msg: WebRtcPeerMessage) => void;
  onError?: (message: string) => void;
}

const ICE_SERVERS: RTCConfiguration = {
  iceServers: [
    { urls: 'stun:stun.l.google.com:19302' },
    { urls: 'stun:stun1.l.google.com:19302' },
  ],
};

function getSignalWsUrl(): string {
  const protocol = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
  return `${protocol}//${window.location.host}/api/webrtc-signal`;
}

function preferOpusCodec(sdp: string): string {
  const lines = sdp.split('\r\n');
  const mLineIndex = lines.findIndex((l) => l.startsWith('m=audio '));
  if (mLineIndex === -1) return sdp;

  const opusRtpmap = lines.find((l) => /a=rtpmap:(\d+) opus\/48000\/2/i.test(l));
  if (!opusRtpmap) return sdp;
  const match = opusRtpmap.match(/a=rtpmap:(\d+) opus/i);
  if (!match) return sdp;

  const opusPt = match[1];
  const mParts = lines[mLineIndex].split(' ');
  const header = mParts.slice(0, 3);
  const payloads = mParts.slice(3).filter((pt) => pt !== opusPt);
  lines[mLineIndex] = [...header, opusPt, ...payloads].join(' ');
  return lines.join('\r\n');
}

function computeRms(samples: Float32Array): number {
  let sum = 0;
  for (let i = 0; i < samples.length; i++) {
    sum += samples[i] * samples[i];
  }
  return Math.min(1, Math.sqrt(sum / Math.max(1, samples.length)) * 3.8);
}

export class FluentraWebRtcRoom {
  private callbacks: WebRtcRoomCallbacks;
  private ws: WebSocket | null = null;
  private pc: RTCPeerConnection | null = null;
  private localStream: MediaStream | null = null;
  private remoteStream: MediaStream | null = null;
  private remoteAudioEl: HTMLAudioElement | null = null;
  private audioCtx: AudioContext | null = null;
  private localAnalyser: AnalyserNode | null = null;
  private remoteAnalyser: AnalyserNode | null = null;
  private meterRaf: number | null = null;
  private statsTimer: number | null = null;
  private prevBytesSent = 0;
  private prevBytesTs = 0;
  private pendingIce: RTCIceCandidateInit[] = [];
  private roomCode = '';
  private displayName = '';
  private muted = false;
  private closed = false;
  private localSamples = new Float32Array(256);
  private remoteSamples = new Float32Array(256);

  constructor(callbacks: WebRtcRoomCallbacks) {
    this.callbacks = callbacks;
  }

  public isConnected(): boolean {
    return this.pc?.connectionState === 'connected';
  }

  public setMuted(muted: boolean): void {
    this.muted = muted;
    if (this.localStream) {
      this.localStream.getAudioTracks().forEach((t) => {
        t.enabled = !muted;
      });
    }
    if (muted) this.callbacks.onLocalLevel?.(0);
  }

  public sendChatMessage(text: string): void {
    const clean = text.trim();
    if (!clean || !this.ws || this.ws.readyState !== WebSocket.OPEN) return;
    this.ws.send(JSON.stringify({ type: 'chat', text: clean.slice(0, 500), senderName: this.displayName }));
    this.callbacks.onChatMessage?.({
      id: `local_${Date.now()}`,
      sender: 'local',
      senderName: this.displayName,
      text: clean,
      timestamp: Date.now(),
    });
  }

  public async join(roomCode: string, displayName: string): Promise<void> {
    this.closed = false;
    this.roomCode = roomCode.trim().toUpperCase();
    this.displayName = displayName.trim() || 'Learner';
    this.callbacks.onStateChange?.('connecting');

    if (!navigator.mediaDevices?.getUserMedia || typeof RTCPeerConnection === 'undefined') {
      throw new Error('WebRTC audio is not supported in this browser.');
    }

    const stream = await navigator.mediaDevices.getUserMedia({
      audio: {
        channelCount: 1,
        echoCancellation: true,
        noiseSuppression: true,
        autoGainControl: true,
      },
    });
    this.localStream = stream;

    const AudioCtx =
      window.AudioContext ||
      (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (AudioCtx) {
      this.audioCtx = new AudioCtx();
      if (this.audioCtx.state === 'suspended') {
        await this.audioCtx.resume().catch(() => {});
      }
      this.localAnalyser = this.audioCtx.createAnalyser();
      this.localAnalyser.fftSize = 512;
      this.audioCtx.createMediaStreamSource(stream).connect(this.localAnalyser);
    }

    this.remoteAudioEl = document.createElement('audio');
    this.remoteAudioEl.autoplay = true;
    this.remoteAudioEl.setAttribute('playsinline', 'true');

    this.createPeerConnection();
    this.startMeters();

    const ws = new WebSocket(getSignalWsUrl());
    this.ws = ws;

    ws.onopen = () => {
      if (this.closed) return;
      ws.send(
        JSON.stringify({
          type: 'join',
          roomCode: this.roomCode,
          displayName: this.displayName,
        })
      );
    };

    ws.onmessage = async (event) => {
      if (this.closed) return;
      let msg: Record<string, unknown>;
      try {
        msg = JSON.parse(String(event.data));
      } catch {
        return;
      }

      const type = String(msg.type || '');

      if (type === 'joined') {
        const peerCount = Number(msg.peerCount ?? 1);
        this.callbacks.onStateChange?.(peerCount > 1 ? 'connecting' : 'waiting');
        return;
      }

      if (type === 'peer_joined') {
        const peerName = String(msg.displayName || 'Study Partner');
        this.callbacks.onRemotePeerChange?.(peerName);
        this.callbacks.onStateChange?.('connecting');
        // Existing peer creates offer cleanly to avoid glare
        if (msg.shouldOffer && this.pc) {
          try {
            const offer = await this.pc.createOffer({ offerToReceiveAudio: true });
            offer.sdp = preferOpusCodec(offer.sdp || '');
            await this.pc.setLocalDescription(offer);
            this.sendSignal({ type: 'offer', sdp: offer.sdp });
          } catch (err) {
            this.callbacks.onError?.(err instanceof Error ? err.message : 'WebRTC offer failed.');
          }
        }
        return;
      }

      if (type === 'offer' && typeof msg.sdp === 'string') {
        if (!this.pc) this.createPeerConnection();
        const pc = this.pc!;
        try {
          await pc.setRemoteDescription({ type: 'offer', sdp: msg.sdp });
          await this.flushIceCandidates();
          const answer = await pc.createAnswer();
          answer.sdp = preferOpusCodec(answer.sdp || '');
          await pc.setLocalDescription(answer);
          this.sendSignal({ type: 'answer', sdp: answer.sdp });
        } catch (err) {
          this.callbacks.onError?.(err instanceof Error ? err.message : 'WebRTC answer failed.');
        }
        return;
      }

      if (type === 'answer' && typeof msg.sdp === 'string' && this.pc) {
        try {
          await this.pc.setRemoteDescription({ type: 'answer', sdp: msg.sdp });
          await this.flushIceCandidates();
        } catch (err) {
          this.callbacks.onError?.(err instanceof Error ? err.message : 'Failed to apply remote answer.');
        }
        return;
      }

      if (type === 'ice_candidate' && msg.candidate) {
        const candidate = msg.candidate as RTCIceCandidateInit;
        if (this.pc?.remoteDescription) {
          try {
            await this.pc.addIceCandidate(candidate);
          } catch {
            // Ignore stale candidates
          }
        } else {
          this.pendingIce.push(candidate);
        }
        return;
      }

      if (type === 'chat' && typeof msg.text === 'string') {
        this.callbacks.onChatMessage?.({
          id: `remote_${Date.now()}_${Math.random().toString(36).slice(2, 5)}`,
          sender: 'remote',
          senderName: String(msg.senderName || 'Study Partner'),
          text: msg.text,
          timestamp: Date.now(),
        });
        return;
      }

      if (type === 'peer_left') {
        this.callbacks.onRemotePeerChange?.(null);
        this.callbacks.onStateChange?.('waiting');
        this.resetPeerConnection();
        return;
      }

      if (type === 'error' && typeof msg.message === 'string') {
        this.callbacks.onError?.(msg.message);
        this.callbacks.onStateChange?.('failed');
      }
    };

    ws.onerror = () => {
      if (!this.closed) {
        this.callbacks.onError?.('WebRTC signaling connection failed.');
        this.callbacks.onStateChange?.('failed');
      }
    };
  }

  private createPeerConnection(): void {
    const pc = new RTCPeerConnection(ICE_SERVERS);
    this.pc = pc;
    this.pendingIce = [];

    if (this.localStream) {
      this.localStream.getTracks().forEach((track) => {
        pc.addTrack(track, this.localStream!);
      });
    }

    pc.onicecandidate = (e) => {
      if (e.candidate) {
        this.sendSignal({ type: 'ice_candidate', candidate: e.candidate.toJSON() });
      }
    };

    pc.ontrack = (e) => {
      const [stream] = e.streams;
      if (stream) {
        this.remoteStream = stream;
        if (this.remoteAudioEl) {
          this.remoteAudioEl.srcObject = stream;
          void this.remoteAudioEl.play().catch(() => {});
        }
        if (this.audioCtx) {
          try {
            this.remoteAnalyser = this.audioCtx.createAnalyser();
            this.remoteAnalyser.fftSize = 512;
            this.audioCtx.createMediaStreamSource(stream).connect(this.remoteAnalyser);
          } catch {
            // ignore analyser error
          }
        }
      }
    };

    pc.onconnectionstatechange = () => {
      if (this.closed) return;
      switch (pc.connectionState) {
        case 'connected':
          this.callbacks.onStateChange?.('connected');
          this.startStatsLoop();
          break;
        case 'connecting':
          this.callbacks.onStateChange?.('connecting');
          break;
        case 'disconnected':
          this.callbacks.onStateChange?.('reconnecting');
          break;
        case 'failed':
          this.callbacks.onStateChange?.('failed');
          break;
        case 'closed':
          this.callbacks.onStateChange?.('closed');
          break;
      }
    };
  }

  private resetPeerConnection(): void {
    if (this.statsTimer !== null) {
      window.clearInterval(this.statsTimer);
      this.statsTimer = null;
    }
    this.remoteAnalyser = null;
    this.remoteStream = null;
    if (this.remoteAudioEl) this.remoteAudioEl.srcObject = null;
    try {
      this.pc?.close();
    } catch {
      // ignore
    }
    this.pc = null;
    this.createPeerConnection();
  }

  private async flushIceCandidates(): Promise<void> {
    if (!this.pc) return;
    while (this.pendingIce.length > 0) {
      const c = this.pendingIce.shift()!;
      try {
        await this.pc.addIceCandidate(c);
      } catch {
        // ignore
      }
    }
  }

  private sendSignal(payload: Record<string, unknown>): void {
    if (this.ws && this.ws.readyState === WebSocket.OPEN) {
      this.ws.send(JSON.stringify(payload));
    }
  }

  private startMeters(): void {
    const tick = () => {
      if (this.closed) return;
      if (this.localAnalyser && !this.muted) {
        this.localAnalyser.getFloatTimeDomainData(this.localSamples);
        this.callbacks.onLocalLevel?.(computeRms(this.localSamples));
      } else {
        this.callbacks.onLocalLevel?.(0);
      }
      if (this.remoteAnalyser && this.remoteStream) {
        this.remoteAnalyser.getFloatTimeDomainData(this.remoteSamples);
        this.callbacks.onRemoteLevel?.(computeRms(this.remoteSamples));
      } else {
        this.callbacks.onRemoteLevel?.(0);
      }
      this.meterRaf = requestAnimationFrame(tick);
    };
    this.meterRaf = requestAnimationFrame(tick);
  }

  private startStatsLoop(): void {
    if (this.statsTimer !== null) window.clearInterval(this.statsTimer);
    this.prevBytesSent = 0;
    this.prevBytesTs = 0;

    this.statsTimer = window.setInterval(async () => {
      if (!this.pc || this.pc.connectionState !== 'connected') return;
      try {
        const stats = await this.pc.getStats();
        let rttMs: number | null = null;
        let jitterMs: number | null = null;
        let packetLossPct: number | null = null;
        let bitrateKbps: number | null = null;
        let codec = 'opus';
        let candidateType = 'p2p';
        let codecId = '';

        stats.forEach((report) => {
          if (report.type === 'candidate-pair' && report.state === 'succeeded') {
            if (typeof report.currentRoundTripTime === 'number') {
              rttMs = Math.round(report.currentRoundTripTime * 1000);
            }
          }
          if (report.type === 'remote-candidate' && report.candidateType) {
            candidateType = String(report.candidateType);
          }
          if (report.type === 'inbound-rtp' && report.kind === 'audio') {
            if (typeof report.jitter === 'number') {
              jitterMs = Math.round(report.jitter * 10000) / 10;
            }
            const lost = Number(report.packetsLost ?? 0);
            const recv = Number(report.packetsReceived ?? 0);
            if (lost + recv > 0) {
              packetLossPct = Math.round((lost / (lost + recv)) * 1000) / 10;
            }
            if (typeof report.codecId === 'string') codecId = report.codecId;
          }
          if (report.type === 'outbound-rtp' && report.kind === 'audio') {
            const bytes = Number(report.bytesSent ?? 0);
            const ts = Number(report.timestamp ?? 0);
            if (this.prevBytesTs > 0 && ts > this.prevBytesTs) {
              const dtSec = (ts - this.prevBytesTs) / 1000;
              bitrateKbps = Math.round(((bytes - this.prevBytesSent) * 8) / dtSec / 1000);
            }
            this.prevBytesSent = bytes;
            this.prevBytesTs = ts;
          }
        });

        if (codecId) {
          const codecReport = stats.get(codecId) as { mimeType?: string } | undefined;
          if (codecReport?.mimeType) {
            codec = codecReport.mimeType.replace('audio/', '');
          }
        }

        this.callbacks.onStats?.({
          rttMs,
          jitterMs,
          packetLossPct,
          bitrateKbps,
          codec,
          candidateType,
        });
      } catch {
        // ignore transient stats errors
      }
    }, 1500);
  }

  public leave(): void {
    if (this.closed) return;
    this.closed = true;

    if (this.meterRaf !== null) {
      cancelAnimationFrame(this.meterRaf);
      this.meterRaf = null;
    }
    if (this.statsTimer !== null) {
      window.clearInterval(this.statsTimer);
      this.statsTimer = null;
    }
    try {
      this.ws?.send(JSON.stringify({ type: 'leave' }));
      this.ws?.close();
    } catch {
      // ignore
    }
    this.ws = null;

    try {
      this.pc?.close();
    } catch {
      // ignore
    }
    this.pc = null;

    if (this.localStream) {
      this.localStream.getTracks().forEach((t) => t.stop());
      this.localStream = null;
    }
    if (this.remoteAudioEl) {
      this.remoteAudioEl.srcObject = null;
      this.remoteAudioEl = null;
    }
    if (this.audioCtx) {
      void this.audioCtx.close().catch(() => {});
      this.audioCtx = null;
    }
    this.localAnalyser = null;
    this.remoteAnalyser = null;
    this.callbacks.onLocalLevel?.(0);
    this.callbacks.onRemoteLevel?.(0);
    this.callbacks.onStateChange?.('closed');
  }
}

/**
 * Generates a short human-friendly Fluentra WebRTC room code (e.g. "FL-4829").
 */
export function generateRoomCode(): string {
  const digits = Math.floor(1000 + Math.random() * 9000);
  return `FL-${digits}`;
}

/**
 * Real WebRTC microphone & loopback ICE capability check for pre-call readiness.
 */
export async function runWebRtcDiagnostics(): Promise<{
  supported: boolean;
  opusReady: boolean;
  sampleRate: number | null;
  echoCancellation: boolean;
  noiseSuppression: boolean;
  localLoopbackMs: number | null;
}> {
  const supported =
    typeof RTCPeerConnection !== 'undefined' && Boolean(navigator.mediaDevices?.getUserMedia);
  if (!supported) {
    return {
      supported: false,
      opusReady: false,
      sampleRate: null,
      echoCancellation: false,
      noiseSuppression: false,
      localLoopbackMs: null,
    };
  }

  let opusReady = true;
  if (typeof RTCRtpSender !== 'undefined' && 'getCapabilities' in RTCRtpSender) {
    const caps = RTCRtpSender.getCapabilities('audio');
    opusReady = Boolean(caps?.codecs?.some((c) => c.mimeType.toLowerCase() === 'audio/opus'));
  }

  let localLoopbackMs: number | null = null;
  try {
    const t0 = performance.now();
    const pc1 = new RTCPeerConnection();
    const pc2 = new RTCPeerConnection();
    pc1.createDataChannel('probe');
    pc1.onicecandidate = (e) => { if (e.candidate) void pc2.addIceCandidate(e.candidate); };
    pc2.onicecandidate = (e) => { if (e.candidate) void pc1.addIceCandidate(e.candidate); };
    const offer = await pc1.createOffer();
    await pc1.setLocalDescription(offer);
    await pc2.setRemoteDescription(offer);
    const answer = await pc2.createAnswer();
    await pc2.setLocalDescription(answer);
    await pc1.setRemoteDescription(answer);
    await new Promise<void>((resolve) => {
      const done = () => resolve();
      const timer = window.setTimeout(done, 800);
      pc1.onconnectionstatechange = () => {
        if (pc1.connectionState === 'connected') {
          window.clearTimeout(timer);
          done();
        }
      };
    });
    localLoopbackMs = Math.round(performance.now() - t0);
    pc1.close();
    pc2.close();
  } catch {
    localLoopbackMs = null;
  }

  let sampleRate: number | null = null;
  let echoCancellation = true;
  let noiseSuppression = true;
  try {
    const stream = await navigator.mediaDevices.getUserMedia({
      audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true },
    });
    const settings = stream.getAudioTracks()[0]?.getSettings();
    sampleRate = settings?.sampleRate ?? null;
    echoCancellation = Boolean(settings?.echoCancellation ?? true);
    noiseSuppression = Boolean(settings?.noiseSuppression ?? true);
    stream.getTracks().forEach((t) => t.stop());
  } catch {
    // mic not granted yet; still report RTCPeerConnection capability
  }

  return {
    supported,
    opusReady,
    sampleRate,
    echoCancellation,
    noiseSuppression,
    localLoopbackMs,
  };
}
