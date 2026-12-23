import { useEffect, useRef, useState } from 'react';
import { Gauge, Loader2, Mic, Square, Volume2 } from 'lucide-react';
import { authFetch } from '../lib/authFetch';

const ttsCache = new Map<string, string>();
const TTS_CACHE_MAX = 36;

export function wavBase64ToObjectUrl(base64: string, mimeType = 'audio/wav'): string {
  const clean = base64.replace(/^data:[^;]+;base64,/, '').trim();
  const binary = atob(clean);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  const blob = new Blob([bytes], { type: mimeType });
  return URL.createObjectURL(blob);
}

interface VoiceComparisonCardProps {
  studentAudioUrl?: string;
  studentText: string;
  nativeText: string;
  coachVoice?: string;
  coachLabel?: string;
  pronunciationTip?: string;
  compact?: boolean;
  onBeforePlay?: () => void;
}

export function VoiceComparisonCard({
  studentAudioUrl,
  studentText,
  nativeText,
  coachVoice = 'callirrhoe',
  coachLabel = 'Native AI Model',
  pronunciationTip,
  compact = false,
  onBeforePlay,
}: VoiceComparisonCardProps) {
  const [activeTrack, setActiveTrack] = useState<'student' | 'native' | null>(null);
  const [loadingNative, setLoadingNative] = useState(false);
  const [playbackRate, setPlaybackRate] = useState<1 | 0.85>(1);
  const [error, setError] = useState<string | null>(null);
  const audioRef = useRef<HTMLAudioElement | null>(null);

  const targetNativeText = (nativeText || studentText || '').trim();

  function stopPlayback() {
    if (audioRef.current) {
      try {
        audioRef.current.pause();
        audioRef.current.currentTime = 0;
      } catch {
        // Ignore media reset errors
      }
      audioRef.current = null;
    }
    setActiveTrack(null);
  }

  useEffect(() => {
    return () => {
      if (audioRef.current) {
        try {
          audioRef.current.pause();
        } catch {
          // Ignore unmount cleanup error
        }
        audioRef.current = null;
      }
    };
  }, []);

  function playUrl(url: string, track: 'student' | 'native') {
    stopPlayback();
    onBeforePlay?.();
    const audio = new Audio(url);
    audio.playbackRate = playbackRate;
    audioRef.current = audio;
    setActiveTrack(track);
    setError(null);
    audio.onended = () => {
      setActiveTrack((curr) => (curr === track ? null : curr));
    };
    audio.onerror = () => {
      setActiveTrack(null);
      setError('Unable to play audio clip.');
    };
    void audio.play().catch(() => {
      setActiveTrack(null);
      setError('Click play again to allow audio playback.');
    });
  }

  function handlePlayStudent() {
    if (!studentAudioUrl) return;
    if (activeTrack === 'student') {
      stopPlayback();
      return;
    }
    playUrl(studentAudioUrl, 'student');
  }

  async function handlePlayNative() {
    if (!targetNativeText) return;
    if (activeTrack === 'native') {
      stopPlayback();
      return;
    }
    setError(null);
    const cacheKey = `${coachVoice}::${targetNativeText}`;
    const cachedUrl = ttsCache.get(cacheKey);
    if (cachedUrl) {
      playUrl(cachedUrl, 'native');
      return;
    }

    setLoadingNative(true);
    try {
      const res = await authFetch('/api/coach/tts', {
        method: 'POST',
        body: JSON.stringify({
          text: targetNativeText.slice(0, 750),
          voice: coachVoice,
          style: 'Clear, friendly, natural American English pronunciation model',
        }),
      });
      const data = (await res.json()) as {
        audioBase64?: string;
        mimeType?: string;
        error?: string;
      };
      if (!res.ok || !data.audioBase64) {
        throw new Error(data.error || 'Could not synthesize native model audio.');
      }
      const objectUrl = wavBase64ToObjectUrl(data.audioBase64, data.mimeType || 'audio/wav');
      if (ttsCache.size >= TTS_CACHE_MAX) {
        const oldestKey = ttsCache.keys().next().value;
        if (oldestKey) {
          const oldUrl = ttsCache.get(oldestKey);
          if (oldUrl) URL.revokeObjectURL(oldUrl);
          ttsCache.delete(oldestKey);
        }
      }
      ttsCache.set(cacheKey, objectUrl);
      playUrl(objectUrl, 'native');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to play native audio right now.');
    } finally {
      setLoadingNative(false);
    }
  }

  function toggleRate() {
    const next: 1 | 0.85 = playbackRate === 1 ? 0.85 : 1;
    setPlaybackRate(next);
    if (audioRef.current) {
      audioRef.current.playbackRate = next;
    }
  }

  return (
    <div
      className={`rounded-xl border border-slate-800 bg-[#080d20] ${
        compact ? 'p-2.5 space-y-2' : 'p-3.5 sm:p-4 space-y-2.5'
      }`}
    >
      {!compact && (
        <div className="space-y-1 text-xs">
          {studentText && (
            <p className="text-slate-300">
              <span className="text-slate-500 font-medium">You said: </span>
              &ldquo;{studentText}&rdquo;
            </p>
          )}
          {nativeText && nativeText !== studentText && (
            <p className="text-emerald-300 font-medium">
              <span className="text-emerald-400/80">Native phrasing: </span>
              &ldquo;{nativeText}&rdquo;
            </p>
          )}
          {pronunciationTip && (
            <p className="text-[11px] text-violet-300/95">{pronunciationTip}</p>
          )}
        </div>
      )}

      <div className="flex flex-wrap items-center gap-2">
        {studentAudioUrl && (
          <button
            type="button"
            onClick={handlePlayStudent}
            className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg border text-xs font-semibold transition-colors ${
              activeTrack === 'student'
                ? 'border-violet-400 bg-violet-500/25 text-white'
                : 'border-violet-500/40 bg-violet-500/10 hover:bg-violet-500/20 text-violet-200'
            }`}
          >
            {activeTrack === 'student' ? (
              <Square className="w-3 h-3 fill-current" />
            ) : (
              <Mic className="w-3.5 h-3.5" />
            )}
            <span>{activeTrack === 'student' ? 'Stop Your Voice' : 'Play Your Voice'}</span>
          </button>
        )}

        {targetNativeText && (
          <button
            type="button"
            onClick={() => void handlePlayNative()}
            disabled={loadingNative}
            className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg border text-xs font-semibold transition-colors disabled:opacity-50 ${
              activeTrack === 'native'
                ? 'border-sky-400 bg-sky-500/25 text-white'
                : 'border-sky-500/40 bg-sky-500/10 hover:bg-sky-500/20 text-sky-200'
            }`}
          >
            {loadingNative ? (
              <Loader2 className="w-3.5 h-3.5 animate-spin" />
            ) : activeTrack === 'native' ? (
              <Square className="w-3 h-3 fill-current" />
            ) : (
              <Volume2 className="w-3.5 h-3.5" />
            )}
            <span>{activeTrack === 'native' ? 'Stop Native Audio' : `Play ${coachLabel}`}</span>
          </button>
        )}

        <button
          type="button"
          onClick={toggleRate}
          title="Switch between normal speed and 0.85x slow study speed"
          className="inline-flex items-center gap-1 px-2 py-1.5 rounded-lg border border-slate-700 bg-slate-900/80 hover:border-slate-500 text-[11px] font-mono text-slate-300 tabular-nums"
        >
          <Gauge className="w-3 h-3 text-slate-400" />
          {playbackRate === 1 ? '1.0x' : '0.85x'}
        </button>
      </div>

      {error && <p className="text-[11px] text-rose-300">{error}</p>}
    </div>
  );
}
