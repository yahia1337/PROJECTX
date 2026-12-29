import { useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowRight,
  Award,
  BookMarked,
  BookOpen,
  CheckCircle2,
  ClipboardCheck,
  List,
  MessageSquareQuote,
  Mic,
  MicOff,
  PenLine,
  RotateCcw,
  Search,
  ShieldAlert,
  Square,
  Trash2,
  Volume2,
  X,
  XCircle,
} from 'lucide-react';
import { authFetch } from '../../lib/authFetch';
import { PaginationBar } from '../PaginationBar';
import { CEFR_LEVELS, type CefrLevel } from '../../types/fluentra';
import {
  READING_LEVEL_COUNTS,
  TOTAL_READING_PASSAGES,
  loadAllReadingPassages,
  loadReadingPassagesByLevel,
  type ReadingPassage,
  type ReadingTopicCategory,
} from '../../data/reading';

export type { ReadingPassage };

const TOPIC_CATEGORIES: ReadingTopicCategory[] = [
  'Daily Life & Routines',
  'Travel & Cultures',
  'Education & Careers',
  'Technology & AI',
  'Health & Lifestyle',
  'Psychology & Human Behavior',
  'Business & Communication',
  'Science & Discoveries',
  'Society & Current Challenges',
  'Personal Stories & Experiences',
  'Nature & Environment',
  'Critical Thinking & Opinions',
];

const OPTION_LABELS = ['A', 'B', 'C', 'D'] as const;
const PASSAGES_PER_PAGE = 6;
const SUMMARY_STORAGE_PREFIX = 'fluentra_reading_summary_';

type StudyTab = 'read' | 'quiz' | 'vocab' | 'expressions' | 'summary';

export interface PronunciationFeedbackResult {
  accuracyScore: number;
  fluencyScore: number;
  mispronouncedWords: Array<{
    word: string;
    phoneticTip: string;
    correction: string;
  }>;
  encouragement: string;
}

interface ReadingPronunciationLabProps {
  onBack?: () => void;
}

function getSupportedAudioMimeType(): string {
  if (typeof MediaRecorder === 'undefined') return '';
  const candidates = ['audio/webm;codecs=opus', 'audio/webm', 'audio/mp4', 'audio/ogg'];
  for (const mime of candidates) {
    if (MediaRecorder.isTypeSupported?.(mime)) return mime;
  }
  return '';
}

function blobToBase64(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onloadend = () => {
      const result = typeof reader.result === 'string' ? reader.result : '';
      const base64 = result.includes(',') ? result.split(',')[1] : '';
      if (!base64) reject(new Error('Could not encode audio recording.'));
      else resolve(base64);
    };
    reader.onerror = () => reject(new Error('Could not read recorded audio.'));
    reader.readAsDataURL(blob);
  });
}

function countWords(text: string): number {
  const trimmed = text.trim();
  if (!trimmed) return 0;
  return trimmed.split(/\s+/).filter(Boolean).length;
}

function readSavedSummary(passageId: string): string {
  try {
    return window.localStorage.getItem(`${SUMMARY_STORAGE_PREFIX}${passageId}`) ?? '';
  } catch {
    return '';
  }
}

function writeSavedSummary(passageId: string, value: string): void {
  try {
    const key = `${SUMMARY_STORAGE_PREFIX}${passageId}`;
    if (!value.trim()) window.localStorage.removeItem(key);
    else window.localStorage.setItem(key, value);
  } catch {
    // Ignore storage quota or privacy-mode errors.
  }
}

export function ReadingPronunciationLab({ onBack }: ReadingPronunciationLabProps) {
  const [selectedLevel, setSelectedLevel] = useState<CefrLevel | 'ALL'>('A1');
  const [selectedCategory, setSelectedCategory] = useState<ReadingTopicCategory | 'ALL'>('ALL');
  const [searchQuery, setSearchQuery] = useState('');
  const [passagePage, setPassagePage] = useState(1);

  const [loadedPassages, setLoadedPassages] = useState<ReadingPassage[]>([]);
  const [libraryLoading, setLibraryLoading] = useState(true);
  const [libraryError, setLibraryError] = useState('');

  const [activePassage, setActivePassage] = useState<ReadingPassage | null>(null);
  const [mobilePane, setMobilePane] = useState<'reader' | 'library'>('reader');
  const [studyTab, setStudyTab] = useState<StudyTab>('read');

  // Quiz state
  const [quizAnswers, setQuizAnswers] = useState<Record<number, number>>({});
  const [quizSubmitted, setQuizSubmitted] = useState(false);

  // Summary state
  const [summaryDraft, setSummaryDraft] = useState('');
  const [summarySavedAt, setSummarySavedAt] = useState<string | null>(null);

  // Recording & pronunciation state
  const [isRecording, setIsRecording] = useState(false);
  const [transcript, setTranscript] = useState('');
  const [analyzing, setAnalyzing] = useState(false);
  const [elapsedSec, setElapsedSec] = useState(0);
  const [lastRecording, setLastRecording] = useState<{ blob: Blob; mimeType: string } | null>(null);
  const [feedback, setFeedback] = useState<PronunciationFeedbackResult | null>(null);
  const [error, setError] = useState('');
  const [audioPlaybackUrl, setAudioPlaybackUrl] = useState<string | null>(null);
  const [isPlayingAudio, setIsPlayingAudio] = useState(false);

  const mediaRecorderRef = useRef<MediaRecorder | null>(null);
  const audioChunksRef = useRef<Blob[]>([]);
  const analyzeAbortRef = useRef<AbortController | null>(null);
  const cancelledByUserRef = useRef(false);

  // Lazy-load passages for the selected level (or all 250)
  useEffect(() => {
    let active = true;
    setLibraryLoading(true);
    setLibraryError('');

    const loader =
      selectedLevel === 'ALL'
        ? loadAllReadingPassages()
        : loadReadingPassagesByLevel(selectedLevel);

    loader
      .then((items) => {
        if (!active) return;
        setLoadedPassages(items);
        setActivePassage((prev) => {
          if (prev && items.some((p) => p.id === prev.id)) return prev;
          return items[0] ?? null;
        });
      })
      .catch(() => {
        if (!active) return;
        setLibraryError('Could not load reading passages. Please try selecting the level again.');
      })
      .finally(() => {
        if (active) setLibraryLoading(false);
      });

    return () => {
      active = false;
    };
  }, [selectedLevel]);

  const filteredPassages = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return loadedPassages.filter((p) => {
      if (selectedCategory !== 'ALL' && p.category !== selectedCategory) return false;
      if (!q) return true;
      return (
        p.title.toLowerCase().includes(q) ||
        p.category.toLowerCase().includes(q) ||
        p.focusKeywords.some((k) => k.toLowerCase().includes(q))
      );
    });
  }, [loadedPassages, selectedCategory, searchQuery]);

  const totalPassagePages = Math.max(1, Math.ceil(filteredPassages.length / PASSAGES_PER_PAGE));
  const safePassagePage = Math.min(passagePage, totalPassagePages);
  const pagedPassages = useMemo(() => {
    const start = (safePassagePage - 1) * PASSAGES_PER_PAGE;
    return filteredPassages.slice(start, start + PASSAGES_PER_PAGE);
  }, [filteredPassages, safePassagePage]);

  useEffect(() => {
    setPassagePage(1);
  }, [selectedLevel, selectedCategory, searchQuery]);

  // Restore saved summary draft when active passage changes
  useEffect(() => {
    if (!activePassage) return;
    setSummaryDraft(readSavedSummary(activePassage.id));
    setSummarySavedAt(null);
    setQuizAnswers({});
    setQuizSubmitted(false);
  }, [activePassage?.id]);

  // Revoke previous object URL when replaced or unmounted
  useEffect(() => {
    return () => {
      if (audioPlaybackUrl) URL.revokeObjectURL(audioPlaybackUrl);
    };
  }, [audioPlaybackUrl]);

  // Cancel any in-flight analysis request on unmount
  useEffect(() => {
    return () => {
      analyzeAbortRef.current?.abort();
    };
  }, []);

  // Track elapsed seconds while analyzing so progress is always visible
  useEffect(() => {
    if (!analyzing) {
      setElapsedSec(0);
      return;
    }
    const id = window.setInterval(() => {
      setElapsedSec((prev) => prev + 1);
    }, 1000);
    return () => window.clearInterval(id);
  }, [analyzing]);

  // Cancel TTS when switching passages or leaving the lab
  useEffect(() => {
    return () => {
      if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
        window.speechSynthesis.cancel();
      }
    };
  }, [activePassage?.id]);

  const stopSpeech = () => {
    if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
      window.speechSynthesis.cancel();
    }
    setIsPlayingAudio(false);
  };

  const handleListenToPassage = () => {
    if (!activePassage) return;
    if (typeof window === 'undefined' || !('speechSynthesis' in window)) {
      setError('Text-to-speech is not supported in this browser.');
      return;
    }
    if (isPlayingAudio) {
      stopSpeech();
      return;
    }
    setError('');
    window.speechSynthesis.cancel();
    const utterance = new SpeechSynthesisUtterance(activePassage.text);
    const rateByLevel: Record<CefrLevel, number> = {
      A1: 0.82,
      A2: 0.85,
      B1: 0.88,
      B2: 0.9,
      C1: 0.95,
    };
    utterance.rate = rateByLevel[activePassage.cefrLevel] ?? 0.88;
    utterance.pitch = 1.0;
    utterance.lang = 'en-US';
    utterance.onstart = () => setIsPlayingAudio(true);
    utterance.onend = () => setIsPlayingAudio(false);
    utterance.onerror = () => setIsPlayingAudio(false);
    window.speechSynthesis.speak(utterance);
  };

  const handleSpeakWord = (word: string) => {
    if (typeof window === 'undefined' || !('speechSynthesis' in window)) {
      setError('Text-to-speech is not supported in this browser.');
      return;
    }
    window.speechSynthesis.cancel();
    const u = new SpeechSynthesisUtterance(word);
    u.rate = 0.8;
    u.lang = 'en-US';
    window.speechSynthesis.speak(u);
  };

  const cancelAnalysis = () => {
    cancelledByUserRef.current = true;
    analyzeAbortRef.current?.abort();
    analyzeAbortRef.current = null;
    setAnalyzing(false);
    setError('Analysis cancelled. You can retry without re-recording.');
  };

  const handleSelectPassage = (p: ReadingPassage) => {
    stopSpeech();
    analyzeAbortRef.current?.abort();
    setAnalyzing(false);
    setActivePassage(p);
    setFeedback(null);
    setTranscript('');
    setError('');
    setLastRecording(null);
    setAudioPlaybackUrl(null);
    setStudyTab('read');
    setMobilePane('reader');
    if (typeof window !== 'undefined' && window.innerWidth < 1024) {
      window.scrollTo({ top: 0, behavior: 'smooth' });
    }
  };

  const startRecording = async () => {
    if (!activePassage) return;
    stopSpeech();
    analyzeAbortRef.current?.abort();
    setAnalyzing(false);
    setError('');
    setFeedback(null);
    setTranscript('');
    setLastRecording(null);
    audioChunksRef.current = [];

    if (!navigator.mediaDevices?.getUserMedia) {
      setError('Audio recording is not supported in this browser.');
      return;
    }

    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      const preferredMime = getSupportedAudioMimeType();
      const recorderOptions: MediaRecorderOptions = {
        ...(preferredMime ? { mimeType: preferredMime } : {}),
        audioBitsPerSecond: 32_000,
      };
      let mediaRecorder: MediaRecorder;
      try {
        mediaRecorder = new MediaRecorder(stream, recorderOptions);
      } catch {
        mediaRecorder = preferredMime
          ? new MediaRecorder(stream, { mimeType: preferredMime })
          : new MediaRecorder(stream);
      }
      const actualMime = (mediaRecorder.mimeType || preferredMime || 'audio/webm').split(';')[0];
      mediaRecorderRef.current = mediaRecorder;

      mediaRecorder.ondataavailable = (e) => {
        if (e.data.size > 0) audioChunksRef.current.push(e.data);
      };

      mediaRecorder.onstop = async () => {
        stream.getTracks().forEach((t) => t.stop());
        const blob = new Blob(audioChunksRef.current, { type: actualMime });
        if (blob.size < 400) {
          setError('Recording was too short. Please read at least a sentence aloud and try again.');
          return;
        }
        const url = URL.createObjectURL(blob);
        setAudioPlaybackUrl(url);
        setLastRecording({ blob, mimeType: actualMime });
        await analyzePronunciation(blob, actualMime);
      };

      mediaRecorder.start();
      setIsRecording(true);
    } catch {
      setError('Microphone permission is required to record your reading. Please allow access and try again.');
      setIsRecording(false);
    }
  };

  const stopRecording = () => {
    if (mediaRecorderRef.current && isRecording) {
      mediaRecorderRef.current.stop();
      setIsRecording(false);
    }
  };

  const analyzePronunciation = async (audioBlob: Blob, mimeType: string) => {
    if (!activePassage) return;
    analyzeAbortRef.current?.abort();
    cancelledByUserRef.current = false;
    const controller = new AbortController();
    analyzeAbortRef.current = controller;
    const timeoutId = window.setTimeout(() => {
      controller.abort();
    }, 24_000);

    setAnalyzing(true);
    setElapsedSec(0);
    setError('');
    try {
      const base64Audio = await blobToBase64(audioBlob);
      if (base64Audio.length > 5_000_000) {
        throw new Error(
          'This recording is a bit too long to analyze at once. Please keep your reading under about 2 minutes and try again.'
        );
      }
      if (analyzeAbortRef.current !== controller) return;
      const res = await authFetch('/api/coach/reading-pronunciation', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        signal: controller.signal,
        body: JSON.stringify({
          passageId: activePassage.id,
          passageText: activePassage.text,
          cefrLevel: activePassage.cefrLevel,
          audioBase64: base64Audio,
          audioMimeType: mimeType,
        }),
      });
      const data = (await res.json().catch(() => ({}))) as Record<string, unknown>;
      if (analyzeAbortRef.current !== controller) return;
      if (!res.ok) {
        throw new Error(typeof data.error === 'string' ? data.error : 'Failed to analyze pronunciation.');
      }
      setFeedback({
        accuracyScore: Number(data.accuracyScore ?? 0),
        fluencyScore: Number(data.fluencyScore ?? 0),
        mispronouncedWords: Array.isArray(data.mispronouncedWords)
          ? (data.mispronouncedWords as PronunciationFeedbackResult['mispronouncedWords'])
          : [],
        encouragement: String(
          data.encouragement || 'Great job reading aloud! Keep practicing to refine your rhythm and clarity.'
        ),
      });
      setTranscript(String(data.transcript || ''));
    } catch (err) {
      if (analyzeAbortRef.current !== controller) return;
      if (controller.signal.aborted) {
        setError(
          cancelledByUserRef.current
            ? 'Analysis cancelled. You can retry without re-recording.'
            : 'Analysis took too long and timed out. Tap Retry Analysis below or record a shorter section.'
        );
      } else {
        setError(err instanceof Error ? err.message : 'Pronunciation analysis error. Please try again.');
      }
    } finally {
      window.clearTimeout(timeoutId);
      if (analyzeAbortRef.current === controller) {
        analyzeAbortRef.current = null;
        setAnalyzing(false);
      }
    }
  };

  const quizScore = useMemo(() => {
    if (!activePassage) return 0;
    return activePassage.questions.reduce((acc, q, idx) => {
      return acc + (quizAnswers[idx] === q.correctIndex ? 1 : 0);
    }, 0);
  }, [activePassage, quizAnswers]);

  const answeredCount = Object.keys(quizAnswers).length;
  const summaryWordCount = countWords(summaryDraft);

  const handleSaveSummary = () => {
    if (!activePassage) return;
    writeSavedSummary(activePassage.id, summaryDraft);
    const now = new Date();
    setSummarySavedAt(now.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }));
  };

  const handleClearSummary = () => {
    if (!activePassage) return;
    setSummaryDraft('');
    writeSavedSummary(activePassage.id, '');
    setSummarySavedAt(null);
  };

  const studyTabs: Array<{ id: StudyTab; label: string; icon: typeof BookOpen }> = [
    { id: 'read', label: 'Read Aloud', icon: Mic },
    { id: 'quiz', label: 'Quiz (5)', icon: ClipboardCheck },
    { id: 'vocab', label: `Vocab (${activePassage?.vocabulary.length ?? 0})`, icon: BookMarked },
    { id: 'expressions', label: 'Expressions', icon: MessageSquareQuote },
    { id: 'summary', label: 'Summary', icon: PenLine },
  ];

  return (
    <div className="space-y-4 sm:space-y-6 max-w-6xl mx-auto">
      {/* Header */}
      <header className="rounded-2xl bg-[#0b1026] border border-slate-800/80 p-4 sm:p-6 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div className="min-w-0">
          <p className="text-xs font-medium text-sky-300 tracking-wide">
            Improve Your Reading · A1 to C1 · {TOTAL_READING_PASSAGES} Passages
          </p>
          <h2 className="font-display text-xl sm:text-2xl font-bold text-white tracking-tight mt-1">
            Read, Comprehend &amp; Fix Pronunciation
          </h2>
          <p className="text-xs sm:text-sm text-slate-400 mt-1 max-w-2xl leading-relaxed">
            50 unique CEFR-calibrated passages per level with comprehension quizzes, answer keys, vocabulary, expressions, summary tasks, and instant pronunciation coaching.
          </p>
        </div>
        {onBack && (
          <button
            type="button"
            onClick={onBack}
            className="min-h-[44px] px-4 rounded-xl bg-white/5 hover:bg-white/10 border border-slate-700 text-xs font-semibold text-slate-200 self-start sm:self-auto whitespace-nowrap"
          >
            &larr; Back to Hub
          </button>
        )}
      </header>

      {/* Scrollable CEFR Level Filter Strip */}
      <div
        role="tablist"
        aria-label="Filter passages by CEFR level"
        className="flex items-center gap-2 overflow-x-auto no-scrollbar pb-0.5 -mx-1 px-1"
      >
        <button
          type="button"
          role="tab"
          aria-selected={selectedLevel === 'ALL'}
          onClick={() => setSelectedLevel('ALL')}
          className={`min-h-[42px] px-3.5 rounded-xl border text-xs font-semibold whitespace-nowrap shrink-0 transition ${
            selectedLevel === 'ALL'
              ? 'bg-violet-600 border-violet-500 text-white'
              : 'bg-[#0b1026] border-slate-800 text-slate-300 hover:text-white'
          }`}
        >
          All ({TOTAL_READING_PASSAGES})
        </button>
        {CEFR_LEVELS.map((lvl) => (
          <button
            key={lvl.code}
            type="button"
            role="tab"
            aria-selected={selectedLevel === lvl.code}
            onClick={() => setSelectedLevel(lvl.code)}
            className={`min-h-[42px] px-3.5 rounded-xl border text-xs font-semibold whitespace-nowrap shrink-0 transition ${
              selectedLevel === lvl.code
                ? 'bg-violet-600 border-violet-500 text-white'
                : 'bg-[#0b1026] border-slate-800 text-slate-300 hover:text-white'
            }`}
          >
            {lvl.code} · {lvl.name} ({READING_LEVEL_COUNTS[lvl.code]})
          </button>
        ))}
      </div>

      {/* Mobile View Switcher */}
      <div className="lg:hidden grid grid-cols-2 gap-1 p-1 rounded-xl bg-[#0b1026] border border-slate-800">
        <button
          type="button"
          onClick={() => setMobilePane('reader')}
          className={`min-h-[44px] px-3 rounded-lg text-xs font-semibold flex items-center justify-center gap-1.5 transition-colors ${
            mobilePane === 'reader' ? 'bg-violet-600 text-white' : 'text-slate-400 active:text-white'
          }`}
        >
          <BookOpen className="w-3.5 h-3.5" />
          <span>Read &amp; Study</span>
        </button>
        <button
          type="button"
          onClick={() => setMobilePane('library')}
          className={`min-h-[44px] px-3 rounded-lg text-xs font-semibold flex items-center justify-center gap-1.5 transition-colors ${
            mobilePane === 'library' ? 'bg-violet-600 text-white' : 'text-slate-400 active:text-white'
          }`}
        >
          <List className="w-3.5 h-3.5" />
          <span>Passages ({filteredPassages.length})</span>
        </button>
      </div>

      {/* Main Grid */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
        {/* Passage Library */}
        <aside
          className={`lg:col-span-4 rounded-2xl bg-[#0b1026] border border-slate-800/80 p-3.5 sm:p-4 space-y-3 ${
            mobilePane === 'library' ? 'block' : 'hidden lg:block'
          }`}
        >
          <div className="flex items-center justify-between px-1">
            <h3 className="text-[11px] font-semibold uppercase tracking-[0.12em] text-slate-400">
              Passages ({filteredPassages.length})
            </h3>
            <span className="text-[11px] text-slate-500">Tap to open</span>
          </div>

          {/* Search & Topic Filter */}
          <div className="space-y-2">
            <div className="relative">
              <Search className="w-3.5 h-3.5 text-slate-500 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Search title or keyword..."
                aria-label="Search reading passages"
                className="w-full min-h-[40px] pl-8 pr-8 rounded-xl bg-[#060918] border border-slate-800 focus:border-violet-500 focus:outline-none text-xs text-slate-100 placeholder:text-slate-500"
              />
              {searchQuery && (
                <button
                  type="button"
                  onClick={() => setSearchQuery('')}
                  aria-label="Clear search"
                  className="w-7 h-7 flex items-center justify-center text-slate-400 hover:text-white absolute right-1.5 top-1/2 -translate-y-1/2"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              )}
            </div>

            <select
              value={selectedCategory}
              onChange={(e) => setSelectedCategory(e.target.value as ReadingTopicCategory | 'ALL')}
              aria-label="Filter passages by topic"
              className="w-full min-h-[40px] px-3 rounded-xl bg-[#060918] border border-slate-800 focus:border-violet-500 focus:outline-none text-xs text-slate-200"
            >
              <option value="ALL">All Topics (12 categories)</option>
              {TOPIC_CATEGORIES.map((cat) => (
                <option key={cat} value={cat}>
                  {cat}
                </option>
              ))}
            </select>
          </div>

          {libraryError && (
            <div className="rounded-xl bg-rose-500/15 border border-rose-500/30 p-3 text-xs text-rose-200">
              {libraryError}
            </div>
          )}

          {libraryLoading ? (
            <div className="space-y-2 py-1" aria-busy="true">
              {Array.from({ length: 5 }).map((_, i) => (
                <div
                  key={i}
                  className="h-[66px] rounded-xl bg-[#060918] border border-slate-800/70 animate-pulse"
                />
              ))}
            </div>
          ) : pagedPassages.length === 0 ? (
            <div className="rounded-xl bg-[#060918] border border-slate-800/80 p-5 text-center space-y-2">
              <p className="text-xs text-slate-400">No passages match your filter.</p>
              <button
                type="button"
                onClick={() => {
                  setSearchQuery('');
                  setSelectedCategory('ALL');
                }}
                className="min-h-[36px] px-3 rounded-lg bg-white/5 hover:bg-white/10 border border-slate-700 text-xs font-medium text-slate-200"
              >
                Reset filters
              </button>
            </div>
          ) : (
            <div className="space-y-2">
              {pagedPassages.map((p) => {
                const active = activePassage?.id === p.id;
                return (
                  <button
                    key={p.id}
                    type="button"
                    onClick={() => handleSelectPassage(p)}
                    className={`w-full min-h-[64px] text-left rtl:text-right p-3.5 rounded-xl border transition ${
                      active
                        ? 'bg-violet-600/20 border-violet-500/70 text-white'
                        : 'bg-[#060918] border-slate-800/80 text-slate-300 hover:border-slate-700 hover:bg-white/5'
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2 text-[11px]">
                      <span
                        className={`truncate ${
                          active ? 'font-bold text-violet-300' : 'font-semibold text-sky-300'
                        }`}
                      >
                        {p.cefrLevel} · {p.category}
                      </span>
                      <span className="text-slate-500 tabular-nums shrink-0">
                        {p.estimatedMinutes} min
                      </span>
                    </div>
                    <h4 className="text-sm font-semibold text-white mt-1 truncate">{p.title}</h4>
                  </button>
                );
              })}
            </div>
          )}

          <PaginationBar
            currentPage={safePassagePage}
            totalItems={filteredPassages.length}
            pageSize={PASSAGES_PER_PAGE}
            onPageChange={setPassagePage}
            itemLabel="passages"
            compact
          />
        </aside>

        {/* Active Reading Workspace */}
        <section
          className={`lg:col-span-8 space-y-4 sm:space-y-5 min-w-0 ${
            mobilePane === 'reader' ? 'block' : 'hidden lg:block'
          }`}
        >
          {!activePassage ? (
            <div className="rounded-2xl bg-[#0b1026] border border-slate-800/80 p-8 sm:p-12 text-center space-y-3">
              <div className="w-8 h-8 rounded-full border-2 border-violet-500/35 border-t-sky-400 animate-spin mx-auto" />
              <p className="text-sm text-slate-400">Loading reading library…</p>
            </div>
          ) : (
            <>
              <div className="rounded-2xl bg-[#0b1026] border border-slate-800/80 p-4 sm:p-6 space-y-4 sm:space-y-5">
                {/* Passage Header */}
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pb-4 border-b border-slate-800">
                  <div className="min-w-0">
                    <p className="text-xs font-medium text-emerald-300">
                      {activePassage.cefrLevel} · {activePassage.category} · {activePassage.wordCount} words · ~{activePassage.estimatedMinutes} min read
                    </p>
                    <h3 className="font-display text-lg sm:text-xl font-bold text-white mt-1">
                      {activePassage.title}
                    </h3>
                  </div>

                  <button
                    type="button"
                    onClick={handleListenToPassage}
                    className="min-h-[44px] px-4 rounded-xl bg-violet-600/20 hover:bg-violet-600/35 border border-violet-500/40 text-xs font-semibold text-violet-100 flex items-center justify-center gap-2 w-full sm:w-auto shrink-0"
                  >
                    {isPlayingAudio ? (
                      <>
                        <Square className="w-3.5 h-3.5 text-emerald-300 fill-current" />
                        <span>Stop Audio</span>
                      </>
                    ) : (
                      <>
                        <Volume2 className="w-4 h-4 text-violet-300" />
                        <span>Listen to Model Voice</span>
                      </>
                    )}
                  </button>
                </div>

                {/* Study Tabs */}
                <div
                  role="tablist"
                  aria-label="Passage study activities"
                  className="flex items-center gap-1.5 overflow-x-auto no-scrollbar pb-0.5 border-b border-slate-800/80"
                >
                  {studyTabs.map(({ id, label, icon: Icon }) => {
                    const active = studyTab === id;
                    return (
                      <button
                        key={id}
                        type="button"
                        role="tab"
                        aria-selected={active}
                        onClick={() => setStudyTab(id)}
                        className={`min-h-[42px] px-3.5 rounded-t-xl text-xs font-semibold whitespace-nowrap shrink-0 flex items-center gap-1.5 border-b-2 transition ${
                          active
                            ? 'text-white border-violet-500 bg-violet-600/10'
                            : 'text-slate-400 border-transparent hover:text-slate-200 hover:bg-white/5'
                        }`}
                      >
                        <Icon className="w-3.5 h-3.5" />
                        <span>{label}</span>
                      </button>
                    );
                  })}
                </div>

                {/* TAB 1: Read Aloud & Pronunciation */}
                {studyTab === 'read' && (
                  <div className="space-y-4 sm:space-y-5">
                    <div className="rounded-xl bg-[#060918] border border-slate-800 p-4 sm:p-6">
                      <p className="text-[15px] sm:text-base text-slate-100 leading-[1.85] font-sans">
                        {activePassage.text}
                      </p>
                    </div>

                    <div>
                      <p className="text-xs text-slate-400 mb-2">
                        Tap any focus word to hear isolated pronunciation:
                      </p>
                      <div className="flex flex-wrap gap-2">
                        {activePassage.focusKeywords.map((kw) => (
                          <button
                            key={kw}
                            type="button"
                            onClick={() => handleSpeakWord(kw)}
                            className="min-h-[38px] px-3 rounded-lg bg-white/5 hover:bg-white/10 border border-slate-700/80 text-xs font-medium text-slate-200 inline-flex items-center gap-1.5 transition"
                          >
                            <Volume2 className="w-3.5 h-3.5 text-sky-400" />
                            <span>{kw}</span>
                          </button>
                        ))}
                      </div>
                    </div>

                    {/* Primary Recording Control */}
                    <div className="pt-4 border-t border-slate-800 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                      <div className="text-xs text-slate-400">
                        {isRecording ? (
                          <span className="text-rose-300 font-semibold flex items-center gap-2">
                            <span className="w-2.5 h-2.5 rounded-full bg-rose-500 animate-ping" />
                            Recording… Read the passage clearly.
                          </span>
                        ) : (
                          <span>Record yourself reading aloud for instant phonetic feedback.</span>
                        )}
                      </div>

                      {!isRecording ? (
                        <button
                          type="button"
                          disabled={analyzing}
                          onClick={() => void startRecording()}
                          className="w-full sm:w-auto min-h-[48px] px-6 rounded-xl bg-violet-600 hover:bg-violet-500 disabled:opacity-50 text-white text-sm font-semibold flex items-center justify-center gap-2 transition whitespace-nowrap"
                        >
                          <Mic className="w-4 h-4 shrink-0" />
                          <span>Start Reading</span>
                        </button>
                      ) : (
                        <button
                          type="button"
                          onClick={stopRecording}
                          className="w-full sm:w-auto min-h-[48px] px-6 rounded-xl bg-rose-600 hover:bg-rose-500 text-white text-sm font-semibold flex items-center justify-center gap-2 transition whitespace-nowrap"
                        >
                          <MicOff className="w-4 h-4 shrink-0" />
                          <span>Stop &amp; Analyze</span>
                        </button>
                      )}
                    </div>

                    {error && (
                      <div className="rounded-xl bg-rose-500/15 border border-rose-500/30 p-3.5 text-xs text-rose-200 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                        <div className="flex items-center gap-2.5 min-w-0">
                          <ShieldAlert className="w-4 h-4 text-rose-400 shrink-0" />
                          <span>{error}</span>
                        </div>
                        {lastRecording && !analyzing && (
                          <button
                            type="button"
                            onClick={() =>
                              void analyzePronunciation(lastRecording.blob, lastRecording.mimeType)
                            }
                            className="min-h-[38px] px-3.5 rounded-lg bg-white/10 hover:bg-white/15 border border-rose-400/30 text-white font-semibold inline-flex items-center justify-center gap-1.5 shrink-0 whitespace-nowrap"
                          >
                            <RotateCcw className="w-3.5 h-3.5" />
                            <span>Retry Analysis</span>
                          </button>
                        )}
                      </div>
                    )}

                    {analyzing && (
                      <div className="rounded-xl bg-[#060918] border border-slate-800 p-6 sm:p-8 text-center space-y-3">
                        <div className="w-9 h-9 rounded-full border-2 border-violet-500/35 border-t-sky-400 animate-spin mx-auto" />
                        <div>
                          <p className="text-sm font-semibold text-white tabular-nums">
                            Analyzing your pronunciation… {elapsedSec > 0 ? `${elapsedSec}s` : ''}
                          </p>
                          <p className="text-xs text-slate-400 mt-1">
                            {elapsedSec >= 10
                              ? 'Still working on your audio — almost ready.'
                              : 'Checking clarity, word stress, and natural pacing.'}
                          </p>
                        </div>
                        <button
                          type="button"
                          onClick={cancelAnalysis}
                          className="min-h-[38px] px-3.5 rounded-lg bg-white/5 hover:bg-white/10 border border-slate-700 text-xs font-medium text-slate-300 hover:text-white inline-flex items-center gap-1.5"
                        >
                          <X className="w-3.5 h-3.5" />
                          <span>Cancel</span>
                        </button>
                      </div>
                    )}
                  </div>
                )}

                {/* TAB 2: Comprehension Quiz (5 Qs + Answer Key & Explanations) */}
                {studyTab === 'quiz' && (
                  <div className="space-y-4">
                    <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                      <p className="text-xs text-slate-400">
                        Answer all 5 multiple-choice questions, then check your answers for the answer key and explanations.
                      </p>
                      {quizSubmitted && (
                        <div className="inline-flex items-center gap-2 px-3 py-1.5 rounded-lg bg-emerald-500/15 border border-emerald-500/30 text-xs font-bold text-emerald-300 tabular-nums self-start sm:self-auto shrink-0">
                          <CheckCircle2 className="w-4 h-4" />
                          <span>Score: {quizScore} / {activePassage.questions.length}</span>
                        </div>
                      )}
                    </div>

                    <div className="space-y-4">
                      {activePassage.questions.map((item, qIdx) => {
                        const chosen = quizAnswers[qIdx];
                        const isCorrect = chosen === item.correctIndex;
                        return (
                          <div
                            key={qIdx}
                            className="rounded-xl bg-[#060918] border border-slate-800 p-4 space-y-3"
                          >
                            <div className="flex items-start justify-between gap-3">
                              <p className="text-sm font-semibold text-white leading-snug">
                                {qIdx + 1}. {item.question}
                              </p>
                              {quizSubmitted && (
                                <span
                                  className={`shrink-0 inline-flex items-center gap-1 text-[11px] font-bold ${
                                    isCorrect ? 'text-emerald-400' : 'text-rose-400'
                                  }`}
                                >
                                  {isCorrect ? (
                                    <>
                                      <CheckCircle2 className="w-3.5 h-3.5" />
                                      Correct
                                    </>
                                  ) : (
                                    <>
                                      <XCircle className="w-3.5 h-3.5" />
                                      Review
                                    </>
                                  )}
                                </span>
                              )}
                            </div>

                            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                              {item.options.map((opt, oIdx) => {
                                const selected = chosen === oIdx;
                                const isRightOption = oIdx === item.correctIndex;

                                let classes =
                                  'bg-[#0b1026] border-slate-800 text-slate-300 hover:border-slate-600 hover:text-white';
                                if (quizSubmitted) {
                                  if (isRightOption) {
                                    classes =
                                      'bg-emerald-500/15 border-emerald-500/60 text-emerald-100';
                                  } else if (selected && !isRightOption) {
                                    classes =
                                      'bg-rose-500/15 border-rose-500/60 text-rose-100';
                                  } else {
                                    classes = 'bg-[#0b1026] border-slate-800/70 text-slate-500';
                                  }
                                } else if (selected) {
                                  classes =
                                    'bg-violet-600/20 border-violet-500 text-white';
                                }

                                return (
                                  <button
                                    key={oIdx}
                                    type="button"
                                    disabled={quizSubmitted}
                                    onClick={() =>
                                      setQuizAnswers((prev) => ({ ...prev, [qIdx]: oIdx }))
                                    }
                                    className={`min-h-[44px] px-3.5 py-2.5 rounded-xl border text-left rtl:text-right text-xs sm:text-[13px] flex items-start gap-2.5 transition ${classes}`}
                                  >
                                    <span className="font-bold opacity-80 shrink-0 mt-0.5">
                                      {OPTION_LABELS[oIdx]}.
                                    </span>
                                    <span className="leading-snug">{opt}</span>
                                  </button>
                                );
                              })}
                            </div>

                            {quizSubmitted && (
                              <div className="rounded-lg bg-[#0b1026] border border-slate-800/90 p-3 text-xs text-slate-300 leading-relaxed">
                                <span className="font-bold text-emerald-300">
                                  Answer Key ({OPTION_LABELS[item.correctIndex]}):{' '}
                                </span>
                                {item.explanation}
                              </div>
                            )}
                          </div>
                        );
                      })}
                    </div>

                    <div className="pt-2 flex flex-wrap items-center justify-between gap-3">
                      <span className="text-xs text-slate-500 tabular-nums">
                        {answeredCount} of {activePassage.questions.length} answered
                      </span>
                      <div className="flex flex-wrap items-center gap-2">
                        {!quizSubmitted ? (
                          <button
                            type="button"
                            onClick={() => setQuizSubmitted(true)}
                            className="min-h-[44px] px-5 rounded-xl bg-violet-600 hover:bg-violet-500 text-white text-xs sm:text-sm font-semibold inline-flex items-center gap-2 transition"
                          >
                            <ClipboardCheck className="w-4 h-4" />
                            <span>
                              {answeredCount === activePassage.questions.length
                                ? 'Check Answers'
                                : 'Check & Show Answer Key'}
                            </span>
                          </button>
                        ) : (
                          <button
                            type="button"
                            onClick={() => {
                              setQuizAnswers({});
                              setQuizSubmitted(false);
                            }}
                            className="min-h-[44px] px-5 rounded-xl bg-white/5 hover:bg-white/10 border border-slate-700 text-xs sm:text-sm font-semibold text-slate-100 inline-flex items-center gap-2 transition"
                          >
                            <RotateCcw className="w-4 h-4" />
                            <span>Retake Quiz</span>
                          </button>
                        )}
                      </div>
                    </div>
                  </div>
                )}

                {/* TAB 3: Vocabulary */}
                {studyTab === 'vocab' && (
                  <div className="space-y-3">
                    <p className="text-xs text-slate-400">
                      Key vocabulary from this passage with simple English definitions and synonyms.
                    </p>
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                      {activePassage.vocabulary.map((item, idx) => (
                        <div
                          key={`${item.word}-${idx}`}
                          className="rounded-xl bg-[#060918] border border-slate-800 p-4 flex flex-col justify-between gap-3"
                        >
                          <div className="space-y-1.5">
                            <div className="flex items-start justify-between gap-2">
                              <h4 className="text-sm font-bold text-white">{item.word}</h4>
                              <button
                                type="button"
                                onClick={() => handleSpeakWord(item.word)}
                                aria-label={`Listen to ${item.word}`}
                                className="min-h-[34px] px-2.5 rounded-lg bg-white/5 hover:bg-white/10 border border-slate-700/80 text-[11px] font-medium text-sky-300 inline-flex items-center gap-1 shrink-0"
                              >
                                <Volume2 className="w-3.5 h-3.5" />
                                <span>Hear</span>
                              </button>
                            </div>
                            <p className="text-xs sm:text-[13px] text-slate-300 leading-relaxed">
                              {item.definition}
                            </p>
                          </div>
                          {item.synonym && (
                            <p className="text-[11px] text-slate-400 pt-2 border-t border-slate-800/80">
                              <span className="font-semibold text-emerald-300">Synonym: </span>
                              {item.synonym}
                            </p>
                          )}
                        </div>
                      ))}
                    </div>
                  </div>
                )}

                {/* TAB 4: Useful Expressions & Collocations */}
                {studyTab === 'expressions' && (
                  <div className="space-y-3">
                    <p className="text-xs text-slate-400">
                      Natural expressions and collocations used in the text. Tap Hear to practice phrasing and rhythm.
                    </p>
                    <div className="space-y-3">
                      {activePassage.expressions.map((expr, idx) => (
                        <div
                          key={`${expr.phrase}-${idx}`}
                          className="rounded-xl bg-[#060918] border border-slate-800 p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3"
                        >
                          <div className="space-y-1 min-w-0">
                            <p className="text-sm font-bold text-violet-200">&ldquo;{expr.phrase}&rdquo;</p>
                            <p className="text-xs sm:text-[13px] text-slate-300 leading-relaxed">
                              {expr.meaning}
                            </p>
                          </div>
                          <button
                            type="button"
                            onClick={() => handleSpeakWord(expr.phrase)}
                            className="min-h-[38px] px-3.5 rounded-lg bg-white/5 hover:bg-white/10 border border-slate-700 text-xs font-medium text-sky-300 inline-flex items-center justify-center gap-1.5 shrink-0 self-start sm:self-auto"
                          >
                            <Volume2 className="w-3.5 h-3.5" />
                            <span>Hear Phrase</span>
                          </button>
                        </div>
                      ))}
                    </div>
                  </div>
                )}

                {/* TAB 5: Summary Writing Task */}
                {studyTab === 'summary' && (
                  <div className="space-y-4">
                    <div className="rounded-xl bg-[#060918] border border-slate-800 p-4 space-y-1.5">
                      <p className="text-[11px] font-semibold uppercase tracking-[0.12em] text-sky-300">
                        Short Summary Task
                      </p>
                      <p className="text-sm text-slate-100 leading-relaxed">
                        {activePassage.summaryTask}
                      </p>
                    </div>

                    <div className="space-y-2">
                      <label htmlFor="reading-summary-input" className="text-xs text-slate-400 block">
                        Write your summary in your own words (saved locally on this device):
                      </label>
                      <textarea
                        id="reading-summary-input"
                        rows={5}
                        value={summaryDraft}
                        onChange={(e) => {
                          setSummaryDraft(e.target.value);
                          setSummarySavedAt(null);
                        }}
                        placeholder="Write 2–4 clear sentences summarizing the main idea and key details..."
                        className="w-full rounded-xl bg-[#060918] border border-slate-800 focus:border-violet-500 focus:outline-none p-4 text-sm text-slate-100 placeholder:text-slate-500 leading-relaxed resize-y"
                      />
                      <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                        <span className="text-slate-400 tabular-nums">
                          {summaryWordCount} {summaryWordCount === 1 ? 'word' : 'words'}
                          {summarySavedAt ? (
                            <span className="text-emerald-400 ml-2">· Saved at {summarySavedAt}</span>
                          ) : null}
                        </span>
                        <div className="flex items-center gap-2">
                          <button
                            type="button"
                            onClick={handleClearSummary}
                            disabled={!summaryDraft}
                            className="min-h-[40px] px-3.5 rounded-xl bg-white/5 hover:bg-white/10 disabled:opacity-40 border border-slate-700 text-xs font-medium text-slate-300 inline-flex items-center gap-1.5"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                            <span>Clear</span>
                          </button>
                          <button
                            type="button"
                            onClick={handleSaveSummary}
                            className="min-h-[40px] px-4 rounded-xl bg-violet-600 hover:bg-violet-500 text-xs font-semibold text-white inline-flex items-center gap-1.5"
                          >
                            <CheckCircle2 className="w-3.5 h-3.5" />
                            <span>Save Draft</span>
                          </button>
                        </div>
                      </div>
                    </div>
                  </div>
                )}
              </div>

              {/* Pronunciation Feedback Report (shown when available in Read Aloud tab) */}
              {studyTab === 'read' && feedback && (
                <div className="rounded-2xl bg-[#0b1026] border border-emerald-500/30 p-4 sm:p-6 space-y-4 sm:space-y-5">
                  <div className="flex items-start justify-between gap-3 pb-4 border-b border-slate-800">
                    <div className="flex items-start gap-3 min-w-0">
                      <div className="w-10 h-10 rounded-xl bg-emerald-500/15 border border-emerald-500/35 flex items-center justify-center text-emerald-300 shrink-0">
                        <Award className="w-5 h-5" />
                      </div>
                      <div className="min-w-0">
                        <h3 className="font-display text-base font-bold text-white">
                          Pronunciation Report
                        </h3>
                        <p className="text-xs text-slate-300 mt-0.5 leading-relaxed">
                          {feedback.encouragement}
                        </p>
                      </div>
                    </div>

                    <button
                      type="button"
                      onClick={() => {
                        setFeedback(null);
                        setAudioPlaybackUrl(null);
                        setTranscript('');
                      }}
                      className="min-h-[40px] px-3 rounded-lg text-xs text-slate-400 hover:text-white shrink-0"
                    >
                      Clear
                    </button>
                  </div>

                  <div className="grid grid-cols-2 gap-3">
                    <div className="rounded-xl bg-[#060918] border border-slate-800 p-3.5 text-center">
                      <p className="text-xs text-slate-400">Accuracy</p>
                      <p className="font-display text-2xl font-bold text-emerald-400 mt-1 tabular-nums">
                        {feedback.accuracyScore}%
                      </p>
                    </div>
                    <div className="rounded-xl bg-[#060918] border border-slate-800 p-3.5 text-center">
                      <p className="text-xs text-slate-400">Fluency</p>
                      <p className="font-display text-2xl font-bold text-sky-400 mt-1 tabular-nums">
                        {feedback.fluencyScore}%
                      </p>
                    </div>
                  </div>

                  {audioPlaybackUrl && (
                    <div className="rounded-xl bg-[#060918] border border-slate-800 p-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-2.5">
                      <span className="text-xs text-slate-300 font-medium">Your Recording</span>
                      <audio controls src={audioPlaybackUrl} className="h-10 w-full sm:w-64" />
                    </div>
                  )}

                  {transcript && (
                    <div className="rounded-xl bg-[#060918] border border-slate-800 p-3.5 space-y-1">
                      <p className="text-[11px] font-semibold uppercase tracking-wider text-slate-500">
                        What we heard
                      </p>
                      <p className="text-xs sm:text-sm text-slate-300 leading-relaxed">
                        {transcript}
                      </p>
                    </div>
                  )}

                  <div className="space-y-2.5 pt-1">
                    <h4 className="text-[11px] font-semibold uppercase tracking-[0.12em] text-slate-400">
                      Pronunciation Fixes ({feedback.mispronouncedWords.length})
                    </h4>
                    {feedback.mispronouncedWords.length === 0 ? (
                      <div className="rounded-xl bg-emerald-500/10 border border-emerald-500/25 p-4 text-center text-xs text-emerald-200">
                        <CheckCircle2 className="w-5 h-5 text-emerald-400 mx-auto mb-1" />
                        <span>Clear pronunciation across the whole passage!</span>
                      </div>
                    ) : (
                      <div className="space-y-2.5">
                        {feedback.mispronouncedWords.map((item, idx) => (
                          <div
                            key={`${item.word}-${idx}`}
                            className="rounded-xl bg-[#060918] border border-slate-800 p-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-3"
                          >
                            <div className="space-y-1 min-w-0">
                              <div className="flex flex-wrap items-center gap-2">
                                <span className="text-xs font-bold text-rose-300 line-through">
                                  {item.word}
                                </span>
                                <ArrowRight className="w-3.5 h-3.5 text-slate-500 shrink-0" />
                                <span className="text-xs font-bold text-emerald-300">
                                  {item.correction}
                                </span>
                              </div>
                              <p className="text-xs text-slate-400 leading-relaxed">
                                {item.phoneticTip}
                              </p>
                            </div>

                            <button
                              type="button"
                              onClick={() => handleSpeakWord(item.word)}
                              className="min-h-[42px] px-3.5 rounded-xl bg-white/5 hover:bg-white/10 border border-slate-700 text-xs font-medium text-slate-200 flex items-center justify-center gap-1.5 self-stretch sm:self-auto shrink-0 whitespace-nowrap"
                            >
                              <Volume2 className="w-4 h-4 text-sky-400" />
                              <span>Hear Word</span>
                            </button>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                </div>
              )}
            </>
          )}
        </section>
      </div>
    </div>
  );
}
