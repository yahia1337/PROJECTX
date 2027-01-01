import React, { useState, useEffect, useRef, useMemo } from 'react';
import {
  Phone,
  PhoneCall,
  PhoneOff,
  Mic,
  MicOff,
  Volume2,
  VolumeX,
  Clock,
  Award,
  AlertTriangle,
  CheckCircle2,
  Sparkles,
  Download,
  Flame,
  ShieldCheck,
  ChevronRight,
  RefreshCw,
  Users,
  Headphones,
  Info,
  Send,
  MessageSquare,
  BarChart3,
  Calendar,
  Radio,
  RotateCcw,
} from 'lucide-react';
import { authFetch } from '../../lib/authFetch';
import { GeminiLiveClient } from '../../lib/gemini-live';
import { LiveAudioEngine } from '../../lib/liveAudio';
import {
  TelephonyRingtoneEngine,
  type CallCenterCallRecord,
  type CallCenterEvaluation,
  type CallCenterShiftState,
  type CustomerProfile,
} from '../../lib/callCenterEngine';
import { downloadScorecardPdf } from '../../lib/scorecardPdf';
import type { CefrLevel, ScorecardRecord } from '../../types/fluentra';

interface CallMessageItem {
  id: string;
  speaker: 'customer' | 'agent' | 'takeover';
  text: string;
  time: string;
  voice?: string;
}

function base64AudioToObjectUrl(base64: string, mimeType = 'audio/wav'): string {
  const binary = atob(base64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) {
    bytes[i] = binary.charCodeAt(i);
  }
  const blob = new Blob([bytes], { type: mimeType });
  return URL.createObjectURL(blob);
}

function buildCallerTtsStyle(customer: CustomerProfile, isTakeover = false): string {
  if (isTakeover) {
    return 'Urgent, frustrated telephone caller interrupting with natural pauses and unscripted American English pacing';
  }
  return `Realistic spontaneous telephone caller, ${customer.archetypeLabel.toLowerCase()}, feeling ${customer.emotionalLabel.toLowerCase()}, natural pauses and soft fillers`;
}

interface CallCenterTerminalProps {
  userId?: string;
  userCefrLevel?: CefrLevel;
  userTimezone?: string;
  userName?: string;
  onNavigateTab?: (tab: string) => void;
}

export const CallCenterTerminal: React.FC<CallCenterTerminalProps> = ({
  userId = 'student',
  userCefrLevel = 'B1',
  userTimezone,
  userName = 'Agent',
  onNavigateTab,
}) => {
  // Shift state from server
  const [shift, setShift] = useState<CallCenterShiftState | null>(null);
  const [loadingShift, setLoadingShift] = useState(true);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  // Active call flow
  const [terminalState, setTerminalState] = useState<
    'idle' | 'waiting' | 'ringing' | 'in_call' | 'evaluating' | 'review'
  >('idle');
  const [currentCallId, setCurrentCallId] = useState<string | null>(null);
  const [currentCustomer, setCurrentCustomer] = useState<CustomerProfile | null>(null);
  const [evaluation, setEvaluation] = useState<CallCenterEvaluation | null>(null);
  const [lastCompletedCall, setLastCompletedCall] = useState<CallCenterCallRecord | null>(null);

  // In-call conversation transcript & controls
  const [messages, setMessages] = useState<CallMessageItem[]>([]);
  const [agentInput, setAgentInput] = useState('');
  const [isSubmittingTurn, setIsSubmittingTurn] = useState(false);
  const [callDurationSeconds, setCallDurationSeconds] = useState(0);
  const [isMuted, setIsMuted] = useState(false);
  const [speakerEnabled, setSpeakerEnabled] = useState(true);
  const [showEndConfirm, setShowEndConfirm] = useState(false);
  const [showShiftDetails, setShowShiftDetails] = useState(false);
  const [showAssistTips, setShowAssistTips] = useState(true);

  // Live Voice & TTS state
  const [voiceMode, setVoiceMode] = useState<'connecting' | 'live' | 'tts'>('connecting');
  const [isCallerSpeaking, setIsCallerSpeaking] = useState(false);
  const [isLoadingAudio, setIsLoadingAudio] = useState(false);
  const [liveCustomerDraft, setLiveCustomerDraft] = useState('');
  const [liveAgentDraft, setLiveAgentDraft] = useState('');
  const [voiceNotice, setVoiceNotice] = useState<string | null>(null);
  const [playingMsgId, setPlayingMsgId] = useState<string | null>(null);

  // Timezone & midnight countdown
  const [secondsUntilReset, setSecondsUntilReset] = useState<number>(3600);
  const [detectedTimezone, setDetectedTimezone] = useState<string>(
    userTimezone || Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC'
  );

  // Audio ringtone & live voice refs
  const ringtoneEngine = useMemo(() => new TelephonyRingtoneEngine(), []);
  const liveClientRef = useRef<GeminiLiveClient | null>(null);
  const liveAudioRef = useRef<LiveAudioEngine | null>(null);
  const ttsAudioRef = useRef<HTMLAudioElement | null>(null);
  const ttsCacheRef = useRef<Map<string, string>>(new Map());
  const speakerEnabledRef = useRef(true);
  const isMutedRef = useRef(false);
  const voiceModeRef = useRef<'connecting' | 'live' | 'tts'>('connecting');
  const activeCallActiveRef = useRef(false);
  const hasMessagesRef = useRef(false);
  const callTranscriptRef = useRef<
    Array<{ role: 'customer' | 'agent'; text: string; speaker?: string; timestampMs: number }>
  >([]);
  const connectTimeoutRef = useRef<number | null>(null);
  const callTimerRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const incomingTimeoutRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const transcriptEndRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    hasMessagesRef.current = messages.length > 0;
  }, [messages.length]);

  useEffect(() => {
    speakerEnabledRef.current = speakerEnabled;
  }, [speakerEnabled]);

  useEffect(() => {
    isMutedRef.current = isMuted;
  }, [isMuted]);

  useEffect(() => {
    voiceModeRef.current = voiceMode;
  }, [voiceMode]);

  const stopTtsPlayback = () => {
    if (ttsAudioRef.current) {
      ttsAudioRef.current.onended = null;
      ttsAudioRef.current.onerror = null;
      try {
        ttsAudioRef.current.pause();
        ttsAudioRef.current.currentTime = 0;
      } catch {
        // ignore
      }
    }
    if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
      try {
        window.speechSynthesis.cancel();
      } catch {
        // ignore
      }
    }
    setPlayingMsgId(null);
    if (voiceModeRef.current !== 'live') {
      setIsCallerSpeaking(false);
    }
  };

  const stopAllCallAudio = () => {
    activeCallActiveRef.current = false;
    if (connectTimeoutRef.current !== null) {
      window.clearTimeout(connectTimeoutRef.current);
      connectTimeoutRef.current = null;
    }
    stopTtsPlayback();
    if (liveClientRef.current) {
      liveClientRef.current.end();
      liveClientRef.current = null;
    }
    if (liveAudioRef.current) {
      liveAudioRef.current.stop();
      liveAudioRef.current = null;
    }
    setIsCallerSpeaking(false);
    setIsLoadingAudio(false);
    setLiveCustomerDraft('');
    setLiveAgentDraft('');
  };

  const playCallerTts = async (
    text: string,
    customer: CustomerProfile,
    opts?: { msgId?: string; voice?: string; isTakeover?: boolean; force?: boolean }
  ) => {
    const cleanText = text.trim();
    if (!cleanText) return;
    if (!opts?.force && !speakerEnabledRef.current) return;

    const targetVoice = opts?.voice || customer.voice;
    const style = buildCallerTtsStyle(customer, opts?.isTakeover);
    const cacheKey = `${targetVoice}::${cleanText}`;

    stopTtsPlayback();

    const playObjectUrl = async (url: string) => {
      if (!ttsAudioRef.current) {
        ttsAudioRef.current = new Audio();
      }
      const el = ttsAudioRef.current;
      el.src = url;
      el.muted = false;
      el.playbackRate = Math.max(0.82, Math.min(1.18, customer.speed || 1));
      setPlayingMsgId(opts?.msgId ?? null);
      setIsCallerSpeaking(true);
      el.onended = () => {
        setPlayingMsgId(null);
        setIsCallerSpeaking(false);
      };
      el.onerror = () => {
        setPlayingMsgId(null);
        setIsCallerSpeaking(false);
      };
      await el.play();
    };

    try {
      const cached = ttsCacheRef.current.get(cacheKey);
      if (cached) {
        await playObjectUrl(cached);
        return;
      }

      setIsLoadingAudio(true);
      const res = await authFetch('/api/coach/tts', {
        method: 'POST',
        body: JSON.stringify({
          text: cleanText.slice(0, 750),
          voice: targetVoice,
          style,
        }),
      });
      const data = (await res.json().catch(() => ({}))) as {
        audioBase64?: string;
        mimeType?: string;
        error?: string;
      };
      if (!res.ok || !data.audioBase64) {
        throw new Error(data.error || 'Could not synthesize caller voice.');
      }

      const objectUrl = base64AudioToObjectUrl(data.audioBase64, data.mimeType || 'audio/wav');
      if (ttsCacheRef.current.size >= 24) {
        const oldestKey = ttsCacheRef.current.keys().next().value;
        if (oldestKey) {
          const oldUrl = ttsCacheRef.current.get(oldestKey);
          if (oldUrl) URL.revokeObjectURL(oldUrl);
          ttsCacheRef.current.delete(oldestKey);
        }
      }
      ttsCacheRef.current.set(cacheKey, objectUrl);
      setIsLoadingAudio(false);

      if (activeCallActiveRef.current || opts?.force) {
        await playObjectUrl(objectUrl);
      }
    } catch (err: any) {
      setIsLoadingAudio(false);
      // Audible browser speechSynthesis fallback when cloud TTS hits daily rate limit or network error
      if (typeof window !== 'undefined' && 'speechSynthesis' in window && activeCallActiveRef.current) {
        try {
          window.speechSynthesis.cancel();
          const utter = new SpeechSynthesisUtterance(cleanText);
          utter.lang = 'en-US';
          utter.rate = Math.max(0.88, Math.min(1.14, customer.speed || 1.0));
          utter.onstart = () => {
            setPlayingMsgId(opts?.msgId ?? null);
            setIsCallerSpeaking(true);
          };
          utter.onend = () => {
            setPlayingMsgId(null);
            setIsCallerSpeaking(false);
          };
          utter.onerror = () => {
            setPlayingMsgId(null);
            setIsCallerSpeaking(false);
          };
          window.speechSynthesis.speak(utter);
          setVoiceNotice('Cloud caller voice hit daily limit — continuing with built-in voice.');
          return;
        } catch {
          // ignore speechSynthesis failure
        }
      }
      setPlayingMsgId(null);
      setIsCallerSpeaking(false);
      const msg = err?.message || 'Unable to play caller voice automatically.';
      if (msg.toLowerCase().includes('play()') || err?.name === 'NotAllowedError') {
        setVoiceNotice('Tap the Play Voice icon on the caller message to enable audio playback.');
      } else {
        setVoiceNotice(msg);
      }
    }
  };

  const fallbackToTtsMode = (customer: CustomerProfile, reason: string, playOpening = true) => {
    if (connectTimeoutRef.current !== null) {
      window.clearTimeout(connectTimeoutRef.current);
      connectTimeoutRef.current = null;
    }
    if (liveClientRef.current) {
      liveClientRef.current.end();
      liveClientRef.current = null;
    }
    if (liveAudioRef.current) {
      liveAudioRef.current.stop();
      liveAudioRef.current = null;
    }
    setVoiceMode('tts');
    voiceModeRef.current = 'tts';
    setLiveCustomerDraft('');
    setLiveAgentDraft('');
    setVoiceNotice(reason);

    if (playOpening) {
      const openingId = `open_${Date.now()}`;
      setMessages((prev) =>
        prev.length > 0
          ? prev
          : [
              {
                id: openingId,
                speaker: 'customer',
                text: customer.openingLine,
                time: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
                voice: customer.voice,
              },
            ]
      );
      if (callTranscriptRef.current.length === 0) {
        callTranscriptRef.current.push({
          role: 'customer',
          speaker: customer.name,
          text: customer.openingLine,
          timestampMs: Date.now(),
        });
      }
      void playCallerTts(customer.openingLine, customer, {
        msgId: openingId,
        voice: customer.voice,
      });
    }
  };

  const startLiveCallVoice = async (customer: CustomerProfile) => {
    setVoiceMode('connecting');
    voiceModeRef.current = 'connecting';
    setVoiceNotice(null);

    const audio = new LiveAudioEngine({
      onMicPcmBase64: (base64) => {
        liveClientRef.current?.sendAudioPcm(base64);
      },
      onOutputLevel: (lvl) => {
        if (voiceModeRef.current === 'live') {
          setIsCallerSpeaking(lvl > 0.03);
        }
      },
    });
    liveAudioRef.current = audio;

    try {
      await audio.start();
      audio.setMuted(isMutedRef.current);
    } catch {
      fallbackToTtsMode(
        customer,
        'Microphone unavailable or blocked — caller voice playback is active with text reply mode.'
      );
      return;
    }

    if (!activeCallActiveRef.current) {
      audio.stop();
      return;
    }

    const client = new GeminiLiveClient({
      onReady: () => {
        if (connectTimeoutRef.current !== null) {
          window.clearTimeout(connectTimeoutRef.current);
          connectTimeoutRef.current = null;
        }
        if (!activeCallActiveRef.current) return;
        setVoiceMode('live');
        voiceModeRef.current = 'live';
        setVoiceNotice(null);
      },
      onAudio: (base64) => {
        if (speakerEnabledRef.current && activeCallActiveRef.current) {
          audio.enqueuePcm24kBase64(base64);
        }
      },
      onInputTranscript: (text) => {
        setLiveAgentDraft(text);
      },
      onOutputTranscript: (text) => {
        setLiveCustomerDraft(text);
      },
      onInterrupted: () => {
        audio.interruptPlayback();
        setLiveCustomerDraft('');
        setIsCallerSpeaking(false);
      },
      onTurnComplete: (agentText, callerText) => {
        const nowStr = new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
        const additions: CallMessageItem[] = [];
        if (agentText.trim()) {
          additions.push({
            id: `ag_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
            speaker: 'agent',
            text: agentText.trim(),
            time: nowStr,
          });
          callTranscriptRef.current.push({
            role: 'agent',
            speaker: 'Agent',
            text: agentText.trim(),
            timestampMs: Date.now(),
          });
        }
        if (callerText.trim()) {
          const isTakeover = Boolean(
            customer.secondSpeaker &&
              callTranscriptRef.current.filter((t) => t.role === 'agent').length >=
                customer.secondSpeaker.takeoverTriggerTurn
          );
          additions.push({
            id: `cu_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
            speaker: isTakeover ? 'takeover' : 'customer',
            text: callerText.trim(),
            time: nowStr,
            voice: isTakeover && customer.secondSpeaker ? customer.secondSpeaker.voice : customer.voice,
          });
          callTranscriptRef.current.push({
            role: 'customer',
            speaker: isTakeover && customer.secondSpeaker ? customer.secondSpeaker.name : customer.name,
            text: callerText.trim(),
            timestampMs: Date.now(),
          });
        }
        if (additions.length > 0) {
          setMessages((prev) => [...prev, ...additions]);
        }
        setLiveAgentDraft('');
        setLiveCustomerDraft('');
      },
      onReconnectNeeded: () => {
        if (!activeCallActiveRef.current) return;
        const shouldOpen = !hasMessagesRef.current && callTranscriptRef.current.length === 0;
        fallbackToTtsMode(
          customer,
          'Live call connection rotated — continuing smoothly with caller voice playback & text reply.',
          shouldOpen
        );
      },
      onError: (msg, code) => {
        if (!activeCallActiveRef.current) return;
        const isRegionBlocked =
          code === 'LOCATION_NOT_SUPPORTED' || /location is not supported/i.test(msg);
        const shouldOpen = !hasMessagesRef.current && callTranscriptRef.current.length === 0;
        fallbackToTtsMode(
          customer,
          isRegionBlocked
            ? 'Live voice streaming is unavailable in this region — switched smoothly to caller voice playback mode.'
            : `Live mic line switched to voice playback mode (${msg}).`,
          shouldOpen
        );
      },
      onClosed: () => {
        if (!activeCallActiveRef.current) return;
        if (voiceModeRef.current === 'connecting' || voiceModeRef.current === 'live') {
          const shouldOpen = !hasMessagesRef.current && callTranscriptRef.current.length === 0;
          fallbackToTtsMode(
            customer,
            voiceModeRef.current === 'live'
              ? 'Live line disconnected — switched smoothly to caller voice playback so your call continues.'
              : 'Live line unavailable — caller voice playback is active with text reply mode.',
            shouldOpen
          );
        }
      },
    });

    liveClientRef.current = client;
    connectTimeoutRef.current = window.setTimeout(() => {
      if (activeCallActiveRef.current && voiceModeRef.current === 'connecting') {
        fallbackToTtsMode(
          customer,
          'Live voice took too long to connect — switched to caller voice playback mode.'
        );
      }
    }, 8000);

    client.connect({
      coachName: customer.name,
      coachPersona: customer.situationSummary,
      voice: customer.voice,
      scenarioTitle: customer.problemCategoryLabel,
      scenarioPrompt: customer.situationSummary,
      missionGoal: 'De-escalate and resolve the customer issue with empathy and clarity.',
      openingLine: customer.openingLine,
      cefrLevel: customer.difficulty,
      coachingStyle: 'relaxed',
      studentName: userName,
      remainingSeconds: 900,
      maxLimitSeconds: 900,
      callCenterCustomer: customer,
    });
  };

  // Fetch shift state on mount
  const fetchShiftState = async () => {
    try {
      setLoadingShift(true);
      setErrorMsg(null);
      const tz = userTimezone || Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC';
      setDetectedTimezone(tz);

      const res = await authFetch(`/api/call-center/shift?tz=${encodeURIComponent(tz)}`);
      if (!res.ok) {
        throw new Error('Could not load call center shift status.');
      }
      const data = await res.json();
      const shiftData = (data?.shift || data) as CallCenterShiftState;
      if (shiftData && typeof shiftData.completedCalls === 'number') {
        setShift(shiftData);
        const secsLeft = Math.max(
          1,
          Math.round(((shiftData.nextResetMs || Date.now() + 3600_000) - Date.now()) / 1000)
        );
        setSecondsUntilReset(secsLeft);
      }
    } catch (err: any) {
      setErrorMsg(err.message || 'Unable to connect to call center dispatch.');
    } finally {
      setLoadingShift(false);
    }
  };

  useEffect(() => {
    void fetchShiftState();
    return () => {
      ringtoneEngine.stop();
      stopAllCallAudio();
      ttsCacheRef.current.forEach((url) => URL.revokeObjectURL(url));
      ttsCacheRef.current.clear();
      if (callTimerRef.current) clearInterval(callTimerRef.current);
      if (incomingTimeoutRef.current) clearTimeout(incomingTimeoutRef.current);
    };
  }, []);

  // Countdown timer for shift reset at midnight
  useEffect(() => {
    const timer = setInterval(() => {
      setSecondsUntilReset((prev) => (prev > 0 ? prev - 1 : 86400));
    }, 1000);
    return () => clearInterval(timer);
  }, []);

  // Format seconds into HH:MM:SS
  const formatTime = (totalSeconds: number): string => {
    const hrs = Math.floor(totalSeconds / 3600);
    const mins = Math.floor((totalSeconds % 3600) / 60);
    const secs = totalSeconds % 60;
    return `${hrs.toString().padStart(2, '0')}:${mins.toString().padStart(2, '0')}:${secs.toString().padStart(2, '0')}`;
  };

  // Auto-scroll transcript to bottom
  useEffect(() => {
    if (terminalState === 'in_call') {
      transcriptEndRef.current?.scrollIntoView({ behavior: 'smooth' });
    }
  }, [messages, liveCustomerDraft, liveAgentDraft, terminalState]);

  // Handle entering standby & receiving unexpected incoming call
  const handleStartShiftDuty = () => {
    if (!shift) return;
    if (shift.remainingCalls <= 0 || shift.completedCalls >= 15) {
      setErrorMsg('Your daily limit of 15 calls has already been reached for today. Next shift unlocks at midnight.');
      return;
    }

    // Unlock Web Audio ringtone + TTS element inside user gesture for iOS Safari / mobile Chrome
    ringtoneEngine.unlock();
    if (!ttsAudioRef.current) {
      ttsAudioRef.current = new Audio();
      ttsAudioRef.current.setAttribute('playsinline', 'true');
    }

    setTerminalState('waiting');
    setErrorMsg(null);

    // Simulate realistic call dispatch latency (1.8s - 3.2s)
    const delay = 1800 + Math.random() * 1400;
    incomingTimeoutRef.current = setTimeout(async () => {
      try {
        const res = await authFetch('/api/call-center/start-call', {
          method: 'POST',
          body: JSON.stringify({
            cefrLevel: userCefrLevel,
            timeZone: detectedTimezone,
          }),
        });
        const data = await res.json().catch(() => ({}));
        if (!res.ok || !data.ok) {
          throw new Error(data.error || 'Failed to dispatch incoming call.');
        }

        setCurrentCallId(data.callId);
        setCurrentCustomer(data.customer);
        setTerminalState('ringing');
        // Play authentic dual-frequency ringtone
        ringtoneEngine.start();
      } catch (err: any) {
        ringtoneEngine.stop();
        setTerminalState('idle');
        setErrorMsg(err.message || 'Call dispatch failed.');
      }
    }, delay);
  };

  // Answer incoming call — starts real-time Gemini Live voice with automatic TTS fallback
  const handleAnswerCall = () => {
    ringtoneEngine.stop();
    if (!currentCustomer) return;

    // Pre-create & unlock HTMLAudioElement inside user gesture for reliable mobile playback
    if (!ttsAudioRef.current) {
      ttsAudioRef.current = new Audio();
    }

    activeCallActiveRef.current = true;
    callTranscriptRef.current = [];
    setTerminalState('in_call');
    setCallDurationSeconds(0);
    setMessages([]);
    setLiveAgentDraft('');
    setLiveCustomerDraft('');
    setVoiceNotice(null);
    setErrorMsg(null);
    setIsMuted(false);
    isMutedRef.current = false;
    setSpeakerEnabled(true);
    speakerEnabledRef.current = true;

    // Start in-call duration counter
    if (callTimerRef.current) clearInterval(callTimerRef.current);
    callTimerRef.current = setInterval(() => {
      setCallDurationSeconds((prev) => prev + 1);
    }, 1000);

    void startLiveCallVoice(currentCustomer);
  };

  // Decline incoming call (abandon without consuming daily count)
  const handleDeclineCall = async () => {
    ringtoneEngine.stop();
    stopAllCallAudio();
    if (incomingTimeoutRef.current) clearTimeout(incomingTimeoutRef.current);

    if (currentCallId) {
      try {
        await authFetch('/api/call-center/abandon-call', {
          method: 'POST',
          body: JSON.stringify({
            callId: currentCallId,
            timeZone: detectedTimezone,
            declined: true,
          }),
        });
      } catch {
        // Non-blocking
      }
    }

    setTerminalState('idle');
    setCurrentCallId(null);
    setCurrentCustomer(null);
  };

  const handleToggleMute = () => {
    const next = !isMuted;
    setIsMuted(next);
    isMutedRef.current = next;
    liveAudioRef.current?.setMuted(next);
  };

  const handleToggleSpeaker = () => {
    const next = !speakerEnabled;
    setSpeakerEnabled(next);
    speakerEnabledRef.current = next;
    if (!next) {
      liveAudioRef.current?.interruptPlayback();
      stopTtsPlayback();
    }
  };

  // Submit agent turn (routes through Live Voice if active, otherwise /interact + TTS playback)
  const handleSendTurn = async (e?: React.FormEvent) => {
    if (e) e.preventDefault();
    if (!agentInput.trim() || isSubmittingTurn || !currentCallId || !currentCustomer) return;

    const userText = agentInput.trim();
    setAgentInput('');

    // If Gemini Live voice call is active, send directly so caller replies out loud immediately
    if (voiceModeRef.current === 'live' && liveClientRef.current?.isReady()) {
      const nowStr = new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
      setMessages((prev) => [
        ...prev,
        { id: `ag_${Date.now()}`, speaker: 'agent', text: userText, time: nowStr },
      ]);
      callTranscriptRef.current.push({
        role: 'agent',
        speaker: 'Agent',
        text: userText,
        timestampMs: Date.now(),
      });
      liveClientRef.current.sendText(userText);
      return;
    }

    setIsSubmittingTurn(true);
    const nowStr = new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
    setMessages((prev) => [
      ...prev,
      { id: `ag_${Date.now()}`, speaker: 'agent', text: userText, time: nowStr },
    ]);
    callTranscriptRef.current.push({
      role: 'agent',
      speaker: 'Agent',
      text: userText,
      timestampMs: Date.now(),
    });

    try {
      const res = await authFetch('/api/call-center/interact', {
        method: 'POST',
        body: JSON.stringify({
          callId: currentCallId,
          agentMessage: userText,
        }),
      });

      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data.ok) {
        throw new Error(data.error || 'Customer line dropped.');
      }

      if (data.reply) {
        const isTakeover = Boolean(
          currentCustomer.secondSpeaker && data.speaker === currentCustomer.secondSpeaker.name
        );
        const msgId = `cu_${Date.now()}`;
        const replyVoice = data.voice || currentCustomer.voice;
        setMessages((prev) => [
          ...prev,
          {
            id: msgId,
            speaker: isTakeover ? 'takeover' : 'customer',
            text: data.reply,
            time: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
            voice: replyVoice,
          },
        ]);
        callTranscriptRef.current.push({
          role: 'customer',
          speaker: data.speaker || currentCustomer.name,
          text: data.reply,
          timestampMs: Date.now(),
        });
        void playCallerTts(data.reply, currentCustomer, {
          msgId,
          voice: replyVoice,
          isTakeover,
        });
      }
    } catch (err: any) {
      setErrorMsg(err.message || 'Call connection warning.');
    } finally {
      setIsSubmittingTurn(false);
    }
  };

  // Complete and evaluate call
  const handleWrapUpCall = async () => {
    if (!currentCallId) return;
    setShowEndConfirm(false);
    stopAllCallAudio();

    if (callTimerRef.current) {
      clearInterval(callTimerRef.current);
      callTimerRef.current = null;
    }

    setTerminalState('evaluating');

    const controller = new AbortController();
    const timeoutId = window.setTimeout(() => controller.abort(), 25_000);

    try {
      const res = await authFetch('/api/call-center/complete-call', {
        method: 'POST',
        signal: controller.signal,
        body: JSON.stringify({
          callId: currentCallId,
          timeZone: detectedTimezone,
          transcript: callTranscriptRef.current.length > 0 ? callTranscriptRef.current : undefined,
        }),
      });

      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data.ok) {
        throw new Error(data.error || 'Failed to complete call quality review.');
      }

      if (data.abandoned) {
        setErrorMsg(
          data.message || 'Call ended before meaningful interaction; daily call count was not consumed.'
        );
        setTerminalState('idle');
        setCurrentCallId(null);
        setCurrentCustomer(null);
        setMessages([]);
        setCallDurationSeconds(0);
        void fetchShiftState();
        return;
      }

      setEvaluation(data.evaluation);
      if (data.shift) {
        setShift(data.shift);
      }
      setTerminalState('review');
    } catch (err: any) {
      const msg =
        err?.name === 'AbortError'
          ? 'Call evaluation took too long and timed out. Please try your next call.'
          : err?.message || 'Evaluation generation encountered an issue.';
      setErrorMsg(msg);
      setTerminalState('idle');
    } finally {
      window.clearTimeout(timeoutId);
    }
  };

  // Download official PDF scorecard from this call
  const handleDownloadScorecard = () => {
    if (!currentCustomer || !evaluation) return;

    const scorecardRecord: ScorecardRecord = {
      id: currentCallId || `cc_${Date.now()}`,
      ownerUid: userId,
      studentDisplayName: userName,
      cefrLevel: evaluation.cefrLevel || currentCustomer.difficulty,
      sessionType: 'speaking_coach',
      title: `Call Center: ${currentCustomer.archetypeLabel} (${currentCustomer.problemCategoryLabel})`,
      subtitle: `${currentCustomer.name} · ${evaluation.readinessRating || 'Call Center QA'}`,
      overallScoreLabel: `${evaluation.overallScore ?? 0} / 100`,
      overallScoreNumeric: evaluation.overallScore ?? 0,
      durationSeconds: callDurationSeconds,
      xpEarned: Math.max(30, Math.round((evaluation.overallScore ?? 0) * 1.5)),
      metrics: Object.entries(evaluation.metrics || {}).map(([key, value]) => ({
        label: key.replace(/([A-Z])/g, ' $1').replace(/^./, (c) => c.toUpperCase()).trim(),
        value,
        maxValue: 100,
        displayValue: `${value} / 100`,
      })),
      strengths: evaluation.strengths || [],
      focusAreas: evaluation.areasToImprove || [],
      corrections: (evaluation.mistakesAndCorrections || []).map((m) => ({
        original: m.originalPhrase,
        corrected: m.betterAlternative,
        explanation: m.why,
      })),
      summaryText: evaluation.summary || '',
      isPublic: false,
      createdAtIso: new Date().toISOString(),
    };

    downloadScorecardPdf(scorecardRecord);
  };

  // Return to shift terminal
  const handleDismissReview = () => {
    setTerminalState('idle');
    setCurrentCallId(null);
    setCurrentCustomer(null);
    setEvaluation(null);
    setMessages([]);
    setCallDurationSeconds(0);
    void fetchShiftState();
  };

  const completedCalls = shift?.completedCalls ?? 0;
  const remainingCalls = shift?.remainingCalls ?? 15;
  const progressPercent = Math.min(100, Math.round((completedCalls / 15) * 100));

  return (
    <div className="w-full max-w-7xl mx-auto px-2.5 sm:px-4 py-3 sm:py-6 pb-20 lg:pb-8 space-y-4 sm:space-y-6">
      {/* Top Banner / Breadcrumb */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 sm:gap-4 bg-slate-900 border border-slate-800 rounded-2xl p-4 sm:p-5 shadow-xl text-white">
        <div className="flex items-center gap-3 min-w-0">
          <div className="p-2.5 sm:p-3 bg-indigo-600/20 border border-indigo-500/30 rounded-xl text-indigo-400 shrink-0">
            <Headphones className="w-5 h-5 sm:w-6 sm:h-6 animate-pulse" />
          </div>
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <h1 className="text-lg sm:text-xl font-bold tracking-tight">FLUENTRA CALL CENTER</h1>
              <span className="px-2 py-0.5 rounded-full text-[11px] font-semibold bg-emerald-500/20 text-emerald-400 border border-emerald-500/30 shrink-0">
                2.0 SIMULATOR
              </span>
            </div>
            <p className="text-xs sm:text-sm text-slate-400">Your Daily Customer Service Shift • Real Unexpected Incoming Calls</p>
          </div>
        </div>

        {/* Shift Timer & Timezone Badge */}
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs sm:text-sm bg-slate-950/80 px-3 sm:px-4 py-2 sm:py-2.5 rounded-xl border border-slate-800">
          <div className="flex items-center gap-1.5 text-slate-300">
            <Clock className="w-3.5 h-3.5 sm:w-4 sm:h-4 text-amber-400 shrink-0" />
            <span>Resets in:</span>
            <span className="font-mono font-bold text-amber-300">{formatTime(secondsUntilReset)}</span>
          </div>
          <span className="hidden sm:inline text-slate-600">|</span>
          <div className="flex items-center gap-1.5 text-slate-400 min-w-0">
            <Calendar className="w-3.5 h-3.5 sm:w-4 sm:h-4 shrink-0" />
            <span className="truncate max-w-[160px] font-mono">{detectedTimezone}</span>
          </div>
        </div>
      </div>

      {errorMsg && (
        <div className="bg-rose-950/80 border border-rose-800 text-rose-200 px-4 py-3 rounded-xl flex items-center justify-between">
          <div className="flex items-center gap-2">
            <AlertTriangle className="w-5 h-5 text-rose-400 shrink-0" />
            <span className="text-sm">{errorMsg}</span>
          </div>
          <button
            onClick={() => setErrorMsg(null)}
            className="text-xs px-2.5 py-1 bg-rose-900 hover:bg-rose-800 rounded-md transition"
          >
            Dismiss
          </button>
        </div>
      )}

      {/* Main Shift Status Card */}
      <div className="grid grid-cols-1 md:grid-cols-4 gap-4">
        {/* Metric 1: Daily Calls Progress */}
        <div className="md:col-span-2 bg-slate-900/90 border border-slate-800 rounded-2xl p-5 shadow-lg relative overflow-hidden">
          <div className="flex items-center justify-between mb-3">
            <span className="text-xs font-semibold uppercase tracking-wider text-slate-400">
              Shift Call Allowance
            </span>
            <span className="text-xs font-mono font-medium px-2 py-0.5 rounded bg-indigo-500/20 text-indigo-300 border border-indigo-500/30">
              Daily Limit: 15 Calls
            </span>
          </div>

          <div className="flex flex-wrap items-baseline gap-x-2 gap-y-1 mb-3">
            <span className="text-2xl sm:text-3xl font-extrabold text-white tracking-tight">{completedCalls}</span>
            <span className="text-sm sm:text-lg text-slate-400 font-medium">/ 15 Calls Completed</span>
            <span className="sm:ml-auto text-xs sm:text-sm font-semibold text-emerald-400">
              {remainingCalls} Remaining Today
            </span>
          </div>

          {/* 15 Tick Step Progress Bar */}
          <div className="space-y-1.5">
            <div className="w-full h-3 bg-slate-800 rounded-full overflow-hidden p-0.5 flex gap-1">
              {Array.from({ length: 15 }).map((_, idx) => (
                <div
                  key={idx}
                  className={`flex-1 h-full rounded-sm transition-all duration-500 ${
                    idx < completedCalls
                      ? 'bg-gradient-to-r from-indigo-500 to-emerald-400 shadow-[0_0_8px_rgba(52,211,153,0.5)]'
                      : 'bg-slate-700/50'
                  }`}
                />
              ))}
            </div>
            <div className="flex justify-between text-[11px] text-slate-400 font-mono">
              <span>Call 01</span>
              <span>Mid-Shift (08)</span>
              <span>Max Shift Limit (15)</span>
            </div>
          </div>
        </div>

        {/* Metric 2: Quality Score Average */}
        <div className="bg-slate-900/90 border border-slate-800 rounded-2xl p-5 shadow-lg flex flex-col justify-between">
          <div className="flex items-center justify-between text-slate-400 text-xs font-semibold uppercase tracking-wider">
            <span>Shift Average QA</span>
            <Award className="w-4 h-4 text-amber-400" />
          </div>
          <div className="my-2">
            <div className="text-3xl font-extrabold text-white">
              {shift?.averageScore ? `${Math.round(shift.averageScore)}` : '--'}
              <span className="text-base text-slate-400 font-normal"> / 100</span>
            </div>
            <p className="text-xs text-slate-400 mt-1">
              {shift?.averageScore && shift.averageScore >= 85
                ? '⭐ Excellent Customer Empathy'
                : shift?.averageScore
                ? '👍 Consistent Resolution'
                : 'Complete calls to view QA rating'}
            </p>
          </div>
          <div className="text-[11px] text-indigo-400 font-medium">10 Core Telephony Competencies</div>
        </div>

        {/* Metric 3: Total Talk Time */}
        <div className="bg-slate-900/90 border border-slate-800 rounded-2xl p-5 shadow-lg flex flex-col justify-between">
          <div className="flex items-center justify-between text-slate-400 text-xs font-semibold uppercase tracking-wider">
            <span>Shift Talk Time</span>
            <Flame className="w-4 h-4 text-orange-400" />
          </div>
          <div className="my-2">
            <div className="text-3xl font-extrabold text-white">
              {shift?.totalDurationSeconds ? formatTime(shift.totalDurationSeconds) : '00:00:00'}
            </div>
            <p className="text-xs text-slate-400 mt-1">Authoritative phone queue duration</p>
          </div>
          <div className="text-[11px] text-emerald-400 font-medium">Active Speech Practice</div>
        </div>
      </div>

      {/* Main Telephony Terminal Workstation */}
      {terminalState === 'idle' && (
        <div className="bg-slate-900 border border-slate-800 rounded-3xl p-5 sm:p-10 text-center shadow-2xl relative overflow-hidden">
          <div className="absolute inset-0 bg-radial-gradient from-indigo-500/10 via-transparent to-transparent pointer-events-none" />

          {completedCalls >= 15 ? (
            <div className="max-w-xl mx-auto space-y-6">
              <div className="w-20 h-20 mx-auto rounded-full bg-emerald-500/20 border-2 border-emerald-500 flex items-center justify-center text-emerald-400 shadow-[0_0_30px_rgba(16,185,129,0.3)]">
                <CheckCircle2 className="w-10 h-10" />
              </div>
              <div className="space-y-2">
                <h2 className="text-2xl sm:text-3xl font-bold text-white tracking-tight">
                  Your Daily Shift is Complete!
                </h2>
                <p className="text-slate-300 text-sm sm:text-base">
                  Outstanding job, {userName}! You have completed all 15 customer calls for today.
                  Take time to recharge your communication muscles.
                </p>
              </div>

              <div className="bg-slate-950/70 border border-slate-800 rounded-2xl p-5 text-left space-y-3">
                <div className="flex justify-between items-center text-sm">
                  <span className="text-slate-400">Total Calls Handled:</span>
                  <span className="font-bold text-white">15 / 15 Calls</span>
                </div>
                <div className="flex justify-between items-center text-sm">
                  <span className="text-slate-400">Shift Average Score:</span>
                  <span className="font-bold text-emerald-400">
                    {shift?.averageScore ? `${Math.round(shift.averageScore)} / 100` : '--'}
                  </span>
                </div>
                <div className="flex justify-between items-center text-sm">
                  <span className="text-slate-400">Next Shift Unlocks At:</span>
                  <span className="font-mono text-amber-300 font-bold">Midnight ({formatTime(secondsUntilReset)})</span>
                </div>
              </div>

              {shift?.recentCalls && shift.recentCalls.length > 0 && (
                <button
                  onClick={() => setShowShiftDetails(true)}
                  className="px-6 py-3 rounded-xl bg-slate-800 hover:bg-slate-700 text-white font-medium text-sm transition flex items-center gap-2 mx-auto"
                >
                  <BarChart3 className="w-4 h-4 text-indigo-400" />
                  Review Today's {shift.recentCalls.length} Call Records
                </button>
              )}
            </div>
          ) : (
            <div className="max-w-xl mx-auto space-y-6">
              <div className="w-20 h-20 mx-auto rounded-3xl bg-indigo-600/20 border border-indigo-500/40 flex items-center justify-center text-indigo-400 shadow-[0_0_30px_rgba(99,102,241,0.25)]">
                <PhoneCall className="w-10 h-10 animate-bounce" />
              </div>

              <div className="space-y-2">
                <h2 className="text-2xl sm:text-3xl font-bold text-white tracking-tight">
                  Enter Your Customer Service Shift
                </h2>
                <p className="text-slate-300 text-sm sm:text-base">
                  Step into the boots of an international support specialist. Receive unexpected
                  calls from AI callers with real accents, urgent dilemmas, emotional moods, and surprise twists.
                </p>
              </div>

              <div className="grid grid-cols-2 sm:grid-cols-3 gap-3 text-left py-2">
                <div className="bg-slate-950/60 p-3 rounded-xl border border-slate-800/80">
                  <span className="text-[11px] text-slate-400 block">Personality Engine</span>
                  <span className="text-xs font-semibold text-slate-200">12+ Realistic Archetypes</span>
                </div>
                <div className="bg-slate-950/60 p-3 rounded-xl border border-slate-800/80">
                  <span className="text-[11px] text-slate-400 block">Surprise Dynamics</span>
                  <span className="text-xs font-semibold text-slate-200">Phone Takeovers & Drops</span>
                </div>
                <div className="bg-slate-950/60 p-3 rounded-xl border border-slate-800/80 col-span-2 sm:col-span-1">
                  <span className="text-[11px] text-slate-400 block">Authoritative Cap</span>
                  <span className="text-xs font-semibold text-indigo-300">15 Calls / Midnight Reset</span>
                </div>
              </div>

              <div className="pt-2">
                <button
                  onClick={handleStartShiftDuty}
                  className="w-full sm:w-auto px-8 py-4 rounded-2xl bg-gradient-to-r from-emerald-500 via-teal-500 to-indigo-600 hover:from-emerald-400 hover:to-indigo-500 text-white font-bold text-base shadow-[0_10px_25px_rgba(16,185,129,0.3)] transition transform hover:-translate-y-0.5 active:translate-y-0 flex items-center justify-center gap-3 mx-auto"
                >
                  <Phone className="w-5 h-5" />
                  <span>Start Shift &amp; Wait for Incoming Call</span>
                </button>
              </div>

              <p className="text-xs text-slate-500">
                Calls do not count against your 15-call daily limit until they are officially completed and evaluated.
              </p>
            </div>
          )}
        </div>
      )}

      {/* Waiting on Line State */}
      {terminalState === 'waiting' && (
        <div className="bg-slate-900 border border-slate-800 rounded-3xl p-6 sm:p-12 text-center shadow-2xl relative overflow-hidden">
          <div className="max-w-md mx-auto space-y-6">
            <div className="relative w-24 h-24 mx-auto flex items-center justify-center">
              <div className="absolute inset-0 rounded-full bg-indigo-500/20 animate-ping" />
              <div className="relative z-10 w-20 h-20 rounded-full bg-indigo-600 border-2 border-indigo-400 flex items-center justify-center text-white shadow-xl">
                <Headphones className="w-9 h-9 animate-pulse" />
              </div>
            </div>
            <div>
              <h3 className="text-xl font-bold text-white tracking-tight">On-Duty: Waiting on Trunk</h3>
              <p className="text-sm text-slate-400 mt-1">
                Listening for incoming customer route... Prepare to de-escalate, listen actively, and resolve.
              </p>
            </div>
            <div className="flex items-center justify-center gap-2 text-xs font-mono text-indigo-400 bg-indigo-950/40 py-2 px-4 rounded-full border border-indigo-800/40 w-fit mx-auto">
              <span className="w-2 h-2 rounded-full bg-emerald-400 animate-pulse" />
              Routing Trunk: TRK-US-INTL-04
            </div>
            <button
              onClick={() => setTerminalState('idle')}
              className="text-xs text-slate-400 hover:text-slate-200 underline pt-2"
            >
              Step Off Duty (Cancel)
            </button>
          </div>
        </div>
      )}

      {/* Ringing Modal (with realistic dual-tone audio) */}
      {terminalState === 'ringing' && currentCustomer && (
        <div className="fixed inset-0 z-50 bg-black/80 backdrop-blur-md flex items-center justify-center p-3 sm:p-4">
          <div className="bg-slate-900 border-2 border-emerald-500/50 rounded-3xl max-w-md w-full max-h-[90dvh] overflow-y-auto p-5 sm:p-8 text-center shadow-[0_0_60px_rgba(16,185,129,0.35)] relative animate-in fade-in zoom-in-95 duration-200">
            {/* Pulsing ring indicator */}
            <div className="absolute -top-12 -right-12 w-36 h-36 bg-emerald-500/10 rounded-full blur-2xl animate-pulse" />

            <div className="relative w-24 h-24 mx-auto mb-6 flex items-center justify-center">
              <div className="absolute inset-0 rounded-full bg-emerald-500/30 animate-ping duration-1000" />
              <div className="relative z-10 w-20 h-20 rounded-full bg-emerald-500 text-slate-950 flex items-center justify-center shadow-lg">
                <PhoneCall className="w-10 h-10 animate-bounce" />
              </div>
            </div>

            <div className="space-y-2 mb-6">
              <div className="inline-block px-3 py-1 rounded-full text-xs font-mono font-bold bg-amber-500/20 text-amber-300 border border-amber-500/30">
                INCOMING CALL • LINE 01
              </div>
              <h3 className="text-2xl font-extrabold text-white tracking-tight">
                {currentCustomer.callerQueueLabel}
              </h3>
              <p className="text-sm font-mono text-slate-300">
                Caller ID: {currentCustomer.callerIdNumber}
              </p>
              <div className="pt-2">
                <span className="text-xs px-2.5 py-1 rounded bg-slate-800 text-slate-300 border border-slate-700">
                  Target CEFR: {currentCustomer.difficulty}
                </span>
              </div>
            </div>

            {/* Answer / Decline controls */}
            <div className="grid grid-cols-2 gap-3 sm:gap-4">
              <button
                onClick={handleDeclineCall}
                className="min-h-[48px] py-3.5 px-4 rounded-xl bg-slate-800 hover:bg-rose-950/80 border border-slate-700 hover:border-rose-700 text-slate-300 hover:text-rose-200 font-semibold text-sm transition flex items-center justify-center gap-2"
              >
                <PhoneOff className="w-4 h-4 text-rose-400" />
                Decline
              </button>
              <button
                onClick={handleAnswerCall}
                className="min-h-[48px] py-3.5 px-4 rounded-xl bg-gradient-to-r from-emerald-500 to-teal-500 hover:from-emerald-400 hover:to-teal-400 text-slate-950 font-bold text-sm shadow-[0_0_20px_rgba(16,185,129,0.4)] transition flex items-center justify-center gap-2 transform active:scale-95"
              >
                <Phone className="w-4 h-4" />
                Answer Call
              </button>
            </div>
            <p className="text-[11px] text-slate-400 mt-4">
              Dual-frequency ring tone playing via Web Audio API. Declining does not consume a daily call.
            </p>
          </div>
        </div>
      )}

      {/* Active In-Call Telephony Screen */}
      {terminalState === 'in_call' && currentCustomer && (
        <div className="bg-slate-900 border border-slate-800 rounded-2xl sm:rounded-3xl shadow-2xl overflow-hidden flex flex-col h-[calc(100dvh-11rem)] min-h-[460px] max-h-[760px]">
          {/* Telephony Status Header */}
          <div className="bg-slate-950 border-b border-slate-800 p-3 sm:p-4 sm:px-6 flex flex-wrap items-center justify-between gap-2.5 sm:gap-4">
            <div className="flex items-center gap-2.5 sm:gap-3 min-w-0">
              <div className="w-3 h-3 sm:w-3.5 sm:h-3.5 rounded-full bg-emerald-400 animate-pulse shadow-[0_0_8px_rgba(52,211,153,0.8)] shrink-0" />
              <div className="min-w-0">
                <div className="flex flex-wrap items-center gap-1.5 sm:gap-2">
                  <span className="font-bold text-white text-sm sm:text-lg truncate">{currentCustomer.name}</span>
                  <span className="px-2 py-0.5 rounded text-[11px] sm:text-xs font-semibold bg-indigo-500/20 text-indigo-300 border border-indigo-500/30">
                    {currentCustomer.archetypeLabel}
                  </span>
                </div>
                <div className="text-[11px] sm:text-xs text-slate-400 flex flex-wrap items-center gap-x-2 gap-y-0.5 mt-0.5">
                  <span className="font-mono">{currentCustomer.callerIdNumber}</span>
                  <span>•</span>
                  <span>{currentCustomer.problemCategoryLabel}</span>
                  <span>•</span>
                  <span className="text-amber-400 capitalize">{currentCustomer.emotionalLabel}</span>
                </div>
              </div>
            </div>

            {/* In-Call Duration Clock & Telephony Action Bar */}
            <div className="flex flex-wrap items-center justify-between sm:justify-end gap-2 w-full sm:w-auto sm:ml-auto">
              <div className="flex items-center gap-2">
                <div className="flex items-center gap-1 font-mono text-emerald-400 bg-emerald-950/40 border border-emerald-800/40 px-2.5 py-1.5 rounded-xl text-xs sm:text-sm font-bold">
                  <Clock className="w-3.5 h-3.5 sm:w-4 sm:h-4" />
                  <span>{formatTime(callDurationSeconds)}</span>
                </div>

                {/* Live Audio Status Pill (visible on both mobile and desktop) */}
                <div
                  className={`flex items-center gap-1.5 px-2 py-1 rounded-lg text-[10px] sm:text-[11px] font-semibold border ${
                    voiceMode === 'live'
                      ? 'bg-emerald-500/15 border-emerald-500/40 text-emerald-300'
                      : voiceMode === 'connecting'
                      ? 'bg-amber-500/15 border-amber-500/40 text-amber-300'
                      : 'bg-indigo-500/15 border-indigo-500/40 text-indigo-300'
                  }`}
                >
                  <Radio className={`w-3 h-3 sm:w-3.5 sm:h-3.5 ${isCallerSpeaking || voiceMode === 'connecting' ? 'animate-pulse' : ''}`} />
                  <span>
                    {isCallerSpeaking
                      ? 'Speaking'
                      : voiceMode === 'connecting'
                      ? 'Connecting...'
                      : voiceMode === 'live'
                      ? 'Live Voice'
                      : 'Voice Mode'}
                  </span>
                </div>
              </div>

              <div className="flex items-center gap-1.5 sm:gap-2">
                {/* Mute Mic toggle */}
                <button
                  onClick={handleToggleMute}
                  className={`min-w-[40px] min-h-[40px] p-2.5 rounded-xl border transition flex items-center justify-center ${
                    isMuted
                      ? 'bg-rose-500/20 border-rose-500 text-rose-300'
                      : 'bg-slate-800 border-slate-700 text-slate-300 hover:bg-slate-700'
                  }`}
                  title={isMuted ? 'Unmute Microphone' : 'Mute Microphone'}
                >
                  {isMuted ? <MicOff className="w-4 h-4" /> : <Mic className="w-4 h-4" />}
                </button>

                {/* Speaker toggle */}
                <button
                  onClick={handleToggleSpeaker}
                  className={`min-w-[40px] min-h-[40px] p-2.5 rounded-xl border transition flex items-center justify-center ${
                    !speakerEnabled
                      ? 'bg-amber-500/20 border-amber-500 text-amber-300'
                      : 'bg-slate-800 border-slate-700 text-slate-300 hover:bg-slate-700'
                  }`}
                  title={speakerEnabled ? 'Mute Customer Speaker' : 'Unmute Customer Speaker'}
                >
                  {speakerEnabled ? <Volume2 className="w-4 h-4" /> : <VolumeX className="w-4 h-4" />}
                </button>

                {/* End Call Button */}
                <button
                  onClick={() => setShowEndConfirm(true)}
                  className="min-h-[40px] px-3 sm:px-4 py-2 rounded-xl bg-rose-600 hover:bg-rose-500 text-white font-bold text-xs sm:text-sm flex items-center gap-1.5 shadow-[0_0_12px_rgba(244,63,94,0.3)] transition"
                >
                  <PhoneOff className="w-4 h-4" />
                  <span>End<span className="hidden sm:inline"> &amp; Wrap Up</span></span>
                </button>
              </div>
            </div>
          </div>

          {/* Hidden Constraint / Customer Assist HUD Bar */}
          <div className="bg-indigo-950/40 border-b border-indigo-900/30 px-3 sm:px-6 py-2 flex items-center justify-between gap-2 text-[11px] sm:text-xs">
            <div className="flex items-center gap-2 text-indigo-300 min-w-0 flex-1">
              <Sparkles className="w-3.5 h-3.5 sm:w-4 sm:h-4 text-amber-400 shrink-0" />
              <span className="font-semibold text-slate-300 shrink-0 hidden sm:inline">Customer Guidance:</span>
              <span className="truncate">{currentCustomer.customerHiddenConstraint}</span>
            </div>
            <button
              onClick={() => setShowAssistTips(!showAssistTips)}
              className="text-indigo-400 hover:text-indigo-200 underline shrink-0 ml-4"
            >
              {showAssistTips ? 'Hide Tips' : 'Show Tips'}
            </button>
          </div>

          {showAssistTips && (
            <div className="bg-slate-950/60 border-b border-slate-800/80 px-6 py-2 grid grid-cols-1 sm:grid-cols-2 gap-2 text-[11px] text-slate-400">
              <div className="flex items-center gap-1.5">
                <CheckCircle2 className="w-3.5 h-3.5 text-emerald-400 shrink-0" />
                <span>De-escalate: {currentCustomer.deescalationTriggers[0] || 'Validate frustration promptly'}</span>
              </div>
              <div className="flex items-center gap-1.5">
                <AlertTriangle className="w-3.5 h-3.5 text-amber-400 shrink-0" />
                <span>Avoid: {currentCustomer.escalationTriggers[0] || 'Interrupting or reading policy scripts'}</span>
              </div>
            </div>
          )}

          {voiceNotice && (
            <div className="bg-amber-950/50 border-b border-amber-900/40 px-6 py-2 flex items-center justify-between gap-3 text-[11px] text-amber-200">
              <span>{voiceNotice}</span>
              {voiceMode === 'tts' && (
                <button
                  onClick={() => void startLiveCallVoice(currentCustomer)}
                  className="underline text-amber-300 hover:text-amber-100 shrink-0"
                >
                  Retry Mic
                </button>
              )}
            </div>
          )}

          {/* Live Transcript Stream */}
          <div className="flex-1 p-3 sm:p-6 overflow-y-auto space-y-3 sm:space-y-4 bg-slate-900/50">
            {messages.length === 0 && !liveCustomerDraft && !liveAgentDraft && (
              <div className="flex items-center justify-center gap-2 text-xs text-slate-400 py-10">
                <RefreshCw className="w-4 h-4 animate-spin text-emerald-400" />
                <span>
                  {voiceMode === 'connecting'
                    ? `Connecting voice line to ${currentCustomer.name}...`
                    : `${currentCustomer.name} is joining the line...`}
                </span>
              </div>
            )}

            {messages.map((msg) => {
              const isAgent = msg.speaker === 'agent';
              const isTakeover = msg.speaker === 'takeover';
              const isThisPlaying = playingMsgId === msg.id;

              return (
                <div
                  key={msg.id}
                  className={`flex flex-col ${isAgent ? 'items-end' : 'items-start'} max-w-[90%] sm:max-w-2xl ${
                    isAgent ? 'ml-auto' : 'mr-auto'
                  }`}
                >
                  <div className="flex items-center gap-2 mb-1 text-[11px] text-slate-400">
                    <span className="font-semibold">
                      {isAgent
                        ? `Agent (${userName})`
                        : isTakeover
                        ? `⚡ ${currentCustomer.secondSpeaker?.name || 'Second Speaker'} [Takeover]`
                        : `${currentCustomer.name} [Customer]`}
                    </span>
                    <span>{msg.time}</span>
                    {!isAgent && (
                      <button
                        type="button"
                        onClick={() =>
                          void playCallerTts(msg.text, currentCustomer, {
                            msgId: msg.id,
                            voice: msg.voice,
                            isTakeover,
                            force: true,
                          })
                        }
                        className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-slate-800 hover:bg-slate-700 text-slate-300 transition"
                        title="Play or replay caller voice"
                      >
                        <RotateCcw className={`w-3 h-3 ${isThisPlaying ? 'animate-spin text-emerald-400' : ''}`} />
                        <span>{isThisPlaying ? 'Playing' : 'Play'}</span>
                      </button>
                    )}
                  </div>

                  <div
                    className={`px-4 py-3 rounded-2xl text-sm leading-relaxed ${
                      isAgent
                        ? 'bg-indigo-600 text-white rounded-br-none shadow-md'
                        : isTakeover
                        ? 'bg-amber-950/80 border-2 border-amber-500/60 text-amber-100 rounded-bl-none shadow-lg'
                        : 'bg-slate-800 border border-slate-700 text-slate-200 rounded-bl-none shadow-md'
                    }`}
                  >
                    {msg.text}
                  </div>
                </div>
              );
            })}

            {liveAgentDraft && (
              <div className="flex flex-col items-end max-w-2xl ml-auto opacity-80">
                <div className="text-[11px] text-indigo-300 mb-1">Agent (speaking...)</div>
                <div className="px-4 py-2.5 rounded-2xl rounded-br-none text-sm bg-indigo-600/60 border border-indigo-400/40 text-white">
                  {liveAgentDraft}
                </div>
              </div>
            )}

            {liveCustomerDraft && (
              <div className="flex flex-col items-start max-w-2xl mr-auto">
                <div className="text-[11px] text-emerald-400 mb-1 flex items-center gap-1.5">
                  <Volume2 className="w-3.5 h-3.5 animate-pulse" />
                  <span>{currentCustomer.name} (speaking live...)</span>
                </div>
                <div className="px-4 py-2.5 rounded-2xl rounded-bl-none text-sm bg-slate-800/80 border border-emerald-500/40 text-slate-100">
                  {liveCustomerDraft}
                </div>
              </div>
            )}

            {(isSubmittingTurn || isLoadingAudio) && (
              <div className="flex items-center gap-2 text-xs text-slate-400 italic py-2">
                <RefreshCw className="w-3.5 h-3.5 animate-spin text-indigo-400" />
                <span>
                  {isLoadingAudio
                    ? `Loading ${currentCustomer.name}'s voice...`
                    : `${currentCustomer.name} is speaking...`}
                </span>
              </div>
            )}
            <div ref={transcriptEndRef} />
          </div>

          {/* Agent Utterance Input Bar */}
          <form
            onSubmit={handleSendTurn}
            className="p-2.5 sm:p-4 bg-slate-950 border-t border-slate-800 flex items-center gap-2 sm:gap-3"
          >
            <div className="relative flex-1 min-w-0">
              <input
                type="text"
                value={agentInput}
                onChange={(e) => setAgentInput(e.target.value)}
                placeholder="Type your response..."
                disabled={isSubmittingTurn}
                className="w-full bg-slate-900 border border-slate-700 focus:border-indigo-500 rounded-xl px-3.5 sm:px-4 py-2.5 sm:py-3 text-base sm:text-sm text-white placeholder-slate-500 focus:outline-none transition"
              />
            </div>
            <button
              type="submit"
              disabled={isSubmittingTurn || !agentInput.trim()}
              className="min-h-[44px] px-4 sm:px-5 py-2.5 sm:py-3 rounded-xl bg-indigo-600 hover:bg-indigo-500 disabled:opacity-50 text-white font-semibold text-sm transition flex items-center gap-1.5 sm:gap-2 shrink-0"
            >
              <span className="hidden sm:inline">Send</span>
              <Send className="w-4 h-4" />
            </button>
          </form>
        </div>
      )}

      {/* End Call Confirmation Modal */}
      {showEndConfirm && (
        <div className="fixed inset-0 z-50 bg-black/70 backdrop-blur-sm flex items-center justify-center p-4">
          <div className="bg-slate-900 border border-slate-800 rounded-2xl max-w-md w-full p-6 text-center space-y-4 shadow-2xl">
            <div className="w-12 h-12 rounded-full bg-rose-500/20 text-rose-400 flex items-center justify-center mx-auto">
              <PhoneOff className="w-6 h-6" />
            </div>
            <h3 className="text-lg font-bold text-white">Wrap Up &amp; Complete Call?</h3>
            <p className="text-xs text-slate-300">
              Ending this call will trigger your authoritative 10-competency QA quality evaluation and consume 1 of your 15 daily shift calls.
            </p>
            <div className="grid grid-cols-2 gap-3 pt-2">
              <button
                onClick={() => setShowEndConfirm(false)}
                className="py-2.5 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-300 text-xs font-semibold"
              >
                Continue Call
              </button>
              <button
                onClick={handleWrapUpCall}
                className="py-2.5 rounded-xl bg-rose-600 hover:bg-rose-500 text-white text-xs font-bold"
              >
                Yes, Wrap Up &amp; Grade
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Evaluating Call Loader */}
      {terminalState === 'evaluating' && (
        <div className="bg-slate-900 border border-slate-800 rounded-3xl p-6 sm:p-12 text-center shadow-2xl space-y-5 sm:space-y-6">
          <div className="relative w-16 h-16 sm:w-20 sm:h-20 mx-auto flex items-center justify-center">
            <RefreshCw className="w-10 h-10 sm:w-12 sm:h-12 text-indigo-400 animate-spin" />
          </div>
          <div>
            <h3 className="text-lg sm:text-xl font-bold text-white tracking-tight">
              Generating Authoritative Call Evaluation...
            </h3>
            <p className="text-xs sm:text-sm text-slate-400 mt-1 max-w-md mx-auto">
              Analyzing your call handling efficiency, empathy, grammar accuracy, de-escalation, and professional vocabulary across 10 QA criteria.
            </p>
          </div>
        </div>
      )}

      {/* End-of-Call Evaluation & Scorecard Modal */}
      {terminalState === 'review' && evaluation && (
        <div className="bg-slate-900 border border-slate-800 rounded-3xl p-4 sm:p-8 shadow-2xl space-y-5 sm:space-y-6 animate-in fade-in">
          {/* Review Header */}
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 border-b border-slate-800 pb-5">
            <div>
              <div className="flex items-center gap-2">
                <span className="text-xs font-mono font-bold px-2 py-0.5 rounded bg-emerald-500/20 text-emerald-300 border border-emerald-500/30">
                  CALL QUALITY EVALUATION
                </span>
                <span className="text-xs text-slate-400">
                  {completedCalls} / 15 Calls Completed
                </span>
              </div>
              <h2 className="text-2xl font-extrabold text-white mt-1">
                Call Completed: {currentCustomer?.name} ({currentCustomer?.archetypeLabel})
              </h2>
              <p className="text-xs text-slate-400 mt-0.5">
                Call Outcome:{' '}
                <span className="font-semibold text-emerald-400 capitalize">
                  {(evaluation.customerOutcome || 'deescalated_cooperative').replace(/_/g, ' ')}
                </span>
              </p>
            </div>

            {/* Overall Score Badge */}
            <div className="flex items-center gap-4 bg-slate-950 px-5 py-3 rounded-2xl border border-slate-800">
              <div className="text-right">
                <span className="text-xs text-slate-400 block">Overall QA Score</span>
                <span className="text-2xl font-black text-white">{evaluation.overallScore} / 100</span>
              </div>
              <div className="w-12 h-12 rounded-xl bg-indigo-600/30 border border-indigo-500/40 flex items-center justify-center text-indigo-300 font-bold text-lg">
                {evaluation.cefrLevel}
              </div>
            </div>
          </div>

          {/* Performance Summary */}
          <div className="bg-slate-950/70 border border-slate-800 rounded-2xl p-5 text-sm text-slate-300 leading-relaxed">
            <span className="font-bold text-white block mb-1 text-xs uppercase tracking-wider">
              Supervisor QA Feedback
            </span>
            {evaluation.summary}
          </div>

          {/* 10 Competencies Grid */}
          <div>
            <h4 className="text-xs font-bold uppercase tracking-wider text-slate-400 mb-3">
              10 Telephony Competencies Breakdown
            </h4>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              {Object.entries(evaluation.metrics || {}).map(([key, score]) => (
                <div
                  key={key}
                  className="bg-slate-950/60 border border-slate-800/80 rounded-xl p-3 flex flex-col justify-between"
                >
                  <div className="flex justify-between items-center mb-1.5">
                    <span className="text-xs font-semibold text-slate-200 capitalize">
                      {key.replace(/([A-Z])/g, ' $1').trim()}
                    </span>
                    <span
                      className={`text-xs font-mono font-bold ${
                        score >= 85
                          ? 'text-emerald-400'
                          : score >= 70
                          ? 'text-indigo-300'
                          : 'text-amber-400'
                      }`}
                    >
                      {score} / 100
                    </span>
                  </div>
                  <div className="w-full h-1.5 bg-slate-800 rounded-full overflow-hidden">
                    <div
                      className="h-full bg-indigo-500 rounded-full"
                      style={{ width: `${score}%` }}
                    />
                  </div>
                </div>
              ))}
            </div>
          </div>

          {/* Mistakes & Recommended Upgrades */}
          {(evaluation.mistakesAndCorrections || []).length > 0 && (
            <div>
              <h4 className="text-xs font-bold uppercase tracking-wider text-slate-400 mb-3">
                Key Corrections &amp; Professional Upgrades
              </h4>
              <div className="space-y-2">
                {(evaluation.mistakesAndCorrections || []).map((item, idx) => (
                  <div
                    key={idx}
                    className="bg-slate-950/70 border border-slate-800 rounded-xl p-3 text-xs space-y-1.5"
                  >
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 pt-1">
                      <div className="text-rose-300 bg-rose-950/30 p-2 rounded border border-rose-900/40">
                        <span className="text-[10px] text-slate-400 block font-semibold">What was said:</span>
                        "{item.originalPhrase}"
                      </div>
                      <div className="text-emerald-300 bg-emerald-950/30 p-2 rounded border border-emerald-900/40">
                        <span className="text-[10px] text-slate-400 block font-semibold">Customer-Service Upgrade:</span>
                        "{item.betterAlternative}"
                      </div>
                    </div>
                    <p className="text-slate-400 text-[11px] pt-0.5">{item.why}</p>
                  </div>
                ))}
              </div>
            </div>
          )}

          {/* Action Buttons: Download PDF Scorecard & Next Call */}
          <div className="flex flex-col sm:flex-row items-center justify-between gap-4 pt-4 border-t border-slate-800">
            <button
              onClick={handleDownloadScorecard}
              className="w-full sm:w-auto px-5 py-3 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-200 font-semibold text-xs sm:text-sm flex items-center justify-center gap-2 transition"
            >
              <Download className="w-4 h-4 text-indigo-400" />
              <span>Download Official PDF Scorecard</span>
            </button>

            <button
              onClick={handleDismissReview}
              className="w-full sm:w-auto px-6 py-3 rounded-xl bg-indigo-600 hover:bg-indigo-500 text-white font-bold text-xs sm:text-sm shadow-lg transition flex items-center justify-center gap-2"
            >
              <span>{completedCalls >= 15 ? 'View Shift Summary' : 'Ready for Next Call'}</span>
              <ChevronRight className="w-4 h-4" />
            </button>
          </div>
        </div>
      )}

      {/* Review All Today's Call Records Drawer/Modal */}
      {showShiftDetails && shift?.recentCalls && (
        <div className="fixed inset-0 z-50 bg-black/75 backdrop-blur-sm flex items-center justify-center p-3 sm:p-4">
          <div className="bg-slate-900 border border-slate-800 rounded-3xl max-w-2xl w-full p-4 sm:p-6 space-y-4 max-h-[88dvh] overflow-y-auto shadow-2xl">
            <div className="flex items-center justify-between border-b border-slate-800 pb-3">
              <h3 className="text-base sm:text-lg font-bold text-white">Today's Shift Call Log</h3>
              <button
                onClick={() => setShowShiftDetails(false)}
                className="text-slate-400 hover:text-white text-xs px-3 py-1.5 bg-slate-800 rounded-lg"
              >
                Close
              </button>
            </div>

            <div className="space-y-2">
              {shift.recentCalls.map((call, idx) => (
                <div
                  key={call.id}
                  className="bg-slate-950 p-3 sm:p-3.5 rounded-xl border border-slate-800/80 flex flex-wrap items-center justify-between gap-2 text-xs"
                >
                  <div className="min-w-0">
                    <div className="flex flex-wrap items-center gap-1.5 sm:gap-2">
                      <span className="font-mono text-slate-400">#{idx + 1}</span>
                      <span className="font-bold text-white">{call.customer.name}</span>
                      <span className="px-1.5 py-0.5 rounded bg-slate-800 text-slate-300 text-[10px]">
                        {call.customer.archetypeLabel}
                      </span>
                    </div>
                    <span className="text-slate-400 text-[11px]">{call.customer.problemCategoryLabel}</span>
                  </div>
                  <div className="text-right">
                    <span className="font-mono font-bold text-emerald-400 block">
                      {call.evaluation?.overallScore ? `${call.evaluation.overallScore} / 100` : '--'}
                    </span>
                    <span className="text-[10px] text-slate-500 font-mono">
                      {formatTime(call.durationSeconds)}
                    </span>
                  </div>
                </div>
              ))}
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
