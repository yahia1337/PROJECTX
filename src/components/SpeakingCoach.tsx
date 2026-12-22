import { FormEvent, useCallback, useEffect, useRef, useState } from 'react';
import { AnimatePresence, motion } from 'framer-motion';
import {
  Award,
  CheckCircle2,
  Clock,
  Flame,
  Hand,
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
import { LiveAudioEngine } from '../lib/liveAudio';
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

export function SpeakingCoach() {
  const { user, profile, platformConfig, isVerified, updateLocalAndRemoteProfile } = useAuth();

  // Lobby selection state
  const [selectedCoach, setSelectedCoach] = useState<CoachPersona>(AI_COACHES[0]);
  const [selectedCategory, setSelectedCategory] = useState<'All' | ScenarioCategory>('All');
  const [selectedScenario, setSelectedScenario] = useState<RoleplayScenario>(ROLEPLAY_SCENARIOS[2]);
  const [cefrLevel, setCefrLevel] = useState<CefrLevel>(profile?.cefrLevel ?? 'B1');
  const [coachingStyle, setCoachingStyle] = useState<CoachingStyle>('balanced');
  const [adaptiveFocusHint, setAdaptiveFocusHint] = useState<string>('');
  const [showPhonemeLab, setShowPhonemeLab] = useState(false);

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
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [summary, setSummary] = useState<SessionSummary | null>(null);

  // Refs for fresh values inside gemini-live.ts WebSocket, Camera & Audio callbacks
  const liveClientRef = useRef<GeminiLiveClient | null>(null);
  const cameraRef = useRef<LiveCameraEngine | null>(null);
  const cameraVideoRef = useRef<HTMLVideoElement | null>(null);
  const audioRef = useRef<LiveAudioEngine | null>(null);
  const timerRef = useRef<number | null>(null);
  const connectTimeoutRef = useRef<number | null>(null);
  const interruptedResetRef = useRef<number | null>(null);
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
  const transcriptEndRef = useRef<HTMLDivElement | null>(null);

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
    transcriptEndRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [messages, liveStudentText, liveCoachText, panelTab]);

  const stopAllHardware = useCallback(() => {
    liveReadyRef.current = false;
    if (timerRef.current !== null) {
      window.clearInterval(timerRef.current);
      timerRef.current = null;
    }
    if (connectTimeoutRef.current !== null) {
      window.clearTimeout(connectTimeoutRef.current);
      connectTimeoutRef.current = null;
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
  }, []);

  useEffect(() => {
    return () => {
      stopAllHardware();
    };
  }, [stopAllHardware]);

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
      recentHistory: Array<{ role: 'user' | 'assistant'; text: string }>
    ) => {
      if (!studentText || studentText.trim().split(/\s+/).length < 2) return;
      setAnalyzingNotes(true);
      setNotesError('');
      try {
        const res = await authFetch('/api/coach/analyze-turn', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            cefrLevel: cefrRef.current,
            scenarioTitle: scenarioRef.current.title,
            lastTeacherText: teacherBefore,
            recentHistory,
            studentText,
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
          studentText,
          scores: nextScores,
          corrections: Array.isArray(data.corrections) ? data.corrections : [],
          vocabularySuggestions: Array.isArray(data.vocabularySuggestions) ? data.vocabularySuggestions : [],
          pronunciationTip: String(data.pronunciationTip || ''),
          encouragement: String(data.encouragement || ''),
          xpAwarded: earned,
        };
        const nextFeed = [feedbackItem, ...feedbackRef.current].slice(0, 12);
        feedbackRef.current = nextFeed;
        setFeedbackFeed(nextFeed);
        setUnreadNotes((n) => n + 1);

        // Exact arithmetic mean across all analyzed turns in this session
        const n = nextFeed.length;
        setSkillScores({
          pronunciation: Math.round(nextFeed.reduce((s, f) => s + f.scores.pronunciation, 0) / n),
          fluency: Math.round(nextFeed.reduce((s, f) => s + f.scores.fluency, 0) / n),
          grammar: Math.round(nextFeed.reduce((s, f) => s + f.scores.grammar, 0) / n),
          vocabulary: Math.round(nextFeed.reduce((s, f) => s + f.scores.vocabulary, 0) / n),
          comprehension: Math.round(nextFeed.reduce((s, f) => s + f.scores.comprehension, 0) / n),
        });

        // Attach subtle coaching data to matching message if still present
        setMessages((prev) =>
          prev.map((m) =>
            m.id === turnId
              ? {
                  ...m,
                  corrections: feedbackItem.corrections,
                  grammarScore: nextScores.grammar,
                  pronunciationTip: feedbackItem.pronunciationTip,
                }
              : m
          )
        );
      } catch (err) {
        setNotesError(err instanceof Error ? err.message : 'Unable to reach Coach Notes right now.');
      } finally {
        setAnalyzingNotes(false);
      }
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
        const res = await authFetch('/api/coach/summary', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            scenarioTitle: scenarioRef.current.title,
            cefrLevel: cefrRef.current,
            messages: history.map((m) => ({ role: m.role, text: m.text })),
          }),
        });
        const data = await res.json();
        if (!res.ok) throw new Error(data.error || 'Could not generate session summary.');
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
            title: `Live voice: ${scenarioRef.current.title}`.slice(0, 160),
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

  const startLiveSession = async () => {
    setError('');
    setNotice('');
    setSummary(null);

    if (limitReached) {
      setError(`You reached today's ${limitMinutes}-minute speaking limit. Great work — come back tomorrow!`);
      return;
    }

    isEndingRef.current = false;
    frozenElapsedRef.current = 0;
    liveReadyRef.current = false;
    sound.unlock();
    setMessages([]);
    messagesRef.current = [];
    feedbackRef.current = [];
    setFeedbackFeed([]);
    setLiveStudentText('');
    setLiveCoachText('');
    setUnreadNotes(0);
    setAnalyzingNotes(false);
    setNotesError('');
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
        scenarioTitle: selectedScenario.title.slice(0, 120),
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

    // 1. Start microphone & unlock 24kHz Web Audio output FIRST inside the user gesture,
    //    so WebSocket onopen can never fire before handlers are attached.
    const audio = new LiveAudioEngine({
      onMicPcmBase64: (base64) => {
        liveClientRef.current?.sendAudioPcm(base64);
      },
      onInputLevel: (lvl) => {
        setInputLevel(lvl);
      },
      onOutputLevel: (lvl) => {
        setOutputLevel(lvl);
        if (lvl > 0.035) {
          setOrbState('speaking');
        } else if (mutedRef.current) {
          setOrbState('muted');
        } else {
          setOrbState((cur) => (cur === 'interrupted' ? cur : 'listening'));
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
    const client = new GeminiLiveClient({
      onReady: () => {
        if (connectTimeoutRef.current !== null) {
          window.clearTimeout(connectTimeoutRef.current);
          connectTimeoutRef.current = null;
        }
        liveReadyRef.current = true;
        sound.playMicToggle(true);
        sessionStartMsRef.current = Date.now();
        setPhase('live');
        setOrbState('listening');
        void logAiUsage('coach_live', 'gemini-4-live', 450);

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
        }, 1200);
      },
      onTurnComplete: (studentFinal, teacherFinal) => {
        const teacherBefore = lastTeacherTextRef.current;
        const additions: CoachMessage[] = [];
        let studentMsgId = '';
        if (studentFinal) {
          studentMsgId = `u_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
          additions.push({ id: studentMsgId, role: 'user', text: studentFinal });
          void persistMessage('user', studentFinal);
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

        if (studentFinal && studentMsgId) {
          void analyzeStudentTurn(studentFinal, teacherBefore, studentMsgId, recentBefore);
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
            ? `${selectedCoach.name} can now see your live camera feed for multimodal coaching.`
            : 'Camera vision turned off — continuing in voice mode.'
        );
        window.setTimeout(() => setNotice(''), 3200);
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
      onError: (message) => {
        if (!isEndingRef.current) {
          sound.playError();
          setError(message);
          if (phaseRef.current === 'connecting' || !messagesRef.current.some((m) => m.role === 'user')) {
            stopAllHardware();
            setPhase('lobby');
            setOrbState('idle');
          }
        }
      },
      onClosed: () => {
        if (!isEndingRef.current && phaseRef.current === 'connecting') {
          setPhase('lobby');
          setOrbState('idle');
        }
      },
    });
    liveClientRef.current = client;

    connectTimeoutRef.current = window.setTimeout(() => {
      if (!liveReadyRef.current && phaseRef.current === 'connecting') {
        sound.playError();
        stopAllHardware();
        setPhase('lobby');
        setOrbState('idle');
        setError(`Could not reach ${selectedCoach.name} on the live voice server. Please check your connection and try again.`);
      }
    }, 15000);

    client.connect({
      coachName: selectedCoach.name,
      coachPersona: selectedCoach.personaPrompt,
      voice: selectedCoach.voice,
      scenarioTitle: selectedScenario.title,
      scenarioPrompt: selectedScenario.prompt,
      missionGoal: selectedScenario.missionGoal,
      openingLine: selectedScenario.openingLine,
      cefrLevel,
      coachingStyle: styleRef.current,
      adaptiveFocusHint: adaptiveHintRef.current || undefined,
      studentName: profile?.displayName?.split(' ')[0] || '',
      remainingSeconds: secondsRemainingToday,
      maxLimitSeconds: limitSeconds,
      cameraEnabled: false,
    });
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

  const toggleMute = () => {
    const next = !muted;
    mutedRef.current = next;
    setMuted(next);
    audioRef.current?.setMuted(next);
    sound.playMicToggle(!next);
    setOrbState(next ? 'muted' : 'listening');
  };

  const handleManualInterrupt = useCallback(() => {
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
    if (!clean || !liveClientRef.current?.isReady()) return;
    audioRef.current?.interruptPlayback();
    liveClientRef.current.sendText(clean);
    setTextDraft('');
  };

  const resetToLobby = () => {
    stopAllHardware();
    setPhase('lobby');
    setOrbState('idle');
    setSummary(null);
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
      <div className="space-y-7">
        {showPhonemeLab && (
          <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/80 backdrop-blur-sm overflow-y-auto">
            <div className="w-full max-w-4xl my-auto">
              <PhonemePronunciationCoach onClose={() => setShowPhonemeLab(false)} />
            </div>
          </div>
        )}

        {/* Top Hero Bar with 15-min Daily Budget */}
        <section className="rounded-2xl border border-slate-800 bg-gradient-to-br from-[#0e1533] via-[#0b1026] to-[#171137] p-6 flex flex-col lg:flex-row lg:items-center justify-between gap-6">
          <div>
            <p className="text-xs font-semibold text-sky-300 tracking-wide uppercase mb-1.5 flex items-center gap-1.5">
              <Zap className="w-3.5 h-3.5" />
              Real-Time American English Voice Studio
            </p>
            <h2 className="font-display text-2xl lg:text-3xl font-bold text-white tracking-tight">
              AI Speaking Coach
            </h2>
            <p className="text-sm text-slate-300 mt-1.5 max-w-xl leading-relaxed">
              Have a natural, live voice conversation with a real-feeling American English teacher. Interrupt anytime, get gentle coaching notes, and track all 5 core speaking skills.
            </p>
            <div className="mt-4 flex flex-wrap items-center gap-3">
              <button
                type="button"
                onClick={() => setShowPhonemeLab(true)}
                className="inline-flex items-center gap-2 px-3.5 py-1.5 rounded-lg border border-violet-500/40 bg-violet-600/15 hover:bg-violet-600/25 text-xs font-semibold text-violet-200 transition"
              >
                <Volume2 className="w-3.5 h-3.5 text-sky-300" />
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

        {/* Step 01: Teacher Selection */}
        <section>
          <p className="text-xs font-semibold text-violet-300 mb-3">01. Choose Your Teacher</p>
          <div className="grid md:grid-cols-3 gap-4">
            {AI_COACHES.map((coach) => {
              const active = selectedCoach.id === coach.id;
              return (
                <button
                  key={coach.id}
                  onClick={() => {
                    sound.playTab();
                    setSelectedCoach(coach);
                  }}
                  className={`text-left rounded-2xl border p-4 transition-all flex items-start gap-4 ${
                    active
                      ? 'border-violet-500 bg-violet-600/15 shadow-lg shadow-violet-950/40'
                      : 'border-slate-800 bg-[#0b1026] hover:border-slate-700'
                  }`}
                >
                  <img
                    src={safeExternalUrl(coach.avatarUrl)}
                    alt={coach.name}
                    referrerPolicy="no-referrer"
                    className={`w-16 h-16 rounded-xl object-cover object-top shrink-0 border-2 ${
                      active ? 'border-violet-400' : 'border-slate-700'
                    }`}
                  />
                  <div className="min-w-0">
                    <div className="flex items-center justify-between gap-2">
                      <p className="font-display text-base font-bold text-white">{coach.name}</p>
                      {active && (
                        <span className="text-[10px] font-semibold text-violet-200 uppercase tracking-wider">
                          Selected
                        </span>
                      )}
                    </div>
                    <p className="text-xs text-sky-300 mt-0.5">{coach.accent}</p>
                    <p className="text-xs text-slate-400 leading-relaxed mt-1.5">{coach.specialty}</p>
                  </div>
                </button>
              );
            })}
          </div>
        </section>

        {/* Step 02: Scenario Picker */}
        <section className="space-y-4">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <p className="text-xs font-semibold text-sky-300">02. Pick a Real-World Mission</p>
            <div className="flex flex-wrap gap-1.5">
              {SCENARIO_CATEGORIES.map((cat) => {
                const active = selectedCategory === cat;
                return (
                  <button
                    key={cat}
                    onClick={() => {
                      sound.playTab();
                      setSelectedCategory(cat);
                    }}
                    className={`px-3 py-1.5 rounded-lg text-xs font-medium transition-colors whitespace-nowrap ${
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

          <div className="grid md:grid-cols-2 lg:grid-cols-3 gap-4">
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
                  className={`text-left rounded-xl border p-5 transition-all flex flex-col justify-between gap-3 ${
                    active
                      ? 'border-sky-400/70 bg-sky-500/10 shadow-lg shadow-sky-950/30'
                      : 'border-slate-800 bg-[#0b1026] hover:border-slate-700'
                  }`}
                >
                  <div>
                    <div className="flex items-center justify-between gap-2 text-[11px] mb-2">
                      <span className="text-violet-300 font-medium">{sc.category}</span>
                      <span className="font-mono text-slate-400">CEFR {sc.recommendedLevel}</span>
                    </div>
                    <p className="font-display text-sm font-bold text-white">{sc.title}</p>
                    <p className="text-xs text-slate-400 leading-relaxed mt-1">{sc.context}</p>
                  </div>
                  <p className="text-[11px] text-emerald-300/90 border-t border-slate-800/80 pt-2.5 leading-relaxed">
                    Goal: {sc.missionGoal}
                  </p>
                </button>
              );
            })}
          </div>
        </section>

        {/* Step 03: CEFR Level, Conversation Feel & Launch */}
        <section className="rounded-2xl border border-slate-800 bg-[#0b1026] p-5 sm:p-6 space-y-5">
          <div className="flex flex-col xl:flex-row xl:items-center justify-between gap-5">
            <div className="space-y-4">
              <div className="space-y-1.5">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="text-xs text-slate-400 mr-1">Speaking Level:</span>
                  {CEFR_LEVELS.map((lvl) => (
                    <button
                      key={lvl.code}
                      onClick={() => {
                        sound.playTab();
                        setCefrLevel(lvl.code);
                      }}
                      className={`px-3 py-1.5 rounded-lg text-xs font-semibold transition-colors ${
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
                <div className="flex flex-wrap items-center gap-2">
                  <span className="text-xs text-slate-400 mr-1">Conversation Feel:</span>
                  {COACHING_STYLES.map((st) => (
                    <button
                      key={st.id}
                      onClick={() => {
                        sound.playTab();
                        setCoachingStyle(st.id);
                      }}
                      className={`px-3 py-1.5 rounded-lg text-xs font-semibold transition-colors ${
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

            <div className="flex flex-col sm:items-end gap-2 shrink-0">
              <button
                onClick={() => void startLiveSession()}
                disabled={limitReached}
                className="inline-flex items-center justify-center gap-2.5 px-7 py-3.5 rounded-xl bg-gradient-to-r from-violet-600 to-sky-500 hover:from-violet-500 hover:to-sky-400 text-white text-sm font-bold shadow-lg shadow-violet-950/50 transition-all disabled:opacity-50 whitespace-nowrap"
              >
                <Mic className="w-4 h-4" />
                {limitReached ? 'Daily Limit Reached' : `Start Live Call with ${selectedCoach.name}`}
              </button>
              <p className="text-[11px] text-slate-500">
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
      <div className="min-h-[520px] rounded-2xl border border-slate-800 bg-[#0b1026] flex flex-col items-center justify-center p-8 text-center">
        <div className="w-16 h-16 rounded-full border-2 border-violet-500/40 border-t-sky-400 animate-spin mb-5" />
        <h3 className="font-display text-xl font-bold text-white">Preparing your speaking report…</h3>
        <p className="text-sm text-slate-400 mt-2 max-w-md">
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
      <div className="rounded-2xl border border-rose-500/30 bg-[#0b1026] p-8 text-center space-y-4">
        <h3 className="font-display text-xl font-bold text-white">Analysis Unavailable</h3>
        <p className="text-sm text-slate-300 max-w-md mx-auto">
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
        className="space-y-6"
      >
        {showPhonemeLab && (
          <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/80 backdrop-blur-sm overflow-y-auto">
            <div className="w-full max-w-4xl my-auto">
              <PhonemePronunciationCoach onClose={() => setShowPhonemeLab(false)} />
            </div>
          </div>
        )}

        {/* Top Celebration Card */}
        <section className="rounded-2xl border border-violet-500/40 bg-gradient-to-br from-[#12163b] via-[#0b1026] to-[#0a1c30] p-6 sm:p-8 flex flex-col md:flex-row md:items-center justify-between gap-6">
          <div className="space-y-2">
            <p className="text-xs font-semibold text-emerald-300 uppercase tracking-wide flex items-center gap-1.5">
              <Award className="w-4 h-4" />
              Session Complete · {selectedScenario.title}
            </p>
            <h2 className="font-display text-2xl sm:text-3xl font-bold text-white">
              Great work with {selectedCoach.name}!
            </h2>
            <p className="text-sm text-slate-300 max-w-xl leading-relaxed">{summary.summary}</p>
            {notice && <p className="text-xs text-sky-300 pt-1">{notice}</p>}
          </div>

          <div className="flex items-center gap-6 shrink-0">
            <div className="text-center">
              <p className="font-display text-4xl font-bold text-sky-300 tabular-nums">
                {summary.overallScore}%
              </p>
              <p className="text-xs text-slate-400 mt-0.5">Overall Score</p>
            </div>
            <div className="h-12 w-px bg-slate-700" />
            <div className="text-center">
              <p className="font-display text-3xl font-bold text-amber-300 tabular-nums">
                +{summary.xpEarned}
              </p>
              <p className="text-xs text-slate-400 mt-0.5">XP Earned</p>
            </div>
          </div>
        </section>

        <div className="grid lg:grid-cols-12 gap-6">
          {/* 5-Skill Breakdown */}
          <section className="lg:col-span-6 rounded-2xl border border-slate-800 bg-[#0b1026] p-6 space-y-5">
            <div className="flex items-center justify-between">
              <h3 className="font-display text-lg font-bold text-white">5-Skill Breakdown</h3>
              <span className="text-xs font-mono text-slate-400 tabular-nums">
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
          <section className="lg:col-span-6 rounded-2xl border border-slate-800 bg-[#0b1026] p-6 space-y-5">
            <div>
              <p className="text-xs font-semibold text-emerald-300 mb-2">What Went Well</p>
              <ul className="space-y-2 text-sm text-slate-200">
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
              <ul className="space-y-1.5 text-sm text-slate-300">
                {summary.focusAreas.map((f) => (
                  <li key={f}>• {f}</li>
                ))}
              </ul>
            </div>

            <div className="rounded-xl bg-[#080d20] border border-slate-800 p-4">
              <p className="text-xs text-slate-400">Recommended Next Mission</p>
              <p className="text-sm font-semibold text-white mt-0.5">{summary.recommendedNextTopic}</p>
            </div>
          </section>
        </div>

        {/* Key Simple-English Corrections */}
        {summary.keyCorrections.length > 0 && (
          <section className="rounded-2xl border border-slate-800 bg-[#0b1026] p-6 space-y-4">
            <h3 className="font-display text-lg font-bold text-white">Simple Corrections to Remember</h3>
            <div className="grid md:grid-cols-2 gap-4">
              {summary.keyCorrections.map((c, idx) => (
                <div key={idx} className="rounded-xl bg-[#080d20] border border-slate-800 p-4 text-xs space-y-1.5">
                  <p className="text-rose-300 line-through">{c.original}</p>
                  <p className="text-emerald-300 font-semibold text-sm">{c.corrected}</p>
                  <p className="text-slate-400 leading-relaxed">{c.explanation}</p>
                </div>
              ))}
            </div>
          </section>
        )}

        <div className="flex flex-wrap items-center justify-end gap-3">
          {!isVerified && (
            <p className="text-xs text-amber-300 mr-auto">
              Verify your email to save speaking progress across devices.
            </p>
          )}
          <button
            type="button"
            onClick={() => setShowPhonemeLab(true)}
            className="inline-flex items-center gap-2 px-4 py-2.5 rounded-xl border border-sky-500/40 bg-sky-500/15 hover:bg-sky-500/25 text-sky-200 text-sm font-semibold transition-colors"
          >
            <Volume2 className="w-4 h-4 text-sky-300" />
            Phoneme Accent Clinic
          </button>
          <button
            onClick={resetToLobby}
            className="inline-flex items-center gap-2 px-5 py-2.5 rounded-xl border border-slate-700 hover:border-slate-500 text-slate-200 hover:text-white text-sm font-semibold transition-colors"
          >
            <RotateCcw className="w-4 h-4" />
            Choose New Mission
          </button>
          <button
            onClick={() => void startLiveSession()}
            disabled={limitReached}
            className="inline-flex items-center gap-2 px-6 py-2.5 rounded-xl bg-violet-600 hover:bg-violet-500 text-white text-sm font-semibold transition-colors disabled:opacity-50"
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
    <div className="space-y-4">
      {/* Compact Game HUD Bar */}
      <header className="rounded-2xl border border-slate-800 bg-[#0b1026]/90 px-4 py-3 flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-3 min-w-0">
          <img
            src={safeExternalUrl(selectedCoach.avatarUrl)}
            alt={selectedCoach.name}
            referrerPolicy="no-referrer"
            className="w-10 h-10 rounded-full object-cover object-top border border-violet-500/50 shrink-0"
          />
          <div className="min-w-0">
            <p className="text-sm font-bold text-white truncate">
              {selectedCoach.name} · {selectedScenario.title}
            </p>
            <p className="text-[11px] text-slate-400 truncate">
              Goal: {selectedScenario.missionGoal}
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2.5 sm:gap-3 shrink-0">
          {/* Live CEFR Switcher */}
          <select
            value={cefrLevel}
            onChange={(e) => handleMidSessionLevelChange(e.target.value as CefrLevel)}
            aria-label="Adapt speaking level live"
            className="px-2.5 py-1.5 rounded-lg bg-[#080d20] border border-slate-700 text-xs font-semibold text-white focus:outline-none focus:border-violet-500"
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
            className="hidden sm:block px-2.5 py-1.5 rounded-lg bg-[#080d20] border border-slate-700 text-xs font-medium text-sky-200 focus:outline-none focus:border-sky-500"
          >
            {COACHING_STYLES.map((st) => (
              <option key={st.id} value={st.id}>
                {st.label}
              </option>
            ))}
          </select>

          {/* Combo Streak */}
          <div className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-amber-500/10 border border-amber-500/30 text-amber-200 text-xs font-semibold tabular-nums">
            <Flame className="w-3.5 h-3.5 text-amber-400" />
            {comboStreak}
            {comboStreak >= 3 && (
              <span className="text-[10px] text-amber-300 ml-0.5">
                {comboStreak >= 5 ? '×2' : '×1.5'}
              </span>
            )}
          </div>

          {/* Live XP */}
          <div className="relative inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-violet-500/15 border border-violet-500/35 text-violet-200 text-xs font-mono font-bold tabular-nums">
            <Zap className="w-3.5 h-3.5 text-sky-300" />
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
            className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border text-xs font-mono font-bold tabular-nums ${
              remainingSeconds <= 30
                ? 'bg-rose-500/15 border-rose-500/40 text-rose-200'
                : remainingSeconds <= 120
                  ? 'bg-amber-500/15 border-amber-500/40 text-amber-200'
                  : 'bg-[#080d20] border-slate-700 text-sky-200'
            }`}
          >
            <Clock className="w-3.5 h-3.5" />
            {formatClock(remainingSeconds)}
          </div>
        </div>
      </header>

      {/* Main Split: Live Voice Stage + Transcript/Notes */}
      <div className="grid lg:grid-cols-12 gap-4 sm:gap-5">
        {/* Left: Reactive Voice Orb Stage & 5 Live Skill Bars */}
        <section className="lg:col-span-7 min-w-0 rounded-2xl border border-slate-800 bg-gradient-to-b from-[#0d1330] via-[#0a0f24] to-[#080c1e] p-4 sm:p-6 flex flex-col justify-between min-h-[430px] sm:min-h-[520px]">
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
          <div className="relative flex-1 flex flex-col items-center justify-center py-5 sm:py-8">
            {cameraEnabled && (
              <div className="absolute top-1 right-0 w-24 sm:w-40 aspect-[4/3] rounded-xl overflow-hidden border border-sky-400/50 bg-[#050814] shadow-2xl z-10">
                <video
                  ref={cameraVideoRef}
                  autoPlay
                  muted
                  playsInline
                  className="w-full h-full object-cover -scale-x-100"
                />
                <span className="absolute bottom-1 left-1 inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-black/70 text-[9px] sm:text-[10px] font-semibold text-emerald-300">
                  <span className="w-1.5 h-1.5 rounded-full bg-emerald-400 animate-pulse" />
                  <span className="hidden sm:inline">Vision </span>Live
                </span>
              </div>
            )}
            <div className="relative w-44 h-44 sm:w-60 sm:h-60 flex items-center justify-center">
              {/* Outer pulsing halo */}
              <motion.div
                animate={{
                  scale: ringScale * 1.12,
                  opacity: orbState === 'speaking' ? 0.36 : inputLevel > 0.04 ? 0.34 : 0.14,
                }}
                transition={{ type: 'spring', stiffness: 180, damping: 20 }}
                className={`absolute inset-0 rounded-full blur-2xl ${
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
                className={`absolute inset-3 rounded-full border ${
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
                className={`absolute inset-8 rounded-full border-2 ${
                  orbState === 'speaking'
                    ? 'border-violet-300/60'
                    : orbState === 'muted'
                      ? 'border-slate-700'
                      : 'border-emerald-400/55'
                }`}
              />
              {/* Core Portrait Orb */}
              <div className="relative w-32 h-32 sm:w-36 sm:h-36 rounded-full overflow-hidden border-2 border-white/25 shadow-2xl">
                <img
                  src={safeExternalUrl(selectedCoach.avatarUrl)}
                  alt={selectedCoach.name}
                  referrerPolicy="no-referrer"
                  className="w-full h-full object-cover object-top"
                />
                {orbState === 'speaking' && (
                  <div className="absolute inset-0 bg-violet-600/15 flex items-end justify-center pb-2.5">
                    <Volume2 className="w-4 h-4 text-white drop-shadow" />
                  </div>
                )}
              </div>
            </div>

            {/* Live Caption Line directly under the orb */}
            <div className="mt-4 min-h-[56px] max-w-md text-center px-4 flex items-center justify-center">
              {liveCoachText ? (
                <p className="text-sm text-violet-100 leading-relaxed line-clamp-2 transition-opacity duration-200">
                  {liveCoachText}
                </p>
              ) : liveStudentText ? (
                <p className="text-sm text-sky-200 leading-relaxed line-clamp-2 transition-opacity duration-200">
                  &ldquo;{liveStudentText}&rdquo;
                </p>
              ) : (
                <p className="text-xs text-slate-500">
                  Just speak like a real call — interrupt {selectedCoach.name} anytime by talking (or press Space).
                </p>
              )}
            </div>
          </div>

          {/* 5 Live Tracked Skill Bars */}
          <div className="grid grid-cols-2 sm:grid-cols-5 gap-2.5 pt-4 border-t border-slate-800/80 mb-5">
            {SKILL_META.map((sk) => {
              const val = skillScores[sk.key];
              return (
                <div key={sk.key} className="rounded-lg bg-[#070c1e] border border-slate-800/80 p-2.5">
                  <div className="flex items-center justify-between text-[10px] mb-1.5">
                    <span className="text-slate-400 truncate">{sk.label}</span>
                    <span className="font-mono font-semibold text-white tabular-nums">
                      {val > 0 ? val : '—'}
                    </span>
                  </div>
                  <div className="h-1.5 rounded-full bg-slate-800 overflow-hidden">
                    <div
                      className={`h-full rounded-full transition-all duration-500 ${sk.color}`}
                      style={{ width: `${val}%` }}
                    />
                  </div>
                </div>
              );
            })}
          </div>

          {/* Primary Call Controls */}
          <div className="grid grid-cols-2 sm:flex sm:flex-wrap items-center justify-center gap-2 sm:gap-3">
            <button
              onClick={toggleMute}
              disabled={phase === 'connecting'}
              className={`inline-flex items-center justify-center gap-2 px-3.5 sm:px-5 py-3 min-h-[44px] rounded-xl text-xs sm:text-sm font-semibold border transition-colors ${
                muted
                  ? 'bg-amber-500/15 border-amber-400/50 text-amber-200'
                  : 'bg-[#121a3a] border-slate-700 text-white hover:border-violet-400'
              }`}
            >
              {muted ? <MicOff className="w-4 h-4 shrink-0" /> : <Mic className="w-4 h-4 shrink-0" />}
              <span>{muted ? 'Unmute' : 'Mute Mic'}</span>
            </button>

            <button
              onClick={() => void toggleCameraFeed()}
              disabled={phase !== 'live' || cameraBusy}
              className={`inline-flex items-center justify-center gap-2 px-3.5 sm:px-4 py-3 min-h-[44px] rounded-xl text-xs sm:text-sm font-semibold border transition-colors disabled:opacity-40 ${
                cameraEnabled
                  ? 'bg-sky-500/20 border-sky-400/60 text-sky-100'
                  : 'bg-[#121a3a] border-slate-700 text-slate-200 hover:border-sky-400 hover:text-white'
              }`}
              title="Share live camera feed for multimodal coaching"
            >
              {cameraEnabled ? <Video className="w-4 h-4 text-sky-300 shrink-0" /> : <VideoOff className="w-4 h-4 shrink-0" />}
              <span>{cameraBusy ? 'Starting...' : cameraEnabled ? 'Camera On' : 'Camera'}</span>
            </button>

            <button
              onClick={handleManualInterrupt}
              disabled={phase !== 'live'}
              className="inline-flex items-center justify-center gap-2 px-3.5 sm:px-4 py-3 min-h-[44px] rounded-xl text-xs sm:text-sm font-semibold bg-[#121a3a] border border-slate-700 text-slate-200 hover:border-sky-400 hover:text-white transition-colors disabled:opacity-40"
              title="Pause teacher immediately so you can speak"
            >
              <Hand className="w-4 h-4 text-sky-300 shrink-0" />
              <span>Interrupt</span>
            </button>

            <button
              onClick={() => setShowTextBox((v) => !v)}
              disabled={phase !== 'live'}
              className="inline-flex items-center justify-center gap-2 px-3.5 py-3 min-h-[44px] rounded-xl text-xs font-medium bg-[#080d20] border border-slate-700 text-slate-300 hover:text-white transition-colors disabled:opacity-40"
              title="Type a message in noisy environments"
            >
              <MessageSquareText className="w-4 h-4 shrink-0" />
              <span className="sm:hidden">Type</span>
            </button>

            <button
              onClick={() => void finalizeAndSummarize()}
              className="col-span-2 sm:col-span-1 inline-flex items-center justify-center gap-2 px-5 py-3 min-h-[44px] rounded-xl text-sm font-semibold bg-rose-600 hover:bg-rose-500 text-white transition-colors"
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
                className="flex-1 px-3.5 py-2 rounded-lg bg-[#070b1c] border border-slate-700 text-xs text-white placeholder-slate-500 focus:outline-none focus:border-violet-500"
              />
              <button
                type="submit"
                disabled={!textDraft.trim()}
                className="px-3.5 py-2 rounded-lg bg-violet-600 hover:bg-violet-500 text-white text-xs font-semibold disabled:opacity-50"
                aria-label="Send typed message"
              >
                <Send className="w-3.5 h-3.5" />
              </button>
            </form>
          )}

          {(error || notice) && (
            <p className={`mt-3 text-center text-xs ${error ? 'text-rose-300' : 'text-sky-300'}`}>
              {error || notice}
            </p>
          )}
        </section>

        {/* Right: Live Transcript & Gentle Teacher Corrections */}
        <aside className="lg:col-span-5 rounded-2xl border border-slate-800 bg-[#0b1026] flex flex-col h-[520px] lg:h-[580px]">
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
              {analyzingNotes && (
                <div className="rounded-xl bg-sky-500/10 border border-sky-500/30 px-3.5 py-2.5 text-xs text-sky-200 flex items-center gap-2">
                  <span className="w-2 h-2 rounded-full bg-sky-400 animate-pulse shrink-0" />
                  Reviewing your latest sentence…
                </div>
              )}

              {notesError && (
                <div className="rounded-xl bg-rose-500/10 border border-rose-500/30 px-3.5 py-2.5 text-xs text-rose-200">
                  {notesError}
                </div>
              )}

              {feedbackFeed.length === 0 && !analyzingNotes && !notesError ? (
                <p className="text-xs text-slate-500 text-center py-12">
                  Simple-English corrections, vocab upgrades, and pronunciation tips will appear gently after each turn — without interrupting your call.
                </p>
              ) : (
                feedbackFeed.map((item) => (
                  <div
                    key={item.turnId}
                    className="rounded-xl bg-[#080d20] border border-slate-800 p-3.5 space-y-2.5 text-xs"
                  >
                    <p className="text-[11px] text-slate-400 italic line-clamp-2">
                      &ldquo;{item.studentText}&rdquo;
                    </p>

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
                  </div>
                ))
              )}
            </div>
          )}
        </aside>
      </div>
    </div>
  );
}
