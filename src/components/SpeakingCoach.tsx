import { FormEvent, useCallback, useEffect, useRef, useState } from 'react';
import { AnimatePresence, motion } from 'framer-motion';
import {
  Award,
  Briefcase,
  CheckCircle2,
  ChevronRight,
  Clock,
  Flame,
  Hand,
  Headphones,
  LogOut,
  MessageSquareText,
  Mic,
  MicOff,
  PhoneOff,
  RotateCcw,
  Send,
  Sparkles,
  Video,
  VideoOff,
  Volume2,
  Zap,
} from 'lucide-react';
import {
  addDoc,
  collection,
  doc,
  serverTimestamp,
  updateDoc,
} from 'firebase/firestore';
import { useAuth } from './AuthContext';
import { db, todayDateString } from '../lib/firebase';
import { logAiUsage } from '../lib/aiUsage';
import { authFetch } from '../lib/authFetch';
import { safeExternalUrl } from '../lib/sanitize';
import { GeminiLiveClient, LiveCameraEngine } from '../lib/gemini-live';
import { categoryService } from '../lib/categoryService';
import { computeAdaptiveSnapshot } from '../lib/adaptiveEngine';
import { LiveAudioEngine, PcmStreamPlayer, bytesToBase64, type TurnAudioCapture } from '../lib/liveAudio';
import { sound } from '../lib/sound';
import {
  AI_COACHES,
  CEFR_LEVELS,
  COACHING_STYLES,
  CefrLevel,
  CoachMessage,
  CoachPersona,
  CoachingStyle,
  GrammarCorrection,
  LiveCoachingTurnFeedback,
  ROLEPLAY_SCENARIOS,
  RoleplayScenario,
  SCENARIO_CATEGORIES,
  ScenarioCategory,
  SpeakingSkillScores,
} from '../types/fluentra';
import { PhonemePronunciationCoach } from './PhonemePronunciationCoach';
import { InterviewReportPanel } from './InterviewReportPanel';
import { SessionScorecardPanel } from './SessionScorecardPanel';
import { VoiceComparisonCard, wavBase64ToObjectUrl } from './VoiceComparisonCard';
import {
  CUSTOMER_SCENARIOS,
  type CustomerScenarioId,
  type InterviewCompletionReport,
  type InterviewConfigPayload,
  type InterviewFeedbackMode,
  type InterviewRoleplayPhase,
  detectInterviewRoleplayIntent,
  getCustomerScenarioById,
  getInterviewModeDisplayTitle,
  getInterviewOpeningLine,
} from '../lib/interviewRoleplay';

type StudioPhase = 'lobby' | 'connecting' | 'live' | 'summarizing' | 'summary';
type LiveOrbState = 'idle' | 'connecting' | 'listening' | 'speaking' | 'interrupted' | 'muted';

interface SessionSummary {
  overallScore: number;
  pronunciationScore: number;
  fluencyScore: number;
  grammarAccuracy: number;
  vocabularyScore: number;
  comprehensionScore: number;
  vocabularyRange: string;
  summary: string;
  strengths: string[];
  focusAreas: string[];
  keyCorrections: GrammarCorrection[];
  recommendedNextTopic: string;
  xpEarned: number;
  durationSeconds: number;
  turnsCompleted: number;
}

const CEFR_PACING_LABELS: Record<CefrLevel, string> = {
  A1: 'Slow · Simple words',
  A2: 'Relaxed · Everyday phrases',
  B1: 'Moderate · Natural flow',
  B2: 'Natural · Rich follow-ups',
  C1: 'Native speed · Nuanced & idiomatic',
};

const SKILL_META: Array<{ key: keyof SpeakingSkillScores; label: string; color: string }> = [
  { key: 'pronunciation', label: 'Pronunciation', color: 'bg-sky-400' },
  { key: 'fluency', label: 'Fluency', color: 'bg-violet-400' },
  { key: 'grammar', label: 'Grammar', color: 'bg-emerald-400' },
  { key: 'vocabulary', label: 'Vocabulary', color: 'bg-amber-400' },
  { key: 'comprehension', label: 'Comprehension', color: 'bg-fuchsia-400' },
];

function formatClock(totalSeconds: number): string {
  const safe = Math.max(0, Math.floor(totalSeconds));
  const m = Math.floor(safe / 60);
  const s = safe % 60;
  return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
}

let cachedLiveRegionUnsupported = (() => {
  try {
    return typeof sessionStorage !== 'undefined' && sessionStorage.getItem('fluentra:liveRegionUnsupported') === '1';
  } catch {
    return false;
  }
})();

function markLiveRegionUnsupported(): void {
  cachedLiveRegionUnsupported = true;
  try {
    if (typeof sessionStorage !== 'undefined') {
      sessionStorage.setItem('fluentra:liveRegionUnsupported', '1');
    }
  } catch {
    // ignore unavailable sessionStorage
  }
}

export function SpeakingCoach({ onNavigateTab }: { onNavigateTab?: (tab: string) => void } = {}) {
  const { user, profile, platformConfig, isVerified, updateLocalAndRemoteProfile } = useAuth();

  // Lobby selection state
  const [selectedCoach, setSelectedCoach] = useState<CoachPersona>(AI_COACHES[0]);
  const [selectedCategory, setSelectedCategory] = useState<'All' | ScenarioCategory>('All');
  const [selectedScenario, setSelectedScenario] = useState<RoleplayScenario>(ROLEPLAY_SCENARIOS[2]);
  const [cefrLevel, setCefrLevel] = useState<CefrLevel>(profile?.cefrLevel ?? 'B1');
  const [coachingStyle, setCoachingStyle] = useState<CoachingStyle>('balanced');
  const [adaptiveFocusHint, setAdaptiveFocusHint] = useState<string>('');
  const [showPhonemeLab, setShowPhonemeLab] = useState(false);
  const [interviewFeedbackPref, setInterviewFeedbackPref] = useState<InterviewFeedbackMode>('real_interview');
  const [interviewConfig, setInterviewConfig] = useState<InterviewConfigPayload>({ mode: 'normal' });
  const [interviewReport, setInterviewReport] = useState<InterviewCompletionReport | null>(null);

  // Studio live session state
  const [phase, setPhase] = useState<StudioPhase>('lobby');
  const [orbState, setOrbState] = useState<LiveOrbState>('idle');
  const [muted, setMuted] = useState(false);
  const [cameraEnabled, setCameraEnabled] = useState(false);
  const [cameraBusy, setCameraBusy] = useState(false);
  const [inputLevel, setInputLevel] = useState(0);
  const [outputLevel, setOutputLevel] = useState(0);
  const [remainingSeconds, setRemainingSeconds] = useState(15 * 60);
  const [elapsedSeconds, setElapsedSeconds] = useState(0);
  const [messages, setMessages] = useState<CoachMessage[]>([]);
  const [liveStudentText, setLiveStudentText] = useState('');
  const [liveCoachText, setLiveCoachText] = useState('');
  const [feedbackFeed, setFeedbackFeed] = useState<LiveCoachingTurnFeedback[]>([]);
  const [skillScores, setSkillScores] = useState<SpeakingSkillScores>({
    pronunciation: 0,
    fluency: 0,
    grammar: 0,
    vocabulary: 0,
    comprehension: 0,
  });
  const [sessionXp, setSessionXp] = useState(0);
  const [comboStreak, setComboStreak] = useState(0);
  const [lastXpPop, setLastXpPop] = useState<number | null>(null);
  const [panelTab, setPanelTab] = useState<'transcript' | 'notes'>('transcript');
  const [unreadNotes, setUnreadNotes] = useState(0);
  const [analyzingNotes, setAnalyzingNotes] = useState(false);
  const [notesError, setNotesError] = useState('');
  const [textDraft, setTextDraft] = useState('');
  const [showTextBox, setShowTextBox] = useState(false);
  const [subtitleExpanded, setSubtitleExpanded] = useState(false);
  const [mobileLiveView, setMobileLiveView] = useState<'stage' | 'chat'>('stage');
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [summary, setSummary] = useState<SessionSummary | null>(null);
  const [voiceEngine, setVoiceEngine] = useState<'live' | 'turn_based'>('live');
  const [tbRecording, setTbRecording] = useState(false);
  const [tbBusy, setTbBusy] = useState(false);

  // Refs for fresh values inside gemini-live.ts WebSocket, Camera & Audio callbacks
  const voiceEngineRef = useRef<'live' | 'turn_based'>('live');
  const tbRecorderRef = useRef<MediaRecorder | null>(null);
  const tbStreamRef = useRef<MediaStream | null>(null);
  const tbChunksRef = useRef<Blob[]>([]);
  const tbTtsAudioRef = useRef<HTMLAudioElement | null>(null);
  const tbTtsUrlRef = useRef<string | null>(null);
  const tbBusyRef = useRef<boolean>(false);
  const pcmPlayerRef = useRef<PcmStreamPlayer | null>(null);
  const tbSpeakTokenRef = useRef<number>(0);
  const ttsDailyQuotaHitRef = useRef<boolean>(false);
  const liveClientRef = useRef<GeminiLiveClient | null>(null);
  const cameraRef = useRef<LiveCameraEngine | null>(null);
  const cameraVideoRef = useRef<HTMLVideoElement | null>(null);
  const audioRef = useRef<LiveAudioEngine | null>(null);
  const timerRef = useRef<number | null>(null);
  const connectTimeoutRef = useRef<number | null>(null);
  const interruptedResetRef = useRef<number | null>(null);
  const reconnectTimerRef = useRef<number | null>(null);
  const speakingHoldTimerRef = useRef<number | null>(null);
  const reconnectAttemptsRef = useRef<number>(0);
  const isReconnectingRef = useRef<boolean>(false);
  const lastInputMeterMsRef = useRef<number>(0);
  const lastOutputMeterMsRef = useRef<number>(0);
  const sessionIdRef = useRef<string | null>(null);
  const sessionStartMsRef = useRef<number>(0);
  const messagesRef = useRef<CoachMessage[]>([]);
  const feedbackRef = useRef<LiveCoachingTurnFeedback[]>([]);
  const lastTeacherTextRef = useRef<string>('');
  const cefrRef = useRef<CefrLevel>(cefrLevel);
  const styleRef = useRef<CoachingStyle>(coachingStyle);
  const coachRef = useRef<CoachPersona>(selectedCoach);
  const scenarioRef = useRef<RoleplayScenario>(selectedScenario);
  const adaptiveHintRef = useRef<string>('');
  const mutedRef = useRef<boolean>(false);
  const liveReadyRef = useRef<boolean>(false);
  const sessionXpRef = useRef<number>(0);
  const comboRef = useRef<number>(0);
  const isEndingRef = useRef<boolean>(false);
  const frozenElapsedRef = useRef<number>(0);
  const phaseRef = useRef<StudioPhase>('lobby');
  const interviewConfigRef = useRef<InterviewConfigPayload>({ mode: 'normal' });
  const interviewFeedbackPrefRef = useRef<InterviewFeedbackMode>('real_interview');
  const subtitleBoxRef = useRef<HTMLDivElement | null>(null);
  const inFlightTurnPromisesRef = useRef<Set<Promise<void>>>(new Set());
  const createdAudioUrlsRef = useRef<string[]>([]);
  const transcriptEndRef = useRef<HTMLDivElement | null>(null);

  const revokeAllCapturedAudio = useCallback(() => {
    for (const url of createdAudioUrlsRef.current) {
      try {
        URL.revokeObjectURL(url);
      } catch {
        // Ignore already-revoked blob URLs
      }
    }
    createdAudioUrlsRef.current = [];
  }, []);

  useEffect(() => {
    phaseRef.current = phase;
  }, [phase]);

  useEffect(() => {
    adaptiveHintRef.current = adaptiveFocusHint;
  }, [adaptiveFocusHint]);

  // Built-in browser-side personalization (runs silently with zero UI exposure)
  useEffect(() => {
    if (!profile) return;
    try {
      const snapshot = computeAdaptiveSnapshot({
        profile,
        sessions: [],
        lessonProgress: [],
        writingSubmissions: [],
      });
      setAdaptiveFocusHint(snapshot.adaptiveFocusHint);
    } catch {
      // ignore silently
    }
  }, [profile]);

  // Daily 15-minute speaking quota
  const today = todayDateString();
  const limitMinutes = Math.min(60, Math.max(5, platformConfig.dailySpeakingLimitMinutes || 15));
  const limitSeconds = limitMinutes * 60;
  const secondsUsedToday =
    profile?.speakingMinutesDate === today
      ? Number.isFinite(Number(profile?.speakingSecondsToday))
        ? Math.max(0, Math.round(Number(profile?.speakingSecondsToday)))
        : Math.max(0, Math.round((Number(profile?.speakingMinutesToday) || 0) * 60))
      : 0;
  const minutesUsedToday =
    profile?.speakingMinutesDate === today
      ? Math.max(0, Math.round(Number(profile?.speakingMinutesToday) || 0))
      : 0;
  const secondsRemainingToday = Math.max(0, limitSeconds - secondsUsedToday);
  const limitReached = secondsRemainingToday < 15;
  const quotaPct = Math.min(100, Math.round((secondsUsedToday / Math.max(1, limitSeconds)) * 100));

  useEffect(() => {
    cefrRef.current = cefrLevel;
  }, [cefrLevel]);

  useEffect(() => {
    styleRef.current = coachingStyle;
  }, [coachingStyle]);

  useEffect(() => {
    coachRef.current = selectedCoach;
  }, [selectedCoach]);

  useEffect(() => {
    scenarioRef.current = selectedScenario;
  }, [selectedScenario]);

  useEffect(() => {
    interviewConfigRef.current = interviewConfig;
  }, [interviewConfig]);

  useEffect(() => {
    interviewFeedbackPrefRef.current = interviewFeedbackPref;
  }, [interviewFeedbackPref]);

  useEffect(() => {
    transcriptEndRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [messages, liveStudentText, liveCoachText, panelTab]);

  // Keep the live subtitle teleprompter pinned to the newest streamed words
  useEffect(() => {
    const el = subtitleBoxRef.current;
    if (!el) return;
    el.scrollTop = el.scrollHeight;
  }, [liveCoachText, liveStudentText, messages.length, subtitleExpanded]);

  const stopTurnBasedResources = useCallback(() => {
    tbSpeakTokenRef.current += 1;
    if (tbRecorderRef.current && tbRecorderRef.current.state !== 'inactive') {
      try {
        tbRecorderRef.current.stop();
      } catch {
        // ignore
      }
    }
    tbRecorderRef.current = null;
    if (tbStreamRef.current) {
      tbStreamRef.current.getTracks().forEach((t) => t.stop());
      tbStreamRef.current = null;
    }
    tbChunksRef.current = [];
    tbBusyRef.current = false;
    setTbRecording(false);
    setTbBusy(false);
    pcmPlayerRef.current?.stop();
    if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
      try {
        window.speechSynthesis.cancel();
      } catch {
        // ignore
      }
    }
    if (tbTtsAudioRef.current) {
      tbTtsAudioRef.current.pause();
      tbTtsAudioRef.current.src = '';
    }
    if (tbTtsUrlRef.current) {
      URL.revokeObjectURL(tbTtsUrlRef.current);
      tbTtsUrlRef.current = null;
    }
  }, []);

  const stopAllHardware = useCallback(() => {
    liveReadyRef.current = false;
    isReconnectingRef.current = false;
    stopTurnBasedResources();
    if (timerRef.current !== null) {
      window.clearInterval(timerRef.current);
      timerRef.current = null;
    }
    if (connectTimeoutRef.current !== null) {
      window.clearTimeout(connectTimeoutRef.current);
      connectTimeoutRef.current = null;
    }
    if (reconnectTimerRef.current !== null) {
      window.clearTimeout(reconnectTimerRef.current);
      reconnectTimerRef.current = null;
    }
    if (speakingHoldTimerRef.current !== null) {
      window.clearTimeout(speakingHoldTimerRef.current);
      speakingHoldTimerRef.current = null;
    }
    if (interruptedResetRef.current !== null) {
      window.clearTimeout(interruptedResetRef.current);
      interruptedResetRef.current = null;
    }
    if (audioRef.current) {
      audioRef.current.stop();
      audioRef.current = null;
    }
    if (cameraRef.current) {
      cameraRef.current.stop();
      cameraRef.current = null;
    }
    setCameraEnabled(false);
    if (liveClientRef.current) {
      liveClientRef.current.end();
      liveClientRef.current = null;
    }
    setInputLevel(0);
    setOutputLevel(0);
  }, [stopTurnBasedResources]);

  useEffect(() => {
    return () => {
      stopAllHardware();
      pcmPlayerRef.current?.dispose();
      pcmPlayerRef.current = null;
      revokeAllCapturedAudio();
    };
  }, [stopAllHardware, revokeAllCapturedAudio]);

  const persistMessage = useCallback(
    async (role: 'user' | 'assistant', text: string, extra?: { grammarScore?: number; pronunciationTip?: string }) => {
      if (!user || !isVerified || !sessionIdRef.current || !text.trim()) return;
      try {
        await addDoc(collection(db, 'speakingSessions', sessionIdRef.current, 'messages'), {
          userId: user.uid,
          role,
          text: text.trim().slice(0, 2000),
          ...(extra?.grammarScore !== undefined ? { grammarScore: extra.grammarScore } : {}),
          ...(extra?.pronunciationTip ? { pronunciationTip: extra.pronunciationTip.slice(0, 400) } : {}),
          createdAt: serverTimestamp(),
        });
      } catch (err) {
        console.warn('Could not save transcript turn:', err);
      }
    },
    [user, isVerified]
  );

  const analyzeStudentTurn = useCallback(
    async (
      studentText: string,
      teacherBefore: string,
      turnId: string,
      recentHistory: Array<{ role: 'user' | 'assistant'; text: string }>,
      turnCapture?: TurnAudioCapture,
      studentAudioUrl?: string
    ) => {
      const cleanText = studentText.trim();
      const hasAudio = Boolean(turnCapture?.audioWavBase64);
      if (!cleanText && !hasAudio) return;

      let task: Promise<void> | null = null;
      task = (async () => {
        setAnalyzingNotes(true);
        setNotesError('');
        try {
          const activeInterview = interviewConfigRef.current;
          const isInterviewActive = activeInterview.mode === 'interview';
          const effectiveTitle = isInterviewActive
            ? getInterviewModeDisplayTitle(activeInterview)
            : scenarioRef.current.title;
          const wordCount = cleanText ? cleanText.split(/\s+/).filter(Boolean).length : 0;
          const activeSec = (turnCapture?.metrics?.activeSpeechMs ?? 0) / 1000;
          const measuredWpm =
            activeSec >= 0.4 && wordCount > 0 ? Math.round((wordCount / activeSec) * 60) : 0;

          const res = await authFetch('/api/coach/analyze-turn', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              cefrLevel: cefrRef.current,
              scenarioTitle: effectiveTitle,
              lastTeacherText: teacherBefore,
              recentHistory,
              studentText: cleanText,
              ...(turnCapture?.audioWavBase64
                ? {
                    audioBase64: turnCapture.audioWavBase64,
                    audioMimeType: turnCapture.audioMimeType || 'audio/wav',
                  }
                : {}),
              ...(turnCapture?.metrics
                ? {
                    speechMetrics: {
                      ...turnCapture.metrics,
                      wpm: measuredWpm,
                    },
                  }
                : {}),
              ...(isInterviewActive ? { interviewConfig: activeInterview } : {}),
            }),
          });
          const data = await res.json().catch(() => ({}));
          if (!res.ok) {
            setNotesError(typeof data.error === 'string' ? data.error : 'Could not analyze that turn.');
            return;
          }
          if (data.usage) {
            void logAiUsage('coach_chat', data.usage.model, data.usage.estimatedTokens);
          }

          const rawScores = data.scores as Record<string, unknown> | undefined;
          const parseScore = (v: unknown) => {
            const n = Number(v);
            return Number.isFinite(n) ? Math.max(0, Math.min(100, Math.round(n))) : null;
          };
          const pron = parseScore(rawScores?.pronunciation);
          const flu = parseScore(rawScores?.fluency);
          const gram = parseScore(rawScores?.grammar);
          const voc = parseScore(rawScores?.vocabulary);
          const comp = parseScore(rawScores?.comprehension);

          if (pron === null || flu === null || gram === null || voc === null || comp === null) {
            setNotesError('Turn analysis returned incomplete scores.');
            return;
          }

          const finalStudentText =
            (typeof data.transcribedText === 'string' && data.transcribedText.trim()) ||
            cleanText ||
            '[Spoken audio turn]';

          const nextScores: SpeakingSkillScores = {
            pronunciation: pron,
            fluency: flu,
            grammar: gram,
            vocabulary: voc,
            comprehension: comp,
          };

          const avg = (nextScores.pronunciation + nextScores.fluency + nextScores.grammar + nextScores.vocabulary + nextScores.comprehension) / 5;
          const nextCombo = avg >= 70 ? comboRef.current + 1 : 0;
          comboRef.current = nextCombo;
          setComboStreak(nextCombo);

          const multiplier = nextCombo >= 5 ? 2 : nextCombo >= 3 ? 1.5 : 1;
          const rawXp = Number(data.xpAwarded);
          const earned = Math.round((Number.isFinite(rawXp) ? rawXp : Math.round(avg / 4)) * multiplier);
          sessionXpRef.current += earned;
          setSessionXp(sessionXpRef.current);
          setLastXpPop(earned);
          window.setTimeout(() => setLastXpPop(null), 1600);

          const feedbackItem: LiveCoachingTurnFeedback = {
            turnId,
            studentText: finalStudentText,
            scores: nextScores,
            corrections: Array.isArray(data.corrections) ? data.corrections : [],
            vocabularySuggestions: Array.isArray(data.vocabularySuggestions) ? data.vocabularySuggestions : [],
            pronunciationTip: String(data.pronunciationTip || ''),
            encouragement: String(data.encouragement || ''),
            xpAwarded: earned,
            audioVerified: Boolean(data.audioVerified),
            ...(studentAudioUrl ? { studentAudioUrl } : {}),
            ...(turnCapture?.metrics
              ? {
                  speechMetrics: {
                    durationMs: turnCapture.metrics.durationMs,
                    wpm:
                      Number.isFinite(Number(data.measuredWpm)) && Number(data.measuredWpm) > 0
                        ? Math.round(Number(data.measuredWpm))
                        : measuredWpm,
                    pauseCount: turnCapture.metrics.pauseCount,
                    longestPauseMs: turnCapture.metrics.longestPauseMs,
                  },
                }
              : {}),
          };

          // Preserve all turns cleanly (up to 60) with zero skipping
          const existingIdx = feedbackRef.current.findIndex((f) => f.turnId === turnId);
          const nextFeed =
            existingIdx >= 0
              ? feedbackRef.current.map((f, idx) => (idx === existingIdx ? feedbackItem : f))
              : [feedbackItem, ...feedbackRef.current].slice(0, 60);
          feedbackRef.current = nextFeed;

          const hideLiveNotes =
            interviewConfigRef.current.mode === 'interview' &&
            interviewConfigRef.current.feedbackMode === 'real_interview';
          setFeedbackFeed(nextFeed);
          if (!hideLiveNotes) {
            setUnreadNotes((n) => n + 1);
          }

          // Exact arithmetic mean across all analyzed turns in this session
          const n = nextFeed.length;
          setSkillScores({
            pronunciation: Math.round(nextFeed.reduce((s, f) => s + f.scores.pronunciation, 0) / n),
            fluency: Math.round(nextFeed.reduce((s, f) => s + f.scores.fluency, 0) / n),
            grammar: Math.round(nextFeed.reduce((s, f) => s + f.scores.grammar, 0) / n),
            vocabulary: Math.round(nextFeed.reduce((s, f) => s + f.scores.vocabulary, 0) / n),
            comprehension: Math.round(nextFeed.reduce((s, f) => s + f.scores.comprehension, 0) / n),
          });

          // Attach resolved transcript + subtle coaching data to matching message
          setMessages((prev) => {
            const nextMsgs = prev.map((m) =>
              m.id === turnId
                ? {
                    ...m,
                    text: m.text || finalStudentText,
                    ...(!hideLiveNotes
                      ? {
                          corrections: feedbackItem.corrections,
                          grammarScore: nextScores.grammar,
                          pronunciationTip: feedbackItem.pronunciationTip,
                        }
                      : {}),
                  }
                : m
            );
            messagesRef.current = nextMsgs;
            return nextMsgs;
          });
        } catch (err) {
          setNotesError(err instanceof Error ? err.message : 'Unable to reach Coach Notes right now.');
        } finally {
          if (task) {
            inFlightTurnPromisesRef.current.delete(task);
          }
          setAnalyzingNotes(inFlightTurnPromisesRef.current.size > 0);
        }
      })();

      inFlightTurnPromisesRef.current.add(task);
      setAnalyzingNotes(true);
      await task;
    },
    []
  );

  const finalizeAndSummarize = useCallback(
    async (reasonNotice?: string) => {
      if (isEndingRef.current) return;
      isEndingRef.current = true;

      const finalElapsed = sessionStartMsRef.current
        ? Math.max(5, Math.round((Date.now() - sessionStartMsRef.current) / 1000))
        : frozenElapsedRef.current || elapsedSeconds;
      sessionStartMsRef.current = 0;
      frozenElapsedRef.current = finalElapsed;
      setElapsedSeconds(finalElapsed);

      stopAllHardware();

      if (reasonNotice) {
        setNotice(reasonNotice);
      }

      // Wait for all in-flight per-turn acoustic & linguistic evaluations before computing final report (no skipping!)
      if (inFlightTurnPromisesRef.current.size > 0) {
        setPhase('summarizing');
        await Promise.race([
          Promise.allSettled(Array.from(inFlightTurnPromisesRef.current)),
          new Promise<void>((resolve) => window.setTimeout(resolve, 9000)),
        ]);
      }

      const history = messagesRef.current;
      const studentTurns = history.filter((m) => m.role === 'user').length;

      // Always persist daily speaking time even for short calls (never decrease same-day counters)
      const safeElapsed = Math.max(5, Math.min(14400, Math.round(finalElapsed)));
      const nextSecondsToday = Math.max(
        secondsUsedToday,
        Math.min(limitSeconds, secondsUsedToday + safeElapsed)
      );
      const nextMinutesToday = Math.max(
        minutesUsedToday,
        Math.min(limitMinutes, Math.ceil(nextSecondsToday / 60))
      );

      if (history.length < 2 || studentTurns < 1) {
        if (user && isVerified && safeElapsed >= 10) {
          try {
            await updateLocalAndRemoteProfile({
              speakingSecondsToday: nextSecondsToday,
              speakingMinutesToday: nextMinutesToday,
              speakingMinutesDate: today,
            });
          } catch (err) {
            console.warn('Could not persist short-call speaking time:', err);
          }
        }
        setPhase('lobby');
        setOrbState('idle');
        if (!reasonNotice) {
          setNotice('Session ended. Speak at least one turn next time to receive a full skill report!');
        }
        isEndingRef.current = false;
        return;
      }

      setPhase('summarizing');
      setOrbState('idle');
      setError('');

      try {
        const activeInterview = interviewConfigRef.current;
        const isInterviewActive = activeInterview.mode === 'interview';
        const effectiveSummaryTitle = isInterviewActive
          ? `[CS Interview] ${getInterviewModeDisplayTitle(activeInterview)}`.slice(0, 100)
          : scenarioRef.current.title;
        const turnEvaluations = [...feedbackRef.current].reverse().map((f) => ({
          studentText: f.studentText,
          scores: f.scores,
          audioVerified: Boolean(f.audioVerified),
          speechMetrics: f.speechMetrics,
        }));
        const res = await authFetch('/api/coach/summary', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            scenarioTitle: effectiveSummaryTitle,
            cefrLevel: cefrRef.current,
            messages: history.map((m) => ({ role: m.role, text: m.text })),
            turnEvaluations,
            ...(isInterviewActive ? { interviewConfig: activeInterview } : {}),
          }),
        });
        const data = (await res.json().catch(() => ({}))) as Record<string, any>;
        if (!res.ok) {
          const fallbackMsg =
            res.status === 504
              ? 'The AI coach took too long to generate your summary. Please try again.'
              : res.status === 502 || res.status === 503
                ? 'AI Speaking Coach is temporarily unavailable. Please try again shortly.'
                : 'Could not generate session summary.';
          throw new Error(typeof data.error === 'string' ? data.error : fallbackMsg);
        }
        if (data.usage) {
          void logAiUsage('coach_summary', data.usage.model, data.usage.estimatedTokens);
        }

        const requireScore = (val: unknown, label: string) => {
          const n = Number(val);
          if (!Number.isFinite(n)) {
            throw new Error(`Incomplete speaking evaluation returned for ${label}.`);
          }
          return Math.max(0, Math.min(100, Math.round(n)));
        };

        const totalXp = Math.min(2000, Math.max(40, Math.round(sessionXpRef.current + 35)));
        const pronunciationScore = requireScore(data.pronunciationScore, 'pronunciation');
        const fluencyScore = requireScore(data.fluencyScore, 'fluency');
        const grammarAccuracy = requireScore(data.grammarAccuracy, 'grammar');
        const vocabularyScore = requireScore(data.vocabularyScore, 'vocabulary');
        const comprehensionScore = requireScore(data.comprehensionScore, 'comprehension');
        const overallScore = Math.round(
          (pronunciationScore + fluencyScore + grammarAccuracy + vocabularyScore + comprehensionScore) / 5
        );

        const sessionSummary: SessionSummary = {
          overallScore,
          pronunciationScore,
          fluencyScore,
          grammarAccuracy,
          vocabularyScore,
          comprehensionScore,
          vocabularyRange: String(data.vocabularyRange || `${cefrRef.current} conversational`),
          summary: String(data.summary || 'Great live speaking practice!'),
          strengths: Array.isArray(data.strengths) ? data.strengths.map(String).slice(0, 6) : [],
          focusAreas: Array.isArray(data.focusAreas) ? data.focusAreas.map(String).slice(0, 6) : [],
          keyCorrections: Array.isArray(data.keyCorrections) ? data.keyCorrections : [],
          recommendedNextTopic: String(data.recommendedNextTopic || ''),
          xpEarned: totalXp,
          durationSeconds: safeElapsed,
          turnsCompleted: studentTurns,
        };

        setSummary(sessionSummary);
        setInterviewReport(
          data.interviewReport && typeof data.interviewReport === 'object'
            ? (data.interviewReport as InterviewCompletionReport)
            : null
        );
        setPhase('summary');
        sound.playSuccess();

        const prevSessionWeight = Math.min(6, Math.max(0, profile?.speakingSessionsCount ?? 0));
        const avgWithPrev = (prev: number | undefined, next: number) => {
          const p = Number(prev);
          return Number.isFinite(p) && p > 0 && prevSessionWeight > 0
            ? Math.round((p * prevSessionWeight + next) / (prevSessionWeight + 1))
            : next;
        };

        if (user && isVerified) {
          if (sessionIdRef.current) {
            await updateDoc(doc(db, 'speakingSessions', sessionIdRef.current), {
              scenarioTitle: (
                interviewConfigRef.current.mode === 'interview'
                  ? `[CS Interview] ${getInterviewModeDisplayTitle(interviewConfigRef.current)}`
                  : scenarioRef.current.title
              ).slice(0, 120),
              cefrLevel: cefrRef.current,
              status: 'completed',
              messageCount: Math.min(500, history.length),
              durationSeconds: safeElapsed,
              overallScore: sessionSummary.overallScore,
              grammarAccuracy: sessionSummary.grammarAccuracy,
              pronunciationScore: sessionSummary.pronunciationScore,
              fluencyScore: sessionSummary.fluencyScore,
              vocabularyScore: sessionSummary.vocabularyScore,
              comprehensionScore: sessionSummary.comprehensionScore,
              correctionsCount: Math.min(200, sessionSummary.keyCorrections.length),
              recommendedNextTopic: sessionSummary.recommendedNextTopic.slice(0, 160),
              summary: sessionSummary.summary.slice(0, 1500),
              strengths: sessionSummary.strengths.slice(0, 6),
              focusAreas: sessionSummary.focusAreas.slice(0, 6),
              xpEarned: totalXp,
              updatedAt: serverTimestamp(),
            });
          }

          await addDoc(collection(db, 'activities'), {
            userId: user.uid,
            type: 'speaking',
            title: (
              interviewConfigRef.current.mode === 'interview'
                ? `[CS Interview] ${getInterviewModeDisplayTitle(interviewConfigRef.current)}`
                : `Live voice: ${scenarioRef.current.title}`
            ).slice(0, 160),
            xpEarned: totalXp,
            score: sessionSummary.overallScore,
            createdAt: serverTimestamp(),
          });

          await updateLocalAndRemoteProfile({
            xp: (profile?.xp ?? 0) + totalXp,
            speakingSessionsCount: (profile?.speakingSessionsCount ?? 0) + 1,
            speakingSecondsToday: nextSecondsToday,
            speakingMinutesToday: nextMinutesToday,
            speakingMinutesDate: today,
            grammarAccuracy: avgWithPrev(profile?.grammarAccuracy, sessionSummary.grammarAccuracy),
            pronunciationScore: avgWithPrev(profile?.pronunciationScore, sessionSummary.pronunciationScore),
            fluencyScore: avgWithPrev(profile?.fluencyScore, sessionSummary.fluencyScore),
            vocabularyScore: avgWithPrev(profile?.vocabularyScore, sessionSummary.vocabularyScore),
            comprehensionScore: avgWithPrev(profile?.comprehensionScore, sessionSummary.comprehensionScore),
          });
        }
      } catch (err) {
        sound.playError();
        let friendlyError = 'Unable to generate session summary.';
        if (err instanceof Error) {
          try {
            const parsed = JSON.parse(err.message) as { error?: string };
            friendlyError = parsed.error ? 'Could not save your session stats right now.' : err.message;
          } catch {
            friendlyError = err.message;
          }
        }
        setError(friendlyError);
        setPhase('summary');

        // Only build an aggregate report from real analyzed turns; never invent fake 80% scores
        const analyzedTurns = feedbackRef.current;
        if (analyzedTurns.length > 0) {
          const count = analyzedTurns.length;
          const pronAvg = Math.round(analyzedTurns.reduce((s, f) => s + f.scores.pronunciation, 0) / count);
          const fluAvg = Math.round(analyzedTurns.reduce((s, f) => s + f.scores.fluency, 0) / count);
          const gramAvg = Math.round(analyzedTurns.reduce((s, f) => s + f.scores.grammar, 0) / count);
          const vocAvg = Math.round(analyzedTurns.reduce((s, f) => s + f.scores.vocabulary, 0) / count);
          const compAvg = Math.round(analyzedTurns.reduce((s, f) => s + f.scores.comprehension, 0) / count);
          const overallAvg = Math.round((pronAvg + fluAvg + gramAvg + vocAvg + compAvg) / 5);
          const realCorrections = analyzedTurns.flatMap((f) => f.corrections).slice(0, 6);
          setSummary({
            overallScore: overallAvg,
            pronunciationScore: pronAvg,
            fluencyScore: fluAvg,
            grammarAccuracy: gramAvg,
            vocabularyScore: vocAvg,
            comprehensionScore: compAvg,
            vocabularyRange: `${cefrRef.current} turn-verified`,
            summary: `Full examiner summary could not be loaded (${friendlyError}). Scores below reflect the exact average across your ${count} analyzed speaking turn${count > 1 ? 's' : ''}.`,
            strengths: analyzedTurns
              .map((f) => f.encouragement)
              .filter(Boolean)
              .slice(0, 3),
            focusAreas: realCorrections.map((c) => c.explanation).filter(Boolean).slice(0, 3),
            keyCorrections: realCorrections,
            recommendedNextTopic: 'Retry summary or start a new session to get full topic recommendations.',
            xpEarned: Math.min(2000, Math.max(0, Math.round(sessionXpRef.current))),
            durationSeconds: safeElapsed,
            turnsCompleted: studentTurns,
          });
        } else {
          setSummary(null);
        }
      } finally {
        isEndingRef.current = false;
      }
    },
    [
      elapsedSeconds,
      isVerified,
      limitMinutes,
      limitSeconds,
      minutesUsedToday,
      profile,
      secondsUsedToday,
      stopAllHardware,
      today,
      updateLocalAndRemoteProfile,
      user,
    ]
  );

  const applyInterviewModeTransition = useCallback(
    (next: InterviewConfigPayload, bannerNotice?: string) => {
      interviewConfigRef.current = next;
      setInterviewConfig(next);
      liveClientRef.current?.updateContext({ interviewConfig: next });
      if (next.mode === 'interview' && next.feedbackMode === 'real_interview') {
        setUnreadNotes(0);
        setPanelTab('transcript');
      }
      if (bannerNotice) {
        setNotice(bannerNotice);
        window.setTimeout(() => setNotice(''), 4200);
      }
    },
    []
  );

  const checkAndHandleRoleplayIntent = useCallback(
    (studentText: string): boolean => {
      const current = interviewConfigRef.current;
      const detected = detectInterviewRoleplayIntent(studentText, current.mode === 'interview');
      if (detected.action === 'none') return false;

      if (detected.action === 'exit') {
        applyInterviewModeTransition(
          { mode: 'normal' },
          'Returned to Normal Coach Mode.'
        );
        return true;
      }

      const nextPhase: InterviewRoleplayPhase =
        detected.phase ?? (detected.action === 'switch_scenario' ? 'customer_scenario' : 'hr_interview');
      const nextFeedback: InterviewFeedbackMode =
        detected.feedbackMode ??
        (current.mode === 'interview' && current.feedbackMode
          ? current.feedbackMode
          : interviewFeedbackPrefRef.current);
      const nextConfig: InterviewConfigPayload = {
        mode: 'interview',
        feedbackMode: nextFeedback,
        phase: nextPhase,
        ...(nextPhase === 'customer_scenario'
          ? { activeScenarioId: detected.scenarioId ?? 'internet_outage' }
          : {}),
      };
      const label = getInterviewModeDisplayTitle(nextConfig);
      applyInterviewModeTransition(
        nextConfig,
        `Switched to ${label} (${nextFeedback === 'real_interview' ? 'Real Interview — feedback saved for the end' : 'Practice Mode'}). Say "exit interview" anytime to return.`
      );
      return true;
    },
    [applyInterviewModeTransition]
  );

  const buildLiveResumeContext = useCallback((): string => {
    const recent = messagesRef.current.slice(-6);
    if (recent.length === 0) return '';
    return recent
      .map((m) => `${m.role === 'user' ? 'Student' : coachRef.current.name}: ${m.text}`)
      .join('\n')
      .slice(0, 1200);
  }, []);

  const openLiveConnectionRef = useRef<
    (
      audio: LiveAudioEngine,
      launchInterview: InterviewConfigPayload,
      opts?: { isResume?: boolean; resumeContext?: string }
    ) => void
  >(() => {});

  const activateTurnBasedFallbackRef = useRef<
    (
      openingText: string,
      opts?: { preserveHistory?: boolean; skipOpening?: boolean; reasonNotice?: string }
    ) => void
  >(() => {});

  const attemptSeamlessLiveReconnect = useCallback(
    (reason: string) => {
      if (isEndingRef.current || voiceEngineRef.current === 'turn_based') return;
      if (isReconnectingRef.current) return;

      const audio = audioRef.current;
      if (!audio || !audio.isRunning()) {
        activateTurnBasedFallbackRef.current('', {
          preserveHistory: true,
          skipOpening: true,
          reasonNotice:
            'Audio line interrupted — switched to Turn-Based Voice Mode so you can continue smoothly.',
        });
        return;
      }

      if (reconnectAttemptsRef.current >= 2) {
        activateTurnBasedFallbackRef.current('', {
          preserveHistory: true,
          skipOpening: true,
          reasonNotice:
            'Switched to Turn-Based Voice Mode so you can keep talking without interruptions.',
        });
        return;
      }

      reconnectAttemptsRef.current += 1;
      isReconnectingRef.current = true;
      liveReadyRef.current = false;

      if (connectTimeoutRef.current !== null) {
        window.clearTimeout(connectTimeoutRef.current);
        connectTimeoutRef.current = null;
      }
      if (liveClientRef.current) {
        liveClientRef.current.end();
        liveClientRef.current = null;
      }

      setError('');
      setNotice(reason || `Reconnecting ${coachRef.current.name}...`);
      setOrbState('connecting');

      if (reconnectTimerRef.current !== null) {
        window.clearTimeout(reconnectTimerRef.current);
      }
      reconnectTimerRef.current = window.setTimeout(() => {
        reconnectTimerRef.current = null;
        if (isEndingRef.current || voiceEngineRef.current === 'turn_based') return;
        const activeAudio = audioRef.current;
        if (!activeAudio || !activeAudio.isRunning()) return;
        openLiveConnectionRef.current(activeAudio, interviewConfigRef.current, {
          isResume: true,
          resumeContext: buildLiveResumeContext(),
        });
      }, 350);
    },
    [buildLiveResumeContext]
  );

  const openLiveConnection = useCallback(
    (
      audio: LiveAudioEngine,
      launchInterview: InterviewConfigPayload,
      opts?: { isResume?: boolean; resumeContext?: string }
    ) => {
      const isResume = Boolean(opts?.isResume);
      if (connectTimeoutRef.current !== null) {
        window.clearTimeout(connectTimeoutRef.current);
        connectTimeoutRef.current = null;
      }
      if (liveClientRef.current) {
        liveClientRef.current.end();
        liveClientRef.current = null;
      }

      const client = new GeminiLiveClient({
        onReady: () => {
          if (connectTimeoutRef.current !== null) {
            window.clearTimeout(connectTimeoutRef.current);
            connectTimeoutRef.current = null;
          }
          liveReadyRef.current = true;
          isReconnectingRef.current = false;
          if (!isResume) {
            reconnectAttemptsRef.current = 0;
            sound.playMicToggle(true);
            sessionStartMsRef.current = Date.now();
            void logAiUsage('coach_live', 'gemini-4-live', 450);
          } else {
            if (!sessionStartMsRef.current) {
              sessionStartMsRef.current = Date.now();
            }
            setNotice('');
          }
          setError('');
          setPhase('live');
          setOrbState(mutedRef.current ? 'muted' : 'listening');

          if (timerRef.current !== null) {
            window.clearInterval(timerRef.current);
          }
          timerRef.current = window.setInterval(() => {
            const secs = Math.floor((Date.now() - sessionStartMsRef.current) / 1000);
            setElapsedSeconds(secs);
            setRemainingSeconds(Math.max(0, secondsRemainingToday - secs));
          }, 500);
        },
        onAudio: (base64) => {
          audio.enqueuePcm24kBase64(base64);
        },
        onInputTranscript: (text) => {
          setLiveStudentText(text);
        },
        onOutputTranscript: (text) => {
          setLiveCoachText(text);
        },
        onInterrupted: (partial) => {
          audio.interruptPlayback();
          if (speakingHoldTimerRef.current !== null) {
            window.clearTimeout(speakingHoldTimerRef.current);
            speakingHoldTimerRef.current = null;
          }
          setOrbState('interrupted');
          if (partial) {
            const interruptedMsg: CoachMessage = {
              id: `a_int_${Date.now()}`,
              role: 'assistant',
              text: partial,
              interrupted: true,
            };
            messagesRef.current = [...messagesRef.current, interruptedMsg];
            setMessages(messagesRef.current);
            lastTeacherTextRef.current = partial;
          }
          setLiveCoachText('');
          if (interruptedResetRef.current !== null) {
            window.clearTimeout(interruptedResetRef.current);
          }
          interruptedResetRef.current = window.setTimeout(() => {
            setOrbState(mutedRef.current ? 'muted' : 'listening');
          }, 900);
        },
        onTurnComplete: (studentFinal, teacherFinal) => {
          reconnectAttemptsRef.current = 0;
          const turnCapture = audioRef.current?.flushTurnAudioCapture();
          const hasAudioTurn = Boolean(turnCapture?.audioWavBase64);
          let studentAudioUrl: string | undefined;
          if (turnCapture?.audioWavBase64) {
            try {
              studentAudioUrl = wavBase64ToObjectUrl(turnCapture.audioWavBase64, 'audio/wav');
              createdAudioUrlsRef.current.push(studentAudioUrl);
            } catch {
              studentAudioUrl = undefined;
            }
          }
          const teacherBefore = lastTeacherTextRef.current;
          const additions: CoachMessage[] = [];
          let studentMsgId = '';
          if (studentFinal || hasAudioTurn) {
            studentMsgId = `u_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
            additions.push({
              id: studentMsgId,
              role: 'user',
              text: studentFinal,
              ...(studentAudioUrl ? { studentAudioUrl } : {}),
            });
            if (studentFinal) {
              void persistMessage('user', studentFinal);
            }
          }
          if (teacherFinal) {
            const teacherMsgId = `a_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
            additions.push({ id: teacherMsgId, role: 'assistant', text: teacherFinal });
            lastTeacherTextRef.current = teacherFinal;
            void persistMessage('assistant', teacherFinal);
          }

          const recentBefore = messagesRef.current
            .slice(-6)
            .map((m) => ({ role: m.role, text: m.text }));

          if (additions.length > 0) {
            messagesRef.current = [...messagesRef.current, ...additions];
            setMessages(messagesRef.current);
          }
          setLiveStudentText('');
          setLiveCoachText('');

          if (studentMsgId) {
            if (studentFinal) {
              checkAndHandleRoleplayIntent(studentFinal);
            }
            void analyzeStudentTurn(
              studentFinal,
              teacherBefore,
              studentMsgId,
              recentBefore,
              turnCapture,
              studentAudioUrl
            );
          }
        },
        onLevelUpdated: (level) => {
          setNotice(`Adapted live pace & vocabulary to CEFR ${level}.`);
          window.setTimeout(() => setNotice(''), 3000);
        },
        onStyleUpdated: (style) => {
          const found = COACHING_STYLES.find((s) => s.id === style);
          setNotice(`Conversation feel switched to ${found?.label ?? style}.`);
          window.setTimeout(() => setNotice(''), 3000);
        },
        onCameraModeUpdated: (enabled) => {
          setNotice(
            enabled
              ? `${coachRef.current.name} can now see your live camera feed for multimodal coaching.`
              : 'Camera vision turned off — continuing in voice mode.'
          );
          window.setTimeout(() => setNotice(''), 3200);
        },
        onInterviewModeUpdated: (cfg) => {
          interviewConfigRef.current = cfg;
          setInterviewConfig(cfg);
        },
        onReconnectNeeded: () => {
          reconnectAttemptsRef.current = 0;
          attemptSeamlessLiveReconnect(`Refreshing ${coachRef.current.name}'s live voice link...`);
        },
        onLimitWarning: (rem) => {
          setNotice(
            rem >= 100
              ? '2 minutes left today — wrap up your thought naturally!'
              : '30 seconds left in today’s session.'
          );
        },
        onLimitReached: () => {
          void finalizeAndSummarize(
            `Great session! You completed your ${limitMinutes}-minute daily speaking limit.`
          );
        },
        onError: (message, code) => {
          if (connectTimeoutRef.current !== null) {
            window.clearTimeout(connectTimeoutRef.current);
            connectTimeoutRef.current = null;
          }
          if (isEndingRef.current || voiceEngineRef.current === 'turn_based') return;

          const isRegionBlocked =
            code === 'LOCATION_NOT_SUPPORTED' || /location is not supported/i.test(message);
          if (isRegionBlocked) {
            markLiveRegionUnsupported();
            const hasHistory = messagesRef.current.length > 0;
            const opening =
              launchInterview.mode === 'interview'
                ? getInterviewOpeningLine(launchInterview, cefrRef.current, coachRef.current.name)
                : scenarioRef.current.openingLine;
            activateTurnBasedFallbackRef.current(opening, {
              preserveHistory: hasHistory,
              skipOpening: hasHistory,
            });
            return;
          }

          if (phaseRef.current === 'connecting' && !isResume && messagesRef.current.length === 0) {
            sound.playError();
            setError(message);
            stopAllHardware();
            setPhase('lobby');
            setOrbState('idle');
            return;
          }

          isReconnectingRef.current = false;
          attemptSeamlessLiveReconnect(`Reconnecting ${coachRef.current.name}...`);
        },
        onClosed: () => {
          if (connectTimeoutRef.current !== null) {
            window.clearTimeout(connectTimeoutRef.current);
            connectTimeoutRef.current = null;
          }
          if (
            isEndingRef.current ||
            voiceEngineRef.current === 'turn_based' ||
            isReconnectingRef.current
          ) {
            return;
          }

          if (phaseRef.current === 'connecting' && !isResume && messagesRef.current.length === 0) {
            stopAllHardware();
            setPhase('lobby');
            setOrbState('idle');
            setError(
              (prev) =>
                prev ||
                `Live connection to ${coachRef.current.name} closed before starting. Please check your connection and try again.`
            );
            return;
          }

          attemptSeamlessLiveReconnect(`Reconnecting ${coachRef.current.name}...`);
        },
      });
      liveClientRef.current = client;

      connectTimeoutRef.current = window.setTimeout(() => {
        if (!liveReadyRef.current && !isEndingRef.current && voiceEngineRef.current === 'live') {
          isReconnectingRef.current = false;
          if (!isResume && messagesRef.current.length === 0) {
            sound.playError();
            stopAllHardware();
            setPhase('lobby');
            setOrbState('idle');
            setError(
              `Could not reach ${coachRef.current.name} on the live voice server. Please check your connection and try again.`
            );
          } else {
            attemptSeamlessLiveReconnect(`Reconnecting ${coachRef.current.name}...`);
          }
        }
      }, 15000);

      const isInterviewLaunch = launchInterview.mode === 'interview';
      client.connect({
        coachName: coachRef.current.name,
        coachPersona: coachRef.current.personaPrompt,
        voice: coachRef.current.voice,
        scenarioTitle: isInterviewLaunch
          ? getInterviewModeDisplayTitle(launchInterview)
          : scenarioRef.current.title,
        scenarioPrompt: isInterviewLaunch
          ? launchInterview.phase === 'customer_scenario'
            ? getCustomerScenarioById(launchInterview.activeScenarioId).summary
            : 'Realistic international customer service job interview conducted by an HR recruiter.'
          : scenarioRef.current.prompt,
        missionGoal: isInterviewLaunch
          ? launchInterview.phase === 'customer_scenario'
            ? getCustomerScenarioById(launchInterview.activeScenarioId).deescalationGoal
            : 'Answer interview questions clearly, calmly, and professionally using natural American English.'
          : scenarioRef.current.missionGoal,
        openingLine: isInterviewLaunch
          ? getInterviewOpeningLine(launchInterview, cefrRef.current, coachRef.current.name)
          : scenarioRef.current.openingLine,
        cefrLevel: cefrRef.current,
        coachingStyle: styleRef.current,
        adaptiveFocusHint: adaptiveHintRef.current || undefined,
        studentName: profile?.displayName?.split(' ')[0] || '',
        remainingSeconds: secondsRemainingToday,
        maxLimitSeconds: limitSeconds,
        cameraEnabled: Boolean(cameraRef.current?.isActive()),
        isResume,
        resumeContext: opts?.resumeContext,
        ...(isInterviewLaunch ? { interviewConfig: launchInterview } : {}),
      });
    },
    [
      analyzeStudentTurn,
      attemptSeamlessLiveReconnect,
      checkAndHandleRoleplayIntent,
      finalizeAndSummarize,
      limitMinutes,
      limitSeconds,
      persistMessage,
      profile?.displayName,
      secondsRemainingToday,
      stopAllHardware,
    ]
  );

  openLiveConnectionRef.current = openLiveConnection;

  const startLiveSession = async (overrideInterview?: InterviewConfigPayload) => {
    setError('');
    setNotice('');
    setSummary(null);
    setInterviewReport(null);

    const launchInterview: InterviewConfigPayload = overrideInterview ?? { mode: 'normal' };
    interviewConfigRef.current = launchInterview;
    setInterviewConfig(launchInterview);

    if (limitReached) {
      setError(`You reached today's ${limitMinutes}-minute speaking limit. Great work — come back tomorrow!`);
      return;
    }

    isEndingRef.current = false;
    isReconnectingRef.current = false;
    reconnectAttemptsRef.current = 0;
    frozenElapsedRef.current = 0;
    liveReadyRef.current = false;
    voiceEngineRef.current = 'live';
    setVoiceEngine('live');
    sound.unlock();
    unlockTurnBasedPlayback();
    setMessages([]);
    messagesRef.current = [];
    feedbackRef.current = [];
    setFeedbackFeed([]);
    setLiveStudentText('');
    setLiveCoachText('');
    setUnreadNotes(0);
    setAnalyzingNotes(false);
    setNotesError('');
    revokeAllCapturedAudio();
    setSessionXp(0);
    sessionXpRef.current = 0;
    setComboStreak(0);
    comboRef.current = 0;
    setSkillScores({ pronunciation: 0, fluency: 0, grammar: 0, vocabulary: 0, comprehension: 0 });
    setMuted(false);
    mutedRef.current = false;
    setElapsedSeconds(0);
    setRemainingSeconds(secondsRemainingToday);
    setPhase('connecting');
    setOrbState('connecting');

    // Create active Firestore session record in background (never block mic/WS handshake)
    sessionIdRef.current = null;
    if (user && isVerified) {
      void addDoc(collection(db, 'speakingSessions'), {
        userId: user.uid,
        coachId: selectedCoach.id.slice(0, 40),
        coachName: selectedCoach.name.slice(0, 60),
        scenarioTitle: (
          launchInterview.mode === 'interview'
            ? `[CS Interview] ${getInterviewModeDisplayTitle(launchInterview)}`
            : selectedScenario.title
        ).slice(0, 120),
        cefrLevel,
        mode: 'live_voice',
        status: 'active',
        messageCount: 0,
        durationSeconds: 0,
        overallScore: 0,
        grammarAccuracy: 0,
        pronunciationScore: 0,
        fluencyScore: 0,
        vocabularyScore: 0,
        comprehensionScore: 0,
        correctionsCount: 0,
        xpEarned: 0,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      })
        .then((ref) => {
          sessionIdRef.current = ref.id;
        })
        .catch((err) => {
          console.warn('Could not persist active session:', err);
        });
    }

    // Persist latest coach/level/style selection in local Category Service cache
    categoryService.saveCoachPreferences({
      coachId: selectedCoach.id,
      cefrLevel,
      coachingStyle,
      scenarioCategory: selectedCategory,
      scenarioId: selectedScenario.id,
    });

    // Skip doomed Live API mic+WS handshake when this server region already reported LOCATION_NOT_SUPPORTED
    if (cachedLiveRegionUnsupported && activateTurnBasedFallbackRef.current) {
      const opening =
        launchInterview.mode === 'interview'
          ? getInterviewOpeningLine(launchInterview, cefrLevel, selectedCoach.name)
          : selectedScenario.openingLine;
      activateTurnBasedFallbackRef.current(opening);
      return;
    }

    // 1. Start microphone & unlock 24kHz Web Audio output FIRST inside the user gesture,
    //    so WebSocket onopen can never fire before handlers are attached.
    const audio = new LiveAudioEngine({
      onMicPcmBase64: (base64) => {
        liveClientRef.current?.sendAudioPcm(base64);
      },
      onInputLevel: (lvl) => {
        const now = performance.now();
        if (lvl === 0 || now - lastInputMeterMsRef.current >= 60) {
          lastInputMeterMsRef.current = now;
          setInputLevel(lvl);
        }
      },
      onOutputLevel: (lvl) => {
        const now = performance.now();
        if (lvl === 0 || now - lastOutputMeterMsRef.current >= 60) {
          lastOutputMeterMsRef.current = now;
          setOutputLevel(lvl);
        }
        const activePlayback = audio.hasActivePlayback();
        if (lvl > 0.032 || activePlayback) {
          if (speakingHoldTimerRef.current !== null) {
            window.clearTimeout(speakingHoldTimerRef.current);
            speakingHoldTimerRef.current = null;
          }
          setOrbState('speaking');
        } else if (mutedRef.current) {
          if (speakingHoldTimerRef.current !== null) {
            window.clearTimeout(speakingHoldTimerRef.current);
            speakingHoldTimerRef.current = null;
          }
          setOrbState('muted');
        } else if (speakingHoldTimerRef.current === null) {
          speakingHoldTimerRef.current = window.setTimeout(() => {
            speakingHoldTimerRef.current = null;
            if (isEndingRef.current || voiceEngineRef.current !== 'live') return;
            if (!audio.hasActivePlayback()) {
              setOrbState((cur) =>
                cur === 'interrupted' || cur === 'connecting'
                  ? cur
                  : mutedRef.current
                    ? 'muted'
                    : 'listening'
              );
            }
          }, 220);
        }
      },
    });
    audioRef.current = audio;

    try {
      await audio.start();
    } catch {
      sound.playError();
      stopAllHardware();
      setPhase('lobby');
      setOrbState('idle');
      setError('Microphone permission is required for real-time voice coaching. Please allow mic access and try again.');
      return;
    }

    // 2. Open bidirectional Gemini Live WebSocket via Core AI Integration (gemini-live.ts)
    openLiveConnection(audio, launchInterview);
  };

  const toggleCameraFeed = async () => {
    if (cameraEnabled) {
      cameraRef.current?.stop();
      cameraRef.current = null;
      setCameraEnabled(false);
      liveClientRef.current?.updateContext({ cameraEnabled: false });
      return;
    }

    setCameraBusy(true);
    setError('');
    try {
      const cam = new LiveCameraEngine();
      cameraRef.current = cam;
      await cam.start(
        cameraVideoRef.current,
        (base64Jpeg, mimeType) => {
          liveClientRef.current?.sendVideoFrame(base64Jpeg, mimeType);
        },
        1200
      );
      setCameraEnabled(true);
      categoryService.saveCoachPreferences({ cameraPreferred: true });
      liveClientRef.current?.updateContext({ cameraEnabled: true });
      window.setTimeout(() => {
        cam.attachVideoElement(cameraVideoRef.current);
      }, 60);
    } catch {
      cameraRef.current?.stop();
      cameraRef.current = null;
      setCameraEnabled(false);
      setError('Camera permission was denied or no webcam was found. Voice coaching continues normally.');
    } finally {
      setCameraBusy(false);
    }
  };

  const unlockTurnBasedPlayback = useCallback(() => {
    if (!pcmPlayerRef.current) {
      pcmPlayerRef.current = new PcmStreamPlayer({
        onLevel: (lvl) => {
          const now = performance.now();
          if (lvl === 0 || now - lastOutputMeterMsRef.current >= 55) {
            lastOutputMeterMsRef.current = now;
            setOutputLevel(lvl);
          }
        },
        onPlaybackFinished: () => {
          setOutputLevel(0);
          if (voiceEngineRef.current === 'turn_based' && !isEndingRef.current) {
            setOrbState('listening');
          }
        },
      });
    }
    pcmPlayerRef.current.unlock();

    if (!tbTtsAudioRef.current) {
      const el = new Audio();
      el.setAttribute('playsinline', 'true');
      tbTtsAudioRef.current = el;
    }
    // Unlock HTMLAudioElement silently inside user gesture for Safari/Chrome autoplay policies
    const audioEl = tbTtsAudioRef.current;
    if (audioEl.paused && !audioEl.src) {
      try {
        audioEl.muted = true;
        audioEl.src = 'data:audio/wav;base64,UklGRigAAABXQVZFZm10IBIAAAABAAEARKwAAIhYAQACABAAAABkYXRhAgAAAAEA';
        void audioEl.play().then(() => {
          audioEl.pause();
          audioEl.currentTime = 0;
          audioEl.src = '';
          audioEl.muted = false;
        }).catch(() => {
          audioEl.src = '';
          audioEl.muted = false;
        });
      } catch {
        audioEl.muted = false;
      }
    }
  }, []);

  const speakWithBrowserSpeech = useCallback(
    (clean: string, coach: CoachPersona, token: number) => {
      if (typeof window === 'undefined' || !('speechSynthesis' in window)) {
        if (voiceEngineRef.current === 'turn_based' && !isEndingRef.current) {
          setOrbState('listening');
        }
        return false;
      }
      try {
        window.speechSynthesis.cancel();
        const utter = new SpeechSynthesisUtterance(clean);
        utter.lang = 'en-US';
        utter.rate = 1.06;
        utter.pitch = 1.0;

        const voices = window.speechSynthesis.getVoices();
        if (voices.length > 0) {
          const isFemale = coach.id !== 'marcus';
          const preferred = voices.find((v) => {
            const name = v.name.toLowerCase();
            if (!v.lang.toLowerCase().startsWith('en')) return false;
            return isFemale
              ? /samantha|ava|allison|victoria|jenny|aria|zira|female|google us english/.test(name)
              : /daniel|alex|guy|david|matthew|male/.test(name);
          });
          const enUs = voices.find((v) => v.lang.toLowerCase() === 'en-us');
          const enAny = voices.find((v) => v.lang.toLowerCase().startsWith('en'));
          utter.voice = preferred || enUs || enAny || null;
        }

        utter.onstart = () => {
          if (tbSpeakTokenRef.current === token) {
            setOrbState('speaking');
            setOutputLevel(0.45);
          }
        };
        utter.onend = () => {
          if (tbSpeakTokenRef.current === token) {
            setOutputLevel(0);
            if (voiceEngineRef.current === 'turn_based' && !isEndingRef.current) {
              setOrbState('listening');
            }
          }
        };
        utter.onerror = () => {
          if (tbSpeakTokenRef.current === token) {
            setOutputLevel(0);
            if (voiceEngineRef.current === 'turn_based' && !isEndingRef.current) {
              setOrbState('listening');
            }
          }
        };
        window.speechSynthesis.speak(utter);
        return true;
      } catch {
        setOutputLevel(0);
        if (voiceEngineRef.current === 'turn_based' && !isEndingRef.current) {
          setOrbState('listening');
        }
        return false;
      }
    },
    []
  );

  const runTurnBasedVoiceStream = useCallback(
    async (opts: {
      audioBase64?: string;
      mimeType?: string;
      userMessage?: string;
      isOpeningTurn?: boolean;
      existingUserMsgId?: string;
      teacherBefore?: string;
      priorHistory?: Array<{ role: 'user' | 'assistant'; text: string }>;
    }): Promise<{ reply: string; transcript: string; emptyTranscript?: boolean }> => {
      const speakToken = ++tbSpeakTokenRef.current;

      pcmPlayerRef.current?.stop();
      if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
        try {
          window.speechSynthesis.cancel();
        } catch {
          // ignore
        }
      }
      if (tbTtsAudioRef.current) {
        tbTtsAudioRef.current.pause();
        tbTtsAudioRef.current.src = '';
      }
      if (tbTtsUrlRef.current) {
        URL.revokeObjectURL(tbTtsUrlRef.current);
        tbTtsUrlRef.current = null;
      }

      unlockTurnBasedPlayback();

      const priorHistory =
        opts.priorHistory ??
        messagesRef.current.slice(-10).map((m) => ({
          role: m.role,
          text: m.text,
        }));
      const teacherBefore = opts.teacherBefore ?? lastTeacherTextRef.current;
      const isOpeningTurn = Boolean(opts.isOpeningTurn);
      const skipTts = ttsDailyQuotaHitRef.current;

      const res = await authFetch('/api/coach/voice-turn', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          ...(opts.audioBase64 ? { audioBase64: opts.audioBase64, mimeType: opts.mimeType || 'audio/webm' } : {}),
          ...(opts.userMessage ? { userMessage: opts.userMessage } : {}),
          coachName: coachRef.current.name,
          coachPersona: coachRef.current.personaPrompt,
          scenarioTitle: scenarioRef.current.title,
          scenarioPrompt: scenarioRef.current.prompt,
          cefrLevel: cefrRef.current,
          voice: coachRef.current.voice,
          isOpeningTurn,
          skipTts,
          messages: priorHistory,
          ...(interviewConfigRef.current.mode === 'interview'
            ? { interviewConfig: interviewConfigRef.current }
            : {}),
        }),
      });

      if (!res.ok) {
        const errData = (await res.json().catch(() => ({}))) as { error?: string };
        throw new Error(errData.error || 'Coach could not reply right now.');
      }
      if (!res.body) {
        throw new Error('Streaming response unavailable.');
      }

      const player = pcmPlayerRef.current;
      const playerToken = !skipTts && player ? player.startStream() : 0;
      let resolvedTranscript = opts.userMessage || '';
      let resolvedUserMsgId = opts.existingUserMsgId || '';
      let resolvedReply = '';
      let streamedChunks = 0;
      let endedPlayer = false;
      let browserSpeechStarted = false;
      let emptyTranscript = false;

      const handleEventLine = (rawLine: string) => {
        const line = rawLine.trim();
        if (!line) return;
        let parsed: {
          type?: string;
          transcript?: string;
          delta?: string;
          text?: string;
          reply?: string;
          pcm?: string;
          status?: number;
          error?: string;
          message?: string;
          usage?: { estimatedTokens?: number };
        };
        try {
          parsed = JSON.parse(line);
        } catch {
          return;
        }

        if (tbSpeakTokenRef.current !== speakToken || isEndingRef.current || voiceEngineRef.current !== 'turn_based') {
          return;
        }

        switch (parsed.type) {
          case 'empty_transcript': {
            emptyTranscript = true;
            player?.stop();
            setNotice("Didn't catch any speech — try tapping Speak again or type below.");
            setOrbState('listening');
            break;
          }
          case 'transcript': {
            const cleanTranscript = String(parsed.transcript || '').trim();
            if (!cleanTranscript) break;
            resolvedTranscript = cleanTranscript;
            if (!resolvedUserMsgId) {
              const userMsg: CoachMessage = {
                id: `tb_u_${Date.now()}`,
                role: 'user',
                text: cleanTranscript,
              };
              resolvedUserMsgId = userMsg.id;
              messagesRef.current = [...messagesRef.current, userMsg];
              setMessages(messagesRef.current);
              setLiveStudentText(cleanTranscript);
              void persistMessage('user', cleanTranscript);
              checkAndHandleRoleplayIntent(cleanTranscript);
            }
            break;
          }
          case 'reply_delta': {
            const liveText = String(parsed.text || '');
            if (liveText) {
              setLiveCoachText(liveText);
            }
            break;
          }
          case 'reply': {
            const cleanReply = String(parsed.reply || '').trim();
            if (!cleanReply) break;
            resolvedReply = cleanReply;
            if (parsed.transcript) {
              resolvedTranscript = String(parsed.transcript).trim();
            }
            const assistantMsg: CoachMessage = {
              id: `tb_a_${Date.now()}`,
              role: 'assistant',
              text: cleanReply,
            };
            messagesRef.current = [...messagesRef.current, assistantMsg];
            setMessages(messagesRef.current);
            lastTeacherTextRef.current = cleanReply;
            setLiveCoachText(cleanReply);
            setOrbState('speaking');
            void persistMessage('assistant', cleanReply);
            void logAiUsage(
              'coach_chat',
              'gemini-3.5-flash-lite',
              Math.max(120, Number(parsed.usage?.estimatedTokens || 220))
            );
            if (!isOpeningTurn && resolvedTranscript && resolvedUserMsgId) {
              void analyzeStudentTurn(resolvedTranscript, teacherBefore, resolvedUserMsgId, priorHistory);
            }
            if (skipTts) {
              browserSpeechStarted = speakWithBrowserSpeech(cleanReply, coachRef.current, speakToken);
            }
            break;
          }
          case 'pcm': {
            if (parsed.pcm && player && !skipTts) {
              if (player.enqueuePcmBase64(parsed.pcm, playerToken)) {
                streamedChunks += 1;
              }
            }
            break;
          }
          case 'tts_fallback': {
            if (
              parsed.status === 429 ||
              (parsed.error && /per day|free tier|rate limit|quota/i.test(parsed.error))
            ) {
              ttsDailyQuotaHitRef.current = true;
              setNotice((prev) =>
                prev || 'Cloud voice hit its daily limit — using built-in voice so your coach keeps speaking.'
              );
            }
            player?.stop();
            endedPlayer = true;
            if (resolvedReply && !browserSpeechStarted) {
              browserSpeechStarted = speakWithBrowserSpeech(resolvedReply, coachRef.current, speakToken);
            }
            break;
          }
          case 'done': {
            if (streamedChunks > 0 && player && !endedPlayer) {
              player.markStreamEnded(playerToken);
              endedPlayer = true;
            }
            break;
          }
          case 'error': {
            throw new Error(parsed.message || 'Coach could not reply right now.');
          }
        }
      };

      const reader = res.body.getReader();
      const decoder = new TextDecoder();
      let buffer = '';

      while (true) {
        const { value, done } = await reader.read();
        if (done) break;
        if (tbSpeakTokenRef.current !== speakToken || isEndingRef.current || voiceEngineRef.current !== 'turn_based') {
          void reader.cancel().catch(() => {});
          player?.stop();
          return { reply: resolvedReply, transcript: resolvedTranscript, emptyTranscript };
        }
        buffer += decoder.decode(value, { stream: true });
        let newlineIdx = buffer.indexOf('\n');
        while (newlineIdx !== -1) {
          const line = buffer.slice(0, newlineIdx);
          buffer = buffer.slice(newlineIdx + 1);
          handleEventLine(line);
          if (emptyTranscript) {
            void reader.cancel().catch(() => {});
            return { reply: '', transcript: '', emptyTranscript: true };
          }
          newlineIdx = buffer.indexOf('\n');
        }
      }

      if (buffer.trim()) {
        handleEventLine(buffer);
      }

      if (tbSpeakTokenRef.current === speakToken && !isEndingRef.current && voiceEngineRef.current === 'turn_based') {
        if (streamedChunks > 0 && player && !endedPlayer) {
          player.markStreamEnded(playerToken);
        } else if (resolvedReply && !browserSpeechStarted && streamedChunks === 0) {
          speakWithBrowserSpeech(resolvedReply, coachRef.current, speakToken);
        }
      }

      if (!emptyTranscript && !resolvedReply) {
        throw new Error('Coach did not return a reply. Please try again.');
      }

      return { reply: resolvedReply, transcript: resolvedTranscript, emptyTranscript };
    },
    [analyzeStudentTurn, checkAndHandleRoleplayIntent, persistMessage, speakWithBrowserSpeech, unlockTurnBasedPlayback]
  );

  const activateTurnBasedFallback = useCallback(
    (
      openingText: string,
      opts?: { preserveHistory?: boolean; skipOpening?: boolean; reasonNotice?: string }
    ) => {
      const preserveHistory = Boolean(opts?.preserveHistory);
      const skipOpening = Boolean(opts?.skipOpening);

      if (connectTimeoutRef.current !== null) {
        window.clearTimeout(connectTimeoutRef.current);
        connectTimeoutRef.current = null;
      }
      if (reconnectTimerRef.current !== null) {
        window.clearTimeout(reconnectTimerRef.current);
        reconnectTimerRef.current = null;
      }
      isReconnectingRef.current = false;
      liveReadyRef.current = false;

      if (audioRef.current) {
        audioRef.current.stop();
        audioRef.current = null;
      }
      if (cameraRef.current) {
        cameraRef.current.stop();
        cameraRef.current = null;
      }
      setCameraEnabled(false);
      if (liveClientRef.current) {
        liveClientRef.current.end();
        liveClientRef.current = null;
      }
      setInputLevel(0);
      setOutputLevel(0);

      voiceEngineRef.current = 'turn_based';
      phaseRef.current = 'live';
      unlockTurnBasedPlayback();
      setVoiceEngine('turn_based');
      setError('');
      setNotice(
        opts?.reasonNotice ||
          "Turn-Based Voice Mode active (live streaming isn't supported in this server region). Tap Speak to record or Type below."
      );
      setShowTextBox(true);
      setPhase('live');
      setOrbState(preserveHistory ? 'listening' : 'connecting');

      if (!preserveHistory || !sessionStartMsRef.current) {
        sessionStartMsRef.current = Date.now();
      }
      if (timerRef.current !== null) {
        window.clearInterval(timerRef.current);
      }
      timerRef.current = window.setInterval(() => {
        const secs = Math.floor((Date.now() - sessionStartMsRef.current) / 1000);
        setElapsedSeconds(secs);
        setRemainingSeconds(Math.max(0, secondsRemainingToday - secs));
      }, 500);

      if (preserveHistory || skipOpening) {
        return;
      }

      void (async () => {
        try {
          await runTurnBasedVoiceStream({
            userMessage:
              'We just connected — give me a warm, crisp 1-2 sentence greeting to start the conversation naturally.',
            isOpeningTurn: true,
            priorHistory: [],
          });
        } catch {
          if (voiceEngineRef.current !== 'turn_based' || isEndingRef.current) return;
          const safeOpening =
            openingText.trim() ||
            `Hey! I'm ${coachRef.current.name}. Good to meet you—ready whenever you are!`;
          const msg: CoachMessage = {
            id: `tb_a_${Date.now()}`,
            role: 'assistant',
            text: safeOpening,
          };
          messagesRef.current = [msg];
          setMessages([msg]);
          lastTeacherTextRef.current = safeOpening;
          setLiveCoachText(safeOpening);
          setOrbState('speaking');
          void persistMessage('assistant', safeOpening);
          speakWithBrowserSpeech(safeOpening, coachRef.current, ++tbSpeakTokenRef.current);
        }
      })();
    },
    [persistMessage, runTurnBasedVoiceStream, secondsRemainingToday, speakWithBrowserSpeech, unlockTurnBasedPlayback]
  );

  activateTurnBasedFallbackRef.current = activateTurnBasedFallback;

  const sendTurnBasedUtterance = useCallback(
    async (rawText: string) => {
      const clean = rawText.trim();
      if (!clean || tbBusyRef.current) return;
      tbBusyRef.current = true;
      setTbBusy(true);
      setError('');

      const teacherBefore = lastTeacherTextRef.current;
      const userMsg: CoachMessage = {
        id: `tb_u_${Date.now()}`,
        role: 'user',
        text: clean,
      };
      const priorHistory = messagesRef.current.slice(-10).map((m) => ({
        role: m.role,
        text: m.text,
      }));
      messagesRef.current = [...messagesRef.current, userMsg];
      setMessages(messagesRef.current);
      setLiveStudentText(clean);
      setLiveCoachText('');
      setOrbState('connecting');
      void persistMessage('user', clean);
      checkAndHandleRoleplayIntent(clean);

      try {
        await runTurnBasedVoiceStream({
          userMessage: clean,
          isOpeningTurn: false,
          existingUserMsgId: userMsg.id,
          teacherBefore,
          priorHistory,
        });
      } catch (err) {
        setError(err instanceof Error ? err.message : 'Unable to reach coach right now.');
        setOrbState('listening');
      } finally {
        tbBusyRef.current = false;
        setTbBusy(false);
      }
    },
    [checkAndHandleRoleplayIntent, persistMessage, runTurnBasedVoiceStream]
  );

  const toggleTurnBasedMic = useCallback(async () => {
    unlockTurnBasedPlayback();
    if (tbBusyRef.current) return;
    if (tbRecording) {
      const rec = tbRecorderRef.current;
      if (rec && rec.state !== 'inactive') {
        rec.stop();
      }
      return;
    }
    try {
      tbSpeakTokenRef.current += 1;
      pcmPlayerRef.current?.stop();
      if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
        try {
          window.speechSynthesis.cancel();
        } catch {
          // ignore
        }
      }
      if (tbTtsAudioRef.current) {
        tbTtsAudioRef.current.pause();
      }
      setError('');
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      tbStreamRef.current = stream;
      const mimeType = MediaRecorder.isTypeSupported('audio/webm;codecs=opus')
        ? 'audio/webm;codecs=opus'
        : MediaRecorder.isTypeSupported('audio/webm')
          ? 'audio/webm'
          : '';
      const recorder = mimeType ? new MediaRecorder(stream, { mimeType }) : new MediaRecorder(stream);
      tbRecorderRef.current = recorder;
      tbChunksRef.current = [];
      recorder.ondataavailable = (ev) => {
        if (ev.data.size > 0) tbChunksRef.current.push(ev.data);
      };
      recorder.onerror = () => {
        setTbRecording(false);
        tbBusyRef.current = false;
        setTbBusy(false);
        stream.getTracks().forEach((t) => t.stop());
        tbStreamRef.current = null;
        setOrbState('listening');
        setError('Microphone recording hit a browser error. Please tap Speak again or type below.');
      };
      recorder.onstop = () => {
        setTbRecording(false);
        const chunks = tbChunksRef.current;
        tbChunksRef.current = [];
        stream.getTracks().forEach((t) => t.stop());
        tbStreamRef.current = null;
        if (isEndingRef.current) return;
        if (chunks.length === 0) {
          setNotice('Recording was too short — tap Speak, speak clearly, then tap Done.');
          setOrbState('listening');
          return;
        }
        const blob = new Blob(chunks, { type: recorder.mimeType || 'audio/webm' });
        void (async () => {
          tbBusyRef.current = true;
          setTbBusy(true);
          setOrbState('connecting');
          setLiveCoachText('');
          try {
            const audioBytes = new Uint8Array(await blob.arrayBuffer());
            const audioBase64 = bytesToBase64(audioBytes);
            await runTurnBasedVoiceStream({
              audioBase64,
              mimeType: (blob.type || 'audio/webm').split(';')[0],
              isOpeningTurn: false,
            });
          } catch (err) {
            setError(err instanceof Error ? err.message : 'Voice processing failed.');
            setOrbState('listening');
          } finally {
            tbBusyRef.current = false;
            setTbBusy(false);
          }
        })();
      };
      recorder.start(250);
      setTbRecording(true);
      setOrbState('listening');
      sound.playMicToggle(true);
    } catch {
      setError('Microphone permission denied. Please allow mic access or use Type mode below.');
    }
  }, [runTurnBasedVoiceStream, tbRecording, unlockTurnBasedPlayback]);

  const toggleMute = () => {
    if (voiceEngineRef.current === 'turn_based') {
      void toggleTurnBasedMic();
      return;
    }
    const next = !muted;
    mutedRef.current = next;
    setMuted(next);
    audioRef.current?.setMuted(next);
    sound.playMicToggle(!next);
    setOrbState(next ? 'muted' : 'listening');
  };

  const handleManualInterrupt = useCallback(() => {
    if (voiceEngineRef.current === 'turn_based') {
      tbSpeakTokenRef.current += 1;
      pcmPlayerRef.current?.stop();
      if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
        try {
          window.speechSynthesis.cancel();
        } catch {
          // ignore
        }
      }
      if (tbTtsAudioRef.current) {
        tbTtsAudioRef.current.pause();
      }
      setOutputLevel(0);
      setOrbState('listening');
      setNotice('Coach paused — tap Speak or type your reply!');
      window.setTimeout(() => setNotice(''), 1400);
      return;
    }
    audioRef.current?.interruptPlayback();
    setOrbState(mutedRef.current ? 'muted' : 'interrupted');
    setNotice('Teacher paused — go ahead and speak!');
    window.setTimeout(() => {
      setNotice('');
      setOrbState(mutedRef.current ? 'muted' : 'listening');
    }, 1400);
  }, []);

  // Spacebar shortcut for effortless interruption during live voice calls
  useEffect(() => {
    if (phase !== 'live') return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.code !== 'Space' || e.repeat) return;
      const target = e.target as HTMLElement | null;
      const tag = target?.tagName?.toLowerCase();
      if (tag === 'input' || tag === 'textarea' || tag === 'select' || target?.isContentEditable) return;
      if (audioRef.current?.hasActivePlayback()) {
        e.preventDefault();
        handleManualInterrupt();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [phase, handleManualInterrupt]);

  const handleMidSessionLevelChange = (nextLevel: CefrLevel) => {
    setCefrLevel(nextLevel);
    liveClientRef.current?.updateContext({ cefrLevel: nextLevel });
  };

  const handleMidSessionStyleChange = (nextStyle: CoachingStyle) => {
    setCoachingStyle(nextStyle);
    liveClientRef.current?.updateContext({ coachingStyle: nextStyle });
  };

  const handleTextNudgeSubmit = (e: FormEvent) => {
    e.preventDefault();
    const clean = textDraft.trim();
    if (!clean) return;
    unlockTurnBasedPlayback();
    if (voiceEngineRef.current === 'turn_based') {
      setTextDraft('');
      void sendTurnBasedUtterance(clean);
      return;
    }
    if (!liveClientRef.current?.isReady()) return;
    audioRef.current?.interruptPlayback();
    checkAndHandleRoleplayIntent(clean);
    liveClientRef.current.sendText(clean);
    setTextDraft('');
  };

  const resetToLobby = () => {
    stopAllHardware();
    revokeAllCapturedAudio();
    voiceEngineRef.current = 'live';
    setVoiceEngine('live');
    setPhase('lobby');
    setOrbState('idle');
    setSummary(null);
    setInterviewReport(null);
    interviewConfigRef.current = { mode: 'normal' };
    setInterviewConfig({ mode: 'normal' });
    setError('');
    setNotice('');
    setMessages([]);
    setFeedbackFeed([]);
  };

  const filteredScenarios =
    selectedCategory === 'All'
      ? ROLEPLAY_SCENARIOS
      : ROLEPLAY_SCENARIOS.filter((s) => s.category === selectedCategory);

  const activeEnergy = orbState === 'speaking' ? outputLevel : inputLevel;
  const ringScale = 1 + Math.min(0.45, activeEnergy * 0.52);

  // -------------------------------------------------------
  // VIEW 1: SETUP LOBBY
  // -------------------------------------------------------
  if (phase === 'lobby') {
    return (
      <div className="space-y-5 sm:space-y-7">
        {showPhonemeLab && (
          <div className="fixed inset-0 z-50 flex items-end sm:items-center justify-center p-2 sm:p-4 bg-black/80 backdrop-blur-sm overflow-y-auto">
            <div className="w-full max-w-4xl my-auto">
              <PhonemePronunciationCoach onClose={() => setShowPhonemeLab(false)} />
            </div>
          </div>
        )}

        {/* Top Hero Bar with 15-min Daily Budget */}
        <section className="rounded-2xl border border-slate-800 bg-gradient-to-br from-[#0e1533] via-[#0b1026] to-[#171137] p-4 sm:p-6 flex flex-col lg:flex-row lg:items-center justify-between gap-4 sm:gap-6">
          <div>
            <p className="text-[11px] sm:text-xs font-semibold text-sky-300 tracking-wide uppercase mb-1 sm:mb-1.5 flex items-center gap-1.5">
              <Zap className="w-3.5 h-3.5 shrink-0" />
              Real-Time American English Voice Studio
            </p>
            <h2 className="font-display text-xl sm:text-2xl lg:text-3xl font-bold text-white tracking-tight">
              AI Speaking Coach
            </h2>
            <p className="text-xs sm:text-sm text-slate-300 mt-1 sm:mt-1.5 max-w-xl leading-relaxed">
              Have a natural, live voice conversation with a real-feeling American English teacher. Interrupt anytime, get gentle coaching notes, and track all 5 core speaking skills.
            </p>
            <div className="mt-4 flex flex-wrap items-center gap-3">
              <button
                type="button"
                onClick={() => setShowPhonemeLab(true)}
                className="w-full sm:w-auto inline-flex items-center justify-center gap-2 px-4 py-2.5 min-h-[44px] rounded-xl border border-violet-500/40 bg-violet-600/15 hover:bg-violet-600/25 text-xs font-semibold text-violet-200 transition"
              >
                <Volume2 className="w-3.5 h-3.5 text-sky-300 shrink-0" />
                Open Phoneme & Accent Lab (IPA Sound Clinic)
              </button>
            </div>
          </div>

          <div className="w-full lg:w-72 rounded-xl bg-[#070b1d]/90 border border-slate-700/70 p-4 shrink-0">
            <div className="flex items-center justify-between text-xs mb-2">
              <span className="text-slate-400 flex items-center gap-1.5">
                <Clock className="w-3.5 h-3.5 text-sky-300" />
                Daily Speaking Time
              </span>
              <span className="font-mono font-semibold text-white tabular-nums">
                {formatClock(secondsRemainingToday)} left
              </span>
            </div>
            <div className="h-2 rounded-full bg-slate-800 overflow-hidden">
              <div
                className={`h-full rounded-full transition-all duration-500 ${
                  limitReached ? 'bg-rose-500' : quotaPct > 75 ? 'bg-amber-400' : 'bg-gradient-to-r from-violet-500 to-sky-400'
                }`}
                style={{ width: `${Math.max(4, 100 - quotaPct)}%` }}
              />
            </div>
            <p className="text-[11px] text-slate-500 mt-2 tabular-nums">
              Used {formatClock(secondsUsedToday)} of {limitMinutes}:00 daily limit
            </p>
          </div>
        </section>

        {/* FLUENTRA CALL CENTER 2.0 Shift Gateway */}
        <section className="rounded-2xl border border-emerald-500/35 bg-gradient-to-br from-[#0c1a30] via-[#0b1026] to-[#06181b] p-4 sm:p-5 space-y-4 shadow-xl">
          <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4">
            <div className="space-y-1">
              <div className="flex items-center gap-2">
                <span className="text-[11px] font-bold uppercase tracking-wide px-2.5 py-0.5 rounded-full bg-emerald-500/20 text-emerald-300 border border-emerald-500/30 flex items-center gap-1.5">
                  <Headphones className="w-3.5 h-3.5 shrink-0" />
                  SIMULATOR 2.0: Customer Service Shift
                </span>
                <span className="text-xs text-amber-300 font-mono font-semibold">15 Calls / Day Max</span>
              </div>
              <h3 className="font-display text-base sm:text-lg font-bold text-white">
                FLUENTRA CALL CENTER — Your Daily Customer Service Shift
              </h3>
              <p className="text-xs text-slate-300 max-w-2xl leading-relaxed">
                Experience unexpected incoming calls from 12+ AI customer archetypes with authentic accents, real-time dual-frequency ringtones, and 10-competency QA scorecards. Abandoned calls never penalize your daily shift count.
              </p>
            </div>

            <div className="flex items-center gap-3 self-start lg:self-center shrink-0">
              <button
                type="button"
                onClick={() => {
                  sound.playTab();
                  if (onNavigateTab) {
                    onNavigateTab('callcenter');
                  } else {
                    window.dispatchEvent(new CustomEvent('fluentra-nav', { detail: 'callcenter' }));
                  }
                }}
                className="inline-flex items-center gap-2 px-5 py-3 rounded-xl bg-gradient-to-r from-emerald-500 to-teal-500 hover:from-emerald-400 hover:to-teal-400 text-slate-950 text-xs sm:text-sm font-bold shadow-lg shadow-emerald-950/40 transition transform active:scale-95"
              >
                <Headphones className="w-4 h-4 shrink-0" />
                <span>Enter Call Center Shift</span>
                <ChevronRight className="w-4 h-4" />
              </button>
            </div>
          </div>
        </section>

        {/* Step 01: Teacher Selection */}
        <section>
          <p className="text-xs font-semibold text-violet-300 mb-2.5 sm:mb-3">01. Choose Your Teacher</p>
          <div className="grid md:grid-cols-3 gap-3 sm:gap-4">
            {AI_COACHES.map((coach) => {
              const active = selectedCoach.id === coach.id;
              return (
                <button
                  key={coach.id}
                  onClick={() => {
                    sound.playTab();
                    setSelectedCoach(coach);
                  }}
                  className={`text-left rounded-2xl border p-3.5 sm:p-4 transition-all flex items-start gap-3 sm:gap-4 ${
                    active
                      ? 'border-violet-500 bg-violet-600/15 shadow-lg shadow-violet-950/40'
                      : 'border-slate-800 bg-[#0b1026] hover:border-slate-700'
                  }`}
                >
                  <img
                    src={safeExternalUrl(coach.avatarUrl)}
                    alt={coach.name}
                    referrerPolicy="no-referrer"
                    className={`w-12 h-12 sm:w-16 sm:h-16 rounded-xl object-cover object-top shrink-0 border-2 ${
                      active ? 'border-violet-400' : 'border-slate-700'
                    }`}
                  />
                  <div className="min-w-0">
                    <div className="flex items-center justify-between gap-2">
                      <p className="font-display text-sm sm:text-base font-bold text-white">{coach.name}</p>
                      {active && (
                        <span className="text-[10px] font-semibold text-violet-200 uppercase tracking-wider">
                          Selected
                        </span>
                      )}
                    </div>
                    <p className="text-[11px] sm:text-xs text-sky-300 mt-0.5">{coach.accent}</p>
                    <p className="text-[11px] sm:text-xs text-slate-400 leading-relaxed mt-1 sm:mt-1.5">{coach.specialty}</p>
                  </div>
                </button>
              );
            })}
          </div>
        </section>

        {/* Step 02: Scenario Picker */}
        <section className="space-y-3 sm:space-y-4">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2.5 sm:gap-3">
            <p className="text-xs font-semibold text-sky-300">02. Pick a Real-World Mission</p>
            <div className="flex items-center gap-1.5 overflow-x-auto no-scrollbar pb-1 sm:pb-0 sm:flex-wrap max-w-full">
              {SCENARIO_CATEGORIES.map((cat) => {
                const active = selectedCategory === cat;
                return (
                  <button
                    key={cat}
                    onClick={() => {
                      sound.playTab();
                      setSelectedCategory(cat);
                    }}
                    className={`px-3 sm:px-3.5 py-1.5 sm:py-2 min-h-[38px] sm:min-h-[40px] rounded-xl text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
                      active
                        ? 'bg-sky-500/20 text-sky-200 border border-sky-400/50'
                        : 'bg-[#0b1026] text-slate-400 border border-slate-800 hover:text-white'
                    }`}
                  >
                    {cat}
                  </button>
                );
              })}
            </div>
          </div>

          <div className="grid md:grid-cols-2 lg:grid-cols-3 gap-3 sm:gap-4">
            {filteredScenarios.map((sc) => {
              const active = selectedScenario.id === sc.id;
              return (
                <button
                  key={sc.id}
                  onClick={() => {
                    sound.playTab();
                    setSelectedScenario(sc);
                    setCefrLevel(sc.recommendedLevel);
                  }}
                  className={`text-left rounded-xl border p-3.5 sm:p-5 transition-all flex flex-col justify-between gap-2.5 sm:gap-3 ${
                    active
                      ? 'border-sky-400/70 bg-sky-500/10 shadow-lg shadow-sky-950/30'
                      : 'border-slate-800 bg-[#0b1026] hover:border-slate-700'
                  }`}
                >
                  <div>
                    <div className="flex items-center justify-between gap-2 text-[11px] mb-1.5 sm:mb-2">
                      <span className="text-violet-300 font-medium">{sc.category}</span>
                      <span className="font-mono text-slate-400">CEFR {sc.recommendedLevel}</span>
                    </div>
                    <p className="font-display text-sm font-bold text-white">{sc.title}</p>
                    <p className="text-xs text-slate-400 leading-relaxed mt-1">{sc.context}</p>
                  </div>
                  <p className="text-[11px] text-emerald-300/90 border-t border-slate-800/80 pt-2 sm:pt-2.5 leading-relaxed">
                    Goal: {sc.missionGoal}
                  </p>
                </button>
              );
            })}
          </div>
        </section>

        {/* Step 03: CEFR Level, Conversation Feel & Launch */}
        <section className="rounded-2xl border border-slate-800 bg-[#0b1026] p-4 sm:p-6 space-y-5">
          <div className="flex flex-col xl:flex-row xl:items-center justify-between gap-5">
            <div className="space-y-4 min-w-0">
              <div className="space-y-1.5">
                <span className="block text-xs text-slate-400 sm:inline sm:mr-2">Speaking Level:</span>
                <div className="flex items-center gap-2 overflow-x-auto no-scrollbar pb-1 sm:pb-0 sm:inline-flex sm:flex-wrap max-w-full">
                  {CEFR_LEVELS.map((lvl) => (
                    <button
                      key={lvl.code}
                      onClick={() => {
                        sound.playTab();
                        setCefrLevel(lvl.code);
                      }}
                      className={`px-3.5 py-2 min-h-[40px] shrink-0 rounded-xl text-xs font-semibold transition-colors ${
                        cefrLevel === lvl.code
                          ? 'bg-violet-600 text-white'
                          : 'bg-[#080d20] text-slate-400 border border-slate-700 hover:text-white'
                      }`}
                    >
                      {lvl.code}
                    </button>
                  ))}
                </div>
                <p className="text-xs text-slate-400">
                  {cefrLevel} adaptation: <span className="text-slate-200">{CEFR_PACING_LABELS[cefrLevel]}</span>
                </p>
              </div>

              <div className="space-y-1.5">
                <span className="block text-xs text-slate-400 sm:inline sm:mr-2">Conversation Feel:</span>
                <div className="flex items-center gap-2 overflow-x-auto no-scrollbar pb-1 sm:pb-0 sm:inline-flex sm:flex-wrap max-w-full">
                  {COACHING_STYLES.map((st) => (
                    <button
                      key={st.id}
                      onClick={() => {
                        sound.playTab();
                        setCoachingStyle(st.id);
                      }}
                      className={`px-3.5 py-2 min-h-[40px] shrink-0 rounded-xl text-xs font-semibold transition-colors whitespace-nowrap ${
                        coachingStyle === st.id
                          ? 'bg-sky-500/20 text-sky-200 border border-sky-400/60'
                          : 'bg-[#080d20] text-slate-400 border border-slate-700 hover:text-white'
                      }`}
                    >
                      {st.label}
                    </button>
                  ))}
                </div>
                <p className="text-xs text-slate-400">
                  {COACHING_STYLES.find((s) => s.id === coachingStyle)?.description}
                </p>
              </div>
            </div>

            <div className="flex flex-col sm:items-end gap-2 shrink-0 w-full xl:w-auto">
              <button
                onClick={() => void startLiveSession()}
                disabled={limitReached}
                className="w-full sm:w-auto min-h-[48px] inline-flex items-center justify-center gap-2.5 px-7 py-3.5 rounded-xl bg-gradient-to-r from-violet-600 to-sky-500 hover:from-violet-500 hover:to-sky-400 text-white text-sm font-bold shadow-lg shadow-violet-950/50 transition-all disabled:opacity-50"
              >
                <Mic className="w-4 h-4 shrink-0" />
                <span className="truncate">
                  {limitReached ? 'Daily Limit Reached' : `Start Live Call with ${selectedCoach.name}`}
                </span>
              </button>
              <p className="text-[11px] text-slate-500 text-center sm:text-right">
                Tip: Headphones make natural interruptions feel instant.
              </p>
            </div>
          </div>
        </section>

        {(error || notice) && (
          <div
            className={`rounded-xl border px-4 py-3 text-xs ${
              error
                ? 'bg-rose-500/10 border-rose-500/30 text-rose-200'
                : 'bg-sky-500/10 border-sky-500/30 text-sky-200'
            }`}
          >
            {error || notice}
          </div>
        )}
      </div>
    );
  }

  // -------------------------------------------------------
  // VIEW 2: SUMMARIZING TRANSITION
  // -------------------------------------------------------
  if (phase === 'summarizing') {
    return (
      <div className="min-h-[360px] sm:min-h-[520px] rounded-2xl border border-slate-800 bg-[#0b1026] flex flex-col items-center justify-center p-5 sm:p-8 text-center">
        <div className="w-12 h-12 sm:w-16 sm:h-16 rounded-full border-2 border-violet-500/40 border-t-sky-400 animate-spin mb-4 sm:mb-5" />
        <h3 className="font-display text-lg sm:text-xl font-bold text-white">Preparing your speaking report…</h3>
        <p className="text-xs sm:text-sm text-slate-400 mt-2 max-w-md">
          Reviewing your pronunciation, fluency, grammar, vocabulary, and comprehension from your conversation with {selectedCoach.name}.
        </p>
      </div>
    );
  }

  // -------------------------------------------------------
  // VIEW 3: MISSION COMPLETE SUMMARY
  // -------------------------------------------------------
  if (phase === 'summary' && !summary) {
    return (
      <div className="rounded-2xl border border-rose-500/30 bg-[#0b1026] p-5 sm:p-8 text-center space-y-4">
        <h3 className="font-display text-lg sm:text-xl font-bold text-white">Analysis Unavailable</h3>
        <p className="text-xs sm:text-sm text-slate-300 max-w-md mx-auto">
          {error || 'Could not evaluate this conversation accurately right now. No scores were faked or saved.'}
        </p>
        <div className="flex flex-wrap items-center justify-center gap-3 pt-2">
          <button
            onClick={() => {
              isEndingRef.current = false;
              void finalizeAndSummarize();
            }}
            className="inline-flex items-center gap-2 px-5 py-2.5 rounded-xl bg-violet-600 hover:bg-violet-500 text-white text-sm font-semibold transition-colors"
          >
            <RotateCcw className="w-4 h-4" />
            Retry Analysis
          </button>
          <button
            onClick={resetToLobby}
            className="inline-flex items-center gap-2 px-5 py-2.5 rounded-xl border border-slate-700 hover:border-slate-500 text-slate-200 hover:text-white text-sm font-semibold transition-colors"
          >
            Back to Studio
          </button>
        </div>
      </div>
    );
  }

  if (phase === 'summary' && summary) {
    const scoreItems = [
      { label: 'Pronunciation', value: summary.pronunciationScore, color: 'bg-sky-400' },
      { label: 'Fluency', value: summary.fluencyScore, color: 'bg-violet-400' },
      { label: 'Grammar', value: summary.grammarAccuracy, color: 'bg-emerald-400' },
      { label: 'Vocabulary', value: summary.vocabularyScore, color: 'bg-amber-400' },
      { label: 'Comprehension', value: summary.comprehensionScore, color: 'bg-fuchsia-400' },
    ];

    return (
      <motion.div
        initial={{ opacity: 0, y: 12 }}
        animate={{ opacity: 1, y: 0 }}
        className="space-y-4 sm:space-y-6"
      >
        {showPhonemeLab && (
          <div className="fixed inset-0 z-50 flex items-end sm:items-center justify-center p-2 sm:p-4 bg-black/80 backdrop-blur-sm overflow-y-auto">
            <div className="w-full max-w-4xl my-auto">
              <PhonemePronunciationCoach onClose={() => setShowPhonemeLab(false)} />
            </div>
          </div>
        )}

        {/* Top Celebration Card */}
        <section className="rounded-2xl border border-violet-500/40 bg-gradient-to-br from-[#12163b] via-[#0b1026] to-[#0a1c30] p-4 sm:p-6 lg:p-8 flex flex-col md:flex-row md:items-center justify-between gap-4 sm:gap-6">
          <div className="space-y-1.5 sm:space-y-2">
            <p className="text-[11px] sm:text-xs font-semibold text-emerald-300 uppercase tracking-wide flex items-center gap-1.5">
              <Award className="w-4 h-4 shrink-0" />
              {interviewConfig.mode === 'interview'
                ? `Interview Complete · ${getInterviewModeDisplayTitle(interviewConfig)}`
                : `Session Complete · ${selectedScenario.title}`}
            </p>
            <h2 className="font-display text-xl sm:text-2xl lg:text-3xl font-bold text-white">
              Great work with {selectedCoach.name}!
            </h2>
            <p className="text-xs sm:text-sm text-slate-300 max-w-xl leading-relaxed">{summary.summary}</p>
            {notice && <p className="text-xs text-sky-300 pt-1">{notice}</p>}
          </div>

          <div className="flex items-center gap-5 sm:gap-6 shrink-0 pt-2 sm:pt-0 border-t sm:border-t-0 border-slate-800/80">
            <div className="text-center">
              <p className="font-display text-3xl sm:text-4xl font-bold text-sky-300 tabular-nums">
                {summary.overallScore}%
              </p>
              <p className="text-[11px] sm:text-xs text-slate-400 mt-0.5">Overall Score</p>
            </div>
            <div className="h-10 sm:h-12 w-px bg-slate-700" />
            <div className="text-center">
              <p className="font-display text-2xl sm:text-3xl font-bold text-amber-300 tabular-nums">
                +{summary.xpEarned}
              </p>
              <p className="text-[11px] sm:text-xs text-slate-400 mt-0.5">XP Earned</p>
            </div>
          </div>
        </section>

        {interviewReport && (
          <InterviewReportPanel
            report={interviewReport}
            onStartScenario={
              limitReached
                ? undefined
                : () =>
                    void startLiveSession({
                      mode: 'interview',
                      feedbackMode: interviewFeedbackPref,
                      phase: 'customer_scenario',
                      activeScenarioId: 'internet_outage',
                    })
            }
          />
        )}

        <div className="grid lg:grid-cols-12 gap-4 sm:gap-6">
          {/* 5-Skill Breakdown */}
          <section className="lg:col-span-6 rounded-2xl border border-slate-800 bg-[#0b1026] p-4 sm:p-6 space-y-4 sm:space-y-5">
            <div className="flex items-center justify-between gap-2">
              <h3 className="font-display text-base sm:text-lg font-bold text-white">5-Skill Breakdown</h3>
              <span className="text-[11px] sm:text-xs font-mono text-slate-400 tabular-nums">
                {formatClock(summary.durationSeconds)} · {summary.turnsCompleted} turns
              </span>
            </div>

            <div className="space-y-4">
              {scoreItems.map((item) => (
                <div key={item.label}>
                  <div className="flex items-center justify-between text-xs mb-1.5">
                    <span className="text-slate-300 font-medium">{item.label}</span>
                    <span className="font-mono font-bold text-white tabular-nums">{item.value}%</span>
                  </div>
                  <div className="h-2.5 rounded-full bg-slate-800/90 overflow-hidden">
                    <motion.div
                      initial={{ width: 0 }}
                      animate={{ width: `${item.value}%` }}
                      transition={{ duration: 0.7, ease: 'easeOut' }}
                      className={`h-full rounded-full ${item.color}`}
                    />
                  </div>
                </div>
              ))}
            </div>

            <div className="pt-4 border-t border-slate-800 flex items-center justify-between text-xs">
              <span className="text-slate-400">Vocabulary Range</span>
              <span className="text-violet-200 font-semibold">{summary.vocabularyRange}</span>
            </div>
          </section>

          {/* Strengths, Focus Areas & Recommended Next */}
          <section className="lg:col-span-6 rounded-2xl border border-slate-800 bg-[#0b1026] p-4 sm:p-6 space-y-4 sm:space-y-5">
            <div>
              <p className="text-xs font-semibold text-emerald-300 mb-2">What Went Well</p>
              <ul className="space-y-1.5 sm:space-y-2 text-xs sm:text-sm text-slate-200">
                {summary.strengths.map((s) => (
                  <li key={s} className="flex items-start gap-2">
                    <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0 mt-0.5" />
                    <span>{s}</span>
                  </li>
                ))}
              </ul>
            </div>

            <div>
              <p className="text-xs font-semibold text-amber-300 mb-2">Focus Next Time</p>
              <ul className="space-y-1.5 text-xs sm:text-sm text-slate-300">
                {summary.focusAreas.map((f) => (
                  <li key={f}>• {f}</li>
                ))}
              </ul>
            </div>

            <div className="rounded-xl bg-[#080d20] border border-slate-800 p-3.5 sm:p-4">
              <p className="text-xs text-slate-400">Recommended Next Mission</p>
              <p className="text-sm font-semibold text-white mt-0.5">{summary.recommendedNextTopic}</p>
            </div>
          </section>
        </div>

        {/* Key Simple-English Corrections */}
        {summary.keyCorrections.length > 0 && (
          <section className="rounded-2xl border border-slate-800 bg-[#0b1026] p-4 sm:p-6 space-y-3 sm:space-y-4">
            <h3 className="font-display text-base sm:text-lg font-bold text-white">Simple Corrections to Remember</h3>
            <div className="grid md:grid-cols-2 gap-3 sm:gap-4">
              {summary.keyCorrections.map((c, idx) => (
                <div key={idx} className="rounded-xl bg-[#080d20] border border-slate-800 p-3.5 sm:p-4 text-xs space-y-1.5">
                  <p className="text-rose-300 line-through">{c.original}</p>
                  <p className="text-emerald-300 font-semibold text-sm">{c.corrected}</p>
                  <p className="text-slate-400 leading-relaxed">{c.explanation}</p>
                </div>
              ))}
            </div>
          </section>
        )}

        {/* Your Voice vs. Native AI Model Comparison */}
        {feedbackFeed.some((f) => f.studentAudioUrl || f.corrections.length > 0) && (
          <section className="rounded-2xl border border-slate-800 bg-[#0b1026] p-4 sm:p-6 space-y-3 sm:space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <h3 className="font-display text-base sm:text-lg font-bold text-white">
                  Your Voice vs. {selectedCoach.name}&apos;s Native Model
                </h3>
                <p className="text-xs text-slate-400 mt-0.5">
                  Compare your spoken turns directly against natural phrasing at 1.0x or 0.85x speed.
                </p>
              </div>
            </div>
            <div className="grid md:grid-cols-2 gap-3 sm:gap-4">
              {feedbackFeed
                .filter((f) => f.studentAudioUrl || f.corrections.length > 0)
                .slice(0, 6)
                .map((item) => (
                  <VoiceComparisonCard
                    key={item.turnId}
                    studentAudioUrl={item.studentAudioUrl}
                    studentText={item.studentText}
                    nativeText={item.corrections[0]?.corrected || item.studentText}
                    coachVoice={selectedCoach.voice}
                    coachLabel={`${selectedCoach.name} Model`}
                    pronunciationTip={item.pronunciationTip}
                  />
                ))}
            </div>
          </section>
        )}

        <SessionScorecardPanel
          draft={{
            cefrLevel,
            sessionType: 'speaking_coach',
            title:
              interviewConfig.mode === 'interview'
                ? `Interview · ${getInterviewModeDisplayTitle(interviewConfig)}`
                : selectedScenario.title,
            subtitle: `Coach ${selectedCoach.name} (${selectedCoach.role})`,
            overallScoreLabel: `${summary.overallScore}%`,
            overallScoreNumeric: summary.overallScore,
            durationSeconds: summary.durationSeconds,
            xpEarned: summary.xpEarned,
            metrics: scoreItems.map((m) => ({
              label: m.label,
              value: m.value,
              maxValue: 100,
              displayValue: `${m.value}%`,
            })),
            strengths: summary.strengths,
            focusAreas: summary.focusAreas,
            corrections: summary.keyCorrections.map((c) => ({
              original: c.original,
              corrected: c.corrected,
              explanation: c.explanation,
            })),
            summaryText: summary.summary,
          }}
        />

        <div className="flex flex-col sm:flex-row sm:flex-wrap sm:items-center sm:justify-end gap-2.5 sm:gap-3">
          {!isVerified && (
            <p className="text-xs text-amber-300 sm:mr-auto">
              Verify your email to save speaking progress across devices.
            </p>
          )}
          <button
            type="button"
            onClick={() => setShowPhonemeLab(true)}
            className="w-full sm:w-auto inline-flex items-center justify-center gap-2 px-4 py-2.5 min-h-[42px] rounded-xl border border-sky-500/40 bg-sky-500/15 hover:bg-sky-500/25 text-sky-200 text-xs sm:text-sm font-semibold transition-colors"
          >
            <Volume2 className="w-4 h-4 text-sky-300" />
            Phoneme Accent Clinic
          </button>
          <button
            onClick={resetToLobby}
            className="w-full sm:w-auto inline-flex items-center justify-center gap-2 px-5 py-2.5 min-h-[42px] rounded-xl border border-slate-700 hover:border-slate-500 text-slate-200 hover:text-white text-xs sm:text-sm font-semibold transition-colors"
          >
            <RotateCcw className="w-4 h-4" />
            Choose New Mission
          </button>
          <button
            onClick={() =>
              void startLiveSession(
                interviewConfig.mode === 'interview' ? interviewConfig : undefined
              )
            }
            disabled={limitReached}
            className="w-full sm:w-auto inline-flex items-center justify-center gap-2 px-6 py-2.5 min-h-[44px] rounded-xl bg-violet-600 hover:bg-violet-500 text-white text-sm font-semibold transition-colors disabled:opacity-50"
          >
            <Mic className="w-4 h-4" />
            Practice Again
          </button>
        </div>
      </motion.div>
    );
  }

  // -------------------------------------------------------
  // VIEW 4: ACTIVE LIVE VOICE STUDIO (Connecting / Live)
  // -------------------------------------------------------
  const totalCorrectionsCount = feedbackFeed.reduce((acc, f) => acc + f.corrections.length, 0);

  return (
    <div className="space-y-3 sm:space-y-4">
      {/* Compact Game HUD Bar */}
      <header className="rounded-2xl border border-slate-800 bg-[#0b1026]/90 px-3 py-2.5 sm:px-4 sm:py-3 flex flex-col sm:flex-row sm:items-center justify-between gap-2 sm:gap-3">
        <div className="flex items-center gap-2.5 sm:gap-3 min-w-0">
          <img
            src={safeExternalUrl(selectedCoach.avatarUrl)}
            alt={selectedCoach.name}
            referrerPolicy="no-referrer"
            className="w-8 h-8 sm:w-10 sm:h-10 rounded-full object-cover object-top border border-violet-500/50 shrink-0"
          />
          <div className="min-w-0 flex-1">
            <div className="flex items-center gap-1.5 min-w-0">
              <p className="text-xs sm:text-sm font-bold text-white truncate">
                {selectedCoach.name} ·{' '}
                {interviewConfig.mode === 'interview'
                  ? getInterviewModeDisplayTitle(interviewConfig)
                  : selectedScenario.title}
              </p>
              {interviewConfig.mode === 'interview' && (
                <button
                  type="button"
                  onClick={() => {
                    const nextFeedback: InterviewFeedbackMode =
                      interviewConfig.feedbackMode === 'real_interview'
                        ? 'practice'
                        : 'real_interview';
                    applyInterviewModeTransition(
                      { ...interviewConfig, feedbackMode: nextFeedback },
                      nextFeedback === 'real_interview'
                        ? 'Switched to Real Interview Mode (feedback saved for the end).'
                        : 'Switched to Practice Mode (coaching tips after each turn).'
                    );
                  }}
                  title="Click to toggle between Real Interview Mode and Practice Mode"
                  className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-violet-500/20 border border-violet-400/40 hover:bg-violet-500/30 text-[10px] font-semibold text-violet-200 whitespace-nowrap shrink-0 transition-colors"
                >
                  <Briefcase className="w-2.5 h-2.5" />
                  {interviewConfig.feedbackMode === 'real_interview'
                    ? 'Real Interview'
                    : 'Practice'}
                </button>
              )}
            </div>
            <p className="text-[11px] text-slate-400 truncate">
              {interviewConfig.mode === 'interview'
                ? interviewConfig.phase === 'customer_scenario'
                  ? `Goal: ${getCustomerScenarioById(interviewConfig.activeScenarioId).deescalationGoal}`
                  : 'Say "exit interview" anytime to return to Normal Mode.'
                : `Goal: ${selectedScenario.missionGoal}`}
            </p>
          </div>
        </div>

        <div className="flex items-center gap-1.5 sm:gap-3 overflow-x-auto no-scrollbar sm:overflow-visible sm:flex-wrap shrink-0 max-w-full">
          {interviewConfig.mode === 'interview' && (
            <>
              <select
                value={
                  interviewConfig.phase === 'customer_scenario'
                    ? interviewConfig.activeScenarioId || 'internet_outage'
                    : 'hr_interview'
                }
                onChange={(e) => {
                  const val = e.target.value;
                  if (val === 'hr_interview') {
                    applyInterviewModeTransition(
                      {
                        mode: 'interview',
                        feedbackMode: interviewConfig.feedbackMode ?? 'real_interview',
                        phase: 'hr_interview',
                      },
                      'Switched to HR Recruiter Interview.'
                    );
                  } else {
                    const scenarioId = val as CustomerScenarioId;
                    applyInterviewModeTransition(
                      {
                        mode: 'interview',
                        feedbackMode: interviewConfig.feedbackMode ?? 'real_interview',
                        phase: 'customer_scenario',
                        activeScenarioId: scenarioId,
                      },
                      `Switched to Customer Scenario: ${getCustomerScenarioById(scenarioId).shortLabel}.`
                    );
                  }
                }}
                aria-label="Switch interview phase"
                className="shrink-0 min-h-[38px] sm:min-h-0 px-2.5 py-1 sm:py-1.5 rounded-lg bg-[#080d20] border border-violet-500/50 text-[11px] sm:text-xs font-medium text-violet-200 focus:outline-none focus:border-violet-400"
              >
                <option value="hr_interview">HR Recruiter</option>
                {CUSTOMER_SCENARIOS.map((sc) => (
                  <option key={sc.id} value={sc.id}>
                    {sc.shortLabel}
                  </option>
                ))}
              </select>

              <button
                type="button"
                onClick={() =>
                  applyInterviewModeTransition(
                    { mode: 'normal' },
                    'Returned to Normal Coach Mode.'
                  )
                }
                className="shrink-0 min-h-[38px] sm:min-h-0 inline-flex items-center gap-1 px-2.5 py-1 sm:py-1.5 rounded-lg bg-[#080d20] border border-slate-700 hover:border-slate-500 text-[11px] sm:text-xs font-medium text-slate-300 hover:text-white transition-colors"
                title="Exit Interview Roleplay Mode"
              >
                <LogOut className="w-3 h-3" />
                <span><span className="sm:hidden">Exit</span><span className="hidden sm:inline">Exit Roleplay</span></span>
              </button>
            </>
          )}
          {/* Live CEFR Switcher */}
          <select
            value={cefrLevel}
            onChange={(e) => handleMidSessionLevelChange(e.target.value as CefrLevel)}
            aria-label="Adapt speaking level live"
            className="shrink-0 min-h-[38px] sm:min-h-0 px-2.5 py-1 sm:py-1.5 rounded-lg bg-[#080d20] border border-slate-700 text-[11px] sm:text-xs font-semibold text-white focus:outline-none focus:border-violet-500"
          >
            {CEFR_LEVELS.map((l) => (
              <option key={l.code} value={l.code}>
                CEFR {l.code}
              </option>
            ))}
          </select>

          {/* Live Conversation Feel Switcher */}
          <select
            value={coachingStyle}
            onChange={(e) => handleMidSessionStyleChange(e.target.value as CoachingStyle)}
            aria-label="Adjust conversation style live"
            className="shrink-0 min-h-[38px] sm:min-h-0 px-2.5 py-1 sm:py-1.5 rounded-lg bg-[#080d20] border border-slate-700 text-[11px] sm:text-xs font-medium text-sky-200 focus:outline-none focus:border-sky-500"
          >
            {COACHING_STYLES.map((st) => (
              <option key={st.id} value={st.id}>
                {st.label}
              </option>
            ))}
          </select>

          {/* Combo Streak */}
          <div className="shrink-0 min-h-[34px] sm:min-h-0 inline-flex items-center gap-1 px-2.5 py-1 sm:py-1.5 rounded-lg bg-amber-500/10 border border-amber-500/30 text-amber-200 text-[11px] sm:text-xs font-semibold tabular-nums">
            <Flame className="w-3 h-3 sm:w-3.5 sm:h-3.5 text-amber-400" />
            {comboStreak}
            {comboStreak >= 3 && (
              <span className="text-[10px] text-amber-300 ml-0.5">
                {comboStreak >= 5 ? '×2' : '×1.5'}
              </span>
            )}
          </div>

          {/* Live XP */}
          <div className="shrink-0 min-h-[34px] sm:min-h-0 relative inline-flex items-center gap-1 px-2.5 py-1 sm:py-1.5 rounded-lg bg-violet-500/15 border border-violet-500/35 text-violet-200 text-[11px] sm:text-xs font-mono font-bold tabular-nums">
            <Zap className="w-3 h-3 sm:w-3.5 sm:h-3.5 text-sky-300" />
            {sessionXp} XP
            <AnimatePresence>
              {lastXpPop !== null && (
                <motion.span
                  initial={{ opacity: 0, y: 0 }}
                  animate={{ opacity: 1, y: -22 }}
                  exit={{ opacity: 0 }}
                  className="absolute -top-1 right-0 text-[11px] text-emerald-300 font-bold pointer-events-none"
                >
                  +{lastXpPop}
                </motion.span>
              )}
            </AnimatePresence>
          </div>

          {/* 15-min Countdown */}
          <div
            className={`shrink-0 min-h-[34px] sm:min-h-0 inline-flex items-center gap-1 px-2.5 py-1 sm:px-3 sm:py-1.5 rounded-lg border text-[11px] sm:text-xs font-mono font-bold tabular-nums ${
              remainingSeconds <= 30
                ? 'bg-rose-500/15 border-rose-500/40 text-rose-200'
                : remainingSeconds <= 120
                  ? 'bg-amber-500/15 border-amber-500/40 text-amber-200'
                  : 'bg-[#080d20] border-slate-700 text-sky-200'
            }`}
          >
            <Clock className="w-3 h-3 sm:w-3.5 sm:h-3.5" />
            {formatClock(remainingSeconds)}
          </div>
        </div>
      </header>

      {/* Mobile Live View Switcher: keep Voice Stage & Transcript 1 tap apart without endless scrolling */}
      <div className="lg:hidden grid grid-cols-2 gap-1.5 rounded-2xl border border-slate-800 bg-[#0b1026] p-1.5">
        <button
          type="button"
          onClick={() => setMobileLiveView('stage')}
          className={`min-h-[42px] rounded-xl px-3 py-2 text-xs font-semibold flex items-center justify-center gap-1.5 transition-colors ${
            mobileLiveView === 'stage'
              ? 'bg-violet-600 text-white shadow-sm'
              : 'text-slate-400 hover:text-white'
          }`}
        >
          <Mic className="w-3.5 h-3.5" />
          Voice Studio
        </button>
        <button
          type="button"
          onClick={() => setMobileLiveView('chat')}
          className={`min-h-[42px] rounded-xl px-3 py-2 text-xs font-semibold flex items-center justify-center gap-1.5 transition-colors ${
            mobileLiveView === 'chat'
              ? 'bg-sky-600/25 text-white border border-sky-500/40'
              : 'text-slate-400 hover:text-white'
          }`}
        >
          <MessageSquareText className="w-3.5 h-3.5" />
          Transcript &amp; Notes
          {unreadNotes > 0 && (
            <span className="ml-0.5 px-1.5 py-0.5 rounded bg-sky-400 text-[#060918] text-[10px] font-bold">
              {unreadNotes}
            </span>
          )}
        </button>
      </div>

      {/* Main Split: Live Voice Stage + Transcript/Notes */}
      <div className="grid lg:grid-cols-12 gap-4 sm:gap-5">
        {/* Left: Reactive Voice Orb Stage & 5 Live Skill Bars */}
        <section
          className={`lg:col-span-7 min-w-0 rounded-2xl border border-slate-800 bg-gradient-to-b from-[#0d1330] via-[#0a0f24] to-[#080c1e] p-3.5 sm:p-6 flex-col gap-3 sm:gap-4 min-h-[340px] sm:min-h-[520px] ${
            mobileLiveView === 'stage' ? 'flex' : 'hidden lg:flex'
          }`}
        >
          {/* State Label */}
          <div className="flex items-center justify-between text-xs gap-2">
            <span
              className={`font-semibold flex items-center gap-2 min-w-0 ${
                orbState === 'speaking'
                  ? 'text-violet-300'
                  : orbState === 'interrupted'
                    ? 'text-amber-300'
                    : orbState === 'muted'
                      ? 'text-slate-400'
                      : 'text-emerald-300'
              }`}
            >
              <span
                className={`w-2 h-2 rounded-full shrink-0 ${
                  orbState === 'speaking'
                    ? 'bg-violet-400 animate-pulse'
                    : orbState === 'interrupted'
                      ? 'bg-amber-400'
                      : orbState === 'muted'
                        ? 'bg-slate-500'
                        : orbState === 'connecting'
                          ? 'bg-sky-400 animate-ping'
                          : 'bg-emerald-400 animate-pulse'
                }`}
              />
              <span className="truncate">
                {orbState === 'connecting' && 'Connecting live voice studio…'}
                {orbState === 'listening' && 'Listening — speak naturally'}
                {orbState === 'speaking' && `${selectedCoach.name} is speaking · interrupt anytime`}
                {orbState === 'interrupted' && 'Got it — listening to you'}
                {orbState === 'muted' && 'Microphone muted'}
                {orbState === 'idle' && 'Ready'}
              </span>
            </span>
            <span className="text-slate-500 hidden sm:inline shrink-0">{CEFR_PACING_LABELS[cefrLevel]}</span>
          </div>

          {/* Centerpiece Acoustic Orb + Optional Live Camera Feed PiP */}
          <div className="relative flex-1 flex flex-col items-center justify-center gap-3 sm:gap-5 py-1 sm:py-5">
            {cameraEnabled && (
              <div className="absolute top-0 right-0 w-20 sm:w-40 aspect-[4/3] rounded-xl overflow-hidden border border-sky-400/50 bg-[#050814] shadow-2xl z-10">
                <video
                  ref={cameraVideoRef}
                  autoPlay
                  muted
                  playsInline
                  className="w-full h-full object-cover -scale-x-100"
                />
                <span className="absolute bottom-1 left-1 inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-black/70 text-[9px] sm:text-[10px] font-semibold text-emerald-300">
                  <span className="w-1.5 h-1.5 rounded-full bg-emerald-400 animate-pulse" />
                  <span>Vision Live</span>
                </span>
              </div>
            )}
            <div className="relative w-24 h-24 sm:w-48 sm:h-48 flex items-center justify-center shrink-0">
              {/* Outer pulsing halo (lighter blur on phones for smooth 60fps) */}
              <motion.div
                animate={{
                  scale: ringScale * 1.12,
                  opacity: orbState === 'speaking' ? 0.36 : inputLevel > 0.04 ? 0.34 : 0.14,
                }}
                transition={{ type: 'spring', stiffness: 180, damping: 20 }}
                className={`absolute inset-0 rounded-full blur-xl sm:blur-2xl will-change-transform ${
                  orbState === 'speaking'
                    ? 'bg-violet-500'
                    : orbState === 'interrupted'
                      ? 'bg-amber-400'
                      : 'bg-sky-400'
                }`}
              />
              {/* Acoustic Ring 1 */}
              <motion.div
                animate={{ scale: ringScale }}
                transition={{ type: 'spring', stiffness: 220, damping: 22 }}
                className={`absolute inset-1.5 sm:inset-3 rounded-full border ${
                  orbState === 'speaking'
                    ? 'border-violet-400/50'
                    : orbState === 'interrupted'
                      ? 'border-amber-400/60'
                      : 'border-sky-400/45'
                }`}
              />
              {/* Acoustic Ring 2 */}
              <motion.div
                animate={{ scale: 0.96 + activeEnergy * 0.28 }}
                transition={{ type: 'spring', stiffness: 260, damping: 24 }}
                className={`absolute inset-4 sm:inset-7 rounded-full border-2 ${
                  orbState === 'speaking'
                    ? 'border-violet-300/60'
                    : orbState === 'muted'
                      ? 'border-slate-700'
                      : 'border-emerald-400/55'
                }`}
              />
              {/* Core Portrait Orb */}
              <div className="relative w-16 h-16 sm:w-32 sm:h-32 rounded-full overflow-hidden border-2 border-white/25 shadow-2xl">
                <img
                  src={safeExternalUrl(selectedCoach.avatarUrl)}
                  alt={selectedCoach.name}
                  referrerPolicy="no-referrer"
                  className="w-full h-full object-cover object-top"
                />
                {orbState === 'speaking' && (
                  <div className="absolute inset-0 bg-violet-600/15 flex items-end justify-center pb-1.5 sm:pb-2.5">
                    <Volume2 className="w-3 h-3 sm:w-4 sm:h-4 text-white drop-shadow" />
                  </div>
                )}
              </div>
            </div>

            {/* Dedicated Scrollable Live Subtitle Box (never truncates or crowds the screen) */}
            {(() => {
              const lastMsg = messages.length > 0 ? messages[messages.length - 1] : null;
              const showingCoach = Boolean(liveCoachText);
              const showingStudent = !showingCoach && Boolean(liveStudentText);
              const captionText = liveCoachText || liveStudentText || lastMsg?.text || '';
              const speakerLabel = showingCoach
                ? selectedCoach.name
                : showingStudent
                  ? 'You'
                  : lastMsg
                    ? lastMsg.role === 'assistant'
                      ? selectedCoach.name
                      : 'You'
                    : 'Live Subtitles';
              const isCoachSpeaker = showingCoach || (!showingStudent && lastMsg?.role === 'assistant');
              const canExpand = captionText.length > 90;

              return (
                <div className="w-full max-w-xl rounded-xl bg-[#070b1d]/95 border border-slate-800/90 px-3.5 py-2.5 sm:px-4 sm:py-3 space-y-1.5">
                  <div className="flex items-center justify-between gap-2 text-[11px]">
                    <span
                      className={`font-semibold truncate ${
                        captionText
                          ? isCoachSpeaker
                            ? 'text-violet-300'
                            : 'text-sky-300'
                          : 'text-slate-500'
                      }`}
                    >
                      {speakerLabel}
                    </span>
                    {canExpand && (
                      <button
                        type="button"
                        onClick={() => setSubtitleExpanded((v) => !v)}
                        className="fluentra-tap text-[11px] font-medium text-slate-400 hover:text-white px-1.5 py-0.5 rounded shrink-0"
                      >
                        {subtitleExpanded ? 'Compact' : 'Full text'}
                      </button>
                    )}
                  </div>
                  <div
                    ref={subtitleBoxRef}
                    aria-live="polite"
                    className={`overflow-y-auto momentum-scroll pr-1 transition-[max-height] duration-200 ${
                      subtitleExpanded
                        ? 'max-h-[300px] sm:max-h-[320px] min-h-[120px]'
                        : 'min-h-[108px] sm:min-h-[116px] max-h-[176px] sm:max-h-[196px]'
                    }`}
                  >
                    {captionText ? (
                      <p
                        className={`text-[15px] leading-relaxed break-words ${
                          isCoachSpeaker ? 'text-slate-100' : 'text-sky-100'
                        }`}
                      >
                        {!isCoachSpeaker ? `“${captionText}”` : captionText}
                      </p>
                    ) : (
                      <p className="text-xs sm:text-sm text-slate-500 leading-relaxed">
                        Just speak like a real call — full live subtitles appear here as {selectedCoach.name} talks.
                      </p>
                    )}
                  </div>
                </div>
              );
            })()}
          </div>

          {/* 5 Live Tracked Skill Bars (compact 1-row strip on mobile, full cards on desktop) */}
          <div className="grid grid-cols-5 gap-1 sm:gap-2.5 pt-2.5 sm:pt-3.5 border-t border-slate-800/80">
            {SKILL_META.map((sk) => {
              const val = skillScores[sk.key];
              const mobileShortLabelMap: Record<string, string> = {
                pronunciation: 'Pron.',
                fluency: 'Fluency',
                grammar: 'Grammar',
                vocabulary: 'Vocab',
                comprehension: 'Compreh.',
              };
              const shortLabel = mobileShortLabelMap[sk.key] || sk.label.slice(0, 5);
              return (
                <div
                  key={sk.key}
                  className="rounded-lg bg-[#070c1e] border border-slate-800/80 px-1 py-1.5 sm:p-2.5 text-center sm:text-left min-w-0"
                >
                  <div className="flex flex-col sm:flex-row sm:items-center justify-between text-[10px] gap-0.5 sm:mb-1.5">
                    <span className="text-slate-400 truncate sm:hidden tracking-tight">{shortLabel}</span>
                    <span className="text-slate-400 truncate hidden sm:inline">{sk.label}</span>
                    <span className="font-mono font-semibold text-white tabular-nums">
                      {val > 0 ? val : '—'}
                    </span>
                  </div>
                  <div className="mt-1 sm:mt-0 h-1 sm:h-1.5 rounded-full bg-slate-800 overflow-hidden">
                    <div
                      className={`h-full rounded-full transition-all duration-500 ${sk.color}`}
                      style={{ width: `${val}%` }}
                    />
                  </div>
                </div>
              );
            })}
          </div>

          {/* Primary Call Controls (4-column icon toolbar on mobile to keep screen open & clean) */}
          <div className="space-y-2 sm:space-y-0 sm:flex sm:flex-wrap sm:items-center sm:justify-center sm:gap-2.5">
            <div className="grid grid-cols-4 gap-1.5 sm:contents">
              <button
                onClick={toggleMute}
                disabled={phase === 'connecting' || (voiceEngine === 'turn_based' && tbBusy)}
                className={`fluentra-tap flex flex-col sm:flex-row items-center justify-center gap-1 sm:gap-2 px-1.5 sm:px-5 py-2 sm:py-2.5 min-h-[52px] sm:min-h-[44px] rounded-xl text-[10px] sm:text-sm font-semibold border disabled:opacity-50 ${
                  voiceEngine === 'turn_based' && tbRecording
                    ? 'bg-rose-600/25 border-rose-400/70 text-rose-100 animate-pulse'
                    : muted
                      ? 'bg-amber-500/15 border-amber-400/50 text-amber-200'
                      : 'bg-[#121a3a] border-slate-700 text-white hover:border-violet-400'
                }`}
              >
                {voiceEngine === 'turn_based' ? (
                  <>
                    <Mic className="w-4 h-4 shrink-0" />
                    <span className="truncate">
                      {tbBusy ? 'Thinking…' : tbRecording ? 'Send Voice' : 'Speak'}
                    </span>
                  </>
                ) : (
                  <>
                    {muted ? <MicOff className="w-4 h-4 shrink-0" /> : <Mic className="w-4 h-4 shrink-0" />}
                    <span className="truncate">{muted ? 'Unmute' : 'Mic'}</span>
                  </>
                )}
              </button>

              <button
                onClick={() => void toggleCameraFeed()}
                disabled={phase !== 'live' || cameraBusy}
                className={`fluentra-tap flex flex-col sm:flex-row items-center justify-center gap-1 sm:gap-2 px-1.5 sm:px-4 py-2 sm:py-2.5 min-h-[52px] sm:min-h-[44px] rounded-xl text-[10px] sm:text-sm font-semibold border disabled:opacity-40 ${
                  cameraEnabled
                    ? 'bg-sky-500/20 border-sky-400/60 text-sky-100'
                    : 'bg-[#121a3a] border-slate-700 text-slate-200 hover:border-sky-400 hover:text-white'
                }`}
                title="Share live camera feed for multimodal coaching"
              >
                {cameraEnabled ? <Video className="w-4 h-4 text-sky-300 shrink-0" /> : <VideoOff className="w-4 h-4 shrink-0" />}
                <span className="truncate">{cameraBusy ? 'Start…' : cameraEnabled ? 'Cam On' : 'Camera'}</span>
              </button>

              <button
                onClick={handleManualInterrupt}
                disabled={phase !== 'live'}
                className="fluentra-tap flex flex-col sm:flex-row items-center justify-center gap-1 sm:gap-2 px-1.5 sm:px-4 py-2 sm:py-2.5 min-h-[52px] sm:min-h-[44px] rounded-xl text-[10px] sm:text-sm font-semibold bg-[#121a3a] border border-slate-700 text-slate-200 hover:border-sky-400 hover:text-white disabled:opacity-40"
                title="Pause teacher immediately so you can speak"
              >
                <Hand className="w-4 h-4 text-sky-300 shrink-0" />
                <span className="truncate">Interrupt</span>
              </button>

              <button
                onClick={() => setShowTextBox((v) => !v)}
                disabled={phase !== 'live'}
                className={`fluentra-tap flex flex-col sm:flex-row items-center justify-center gap-1 sm:gap-2 px-1.5 sm:px-3.5 py-2 sm:py-2.5 min-h-[52px] sm:min-h-[44px] rounded-xl text-[10px] sm:text-xs font-medium border disabled:opacity-40 ${
                  showTextBox
                    ? 'bg-violet-600/20 border-violet-500/50 text-white'
                    : 'bg-[#080d20] border-slate-700 text-slate-300 hover:text-white'
                }`}
                title="Type a message in noisy environments"
              >
                <MessageSquareText className="w-4 h-4 shrink-0" />
                <span className="truncate">Type</span>
              </button>
            </div>

            <button
              onClick={() => void finalizeAndSummarize()}
              className="fluentra-tap w-full sm:w-auto inline-flex items-center justify-center gap-2 px-5 py-2.5 min-h-[46px] sm:min-h-[44px] rounded-xl text-sm font-semibold bg-rose-600 hover:bg-rose-500 text-white"
            >
              <PhoneOff className="w-4 h-4 shrink-0" />
              <span>End &amp; Report</span>
            </button>
          </div>

          {showTextBox && phase === 'live' && (
            <form onSubmit={handleTextNudgeSubmit} className="mt-4 flex items-center gap-2">
              <input
                type="text"
                value={textDraft}
                onChange={(e) => setTextDraft(e.target.value)}
                placeholder="Type a quick line if you're in a quiet room..."
                maxLength={800}
                className="flex-1 min-h-[44px] px-3.5 py-2.5 rounded-xl bg-[#070b1c] border border-slate-700 text-sm sm:text-xs text-white placeholder-slate-500 focus:outline-none focus:border-violet-500"
              />
              <button
                type="submit"
                disabled={!textDraft.trim()}
                className="min-h-[44px] min-w-[44px] inline-flex items-center justify-center px-3.5 py-2 rounded-xl bg-violet-600 hover:bg-violet-500 text-white text-xs font-semibold disabled:opacity-50"
                aria-label="Send typed message"
              >
                <Send className="w-4 h-4" />
              </button>
            </form>
          )}

          {(error || notice) && (
            <div
              className={`mt-3 rounded-xl border px-3.5 py-2.5 text-center text-xs ${
                error
                  ? 'border-rose-500/35 bg-rose-500/10 text-rose-200'
                  : 'border-sky-500/30 bg-sky-500/10 text-sky-200'
              }`}
            >
              <p>{error || notice}</p>
              {error && /mic|permission|audio|denied|notallowed/i.test(error) && (
                <p className="mt-1 text-[11px] text-rose-300/90">
                  Mobile tip: Open your browser&apos;s site lock icon &rarr; Allow Microphone, or use Type mode below.
                </p>
              )}
            </div>
          )}
        </section>

        {/* Right: Live Transcript & Gentle Teacher Corrections */}
        <aside
          className={`lg:col-span-5 rounded-2xl border border-slate-800 bg-[#0b1026] flex-col h-[calc(100dvh-250px)] min-h-[320px] max-h-[540px] lg:h-[580px] lg:max-h-none ${
            mobileLiveView === 'chat' ? 'flex' : 'hidden lg:flex'
          }`}
        >
          <div className="p-3 border-b border-slate-800 flex items-center gap-2">
            <button
              onClick={() => setPanelTab('transcript')}
              className={`flex-1 px-3 py-2 rounded-lg text-xs font-semibold transition-colors flex items-center justify-center gap-1.5 ${
                panelTab === 'transcript'
                  ? 'bg-violet-600/20 text-white border border-violet-500/40'
                  : 'text-slate-400 hover:text-white border border-transparent'
              }`}
            >
              <MessageSquareText className="w-3.5 h-3.5" />
              Live Transcript
            </button>
            <button
              onClick={() => {
                setPanelTab('notes');
                setUnreadNotes(0);
              }}
              className={`flex-1 px-3 py-2 rounded-lg text-xs font-semibold transition-colors flex items-center justify-center gap-1.5 ${
                panelTab === 'notes'
                  ? 'bg-sky-600/20 text-white border border-sky-500/40'
                  : 'text-slate-400 hover:text-white border border-transparent'
              }`}
            >
              <Sparkles className="w-3.5 h-3.5" />
              Coach Notes
              {unreadNotes > 0 && panelTab !== 'notes' && (
                <span className="ml-0.5 px-1.5 py-0.2 rounded bg-sky-500 text-[#060918] text-[10px] font-bold">
                  {unreadNotes}
                </span>
              )}
              {unreadNotes === 0 && totalCorrectionsCount > 0 && (
                <span className="text-[10px] text-slate-500">({totalCorrectionsCount})</span>
              )}
            </button>
          </div>

          {panelTab === 'transcript' ? (
            <div className="flex-1 overflow-y-auto p-4 space-y-3">
              {messages.length === 0 && !liveCoachText && !liveStudentText && (
                <p className="text-xs text-slate-500 text-center py-12">
                  Live captions will appear here word-by-word as you and {selectedCoach.name} talk.
                </p>
              )}
              {messages.map((m) => (
                <div key={m.id} className={`flex ${m.role === 'user' ? 'justify-end' : 'justify-start'}`}>
                  <div
                    className={`max-w-[86%] rounded-2xl px-3.5 py-2.5 text-xs leading-relaxed ${
                      m.role === 'user'
                        ? 'bg-violet-600 text-white'
                        : 'bg-[#121936] border border-slate-700/70 text-slate-100'
                    }`}
                  >
                    <p className="text-[10px] opacity-70 mb-0.5 font-medium">
                      {m.role === 'user' ? 'You' : selectedCoach.name}
                      {m.interrupted ? ' · paused' : ''}
                    </p>
                    <p>{m.text}</p>
                    {m.role === 'user' && m.corrections && m.corrections.length > 0 && (
                      <button
                        onClick={() => {
                          setPanelTab('notes');
                          setUnreadNotes(0);
                        }}
                        className="mt-1.5 text-[10px] text-amber-200 underline underline-offset-2"
                      >
                        {m.corrections.length} gentle tip{m.corrections.length > 1 ? 's' : ''} ready
                      </button>
                    )}
                  </div>
                </div>
              ))}

              {liveStudentText && (
                <div className="flex justify-end">
                  <div className="max-w-[86%] rounded-2xl px-3.5 py-2.5 text-xs leading-relaxed bg-violet-600/60 border border-violet-400/50 text-white italic">
                    <p className="text-[10px] opacity-80 mb-0.5">You (speaking…)</p>
                    {liveStudentText}
                  </div>
                </div>
              )}

              {liveCoachText && (
                <div className="flex justify-start">
                  <div className="max-w-[86%] rounded-2xl px-3.5 py-2.5 text-xs leading-relaxed bg-[#121936]/80 border border-sky-500/40 text-slate-100">
                    <p className="text-[10px] text-sky-300 mb-0.5">{selectedCoach.name} (speaking…)</p>
                    {liveCoachText}
                  </div>
                </div>
              )}
              <div ref={transcriptEndRef} />
            </div>
          ) : (
            <div className="flex-1 overflow-y-auto p-4 space-y-4">
              {interviewConfig.mode === 'interview' &&
              interviewConfig.feedbackMode === 'real_interview' ? (
                <div className="rounded-xl bg-violet-500/10 border border-violet-500/30 p-4 text-xs space-y-2 text-center my-6">
                  <Briefcase className="w-5 h-5 text-violet-300 mx-auto" />
                  <p className="font-semibold text-white">Real Interview Mode Active</p>
                  <p className="text-slate-300 leading-relaxed">
                    All grammar, pronunciation, vocabulary, and hiring-manager notes are being saved silently so nothing interrupts your interview. Click{' '}
                    <span className="text-white font-semibold">End &amp; Report</span> when you finish to unlock your full coaching breakdown.
                  </p>
                </div>
              ) : analyzingNotes ? (
                <div className="rounded-xl bg-sky-500/10 border border-sky-500/30 px-3.5 py-2.5 text-xs text-sky-200 flex items-center gap-2">
                  <span className="w-2 h-2 rounded-full bg-sky-400 animate-pulse shrink-0" />
                  Reviewing your latest sentence…
                </div>
              ) : null}

              {notesError &&
                !(
                  interviewConfig.mode === 'interview' &&
                  interviewConfig.feedbackMode === 'real_interview'
                ) && (
                <div className="rounded-xl bg-rose-500/10 border border-rose-500/30 px-3.5 py-2.5 text-xs text-rose-200">
                  {notesError}
                </div>
              )}

              {interviewConfig.mode === 'interview' &&
              interviewConfig.feedbackMode === 'real_interview' ? null : feedbackFeed.length ===
                  0 &&
                !analyzingNotes &&
                !notesError ? (
                <p className="text-xs text-slate-500 text-center py-12">
                  Simple-English corrections, vocab upgrades, and pronunciation tips will appear gently after each turn — without interrupting your call.
                </p>
              ) : (
                feedbackFeed.map((item) => (
                  <div
                    key={item.turnId}
                    className="rounded-xl bg-[#080d20] border border-slate-800 p-3.5 space-y-2.5 text-xs"
                  >
                    <div className="flex items-start justify-between gap-2">
                      <p className="text-[11px] text-slate-400 italic line-clamp-2">
                        &ldquo;{item.studentText}&rdquo;
                      </p>
                      <span
                        className={`shrink-0 text-[10px] font-mono px-1.5 py-0.5 rounded border ${
                          item.audioVerified
                            ? 'border-emerald-500/40 bg-emerald-500/10 text-emerald-300'
                            : 'border-slate-700 bg-slate-800/60 text-slate-400'
                        }`}
                      >
                        {item.audioVerified ? 'Audio' : 'Text'}
                        {item.speechMetrics?.wpm ? ` · ${item.speechMetrics.wpm} wpm` : ''}
                      </span>
                    </div>

                    <div className="flex items-center justify-between gap-2">
                      <span className="text-emerald-300 font-medium">{item.encouragement}</span>
                      <span className="font-mono text-[10px] text-sky-300 shrink-0">
                        +{item.xpAwarded} XP
                      </span>
                    </div>

                    {item.corrections.length > 0 ? (
                      <div className="space-y-2 pt-1">
                        {item.corrections.map((c, idx) => (
                          <div key={idx} className="rounded-lg bg-[#0d142c] border border-slate-800 p-2.5">
                            <p className="text-rose-300 line-through">{c.original}</p>
                            <p className="text-emerald-300 font-semibold mt-0.5">{c.corrected}</p>
                            <p className="text-slate-400 mt-1 leading-relaxed">{c.explanation}</p>
                          </div>
                        ))}
                      </div>
                    ) : (
                      <p className="text-[11px] text-emerald-300/90">
                        Sounds natural — no grammar fixes needed!
                      </p>
                    )}

                    {item.vocabularySuggestions.length > 0 && (
                      <div className="space-y-1.5 pt-1 border-t border-slate-800/70">
                        <p className="text-[10px] font-semibold text-sky-300 uppercase tracking-wide">
                          Try This Expression
                        </p>
                        {item.vocabularySuggestions.map((v, idx) => (
                          <p key={idx} className="text-slate-300 leading-relaxed">
                            <span className="text-white font-semibold">{v.word}</span> — {v.meaning}
                          </p>
                        ))}
                      </div>
                    )}

                    {item.pronunciationTip && (
                      <div className="rounded-lg bg-violet-500/10 border border-violet-500/30 p-2.5 space-y-1">
                        <p className="text-[10px] font-semibold uppercase tracking-wide text-violet-300 flex items-center gap-1.5">
                          <Volume2 className="w-3.5 h-3.5 shrink-0" />
                          Say It Like This
                        </p>
                        <p className="text-[11px] text-violet-100 leading-relaxed">
                          {item.pronunciationTip}
                        </p>
                      </div>
                    )}

                    {(item.studentAudioUrl || item.corrections[0]?.corrected) && (
                      <VoiceComparisonCard
                        compact
                        studentAudioUrl={item.studentAudioUrl}
                        studentText={item.studentText}
                        nativeText={item.corrections[0]?.corrected || item.studentText}
                        coachVoice={selectedCoach.voice}
                        coachLabel={`${selectedCoach.name} Model`}
                        onBeforePlay={() => {
                          audioRef.current?.interruptPlayback();
                          if (audioRef.current && !mutedRef.current) {
                            audioRef.current.setMuted(true);
                            mutedRef.current = true;
                            setMuted(true);
                          }
                        }}
                      />
                    )}
                  </div>
                ))
              )}
            </div>
          )}

          {/* Mobile Sticky Call Bar while viewing Transcript / Coach Notes */}
          <div className="lg:hidden border-t border-slate-800 p-2.5 space-y-2 bg-[#080d20]/95 rounded-b-2xl">
            {showTextBox && phase === 'live' && (
              <form onSubmit={handleTextNudgeSubmit} className="flex items-center gap-2">
                <input
                  type="text"
                  value={textDraft}
                  onChange={(e) => setTextDraft(e.target.value)}
                  placeholder="Type a response..."
                  maxLength={800}
                  className="flex-1 min-h-[42px] px-3 py-2 rounded-xl bg-[#0b1026] border border-slate-700 text-sm text-white placeholder-slate-500 focus:outline-none focus:border-violet-500"
                />
                <button
                  type="submit"
                  disabled={!textDraft.trim()}
                  className="min-h-[42px] min-w-[42px] inline-flex items-center justify-center rounded-xl bg-violet-600 text-white disabled:opacity-50"
                  aria-label="Send message"
                >
                  <Send className="w-4 h-4" />
                </button>
              </form>
            )}
            <div className="grid grid-cols-4 gap-1.5">
              <button
                type="button"
                onClick={toggleMute}
                disabled={phase === 'connecting' || (voiceEngine === 'turn_based' && tbBusy)}
                className={`min-h-[42px] rounded-xl text-xs font-semibold border flex items-center justify-center gap-1 disabled:opacity-50 ${
                  voiceEngine === 'turn_based' && tbRecording
                    ? 'bg-rose-600/25 border-rose-400/70 text-rose-100 animate-pulse'
                    : muted
                      ? 'bg-amber-500/15 border-amber-400/50 text-amber-200'
                      : 'bg-[#121a3a] border-slate-700 text-white'
                }`}
              >
                {voiceEngine === 'turn_based' ? (
                  <>
                    <Mic className="w-3.5 h-3.5" />
                    <span>{tbBusy ? 'Wait…' : tbRecording ? 'Send' : 'Speak'}</span>
                  </>
                ) : (
                  <>
                    {muted ? <MicOff className="w-3.5 h-3.5" /> : <Mic className="w-3.5 h-3.5" />}
                    <span>{muted ? 'Unmute' : 'Mute'}</span>
                  </>
                )}
              </button>
              <button
                type="button"
                onClick={handleManualInterrupt}
                disabled={phase !== 'live'}
                className="min-h-[42px] rounded-xl text-xs font-semibold bg-[#121a3a] border border-slate-700 text-slate-200 flex items-center justify-center gap-1 disabled:opacity-40"
              >
                <Hand className="w-3.5 h-3.5 text-sky-300" />
                <span>Pause</span>
              </button>
              <button
                type="button"
                onClick={() => setShowTextBox((v) => !v)}
                disabled={phase !== 'live'}
                className="min-h-[42px] rounded-xl text-xs font-semibold bg-[#0b1026] border border-slate-700 text-slate-200 flex items-center justify-center gap-1 disabled:opacity-40"
              >
                <MessageSquareText className="w-3.5 h-3.5" />
                <span>Type</span>
              </button>
              <button
                type="button"
                onClick={() => void finalizeAndSummarize()}
                className="min-h-[42px] rounded-xl text-xs font-semibold bg-rose-600 text-white flex items-center justify-center gap-1"
              >
                <PhoneOff className="w-3.5 h-3.5" />
                <span>End</span>
              </button>
            </div>
          </div>
        </aside>
      </div>
    </div>
  );
}
