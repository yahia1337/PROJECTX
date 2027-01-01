import { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  ArrowRight,
  Award,
  CheckCircle2,
  Clock,
  Loader2,
  Mic,
  MicOff,
  Radio,
  RotateCcw,
  Send,
  Sparkles,
  Square,
  Volume2,
} from 'lucide-react';
import { useAuth } from '../AuthContext';
import { IELTS_SPEAKING_SETS } from '../../data/ieltsContent';
import { logAiUsage } from '../../lib/aiUsage';
import { authFetch } from '../../lib/authFetch';
import { GeminiLiveClient } from '../../lib/gemini-live';
import { LiveAudioEngine } from '../../lib/liveAudio';
import {
  IeltsDifficultyTier,
  IeltsSpeakingEvaluation,
  IeltsSpeakingSet,
  IeltsTrack,
  formatBand,
} from '../../types/ielts';
import { PhonemePronunciationCoach } from '../PhonemePronunciationCoach';
import { SessionScorecardPanel } from '../SessionScorecardPanel';
import { VoiceComparisonCard, wavBase64ToObjectUrl } from '../VoiceComparisonCard';

export interface IeltsSpeakingSubmissionPayload {
  taskId: string;
  title: string;
  track: IeltsTrack;
  difficulty: IeltsDifficultyTier;
  simulationMode: boolean;
  durationSeconds: number;
  evaluation: IeltsSpeakingEvaluation;
}

interface SpeakingTurnMetrics {
  durationMs: number;
  wpm: number;
  pauseCount?: number;
  longestPauseMs?: number;
  activeSpeechMs?: number;
  source: 'live_voice' | 'guided_mic' | 'typed';
}

interface SpeakingTurn {
  id: string;
  part: 1 | 2 | 3;
  role: 'examiner' | 'candidate';
  text: string;
  audioUrl?: string;
  metrics?: SpeakingTurnMetrics;
}

interface IeltsSpeakingLabProps {
  track: IeltsTrack;
  initialTaskId?: string;
  simulationMode?: boolean;
  embeddedInMock?: boolean;
  onCompleteAttempt: (payload: IeltsSpeakingSubmissionPayload) => Promise<void> | void;
}

export function IeltsSpeakingLab({
  track,
  initialTaskId,
  simulationMode: forcedSimulationMode,
  embeddedInMock = false,
  onCompleteAttempt,
}: IeltsSpeakingLabProps) {
  const { user, profile } = useAuth();
  const trackSets = useMemo(
    () => IELTS_SPEAKING_SETS.filter((s) => s.track === track),
    [track]
  );

  const [selectedSetId, setSelectedSetId] = useState<string>(() => {
    const found = trackSets.find((s) => s.id === initialTaskId);
    return found?.id ?? trackSets[0]?.id ?? IELTS_SPEAKING_SETS[0].id;
  });

  useEffect(() => {
    if (initialTaskId && trackSets.some((s) => s.id === initialTaskId)) {
      setSelectedSetId(initialTaskId);
    } else if (!trackSets.some((s) => s.id === selectedSetId) && trackSets[0]) {
      setSelectedSetId(trackSets[0].id);
    }
  }, [initialTaskId, trackSets, selectedSetId]);

  const activeSet: IeltsSpeakingSet = useMemo(
    () => trackSets.find((s) => s.id === selectedSetId) ?? trackSets[0] ?? IELTS_SPEAKING_SETS[0],
    [trackSets, selectedSetId]
  );

  const [simulationMode, setSimulationMode] = useState<boolean>(Boolean(forcedSimulationMode));
  useEffect(() => {
    if (typeof forcedSimulationMode === 'boolean') {
      setSimulationMode(forcedSimulationMode);
    }
  }, [forcedSimulationMode]);

  const [interactionMode, setInteractionMode] = useState<'guided' | 'live'>('guided');
  const [currentPart, setCurrentPart] = useState<1 | 2 | 3>(1);
  const [questionIndex, setQuestionIndex] = useState<number>(0);
  const [turns, setTurns] = useState<SpeakingTurn[]>([]);
  const [answerDraft, setAnswerDraft] = useState<string>('');
  const [part2Notes, setPart2Notes] = useState<string>('');
  const [part2Stage, setPart2Stage] = useState<'prep' | 'speak' | 'done'>('prep');
  const [part2Countdown, setPart2Countdown] = useState<number>(60);
  const [sessionSeconds, setSessionSeconds] = useState<number>(0);

  // Examiner & audio states
  const [busyExaminer, setBusyExaminer] = useState<boolean>(false);
  const [recordingMic, setRecordingMic] = useState<boolean>(false);
  const [transcribing, setTranscribing] = useState<boolean>(false);
  const [playingTtsId, setPlayingTtsId] = useState<string | null>(null);
  const [evaluating, setEvaluating] = useState<boolean>(false);
  const [evaluation, setEvaluation] = useState<IeltsSpeakingEvaluation | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [savedNotice, setSavedNotice] = useState<boolean>(false);
  const [showPhonemeLab, setShowPhonemeLab] = useState<boolean>(false);

  // Live Voice WebSocket Examiner state
  const [liveStatus, setLiveStatus] = useState<'idle' | 'connecting' | 'connected'>('idle');
  const [liveMuted, setLiveMuted] = useState<boolean>(false);
  const [inputLevel, setInputLevel] = useState<number>(0);
  const [outputLevel, setOutputLevel] = useState<number>(0);
  const [liveDraftInput, setLiveDraftInput] = useState<string>('');
  const [liveDraftOutput, setLiveDraftOutput] = useState<string>('');

  const liveClientRef = useRef<GeminiLiveClient | null>(null);
  const liveAudioRef = useRef<LiveAudioEngine | null>(null);
  const currentPartRef = useRef<1 | 2 | 3>(1);
  currentPartRef.current = currentPart;

  const mediaRecorderRef = useRef<MediaRecorder | null>(null);
  const mediaChunksRef = useRef<Blob[]>([]);
  const guidedMicStartedAtRef = useRef<number>(0);
  const pendingGuidedMicDurationMsRef = useRef<number>(0);
  const pendingGuidedAudioUrlRef = useRef<string | undefined>(undefined);
  const createdAudioUrlsRef = useRef<string[]>([]);
  const audioElRef = useRef<HTMLAudioElement | null>(null);
  const transcriptEndRef = useRef<HTMLDivElement | null>(null);

  function revokeAllCapturedAudio() {
    for (const url of createdAudioUrlsRef.current) {
      try {
        URL.revokeObjectURL(url);
      } catch {
        // Ignore already-revoked blob URL
      }
    }
    createdAudioUrlsRef.current = [];
    pendingGuidedAudioUrlRef.current = undefined;
  }

  // Reset cleanly when module changes
  useEffect(() => {
    stopAllAudioAndLive();
    revokeAllCapturedAudio();
    setCurrentPart(1);
    setQuestionIndex(0);
    setPart2Stage('prep');
    setPart2Countdown(60);
    setPart2Notes('');
    setSessionSeconds(0);
    setEvaluation(null);
    setSavedNotice(false);
    setErrorMsg(null);
    setAnswerDraft('');
    setTurns([
      {
        id: `init_${activeSet.id}`,
        part: 1,
        role: 'examiner',
        text: `Good afternoon. In Part 1, let's talk about ${activeSet.part1.topic.toLowerCase()}. ${activeSet.part1.questions[0]}`,
      },
    ]);
  }, [activeSet.id]);

  // Overall speaking elapsed timer
  useEffect(() => {
    if (evaluation) return;
    const t = window.setInterval(() => {
      setSessionSeconds((s) => s + 1);
    }, 1000);
    return () => window.clearInterval(t);
  }, [evaluation, activeSet.id]);

  // Part 2 prep (60s) & talk (120s) timer
  useEffect(() => {
    if (currentPart !== 2 || part2Stage === 'done' || evaluation) return;
    const id = window.setInterval(() => {
      setPart2Countdown((prev) => {
        if (prev <= 1) {
          if (part2Stage === 'prep') {
            setPart2Stage('speak');
            return 120;
          }
          setPart2Stage('done');
          return 0;
        }
        return prev - 1;
      });
    }, 1000);
    return () => window.clearInterval(id);
  }, [currentPart, part2Stage, evaluation]);

  useEffect(() => {
    transcriptEndRef.current?.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
  }, [turns.length, liveDraftInput, liveDraftOutput]);

  useEffect(() => {
    return () => {
      stopAllAudioAndLive();
      revokeAllCapturedAudio();
    };
  }, []);

  function stopAllAudioAndLive() {
    if (liveClientRef.current) {
      liveClientRef.current.end();
      liveClientRef.current = null;
    }
    if (liveAudioRef.current) {
      liveAudioRef.current.stop();
      liveAudioRef.current = null;
    }
    if (mediaRecorderRef.current && mediaRecorderRef.current.state !== 'inactive') {
      try {
        mediaRecorderRef.current.stop();
      } catch {
        // ignore
      }
    }
    if (audioElRef.current) {
      audioElRef.current.pause();
      audioElRef.current = null;
    }
    setLiveStatus('idle');
    setRecordingMic(false);
    setPlayingTtsId(null);
  }

  function formatClock(sec: number): string {
    const mins = Math.floor(sec / 60);
    const rem = sec % 60;
    return `${String(mins).padStart(2, '0')}:${String(rem).padStart(2, '0')}`;
  }

  async function speakExaminerLine(turnId: string, text: string) {
    if (!text.trim()) return;
    if (audioElRef.current) {
      audioElRef.current.pause();
      audioElRef.current = null;
    }
    setPlayingTtsId(turnId);
    try {
      const res = await authFetch('/api/coach/tts', {
        method: 'POST',
        body: JSON.stringify({
          text: text.slice(0, 750),
          voice: 'Kore',
          style: 'Calm, authentic IELTS speaking examiner with brief natural pauses between thoughts',
        }),
      });
      if (!res.ok) throw new Error('Audio playback unavailable');
      const data = (await res.json()) as { audioBase64?: string; mimeType?: string };
      if (!data.audioBase64) throw new Error('No audio returned');
      if (user?.uid) {
        void logAiUsage('coach_tts', 'gemini-3.8-flash-lite-tts', Math.ceil(text.length / 4));
      }
      const audio = new Audio(`data:${data.mimeType || 'audio/wav'};base64,${data.audioBase64}`);
      audioElRef.current = audio;
      audio.onended = () => setPlayingTtsId(null);
      audio.onerror = () => setPlayingTtsId(null);
      await audio.play();
    } catch {
      setPlayingTtsId(null);
    }
  }

  function getActivePromptText(): string {
    if (currentPart === 1) {
      return activeSet.part1.questions[questionIndex] ?? activeSet.part1.questions[0];
    }
    if (currentPart === 2) {
      return `${activeSet.part2.cueCardTitle} (${activeSet.part2.bulletPoints.join('; ')})`;
    }
    return activeSet.part3.questions[questionIndex] ?? activeSet.part3.questions[0];
  }

  function switchPart(nextPart: 1 | 2 | 3) {
    setCurrentPart(nextPart);
    setQuestionIndex(0);
    setErrorMsg(null);
    let intro = '';
    if (nextPart === 1) {
      intro = `Returning to Part 1 (${activeSet.part1.topic}). ${activeSet.part1.questions[0]}`;
    } else if (nextPart === 2) {
      setPart2Stage('prep');
      setPart2Countdown(60);
      intro = `Now let's move to Part 2. You have one minute to prepare notes for the cue card "${activeSet.part2.cueCardTitle}", then speak for one to two minutes.`;
    } else {
      intro = `Now in Part 3, let's explore broader questions around ${activeSet.part3.topic.toLowerCase()}. ${activeSet.part3.questions[0]}`;
    }
    setTurns((prev) => [
      ...prev,
      { id: `ex_part_${nextPart}_${Date.now()}`, part: nextPart, role: 'examiner', text: intro },
    ]);
    if (interactionMode === 'live' && liveClientRef.current?.isReady()) {
      liveClientRef.current.sendText(
        `Please move smoothly into IELTS Speaking Part ${nextPart} now and ask: ${intro}`
      );
    }
  }

  async function handleToggleRecording() {
    if (recordingMic && mediaRecorderRef.current) {
      mediaRecorderRef.current.stop();
      setRecordingMic(false);
      return;
    }

    setErrorMsg(null);
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      const recorder = new MediaRecorder(stream);
      mediaChunksRef.current = [];
      guidedMicStartedAtRef.current = performance.now();
      recorder.ondataavailable = (ev) => {
        if (ev.data.size > 0) mediaChunksRef.current.push(ev.data);
      };
      recorder.onstop = async () => {
        stream.getTracks().forEach((t) => t.stop());
        const recordedDurationMs = Math.max(
          300,
          Math.round(performance.now() - guidedMicStartedAtRef.current)
        );
        const blob = new Blob(mediaChunksRef.current, { type: recorder.mimeType || 'audio/webm' });
        if (blob.size < 800) return;
        setTranscribing(true);
        try {
          const base64 = await new Promise<string>((resolve, reject) => {
            const reader = new FileReader();
            reader.onloadend = () => {
              const result = String(reader.result || '');
              const idx = result.indexOf(',');
              resolve(idx > -1 ? result.slice(idx + 1) : result);
            };
            reader.onerror = () => reject(new Error('Could not read microphone recording.'));
            reader.readAsDataURL(blob);
          });
          const res = await authFetch('/api/coach/transcribe', {
            method: 'POST',
            body: JSON.stringify({ audioBase64: base64, mimeType: blob.type || 'audio/webm' }),
          });
          const data = (await res.json().catch(() => ({}))) as { transcript?: string; error?: string };
          if (!res.ok) throw new Error(data.error || 'Transcription failed');
          if (user?.uid) {
            void logAiUsage('coach_transcribe', 'gemini-3.5-transcribe', 120);
          }
          if (data.transcript?.trim()) {
            pendingGuidedMicDurationMsRef.current += recordedDurationMs;
            const recordedUrl = URL.createObjectURL(blob);
            createdAudioUrlsRef.current.push(recordedUrl);
            pendingGuidedAudioUrlRef.current = recordedUrl;
            setAnswerDraft((prev) =>
              prev.trim() ? `${prev.trim()} ${data.transcript!.trim()}` : data.transcript!.trim()
            );
          }
        } catch (err) {
          setErrorMsg(err instanceof Error ? err.message : 'Could not transcribe voice input.');
        } finally {
          setTranscribing(false);
        }
      };
      mediaRecorderRef.current = recorder;
      recorder.start();
      setRecordingMic(true);
    } catch {
      setErrorMsg('Microphone permission is required to record spoken IELTS answers.');
    }
  }

  async function handleSendGuidedTurn() {
    const clean = answerDraft.trim();
    if (!clean || busyExaminer) return;

    const partBefore = currentPart;
    const targetQuestion = getActivePromptText();
    let nextPart: 1 | 2 | 3 = currentPart;
    let nextQIdx = questionIndex;
    let plannedNextPrompt = '';

    if (currentPart === 1) {
      if (questionIndex + 1 < activeSet.part1.questions.length) {
        nextQIdx = questionIndex + 1;
        plannedNextPrompt = activeSet.part1.questions[nextQIdx];
      } else {
        nextPart = 2;
        nextQIdx = 0;
        plannedNextPrompt = `Now let's move to Part 2. Please take one minute to prepare your talk on: ${activeSet.part2.cueCardTitle}`;
      }
    } else if (currentPart === 2) {
      nextPart = 3;
      nextQIdx = 0;
      setPart2Stage('done');
      plannedNextPrompt = activeSet.part3.questions[0];
    } else {
      if (questionIndex + 1 < activeSet.part3.questions.length) {
        nextQIdx = questionIndex + 1;
        plannedNextPrompt = activeSet.part3.questions[nextQIdx];
      } else {
        plannedNextPrompt = '';
      }
    }

    const guidedMs = pendingGuidedMicDurationMsRef.current;
    const guidedAudioUrl = pendingGuidedAudioUrlRef.current;
    pendingGuidedMicDurationMsRef.current = 0;
    pendingGuidedAudioUrlRef.current = undefined;
    const wordCount = clean.split(/\s+/).filter(Boolean).length;
    const guidedWpm =
      guidedMs >= 600 && wordCount > 0 ? Math.round((wordCount / (guidedMs / 1000)) * 60) : 0;

    const userTurn: SpeakingTurn = {
      id: `cand_${Date.now()}`,
      part: partBefore,
      role: 'candidate',
      text: clean,
      ...(guidedAudioUrl ? { audioUrl: guidedAudioUrl } : {}),
      metrics: {
        durationMs: guidedMs,
        wpm: guidedWpm,
        source: guidedMs > 0 ? 'guided_mic' : 'typed',
      },
    };

    const nextTurns = [...turns, userTurn];
    setTurns(nextTurns);
    setAnswerDraft('');
    setBusyExaminer(true);
    setErrorMsg(null);

    try {
      const res = await authFetch('/api/ielts/speaking-examiner', {
        method: 'POST',
        body: JSON.stringify({
          track,
          part: partBefore,
          setTitle: activeSet.title,
          targetQuestion,
          nextQuestion: plannedNextPrompt,
          userMessage: clean,
          history: nextTurns.slice(-10).map((t) => ({ role: t.role, text: t.text })),
        }),
      });
      const data = (await res.json().catch(() => ({}))) as {
        examinerLine?: string;
        usage?: { model?: string; estimatedTokens?: number };
        error?: string;
      };
      if (!res.ok || !data.examinerLine) {
        throw new Error(data.error || 'Examiner could not respond. Please try again.');
      }
      if (user?.uid) {
        void logAiUsage(
          'ielts_speaking',
          data.usage?.model || 'gemini-3.5-flash-lite',
          data.usage?.estimatedTokens || 220
        );
      }

      if (nextPart !== currentPart) {
        setCurrentPart(nextPart);
        setQuestionIndex(0);
        if (nextPart === 2) {
          setPart2Stage('prep');
          setPart2Countdown(60);
        }
      } else {
        setQuestionIndex(nextQIdx);
      }

      const examinerTurnId = `ex_${Date.now()}`;
      setTurns((prev) => [
        ...prev,
        { id: examinerTurnId, part: nextPart, role: 'examiner', text: data.examinerLine! },
      ]);

      if (!embeddedInMock || simulationMode) {
        void speakExaminerLine(examinerTurnId, data.examinerLine);
      }
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Unable to reach examiner.');
    } finally {
      setBusyExaminer(false);
    }
  }

  async function handleStartLiveVoice() {
    if (liveStatus !== 'idle') {
      stopAllAudioAndLive();
      return;
    }

    setErrorMsg(null);
    setLiveStatus('connecting');

    try {
      const audio = new LiveAudioEngine({
        onMicPcmBase64: (pcm) => liveClientRef.current?.sendAudioPcm(pcm),
        onInputLevel: setInputLevel,
        onOutputLevel: setOutputLevel,
        onError: (msg) => setErrorMsg(msg),
      });
      await audio.start();
      liveAudioRef.current = audio;

      const client = new GeminiLiveClient({
        onReady: () => {
          setLiveStatus('connected');
        },
        onAudio: (pcm24k) => {
          liveAudioRef.current?.enqueuePcm24kBase64(pcm24k);
        },
        onInputTranscript: (text) => {
          setLiveDraftInput(text);
        },
        onOutputTranscript: (text) => {
          setLiveDraftOutput(text);
        },
        onInterrupted: (partialOutput) => {
          liveAudioRef.current?.interruptPlayback();
          if (partialOutput) {
            setTurns((prev) => [
              ...prev,
              { id: `ex_int_${Date.now()}`, part: currentPartRef.current, role: 'examiner', text: partialOutput },
            ]);
          }
          setLiveDraftOutput('');
        },
        onTurnComplete: (inputText, outputText) => {
          const turnCapture = liveAudioRef.current?.flushTurnAudioCapture();
          setLiveDraftInput('');
          setLiveDraftOutput('');
          const cleanIn = inputText.trim();
          const hasAudioCapture = Boolean(turnCapture?.audioWavBase64);
          let liveAudioUrl: string | undefined;
          if (turnCapture?.audioWavBase64) {
            try {
              liveAudioUrl = wavBase64ToObjectUrl(turnCapture.audioWavBase64, 'audio/wav');
              createdAudioUrlsRef.current.push(liveAudioUrl);
            } catch {
              liveAudioUrl = undefined;
            }
          }
          const wordCount = cleanIn ? cleanIn.split(/\s+/).filter(Boolean).length : 0;
          const activeSec = (turnCapture?.metrics?.activeSpeechMs ?? 0) / 1000;
          const measuredWpm =
            activeSec >= 0.4 && wordCount > 0 ? Math.round((wordCount / activeSec) * 60) : 0;

          setTurns((prev) => {
            const additions: SpeakingTurn[] = [];
            if (cleanIn || hasAudioCapture) {
              additions.push({
                id: `cand_live_${Date.now()}_u`,
                part: currentPartRef.current,
                role: 'candidate',
                text: cleanIn || '[Spoken audio response]',
                ...(liveAudioUrl ? { audioUrl: liveAudioUrl } : {}),
                ...(turnCapture?.metrics
                  ? {
                      metrics: {
                        durationMs: turnCapture.metrics.durationMs,
                        activeSpeechMs: turnCapture.metrics.activeSpeechMs,
                        pauseCount: turnCapture.metrics.pauseCount,
                        longestPauseMs: turnCapture.metrics.longestPauseMs,
                        wpm: measuredWpm,
                        source: 'live_voice' as const,
                      },
                    }
                  : {}),
              });
            }
            if (outputText) {
              additions.push({
                id: `ex_live_${Date.now()}_a`,
                part: currentPartRef.current,
                role: 'examiner',
                text: outputText,
              });
            }
            return additions.length > 0 ? [...prev, ...additions] : prev;
          });
        },
        onLimitReached: () => {
          setErrorMsg('Daily live voice quota reached. Finish evaluation or continue in Guided Voice/Text mode.');
          stopAllAudioAndLive();
        },
        onError: (msg, code) => {
          const isRegionBlocked =
            code === 'LOCATION_NOT_SUPPORTED' || /location is not supported/i.test(msg);
          stopAllAudioAndLive();
          if (isRegionBlocked) {
            setInteractionMode('guided');
            setErrorMsg(
              'Switched to Guided Voice mode — live streaming is unavailable in this server region. Tap the mic to record your answers or type below.'
            );
          } else {
            setErrorMsg(msg);
          }
        },
        onClosed: () => {
          setLiveStatus('idle');
          liveAudioRef.current?.stop();
          liveAudioRef.current = null;
        },
      });

      liveClientRef.current = client;
      client.connect({
        coachName: 'Dr. Holloway',
        coachPersona: `Fair, attentive IELTS Speaking Examiner conducting Parts 1, 2, and 3 on "${activeSet.title}". Keep turns concise, ask one authentic question at a time without lecturing or correcting mid-interview, and progress calmly through Part 1 (${activeSet.part1.questions.join(' | ')}), Part 2 (${activeSet.part2.cueCardTitle}), and Part 3 (${activeSet.part3.questions.join(' | ')}).`,
        voice: 'Kore',
        scenarioTitle: `IELTS Speaking (${track === 'general' ? 'General Training' : 'Academic'}): ${activeSet.title}`,
        scenarioPrompt: `Conduct a realistic IELTS Speaking interview covering Part 1 (${activeSet.part1.topic}), Part 2 cue card (${activeSet.part2.cueCardTitle}), and Part 3 (${activeSet.part3.topic}).`,
        missionGoal: 'Deliver extended, natural spoken answers across Parts 1, 2, and 3 with clear fluency and lexical precision.',
        openingLine: `Good afternoon, ${profile?.displayName?.split(' ')[0] || 'candidate'}. Let's start with Part 1 on ${activeSet.part1.topic}: ${activeSet.part1.questions[0]}`,
        cefrLevel: profile?.cefrLevel ?? activeSet.cefrTarget,
        coachingStyle: 'relaxed',
        studentName: profile?.displayName?.split(' ')[0],
        remainingSeconds: 600,
        maxLimitSeconds: 900,
        cameraEnabled: false,
      });
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Unable to initialize live voice microphone.');
      stopAllAudioAndLive();
    }
  }

  async function handleFinishAndEvaluate() {
    stopAllAudioAndLive();
    const candidateTurns = turns.filter((t) => t.role === 'candidate');
    if (candidateTurns.length === 0) {
      setErrorMsg('Please record or enter at least one answer before requesting an IELTS Speaking evaluation.');
      return;
    }

    setEvaluating(true);
    setErrorMsg(null);
    try {
      const turnMetrics = candidateTurns.map((t) => ({
        part: t.part,
        wordCount: t.text.trim().split(/\s+/).filter(Boolean).length,
        durationMs: t.metrics?.durationMs ?? 0,
        activeSpeechMs: t.metrics?.activeSpeechMs ?? 0,
        wpm: t.metrics?.wpm ?? 0,
        pauseCount: t.metrics?.pauseCount ?? 0,
        longestPauseMs: t.metrics?.longestPauseMs ?? 0,
        source: t.metrics?.source ?? 'typed',
      }));

      const res = await authFetch('/api/ielts/evaluate-speaking', {
        method: 'POST',
        body: JSON.stringify({
          track,
          setTitle: activeSet.title,
          cefrLevel: profile?.cefrLevel ?? activeSet.cefrTarget,
          transcript: turns.map((t) => ({ role: t.role, part: t.part, text: t.text })),
          turnMetrics,
        }),
      });
      const data = (await res.json().catch(() => ({}))) as IeltsSpeakingEvaluation & {
        usage?: { model?: string; estimatedTokens?: number };
        error?: string;
      };
      if (!res.ok || typeof data.practiceBand !== 'number') {
        throw new Error(data.error || 'Unable to generate IELTS speaking evaluation.');
      }
      if (user?.uid) {
        void logAiUsage(
          'ielts_speaking',
          data.usage?.model || 'gemini-3.5-flash-lite',
          data.usage?.estimatedTokens || 550
        );
      }

      setEvaluation(data);
      await onCompleteAttempt({
        taskId: activeSet.id,
        title: activeSet.title,
        track,
        difficulty: activeSet.difficulty,
        simulationMode,
        durationSeconds: Math.max(20, sessionSeconds),
        evaluation: data,
      });
      setSavedNotice(true);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Speaking assessment failed. Retry safely without losing your transcript.');
    } finally {
      setEvaluating(false);
    }
  }

  return (
    <div className="space-y-5">
      {showPhonemeLab && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/80 backdrop-blur-sm overflow-y-auto">
          <div className="w-full max-w-4xl my-auto">
            <PhonemePronunciationCoach onClose={() => setShowPhonemeLab(false)} />
          </div>
        </div>
      )}

      {/* Header Control Bar */}
      <div className="rounded-2xl border border-slate-800/90 bg-[#0b1026]/95 p-5">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2 text-xs font-mono text-slate-400">
              <span>{track === 'academic' ? 'Academic' : 'General Training'}</span>
              <span>·</span>
              <span className="capitalize">{activeSet.difficulty}</span>
              <span>·</span>
              <span>Target CEFR {activeSet.cefrTarget}</span>
              <span>·</span>
              <span className="tabular-nums">{activeSet.estimatedMinutes} min interview</span>
            </div>
            <h2 className="mt-1 text-xl font-semibold tracking-tight text-white">
              {activeSet.title}
            </h2>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {!embeddedInMock && (
              <button
                type="button"
                onClick={() => setSimulationMode((v) => !v)}
                className={`rounded-lg border px-3 py-2 text-xs font-medium whitespace-nowrap transition ${
                  simulationMode
                    ? 'border-amber-400/50 bg-amber-500/15 text-amber-200'
                    : 'border-slate-700/80 bg-[#080d20] text-slate-300 hover:border-slate-600'
                }`}
              >
                {simulationMode ? 'Exam Simulation: ON' : 'Practice Mode'}
              </button>
            )}

            <div className="inline-flex rounded-xl border border-slate-700/80 bg-[#080d20] p-1">
              <button
                type="button"
                onClick={() => {
                  stopAllAudioAndLive();
                  setInteractionMode('guided');
                }}
                className={`rounded-lg px-3 py-2 min-h-[38px] text-xs font-medium whitespace-nowrap transition ${
                  interactionMode === 'guided'
                    ? 'bg-violet-600 text-white'
                    : 'text-slate-300 hover:text-white'
                }`}
              >
                Guided Examiner
              </button>
              <button
                type="button"
                onClick={() => setInteractionMode('live')}
                className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-2 min-h-[38px] text-xs font-medium whitespace-nowrap transition ${
                  interactionMode === 'live'
                    ? 'bg-sky-600 text-white'
                    : 'text-slate-300 hover:text-white'
                }`}
              >
                <Radio className="h-3.5 w-3.5" />
                Live Voice AI
              </button>
            </div>

            <button
              type="button"
              onClick={() => {
                stopAllAudioAndLive();
                setShowPhonemeLab(true);
              }}
              className="inline-flex items-center gap-1.5 rounded-xl border border-slate-700/80 bg-[#080d20] hover:border-violet-500/50 px-3 py-2 min-h-[40px] text-xs font-medium text-slate-300 hover:text-white transition whitespace-nowrap"
            >
              <Sparkles className="h-3.5 w-3.5 text-amber-400" />
              Phoneme Accent Lab
            </button>

            <div className="inline-flex items-center gap-1.5 rounded-xl border border-slate-800 bg-[#080d20] px-3 py-2 min-h-[40px] font-mono text-xs text-slate-200 tabular-nums">
              <Clock className="h-3.5 w-3.5 text-sky-400" />
              {formatClock(sessionSeconds)}
            </div>
          </div>
        </div>

        {/* Set selector + Part Switcher */}
        <div className="mt-4 flex flex-wrap items-center justify-between gap-3 border-t border-slate-800/80 pt-4">
          {!embeddedInMock ? (
            <div className="flex items-center gap-2 overflow-x-auto no-scrollbar pb-1 sm:pb-0 sm:flex-wrap max-w-full">
              {trackSets.map((setItem) => (
                <button
                  key={setItem.id}
                  type="button"
                  onClick={() => setSelectedSetId(setItem.id)}
                  className={`rounded-xl border px-3 py-2 min-h-[40px] shrink-0 text-xs font-medium whitespace-nowrap transition ${
                    setItem.id === activeSet.id
                      ? 'border-violet-500/70 bg-violet-500/15 text-white'
                      : 'border-slate-800 bg-[#080d20] text-slate-400 hover:text-slate-200'
                  }`}
                >
                  {setItem.title}
                </button>
              ))}
            </div>
          ) : (
            <span className="text-xs font-mono text-slate-400">
              Official Part Progression · Select Part 2 when Cue Card begins
            </span>
          )}

          <div className="flex items-center gap-1.5 w-full sm:w-auto">
            {([1, 2, 3] as const).map((partNum) => (
              <button
                key={partNum}
                type="button"
                onClick={() => switchPart(partNum)}
                className={`flex-1 sm:flex-initial rounded-xl border px-3 py-2 min-h-[40px] text-xs font-medium whitespace-nowrap transition ${
                  currentPart === partNum
                    ? 'border-sky-500/60 bg-sky-500/15 text-sky-200'
                    : 'border-slate-800 bg-[#080d20] text-slate-400 hover:text-slate-200'
                }`}
              >
                Part {partNum}
              </button>
            ))}
          </div>
        </div>
      </div>

      {errorMsg && (
        <div className="flex items-start gap-2.5 rounded-xl border border-rose-500/40 bg-rose-500/10 p-3.5 text-sm text-rose-200">
          <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-rose-300" />
          <span>{errorMsg}</span>
        </div>
      )}

      {/* Main Split Interview Stage */}
      <div className="grid grid-cols-1 gap-5 lg:grid-cols-12">
        {/* Left: Part Prompt / Part 2 Cue Card / Vocabulary Support */}
        <div className="space-y-4 lg:col-span-5">
          <div className="rounded-2xl border border-slate-800/90 bg-[#0b1026]/95 p-5">
            <div className="flex items-center justify-between">
              <span className="text-xs font-semibold uppercase tracking-wider text-sky-300">
                {currentPart === 1
                  ? 'Part 1 · Introductory Questions'
                  : currentPart === 2
                    ? 'Part 2 · Individual Long Turn'
                    : 'Part 3 · Two-Way Discussion'}
              </span>
              {currentPart !== 2 && (
                <span className="font-mono text-xs text-slate-400 tabular-nums">
                  Prompt {questionIndex + 1}/
                  {currentPart === 1 ? activeSet.part1.questions.length : activeSet.part3.questions.length}
                </span>
              )}
            </div>

            {currentPart === 2 ? (
              <div className="mt-4 space-y-4">
                <div className="rounded-xl border border-violet-500/35 bg-[#080d20] p-4">
                  <p className="text-sm font-semibold text-white">{activeSet.part2.cueCardTitle}</p>
                  <p className="mt-2 text-xs text-slate-400">{activeSet.part2.promptLead}</p>
                  <ul className="mt-2 space-y-1.5 text-sm text-slate-200">
                    {activeSet.part2.bulletPoints.map((b, i) => (
                      <li key={i} className="flex items-start gap-2">
                        <span className="mt-1.5 h-1.5 w-1.5 shrink-0 rounded-full bg-violet-400" />
                        <span>{b}</span>
                      </li>
                    ))}
                  </ul>
                  <p className="mt-3 text-sm text-slate-200">{activeSet.part2.closingQuestion}</p>
                </div>

                {/* Part 2 Countdown & Notes */}
                <div className="flex items-center justify-between rounded-xl border border-slate-800 bg-[#080d20] px-4 py-3">
                  <div>
                    <p className="text-xs font-medium text-slate-300">
                      {part2Stage === 'prep'
                        ? 'Preparation Clock (1 min)'
                        : part2Stage === 'speak'
                          ? 'Speaking Clock (2 min)'
                          : 'Long Turn Complete'}
                    </p>
                    <p className="font-mono text-lg font-semibold text-white tabular-nums">
                      {formatClock(part2Countdown)}
                    </p>
                  </div>
                  <div className="flex items-center gap-2">
                    {part2Stage === 'prep' && (
                      <button
                        type="button"
                        onClick={() => {
                          setPart2Stage('speak');
                          setPart2Countdown(120);
                        }}
                        className="rounded-lg bg-violet-600 px-3 py-1.5 text-xs font-medium text-white hover:bg-violet-500"
                      >
                        Start Speaking Now
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => {
                        setPart2Stage('prep');
                        setPart2Countdown(60);
                      }}
                      className="rounded-lg border border-slate-700 px-2.5 py-1.5 text-xs text-slate-300 hover:text-white"
                    >
                      <RotateCcw className="h-3.5 w-3.5" />
                    </button>
                  </div>
                </div>

                <div>
                  <label className="block text-xs font-medium text-slate-300">
                    Candidate Scratchpad (bullet keywords)
                  </label>
                  <textarea
                    value={part2Notes}
                    onChange={(e) => setPart2Notes(e.target.value)}
                    rows={4}
                    placeholder="Jot down keywords for where, why, sensory details, and reflection..."
                    className="mt-1.5 w-full rounded-xl border border-slate-800 bg-[#080d20] px-3.5 py-2.5 text-sm text-slate-100 placeholder-slate-500 focus:border-violet-500 focus:outline-none"
                  />
                </div>
              </div>
            ) : (
              <div className="mt-3 space-y-2.5">
                <p className="text-xs text-slate-400">
                  Topic: {currentPart === 1 ? activeSet.part1.topic : activeSet.part3.topic}
                </p>
                <div className="space-y-2">
                  {(currentPart === 1 ? activeSet.part1.questions : activeSet.part3.questions).map(
                    (q, idx) => (
                      <div
                        key={idx}
                        className={`rounded-xl border p-3 text-sm transition ${
                          idx === questionIndex
                            ? 'border-sky-500/50 bg-sky-500/10 text-white'
                            : idx < questionIndex
                              ? 'border-slate-800/70 bg-[#080d20]/50 text-slate-400'
                              : 'border-slate-800 bg-[#080d20] text-slate-300'
                        }`}
                      >
                        {q}
                      </div>
                    )
                  )}
                </div>
              </div>
            )}
          </div>

          {/* Vocabulary bank hidden during strict Exam Simulation */}
          {!simulationMode && (
            <div className="rounded-2xl border border-slate-800/90 bg-[#0b1026]/95 p-5">
              <div className="flex items-center gap-2 text-xs font-semibold uppercase tracking-wider text-violet-300">
                <Sparkles className="h-3.5 w-3.5" />
                Target Lexical Bank (Practice Support)
              </div>
              <div className="mt-3 space-y-2.5">
                {activeSet.targetVocabulary.map((v) => (
                  <div
                    key={v.phrase}
                    className="rounded-xl border border-slate-800/90 bg-[#080d20] p-3"
                  >
                    <p className="text-sm font-medium text-white">{v.phrase}</p>
                    <p className="mt-0.5 text-xs text-slate-400">{v.meaning}</p>
                    <p className="mt-1 text-[11px] text-sky-300/90">{v.bandTip}</p>
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>

        {/* Right: Examiner Interaction Stage */}
        <div className="flex flex-col rounded-2xl border border-slate-800/90 bg-[#0b1026]/95 p-5 lg:col-span-7">
          {interactionMode === 'live' && (
            <div className="mb-4 flex flex-wrap items-center justify-between gap-3 rounded-xl border border-sky-500/35 bg-[#080d20] p-3.5">
              <div className="flex items-center gap-3">
                <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-sky-500/15 text-sky-300">
                  <Radio className="h-5 w-5" />
                </div>
                <div>
                  <p className="text-sm font-medium text-white">
                    {liveStatus === 'connected'
                      ? 'Live AI Examiner Connected'
                      : liveStatus === 'connecting'
                        ? 'Connecting live audio channel...'
                        : 'Natural Voice Examiner Ready'}
                  </p>
                  <p className="text-xs text-slate-400">
                    Real-time voice dialogue across Parts 1, 2, and 3 · Mic{' '}
                    {Math.round(inputLevel * 100)}% · Examiner {Math.round(outputLevel * 100)}%
                  </p>
                </div>
              </div>

              <div className="flex items-center gap-2">
                {liveStatus === 'connected' && (
                  <button
                    type="button"
                    onClick={() => {
                      const next = !liveMuted;
                      setLiveMuted(next);
                      liveAudioRef.current?.setMuted(next);
                    }}
                    className="rounded-lg border border-slate-700 bg-slate-900 px-3 py-2 text-xs text-slate-200 hover:border-slate-500"
                  >
                    {liveMuted ? <MicOff className="h-4 w-4 text-rose-300" /> : <Mic className="h-4 w-4" />}
                  </button>
                )}
                <button
                  type="button"
                  onClick={handleStartLiveVoice}
                  disabled={liveStatus === 'connecting'}
                  className={`inline-flex items-center gap-2 rounded-lg px-4 py-2 text-xs font-semibold text-white transition ${
                    liveStatus === 'connected'
                      ? 'bg-rose-600 hover:bg-rose-500'
                      : 'bg-sky-600 hover:bg-sky-500'
                  }`}
                >
                  {liveStatus === 'connecting' ? (
                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  ) : liveStatus === 'connected' ? (
                    <Square className="h-3.5 w-3.5" />
                  ) : (
                    <Mic className="h-3.5 w-3.5" />
                  )}
                  {liveStatus === 'connected' ? 'End Live Call' : 'Start Live Voice'}
                </button>
              </div>
            </div>
          )}

          {/* Transcript Log */}
          <div className="max-h-[420px] min-h-[290px] flex-1 space-y-3 overflow-y-auto pr-1">
            {turns.map((turn) => (
              <div
                key={turn.id}
                className={`flex flex-col ${
                  turn.role === 'candidate' ? 'items-end' : 'items-start'
                }`}
              >
                <div className="mb-1 flex items-center gap-2 text-[11px] font-mono text-slate-400">
                  <span>{turn.role === 'examiner' ? 'Examiner' : 'You'}</span>
                  <span>·</span>
                  <span>Part {turn.part}</span>
                  {turn.role === 'examiner' && interactionMode === 'guided' && (
                    <button
                      type="button"
                      onClick={() => speakExaminerLine(turn.id, turn.text)}
                      className="inline-flex items-center gap-1 text-sky-300 hover:text-sky-200"
                    >
                      <Volume2 className="h-3 w-3" />
                      {playingTtsId === turn.id ? 'Playing...' : 'Listen'}
                    </button>
                  )}
                  {turn.role === 'candidate' && turn.audioUrl && (
                    <button
                      type="button"
                      onClick={() => {
                        if (audioElRef.current) {
                          audioElRef.current.pause();
                          audioElRef.current = null;
                        }
                        if (playingTtsId === turn.id) {
                          setPlayingTtsId(null);
                          return;
                        }
                        const audio = new Audio(turn.audioUrl);
                        audioElRef.current = audio;
                        setPlayingTtsId(turn.id);
                        audio.onended = () => setPlayingTtsId(null);
                        audio.onerror = () => setPlayingTtsId(null);
                        void audio.play().catch(() => setPlayingTtsId(null));
                      }}
                      className="inline-flex items-center gap-1 text-violet-300 hover:text-violet-200"
                    >
                      <Mic className="h-3 w-3" />
                      {playingTtsId === turn.id ? 'Playing...' : 'Your Voice'}
                    </button>
                  )}
                </div>
                <div
                  className={`max-w-[88%] rounded-2xl border px-4 py-3 text-sm leading-relaxed ${
                    turn.role === 'candidate'
                      ? 'border-violet-500/40 bg-violet-600/20 text-slate-100'
                      : 'border-slate-800 bg-[#080d20] text-slate-200'
                  }`}
                >
                  {turn.text}
                </div>
              </div>
            ))}

            {liveDraftOutput && (
              <div className="rounded-2xl border border-sky-500/35 bg-[#080d20] px-4 py-3 text-sm text-sky-100">
                <span className="mr-2 font-mono text-[11px] text-sky-300">Examiner:</span>
                {liveDraftOutput}
              </div>
            )}
            {liveDraftInput && (
              <div className="ml-auto max-w-[88%] rounded-2xl border border-violet-500/35 bg-violet-600/15 px-4 py-3 text-sm text-violet-100">
                <span className="mr-2 font-mono text-[11px] text-violet-300">You (speaking):</span>
                {liveDraftInput}
              </div>
            )}
            <div ref={transcriptEndRef} />
          </div>

          {/* Guided Answer Composer */}
          {!evaluation && interactionMode === 'guided' && (
            <div className="mt-4 space-y-2.5 border-t border-slate-800/80 pt-4">
              <div className="flex items-end gap-2">
                <button
                  type="button"
                  onClick={handleToggleRecording}
                  disabled={transcribing || busyExaminer}
                  title="Record spoken answer"
                  className={`flex h-11 w-11 shrink-0 items-center justify-center rounded-xl border transition ${
                    recordingMic
                      ? 'border-rose-500 bg-rose-600 text-white'
                      : 'border-slate-700 bg-[#080d20] text-slate-200 hover:border-sky-500/60'
                  }`}
                >
                  {transcribing ? (
                    <Loader2 className="h-4 w-4 animate-spin" />
                  ) : recordingMic ? (
                    <Square className="h-4 w-4" />
                  ) : (
                    <Mic className="h-4 w-4" />
                  )}
                </button>

                <textarea
                  value={answerDraft}
                  onChange={(e) => setAnswerDraft(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' && !e.shiftKey) {
                      e.preventDefault();
                      void handleSendGuidedTurn();
                    }
                  }}
                  rows={2}
                  placeholder={
                    recordingMic
                      ? 'Listening... click stop when finished speaking.'
                      : 'Record with the mic or type your IELTS speaking answer...'
                  }
                  className="flex-1 rounded-xl border border-slate-800 bg-[#080d20] px-3.5 py-2.5 text-sm text-white placeholder-slate-500 focus:border-violet-500 focus:outline-none"
                />

                <button
                  type="button"
                  onClick={handleSendGuidedTurn}
                  disabled={!answerDraft.trim() || busyExaminer}
                  className="inline-flex h-11 min-w-[44px] shrink-0 items-center justify-center gap-1.5 rounded-xl bg-violet-600 px-3 sm:px-4 text-sm font-medium text-white transition hover:bg-violet-500 disabled:opacity-50"
                  aria-label="Send speaking answer"
                >
                  {busyExaminer ? (
                    <Loader2 className="h-4 w-4 animate-spin" />
                  ) : (
                    <Send className="h-4 w-4" />
                  )}
                  <span className="hidden xs:inline sm:inline">Send</span>
                </button>
              </div>
            </div>
          )}

          {/* Finish & Assess Bar */}
          {!evaluation && (
            <div className="mt-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3 border-t border-slate-800/80 pt-4">
              <p className="text-xs text-slate-400">
                Complete at least 1–2 extended answers, then generate your 4-criterion Band Estimate.
              </p>
              <button
                type="button"
                onClick={handleFinishAndEvaluate}
                disabled={evaluating}
                className="w-full sm:w-auto min-h-[44px] inline-flex items-center justify-center gap-2 rounded-xl bg-emerald-600 px-4 py-2.5 text-sm font-semibold text-white transition hover:bg-emerald-500 disabled:opacity-60"
              >
                {evaluating ? (
                  <Loader2 className="h-4 w-4 animate-spin" />
                ) : (
                  <Award className="h-4 w-4" />
                )}
                {evaluating ? 'Assessing Criteria...' : 'Finish & Score Speaking'}
              </button>
            </div>
          )}
        </div>
      </div>

      {/* 4-Criterion Speaking Band Report */}
      {evaluation && (
        <div className="rounded-2xl border border-emerald-500/35 bg-[#0b1026]/95 p-4 sm:p-6 space-y-4 sm:space-y-5">
          <div className="flex flex-wrap items-center justify-between gap-3 sm:gap-4 border-b border-slate-800/80 pb-3.5 sm:pb-4">
            <div>
              <div className="flex items-center gap-2 text-xs font-mono text-emerald-300">
                <CheckCircle2 className="h-4 w-4" />
                <span>Practice Band Estimate (Not an Official IELTS Result)</span>
              </div>
              <h3 className="mt-1 text-lg sm:text-xl font-semibold text-white">
                Speaking Examiner Diagnostic Report
              </h3>
            </div>
            <div className="flex items-center gap-5">
              <div className="text-right">
                <p className="text-xs text-slate-400">CEFR Alignment</p>
                <p className="text-sm font-semibold text-sky-300">{evaluation.cefrEquivalent}</p>
              </div>
              <div className="rounded-xl border border-emerald-500/40 bg-emerald-500/10 px-4 py-2 text-center">
                <p className="text-[11px] uppercase tracking-wider text-emerald-300">Practice Band</p>
                <p className="font-mono text-2xl font-bold text-white tabular-nums">
                  {formatBand(evaluation.practiceBand)}
                </p>
              </div>
            </div>
          </div>

          {/* 4 Criteria Breakdown */}
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
            {[
              ['Fluency & Coherence', evaluation.criteria.fluencyCoherence],
              ['Lexical Resource', evaluation.criteria.lexicalResource],
              ['Grammatical Range', evaluation.criteria.grammaticalRange],
              ['Pronunciation', evaluation.criteria.pronunciation],
            ].map(([label, score]) => (
              <div
                key={String(label)}
                className="rounded-xl border border-slate-800 bg-[#080d20] p-3.5"
              >
                <p className="text-xs text-slate-400">{label}</p>
                <p className="mt-1 font-mono text-xl font-semibold text-white tabular-nums">
                  {formatBand(Number(score))}
                </p>
              </div>
            ))}
          </div>

          <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-violet-500/30 bg-violet-500/10 p-3.5">
            <div className="flex items-center gap-2.5">
              <Volume2 className="h-4 w-4 text-sky-300 shrink-0" />
              <p className="text-xs text-slate-200">
                Want to isolate phonemic weaknesses detected in your pronunciation score?
              </p>
            </div>
            <button
              type="button"
              onClick={() => setShowPhonemeLab(true)}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-violet-600 hover:bg-violet-500 text-xs font-semibold text-white whitespace-nowrap transition"
            >
              <Sparkles className="h-3.5 w-3.5 text-amber-300" />
              Launch Phoneme & Accent Lab
            </button>
          </div>

          <p className="text-sm leading-relaxed text-slate-200">{evaluation.examinerSummary}</p>

          <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
            <div className="rounded-xl border border-slate-800 bg-[#080d20] p-4">
              <p className="text-xs font-semibold uppercase tracking-wider text-emerald-300">
                Observed Strengths
              </p>
              <ul className="mt-2.5 space-y-1.5 text-sm text-slate-200">
                {evaluation.strengths.map((s, i) => (
                  <li key={i} className="flex items-start gap-2">
                    <ArrowRight className="mt-1 h-3.5 w-3.5 shrink-0 text-emerald-400" />
                    <span>{s}</span>
                  </li>
                ))}
              </ul>
            </div>

            <div className="rounded-xl border border-slate-800 bg-[#080d20] p-4">
              <p className="text-xs font-semibold uppercase tracking-wider text-amber-300">
                Priority Improvements
              </p>
              <ul className="mt-2.5 space-y-1.5 text-sm text-slate-200">
                {evaluation.improvements.map((s, i) => (
                  <li key={i} className="flex items-start gap-2">
                    <ArrowRight className="mt-1 h-3.5 w-3.5 shrink-0 text-amber-400" />
                    <span>{s}</span>
                  </li>
                ))}
              </ul>
            </div>
          </div>

          {(evaluation.grammarCorrections.length > 0 || evaluation.vocabularyUpgrades.length > 0) && (
            <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
              {evaluation.grammarCorrections.length > 0 && (
                <div className="rounded-xl border border-slate-800 bg-[#080d20] p-4 space-y-2.5">
                  <p className="text-xs font-semibold uppercase tracking-wider text-sky-300">
                    Sentence Refinements
                  </p>
                  {evaluation.grammarCorrections.map((c, idx) => (
                    <div key={idx} className="border-t border-slate-800/80 pt-2 first:border-t-0 first:pt-0">
                      <p className="text-xs text-rose-300 line-through">{c.original}</p>
                      <p className="text-sm font-medium text-emerald-300">{c.corrected}</p>
                      <p className="mt-0.5 text-xs text-slate-400">{c.explanation}</p>
                    </div>
                  ))}
                </div>
              )}

              {evaluation.vocabularyUpgrades.length > 0 && (
                <div className="rounded-xl border border-slate-800 bg-[#080d20] p-4 space-y-2.5">
                  <p className="text-xs font-semibold uppercase tracking-wider text-violet-300">
                    Band 8 Lexical Upgrades
                  </p>
                  {evaluation.vocabularyUpgrades.map((v, idx) => (
                    <div key={idx} className="border-t border-slate-800/80 pt-2 first:border-t-0 first:pt-0">
                      <p className="text-xs text-slate-400">
                        Instead of <span className="text-slate-200">{v.basic}</span> →{' '}
                        <span className="font-semibold text-violet-300">{v.band8}</span>
                      </p>
                      <p className="mt-0.5 text-xs italic text-slate-300">"{v.example}"</p>
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}

          {turns.some((t) => t.role === 'candidate' && (t.audioUrl || t.text.trim())) && (
            <div className="space-y-3 rounded-xl border border-slate-800 bg-[#080d20]/70 p-4">
              <div>
                <p className="text-xs font-semibold uppercase tracking-wider text-sky-300">
                  Your Voice vs. Native Examiner Model
                </p>
                <p className="mt-0.5 text-xs text-slate-400">
                  Listen back to your spoken answers beside natural phrasing at 1.0x or 0.85x speed.
                </p>
              </div>
              <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
                {turns
                  .filter((t) => t.role === 'candidate')
                  .slice(-6)
                  .map((t, idx) => {
                    const fallbackUpgrade =
                      evaluation.grammarCorrections[idx]?.corrected ||
                      evaluation.vocabularyUpgrades[idx]?.example ||
                      t.text;
                    return (
                      <VoiceComparisonCard
                        key={t.id}
                        studentAudioUrl={t.audioUrl}
                        studentText={t.text}
                        nativeText={fallbackUpgrade}
                        coachVoice="Kore"
                        coachLabel="Examiner Model"
                      />
                    );
                  })}
              </div>
            </div>
          )}

          {savedNotice && (
            <p className="text-xs text-emerald-300">
              Saved to your IELTS Navigator progress ledger and Fluentra profile.
            </p>
          )}

          {!embeddedInMock && (
            <SessionScorecardPanel
              compact
              draft={{
                cefrLevel: profile?.cefrLevel || activeSet.cefrTarget,
                sessionType: 'ielts_speaking',
                title: `IELTS Speaking · ${activeSet.title}`,
                subtitle: `${track === 'academic' ? 'Academic' : 'General Training'} · ${evaluation.cefrEquivalent}`,
                overallScoreLabel: `Band ${formatBand(evaluation.practiceBand)}`,
                overallScoreNumeric: Math.round((evaluation.practiceBand / 9) * 100),
                durationSeconds: Math.max(20, sessionSeconds),
                xpEarned: Math.round(evaluation.practiceBand * 18),
                metrics: [
                  { label: 'Fluency & Coherence', value: Math.round((evaluation.criteria.fluencyCoherence / 9) * 100), maxValue: 100, displayValue: formatBand(evaluation.criteria.fluencyCoherence) },
                  { label: 'Lexical Resource', value: Math.round((evaluation.criteria.lexicalResource / 9) * 100), maxValue: 100, displayValue: formatBand(evaluation.criteria.lexicalResource) },
                  { label: 'Grammatical Range', value: Math.round((evaluation.criteria.grammaticalRange / 9) * 100), maxValue: 100, displayValue: formatBand(evaluation.criteria.grammaticalRange) },
                  { label: 'Pronunciation', value: Math.round((evaluation.criteria.pronunciation / 9) * 100), maxValue: 100, displayValue: formatBand(evaluation.criteria.pronunciation) },
                ],
                strengths: evaluation.strengths,
                focusAreas: evaluation.improvements,
                corrections: evaluation.grammarCorrections.map((c) => ({
                  original: c.original,
                  corrected: c.corrected,
                  explanation: c.explanation,
                })),
                summaryText: evaluation.examinerSummary,
              }}
            />
          )}
        </div>
      )}
    </div>
  );
}
