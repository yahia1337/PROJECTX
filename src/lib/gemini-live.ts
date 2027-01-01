/**
 * Core AI Integration — Fluentra Gemini Live API WebSocket Bridge
 * Matches the System Architecture:
 *   [Visual Inputs (Camera Feed) + Voice Inputs (Mic / Voice-to-Text)]
 *        <==> WebSocket Connection <==>
 *   [Core AI Integration: gemini-live.ts]
 *        <==> GCP Gemini Live API (Multimodal Video, Audio, Text)
 */

import { getCurrentIdToken } from './authFetch';
import { resolveWsUrl } from './wsUrl';
import type { InterviewConfigPayload } from './interviewRoleplay';
import type { CustomerProfile } from './callCenterEngine';

export interface GeminiLiveStartConfig {
  coachName: string;
  coachPersona: string;
  voice: string;
  scenarioTitle: string;
  scenarioPrompt: string;
  missionGoal: string;
  openingLine: string;
  cefrLevel: string;
  coachingStyle: string;
  adaptiveFocusHint?: string;
  studentName?: string;
  remainingSeconds: number;
  maxLimitSeconds: number;
  cameraEnabled?: boolean;
  isResume?: boolean;
  resumeContext?: string;
  interviewConfig?: InterviewConfigPayload;
  callCenterCustomer?: CustomerProfile;
}

export interface GeminiLiveCallbacks {
  onReady?: (info: { remainingSeconds: number; model: string }) => void;
  onAudio?: (pcm24kBase64: string) => void;
  onInputTranscript?: (text: string, delta: string) => void;
  onOutputTranscript?: (text: string, delta: string) => void;
  onInterrupted?: (partialOutput: string) => void;
  onTurnComplete?: (inputText: string, outputText: string) => void;
  onLevelUpdated?: (cefrLevel: string) => void;
  onStyleUpdated?: (coachingStyle: string) => void;
  onCameraModeUpdated?: (cameraEnabled: boolean) => void;
  onInterviewModeUpdated?: (interviewConfig: InterviewConfigPayload) => void;
  onReconnectNeeded?: (timeLeft: string) => void;
  onLimitWarning?: (remainingSeconds: number) => void;
  onLimitReached?: (elapsedSeconds: number) => void;
  onError?: (message: string, code?: string) => void;
  onClosed?: (elapsedSeconds?: number) => void;
}

export function getLiveCoachWsUrl(): string {
  return resolveWsUrl('/api/live-coach');
}

export class GeminiLiveClient {
  private ws: WebSocket | null = null;
  private ready = false;
  private startSent = false;
  private closedByClient = false;
  private pingIntervalId: number | null = null;
  private callbacks: GeminiLiveCallbacks;

  constructor(callbacks: GeminiLiveCallbacks) {
    this.callbacks = callbacks;
  }

  private clearPingInterval(): void {
    if (this.pingIntervalId !== null) {
      window.clearInterval(this.pingIntervalId);
      this.pingIntervalId = null;
    }
  }

  public isReady(): boolean {
    return this.ready && this.ws?.readyState === WebSocket.OPEN;
  }

  public isOpen(): boolean {
    return this.ws?.readyState === WebSocket.OPEN;
  }

  public connect(startConfig: GeminiLiveStartConfig): void {
    if (this.ws) {
      this.close();
    }
    this.ready = false;
    this.startSent = false;
    this.closedByClient = false;
    this.clearPingInterval();

    const ws = new WebSocket(getLiveCoachWsUrl());
    this.ws = ws;

    ws.onopen = () => {
      this.clearPingInterval();
      this.pingIntervalId = window.setInterval(() => {
        if (this.ws && this.ws.readyState === WebSocket.OPEN) {
          try {
            this.ws.send(JSON.stringify({ type: 'ping' }));
          } catch {
            // ignore transient send errors
          }
        }
      }, 20_000);
      void this.sendStartHandshake(startConfig);
    };

    ws.onmessage = (event) => {
      let msg: Record<string, unknown>;
      try {
        msg = JSON.parse(String(event.data));
      } catch {
        return;
      }

      const type = String(msg.type || '');
      switch (type) {
        case 'ready':
          this.ready = true;
          this.callbacks.onReady?.({
            remainingSeconds: Number(msg.remainingSeconds ?? startConfig.remainingSeconds),
            model: String(msg.model ?? 'gemini-4-live'),
          });
          break;
        case 'audio':
          if (typeof msg.audio === 'string') this.callbacks.onAudio?.(msg.audio);
          break;
        case 'input_transcript':
          if (typeof msg.text === 'string') {
            this.callbacks.onInputTranscript?.(msg.text, String(msg.delta ?? ''));
          }
          break;
        case 'output_transcript':
          if (typeof msg.text === 'string') {
            this.callbacks.onOutputTranscript?.(msg.text, String(msg.delta ?? ''));
          }
          break;
        case 'interrupted':
          this.callbacks.onInterrupted?.(
            typeof msg.partialOutput === 'string' ? msg.partialOutput.trim() : ''
          );
          break;
        case 'turn_complete':
          this.callbacks.onTurnComplete?.(
            typeof msg.inputText === 'string' ? msg.inputText.trim() : '',
            typeof msg.outputText === 'string' ? msg.outputText.trim() : ''
          );
          break;
        case 'level_updated':
          if (typeof msg.cefrLevel === 'string') this.callbacks.onLevelUpdated?.(msg.cefrLevel);
          break;
        case 'style_updated':
          if (typeof msg.coachingStyle === 'string') {
            this.callbacks.onStyleUpdated?.(msg.coachingStyle);
          }
          break;
        case 'camera_mode_updated':
          this.callbacks.onCameraModeUpdated?.(Boolean(msg.cameraEnabled));
          break;
        case 'interview_mode_updated':
          if (msg.interviewConfig && typeof msg.interviewConfig === 'object') {
            this.callbacks.onInterviewModeUpdated?.(
              msg.interviewConfig as InterviewConfigPayload
            );
          }
          break;
        case 'reconnect_needed':
          this.callbacks.onReconnectNeeded?.(String(msg.timeLeft || ''));
          break;
        case 'pong':
          break;
        case 'limit_warning':
          this.callbacks.onLimitWarning?.(Number(msg.remainingSeconds ?? 60));
          break;
        case 'limit_reached':
          this.callbacks.onLimitReached?.(Number(msg.elapsedSeconds ?? 0));
          break;
        case 'error':
          this.callbacks.onError?.(
            String(msg.message || 'Voice connection error.'),
            typeof msg.code === 'string' ? msg.code : undefined
          );
          break;
        case 'closed':
          this.ready = false;
          this.clearPingInterval();
          this.callbacks.onClosed?.(
            typeof msg.elapsedSeconds === 'number' ? msg.elapsedSeconds : undefined
          );
          break;
        default:
          break;
      }
    };

    ws.onerror = () => {
      if (!this.closedByClient) {
        this.callbacks.onError?.('Live connection encountered a network error.');
      }
    };

    ws.onclose = () => {
      this.ready = false;
      this.clearPingInterval();
      if (!this.closedByClient) {
        this.callbacks.onClosed?.();
      }
    };
  }

  private async sendStartHandshake(cfg: GeminiLiveStartConfig): Promise<void> {
    if (this.startSent || !this.ws || this.ws.readyState !== WebSocket.OPEN) return;
    this.startSent = true;
    const idToken = await getCurrentIdToken();
    if (!this.ws || this.ws.readyState !== WebSocket.OPEN) return;

    this.ws.send(
      JSON.stringify({
        type: 'start',
        idToken: idToken || undefined,
        ...cfg,
      })
    );
  }

  public sendAudioPcm(base64Pcm16k: string): void {
    if (!this.isReady() || !this.ws) return;
    this.ws.send(JSON.stringify({ type: 'audio', audio: base64Pcm16k }));
  }

  public sendVideoFrame(base64Data: string, mimeType = 'image/jpeg'): void {
    if (!this.isReady() || !this.ws || !base64Data) return;
    this.ws.send(JSON.stringify({ type: 'video', data: base64Data, mimeType }));
  }

  public sendText(text: string): void {
    if (!this.isReady() || !this.ws || !text.trim()) return;
    this.ws.send(JSON.stringify({ type: 'text', text: text.trim() }));
  }

  public updateContext(patch: {
    cefrLevel?: string;
    coachingStyle?: string;
    cameraEnabled?: boolean;
    interviewConfig?: InterviewConfigPayload;
  }): void {
    if (!this.isReady() || !this.ws) return;
    this.ws.send(JSON.stringify({ type: 'context_update', ...patch }));
  }

  public end(): void {
    this.closedByClient = true;
    this.ready = false;
    this.clearPingInterval();
    if (this.ws) {
      try {
        if (this.ws.readyState === WebSocket.OPEN) {
          this.ws.send(JSON.stringify({ type: 'end' }));
        }
        this.ws.close();
      } catch {
        // ignore close errors
      }
      this.ws = null;
    }
  }

  public close(): void {
    this.end();
  }
}

/**
 * Lightweight webcam frame capture engine for multimodal Gemini Live vision.
 * Streams downscaled JPEG snapshots (~15–25KB) at ~0.8 fps only while enabled.
 */
export class LiveCameraEngine {
  private stream: MediaStream | null = null;
  private videoEl: HTMLVideoElement | null = null;
  private canvas: HTMLCanvasElement | null = null;
  private intervalId: number | null = null;
  private active = false;

  public isActive(): boolean {
    return this.active;
  }

  public getStream(): MediaStream | null {
    return this.stream;
  }

  public async start(
    previewVideoEl: HTMLVideoElement | null,
    onFrame: (base64Jpeg: string, mimeType: string) => void,
    intervalMs = 1200
  ): Promise<MediaStream> {
    if (this.active && this.stream) return this.stream;
    if (!navigator.mediaDevices?.getUserMedia) {
      throw new Error('Camera access is not supported in this browser.');
    }

    const stream = await navigator.mediaDevices.getUserMedia({
      video: {
        facingMode: 'user',
        width: { ideal: 640 },
        height: { ideal: 480 },
      },
      audio: false,
    });

    this.stream = stream;
    this.active = true;

    const targetVideo = previewVideoEl ?? document.createElement('video');
    targetVideo.srcObject = stream;
    targetVideo.muted = true;
    targetVideo.playsInline = true;
    this.videoEl = targetVideo;
    await targetVideo.play().catch(() => {
      // ignore autoplay quirks on hidden element
    });

    const canvas = document.createElement('canvas');
    canvas.width = 384;
    canvas.height = 288;
    this.canvas = canvas;

    this.intervalId = window.setInterval(() => {
      if (!this.active || !this.videoEl || !this.canvas) return;
      if (this.videoEl.readyState < 2) return;
      const vw = this.videoEl.videoWidth;
      const vh = this.videoEl.videoHeight;
      if (!vw || !vh) return;

      const targetW = 384;
      const targetH = Math.max(180, Math.round((vh / vw) * targetW));
      this.canvas.width = targetW;
      this.canvas.height = targetH;

      const ctx = this.canvas.getContext('2d');
      if (!ctx) return;
      ctx.drawImage(this.videoEl, 0, 0, targetW, targetH);

      const dataUrl = this.canvas.toDataURL('image/jpeg', 0.62);
      const commaIdx = dataUrl.indexOf(',');
      if (commaIdx > -1) {
        onFrame(dataUrl.slice(commaIdx + 1), 'image/jpeg');
      }
    }, Math.max(800, intervalMs));

    return stream;
  }

  public attachVideoElement(videoEl: HTMLVideoElement | null): void {
    if (!videoEl || !this.stream) return;
    if (videoEl.srcObject !== this.stream) {
      videoEl.srcObject = this.stream;
      videoEl.muted = true;
      videoEl.playsInline = true;
      void videoEl.play().catch(() => {});
    }
    this.videoEl = videoEl;
  }

  public stop(): void {
    this.active = false;
    if (this.intervalId !== null) {
      window.clearInterval(this.intervalId);
      this.intervalId = null;
    }
    if (this.stream) {
      this.stream.getTracks().forEach((t) => t.stop());
      this.stream = null;
    }
    if (this.videoEl) {
      this.videoEl.srcObject = null;
      this.videoEl = null;
    }
    this.canvas = null;
  }
}
