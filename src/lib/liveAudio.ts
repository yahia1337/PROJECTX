/**
 * Real-time bidirectional PCM audio engine for Gemini Live API.
 * - Input: 16kHz mono 16-bit little-endian PCM streamed to server WebSocket
 * - Output: 24kHz mono 16-bit little-endian PCM played gaplessly via Web Audio API
 * - Instant barge-in interruption stops queued AudioBufferSourceNodes cleanly
 * - Exposes live input/output RMS levels for reactive visualizer orbs
 */

export interface SpeechTimingTelemetry {
  durationMs: number;
  activeSpeechMs: number;
  pauseCount: number;
  longestPauseMs: number;
  speechRatio: number;
  avgRms: number;
}

export interface TurnAudioCapture {
  audioWavBase64?: string;
  audioMimeType?: 'audio/wav';
  metrics: SpeechTimingTelemetry;
}

export interface LiveAudioCallbacks {
  onMicPcmBase64: (base64Pcm16k: string) => void;
  onInputLevel?: (level: number) => void;
  onOutputLevel?: (level: number) => void;
  onError?: (message: string) => void;
}

const INPUT_SAMPLE_RATE = 16000;
const OUTPUT_SAMPLE_RATE = 24000;
const SPEECH_RMS_THRESHOLD = 0.018;
const MAX_TURN_SAMPLES = INPUT_SAMPLE_RATE * 42; // Max 42 seconds (~1.34MB WAV) per turn

function float32ToPcm16Array(float32: Float32Array): Int16Array {
  const pcm = new Int16Array(float32.length);
  for (let i = 0; i < float32.length; i++) {
    const s = Math.max(-1, Math.min(1, float32[i]));
    pcm[i] = s < 0 ? Math.round(s * 0x8000) : Math.round(s * 0x7fff);
  }
  return pcm;
}

export function bytesToBase64(bytes: Uint8Array): string {
  let binary = '';
  const chunkSize = 0x8000;
  for (let i = 0; i < bytes.length; i += chunkSize) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunkSize));
  }
  return btoa(binary);
}

function float32ToPcm16Base64(float32: Float32Array): string {
  const pcm = float32ToPcm16Array(float32);
  return bytesToBase64(new Uint8Array(pcm.buffer, pcm.byteOffset, pcm.byteLength));
}

export function encodePcm16ToWavBase64(samples: Int16Array, sampleRate = INPUT_SAMPLE_RATE): string {
  const dataLength = samples.length * 2;
  const buffer = new ArrayBuffer(44 + dataLength);
  const view = new DataView(buffer);

  const writeAscii = (offset: number, str: string) => {
    for (let i = 0; i < str.length; i++) {
      view.setUint8(offset + i, str.charCodeAt(i));
    }
  };

  writeAscii(0, 'RIFF');
  view.setUint32(4, 36 + dataLength, true);
  writeAscii(8, 'WAVE');
  writeAscii(12, 'fmt ');
  view.setUint32(16, 16, true); // PCM fmt chunk size
  view.setUint16(20, 1, true); // PCM linear
  view.setUint16(22, 1, true); // Mono
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, sampleRate * 2, true); // Byte rate
  view.setUint16(32, 2, true); // Block align
  view.setUint16(34, 16, true); // Bits per sample
  writeAscii(36, 'data');
  view.setUint32(40, dataLength, true);

  new Int16Array(buffer, 44).set(samples);
  return bytesToBase64(new Uint8Array(buffer));
}

function downsampleBuffer(
  buffer: Float32Array,
  inputRate: number,
  targetRate: number
): Float32Array {
  if (inputRate === targetRate) return buffer;
  const ratio = inputRate / targetRate;
  const newLength = Math.round(buffer.length / ratio);
  const result = new Float32Array(newLength);
  let offsetResult = 0;
  let offsetBuffer = 0;
  while (offsetResult < result.length) {
    const nextOffsetBuffer = Math.round((offsetResult + 1) * ratio);
    let accum = 0;
    let count = 0;
    for (let i = offsetBuffer; i < nextOffsetBuffer && i < buffer.length; i++) {
      accum += buffer[i];
      count++;
    }
    result[offsetResult] = count > 0 ? accum / count : 0;
    offsetResult++;
    offsetBuffer = nextOffsetBuffer;
  }
  return result;
}

function base64Pcm24ToFloat32(base64: string): Float32Array {
  const binary = atob(base64);
  const len = binary.length;
  const bytes = new Uint8Array(len);
  for (let i = 0; i < len; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  const sampleCount = Math.floor(bytes.byteLength / 2);
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const float32 = new Float32Array(sampleCount);
  for (let i = 0; i < sampleCount; i++) {
    const int16 = view.getInt16(i * 2, true);
    float32[i] = int16 / 0x8000;
  }
  return float32;
}

function computeRms(samples: Float32Array): number {
  if (samples.length === 0) return 0;
  let sum = 0;
  for (let i = 0; i < samples.length; i++) {
    sum += samples[i] * samples[i];
  }
  return Math.min(1, Math.sqrt(sum / samples.length) * 3.8);
}

export class LiveAudioEngine {
  private callbacks: LiveAudioCallbacks;
  private inputCtx: AudioContext | null = null;
  private outputCtx: AudioContext | null = null;
  private outputAnalyser: AnalyserNode | null = null;
  private mediaStream: MediaStream | null = null;
  private sourceNode: MediaStreamAudioSourceNode | null = null;
  private processorNode: ScriptProcessorNode | null = null;
  private sinkGain: GainNode | null = null;
  private activeSources = new Set<AudioBufferSourceNode>();
  private nextStartTime = 0;
  private muted = false;
  private running = false;
  private outputMeterRaf: number | null = null;
  private meterSamples = new Float32Array(256);

  // Per-turn speech recorder & acoustic timing state
  private turnChunks: Array<{ pcm: Int16Array; rms: number; ts: number }> = [];
  private turnTotalSamples = 0;
  private turnFirstVoiceMs = 0;
  private turnLastVoiceMs = 0;
  private turnActiveSpeechMs = 0;
  private turnPauseCount = 0;
  private turnLongestPauseMs = 0;
  private turnCurrentGapMs = 0;
  private turnRmsSum = 0;
  private turnRmsFrames = 0;

  constructor(callbacks: LiveAudioCallbacks) {
    this.callbacks = callbacks;
  }

  public setMuted(muted: boolean): void {
    this.muted = muted;
    if (muted) {
      this.callbacks.onInputLevel?.(0);
    }
  }

  public isRunning(): boolean {
    return this.running;
  }

  public async start(): Promise<void> {
    if (this.running) return;
    if (!navigator.mediaDevices?.getUserMedia) {
      throw new Error('Microphone access is not supported in this browser.');
    }

    const AudioCtx =
      window.AudioContext ||
      (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!AudioCtx) {
      throw new Error('Web Audio API is not supported in this browser.');
    }

    const stream = await navigator.mediaDevices.getUserMedia({
      audio: {
        channelCount: 1,
        echoCancellation: true,
        noiseSuppression: true,
        autoGainControl: true,
      },
    });
    this.mediaStream = stream;

    // Output context targeting 24kHz (falls back smoothly if mobile browser rejects forced sampleRate)
    try {
      this.outputCtx = new AudioCtx({ sampleRate: OUTPUT_SAMPLE_RATE });
    } catch {
      this.outputCtx = new AudioCtx();
    }
    if (this.outputCtx.state === 'suspended') {
      await this.outputCtx.resume();
    }
    this.outputAnalyser = this.outputCtx.createAnalyser();
    this.outputAnalyser.fftSize = 512;
    this.outputAnalyser.connect(this.outputCtx.destination);
    this.nextStartTime = this.outputCtx.currentTime;

    // Input context targeting 16kHz (falls back smoothly if browser locks hardware sampleRate)
    try {
      this.inputCtx = new AudioCtx({ sampleRate: INPUT_SAMPLE_RATE });
    } catch {
      this.inputCtx = new AudioCtx();
    }
    if (this.inputCtx.state === 'suspended') {
      await this.inputCtx.resume();
    }

    this.sourceNode = this.inputCtx.createMediaStreamSource(stream);
    // Use smaller 1024-sample capture buffer at low hardware rates so mic packets stream in <=64ms
    const captureBufferSize = this.inputCtx.sampleRate <= 24000 ? 1024 : 2048;
    this.processorNode = this.inputCtx.createScriptProcessor(captureBufferSize, 1, 1);
    this.sinkGain = this.inputCtx.createGain();
    this.sinkGain.gain.value = 0;

    this.processorNode.onaudioprocess = (event: AudioProcessingEvent) => {
      if (!this.running) return;
      const inputData = event.inputBuffer.getChannelData(0);
      if (this.muted) {
        this.callbacks.onInputLevel?.(0);
        return;
      }
      const level = computeRms(inputData);
      this.callbacks.onInputLevel?.(level);

      const resampled = downsampleBuffer(
        inputData,
        this.inputCtx?.sampleRate ?? INPUT_SAMPLE_RATE,
        INPUT_SAMPLE_RATE
      );
      const pcm = float32ToPcm16Array(resampled);
      const base64 = bytesToBase64(new Uint8Array(pcm.buffer, pcm.byteOffset, pcm.byteLength));
      this.recordTurnFrame(pcm, level);
      this.callbacks.onMicPcmBase64(base64);
    };

    this.sourceNode.connect(this.processorNode);
    this.processorNode.connect(this.sinkGain);
    this.sinkGain.connect(this.inputCtx.destination);

    this.running = true;
    this.startOutputMeter();
  }

  private startOutputMeter(): void {
    const tick = () => {
      if (!this.running) return;
      if (this.outputAnalyser && this.activeSources.size > 0) {
        this.outputAnalyser.getFloatTimeDomainData(this.meterSamples);
        this.callbacks.onOutputLevel?.(computeRms(this.meterSamples));
      } else {
        this.callbacks.onOutputLevel?.(0);
      }
      this.outputMeterRaf = requestAnimationFrame(tick);
    };
    this.outputMeterRaf = requestAnimationFrame(tick);
  }

  public enqueuePcm24kBase64(base64: string): void {
    if (!this.outputCtx || !this.outputAnalyser || !this.running) return;
    if (this.outputCtx.state === 'suspended') {
      void this.outputCtx.resume().catch(() => {});
    }

    const float32 = base64Pcm24ToFloat32(base64);
    if (float32.length === 0) return;

    const buffer = this.outputCtx.createBuffer(1, float32.length, OUTPUT_SAMPLE_RATE);
    buffer.getChannelData(0).set(float32);

    const source = this.outputCtx.createBufferSource();
    source.buffer = buffer;
    source.connect(this.outputAnalyser);

    const now = this.outputCtx.currentTime;
    if (this.nextStartTime < now) {
      this.nextStartTime = now;
    }
    const startAt = Math.max(now + 0.008, this.nextStartTime);
    source.start(startAt);
    this.nextStartTime = startAt + buffer.duration;

    this.activeSources.add(source);
    source.onended = () => {
      this.activeSources.delete(source);
    };
  }

  /**
   * Immediately halts all queued/playing AI audio for natural barge-in interruption.
   */
  public interruptPlayback(): void {
    for (const source of this.activeSources) {
      try {
        source.stop();
        source.disconnect();
      } catch {
        // Source may have already finished
      }
    }
    this.activeSources.clear();
    if (this.outputCtx) {
      this.nextStartTime = this.outputCtx.currentTime;
    }
    this.callbacks.onOutputLevel?.(0);
  }

  public hasActivePlayback(): boolean {
    return this.activeSources.size > 0;
  }

  private recordTurnFrame(pcm: Int16Array, rms: number): void {
    // Ignore quiet frames while AI playback is active so residual speaker sound doesn't pollute user audio
    const aiSpeaking = this.activeSources.size > 0;
    const isVoice = rms >= (aiSpeaking ? 0.042 : SPEECH_RMS_THRESHOLD);
    const frameMs = Math.round((pcm.length / INPUT_SAMPLE_RATE) * 1000);
    const now = Date.now();

    if (isVoice) {
      if (this.turnFirstVoiceMs === 0) {
        this.turnFirstVoiceMs = now;
      } else if (this.turnCurrentGapMs >= 350) {
        this.turnPauseCount += 1;
        if (this.turnCurrentGapMs > this.turnLongestPauseMs) {
          this.turnLongestPauseMs = this.turnCurrentGapMs;
        }
      }
      this.turnCurrentGapMs = 0;
      this.turnLastVoiceMs = now;
      this.turnActiveSpeechMs += frameMs;
      this.turnRmsSum += rms;
      this.turnRmsFrames += 1;
    } else if (this.turnFirstVoiceMs > 0) {
      this.turnCurrentGapMs += frameMs;
    }

    // Keep speech frames plus small 350ms trailing/bridge buffer once user starts talking
    if (this.turnFirstVoiceMs > 0 && (isVoice || this.turnCurrentGapMs <= 450)) {
      this.turnChunks.push({ pcm, rms, ts: now });
      this.turnTotalSamples += pcm.length;
      while (this.turnTotalSamples > MAX_TURN_SAMPLES && this.turnChunks.length > 1) {
        const dropped = this.turnChunks.shift();
        if (dropped) this.turnTotalSamples -= dropped.pcm.length;
      }
    }
  }

  public resetTurnAudioCapture(): void {
    this.turnChunks = [];
    this.turnTotalSamples = 0;
    this.turnFirstVoiceMs = 0;
    this.turnLastVoiceMs = 0;
    this.turnActiveSpeechMs = 0;
    this.turnPauseCount = 0;
    this.turnLongestPauseMs = 0;
    this.turnCurrentGapMs = 0;
    this.turnRmsSum = 0;
    this.turnRmsFrames = 0;
  }

  public flushTurnAudioCapture(): TurnAudioCapture {
    const durationMs =
      this.turnFirstVoiceMs > 0 && this.turnLastVoiceMs >= this.turnFirstVoiceMs
        ? Math.max(this.turnActiveSpeechMs, this.turnLastVoiceMs - this.turnFirstVoiceMs)
        : this.turnActiveSpeechMs;
    const metrics: SpeechTimingTelemetry = {
      durationMs: Math.round(durationMs),
      activeSpeechMs: Math.round(this.turnActiveSpeechMs),
      pauseCount: this.turnPauseCount,
      longestPauseMs: Math.round(this.turnLongestPauseMs),
      speechRatio:
        durationMs > 0
          ? Math.min(1, Math.round((this.turnActiveSpeechMs / durationMs) * 100) / 100)
          : 0,
      avgRms:
        this.turnRmsFrames > 0
          ? Math.round((this.turnRmsSum / this.turnRmsFrames) * 1000) / 1000
          : 0,
    };

    let audioWavBase64: string | undefined;
    if (this.turnTotalSamples >= INPUT_SAMPLE_RATE * 0.25 && this.turnActiveSpeechMs >= 200) {
      const merged = new Int16Array(this.turnTotalSamples);
      let offset = 0;
      for (const ch of this.turnChunks) {
        merged.set(ch.pcm, offset);
        offset += ch.pcm.length;
      }
      audioWavBase64 = encodePcm16ToWavBase64(merged, INPUT_SAMPLE_RATE);
    }

    this.resetTurnAudioCapture();
    return audioWavBase64
      ? { audioWavBase64, audioMimeType: 'audio/wav', metrics }
      : { metrics };
  }

  public stop(): void {
    this.running = false;
    if (this.outputMeterRaf !== null) {
      cancelAnimationFrame(this.outputMeterRaf);
      this.outputMeterRaf = null;
    }
    this.interruptPlayback();

    try {
      this.processorNode?.disconnect();
      this.sourceNode?.disconnect();
      this.sinkGain?.disconnect();
    } catch {
      // ignore disconnect errors
    }
    this.processorNode = null;
    this.sourceNode = null;
    this.sinkGain = null;

    if (this.mediaStream) {
      this.mediaStream.getTracks().forEach((track) => track.stop());
      this.mediaStream = null;
    }

    if (this.inputCtx) {
      void this.inputCtx.close().catch(() => {});
      this.inputCtx = null;
    }
    if (this.outputCtx) {
      void this.outputCtx.close().catch(() => {});
      this.outputCtx = null;
    }
    this.outputAnalyser = null;
    this.callbacks.onInputLevel?.(0);
    this.callbacks.onOutputLevel?.(0);
  }
}

export interface PcmStreamPlayerCallbacks {
  onLevel?: (level: number) => void;
  onPlaybackFinished?: () => void;
}

/**
 * Lightweight 24kHz Web Audio player for progressive NDJSON PCM chunks from /api/coach/tts-stream.
 * Pre-unlocked inside user gestures so playback starts in ~300ms with zero autoplay rejections.
 */
export class PcmStreamPlayer {
  private ctx: AudioContext | null = null;
  private analyser: AnalyserNode | null = null;
  private activeSources = new Set<AudioBufferSourceNode>();
  private nextStartTime = 0;
  private streamEnded = false;
  private meterRaf: number | null = null;
  private meterSamples = new Float32Array(256);
  private playbackToken = 0;
  private callbacks: PcmStreamPlayerCallbacks;

  constructor(callbacks: PcmStreamPlayerCallbacks = {}) {
    this.callbacks = callbacks;
  }

  private ensureContext(): AudioContext | null {
    const AudioCtx =
      window.AudioContext ||
      (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!AudioCtx) return null;
    if (!this.ctx || this.ctx.state === 'closed') {
      try {
        this.ctx = new AudioCtx({ sampleRate: OUTPUT_SAMPLE_RATE });
      } catch {
        this.ctx = new AudioCtx();
      }
      this.analyser = this.ctx.createAnalyser();
      this.analyser.fftSize = 512;
      this.analyser.connect(this.ctx.destination);
      this.nextStartTime = this.ctx.currentTime;
    }
    return this.ctx;
  }

  public unlock(): void {
    const ctx = this.ensureContext();
    if (!ctx) return;
    if (ctx.state === 'suspended') {
      void ctx.resume().catch(() => {});
    }
  }

  public startStream(): number {
    this.stop();
    this.playbackToken += 1;
    this.streamEnded = false;
    const ctx = this.ensureContext();
    if (ctx) {
      if (ctx.state === 'suspended') {
        void ctx.resume().catch(() => {});
      }
      this.nextStartTime = ctx.currentTime;
    }
    this.startMeterLoop();
    return this.playbackToken;
  }

  private startMeterLoop(): void {
    if (this.meterRaf !== null) {
      cancelAnimationFrame(this.meterRaf);
      this.meterRaf = null;
    }
    const tick = () => {
      if (!this.ctx || (this.activeSources.size === 0 && this.streamEnded)) {
        this.callbacks.onLevel?.(0);
        this.meterRaf = null;
        return;
      }
      if (this.analyser && this.activeSources.size > 0) {
        this.analyser.getFloatTimeDomainData(this.meterSamples);
        this.callbacks.onLevel?.(computeRms(this.meterSamples));
      } else {
        this.callbacks.onLevel?.(0);
      }
      this.meterRaf = requestAnimationFrame(tick);
    };
    this.meterRaf = requestAnimationFrame(tick);
  }

  public enqueuePcmBase64(base64: string, token?: number): boolean {
    if (token !== undefined && token !== this.playbackToken) return false;
    const ctx = this.ensureContext();
    if (!ctx || !this.analyser) return false;
    if (ctx.state === 'suspended') {
      void ctx.resume().catch(() => {});
    }

    const float32 = base64Pcm24ToFloat32(base64);
    if (float32.length === 0) return false;

    const buffer = ctx.createBuffer(1, float32.length, OUTPUT_SAMPLE_RATE);
    buffer.getChannelData(0).set(float32);

    const source = ctx.createBufferSource();
    source.buffer = buffer;
    source.connect(this.analyser);

    const now = ctx.currentTime;
    if (this.nextStartTime < now) {
      this.nextStartTime = now;
    }
    const startAt = Math.max(now + 0.006, this.nextStartTime);
    source.start(startAt);
    this.nextStartTime = startAt + buffer.duration;

    const capturedToken = this.playbackToken;
    this.activeSources.add(source);
    source.onended = () => {
      this.activeSources.delete(source);
      if (capturedToken === this.playbackToken && this.streamEnded && this.activeSources.size === 0) {
        this.callbacks.onLevel?.(0);
        this.callbacks.onPlaybackFinished?.();
      }
    };
    return true;
  }

  public markStreamEnded(token?: number): void {
    if (token !== undefined && token !== this.playbackToken) return;
    this.streamEnded = true;
    if (this.activeSources.size === 0) {
      this.callbacks.onLevel?.(0);
      this.callbacks.onPlaybackFinished?.();
    }
  }

  public isPlaying(): boolean {
    return this.activeSources.size > 0;
  }

  public stop(): void {
    this.playbackToken += 1;
    this.streamEnded = true;
    if (this.meterRaf !== null) {
      cancelAnimationFrame(this.meterRaf);
      this.meterRaf = null;
    }
    for (const source of this.activeSources) {
      try {
        source.stop();
        source.disconnect();
      } catch {
        // already stopped
      }
    }
    this.activeSources.clear();
    if (this.ctx && this.ctx.state !== 'closed') {
      this.nextStartTime = this.ctx.currentTime;
    }
    this.callbacks.onLevel?.(0);
  }

  public dispose(): void {
    this.stop();
    if (this.ctx && this.ctx.state !== 'closed') {
      void this.ctx.close().catch(() => {});
    }
    this.ctx = null;
    this.analyser = null;
  }
}

