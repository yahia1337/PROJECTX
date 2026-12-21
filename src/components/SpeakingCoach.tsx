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
import { LiveAudioEngine } from '../lib/liveAudio';
import { sound } from '../lib/sound';
import {
  AI_COACHES,
  CEFR_LEVELS,
  CefrLevel,
  CoachMessage,
  CoachPersona,
  GrammarCorrection,
  LiveCoachingTurnFeedback,
  ROLEPLAY_SCENARIOS,
  RoleplayScenario,
  SCENARIO_CATEGORIES,
  ScenarioCategory,
  SpeakingSkillScores,
} from '../types/fluentra';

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

function getWsUrl(): string {
  const protocol = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
  return `${protocol}//${window.location.host}/api/live-coach`;
}

export function SpeakingCoach() {
  const { user, profile, platformConfig, isVerified, updateLocalAndRemoteProfile } = useAuth();

  // Lobby selection state
  const [selectedCoach, setSelectedCoach] = useState<CoachPersona>(AI_COACHES[0]);
  const [selectedCategory, setSelectedCategory] = useState<'All' | ScenarioCategory>('All');
  const [selectedScenario, setSelectedScenario] = useState<RoleplayScenario>(ROLEPLAY_SCENARIOS[2]);
  const [cefrLevel, setCefrLevel] = useState<CefrLevel>(profile?.cefrLevel ?? 'B1');

  // Studio live session state
  const [phase, setPhase] = useState<StudioPhase>('lobby');
  const [orbState, setOrbState] = useState<LiveOrbState>('idle');
  const [muted, setMuted] = useState(false);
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
  const [textDraft, setTextDraft] = useState('');
  const [showTextBox, setShowTextBox] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [summary, setSummary] = useState<SessionSummary | null>(null);

  // Refs for fresh values inside WebSocket & Audio callbacks
  const wsRef = useRef<WebSocket | null>(null);
  const audioRef = useRef<LiveAudioEngine | null>(null);
  const timerRef = useRef<number | null>(null);
  const interruptedResetRef = useRef<number | null>(null);
  const sessionIdRef = useRef<string | null>(null);
  const sessionStartMsRef = useRef<number>(0);
  const messagesRef = useRef<CoachMessage[]>([]);
  const feedbackRef = useRef<LiveCoachingTurnFeedback[]>([]);
  const lastTeacherTextRef = useRef<string>('');
  const cefrRef = useRef<CefrLevel>(cefrLevel);
  const coachRef = useRef<CoachPersona>(selectedCoach);
  const scenarioRef = useRef<RoleplayScenario>(selectedScenario);
  const mutedRef = useRef<boolean>(false);
  const sessionXpRef = useRef<number>(0);
  const comboRef = useRef<number>(0);
  const isEndingRef = useRef<boolean>(false);
  const phaseRef = useRef<StudioPhase>('lobby');
  const transcriptEndRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    phaseRef.current = phase;
  }, [phase]);

  // Daily 15-minute speaking quota
  const today = todayDateString();
  const limitMinutes = Math.min(60, Math.max(5, platformConfig.dailySpeakingLimitMinutes || 15));
  const limitSeconds = limitMinutes * 60;
  const secondsUsedToday =
    profile?.speakingMinutesDate === today
      ? typeof profile?.speakingSecondsToday === 'number'
        ? profile.speakingSecondsToday
        : (profile?.speakingMinutesToday ?? 0) * 60
      : 0;
  const secondsRemainingToday = Math.max(0, limitSeconds - secondsUsedToday);
  const limitReached = secondsRemainingToday < 15;
  const quotaPct = Math.min(100, Math.round((secondsUsedToday / Math.max(1, limitSeconds)) * 100));

  useEffect(() => {
    cefrRef.current = cefrLevel;
  }, [cefrLevel]);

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
    if (timerRef.current !== null) {
      window.clearInterval(timerRef.current);
      timerRef.current = null;
    }
    if (interruptedResetRef.current !== null) {
      window.clearTimeout(interruptedResetRef.current);
      interruptedResetRef.current = null;
    }
    if (audioRef.current) {
      audioRef.current.stop();
      audioRef.current = null;
    }
    if (wsRef.current) {
      try {
        if (wsRef.current.readyState === WebSocket.OPEN) {
          wsRef.current.send(JSON.stringify({ type: 'end' }));
        }
        wsRef.current.close();
      } catch {
        // ignore
      }
      wsRef.current = null;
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
    async (studentText: string, teacherBefore: string, turnId: string) => {
      if (!studentText || studentText.trim().split(/\s+/).length < 2) return;
      try {
        const res = await fetch('/api/coach/analyze-turn', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            cefrLevel: cefrRef.current,
            scenarioTitle: scenarioRef.current.title,
            lastTeacherText: teacherBefore,
            studentText,
          }),
        });
        if (!res.ok) return;
        const data = await res.json();
        if (data.usage) {
          void logAiUsage('coach_chat', data.usage.model, data.usage.estimatedTokens);
        }

        const nextScores: SpeakingSkillScores = {
          pronunciation: Number(data.scores?.pronunciation ?? 78),
          fluency: Number(data.scores?.fluency ?? 78),
          grammar: Number(data.scores?.grammar ?? 78),
          vocabulary: Number(data.scores?.vocabulary ?? 76),
          comprehension: Number(data.scores?.comprehension ?? 82),
        };

        const avg = (nextScores.pronunciation + nextScores.fluency + nextScores.grammar + nextScores.vocabulary + nextScores.comprehension) / 5;
        const nextCombo = avg >= 70 ? comboRef.current + 1 : 0;
        comboRef.current = nextCombo;
        setComboStreak(nextCombo);

        const multiplier = nextCombo >= 5 ? 2 : nextCombo >= 3 ? 1.5 : 1;
        const earned = Math.round(Number(data.xpAwarded ?? 15) * multiplier);
        sessionXpRef.current += earned;
        setSessionXp(sessionXpRef.current);
        setLastXpPop(earned);
        window.setTimeout(() => setLastXpPop(null), 1600);

        // Smooth rolling average across turns in this session
        const count = feedbackRef.current.length;
        setSkillScores((prev) => ({
          pronunciation: Math.round(((prev.pronunciation * count) + nextScores.pronunciation) / (count + 1)),
          fluency: Math.round(((prev.fluency * count) + nextScores.fluency) / (count + 1)),
          grammar: Math.round(((prev.grammar * count) + nextScores.grammar) / (count + 1)),
          vocabulary: Math.round(((prev.vocabulary * count) + nextScores.vocabulary) / (count + 1)),
          comprehension: Math.round(((prev.comprehension * count) + nextScores.comprehension) / (count + 1)),
        }));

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
        feedbackRef.current = [feedbackItem, ...feedbackRef.current].slice(0, 12);
        setFeedbackFeed(feedbackRef.current);

        if (feedbackItem.corrections.length > 0) {
          setUnreadNotes((n) => n + feedbackItem.corrections.length);
        }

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
      } catch {
        // Non-blocking background coaching should never interrupt live voice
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
        : elapsedSeconds;

      stopAllHardware();

      if (reasonNotice) {
        setNotice(reasonNotice);
      }

      const history = messagesRef.current;
      const studentTurns = history.filter((m) => m.role === 'user').length;

      // Always persist daily speaking time even for short calls
      const nextSecondsToday = Math.min(limitSeconds, secondsUsedToday + finalElapsed);
      const nextMinutesToday = Math.min(limitMinutes, Math.ceil(nextSecondsToday / 60));

      if (history.length < 2 || studentTurns < 1) {
        if (user && isVerified && finalElapsed >= 10) {
          await updateLocalAndRemoteProfile({
            speakingSecondsToday: nextSecondsToday,
            speakingMinutesToday: nextMinutesToday,
            speakingMinutesDate: today,
          });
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
        const res = await fetch('/api/coach/summary', {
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

        const totalXp = Math.max(40, sessionXpRef.current + 35);
        const sessionSummary: SessionSummary = {
          overallScore: data.overallScore,
          pronunciationScore: data.pronunciationScore,
          fluencyScore: data.fluencyScore,
          grammarAccuracy: data.grammarAccuracy,
          vocabularyScore: data.vocabularyScore,
          comprehensionScore: data.comprehensionScore,
          vocabularyRange: data.vocabularyRange,
          summary: data.summary,
          strengths: data.strengths || [],
          focusAreas: data.focusAreas || [],
          keyCorrections: data.keyCorrections || [],
          recommendedNextTopic: data.recommendedNextTopic || '',
          xpEarned: totalXp,
          durationSeconds: finalElapsed,
          turnsCompleted: studentTurns,
        };

        setSummary(sessionSummary);
        setPhase('summary');
        sound.playSuccess();

        const avgWithPrev = (prev: number | undefined, next: number) =>
          prev && prev > 0 ? Math.round((prev + next) / 2) : next;

        if (user && isVerified) {
          if (sessionIdRef.current) {
            await updateDoc(doc(db, 'speakingSessions', sessionIdRef.current), {
              cefrLevel: cefrRef.current,
              status: 'completed',
              messageCount: history.length,
              durationSeconds: finalElapsed,
              overallScore: sessionSummary.overallScore,
              grammarAccuracy: sessionSummary.grammarAccuracy,
              pronunciationScore: sessionSummary.pronunciationScore,
              fluencyScore: sessionSummary.fluencyScore,
              vocabularyScore: sessionSummary.vocabularyScore,
              comprehensionScore: sessionSummary.comprehensionScore,
              correctionsCount: sessionSummary.keyCorrections.length,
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
        setError(err instanceof Error ? err.message : 'Unable to generate session summary.');
        setPhase('summary');
        setSummary({
          overallScore: Math.round(
            (skillScores.pronunciation + skillScores.fluency + skillScores.grammar + skillScores.vocabulary + skillScores.comprehension) / 5 || 80
          ),
          pronunciationScore: skillScores.pronunciation || 80,
          fluencyScore: skillScores.fluency || 80,
          grammarAccuracy: skillScores.grammar || 80,
          vocabularyScore: skillScores.vocabulary || 80,
          comprehensionScore: skillScores.comprehension || 80,
          vocabularyRange: `${cefrRef.current} conversational`,
          summary: 'Great live speaking practice! Your session transcript was completed.',
          strengths: ['Completed a live voice English exchange'],
          focusAreas: ['Keep practicing daily for natural rhythm'],
          keyCorrections: [],
          recommendedNextTopic: 'Try another scenario to expand your vocabulary range.',
          xpEarned: Math.max(30, sessionXpRef.current),
          durationSeconds: finalElapsed,
          turnsCompleted: studentTurns,
        });
      } finally {
        isEndingRef.current = false;
      }
    },
    [
      elapsedSeconds,
      isVerified,
      limitMinutes,
      limitSeconds,
      profile,
      secondsUsedToday,
      skillScores,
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
    setMessages([]);
    messagesRef.current = [];
    feedbackRef.current = [];
    setFeedbackFeed([]);
    setLiveStudentText('');
    setLiveCoachText('');
    setUnreadNotes(0);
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

    // Create active Firestore session record
    sessionIdRef.current = null;
    if (user && isVerified) {
      try {
        const ref = await addDoc(collection(db, 'speakingSessions'), {
          userId: user.uid,
          coachId: selectedCoach.id,
          coachName: selectedCoach.name,
          scenarioTitle: selectedScenario.title,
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
        });
        sessionIdRef.current = ref.id;
      } catch (err) {
        console.warn('Could not persist active session:', err);
      }
    }

    const ws = new WebSocket(getWsUrl());
    wsRef.current = ws;

    const audio = new LiveAudioEngine({
      onMicPcmBase64: (base64) => {
        if (ws.readyState === WebSocket.OPEN) {
          ws.send(JSON.stringify({ type: 'audio', audio: base64 }));
        }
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

    ws.onopen = () => {
      ws.send(
        JSON.stringify({
          type: 'start',
          coachName: selectedCoach.name,
          coachPersona: selectedCoach.personaPrompt,
          voice: selectedCoach.voice,
          scenarioTitle: selectedScenario.title,
          scenarioPrompt: selectedScenario.prompt,
          missionGoal: selectedScenario.missionGoal,
          openingLine: selectedScenario.openingLine,
          cefrLevel,
          studentName: profile?.displayName?.split(' ')[0] || '',
          remainingSeconds: secondsRemainingToday,
          maxLimitSeconds: limitSeconds,
        })
      );
    };

    ws.onmessage = (event) => {
      let msg: Record<string, unknown>;
      try {
        msg = JSON.parse(String(event.data));
      } catch {
        return;
      }

      const type = String(msg.type || '');

      if (type === 'ready') {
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
        return;
      }

      if (type === 'audio' && typeof msg.audio === 'string') {
        audio.enqueuePcm24kBase64(msg.audio);
        return;
      }

      if (type === 'input_transcript' && typeof msg.text === 'string') {
        setLiveStudentText(msg.text);
        return;
      }

      if (type === 'output_transcript' && typeof msg.text === 'string') {
        setLiveCoachText(msg.text);
        return;
      }

      if (type === 'interrupted') {
        audio.interruptPlayback();
        setOrbState('interrupted');
        const partial = typeof msg.partialOutput === 'string' ? msg.partialOutput.trim() : '';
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
        return;
      }

      if (type === 'turn_complete') {
        const studentFinal = typeof msg.inputText === 'string' ? msg.inputText.trim() : '';
        const teacherFinal = typeof msg.outputText === 'string' ? msg.outputText.trim() : '';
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

        if (additions.length > 0) {
          messagesRef.current = [...messagesRef.current, ...additions];
          setMessages(messagesRef.current);
        }
        setLiveStudentText('');
        setLiveCoachText('');

        if (studentFinal && studentMsgId) {
          void analyzeStudentTurn(studentFinal, teacherBefore, studentMsgId);
        }
        return;
      }

      if (type === 'level_updated' && typeof msg.cefrLevel === 'string') {
        setNotice(`Adapted live pace & vocabulary to CEFR ${msg.cefrLevel}.`);
        window.setTimeout(() => setNotice(''), 3000);
        return;
      }

      if (type === 'limit_warning') {
        const rem = Number(msg.remainingSeconds ?? 60);
        setNotice(
          rem >= 100
            ? '2 minutes left today — wrap up your thought naturally!'
            : '30 seconds left in today’s session.'
        );
        return;
      }

      if (type === 'limit_reached') {
        void finalizeAndSummarize(
          `Great session! You completed your ${limitMinutes}-minute daily speaking limit.`
        );
        return;
      }

      if (type === 'error' && typeof msg.message === 'string') {
        sound.playError();
        setError(msg.message);
        if (phaseRef.current === 'connecting' || !messagesRef.current.some((m) => m.role === 'user')) {
          stopAllHardware();
          setPhase('lobby');
          setOrbState('idle');
        }
      }
    };

    ws.onerror = () => {
      if (!isEndingRef.current) {
        sound.playError();
        setError('Could not connect to the live voice server. Please check your connection and try again.');
        stopAllHardware();
        setPhase('lobby');
        setOrbState('idle');
      }
    };

    ws.onclose = () => {
      if (!isEndingRef.current && phaseRef.current === 'connecting') {
        setPhase('lobby');
        setOrbState('idle');
      }
    };
  };

  const toggleMute = () => {
    const next = !muted;
    mutedRef.current = next;
    setMuted(next);
    audioRef.current?.setMuted(next);
    sound.playMicToggle(!next);
    setOrbState(next ? 'muted' : 'listening');
  };

  const handleManualInterrupt = () => {
    audioRef.current?.interruptPlayback();
    setOrbState(mutedRef.current ? 'muted' : 'interrupted');
    setNotice('Teacher paused — go ahead and speak!');
    window.setTimeout(() => {
      setNotice('');
      setOrbState(mutedRef.current ? 'muted' : 'listening');
    }, 1400);
  };

  const handleMidSessionLevelChange = (nextLevel: CefrLevel) => {
    setCefrLevel(nextLevel);
    if (wsRef.current?.readyState === WebSocket.OPEN) {
      wsRef.current.send(JSON.stringify({ type: 'context_update', cefrLevel: nextLevel }));
    }
  };

  const handleTextNudgeSubmit = (e: FormEvent) => {
    e.preventDefault();
    const clean = textDraft.trim();
    if (!clean || !wsRef.current || wsRef.current.readyState !== WebSocket.OPEN) return;
    audioRef.current?.interruptPlayback();
    wsRef.current.send(JSON.stringify({ type: 'text', text: clean }));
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
                    src={coach.avatarUrl}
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

        {/* Step 03: CEFR Level & Launch */}
        <section className="rounded-2xl border border-slate-800 bg-[#0b1026] p-5 sm:p-6 flex flex-col xl:flex-row xl:items-center justify-between gap-5">
          <div className="space-y-2">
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

          <button
            onClick={() => void startLiveSession()}
            disabled={limitReached}
            className="inline-flex items-center justify-center gap-2.5 px-7 py-3.5 rounded-xl bg-gradient-to-r from-violet-600 to-sky-500 hover:from-violet-500 hover:to-sky-400 text-white text-sm font-bold shadow-lg shadow-violet-950/50 transition-all disabled:opacity-50 whitespace-nowrap"
          >
            <Mic className="w-4 h-4" />
            {limitReached ? 'Daily Limit Reached' : `Start Live Call with ${selectedCoach.name}`}
          </button>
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
            src={selectedCoach.avatarUrl}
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
      <div className="grid lg:grid-cols-12 gap-5">
        {/* Left: Reactive Voice Orb Stage & 5 Live Skill Bars */}
        <section className="lg:col-span-7 rounded-2xl border border-slate-800 bg-gradient-to-b from-[#0d1330] via-[#0a0f24] to-[#080c1e] p-6 flex flex-col justify-between min-h-[520px]">
          {/* State Label */}
          <div className="flex items-center justify-between text-xs">
            <span
              className={`font-semibold flex items-center gap-2 ${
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
                className={`w-2 h-2 rounded-full ${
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
              {orbState === 'connecting' && 'Connecting live voice studio…'}
              {orbState === 'listening' && 'Listening — speak naturally'}
              {orbState === 'speaking' && `${selectedCoach.name} is speaking · interrupt anytime`}
              {orbState === 'interrupted' && 'Got it — listening to you'}
              {orbState === 'muted' && 'Microphone muted'}
              {orbState === 'idle' && 'Ready'}
            </span>
            <span className="text-slate-500 hidden sm:inline">{CEFR_PACING_LABELS[cefrLevel]}</span>
          </div>

          {/* Centerpiece Acoustic Orb */}
          <div className="flex-1 flex flex-col items-center justify-center py-8">
            <div className="relative w-52 h-52 sm:w-60 sm:h-60 flex items-center justify-center">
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
                  src={selectedCoach.avatarUrl}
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
            <div className="mt-4 min-h-[44px] max-w-md text-center px-4">
              {liveCoachText ? (
                <p className="text-sm text-violet-100 leading-relaxed line-clamp-2">{liveCoachText}</p>
              ) : liveStudentText ? (
                <p className="text-sm text-sky-200 leading-relaxed line-clamp-2">
                  &ldquo;{liveStudentText}&rdquo;
                </p>
              ) : (
                <p className="text-xs text-slate-500">
                  Speak naturally in American English. You can interrupt {selectedCoach.name} anytime just like a real call.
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
          <div className="flex flex-wrap items-center justify-center gap-3">
            <button
              onClick={toggleMute}
              disabled={phase === 'connecting'}
              className={`inline-flex items-center gap-2 px-5 py-3 rounded-xl text-sm font-semibold border transition-colors ${
                muted
                  ? 'bg-amber-500/15 border-amber-400/50 text-amber-200'
                  : 'bg-[#121a3a] border-slate-700 text-white hover:border-violet-400'
              }`}
            >
              {muted ? <MicOff className="w-4 h-4" /> : <Mic className="w-4 h-4" />}
              {muted ? 'Unmute' : 'Mute Mic'}
            </button>

            <button
              onClick={handleManualInterrupt}
              disabled={phase !== 'live'}
              className="inline-flex items-center gap-2 px-4 py-3 rounded-xl text-sm font-semibold bg-[#121a3a] border border-slate-700 text-slate-200 hover:border-sky-400 hover:text-white transition-colors disabled:opacity-40"
              title="Pause teacher immediately so you can speak"
            >
              <Hand className="w-4 h-4 text-sky-300" />
              Interrupt
            </button>

            <button
              onClick={() => setShowTextBox((v) => !v)}
              disabled={phase !== 'live'}
              className="inline-flex items-center gap-2 px-3.5 py-3 rounded-xl text-xs font-medium bg-[#080d20] border border-slate-700 text-slate-300 hover:text-white transition-colors disabled:opacity-40"
              title="Type a message in noisy environments"
            >
              <MessageSquareText className="w-4 h-4" />
            </button>

            <button
              onClick={() => void finalizeAndSummarize()}
              className="inline-flex items-center gap-2 px-5 py-3 rounded-xl text-sm font-semibold bg-rose-600 hover:bg-rose-500 text-white transition-colors"
            >
              <PhoneOff className="w-4 h-4" />
              End &amp; Report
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
              {feedbackFeed.length === 0 ? (
                <p className="text-xs text-slate-500 text-center py-12">
                  Simple-English corrections, vocab upgrades, and pronunciation tips will appear gently after each turn — without interrupting your call.
                </p>
              ) : (
                feedbackFeed.map((item) => (
                  <div
                    key={item.turnId}
                    className="rounded-xl bg-[#080d20] border border-slate-800 p-3.5 space-y-2.5 text-xs"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-emerald-300 font-medium">{item.encouragement}</span>
                      <span className="font-mono text-[10px] text-sky-300 shrink-0">
                        +{item.xpAwarded} XP
                      </span>
                    </div>

                    {item.corrections.length > 0 && (
                      <div className="space-y-2 pt-1">
                        {item.corrections.map((c, idx) => (
                          <div key={idx} className="rounded-lg bg-[#0d142c] border border-slate-800 p-2.5">
                            <p className="text-rose-300 line-through">{c.original}</p>
                            <p className="text-emerald-300 font-semibold mt-0.5">{c.corrected}</p>
                            <p className="text-slate-400 mt-1 leading-relaxed">{c.explanation}</p>
                          </div>
                        ))}
                      </div>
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
                      <p className="text-[11px] text-violet-200/90 border-t border-slate-800/70 pt-2 leading-relaxed">
                        <span className="font-semibold">Tip:</span> {item.pronunciationTip}
                      </p>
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
