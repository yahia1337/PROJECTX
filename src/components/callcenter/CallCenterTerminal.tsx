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
} from 'lucide-react';
import { authFetch } from '../../lib/authFetch';
import {
  TelephonyRingtoneEngine,
  type CallCenterCallRecord,
  type CallCenterEvaluation,
  type CallCenterShiftState,
  type CustomerProfile,
} from '../../lib/callCenterEngine';
import { downloadScorecardPdf } from '../../lib/scorecardPdf';
import type { CefrLevel, ScorecardRecord } from '../../types/fluentra';

interface CallCenterTerminalProps {
  userCefrLevel?: CefrLevel;
  userTimezone?: string;
  userName?: string;
  onNavigateTab?: (tab: string) => void;
}

export const CallCenterTerminal: React.FC<CallCenterTerminalProps> = ({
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
  const [messages, setMessages] = useState<Array<{ speaker: 'customer' | 'agent' | 'takeover'; text: string; time: string }>>([]);
  const [agentInput, setAgentInput] = useState('');
  const [isSubmittingTurn, setIsSubmittingTurn] = useState(false);
  const [callDurationSeconds, setCallDurationSeconds] = useState(0);
  const [isMuted, setIsMuted] = useState(false);
  const [speakerEnabled, setSpeakerEnabled] = useState(true);
  const [showEndConfirm, setShowEndConfirm] = useState(false);
  const [showShiftDetails, setShowShiftDetails] = useState(false);
  const [showAssistTips, setShowAssistTips] = useState(true);

  // Timezone & midnight countdown
  const [secondsUntilReset, setSecondsUntilReset] = useState<number>(3600);
  const [detectedTimezone, setDetectedTimezone] = useState<string>(
    userTimezone || Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC'
  );

  // Audio ringtone engine
  const ringtoneEngine = useMemo(() => new TelephonyRingtoneEngine(), []);
  const callTimerRef = useRef<NodeJS.Timeout | null>(null);
  const incomingTimeoutRef = useRef<NodeJS.Timeout | null>(null);
  const transcriptEndRef = useRef<HTMLDivElement | null>(null);

  // Fetch shift state on mount
  const fetchShiftState = async () => {
    try {
      setLoadingShift(true);
      setErrorMsg(null);
      const tz = userTimezone || Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC';
      setDetectedTimezone(tz);

      const res = await authFetch(`/api/call-center/shift-state?timeZone=${encodeURIComponent(tz)}`);
      if (!res.ok) {
        throw new Error('Could not load call center shift status.');
      }
      const data = await res.json();
      if (data.shift) {
        setShift(data.shift);
        setSecondsUntilReset(data.shift.secondsUntilReset ?? 3600);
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
  }, [messages, terminalState]);

  // Handle entering standby & receiving unexpected incoming call
  const handleStartShiftDuty = () => {
    if (!shift) return;
    if (shift.remainingCalls <= 0 || shift.completedCalls >= 15) {
      alert('Your daily limit of 15 calls has already been reached for today! Next shift unlocks at midnight.');
      return;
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
        const data = await res.json();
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

  // Answer incoming call
  const handleAnswerCall = () => {
    ringtoneEngine.stop();
    if (!currentCustomer) return;

    setTerminalState('in_call');
    setCallDurationSeconds(0);
    setMessages([
      {
        speaker: 'customer',
        text: currentCustomer.openingLine,
        time: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
      },
    ]);

    // Start in-call duration counter
    if (callTimerRef.current) clearInterval(callTimerRef.current);
    callTimerRef.current = setInterval(() => {
      setCallDurationSeconds((prev) => prev + 1);
    }, 1000);
  };

  // Decline incoming call (abandon without consuming daily count)
  const handleDeclineCall = async () => {
    ringtoneEngine.stop();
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
      } catch (e) {
        // Non-blocking
      }
    }

    setTerminalState('idle');
    setCurrentCallId(null);
    setCurrentCustomer(null);
  };

  // Submit agent turn
  const handleSendTurn = async (e?: React.FormEvent) => {
    if (e) e.preventDefault();
    if (!agentInput.trim() || isSubmittingTurn || !currentCallId) return;

    const userText = agentInput.trim();
    setAgentInput('');
    setIsSubmittingTurn(true);

    const nowStr = new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
    setMessages((prev) => [...prev, { speaker: 'agent', text: userText, time: nowStr }]);

    try {
      const res = await authFetch('/api/call-center/interact', {
        method: 'POST',
        body: JSON.stringify({
          callId: currentCallId,
          agentUtterance: userText,
          turnDurationSeconds: 6,
        }),
      });

      const data = await res.json();
      if (!res.ok || !data.ok) {
        throw new Error(data.error || 'Customer line dropped.');
      }

      if (data.customerUtterance) {
        const speakerType = data.isTakeoverActive ? 'takeover' : 'customer';
        setMessages((prev) => [
          ...prev,
          {
            speaker: speakerType,
            text: data.customerUtterance,
            time: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
          },
        ]);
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

    if (callTimerRef.current) {
      clearInterval(callTimerRef.current);
      callTimerRef.current = null;
    }

    setTerminalState('evaluating');

    try {
      const res = await authFetch('/api/call-center/complete-call', {
        method: 'POST',
        body: JSON.stringify({
          callId: currentCallId,
          timeZone: detectedTimezone,
        }),
      });

      const data = await res.json();
      if (!res.ok || !data.ok) {
        throw new Error(data.error || 'Failed to complete call quality review.');
      }

      setEvaluation(data.evaluation);
      if (data.shift) {
        setShift(data.shift);
      }
      setTerminalState('review');
    } catch (err: any) {
      setErrorMsg(err.message || 'Evaluation generation encountered an issue.');
      setTerminalState('idle');
    }
  };

  // Download official PDF scorecard from this call
  const handleDownloadScorecard = () => {
    if (!currentCustomer || !evaluation) return;

    const mockScorecardRecord: ScorecardRecord = {
      id: currentCallId || `cc_${Date.now()}`,
      userId: 'student',
      title: `Call Center: ${currentCustomer.archetypeLabel} (${currentCustomer.problemCategoryLabel})`,
      coachId: 'call_center',
      coachName: currentCustomer.name,
      cefrLevel: evaluation.cefrLevelAssessment,
      overallScoreNumeric: evaluation.overallScore,
      pronunciationScore: evaluation.competencies.pronunciationAndClarity.score,
      grammarScore: evaluation.competencies.grammarAccuracy.score,
      vocabularyScore: evaluation.competencies.professionalVocabulary.score,
      fluencyScore: evaluation.competencies.fluencyAndFlow.score,
      comprehensionScore: evaluation.competencies.activeListening.score,
      durationSeconds: callDurationSeconds,
      feedback: evaluation.performanceSummary,
      positives: evaluation.positiveHighlights,
      mistakesAndUpgrades: evaluation.mistakesAndUpgrades.map((m) => ({
        originalText: m.originalUtterance,
        correctedText: m.recommendedUpgrade,
        explanation: `${m.category}: ${m.explanation}`,
      })),
      recommendedTopics: evaluation.professionalPhrasesRecommended.map((p) => p.recommendedPhrase),
      dateIso: new Date().toISOString(),
    };

    downloadScorecardPdf(mockScorecardRecord);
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
    <div className="w-full max-w-7xl mx-auto px-4 py-6 space-y-6">
      {/* Top Banner / Breadcrumb */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 bg-slate-900 border border-slate-800 rounded-2xl p-5 shadow-xl text-white">
        <div className="flex items-center gap-3">
          <div className="p-3 bg-indigo-600/20 border border-indigo-500/30 rounded-xl text-indigo-400">
            <Headphones className="w-6 h-6 animate-pulse" />
          </div>
          <div>
            <div className="flex items-center gap-2">
              <h1 className="text-xl font-bold tracking-tight">FLUENTRA CALL CENTER</h1>
              <span className="px-2.5 py-0.5 rounded-full text-xs font-semibold bg-emerald-500/20 text-emerald-400 border border-emerald-500/30">
                2.0 SIMULATOR
              </span>
            </div>
            <p className="text-sm text-slate-400">Your Daily Customer Service Shift • Real Unexpected Incoming Calls</p>
          </div>
        </div>

        {/* Shift Timer & Timezone Badge */}
        <div className="flex items-center gap-4 text-xs sm:text-sm bg-slate-950/80 px-4 py-2.5 rounded-xl border border-slate-800">
          <div className="flex items-center gap-2 text-slate-300">
            <Clock className="w-4 h-4 text-amber-400" />
            <span>Shift Resets in:</span>
            <span className="font-mono font-bold text-amber-300">{formatTime(secondsUntilReset)}</span>
          </div>
          <span className="text-slate-600">|</span>
          <div className="flex items-center gap-1.5 text-slate-400">
            <Calendar className="w-4 h-4" />
            <span className="truncate max-w-[140px] font-mono">{detectedTimezone}</span>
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

          <div className="flex items-baseline gap-2 mb-3">
            <span className="text-3xl font-extrabold text-white tracking-tight">{completedCalls}</span>
            <span className="text-lg text-slate-400 font-medium">/ 15 Calls Completed</span>
            <span className="ml-auto text-sm font-semibold text-emerald-400">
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
              {shift?.totalTalkTimeSeconds ? formatTime(shift.totalTalkTimeSeconds) : '00:00:00'}
            </div>
            <p className="text-xs text-slate-400 mt-1">Authoritative phone queue duration</p>
          </div>
          <div className="text-[11px] text-emerald-400 font-medium">Active Speech Practice</div>
        </div>
      </div>

      {/* Main Telephony Terminal Workstation */}
      {terminalState === 'idle' && (
        <div className="bg-slate-900 border border-slate-800 rounded-3xl p-8 sm:p-12 text-center shadow-2xl relative overflow-hidden">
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

              {shift?.calls && shift.calls.length > 0 && (
                <button
                  onClick={() => setShowShiftDetails(true)}
                  className="px-6 py-3 rounded-xl bg-slate-800 hover:bg-slate-700 text-white font-medium text-sm transition flex items-center gap-2 mx-auto"
                >
                  <BarChart3 className="w-4 h-4 text-indigo-400" />
                  Review Today's 15 Call Records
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
        <div className="bg-slate-900 border border-slate-800 rounded-3xl p-12 text-center shadow-2xl relative overflow-hidden">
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
        <div className="fixed inset-0 z-50 bg-black/80 backdrop-blur-md flex items-center justify-center p-4">
          <div className="bg-slate-900 border-2 border-emerald-500/50 rounded-3xl max-w-md w-full p-6 sm:p-8 text-center shadow-[0_0_60px_rgba(16,185,129,0.35)] relative overflow-hidden animate-in fade-in zoom-in-95 duration-200">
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
            <div className="grid grid-cols-2 gap-4">
              <button
                onClick={handleDeclineCall}
                className="py-3.5 px-4 rounded-xl bg-slate-800 hover:bg-rose-950/80 border border-slate-700 hover:border-rose-700 text-slate-300 hover:text-rose-200 font-semibold text-sm transition flex items-center justify-center gap-2"
              >
                <PhoneOff className="w-4 h-4 text-rose-400" />
                Decline
              </button>
              <button
                onClick={handleAnswerCall}
                className="py-3.5 px-4 rounded-xl bg-gradient-to-r from-emerald-500 to-teal-500 hover:from-emerald-400 hover:to-teal-400 text-slate-950 font-bold text-sm shadow-[0_0_20px_rgba(16,185,129,0.4)] transition flex items-center justify-center gap-2 transform active:scale-95"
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
        <div className="bg-slate-900 border border-slate-800 rounded-3xl shadow-2xl overflow-hidden flex flex-col h-[750px]">
          {/* Telephony Status Header */}
          <div className="bg-slate-950 border-b border-slate-800 p-4 sm:px-6 flex flex-wrap items-center justify-between gap-4">
            <div className="flex items-center gap-3">
              <div className="w-3.5 h-3.5 rounded-full bg-emerald-400 animate-pulse shadow-[0_0_8px_rgba(52,211,153,0.8)]" />
              <div>
                <div className="flex items-center gap-2">
                  <span className="font-bold text-white text-base sm:text-lg">{currentCustomer.name}</span>
                  <span className="px-2 py-0.5 rounded text-xs font-semibold bg-indigo-500/20 text-indigo-300 border border-indigo-500/30">
                    {currentCustomer.archetypeLabel}
                  </span>
                </div>
                <div className="text-xs text-slate-400 flex items-center gap-2 mt-0.5">
                  <span className="font-mono">{currentCustomer.callerIdNumber}</span>
                  <span>•</span>
                  <span>{currentCustomer.problemCategoryLabel}</span>
                  <span>•</span>
                  <span className="text-amber-400 capitalize">{currentCustomer.emotionalLabel}</span>
                </div>
              </div>
            </div>

            {/* In-Call Duration Clock & Telephony Action Bar */}
            <div className="flex items-center gap-3 ml-auto">
              <div className="flex items-center gap-1.5 font-mono text-emerald-400 bg-emerald-950/40 border border-emerald-800/40 px-3 py-1.5 rounded-xl text-sm font-bold">
                <Clock className="w-4 h-4" />
                <span>{formatTime(callDurationSeconds)}</span>
              </div>

              {/* Mute Mic toggle */}
              <button
                onClick={() => setIsMuted(!isMuted)}
                className={`p-2.5 rounded-xl border transition ${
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
                onClick={() => setSpeakerEnabled(!speakerEnabled)}
                className={`p-2.5 rounded-xl border transition ${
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
                className="px-4 py-2 rounded-xl bg-rose-600 hover:bg-rose-500 text-white font-bold text-xs sm:text-sm flex items-center gap-1.5 shadow-[0_0_12px_rgba(244,63,94,0.3)] transition"
              >
                <PhoneOff className="w-4 h-4" />
                <span>End &amp; Wrap Up</span>
              </button>
            </div>
          </div>

          {/* Hidden Constraint / Customer Assist HUD Bar */}
          <div className="bg-indigo-950/40 border-b border-indigo-900/30 px-6 py-2.5 flex items-center justify-between text-xs">
            <div className="flex items-center gap-2 text-indigo-300 truncate">
              <Sparkles className="w-4 h-4 text-amber-400 shrink-0" />
              <span className="font-semibold text-slate-300">Customer Guidance:</span>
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

          {/* Live Transcript Stream */}
          <div className="flex-1 p-6 overflow-y-auto space-y-4 bg-slate-900/50">
            {messages.map((msg, idx) => {
              const isAgent = msg.speaker === 'agent';
              const isTakeover = msg.speaker === 'takeover';

              return (
                <div
                  key={idx}
                  className={`flex flex-col ${isAgent ? 'items-end' : 'items-start'} max-w-2xl ${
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
            {isSubmittingTurn && (
              <div className="flex items-center gap-2 text-xs text-slate-400 italic py-2">
                <RefreshCw className="w-3.5 h-3.5 animate-spin text-indigo-400" />
                <span>{currentCustomer.name} is speaking...</span>
              </div>
            )}
            <div ref={transcriptEndRef} />
          </div>

          {/* Agent Utterance Input Bar */}
          <form
            onSubmit={handleSendTurn}
            className="p-4 bg-slate-950 border-t border-slate-800 flex items-center gap-3"
          >
            <div className="relative flex-1">
              <input
                type="text"
                value={agentInput}
                onChange={(e) => setAgentInput(e.target.value)}
                placeholder="Speak or type your customer service response..."
                disabled={isSubmittingTurn}
                className="w-full bg-slate-900 border border-slate-700 focus:border-indigo-500 rounded-xl px-4 py-3 text-sm text-white placeholder-slate-500 focus:outline-none transition"
              />
            </div>
            <button
              type="submit"
              disabled={isSubmittingTurn || !agentInput.trim()}
              className="px-5 py-3 rounded-xl bg-indigo-600 hover:bg-indigo-500 disabled:opacity-50 text-white font-semibold text-sm transition flex items-center gap-2 shrink-0"
            >
              <span>Send</span>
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
        <div className="bg-slate-900 border border-slate-800 rounded-3xl p-12 text-center shadow-2xl space-y-6">
          <div className="relative w-20 h-20 mx-auto flex items-center justify-center">
            <RefreshCw className="w-12 h-12 text-indigo-400 animate-spin" />
          </div>
          <div>
            <h3 className="text-xl font-bold text-white tracking-tight">
              Generating Authoritative Call Evaluation...
            </h3>
            <p className="text-sm text-slate-400 mt-1 max-w-md mx-auto">
              Analyzing your call handling efficiency, empathy, grammar accuracy, de-escalation, and professional vocabulary across 10 QA criteria.
            </p>
          </div>
        </div>
      )}

      {/* End-of-Call Evaluation & Scorecard Modal */}
      {terminalState === 'review' && evaluation && (
        <div className="bg-slate-900 border border-slate-800 rounded-3xl p-6 sm:p-8 shadow-2xl space-y-6 animate-in fade-in">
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
                Call Outcome: <span className="font-semibold text-emerald-400 capitalize">{evaluation.customerOutcome.replace('_', ' ')}</span>
              </p>
            </div>

            {/* Overall Score Badge */}
            <div className="flex items-center gap-4 bg-slate-950 px-5 py-3 rounded-2xl border border-slate-800">
              <div className="text-right">
                <span className="text-xs text-slate-400 block">Overall QA Score</span>
                <span className="text-2xl font-black text-white">{evaluation.overallScore} / 100</span>
              </div>
              <div className="w-12 h-12 rounded-xl bg-indigo-600/30 border border-indigo-500/40 flex items-center justify-center text-indigo-300 font-bold text-lg">
                {evaluation.cefrLevelAssessment}
              </div>
            </div>
          </div>

          {/* Performance Summary */}
          <div className="bg-slate-950/70 border border-slate-800 rounded-2xl p-5 text-sm text-slate-300 leading-relaxed">
            <span className="font-bold text-white block mb-1 text-xs uppercase tracking-wider">
              Supervisor QA Feedback
            </span>
            {evaluation.performanceSummary}
          </div>

          {/* 10 Competencies Grid */}
          <div>
            <h4 className="text-xs font-bold uppercase tracking-wider text-slate-400 mb-3">
              10 Telephony Competencies Breakdown
            </h4>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              {Object.entries(evaluation.competencies).map(([key, comp]) => (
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
                        comp.score >= 85
                          ? 'text-emerald-400'
                          : comp.score >= 70
                          ? 'text-indigo-300'
                          : 'text-amber-400'
                      }`}
                    >
                      {comp.score} / 100
                    </span>
                  </div>
                  <div className="w-full h-1.5 bg-slate-800 rounded-full overflow-hidden mb-2">
                    <div
                      className="h-full bg-indigo-500 rounded-full"
                      style={{ width: `${comp.score}%` }}
                    />
                  </div>
                  <p className="text-[11px] text-slate-400 line-clamp-2">{comp.feedback}</p>
                </div>
              ))}
            </div>
          </div>

          {/* Mistakes & Recommended Upgrades */}
          {evaluation.mistakesAndUpgrades.length > 0 && (
            <div>
              <h4 className="text-xs font-bold uppercase tracking-wider text-slate-400 mb-3">
                Key Corrections &amp; Professional Upgrades
              </h4>
              <div className="space-y-2">
                {evaluation.mistakesAndUpgrades.map((item, idx) => (
                  <div
                    key={idx}
                    className="bg-slate-950/70 border border-slate-800 rounded-xl p-3 text-xs space-y-1.5"
                  >
                    <div className="flex items-center gap-2">
                      <span className="px-1.5 py-0.5 rounded text-[10px] uppercase font-bold bg-amber-500/20 text-amber-300 border border-amber-500/30">
                        {item.category}
                      </span>
                    </div>
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 pt-1">
                      <div className="text-rose-300 bg-rose-950/30 p-2 rounded border border-rose-900/40">
                        <span className="text-[10px] text-slate-400 block font-semibold">What was said:</span>
                        "{item.originalUtterance}"
                      </div>
                      <div className="text-emerald-300 bg-emerald-950/30 p-2 rounded border border-emerald-900/40">
                        <span className="text-[10px] text-slate-400 block font-semibold">Customer-Service Upgrade:</span>
                        "{item.recommendedUpgrade}"
                      </div>
                    </div>
                    <p className="text-slate-400 text-[11px] pt-0.5">{item.explanation}</p>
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
      {showShiftDetails && shift?.calls && (
        <div className="fixed inset-0 z-50 bg-black/75 backdrop-blur-sm flex items-center justify-center p-4">
          <div className="bg-slate-900 border border-slate-800 rounded-3xl max-w-2xl w-full p-6 space-y-4 max-h-[85vh] overflow-y-auto shadow-2xl">
            <div className="flex items-center justify-between border-b border-slate-800 pb-3">
              <h3 className="text-lg font-bold text-white">Today's Shift Call Log</h3>
              <button
                onClick={() => setShowShiftDetails(false)}
                className="text-slate-400 hover:text-white text-xs px-3 py-1 bg-slate-800 rounded-lg"
              >
                Close
              </button>
            </div>

            <div className="space-y-2">
              {shift.calls.map((call, idx) => (
                <div
                  key={call.callId}
                  className="bg-slate-950 p-3.5 rounded-xl border border-slate-800/80 flex items-center justify-between text-xs"
                >
                  <div>
                    <div className="flex items-center gap-2">
                      <span className="font-mono text-slate-400">#{idx + 1}</span>
                      <span className="font-bold text-white">{call.customerName}</span>
                      <span className="px-1.5 py-0.5 rounded bg-slate-800 text-slate-300 text-[10px]">
                        {call.archetype}
                      </span>
                    </div>
                    <span className="text-slate-400 text-[11px]">{call.problemCategory}</span>
                  </div>
                  <div className="text-right">
                    <span className="font-mono font-bold text-emerald-400 block">
                      {call.score ? `${call.score} / 100` : '--'}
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
