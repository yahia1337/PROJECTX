const STORAGE_KEY = 'fluentra_sound_enabled';

type SoundListener = (enabled: boolean) => void;

class SoundEngine {
  private ctx: AudioContext | null = null;
  private enabled: boolean = true;
  private listeners = new Set<SoundListener>();
  private introPlayed = false;

  constructor() {
    if (typeof window !== 'undefined') {
      try {
        const saved = window.localStorage.getItem(STORAGE_KEY);
        if (saved === 'false') this.enabled = false;
      } catch {
        // Ignore storage errors in restricted environments
      }
    }
  }

  private getContext(): AudioContext | null {
    if (typeof window === 'undefined') return null;
    const AudioCtx =
      window.AudioContext ||
      (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!AudioCtx) return null;

    if (!this.ctx) {
      try {
        this.ctx = new AudioCtx();
      } catch {
        return null;
      }
    }
    return this.ctx;
  }

  public isEnabled(): boolean {
    return this.enabled;
  }

  public setEnabled(next: boolean): void {
    this.enabled = next;
    if (typeof window !== 'undefined') {
      try {
        window.localStorage.setItem(STORAGE_KEY, String(next));
      } catch {
        // ignore
      }
    }
    this.listeners.forEach((fn) => fn(next));
    if (next) {
      this.unlock();
      this.playTab();
    }
  }

  public toggle(): boolean {
    const next = !this.enabled;
    this.setEnabled(next);
    return next;
  }

  public subscribe(fn: SoundListener): () => void {
    this.listeners.add(fn);
    return () => {
      this.listeners.delete(fn);
    };
  }

  public unlock(): boolean {
    const ctx = this.getContext();
    if (!ctx) return false;
    if (ctx.state === 'suspended') {
      void ctx.resume().catch(() => {});
    }
    return ctx.state === 'running';
  }

  private playTone(opts: {
    freq: number;
    endFreq?: number;
    type?: OscillatorType;
    gainPeak: number;
    duration: number;
    delay?: number;
    filterFreq?: number;
  }): void {
    if (!this.enabled) return;
    const ctx = this.getContext();
    if (!ctx || ctx.state !== 'running') return;

    const now = ctx.currentTime + (opts.delay || 0);
    const osc = ctx.createOscillator();
    const filter = ctx.createBiquadFilter();
    const gain = ctx.createGain();

    osc.type = opts.type || 'sine';
    osc.frequency.setValueAtTime(opts.freq, now);
    if (opts.endFreq) {
      osc.frequency.exponentialRampToValueAtTime(opts.endFreq, now + opts.duration);
    }

    filter.type = 'lowpass';
    filter.frequency.setValueAtTime(opts.filterFreq || 2200, now);

    gain.gain.setValueAtTime(0.0001, now);
    gain.gain.exponentialRampToValueAtTime(Math.max(0.0002, opts.gainPeak), now + 0.014);
    gain.gain.exponentialRampToValueAtTime(0.0001, now + opts.duration);

    osc.connect(filter);
    filter.connect(gain);
    gain.connect(ctx.destination);

    osc.start(now);
    osc.stop(now + opts.duration + 0.03);
  }

  /**
   * Ethereal rising glass-harmonic chord played once during the Fluentra intro splash.
   * Silently skips if autoplay is blocked until the user's first gesture.
   */
  public playIntroChime(force = false): boolean {
    if (!this.enabled) return false;
    if (this.introPlayed && !force) return true;
    const ctx = this.getContext();
    if (!ctx) return false;
    if (ctx.state === 'suspended') {
      void ctx.resume().catch(() => {});
    }
    if (ctx.state !== 'running') return false;

    this.introPlayed = true;
    // Soft D-major9 / fifth shimmer (D4, A4, E5, F#5)
    this.playTone({ freq: 293.66, type: 'sine', gainPeak: 0.035, duration: 1.45, delay: 0.0, filterFreq: 1400 });
    this.playTone({ freq: 440.0, type: 'sine', gainPeak: 0.028, duration: 1.35, delay: 0.14, filterFreq: 1800 });
    this.playTone({ freq: 659.25, type: 'triangle', gainPeak: 0.016, duration: 1.15, delay: 0.28, filterFreq: 2100 });
    this.playTone({ freq: 880.0, type: 'sine', gainPeak: 0.012, duration: 1.1, delay: 0.42, filterFreq: 2400 });
    return true;
  }

  /** Ultra-subtle tactile click for buttons and links. */
  public playClick(): void {
    this.unlock();
    this.playTone({
      freq: 520,
      endFreq: 280,
      type: 'sine',
      gainPeak: 0.022,
      duration: 0.048,
      filterFreq: 1800,
    });
  }

  /** Airy soft tick for tab switches, filters, and navigation. */
  public playTab(): void {
    this.unlock();
    this.playTone({
      freq: 640,
      endFreq: 760,
      type: 'sine',
      gainPeak: 0.02,
      duration: 0.065,
      filterFreq: 2200,
    });
  }

  /** Gentle ascending major-third confirmation for saved work, quizzes & completions. */
  public playSuccess(): void {
    this.unlock();
    this.playTone({ freq: 523.25, type: 'sine', gainPeak: 0.03, duration: 0.28, delay: 0.0, filterFreq: 2200 });
    this.playTone({ freq: 659.25, type: 'sine', gainPeak: 0.032, duration: 0.42, delay: 0.09, filterFreq: 2500 });
  }

  /** Soft muted low tone for validation/API errors. */
  public playError(): void {
    this.unlock();
    this.playTone({
      freq: 220,
      endFreq: 175,
      type: 'triangle',
      gainPeak: 0.03,
      duration: 0.22,
      filterFreq: 700,
    });
  }

  /** Subtle dual cue for microphone start/stop. */
  public playMicToggle(active: boolean): void {
    this.unlock();
    if (active) {
      this.playTone({ freq: 440, endFreq: 660, type: 'sine', gainPeak: 0.026, duration: 0.14, filterFreq: 2000 });
    } else {
      this.playTone({ freq: 660, endFreq: 420, type: 'sine', gainPeak: 0.024, duration: 0.14, filterFreq: 1600 });
    }
  }
}

export const sound = new SoundEngine();
