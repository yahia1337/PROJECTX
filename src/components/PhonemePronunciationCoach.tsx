import { useEffect, useRef, useState } from 'react';
import {
  AlertCircle,
  CheckCircle2,
  Headphones,
  Loader2,
  Mic,
  MicOff,
  Sparkles,
  Volume2,
  X,
} from 'lucide-react';
import { useAuth } from './AuthContext';
import { authFetch } from '../lib/authFetch';
import { logAiUsage } from '../lib/aiUsage';

export interface PhonemeWordAnalysis {
  word: string;
  ipa: string;
  targetPhoneme?: string;
  accuracyScore: number;
  status: 'native' | 'acceptable' | 'needs_work';
  advice?: string;
  tonguePositionTip?: string;
}

export interface PronunciationAnalysisResult {
  overallScore: number;
  primaryAccentTrait: string;
  analyzedFromAudio?: boolean;
  heardTranscript?: string;
  phonemes: PhonemeWordAnalysis[];
  targetedExercise: {
    title: string;
    contrastPhonemes: string;
    minimalPairs: Array<{
      word1: string;
      word2: string;
      ipa1?: string;
      ipa2?: string;
    }>;
    modelAudioText: string;
  };
}

interface PhonemePronunciationCoachProps {
  initialPhrase?: string;
  onClose?: () => void;
  embedded?: boolean;
}

const PRESET_DRILLS = [
  {
    label: '/θ/ vs /s/ Dental Contrast',
    text: 'Three thousand thoughtful thinkers thought through the theoretical question.',
    target: '/θ/',
  },
  {
    label: '/v/ vs /w/ Bilabial Contrast',
    text: 'Very well, we will visit the village winery on Wednesday.',
    target: '/v/',
  },
  {
    label: '/r/ vs /l/ Liquid Articulation',
    text: 'A really reliable railway library operates across rural regions.',
    target: '/r/',
  },
  {
    label: '/iː/ vs /ɪ/ Vowel Length',
    text: 'These six sleek ships reach the green beach each season.',
    target: '/iː/',
  },
  {
    label: 'Academic Word Stress',
    text: 'Particularly significant methodology demonstrates comprehensive analysis.',
    target: 'ˈstress',
  },
];

const COMMON_PHONEMES = [
  {
    symbol: '/θ/',
    name: 'Voiceless Dental Fricative',
    examples: 'think · healthy · breath',
    tip: 'Place the tip of your tongue lightly between your upper and lower front teeth. Blow air through gently without voicing.',
  },
  {
    symbol: '/ð/',
    name: 'Voiced Dental Fricative',
    examples: 'this · mother · breathe',
    tip: 'Same tongue position as /θ/ between teeth, but vibrate your vocal cords while releasing the breath.',
  },
  {
    symbol: '/v/',
    name: 'Voiced Labiodental Fricative',
    examples: 'very · review · leave',
    tip: 'Touch your top front teeth to your bottom lip. Vibrate your vocal cords—do not close both lips as in /w/.',
  },
  {
    symbol: '/w/',
    name: 'Voiced Labiovelar Approximant',
    examples: 'water · always · quick',
    tip: 'Round both lips into an "oo" shape without touching teeth, then open smoothly into the following vowel.',
  },
  {
    symbol: '/iː/',
    name: 'Close Front Unrounded Long Vowel',
    examples: 'sheep · reach · unique',
    tip: 'Spread lips wide into a smile. Hold the vowel sound longer and tense the tongue muscle high in the mouth.',
  },
  {
    symbol: '/ɪ/',
    name: 'Near-Close Near-Front Short Vowel',
    examples: 'ship · rich · quick',
    tip: 'Relax your lips and tongue. The sound is short, relaxed, and slightly lower in the mouth than /iː/.',
  },
];

export function PhonemePronunciationCoach({
  initialPhrase = 'Three thousand thoughtful thinkers thought through the theoretical question.',
  onClose,
  embedded = false,
}: PhonemePronunciationCoachProps) {
  const { user, profile } = useAuth();
  const [inputText, setInputText] = useState<string>(initialPhrase);
  const [analyzing, setAnalyzing] = useState<boolean>(false);
  const [result, setResult] = useState<PronunciationAnalysisResult | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [playingWord, setPlayingWord] = useState<string | null>(null);
  const [activePhonemeCard, setActivePhonemeCard] = useState<number>(0);
  const [recording, setRecording] = useState<boolean>(false);
  const [recordedClip, setRecordedClip] = useState<{
    base64: string;
    mimeType: string;
    targetPhrase: string;
  } | null>(null);

  const mediaRecorderRef = useRef<MediaRecorder | null>(null);
  const recordTimeoutRef = useRef<number | null>(null);

  useEffect(() => {
    return () => {
      if (recordTimeoutRef.current !== null) {
        window.clearTimeout(recordTimeoutRef.current);
      }
      if (mediaRecorderRef.current && mediaRecorderRef.current.state === 'recording') {
        try {
          mediaRecorderRef.current.stop();
        } catch {
          // ignore
        }
      }
    };
  }, []);

  async function handleSpeakText(text: string, id: string) {
    if (playingWord) return;
    setPlayingWord(id);
    try {
      const res = await authFetch('/api/coach/tts', {
        method: 'POST',
        body: JSON.stringify({
          text,
          voice: 'Kore',
          style: 'Clear, articulate, British Received Pronunciation phonetics model pace',
        }),
      });
      const data = (await res.json()) as { audioBase64?: string; mimeType?: string };
      if (res.ok && data.audioBase64) {
        if (user?.uid) {
          void logAiUsage('coach_tts', 'gemini-3.8-flash-lite-tts', Math.ceil(text.length / 4));
        }
        const audio = new Audio(`data:${data.mimeType || 'audio/wav'};base64,${data.audioBase64}`);
        audio.onended = () => setPlayingWord(null);
        audio.onerror = () => setPlayingWord(null);
        await audio.play();
        return;
      }
    } catch {
      // Fallback to browser speech synthesis
    }

    if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
      window.speechSynthesis.cancel();
      const u = new SpeechSynthesisUtterance(text);
      u.lang = 'en-GB';
      u.rate = 0.88;
      u.onend = () => setPlayingWord(null);
      u.onerror = () => setPlayingWord(null);
      window.speechSynthesis.speak(u);
    } else {
      setPlayingWord(null);
    }
  }

  async function handleAnalyze(
    textToAnalyze: string,
    audioPayload?: { base64: string; mimeType: string } | null
  ) {
    const clean = textToAnalyze.trim();
    const activeAudio =
      audioPayload !== undefined
        ? audioPayload
        : recordedClip && recordedClip.targetPhrase === clean
          ? { base64: recordedClip.base64, mimeType: recordedClip.mimeType }
          : null;

    if ((!clean && !activeAudio) || analyzing) return;
    setAnalyzing(true);
    setErrorMsg(null);
    try {
      const res = await authFetch('/api/coach/pronunciation-analysis', {
        method: 'POST',
        body: JSON.stringify({
          text: clean,
          targetText: clean,
          ...(activeAudio
            ? {
                audioBase64: activeAudio.base64,
                audioMimeType: activeAudio.mimeType,
              }
            : {}),
          cefrLevel: profile?.cefrLevel || 'B2',
        }),
      });
      const data = (await res.json().catch(() => ({}))) as PronunciationAnalysisResult & {
        usage?: { model?: string; estimatedTokens?: number };
        error?: string;
      };
      if (!res.ok || typeof data.overallScore !== 'number') {
        throw new Error(data.error || 'Pronunciation analysis could not be completed.');
      }
      if (user?.uid) {
        void logAiUsage(
          'ielts_speaking',
          data.usage?.model || 'gemini-3.5-flash-lite',
          data.usage?.estimatedTokens || 320
        );
      }
      if (data.heardTranscript && !clean) {
        setInputText(data.heardTranscript);
      }
      setResult(data);
    } catch (err) {
      setErrorMsg(
        err instanceof Error ? err.message : 'Unable to analyze pronunciation right now.'
      );
    } finally {
      setAnalyzing(false);
    }
  }

  async function handleRecordMicrophone() {
    if (recording) {
      if (recordTimeoutRef.current !== null) {
        window.clearTimeout(recordTimeoutRef.current);
        recordTimeoutRef.current = null;
      }
      if (mediaRecorderRef.current && mediaRecorderRef.current.state === 'recording') {
        mediaRecorderRef.current.stop();
      }
      setRecording(false);
      return;
    }

    setErrorMsg(null);
    const targetPhraseSnapshot = inputText.trim();
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      const recorder = new MediaRecorder(stream);
      mediaRecorderRef.current = recorder;
      const chunks: Blob[] = [];

      recorder.ondataavailable = (e) => {
        if (e.data.size > 0) chunks.push(e.data);
      };

      recorder.onstop = async () => {
        if (recordTimeoutRef.current !== null) {
          window.clearTimeout(recordTimeoutRef.current);
          recordTimeoutRef.current = null;
        }
        stream.getTracks().forEach((t) => t.stop());
        mediaRecorderRef.current = null;
        const mimeType = (recorder.mimeType || 'audio/webm').split(';')[0] || 'audio/webm';
        const blob = new Blob(chunks, { type: mimeType });
        if (blob.size < 600) {
          setErrorMsg('No clear speech captured. Speak closer to the microphone and try again.');
          return;
        }
        try {
          const base64 = await new Promise<string>((resolve, reject) => {
            const reader = new FileReader();
            reader.onloadend = () => {
              const str = String(reader.result || '');
              const idx = str.indexOf(',');
              resolve(idx > -1 ? str.slice(idx + 1) : str);
            };
            reader.onerror = () => reject(new Error('Audio encoding failed.'));
            reader.readAsDataURL(blob);
          });
          setRecordedClip({
            base64,
            mimeType,
            targetPhrase: targetPhraseSnapshot,
          });
          await handleAnalyze(targetPhraseSnapshot, { base64, mimeType });
        } catch (err) {
          setErrorMsg(err instanceof Error ? err.message : 'Acoustic analysis failed.');
        }
      };

      recorder.start();
      setRecording(true);
      recordTimeoutRef.current = window.setTimeout(() => {
        if (recorder.state === 'recording') {
          recorder.stop();
          setRecording(false);
        }
      }, 9000);
    } catch {
      setErrorMsg('Microphone access is required to analyze spoken pronunciation.');
      setRecording(false);
    }
  }

  const containerClasses = embedded
    ? 'space-y-5'
    : 'fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-black/80 p-2 sm:p-4 backdrop-blur-sm overflow-y-auto';

  const innerClasses = embedded
    ? 'rounded-2xl border border-slate-800/90 bg-[#0b1026]/95 p-4 sm:p-6 space-y-5 sm:space-y-6'
    : 'w-full max-w-4xl max-h-[92dvh] overflow-y-auto rounded-2xl border border-slate-700 bg-[#0b1026] p-4 sm:p-6 space-y-5 sm:space-y-6 shadow-2xl safe-pb';

  return (
    <div className={containerClasses}>
      <div className={innerClasses}>
        {/* Header */}
        <div className="flex flex-wrap items-start justify-between gap-4 border-b border-slate-800 pb-4">
          <div>
            <div className="flex items-center gap-2 text-xs font-mono text-sky-300">
              <Headphones className="h-4 w-4 shrink-0" />
              <span>Fluentra Phonetics Lab</span>
              <span className="hidden sm:inline">·</span>
              <span className="hidden sm:inline">IPA Articulation & Accent Coach</span>
            </div>
            <h2 className="mt-1 text-lg sm:text-xl font-semibold tracking-tight text-white">
              Instant Phoneme & Accent Coach
            </h2>
            <p className="mt-0.5 text-xs text-slate-400">
              Inspect word-level IPA stress markers, contrast tricky consonant pairs, and receive targeted mouth-position coaching.
            </p>
          </div>

          <div className="flex items-center gap-2">
            {onClose && (
              <button
                type="button"
                onClick={onClose}
                className="rounded-lg border border-slate-700 bg-[#080d20] p-2 min-w-[40px] min-h-[40px] flex items-center justify-center text-slate-400 hover:text-white"
                aria-label="Close pronunciation coach"
              >
                <X className="h-4 w-4" />
              </button>
            )}
          </div>
        </div>

        {/* Preset Sentences */}
        <div className="space-y-2">
          <p className="text-xs font-semibold uppercase tracking-wider text-slate-300">
            Recommended Articulation Challenges
          </p>
          <div className="flex items-center gap-2 overflow-x-auto no-scrollbar pb-1 sm:flex-wrap">
            {PRESET_DRILLS.map((d) => (
              <button
                key={d.label}
                type="button"
                onClick={() => {
                  setRecordedClip(null);
                  setInputText(d.text);
                  void handleAnalyze(d.text, null);
                }}
                className={`rounded-lg border px-3 py-1.5 text-xs font-medium whitespace-nowrap transition ${
                  inputText === d.text
                    ? 'border-violet-500 bg-violet-600/20 text-white'
                    : 'border-slate-800 bg-[#080d20] text-slate-300 hover:border-slate-700 hover:text-white'
                }`}
              >
                {d.label}
              </button>
            ))}
          </div>
        </div>

        {/* Input Bar */}
        <div className="rounded-xl border border-slate-800 bg-[#080d20] p-4 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <label className="block text-xs font-medium text-slate-300">
              Phrase or Word to Analyze
            </label>
            {recordedClip && recordedClip.targetPhrase === inputText.trim() && (
              <span className="inline-flex items-center gap-1 rounded-md border border-emerald-500/40 bg-emerald-500/10 px-2 py-0.5 text-[11px] font-medium text-emerald-300">
                <CheckCircle2 className="h-3 w-3" />
                Voice waveform captured · ready for acoustic scoring
              </span>
            )}
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <input
              type="text"
              value={inputText}
              onChange={(e) => {
                setInputText(e.target.value);
                setRecordedClip(null);
              }}
              placeholder="Type any word or phrase (e.g. 'Three thousand thinkers')..."
              className="min-w-0 flex-1 rounded-xl border border-slate-700 bg-[#060918] px-3.5 py-2.5 text-sm text-white placeholder-slate-500 focus:border-violet-500 focus:outline-none"
            />
            <button
              type="button"
              onClick={handleRecordMicrophone}
              className={`inline-flex items-center gap-1.5 rounded-xl border px-3.5 py-2.5 text-xs font-medium whitespace-nowrap transition ${
                recording
                  ? 'border-rose-500 bg-rose-500/20 text-rose-200 animate-pulse'
                  : 'border-slate-700 bg-[#060918] text-slate-300 hover:text-white'
              }`}
            >
              {recording ? <MicOff className="h-4 w-4" /> : <Mic className="h-4 w-4 text-sky-300" />}
              {recording ? 'Stop & Analyze' : 'Record Voice'}
            </button>
            <button
              type="button"
              onClick={() => void handleSpeakText(inputText, 'main_model')}
              disabled={!inputText.trim() || playingWord === 'main_model'}
              className="inline-flex items-center gap-1.5 rounded-xl border border-slate-700 bg-[#060918] px-3.5 py-2.5 text-xs font-medium text-slate-300 hover:text-white whitespace-nowrap"
            >
              <Volume2 className="h-4 w-4 text-amber-300" />
              Listen Native
            </button>
            <button
              type="button"
              onClick={() => void handleAnalyze(inputText)}
              disabled={analyzing || (!inputText.trim() && !recordedClip)}
              className="inline-flex items-center gap-1.5 rounded-xl bg-violet-600 px-4 py-2.5 text-xs font-semibold text-white hover:bg-violet-500 whitespace-nowrap disabled:opacity-50"
            >
              {analyzing ? <Loader2 className="h-4 w-4 animate-spin" /> : <Sparkles className="h-4 w-4" />}
              {analyzing ? 'Analyzing IPA...' : 'Analyze Phonemes'}
            </button>
          </div>
          <p className="text-[11px] text-slate-400">
            Click <span className="text-sky-300 font-medium">Record Voice</span> and speak the phrase aloud to measure real phoneme articulation, consonant endings, and word stress from your audio waveform.
          </p>
        </div>

        {errorMsg && (
          <div className="flex items-start gap-2.5 rounded-xl border border-rose-500/40 bg-rose-500/10 p-3.5 text-sm text-rose-200">
            <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-rose-300" />
            <span>{errorMsg}</span>
          </div>
        )}

        {/* Results Deck */}
        {result && (
          <div className="space-y-5 rounded-2xl border border-emerald-500/35 bg-[#080d20] p-5">
            {/* Top metrics */}
            <div className="flex flex-wrap items-center justify-between gap-4 border-b border-slate-800 pb-4">
              <div>
                <div className="flex flex-wrap items-center gap-2">
                  <p className="text-xs font-mono text-emerald-300">Phonemic Analysis Complete</p>
                  <span
                    className={`rounded-md border px-2 py-0.5 text-[10px] font-semibold uppercase tracking-wide ${
                      result.analyzedFromAudio
                        ? 'border-emerald-500/40 bg-emerald-500/15 text-emerald-300'
                        : 'border-amber-500/40 bg-amber-500/10 text-amber-300'
                    }`}
                  >
                    {result.analyzedFromAudio ? 'Audio Waveform Verified' : 'Script Phonetics Preview'}
                  </span>
                </div>
                <p className="mt-1 text-sm text-slate-300">
                  Detected trait: <span className="font-semibold text-white">{result.primaryAccentTrait}</span>
                </p>
                {result.analyzedFromAudio && result.heardTranscript && (
                  <p className="mt-1 text-xs text-slate-400">
                    Heard speech: <span className="italic text-slate-200">"{result.heardTranscript}"</span>
                  </p>
                )}
              </div>

              <div className="flex items-center gap-3">
                <div className="rounded-xl border border-emerald-500/40 bg-emerald-500/10 px-4 py-2 text-center">
                  <p className="text-[11px] uppercase tracking-wider text-emerald-300">Phoneme Score</p>
                  <p className="font-mono text-2xl font-bold text-white tabular-nums">
                    {result.overallScore}%
                  </p>
                </div>
              </div>
            </div>

            {/* Word-by-Word IPA Cards */}
            <div className="space-y-2">
              <div className="flex items-center justify-between">
                <p className="text-xs font-semibold uppercase tracking-wider text-slate-300">
                  Word-by-Word Phonemic & Stress Breakdown
                </p>
                <span className="text-[11px] text-slate-400">Click any card to hear native audio</span>
              </div>

              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
                {result.phonemes.map((p, idx) => (
                  <button
                    key={idx}
                    type="button"
                    onClick={() => void handleSpeakText(p.word, `w_${idx}`)}
                    className={`rounded-xl border p-3.5 text-left transition ${
                      p.status === 'native'
                        ? 'border-emerald-500/40 bg-emerald-500/5 hover:border-emerald-500'
                        : p.status === 'acceptable'
                          ? 'border-amber-500/40 bg-amber-500/5 hover:border-amber-500'
                          : 'border-rose-500/40 bg-rose-500/5 hover:border-rose-500'
                    }`}
                  >
                    <div className="flex items-center justify-between">
                      <span className="font-semibold text-white">{p.word}</span>
                      <span className="font-mono text-xs text-sky-300 tabular-nums">{p.ipa}</span>
                    </div>

                    <div className="mt-2 flex items-center justify-between text-xs">
                      <span
                        className={`font-mono tabular-nums ${
                          p.status === 'native'
                            ? 'text-emerald-300'
                            : p.status === 'acceptable'
                              ? 'text-amber-300'
                              : 'text-rose-300'
                        }`}
                      >
                        {p.accuracyScore}% accuracy
                      </span>
                      {playingWord === `w_${idx}` ? (
                        <Loader2 className="h-3.5 w-3.5 animate-spin text-amber-300" />
                      ) : (
                        <Volume2 className="h-3.5 w-3.5 text-slate-400 hover:text-white" />
                      )}
                    </div>

                    {p.advice && <p className="mt-2 text-xs text-slate-300">{p.advice}</p>}
                    {p.tonguePositionTip && (
                      <p className="mt-1 text-[11px] italic text-sky-300/90">
                        Tip: {p.tonguePositionTip}
                      </p>
                    )}
                  </button>
                ))}
              </div>
            </div>

            {/* Targeted Minimal Pair Drill */}
            {result.targetedExercise && (
              <div className="rounded-xl border border-violet-500/40 bg-[#060918] p-4 space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-800 pb-2">
                  <div className="flex items-center gap-2">
                    <Sparkles className="h-4 w-4 text-violet-400" />
                    <p className="text-xs font-semibold uppercase tracking-wider text-violet-300">
                      Targeted Minimal-Pair Contrast: {result.targetedExercise.contrastPhonemes}
                    </p>
                  </div>
                  <p className="text-xs text-slate-400">{result.targetedExercise.title}</p>
                </div>

                <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2 lg:grid-cols-3">
                  {result.targetedExercise.minimalPairs.map((pair, pIdx) => (
                    <div
                      key={pIdx}
                      className="rounded-lg border border-slate-800 bg-[#0b1026] p-3 flex items-center justify-between gap-2"
                    >
                      <button
                        type="button"
                        onClick={() => void handleSpeakText(pair.word1, `mp1_${pIdx}`)}
                        className="flex-1 text-left hover:text-violet-300 transition"
                      >
                        <p className="text-xs font-semibold text-white">{pair.word1}</p>
                        {pair.ipa1 && <p className="font-mono text-[11px] text-slate-400">{pair.ipa1}</p>}
                      </button>

                      <span className="text-xs text-slate-600 font-mono">vs</span>

                      <button
                        type="button"
                        onClick={() => void handleSpeakText(pair.word2, `mp2_${pIdx}`)}
                        className="flex-1 text-right hover:text-sky-300 transition"
                      >
                        <p className="text-xs font-semibold text-white">{pair.word2}</p>
                        {pair.ipa2 && <p className="font-mono text-[11px] text-slate-400">{pair.ipa2}</p>}
                      </button>
                    </div>
                  ))}
                </div>
              </div>
            )}
          </div>
        )}

        {/* Interactive IPA Articulation Reference Deck */}
        <div className="space-y-3">
          <p className="text-xs font-semibold uppercase tracking-wider text-slate-300">
            Interactive Articulation Reference Guide
          </p>
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
            {COMMON_PHONEMES.map((ph, idx) => {
              const active = activePhonemeCard === idx;
              return (
                <div
                  key={ph.symbol}
                  onClick={() => setActivePhonemeCard(idx)}
                  className={`cursor-pointer rounded-xl border p-4 transition ${
                    active
                      ? 'border-violet-500 bg-violet-600/10'
                      : 'border-slate-800 bg-[#080d20] hover:border-slate-700'
                  }`}
                >
                  <div className="flex items-center justify-between">
                    <span className="font-mono text-lg font-bold text-violet-300">{ph.symbol}</span>
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        void handleSpeakText(ph.examples.split(' · ')[0], `ph_${idx}`);
                      }}
                      className="rounded-md border border-slate-700 p-1 text-slate-300 hover:text-white"
                      title="Hear sound in context"
                    >
                      <Volume2 className="h-3.5 w-3.5 text-amber-300" />
                    </button>
                  </div>
                  <p className="mt-1 text-xs font-medium text-white">{ph.name}</p>
                  <p className="mt-0.5 text-xs text-slate-400">Examples: {ph.examples}</p>
                  <p className="mt-2 text-xs leading-relaxed text-slate-300">{ph.tip}</p>
                </div>
              );
            })}
          </div>
        </div>
      </div>
    </div>
  );
}
