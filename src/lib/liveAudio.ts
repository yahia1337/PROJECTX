/**
 * Real-time bidirectional PCM audio engine for Gemini Live API.
 * - Input: 16kHz mono 16-bit little-endian PCM streamed to server WebSocket
 * - Output: 24kHz mono 16-bit little-endian PCM played gaplessly via Web Audio API
 * - Instant barge-in interruption stops queued AudioBufferSourceNodes cleanly
 * - Exposes live input/output RMS levels for reactive visualizer orbs
 */

export interface LiveAudioCallbacks {
  onMicPcmBase64: (base64Pcm16k: string) => void;
  onInputLevel?: (level: number) => void;
  onOutputLevel?: (level: number) => void;
  onError?: (message: string) => void;
}

const INPUT_SAMPLE_RATE = 16000;
const OUTPUT_SAMPLE_RATE = 24000;

function float32ToPcm16Base64(float32: Float32Array): string {
  const buffer = new ArrayBuffer(float32.length * 2);
  const view = new DataView(buffer);
  for (let i = 0; i < float32.length; i++) {
    const s = Math.max(-1, Math.min(1, float32[i]));
    view.setInt16(i * 2, s < 0 ? s * 0x8000 : s * 0x7fff, true);
  }
  const bytes = new Uint8Array(buffer);
  let binary = '';
  const chunkSize = 0x8000;
  for (let i = 0; i < bytes.length; i += chunkSize) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunkSize));
  }
  return btoa(binary);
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

    // Output context at 24kHz to match Gemini Live native audio output exactly
    this.outputCtx = new AudioCtx({ sampleRate: OUTPUT_SAMPLE_RATE });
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
    // ScriptProcessorNode provides broad browser compatibility (including embedded iframes)
    this.processorNode = this.inputCtx.createScriptProcessor(2048, 1, 1);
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
      const base64 = float32ToPcm16Base64(resampled);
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
      void this.outputCtx.resume();
    }

    const float32 = base64Pcm24ToFloat32(base64);
    if (float32.length === 0) return;

    const buffer = this.outputCtx.createBuffer(1, float32.length, OUTPUT_SAMPLE_RATE);
    buffer.getChannelData(0).set(float32);

    const source = this.outputCtx.createBufferSource();
    source.buffer = buffer;
    source.connect(this.outputAnalyser);

    const now = this.outputCtx.currentTime;
    const startAt = Math.max(now + 0.015, this.nextStartTime);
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
