import { useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowRight,
  Award,
  CheckCircle2,
  List,
  Mic,
  MicOff,
  ShieldAlert,
  Square,
  Volume2,
} from 'lucide-react';
import { authFetch } from '../../lib/authFetch';
import { CEFR_LEVELS, type CefrLevel } from '../../types/fluentra';

export interface ReadingPassage {
  id: string;
  title: string;
  cefrLevel: CefrLevel;
  category:
    | 'Daily Life'
    | 'Science & Tech'
    | 'Culture & Arts'
    | 'Business & Economy'
    | 'Literature & Philosophy';
  wordCount: number;
  estimatedMinutes: number;
  text: string;
  focusKeywords: string[];
}

export const READING_PASSAGES: ReadingPassage[] = [
  // A1 (4 passages)
  {
    id: 'p_a1_1',
    title: 'My Morning Routine',
    cefrLevel: 'A1',
    category: 'Daily Life',
    wordCount: 58,
    estimatedMinutes: 1,
    text: "I wake up at seven o'clock every morning. First, I brush my teeth and wash my face. Then, I eat a healthy breakfast with eggs and black coffee. At eight o'clock, I walk to the nearby coffee shop to meet my best friend. We talk about our plans for the weekend and drink fresh juice.",
    focusKeywords: ['morning', 'breakfast', 'coffee', 'weekend'],
  },
  {
    id: 'p_a1_2',
    title: 'A Visit to the Park',
    cefrLevel: 'A1',
    category: 'Daily Life',
    wordCount: 52,
    estimatedMinutes: 1,
    text: 'The weather is warm and sunny today. Sarah and her little dog go to the green city park. Many children play football on the grass. An old man sits on a wooden bench and reads a thick book. Sarah smiles because she loves peaceful afternoons in nature.',
    focusKeywords: ['weather', 'children', 'wooden', 'peaceful'],
  },
  {
    id: 'p_a1_3',
    title: 'Shopping for Dinner',
    cefrLevel: 'A1',
    category: 'Daily Life',
    wordCount: 55,
    estimatedMinutes: 1,
    text: 'After work, Tom walks to the small market on his street. He buys fresh tomatoes, onions, and a bag of brown rice. He also chooses two yellow apples for dessert. The friendly cashier puts everything in a paper bag and wishes him a wonderful evening.',
    focusKeywords: ['tomatoes', 'onions', 'friendly', 'wonderful'],
  },
  {
    id: 'p_a1_4',
    title: 'My Favorite Season',
    cefrLevel: 'A1',
    category: 'Culture & Arts',
    wordCount: 54,
    estimatedMinutes: 1,
    text: 'Autumn is my favorite time of the year. The hot summer days end, and the wind feels cool and clean. Leaves turn orange, red, and gold on every tree. I like to wear my soft blue sweater and take long photos outside before the sun goes down.',
    focusKeywords: ['autumn', 'favorite', 'sweater', 'leaves'],
  },

  // A2 (4 passages)
  {
    id: 'p_a2_1',
    title: 'Planning a Weekend Trip',
    cefrLevel: 'A2',
    category: 'Daily Life',
    wordCount: 74,
    estimatedMinutes: 2,
    text: 'Next weekend, my family and I are planning a short trip to the mountains. We want to escape the noisy city and enjoy fresh mountain air. My brother booked a small wooden cabin near a clear blue lake. We will pack warm jackets, comfortable hiking boots, and a camera to take pictures of wild animals.',
    focusKeywords: ['mountain', 'escape', 'comfortable', 'hiking'],
  },
  {
    id: 'p_a2_2',
    title: 'Learning a New Language',
    cefrLevel: 'A2',
    category: 'Culture & Arts',
    wordCount: 66,
    estimatedMinutes: 2,
    text: 'Speaking a second language opens doors to amazing opportunities. Every evening, I practice vocabulary for twenty minutes on my phone. Sometimes pronunciation feels difficult, but my teacher says consistency is the key to success. Soon, I will be able to travel abroad and chat confidently with local shopkeepers.',
    focusKeywords: ['opportunities', 'vocabulary', 'consistency', 'confidently'],
  },
  {
    id: 'p_a2_3',
    title: 'A Busy Train Station',
    cefrLevel: 'A2',
    category: 'Daily Life',
    wordCount: 72,
    estimatedMinutes: 2,
    text: 'Every Monday morning, the central train station fills with hundreds of travelers. People check the big digital board for their platform number while holding hot cups of tea. A helpful guard gives directions to a tourist who lost her map. Even though the hall is crowded, the trains always leave right on time.',
    focusKeywords: ['travelers', 'platform', 'directions', 'crowded'],
  },
  {
    id: 'p_a2_4',
    title: 'Cooking Together at Home',
    cefrLevel: 'A2',
    category: 'Culture & Arts',
    wordCount: 71,
    estimatedMinutes: 2,
    text: 'Last Sunday, my sister taught me how to cook our grandmother’s vegetable soup. First, we chopped carrots, potatoes, and garlic on a large wooden board. The kitchen smelled delicious as the soup cooked slowly for an hour. Sharing homemade food around the table made everyone feel warm, relaxed, and grateful.',
    focusKeywords: ['vegetable', 'delicious', 'homemade', 'grateful'],
  },

  // B1 (4 passages)
  {
    id: 'p_b1_1',
    title: 'The Evolution of Remote Work',
    cefrLevel: 'B1',
    category: 'Business & Economy',
    wordCount: 92,
    estimatedMinutes: 3,
    text: 'Over the past few years, remote work has transformed from an occasional perk into a global standard. Employees no longer need to spend hours commuting through congested city traffic. Instead, digital tools like video conferencing software and shared cloud documents allow teams to collaborate seamlessly across different time zones. However, maintaining a healthy balance between professional responsibilities and personal downtime remains a challenge for many remote professionals.',
    focusKeywords: ['transformed', 'commuting', 'collaborate', 'responsibilities'],
  },
  {
    id: 'p_b1_2',
    title: 'The Magic of Public Libraries',
    cefrLevel: 'B1',
    category: 'Culture & Arts',
    wordCount: 88,
    estimatedMinutes: 3,
    text: 'Public libraries have always been much more than quiet warehouses for dusty books. They serve as vibrant community hubs where people of all ages gather to attend workshops, access reliable internet, and discover new ideas. In an era dominated by digital screens, stepping inside a library offers a welcoming sanctuary for deep focus. Best of all, this wealth of knowledge remains entirely free and accessible to every member of the public.',
    focusKeywords: ['warehouses', 'vibrant', 'sanctuary', 'accessible'],
  },
  {
    id: 'p_b1_3',
    title: 'Building Better Sleep Habits',
    cefrLevel: 'B1',
    category: 'Daily Life',
    wordCount: 90,
    estimatedMinutes: 3,
    text: 'Getting enough quality sleep plays a major role in both memory and emotional health. Doctors recommend turning off bright phones and laptops at least one hour before bedtime. Instead, reading a paperback book, stretching gently, or listening to calm music prepares the brain for rest. Going to bed at the same time every night helps your body follow a steady natural rhythm throughout the entire week.',
    focusKeywords: ['emotional', 'recommend', 'stretching', 'rhythm'],
  },
  {
    id: 'p_b1_4',
    title: 'Solar Power in Small Towns',
    cefrLevel: 'B1',
    category: 'Science & Tech',
    wordCount: 94,
    estimatedMinutes: 3,
    text: 'Across the country, small communities are installing solar panels on schools, clinics, and local supermarkets. Although the initial setup requires careful budgeting, electricity bills drop sharply within the first few years. Residents also appreciate knowing that their neighborhoods produce cleaner energy and rely less on distant power plants. As solar batteries become more affordable, many towns are beginning to share stored electricity during busy evening hours.',
    focusKeywords: ['communities', 'electricity', 'neighborhoods', 'affordable'],
  },

  // B2 (4 passages)
  {
    id: 'p_b2_1',
    title: 'Urban Architecture and Sustainable Cities',
    cefrLevel: 'B2',
    category: 'Science & Tech',
    wordCount: 108,
    estimatedMinutes: 4,
    text: 'As global urbanization accelerates, city planners face unprecedented challenges regarding energy consumption and carbon emissions. Modern architectural philosophy increasingly prioritizes sustainable design, integrating vertical gardens, photovoltaic glass facades, and advanced rainwater harvesting systems into skyscraper complexes. Furthermore, pedestrian-only zones and subterranean bicycle networks are gradually displacing private automobiles in city centers. This paradigm shift aims not only to mitigate environmental degradation but also to foster healthier, more livable communities for future generations.',
    focusKeywords: ['urbanization', 'photovoltaic', 'pedestrian', 'mitigate'],
  },
  {
    id: 'p_b2_2',
    title: 'The Psychology of Habit Formation',
    cefrLevel: 'B2',
    category: 'Literature & Philosophy',
    wordCount: 102,
    estimatedMinutes: 4,
    text: 'Behavioral psychologists emphasize that lasting personal transformation rarely stems from sudden bursts of willpower. Instead, meaningful change is achieved through the deliberate design of subtle environmental cues and incremental habit stacking. When an action requires minimal cognitive friction and offers immediate satisfaction, neural pathways reinforce the behavior automatically. Consequently, mastering consistency rather than intensity is the true catalyst behind lifelong skill acquisition and personal growth.',
    focusKeywords: ['psychologists', 'environmental', 'cognitive', 'catalyst'],
  },
  {
    id: 'p_b2_3',
    title: 'Navigating Cross-Cultural Negotiation',
    cefrLevel: 'B2',
    category: 'Business & Economy',
    wordCount: 104,
    estimatedMinutes: 4,
    text: 'Successful international negotiation demands far more than technical expertise or persuasive financial proposals. Executives must recognize that communication styles, attitudes toward hierarchy, and expectations surrounding punctuality vary substantially across regions. While some business cultures favor direct candor and rapid decision-making, others prioritize relationship building and consensus before signing formal agreements. Professionals who adapt with genuine humility consistently establish stronger trust and more durable global partnerships.',
    focusKeywords: ['negotiation', 'hierarchy', 'punctuality', 'consensus'],
  },
  {
    id: 'p_b2_4',
    title: 'Why Storytelling Endures',
    cefrLevel: 'B2',
    category: 'Culture & Arts',
    wordCount: 101,
    estimatedMinutes: 4,
    text: 'Long before printed books or cinema existed, communities preserved their collective wisdom through spoken narratives. Psychologists suggest that well-crafted stories activate multiple regions of the brain simultaneously, allowing listeners to experience abstract ideas emotionally rather than merely intellectually. Whether delivered around a campfire or streamed across continents, compelling storytelling bridges cultural divides, sparks empathy, and gives complex human experiences an unforgettable structure.',
    focusKeywords: ['narratives', 'simultaneously', 'intellectually', 'empathy'],
  },

  // C1 (4 passages)
  {
    id: 'p_c1_1',
    title: 'Artificial Intelligence and Epistemological Shifts',
    cefrLevel: 'C1',
    category: 'Science & Tech',
    wordCount: 122,
    estimatedMinutes: 5,
    text: 'The rapid proliferation of generative artificial intelligence models has precipitated profound epistemological questions concerning authorship, creativity, and the nature of human cognition. As algorithmic systems synthesize intricate artistic compositions, write sophisticated computer code, and articulate nuanced philosophical arguments, society is compelled to re-evaluate long-held paradigms of intellectual property and cognitive uniqueness. Critics argue that such models merely mimic human ingenuity through statistical probability without genuine comprehension. Conversely, proponents contend that augmented intelligence represents an unprecedented catalyst for interdisciplinary synthesis, propelling humanity toward a sophisticated era of collaborative problem-solving across complex scientific domains.',
    focusKeywords: ['proliferation', 'epistemological', 'ingenuity', 'interdisciplinary'],
  },
  {
    id: 'p_c1_2',
    title: 'The Paradox of Choice in Contemporary Society',
    cefrLevel: 'C1',
    category: 'Literature & Philosophy',
    wordCount: 112,
    estimatedMinutes: 5,
    text: 'Contemporary market economies are predicated on the assumption that expanding consumer optionality invariably maximizes individual liberty and subjective well-being. However, behavioral economists and sociologists frequently observe a paradoxical counter-trend: an overabundance of choices often paralyzes decision-making, engendering chronic dissatisfaction and elevated anxiety. When individuals confront an infinite array of comparable alternatives, the psychological burden of opportunity cost intensifies exponentially. Consequently, sophisticated consumers increasingly recognize that deliberate simplification and intentional constraint are essential prerequisites for psychological equilibrium in a hyper-connected world.',
    focusKeywords: ['predicated', 'optionality', 'engendering', 'exponentially'],
  },
  {
    id: 'p_c1_3',
    title: 'Monetary Policy Under Structural Volatility',
    cefrLevel: 'C1',
    category: 'Business & Economy',
    wordCount: 118,
    estimatedMinutes: 5,
    text: 'Central bankers operating in an era of persistent geopolitical fragmentation confront an extraordinarily delicate calibration exercise. Traditional monetary instruments, calibrated primarily for demand-driven cyclical fluctuations, prove considerably less efficacious when inflation originates from protracted supply-chain disruptions or commodity shocks. Premature tightening risks precipitating unwarranted recessionary pressures, whereas excessive accommodation threatens to unanchor long-term inflationary expectations. Ultimately, institutional credibility depends on transparent forward guidance, analytical agility, and disciplined resistance to short-term political expediency.',
    focusKeywords: ['geopolitical', 'efficacious', 'protracted', 'expediency'],
  },
  {
    id: 'p_c1_4',
    title: 'Memory, Architecture, and Civic Identity',
    cefrLevel: 'C1',
    category: 'Culture & Arts',
    wordCount: 116,
    estimatedMinutes: 5,
    text: 'Historic urban districts function as tangible archives through which societies negotiate the subtle tension between preservation and renewal. When municipalities recklessly demolish vernacular architecture in pursuit of speculative real-estate returns, they inadvertently erase the tactile continuity that anchors collective civic identity. Yet uncritical nostalgia carries its own hazards, potentially fossilizing living neighborhoods into sterile open-air museums inaccessible to ordinary residents. The most admirable contemporary restoration projects reconcile historical reverence with adaptive functionality, inviting succeeding generations to inhabit their heritage dynamically.',
    focusKeywords: ['municipalities', 'vernacular', 'inadvertently', 'reconcile'],
  },
];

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

export function ReadingPronunciationLab({ onBack }: ReadingPronunciationLabProps) {
  const [selectedLevel, setSelectedLevel] = useState<CefrLevel | 'ALL'>('ALL');
  const [activePassage, setActivePassage] = useState<ReadingPassage>(READING_PASSAGES[0]);
  const [mobilePane, setMobilePane] = useState<'reader' | 'library'>('reader');
  const [isRecording, setIsRecording] = useState(false);
  const [transcript, setTranscript] = useState('');
  const [analyzing, setAnalyzing] = useState(false);
  const [feedback, setFeedback] = useState<PronunciationFeedbackResult | null>(null);
  const [error, setError] = useState('');
  const [audioPlaybackUrl, setAudioPlaybackUrl] = useState<string | null>(null);
  const [isPlayingAudio, setIsPlayingAudio] = useState(false);

  const mediaRecorderRef = useRef<MediaRecorder | null>(null);
  const audioChunksRef = useRef<Blob[]>([]);

  const filteredPassages = useMemo(() => {
    if (selectedLevel === 'ALL') return READING_PASSAGES;
    return READING_PASSAGES.filter((p) => p.cefrLevel === selectedLevel);
  }, [selectedLevel]);

  // Revoke previous object URL when replaced or unmounted
  useEffect(() => {
    return () => {
      if (audioPlaybackUrl) URL.revokeObjectURL(audioPlaybackUrl);
    };
  }, [audioPlaybackUrl]);

  // Cancel TTS when switching passages or leaving the lab
  useEffect(() => {
    return () => {
      if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
        window.speechSynthesis.cancel();
      }
    };
  }, [activePassage.id]);

  const stopSpeech = () => {
    if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
      window.speechSynthesis.cancel();
    }
    setIsPlayingAudio(false);
  };

  const handleListenToPassage = () => {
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
    u.rate = 0.78;
    u.lang = 'en-US';
    window.speechSynthesis.speak(u);
  };

  const handleSelectPassage = (p: ReadingPassage) => {
    stopSpeech();
    setActivePassage(p);
    setFeedback(null);
    setTranscript('');
    setError('');
    setAudioPlaybackUrl(null);
    setMobilePane('reader');
    if (typeof window !== 'undefined' && window.innerWidth < 1024) {
      window.scrollTo({ top: 0, behavior: 'smooth' });
    }
  };

  const startRecording = async () => {
    stopSpeech();
    setError('');
    setFeedback(null);
    setTranscript('');
    audioChunksRef.current = [];

    if (!navigator.mediaDevices?.getUserMedia) {
      setError('Audio recording is not supported in this browser.');
      return;
    }

    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      const preferredMime = getSupportedAudioMimeType();
      const mediaRecorder = preferredMime
        ? new MediaRecorder(stream, { mimeType: preferredMime })
        : new MediaRecorder(stream);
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
    setAnalyzing(true);
    setError('');
    try {
      const base64Audio = await blobToBase64(audioBlob);
      const res = await authFetch('/api/coach/reading-pronunciation', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          passageId: activePassage.id,
          passageText: activePassage.text,
          cefrLevel: activePassage.cefrLevel,
          audioBase64: base64Audio,
          audioMimeType: mimeType,
        }),
      });
      const data = (await res.json().catch(() => ({}))) as Record<string, unknown>;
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
      setError(err instanceof Error ? err.message : 'Pronunciation analysis error. Please try again.');
    } finally {
      setAnalyzing(false);
    }
  };

  return (
    <div className="space-y-4 sm:space-y-6 max-w-6xl mx-auto">
      {/* Header */}
      <header className="rounded-2xl bg-[#0b1026] border border-slate-800/80 p-4 sm:p-6 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div className="min-w-0">
          <p className="text-xs font-medium text-sky-300 tracking-wide">
            Improve Your Reading · A1 to C1 · {READING_PASSAGES.length} Passages
          </p>
          <h2 className="font-display text-xl sm:text-2xl font-bold text-white tracking-tight mt-1">
            Read Aloud &amp; Fix Pronunciation
          </h2>
          <p className="text-xs sm:text-sm text-slate-400 mt-1 max-w-2xl leading-relaxed">
            Listen to native pacing, read the passage aloud, and get instant word-by-word phonetic corrections.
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
          All ({READING_PASSAGES.length})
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
            {lvl.code} · {lvl.name}
          </button>
        ))}
      </div>

      {/* Mobile View Switcher: keep Reader and Passage Library 1 tap apart */}
      <div className="lg:hidden grid grid-cols-2 gap-1 p-1 rounded-xl bg-[#0b1026] border border-slate-800">
        <button
          type="button"
          onClick={() => setMobilePane('reader')}
          className={`min-h-[44px] px-3 rounded-lg text-xs font-semibold flex items-center justify-center gap-1.5 transition-colors ${
            mobilePane === 'reader' ? 'bg-violet-600 text-white' : 'text-slate-400 active:text-white'
          }`}
        >
          <Mic className="w-3.5 h-3.5" />
          <span>Read &amp; Record</span>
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

          <div className="space-y-2 lg:max-h-[580px] lg:overflow-y-auto lg:pr-1">
            {filteredPassages.map((p: ReadingPassage) => {
              const active = p.id === activePassage.id;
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
                    <span className={active ? 'font-bold text-violet-300' : 'font-semibold text-sky-300'}>
                      {p.cefrLevel} · {p.category}
                    </span>
                    <span className="text-slate-500 tabular-nums shrink-0">{p.estimatedMinutes} min</span>
                  </div>
                  <h4 className="text-sm font-semibold text-white mt-1 truncate">{p.title}</h4>
                </button>
              );
            })}
          </div>
        </aside>

        {/* Active Reading Workspace & Pronunciation Report */}
        <section
          className={`lg:col-span-8 space-y-4 sm:space-y-5 min-w-0 ${
            mobilePane === 'reader' ? 'block' : 'hidden lg:block'
          }`}
        >
          <div className="rounded-2xl bg-[#0b1026] border border-slate-800/80 p-4 sm:p-6 space-y-4 sm:space-y-5">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pb-4 border-b border-slate-800">
              <div className="min-w-0">
                <p className="text-xs font-medium text-emerald-300">
                  {activePassage.cefrLevel} · {activePassage.category} · {activePassage.wordCount} words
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

            {/* Passage Text */}
            <div className="rounded-xl bg-[#060918] border border-slate-800 p-4 sm:p-6">
              <p className="text-[15px] sm:text-base text-slate-100 leading-[1.8] font-sans">
                {activePassage.text}
              </p>
            </div>

            {/* Focus Keywords — tappable to hear isolated pronunciation */}
            <div>
              <p className="text-xs text-slate-400 mb-2">Tap any key word to hear pronunciation:</p>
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
              <div className="rounded-xl bg-rose-500/15 border border-rose-500/30 p-3.5 text-xs text-rose-200 flex items-center gap-2.5">
                <ShieldAlert className="w-4 h-4 text-rose-400 shrink-0" />
                <span>{error}</span>
              </div>
            )}

            {analyzing && (
              <div className="rounded-xl bg-[#060918] border border-slate-800 p-6 sm:p-8 text-center space-y-2.5">
                <div className="w-9 h-9 rounded-full border-2 border-violet-500/35 border-t-sky-400 animate-spin mx-auto" />
                <p className="text-sm font-semibold text-white">Analyzing your pronunciation…</p>
                <p className="text-xs text-slate-400">Checking clarity, word stress, and natural pacing.</p>
              </div>
            )}
          </div>

          {/* Pronunciation Feedback Report */}
          {feedback && (
            <div className="rounded-2xl bg-[#0b1026] border border-emerald-500/30 p-4 sm:p-6 space-y-4 sm:space-y-5">
              <div className="flex items-start justify-between gap-3 pb-4 border-b border-slate-800">
                <div className="flex items-start gap-3 min-w-0">
                  <div className="w-10 h-10 rounded-xl bg-emerald-500/15 border border-emerald-500/35 flex items-center justify-center text-emerald-300 shrink-0">
                    <Award className="w-5 h-5" />
                  </div>
                  <div className="min-w-0">
                    <h3 className="font-display text-base font-bold text-white">Pronunciation Report</h3>
                    <p className="text-xs text-slate-300 mt-0.5 leading-relaxed">{feedback.encouragement}</p>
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
                  <p className="text-xs sm:text-sm text-slate-300 leading-relaxed">{transcript}</p>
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
                            <span className="text-xs font-bold text-rose-300 line-through">{item.word}</span>
                            <ArrowRight className="w-3.5 h-3.5 text-slate-500 shrink-0" />
                            <span className="text-xs font-bold text-emerald-300">{item.correction}</span>
                          </div>
                          <p className="text-xs text-slate-400 leading-relaxed">{item.phoneticTip}</p>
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
        </section>
      </div>
    </div>
  );
}
