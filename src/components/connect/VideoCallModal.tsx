import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  BarChart2,
  Captions,
  Check,
  Columns,
  Copy,
  Hand,
  LayoutGrid,
  Lock,
  Maximize2,
  MessageSquare,
  Mic,
  MicOff,
  Minimize2,
  Monitor,
  MonitorOff,
  PhoneOff,
  Settings2,
  ShieldCheck,
  Smile,
  Sparkles,
  UserSquare2,
  Users,
  Video,
  VideoOff,
  VolumeX,
  Wifi,
  X,
} from 'lucide-react';
import { useAuth } from '../AuthContext';
import { useConnect } from './ConnectContext';
import {
  CallParticipantTile,
  checkScreenShareSupport,
  FluentraCallEngine,
  InCallChatMessage,
  MediaDeviceOption,
  ScreenShareState,
} from '../../lib/livekitCallClient';
import {
  fetchBreakoutRoomToken,
  generateConsentedAiCallReport,
  moderateCall,
  respondToCall,
  updateCallAiConsent,
} from '../../lib/connectService';
import type { CallPostReport, ZoomViewMode } from '../../types/connect';
import { PreJoinLobby } from './meeting/PreJoinLobby';
import { ZoomStage } from './meeting/ZoomStage';
import { ZoomSideDrawer, type ZoomSidePanelTab } from './meeting/ZoomSideDrawer';

const REACTION_EMOJIS = ['👍', '👏', '❤️', '🎉', '🔥', '🤔', '💡', '✅'] as const;

interface SpeechRecognitionAlternativeLike {
  transcript?: string;
}
interface SpeechRecognitionResultLike {
  isFinal: boolean;
  0?: SpeechRecognitionAlternativeLike;
}
interface SpeechRecognitionEventLike {
  resultIndex: number;
  results: ArrayLike<SpeechRecognitionResultLike>;
}
interface SpeechRecognitionLike {
  continuous: boolean;
  interimResults: boolean;
  lang: string;
  onresult: ((ev: SpeechRecognitionEventLike) => void) | null;
  onerror: (() => void) | null;
  onend: (() => void) | null;
  start: () => void;
  stop: () => void;
}

export function VideoCallModal() {
  const { user, profile } = useAuth();
  const {
    activeCall,
    outgoingCall,
    closeActiveCall,
    myPublicProfile,
    raisedHandsByCall,
    aiConsentSignals,
    sendRaiseHandSignal,
    sendAiConsentSignal,
    callHistory,
    roomSnapshot,
    roomEntryStatus,
    roomRejectionReason,
    liveCaptions,
    floatingReactions,
    forceMuteEvent,
    breakoutBroadcast,
    joinMeetingRoomControl,
    sendWaitingDecision,
    sendHostRoomSettings,
    sendHostMute,
    sendBreakoutManage,
    sendBreakoutMove,
    sendLiveCaption,
    sendRoomReaction,
    sendRoomPoll,
  } = useConnect();

  const engineRef = useRef<FluentraCallEngine | null>(null);
  const rootRef = useRef<HTMLDivElement | null>(null);
  const screenStageRef = useRef<HTMLDivElement | null>(null);
  const speechRecRef = useRef<SpeechRecognitionLike | null>(null);

  const [inMeeting, setInMeeting] = useState(false);
  const [preJoinMicOn, setPreJoinMicOn] = useState(true);
  const [preJoinCamOn, setPreJoinCamOn] = useState(true);
  const [noiseSuppression, setNoiseSuppression] = useState(true);
  const [hostWaitingRoomPref, setHostWaitingRoomPref] = useState(false);

  const [connState, setConnState] = useState<
    'connecting' | 'connected' | 'reconnecting' | 'disconnected' | 'failed'
  >('connecting');
  const [statusNote, setStatusNote] = useState('');
  const [tiles, setTiles] = useState<CallParticipantTile[]>([]);
  const [chatMessages, setChatMessages] = useState<InCallChatMessage[]>([]);
  const [chatInput, setChatInput] = useState('');
  const [micOn, setMicOn] = useState(true);
  const [camOn, setCamOn] = useState(true);
  const [screenState, setScreenState] = useState<ScreenShareState>('idle');
  const [screenStateNote, setScreenStateNote] = useState('');
  const screenSupport = useMemo(() => checkScreenShareSupport(), []);
  const screenOn = screenState === 'sharing';
  const [handRaised, setHandRaised] = useState(false);
  const [audioConnected, setAudioConnected] = useState(true);
  const [virtualBgBlurred, setVirtualBgBlurred] = useState(false);
  const [sidePanel, setSidePanel] = useState<ZoomSidePanelTab>('none');
  const [viewMode, setViewMode] = useState<ZoomViewMode>('gallery');
  const [pinnedUid, setPinnedUid] = useState<string | null>(null);
  const [showDevices, setShowDevices] = useState(false);
  const [showReactionsBar, setShowReactionsBar] = useState(false);
  const [showMeetingInfo, setShowMeetingInfo] = useState(false);
  const [devices, setDevices] = useState<MediaDeviceOption[]>([]);
  const [selectedAudioIn, setSelectedAudioIn] = useState('');
  const [selectedVideoIn, setSelectedVideoIn] = useState('');
  const [selectedAudioOut, setSelectedAudioOut] = useState('');
  const [isFullscreen, setIsFullscreen] = useState(false);
  const [copiedInvite, setCopiedInvite] = useState(false);
  const [elapsedSec, setElapsedSec] = useState(0);
  const [errorBanner, setErrorBanner] = useState('');

  // Live Captions & Transcript
  const [captionsOn, setCaptionsOn] = useState(false);
  const [interimCaption, setInterimCaption] = useState('');
  const [showLocalBroadcastBanner, setShowLocalBroadcastBanner] = useState(true);

  // Breakout Sub-Room Tracking
  const [activeBreakoutId, setActiveBreakoutId] = useState<string | null>(null);
  const [switchingBreakout, setSwitchingBreakout] = useState(false);

  // Optional consent-gated AI Coach companion state
  const [myAiConsent, setMyAiConsent] = useState(false);
  const [transcriptLines, setTranscriptLines] = useState<string[]>([]);
  const [manualNote, setManualNote] = useState('');
  const [generatingReport, setGeneratingReport] = useState(false);
  const [postReport, setPostReport] = useState<CallPostReport | null>(null);

  const SpeechRecognitionCtor = useMemo(() => {
    if (typeof window === 'undefined') return null;
    const w = window as unknown as {
      SpeechRecognition?: new () => SpeechRecognitionLike;
      webkitSpeechRecognition?: new () => SpeechRecognitionLike;
    };
    return w.SpeechRecognition || w.webkitSpeechRecognition || null;
  }, []);

  const currentSessionDoc = useMemo(
    () => callHistory.find((c) => c.id === activeCall?.sessionId),
    [callHistory, activeCall?.sessionId]
  );

  const otherParticipantIds = useMemo(() => {
    const invited = currentSessionDoc?.invitedParticipantIds || [];
    const tileUids = tiles.filter((t) => !t.isLocal).map((t) => t.identity);
    const joinedUids = roomSnapshot?.joinedUids || [];
    return Array.from(new Set([...invited, ...tileUids, ...joinedUids])).filter((id) => id !== user?.uid);
  }, [currentSessionDoc, tiles, roomSnapshot?.joinedUids, user?.uid]);

  // Reset per-session Zoom state cleanly on call launch
  useEffect(() => {
    if (!activeCall || !user) {
      setInMeeting(false);
      return;
    }
    const skipPreJoin = activeCall.mode === 'direct' || outgoingCall?.sessionId === activeCall.sessionId;
    setElapsedSec(0);
    setChatMessages([]);
    setPostReport(null);
    setMyAiConsent(false);
    setTranscriptLines([]);
    setPinnedUid(null);
    setViewMode('gallery');
    setSidePanel(activeCall.isAiLearningRoom ? 'ai' : 'none');
    setActiveBreakoutId(null);
    setCaptionsOn(Boolean(activeCall.isAiLearningRoom));
    setInterimCaption('');
    setPreJoinMicOn(true);
    setPreJoinCamOn(activeCall.callType === 'video');
    setMicOn(true);
    setCamOn(activeCall.callType === 'video');
    setHostWaitingRoomPref(Boolean(activeCall.waitingRoomEnabled));
    setScreenState(screenSupport.supported ? 'idle' : 'unsupported');
    setScreenStateNote(screenSupport.supported ? '' : screenSupport.reason || '');
    setHandRaised(false);
    setErrorBanner('');

    if (skipPreJoin) {
      joinMeetingRoomControl(activeCall.sessionId, {
        waitingRoomEnabled: activeCall.waitingRoomEnabled,
        hostUid: activeCall.hostId || (activeCall.isHost ? user.uid : undefined),
      });
      setInMeeting(true);
    } else {
      setInMeeting(false);
    }
  }, [activeCall?.sessionId]);

  // Connect WebRTC / LiveKit media once user enters the room AND is admitted (not held in waiting room)
  useEffect(() => {
    if (!activeCall || !user || !inMeeting) return;
    if (roomEntryStatus === 'waiting' || roomEntryStatus === 'rejected') return;

    const localDisplayName = myPublicProfile?.displayName || profile?.displayName || 'Learner';
    const engine = new FluentraCallEngine({
      onStateChange: (st, note) => {
        setConnState(st);
        if (note) setStatusNote(note);
      },
      onTilesChange: setTiles,
      onChatMessage: (msg) => setChatMessages((prev) => [...prev.slice(-79), msg]),
      onError: (msg) => setErrorBanner(msg),
      onScreenShareStateChange: (st, detail) => {
        setScreenState(st);
        setScreenStateNote(detail || '');
      },
    });
    engineRef.current = engine;

    setMicOn(preJoinMicOn);
    setCamOn(activeCall.callType === 'video' && preJoinCamOn);

    void engine
      .connect({
        livekitConfigured: activeCall.livekitConfigured,
        livekitUrl: activeCall.livekitUrl,
        livekitToken: activeCall.livekitToken,
        roomName: activeCall.roomName,
        callType: activeCall.callType,
        localUid: user.uid,
        localName: localDisplayName,
        initialMicMuted: !preJoinMicOn,
        initialCamMuted: activeCall.callType === 'audio' || !preJoinCamOn,
      })
      .then(async () => {
        const list = await engine.listMediaDevices();
        setDevices(list);
        if (selectedAudioIn) await engine.switchDevice('audioinput', selectedAudioIn).catch(() => null);
        if (selectedVideoIn) await engine.switchDevice('videoinput', selectedVideoIn).catch(() => null);
        await engine.setAudioProcessing({ noiseSuppression, echoCancellation: true });
      })
      .catch((err) => {
        setErrorBanner(err instanceof Error ? err.message : 'Unable to connect media devices.');
      });

    return () => {
      void engine.disconnect();
      engineRef.current = null;
    };
  }, [activeCall?.sessionId, inMeeting, roomEntryStatus === 'waiting', roomEntryStatus === 'rejected']);

  // Host Force-Mute Enforcement
  useEffect(() => {
    if (forceMuteEvent.count === 0 || !engineRef.current) return;
    void engineRef.current.setMicMuted(true).then(() => {
      setMicOn(false);
      setErrorBanner(`${forceMuteEvent.by} muted your microphone.`);
    });
  }, [forceMuteEvent.count]);

  // Increment call duration only while media connection is active
  useEffect(() => {
    if (!inMeeting || connState !== 'connected') return;
    const timer = window.setInterval(() => {
      setElapsedSec((prev) => prev + 1);
    }, 1000);
    return () => window.clearInterval(timer);
  }, [inMeeting, connState]);

  // Reveal broadcast banner whenever a fresh host broadcast arrives
  useEffect(() => {
    if (breakoutBroadcast) setShowLocalBroadcastBanner(true);
  }, [breakoutBroadcast?.ts]);

  // Live Closed Captions (SpeechRecognition -> WebSocket relay)
  useEffect(() => {
    if (!inMeeting || !captionsOn || !micOn || !SpeechRecognitionCtor || !activeCall) {
      if (speechRecRef.current) {
        try {
          speechRecRef.current.stop();
        } catch {
          // ignore
        }
        speechRecRef.current = null;
      }
      setInterimCaption('');
      return;
    }

    let disposed = false;
    const rec = new SpeechRecognitionCtor();
    rec.continuous = true;
    rec.interimResults = true;
    rec.lang = 'en-US';

    rec.onresult = (ev) => {
      if (disposed) return;
      let interim = '';
      for (let i = ev.resultIndex; i < ev.results.length; i += 1) {
        const res = ev.results[i];
        const transcript = (res[0]?.transcript || '').trim();
        if (!transcript) continue;
        if (res.isFinal) {
          sendLiveCaption(activeCall.sessionId, transcript, true);
          setInterimCaption('');
        } else {
          interim += `${transcript} `;
        }
      }
      if (interim.trim()) setInterimCaption(interim.trim());
    };

    rec.onerror = () => {
      // silently tolerate transient SpeechRecognition mic interruptions
    };

    rec.onend = () => {
      if (!disposed && captionsOn && micOn) {
        try {
          rec.start();
        } catch {
          // ignore restart collision
        }
      }
    };

    speechRecRef.current = rec;
    try {
      rec.start();
    } catch {
      // ignore start failures when SpeechRecognition isn't ready
    }

    return () => {
      disposed = true;
      setInterimCaption('');
      try {
        rec.stop();
      } catch {
        // ignore
      }
      speechRecRef.current = null;
    };
  }, [inMeeting, captionsOn, micOn, SpeechRecognitionCtor, activeCall?.sessionId, sendLiveCaption]);

  // Auto-return to Main Room if Host closes Breakout Rooms while inside one
  const handleSwitchBreakout = useCallback(
    async (targetBreakoutId: string | null) => {
      if (!activeCall || !engineRef.current || switchingBreakout) return;
      setSwitchingBreakout(true);
      try {
        sendBreakoutMove(activeCall.sessionId, targetBreakoutId);
        const tokenInfo = await fetchBreakoutRoomToken({
          sessionId: activeCall.sessionId,
          breakoutId: targetBreakoutId,
          displayName: myPublicProfile?.displayName || profile?.displayName || 'Learner',
        });
        await engineRef.current.switchRoomMedia({
          livekitConfigured: tokenInfo.livekitConfigured,
          livekitUrl: tokenInfo.livekitUrl,
          livekitToken: tokenInfo.livekitToken,
          roomName: tokenInfo.roomName,
        });
        setActiveBreakoutId(targetBreakoutId);
      } catch (err) {
        setErrorBanner(err instanceof Error ? err.message : 'Unable to switch rooms right now.');
      } finally {
        setSwitchingBreakout(false);
      }
    },
    [activeCall, switchingBreakout, sendBreakoutMove, myPublicProfile, profile]
  );

  useEffect(() => {
    if (activeBreakoutId && roomSnapshot && !roomSnapshot.breakoutActive) {
      void handleSwitchBreakout(null);
    }
  }, [activeBreakoutId, roomSnapshot?.breakoutActive, handleSwitchBreakout]);

  // Zoom Keyboard Shortcuts (Alt+A Mute, Alt+V Cam, Alt+H Raise Hand)
  useEffect(() => {
    if (!inMeeting) return;
    const onKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      if (target && (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.tagName === 'SELECT')) {
        return;
      }
      if (e.altKey && e.key.toLowerCase() === 'a') {
        e.preventDefault();
        if (engineRef.current) {
          void engineRef.current.toggleMic().then(setMicOn);
        }
      } else if (e.altKey && e.key.toLowerCase() === 'v') {
        e.preventDefault();
        if (engineRef.current) {
          void engineRef.current.toggleCamera().then(setCamOn);
        }
      } else if (e.altKey && e.key.toLowerCase() === 'h' && activeCall) {
        e.preventDefault();
        setHandRaised((prev) => {
          const next = !prev;
          sendRaiseHandSignal(activeCall.sessionId, otherParticipantIds, next);
          return next;
        });
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [inMeeting, activeCall, otherParticipantIds, sendRaiseHandSignal]);

  if (!activeCall || !user) return null;

  const userDisplayName = myPublicProfile?.displayName || profile?.displayName || 'Learner';
  const userRoleLabel = profile?.role === 'teacher' ? 'Teacher' : profile?.role === 'admin' ? 'Admin' : 'Student';

  const handleLobbyJoin = () => {
    joinMeetingRoomControl(activeCall.sessionId, {
      waitingRoomEnabled: activeCall.isHost ? hostWaitingRoomPref : activeCall.waitingRoomEnabled,
      hostUid: activeCall.hostId || (activeCall.isHost ? user.uid : undefined),
    });
    setInMeeting(true);
  };

  const handleLeave = async () => {
    await respondToCall({
      sessionId: activeCall.sessionId,
      action: 'leave',
      displayName: profile?.displayName,
    });
    closeActiveCall();
  };

  if (!inMeeting || roomEntryStatus === 'waiting' || roomEntryStatus === 'rejected') {
    return (
      <PreJoinLobby
        activeCall={activeCall}
        userName={userDisplayName}
        userRoleLabel={userRoleLabel}
        entryStatus={!inMeeting ? 'idle' : roomEntryStatus}
        rejectionReason={roomRejectionReason}
        initialMicOn={preJoinMicOn}
        initialCamOn={preJoinCamOn}
        noiseSuppression={noiseSuppression}
        waitingRoomForHost={hostWaitingRoomPref}
        onChangeMicOn={setPreJoinMicOn}
        onChangeCamOn={setPreJoinCamOn}
        onChangeNoiseSuppression={setNoiseSuppression}
        onChangeWaitingRoomForHost={setHostWaitingRoomPref}
        selectedAudioIn={selectedAudioIn}
        selectedVideoIn={selectedVideoIn}
        onChangeAudioIn={setSelectedAudioIn}
        onChangeVideoIn={setSelectedVideoIn}
        onJoinNow={handleLobbyJoin}
        onCancel={() => void handleLeave()}
      />
    );
  }

  const formatDuration = (sec: number) => {
    const mins = Math.floor(sec / 60);
    const rem = sec % 60;
    return `${String(mins).padStart(2, '0')}:${String(rem).padStart(2, '0')}`;
  };

  const localQuality = tiles.find((t) => t.isLocal)?.quality || 'good';
  const callHands = raisedHandsByCall[activeCall.sessionId] || {};
  const remoteConsentMap = {
    ...(currentSessionDoc?.aiConsentByUid || {}),
    ...(aiConsentSignals[activeCall.sessionId] || {}),
    [user.uid]: myAiConsent,
  };
  const allActiveConsented =
    myAiConsent &&
    tiles.every((t) => t.isLocal || remoteConsentMap[t.identity] === true || t.identity === 'remote_peer');

  const handleToggleMic = async () => {
    if (!engineRef.current) return;
    const enabled = await engineRef.current.toggleMic();
    setMicOn(enabled);
  };

  const handleToggleCam = async () => {
    if (!engineRef.current) return;
    const enabled = await engineRef.current.toggleCamera();
    setCamOn(enabled);
  };

  const handleToggleScreen = async () => {
    if (!engineRef.current) return;
    if (screenState === 'sharing') {
      await engineRef.current.stopScreenShare();
    } else {
      setErrorBanner('');
      const started = await engineRef.current.startScreenShare();
      if (!started && screenSupport.inIframe) {
        setErrorBanner((prev) =>
          prev || 'Screen sharing is restricted inside embedded preview frames. Open Fluentra in a standalone tab to share your screen.'
        );
      }
    }
  };

  const handleScreenStageFullscreen = async () => {
    try {
      if (!document.fullscreenElement && screenStageRef.current) {
        await screenStageRef.current.requestFullscreen();
      } else if (document.fullscreenElement) {
        await document.exitFullscreen();
      }
    } catch {
      // ignore
    }
  };

  const handleToggleHand = () => {
    const next = !handRaised;
    setHandRaised(next);
    sendRaiseHandSignal(activeCall.sessionId, otherParticipantIds, next);
  };

  const handleSendChatText = async (textToSend: string) => {
    const clean = textToSend.trim();
    if (!clean || !engineRef.current) return;
    await engineRef.current.sendChatMessage(clean);
    setChatMessages((prev) => [
      ...prev.slice(-79),
      {
        id: `me_${Date.now()}`,
        senderId: user.uid,
        senderName: userDisplayName,
        text: clean,
        ts: Date.now(),
      },
    ]);
  };

  const handleCopyInvite = () => {
    const inviteCode = activeCall.inviteCode || currentSessionDoc?.inviteCode || activeCall.sessionId;
    const url = `${window.location.origin}/?connectInvite=${encodeURIComponent(inviteCode)}`;
    void navigator.clipboard.writeText(`${url} (Meeting ID: ${inviteCode})`);
    setCopiedInvite(true);
    setTimeout(() => setCopiedInvite(false), 2000);
  };

  const handleToggleFullscreen = async () => {
    try {
      if (!document.fullscreenElement && rootRef.current) {
        await rootRef.current.requestFullscreen();
        setIsFullscreen(true);
      } else if (document.fullscreenElement) {
        await document.exitFullscreen();
        setIsFullscreen(false);
      }
    } catch {
      // ignore
    }
  };

  const handleEndAll = async () => {
    try {
      await moderateCall({ sessionId: activeCall.sessionId, action: 'end_all' });
    } catch {
      // fallback
    }
    closeActiveCall();
  };

  const handleRemoveParticipant = async (targetUid: string) => {
    try {
      await moderateCall({
        sessionId: activeCall.sessionId,
        action: 'remove_participant',
        targetUid,
      });
    } catch (err) {
      setErrorBanner(err instanceof Error ? err.message : 'Unable to remove participant.');
    }
  };

  const handleConsentToggle = async (checked: boolean) => {
    setMyAiConsent(checked);
    sendAiConsentSignal(activeCall.sessionId, otherParticipantIds, checked);
    await updateCallAiConsent(activeCall.sessionId, user.uid, checked);
  };

  const handleImportCaptionsToAi = () => {
    const lines = liveCaptions.map((c) => `${c.displayName}: ${c.text}`);
    if (lines.length === 0) return;
    setTranscriptLines((prev) => Array.from(new Set([...prev, ...lines])).slice(-60));
    setSidePanel('ai');
  };

  const handleGenerateAiReport = async () => {
    const combinedTranscript = [
      ...transcriptLines,
      ...liveCaptions.map((c) => `${c.displayName}: ${c.text}`),
      ...chatMessages.map((m) => `${m.senderName}: ${m.text}`),
    ]
      .join('\n')
      .trim();
    if (combinedTranscript.length < 15) {
      setErrorBanner('Enable Live Captions (CC), add conversation notes, or send in-call chat messages before generating an AI report.');
      return;
    }
    setGeneratingReport(true);
    setErrorBanner('');
    try {
      const consentedIds = Object.entries(remoteConsentMap)
        .filter(([, ok]) => ok)
        .map(([id]) => id);
      const report = await generateConsentedAiCallReport({
        sessionId: activeCall.sessionId,
        recordingConsent: true,
        consentedParticipantIds: consentedIds.length > 0 ? consentedIds : [user.uid],
        transcript: combinedTranscript,
        cefrLevel: profile?.cefrLevel,
        topic: activeCall.topic,
      });
      setPostReport(report);
    } catch (err) {
      setErrorBanner(err instanceof Error ? err.message : 'AI report unavailable.');
    } finally {
      setGeneratingReport(false);
    }
  };

  const isHost = activeCall.isHost || roomSnapshot?.hostUid === user.uid;
  const waitingCount = roomSnapshot?.waitingUsers?.length || 0;
  const activeBreakoutName =
    activeBreakoutId
      ? roomSnapshot?.breakoutRooms.find((b) => b.id === activeBreakoutId)?.name || 'Breakout'
      : null;

  return (
    <div
      ref={rootRef}
      className="fixed inset-0 z-50 bg-[#050814] text-white flex flex-col"
      role="dialog"
      aria-label="Fluentra Zoom Meeting"
    >
      {/* Top Zoom Header */}
      <header className="h-14 px-3 sm:px-5 border-b border-slate-800/80 bg-[#080d20]/95 flex items-center justify-between gap-2 shrink-0 relative">
        <div className="flex items-center gap-2.5 min-w-0">
          <button
            type="button"
            onClick={() => setShowMeetingInfo((s) => !s)}
            className="min-w-[34px] min-h-[34px] rounded-lg bg-emerald-500/15 hover:bg-emerald-500/25 border border-emerald-500/35 flex items-center justify-center text-emerald-300 shrink-0"
            aria-label="Meeting security & invite details"
            title="Meeting info"
          >
            {roomSnapshot?.locked ? <Lock className="w-4 h-4 text-amber-300" /> : <ShieldCheck className="w-4 h-4" />}
          </button>

          <div className="min-w-0">
            <div className="flex items-center gap-2 text-sm font-semibold truncate">
              <span className="truncate">{activeCall.topic || 'Fluentra HD Meeting'}</span>
              <span className="text-slate-500 font-normal hidden sm:inline">·</span>
              <span className="text-xs font-mono text-slate-300 tabular-nums shrink-0">
                {connState === 'connected'
                  ? formatDuration(elapsedSec)
                  : connState === 'reconnecting'
                    ? 'Reconnecting...'
                    : connState === 'failed'
                      ? 'Failed'
                      : 'Connecting...'}
              </span>
            </div>
            <p className="text-[11px] text-slate-400 truncate">
              {statusNote || (activeCall.livekitConfigured ? 'LiveKit Multi-Party SFU' : 'Encrypted WebRTC Engine')}
              {myAiConsent ? ' · AI Opted In' : ''}
            </p>
          </div>
        </div>

        {/* Meeting Security & Invite Popover */}
        {showMeetingInfo && (
          <div className="absolute top-16 left-3 sm:left-5 w-80 rounded-2xl bg-[#0b1026] border border-slate-700 p-4 shadow-2xl z-30 space-y-2.5 text-xs">
            <div className="flex items-center justify-between">
              <span className="font-semibold text-white">Fluentra Engine Session</span>
              <button type="button" onClick={() => setShowMeetingInfo(false)} className="text-slate-400 hover:text-white">
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="space-y-1 text-slate-300">
              <p>Meeting ID: <span className="font-mono text-white">{activeCall.inviteCode || activeCall.sessionId}</span></p>
              <p>Host: <span className="text-white">{isHost ? `${userDisplayName} (You)` : 'Room Host'}</span></p>
              <p>Encryption: <span className="text-emerald-300">DTLS-SRTP Media Transport</span></p>
              <p>Shortcuts: <span className="text-slate-400">Alt+A Mute · Alt+V Video · Alt+H Hand</span></p>
            </div>
            <button
              type="button"
              onClick={handleCopyInvite}
              className="w-full min-h-[36px] rounded-xl bg-violet-600 hover:bg-violet-500 text-white font-semibold flex items-center justify-center gap-1.5"
            >
              {copiedInvite ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
              {copiedInvite ? 'Copied Invite Link' : 'Copy Invite Link'}
            </button>
          </div>
        )}

        <div className="flex items-center gap-2 shrink-0">
          {/* View Mode Toggle: Speaker / Gallery */}
          <div className="flex items-center rounded-lg bg-[#060918] border border-slate-800 p-0.5">
            <button
              type="button"
              onClick={() => setViewMode('speaker')}
              className={`min-h-[32px] px-2.5 rounded-md text-xs font-medium flex items-center gap-1.5 whitespace-nowrap transition ${
                viewMode === 'speaker' ? 'bg-violet-600 text-white' : 'text-slate-400 hover:text-white'
              }`}
              title="Speaker View"
            >
              <UserSquare2 className="w-3.5 h-3.5" />
              <span className="hidden md:inline">Speaker</span>
            </button>
            <button
              type="button"
              onClick={() => setViewMode('gallery')}
              className={`min-h-[32px] px-2.5 rounded-md text-xs font-medium flex items-center gap-1.5 whitespace-nowrap transition ${
                viewMode === 'gallery' ? 'bg-violet-600 text-white' : 'text-slate-400 hover:text-white'
              }`}
              title="Gallery View"
            >
              <LayoutGrid className="w-3.5 h-3.5" />
              <span className="hidden md:inline">Gallery</span>
            </button>
          </div>

          <span className="hidden sm:inline-flex items-center gap-1.5 text-xs text-slate-300 px-2.5 py-1.5 rounded-lg bg-white/5 border border-slate-800">
            <Wifi
              className={`w-3.5 h-3.5 ${
                localQuality === 'excellent'
                  ? 'text-emerald-400'
                  : localQuality === 'good'
                    ? 'text-sky-400'
                    : 'text-amber-400'
              }`}
            />
            {localQuality === 'excellent' ? 'HD' : localQuality === 'good' ? 'Good' : 'Low BW'}
          </span>

          <button
            type="button"
            onClick={handleCopyInvite}
            className="min-h-[36px] px-3 rounded-lg bg-white/5 hover:bg-white/10 border border-slate-700/80 text-xs font-medium flex items-center gap-1.5 whitespace-nowrap"
          >
            {copiedInvite ? <Check className="w-3.5 h-3.5 text-emerald-400" /> : <Copy className="w-3.5 h-3.5" />}
            <span className="hidden sm:inline">{copiedInvite ? 'Copied' : 'Invite'}</span>
          </button>

          <button
            type="button"
            onClick={handleToggleFullscreen}
            className="min-w-[36px] min-h-[36px] rounded-lg bg-white/5 hover:bg-white/10 border border-slate-700/80 flex items-center justify-center text-slate-300"
            aria-label="Toggle fullscreen"
          >
            {isFullscreen ? <Minimize2 className="w-4 h-4" /> : <Maximize2 className="w-4 h-4" />}
          </button>
        </div>
      </header>

      {/* Error / Host Waiting Room Quick Notice */}
      {isHost && waitingCount > 0 && sidePanel !== 'participants' && (
        <div className="bg-amber-500/15 border-b border-amber-500/35 px-4 py-1.5 text-xs text-amber-100 flex items-center justify-between gap-2">
          <span>
            <strong className="font-mono tabular-nums">{waitingCount}</strong> participant(s) waiting in the lobby
          </span>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => sendWaitingDecision(activeCall.sessionId, 'admit_all')}
              className="px-2.5 py-1 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white font-semibold"
            >
              Admit All
            </button>
            <button
              type="button"
              onClick={() => setSidePanel('participants')}
              className="px-2.5 py-1 rounded-lg bg-white/10 hover:bg-white/15 text-white font-medium"
            >
              View Queue
            </button>
          </div>
        </div>
      )}

      {errorBanner && (
        <div className="bg-amber-500/15 border-b border-amber-500/30 px-4 py-2 text-xs text-amber-200 flex flex-wrap items-center justify-between gap-2">
          <span>{errorBanner}</span>
          <div className="flex items-center gap-2 shrink-0">
            {screenSupport.inIframe &&
              /embedded|frame|standalone|permissions policy|restricted|screen sharing/i.test(errorBanner) && (
                <a
                  href={typeof window !== 'undefined' ? window.location.href : '#'}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="px-2.5 py-1 rounded-lg bg-amber-500 hover:bg-amber-400 text-slate-950 font-semibold whitespace-nowrap"
                >
                  Open in New Tab
                </a>
              )}
            <button type="button" onClick={() => setErrorBanner('')} className="text-amber-300 hover:text-white">
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>
      )}

      {/* Main Zoom Stage + Side Drawer */}
      <div className="flex-1 min-h-0 flex overflow-hidden">
        <ZoomStage
          tiles={tiles}
          callType={activeCall.callType}
          viewMode={viewMode}
          pinnedUid={pinnedUid}
          spotlightUid={roomSnapshot?.spotlightUid || null}
          hostUid={activeCall.hostId || roomSnapshot?.hostUid || ''}
          handRaisedLocal={handRaised}
          raisedHandsRemote={callHands}
          roleByUid={roomSnapshot?.roleByUid || {}}
          captionsOn={captionsOn}
          liveCaptions={liveCaptions}
          interimCaption={interimCaption}
          floatingReactions={floatingReactions}
          activeBreakoutName={activeBreakoutName}
          breakoutBroadcast={showLocalBroadcastBanner ? breakoutBroadcast : null}
          screenStageRef={screenStageRef}
          onTogglePin={(uid) => setPinnedUid((prev) => (prev === uid ? null : uid))}
          onStopScreenShare={() => void handleToggleScreen()}
          onScreenFullscreen={() => void handleScreenStageFullscreen()}
          onLeaveBreakout={() => void handleSwitchBreakout(null)}
          onDismissBroadcast={() => setShowLocalBroadcastBanner(false)}
        />

        <ZoomSideDrawer
          sidePanel={sidePanel}
          onClose={() => setSidePanel('none')}
          activeCall={activeCall}
          currentUid={user.uid}
          userDisplayName={userDisplayName}
          tiles={tiles}
          roomSnapshot={roomSnapshot}
          pinnedUid={pinnedUid}
          onTogglePin={(uid) => setPinnedUid((prev) => (prev === uid ? null : uid))}
          raisedHandsRemote={callHands}
          handRaisedLocal={handRaised}
          roleByUid={roomSnapshot?.roleByUid || {}}
          chatMessages={chatMessages}
          chatInput={chatInput}
          onChangeChatInput={setChatInput}
          onSendChat={() => {
            const val = chatInput;
            setChatInput('');
            void handleSendChatText(val);
          }}
          onSendQuickPhrase={(phrase) => void handleSendChatText(phrase)}
          onWaitingDecision={(decision, uid) => sendWaitingDecision(activeCall.sessionId, decision, uid)}
          onHostRoomSettings={(patch) => sendHostRoomSettings(activeCall.sessionId, patch)}
          onHostMute={(opts) => sendHostMute(activeCall.sessionId, opts)}
          onRemoveParticipant={(uid) => void handleRemoveParticipant(uid)}
          activeBreakoutId={activeBreakoutId}
          onSwitchBreakout={(bid) => void handleSwitchBreakout(bid)}
          onBreakoutManage={(payload) => sendBreakoutManage(activeCall.sessionId, payload)}
          captionsSupported={Boolean(SpeechRecognitionCtor)}
          captionsOn={captionsOn}
          onToggleCaptions={() => setCaptionsOn((c) => !c)}
          liveCaptions={liveCaptions}
          onPollAction={(payload) => sendRoomPoll(activeCall.sessionId, payload)}
          myAiConsent={myAiConsent}
          allActiveConsented={allActiveConsented}
          onToggleConsent={(chk) => void handleConsentToggle(chk)}
          transcriptLines={transcriptLines}
          manualNote={manualNote}
          onChangeManualNote={setManualNote}
          onAddManualNote={() => {
            if (!manualNote.trim()) return;
            setTranscriptLines((prev) => [...prev, `${userDisplayName}: ${manualNote.trim()}`]);
            setManualNote('');
          }}
          onImportCaptionsToAi={handleImportCaptionsToAi}
          generatingReport={generatingReport}
          onGenerateAiReport={() => void handleGenerateAiReport()}
          postReport={postReport}
        />
      </div>

      {/* Zoom Bottom Control Bar */}
      <footer className="px-2 sm:px-5 py-2.5 border-t border-slate-800/80 bg-[#080d20]/95 flex flex-wrap items-center justify-center gap-1.5 sm:gap-2 relative shrink-0">
        {/* Popover: Device Selector */}
        {showDevices && (
          <div className="absolute bottom-20 left-1/2 -translate-x-1/2 w-[92vw] max-w-sm rounded-2xl bg-[#0b1026] border border-slate-700 p-4 shadow-2xl space-y-3 z-20">
            <div className="flex items-center justify-between">
              <span className="text-xs font-semibold text-white">Audio & Video Settings</span>
              <button type="button" onClick={() => setShowDevices(false)} className="text-slate-400 hover:text-white">
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="space-y-2 text-xs">
              <label className="block">
                <span className="text-slate-400 block mb-1">Microphone</span>
                <select
                  value={selectedAudioIn}
                  onChange={(e) => {
                    setSelectedAudioIn(e.target.value);
                    void engineRef.current?.switchDevice('audioinput', e.target.value);
                  }}
                  className="w-full bg-[#060918] border border-slate-700 rounded-lg px-2.5 py-2 text-white"
                >
                  {devices
                    .filter((d) => d.kind === 'audioinput')
                    .map((d) => (
                      <option key={d.deviceId} value={d.deviceId}>
                        {d.label}
                      </option>
                    ))}
                </select>
              </label>
              <label className="block">
                <span className="text-slate-400 block mb-1">Camera</span>
                <select
                  value={selectedVideoIn}
                  onChange={(e) => {
                    setSelectedVideoIn(e.target.value);
                    void engineRef.current?.switchDevice('videoinput', e.target.value);
                  }}
                  className="w-full bg-[#060918] border border-slate-700 rounded-lg px-2.5 py-2 text-white"
                >
                  {devices
                    .filter((d) => d.kind === 'videoinput')
                    .map((d) => (
                      <option key={d.deviceId} value={d.deviceId}>
                        {d.label}
                      </option>
                    ))}
                </select>
              </label>
              {devices.some((d) => d.kind === 'audiooutput') && (
                <label className="block">
                  <span className="text-slate-400 block mb-1">Speaker</span>
                  <select
                    value={selectedAudioOut}
                    onChange={(e) => {
                      setSelectedAudioOut(e.target.value);
                      void engineRef.current?.switchDevice('audiooutput', e.target.value);
                    }}
                    className="w-full bg-[#060918] border border-slate-700 rounded-lg px-2.5 py-2 text-white"
                  >
                    {devices
                      .filter((d) => d.kind === 'audiooutput')
                      .map((d) => (
                        <option key={d.deviceId} value={d.deviceId}>
                          {d.label}
                        </option>
                      ))}
                  </select>
                </label>
              )}
              <label className="flex items-center justify-between pt-1 cursor-pointer text-slate-200">
                <span>Noise Suppression</span>
                <input
                  type="checkbox"
                  checked={noiseSuppression}
                  onChange={(e) => {
                    const next = e.target.checked;
                    setNoiseSuppression(next);
                    void engineRef.current?.setAudioProcessing({
                      noiseSuppression: next,
                      echoCancellation: true,
                    });
                  }}
                  className="rounded border-slate-600 bg-slate-900 text-violet-500"
                />
              </label>

              <div className="border-t border-slate-700/80 pt-2.5 mt-2.5 space-y-2">
                <button
                  type="button"
                  onClick={() => {
                    const nextState = !audioConnected;
                    setAudioConnected(nextState);
                    if (!nextState) {
                      setMicOn(false);
                      void engineRef.current?.setMicMuted(true);
                      setErrorBanner('Computer audio disconnected. Click Join Audio to reconnect.');
                    } else {
                      setErrorBanner('');
                    }
                    setShowDevices(false);
                  }}
                  className="w-full min-h-[38px] rounded-lg bg-amber-500/15 hover:bg-amber-500/25 px-3 text-xs font-semibold text-amber-200 flex items-center justify-center gap-1.5 transition"
                >
                  <VolumeX className="w-4 h-4" />
                  <span>{audioConnected ? 'Disconnect Audio' : 'Join Computer Audio'}</span>
                </button>

                <button
                  type="button"
                  onClick={() => {
                    setVirtualBgBlurred((v) => !v);
                    setShowDevices(false);
                  }}
                  className="w-full min-h-[38px] rounded-lg bg-white/5 hover:bg-white/10 px-3 text-xs font-medium text-slate-200 flex items-center justify-between transition"
                >
                  <span>Virtual Background Blur</span>
                  <span className={`h-2 w-2 rounded-full ${virtualBgBlurred ? 'bg-emerald-400' : 'bg-slate-600'}`} />
                </button>
              </div>
            </div>
          </div>
        )}

        {/* Popover: Emoji Reactions */}
        {showReactionsBar && (
          <div className="absolute bottom-20 left-1/2 -translate-x-1/2 rounded-2xl bg-[#0b1026] border border-slate-700 p-2.5 shadow-2xl flex items-center gap-1.5 z-20">
            {REACTION_EMOJIS.map((emoji) => (
              <button
                key={emoji}
                type="button"
                onClick={() => {
                  sendRoomReaction(activeCall.sessionId, emoji);
                  setShowReactionsBar(false);
                }}
                className="w-9 h-9 rounded-xl bg-white/5 hover:bg-white/15 flex items-center justify-center text-lg transition"
              >
                {emoji}
              </button>
            ))}
          </div>
        )}

        <button
          type="button"
          onClick={() => void handleToggleMic()}
          className={`min-h-[42px] px-3 rounded-xl border text-xs font-medium flex items-center gap-1.5 whitespace-nowrap transition ${
            micOn
              ? 'bg-white/10 hover:bg-white/15 border-slate-700 text-white'
              : 'bg-rose-600/90 hover:bg-rose-600 border-rose-500 text-white'
          }`}
        >
          {micOn ? <Mic className="w-4 h-4" /> : <MicOff className="w-4 h-4" />}
          <span className="hidden sm:inline">{micOn ? 'Mute' : 'Unmute'}</span>
        </button>

        <button
          type="button"
          onClick={() => void handleToggleCam()}
          className={`min-h-[42px] px-3 rounded-xl border text-xs font-medium flex items-center gap-1.5 whitespace-nowrap transition ${
            camOn
              ? 'bg-white/10 hover:bg-white/15 border-slate-700 text-white'
              : 'bg-rose-600/90 hover:bg-rose-600 border-rose-500 text-white'
          }`}
        >
          {camOn ? <Video className="w-4 h-4" /> : <VideoOff className="w-4 h-4" />}
          <span className="hidden sm:inline">{camOn ? 'Video' : 'Start Video'}</span>
        </button>

        <button
          type="button"
          disabled={screenState === 'requesting' || screenState === 'selecting'}
          title={screenStateNote || (screenOn ? 'Stop Sharing' : 'Share Screen')}
          onClick={() => void handleToggleScreen()}
          className={`min-h-[42px] px-3 rounded-xl border text-xs font-medium flex items-center gap-1.5 whitespace-nowrap transition disabled:opacity-50 ${
            screenOn
              ? 'bg-emerald-600 hover:bg-emerald-500 border-emerald-500 text-white'
              : 'bg-white/10 hover:bg-white/15 border-slate-700 text-white'
          }`}
        >
          {screenOn ? <MonitorOff className="w-4 h-4" /> : <Monitor className="w-4 h-4" />}
          <span className="hidden md:inline">
            {screenOn ? 'Stop Share' : screenState === 'selecting' ? 'Selecting...' : 'Share Screen'}
          </span>
        </button>

        <button
          type="button"
          onClick={() => setSidePanel((p) => (p === 'participants' ? 'none' : 'participants'))}
          className={`min-h-[42px] px-3 rounded-xl border text-xs font-medium flex items-center gap-1.5 whitespace-nowrap transition relative ${
            sidePanel === 'participants'
              ? 'bg-violet-600 border-violet-500 text-white'
              : 'bg-white/10 hover:bg-white/15 border-slate-700 text-white'
          }`}
        >
          <Users className="w-4 h-4" />
          <span className="hidden md:inline font-mono tabular-nums">People ({tiles.length})</span>
          {isHost && waitingCount > 0 && (
            <span className="px-1.5 py-0.5 rounded-full bg-amber-500 text-slate-950 text-[10px] font-bold font-mono tabular-nums">
              {waitingCount}
            </span>
          )}
        </button>

        <button
          type="button"
          onClick={() => setSidePanel((p) => (p === 'chat' ? 'none' : 'chat'))}
          className={`min-h-[42px] px-3 rounded-xl border text-xs font-medium flex items-center gap-1.5 whitespace-nowrap transition ${
            sidePanel === 'chat'
              ? 'bg-violet-600 border-violet-500 text-white'
              : 'bg-white/10 hover:bg-white/15 border-slate-700 text-white'
          }`}
        >
          <MessageSquare className="w-4 h-4" />
          <span className="hidden lg:inline">Chat</span>
        </button>

        <button
          type="button"
          onClick={() => {
            setCaptionsOn((c) => !c);
          }}
          className={`min-h-[42px] px-3 rounded-xl border text-xs font-medium flex items-center gap-1.5 whitespace-nowrap transition ${
            captionsOn
              ? 'bg-emerald-600 border-emerald-500 text-white'
              : 'bg-white/10 hover:bg-white/15 border-slate-700 text-white'
          }`}
          title="Toggle Live Captions (CC)"
        >
          <Captions className="w-4 h-4" />
          <span className="hidden lg:inline">CC</span>
        </button>

        <button
          type="button"
          onClick={() => setSidePanel((p) => (p === 'breakout' ? 'none' : 'breakout'))}
          className={`min-h-[42px] px-3 rounded-xl border text-xs font-medium flex items-center gap-1.5 whitespace-nowrap transition ${
            sidePanel === 'breakout' || roomSnapshot?.breakoutActive
              ? 'bg-sky-600/80 border-sky-500 text-white'
              : 'bg-white/10 hover:bg-white/15 border-slate-700 text-white'
          }`}
          title="Breakout Rooms"
        >
          <Columns className="w-4 h-4" />
          <span className="hidden xl:inline">Breakout</span>
        </button>

        <button
          type="button"
          onClick={() => setSidePanel((p) => (p === 'polls' ? 'none' : 'polls'))}
          className={`min-h-[42px] px-3 rounded-xl border text-xs font-medium flex items-center gap-1.5 whitespace-nowrap transition ${
            sidePanel === 'polls' || (roomSnapshot?.activePoll && !roomSnapshot.activePoll.closed)
              ? 'bg-violet-600 border-violet-500 text-white'
              : 'bg-white/10 hover:bg-white/15 border-slate-700 text-white'
          }`}
          title="Live Polls"
        >
          <BarChart2 className="w-4 h-4" />
          <span className="hidden xl:inline">Polls</span>
        </button>

        <button
          type="button"
          onClick={() => setShowReactionsBar((r) => !r)}
          className={`min-h-[42px] px-2.5 rounded-xl border text-xs font-medium flex items-center gap-1.5 whitespace-nowrap transition ${
            showReactionsBar
              ? 'bg-violet-600 border-violet-500 text-white'
              : 'bg-white/10 hover:bg-white/15 border-slate-700 text-white'
          }`}
          aria-label="Send reaction"
          title="Reactions"
        >
          <Smile className="w-4 h-4" />
        </button>

        <button
          type="button"
          onClick={handleToggleHand}
          className={`min-h-[42px] px-2.5 rounded-xl border text-xs font-medium flex items-center gap-1.5 whitespace-nowrap transition ${
            handRaised
              ? 'bg-amber-500 border-amber-400 text-slate-950'
              : 'bg-white/10 hover:bg-white/15 border-slate-700 text-white'
          }`}
          aria-label={handRaised ? 'Lower hand' : 'Raise hand'}
          title="Raise / Lower Hand"
        >
          <Hand className="w-4 h-4" />
        </button>

        <button
          type="button"
          onClick={() => setSidePanel((p) => (p === 'captions' ? 'none' : 'captions'))}
          className={`min-h-[42px] px-2.5 rounded-xl border text-xs font-medium flex items-center gap-1.5 whitespace-nowrap transition ${
            sidePanel === 'captions'
              ? 'bg-violet-600 border-violet-500 text-white'
              : 'bg-white/10 hover:bg-white/15 border-slate-700 text-white'
          }`}
          title="Transcript Log"
        >
          <span className="text-[11px] font-semibold">Transcript</span>
        </button>

        <button
          type="button"
          onClick={() => setSidePanel((p) => (p === 'ai' ? 'none' : 'ai'))}
          className={`min-h-[42px] px-3 rounded-xl border text-xs font-medium flex items-center gap-1.5 whitespace-nowrap transition ${
            sidePanel === 'ai'
              ? 'bg-violet-600 border-violet-500 text-white'
              : 'bg-white/10 hover:bg-white/15 border-slate-700 text-white'
          }`}
        >
          <Sparkles className="w-4 h-4" />
          <span className="hidden lg:inline">AI Coach</span>
        </button>

        <button
          type="button"
          onClick={() => setShowDevices((s) => !s)}
          className="min-h-[42px] min-w-[42px] rounded-xl bg-white/10 hover:bg-white/15 border border-slate-700 flex items-center justify-center"
          aria-label="Audio and video settings"
          title="Device settings"
        >
          <Settings2 className="w-4 h-4" />
        </button>

        <button
          type="button"
          onClick={() => void handleLeave()}
          className="min-h-[42px] px-3.5 rounded-xl bg-rose-600 hover:bg-rose-500 text-white text-xs font-semibold flex items-center gap-1.5 whitespace-nowrap"
        >
          <PhoneOff className="w-4 h-4" />
          <span>Leave</span>
        </button>

        {isHost && (
          <button
            type="button"
            onClick={() => void handleEndAll()}
            className="min-h-[42px] px-3 rounded-xl bg-rose-950/90 hover:bg-rose-900 border border-rose-500/50 text-rose-200 text-xs font-semibold whitespace-nowrap"
          >
            End All
          </button>
        )}
      </footer>
    </div>
  );
}
