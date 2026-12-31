import { authFetch } from './authFetch';

// Tiny valid silent PCM WAV (44 bytes + 2 bytes silence) used strictly to unlock
// HTMLAudioElement autoplay permission inside the user's first tap/click gesture.
const SILENT_WAV_DATA_URI =
  'data:audio/wav;base64,UklGRigAAABXQVZFZm10IBIAAAABAAEARKwAAIhYAQACABAAAABkYXRhAgAAAAEA';

let sharedAudioEl: HTMLAudioElement | null = null;
let sharedObjectUrl: string | null = null;
let audioUnlocked = false;
let speechPrimed = false;
let activeToken = 0;

function getOrCreateSharedAudio(): HTMLAudioElement | null {
  if (typeof window === 'undefined' || typeof Audio === 'undefined') return null;
  if (!sharedAudioEl) {
    const el = new Audio();
    el.preload = 'auto';
    el.setAttribute('playsinline', '');
    el.setAttribute('webkit-playsinline', '');
    sharedAudioEl = el;
  }
  return sharedAudioEl;
}

function revokeSharedObjectUrl(): void {
  if (sharedObjectUrl) {
    try {
      URL.revokeObjectURL(sharedObjectUrl);
    } catch {
      // ignore
    }
    sharedObjectUrl = null;
  }
}

function base64ToBlobUrl(base64: string, mimeType: string): string {
  const clean = base64.includes(',') ? base64.split(',')[1] : base64;
  const binary = atob(clean);
  const len = binary.length;
  const bytes = new Uint8Array(len);
  for (let i = 0; i < len; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  const blob = new Blob([bytes], { type: mimeType || 'audio/wav' });
  return URL.createObjectURL(blob);
}

/**
 * Call synchronously inside user click/tap handlers (Start Interview, Stop & Send,
 * Send Answer, Listen/Replay, Unmute) so mobile & desktop browsers keep audio
 * playback unlocked across subsequent async API calls.
 */
export function unlockInterviewAudio(): void {
  if (typeof window === 'undefined') return;

  // 1. Prime singleton HTMLAudioElement
  const el = getOrCreateSharedAudio();
  if (el && !audioUnlocked) {
    try {
      el.muted = true;
      el.src = SILENT_WAV_DATA_URI;
      const p = el.play();
      if (p && typeof p.then === 'function') {
        p.then(() => {
          el.pause();
          el.currentTime = 0;
          el.muted = false;
          audioUnlocked = true;
        }).catch(() => {
          el.muted = false;
        });
      } else {
        el.muted = false;
        audioUnlocked = true;
      }
    } catch {
      el.muted = false;
    }
  }

  // 2. Prime Web Speech API (for fallback playback when TTS endpoint is unavailable)
  if ('speechSynthesis' in window) {
    try {
      window.speechSynthesis.resume?.();
      if (!speechPrimed) {
        const primer = new SpeechSynthesisUtterance(' ');
        primer.volume = 0;
        primer.rate = 2;
        primer.onend = () => {
          speechPrimed = true;
        };
        primer.onerror = () => {
          speechPrimed = true;
        };
        window.speechSynthesis.speak(primer);
        speechPrimed = true;
      }
    } catch {
      // ignore restricted WebViews
    }
  }
}

export function stopInterviewVoice(): void {
  activeToken += 1;
  if (sharedAudioEl) {
    try {
      sharedAudioEl.onended = null;
      sharedAudioEl.onerror = null;
      sharedAudioEl.pause();
      sharedAudioEl.currentTime = 0;
    } catch {
      // ignore
    }
  }
  revokeSharedObjectUrl();
  if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
    try {
      window.speechSynthesis.cancel();
    } catch {
      // ignore
    }
  }
}

export interface SpeakInterviewOptions {
  text: string;
  voice?: string;
  style?: string;
  lang?: string;
  pitch?: number;
  rate?: number;
  /** If true, bypasses the caller's soft mute check (used for explicit Listen/Replay clicks). */
  preferBrowserOnly?: boolean;
  onStart?: () => void;
  onEnd?: () => void;
  onAutoplayBlocked?: () => void;
}

function playBrowserSpeech(opts: SpeakInterviewOptions, token: number): void {
  if (token !== activeToken) return;
  if (typeof window === 'undefined' || !('speechSynthesis' in window)) {
    opts.onEnd?.();
    opts.onAutoplayBlocked?.();
    return;
  }

  try {
    window.speechSynthesis.cancel();
    window.speechSynthesis.resume?.();

    const utterance = new SpeechSynthesisUtterance(opts.text);
    utterance.lang = opts.lang || 'en-US';
    utterance.pitch = opts.pitch ?? 1.0;
    utterance.rate = opts.rate ?? 0.98;

    let started = false;
    const stallTimer = window.setTimeout(() => {
      if (token === activeToken && !started && !window.speechSynthesis.speaking) {
        opts.onEnd?.();
        opts.onAutoplayBlocked?.();
      }
    }, 900);

    utterance.onstart = () => {
      started = true;
      window.clearTimeout(stallTimer);
      if (token === activeToken) opts.onStart?.();
    };
    utterance.onend = () => {
      window.clearTimeout(stallTimer);
      if (token === activeToken) opts.onEnd?.();
    };
    utterance.onerror = (ev) => {
      window.clearTimeout(stallTimer);
      if (token !== activeToken) return;
      opts.onEnd?.();
      const reason = String((ev as SpeechSynthesisErrorEvent)?.error || '').toLowerCase();
      if (reason === 'not-allowed' || reason === 'audio-busy' || !started) {
        opts.onAutoplayBlocked?.();
      }
    };

    opts.onStart?.();
    window.speechSynthesis.speak(utterance);
  } catch {
    if (token === activeToken) {
      opts.onEnd?.();
      opts.onAutoplayBlocked?.();
    }
  }
}

/**
 * Synthesizes natural interviewer speech via `/api/coach/tts` and plays it using the
 * pre-unlocked singleton HTMLAudioElement (never creating a fresh Audio() after async
 * network delays), with graceful fallback to browser SpeechSynthesis and an explicit
 * autoplay-blocked callback so the UI never fails silently.
 */
export async function speakInterviewLine(opts: SpeakInterviewOptions): Promise<void> {
  const cleanText = opts.text.trim();
  if (!cleanText) return;

  stopInterviewVoice();
  const token = activeToken;

  if (opts.preferBrowserOnly) {
    playBrowserSpeech({ ...opts, text: cleanText }, token);
    return;
  }

  try {
    const res = await authFetch('/api/coach/tts', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        text: cleanText.slice(0, 700),
        voice: opts.voice || 'Kore',
        style: opts.style || 'Warm, natural, curious interviewer in a live conversation',
      }),
    });

    if (token !== activeToken) return;
    if (!res.ok) {
      playBrowserSpeech({ ...opts, text: cleanText }, token);
      return;
    }

    const data = (await res.json().catch(() => ({}))) as {
      audioBase64?: string;
      mimeType?: string;
    };
    if (token !== activeToken) return;

    if (!data.audioBase64) {
      playBrowserSpeech({ ...opts, text: cleanText }, token);
      return;
    }

    const el = getOrCreateSharedAudio();
    if (!el) {
      playBrowserSpeech({ ...opts, text: cleanText }, token);
      return;
    }

    revokeSharedObjectUrl();
    const url = base64ToBlobUrl(data.audioBase64, data.mimeType || 'audio/wav');
    sharedObjectUrl = url;

    el.src = url;
    el.muted = false;
    el.volume = 1;
    el.playbackRate = 1;

    el.onended = () => {
      if (token === activeToken) {
        revokeSharedObjectUrl();
        opts.onEnd?.();
      }
    };
    el.onerror = () => {
      if (token === activeToken) {
        revokeSharedObjectUrl();
        playBrowserSpeech({ ...opts, text: cleanText }, token);
      }
    };

    opts.onStart?.();
    try {
      await el.play();
      audioUnlocked = true;
    } catch (playErr: unknown) {
      if (token !== activeToken) return;
      const errName = (playErr as { name?: string })?.name || '';
      const errMsg = String((playErr as { message?: string })?.message || '').toLowerCase();
      if (errName === 'NotAllowedError' || errMsg.includes('interact') || errMsg.includes('not allowed')) {
        // Autoplay strictly blocked by browser — surface clear one-tap trigger instead of silent failure
        opts.onEnd?.();
        opts.onAutoplayBlocked?.();
        return;
      }
      playBrowserSpeech({ ...opts, text: cleanText }, token);
    }
  } catch {
    if (token === activeToken) {
      playBrowserSpeech({ ...opts, text: cleanText }, token);
    }
  }
}

export function isInterviewAudioUnlocked(): boolean {
  return audioUnlocked;
}
