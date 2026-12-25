import { useEffect, useMemo, useRef, useState } from 'react';
import {
  Check,
  Copy,
  Hand,
  Maximize2,
  MessageSquare,
  Mic,
  MicOff,
  Minimize2,
  Monitor,
  MonitorOff,
  PhoneOff,
  Send,
  Settings2,
  ShieldAlert,
  Sparkles,
  UserMinus,
  Users,
  Video,
  VideoOff,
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
  generateConsentedAiCallReport,
  moderateCall,
  respondToCall,
  updateCallAiConsent,
} from '../../lib/connectService';
import type { CallPostReport } from '../../types/connect';

function VideoElementMount({
  element,
  className,
}: {
  element: HTMLVideoElement | null;
  className?: string;
}) {
  const containerRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    const container = containerRef.current;
    if (!container || !element) return;
    container.innerHTML = '';
    element.className = className || 'w-full h-full object-cover';
    element.autoplay = true;
    element.playsInline = true;
    container.appendChild(element);
    void element.play().catch(() => null);
    return () => {
      if (element.parentElement === container) {
        container.removeChild(element);
      }
    };
  }, [element, className]);

  return <div ref={containerRef} className="w-full h-full" />;
}

export function VideoCallModal() {
  const { user, profile } = useAuth();
  const {
    activeCall,
    closeActiveCall,
    myPublicProfile,
    raisedHandsByCall,
    aiConsentSignals,
    sendRaiseHandSignal,
    sendAiConsentSignal,
    callHistory,
  } = useConnect();

  const engineRef = useRef<FluentraCallEngine | null>(null);
  const rootRef = useRef<HTMLDivElement | null>(null);
  const screenStageRef = useRef<HTMLDivElement | null>(null);

  const [connState, setConnState] = useState<
    'connecting' | 'connected' | 'reconnecting' | 'disconnected' | 'failed'
  >('connecting');
  const [statusNote, setStatusNote] = useState('');
  const [tiles, setTiles] = useState<CallParticipantTile[]>([]);
  const [chatMessages, setChatMessages] = useState<InCallChatMessage[]>([]);
  const [chatInput, setChatInput] = useState('');
  const [micOn, setMicOn] = useState(true);
  const [camOn, setCamOn] = useState(activeCall?.callType === 'video');
  const [screenState, setScreenState] = useState<ScreenShareState>('idle');
  const [screenStateNote, setScreenStateNote] = useState('');
  const screenSupport = useMemo(() => checkScreenShareSupport(), []);
  const screenOn = screenState === 'sharing';
  const [handRaised, setHandRaised] = useState(false);
  const [sidePanel, setSidePanel] = useState<'none' | 'chat' | 'participants' | 'ai'>('none');
  const [showDevices, setShowDevices] = useState(false);
  const [devices, setDevices] = useState<MediaDeviceOption[]>([]);
  const [selectedAudioIn, setSelectedAudioIn] = useState('');
  const [selectedVideoIn, setSelectedVideoIn] = useState('');
  const [selectedAudioOut, setSelectedAudioOut] = useState('');
  const [isFullscreen, setIsFullscreen] = useState(false);
  const [copiedInvite, setCopiedInvite] = useState(false);
  const [elapsedSec, setElapsedSec] = useState(0);
  const [errorBanner, setErrorBanner] = useState('');

  // Optional consent-gated AI Coach companion state
  const [myAiConsent, setMyAiConsent] = useState(false);
  const [transcriptLines, setTranscriptLines] = useState<string[]>([]);
  const [manualNote, setManualNote] = useState('');
  const [generatingReport, setGeneratingReport] = useState(false);
  const [postReport, setPostReport] = useState<CallPostReport | null>(null);

  const currentSessionDoc = useMemo(
    () => callHistory.find((c) => c.id === activeCall?.sessionId),
    [callHistory, activeCall?.sessionId]
  );

  const otherParticipantIds = useMemo(() => {
    const invited = currentSessionDoc?.invitedParticipantIds || [];
    const tileUids = tiles.filter((t) => !t.isLocal).map((t) => t.identity);
    return Array.from(new Set([...invited, ...tileUids])).filter((id) => id !== user?.uid);
  }, [currentSessionDoc, tiles, user?.uid]);

  useEffect(() => {
    if (!activeCall || !user) return;
    setElapsedSec(0);
    setChatMessages([]);
    setPostReport(null);
    setMyAiConsent(false);
    setTranscriptLines([]);
    setCamOn(activeCall.callType === 'video');
    setMicOn(true);
    setScreenState(screenSupport.supported ? 'idle' : 'unsupported');
    setScreenStateNote(screenSupport.supported ? '' : screenSupport.reason || '');
    setHandRaised(false);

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

    void engine
      .connect({
        livekitConfigured: activeCall.livekitConfigured,
        livekitUrl: activeCall.livekitUrl,
        livekitToken: activeCall.livekitToken,
        roomName: activeCall.roomName,
        callType: activeCall.callType,
        localUid: user.uid,
        localName: myPublicProfile?.displayName || profile?.displayName || 'Learner',
      })
      .then(async () => {
        const list = await engine.listMediaDevices();
        setDevices(list);
      })
      .catch((err) => {
        setErrorBanner(err instanceof Error ? err.message : 'Unable to connect media devices.');
      });

    return () => {
      void engine.disconnect();
      engineRef.current = null;
    };
  }, [activeCall?.sessionId]);

  // Increment call duration only while media connection is genuinely connected
  useEffect(() => {
    if (connState !== 'connected') return;
    const timer = window.setInterval(() => {
      setElapsedSec((prev) => prev + 1);
    }, 1000);
    return () => {
      window.clearInterval(timer);
    };
  }, [connState]);

  if (!activeCall || !user) return null;

  const formatDuration = (sec: number) => {
    const mins = Math.floor(sec / 60);
    const rem = sec % 60;
    return `${String(mins).padStart(2, '0')}:${String(rem).padStart(2, '0')}`;
  };

  // Prioritize a remote participant's shared screen over the local preview
  const screenTile =
    tiles.find((t) => !t.isLocal && t.screenSharing && t.screenEl) ||
    tiles.find((t) => t.screenSharing && t.screenEl);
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
    // Call engine directly from user click to preserve browser display-capture gesture activation
    if (screenState === 'sharing') {
      await engineRef.current.stopScreenShare();
    } else {
      setErrorBanner('');
      await engineRef.current.startScreenShare();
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
      // ignore fullscreen restrictions
    }
  };

  const handleToggleHand = () => {
    const next = !handRaised;
    setHandRaised(next);
    sendRaiseHandSignal(activeCall.sessionId, otherParticipantIds, next);
  };

  const handleSendChat = async () => {
    const clean = chatInput.trim();
    if (!clean || !engineRef.current) return;
    setChatInput('');
    await engineRef.current.sendChatMessage(clean);
    setChatMessages((prev) => [
      ...prev.slice(-79),
      {
        id: `me_${Date.now()}`,
        senderId: user.uid,
        senderName: myPublicProfile?.displayName || profile?.displayName || 'You',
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
      // ignore fullscreen restrictions
    }
  };

  const handleLeave = async () => {
    await respondToCall({
      sessionId: activeCall.sessionId,
      action: 'leave',
      displayName: profile?.displayName,
    });
    closeActiveCall();
  };

  const handleEndAll = async () => {
    try {
      await moderateCall({ sessionId: activeCall.sessionId, action: 'end_all' });
    } catch {
      // fallback leave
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

  const handleGenerateAiReport = async () => {
    const combinedTranscript = [
      ...transcriptLines,
      ...chatMessages.map((m) => `${m.senderName}: ${m.text}`),
    ]
      .join('\n')
      .trim();
    if (combinedTranscript.length < 15) {
      setErrorBanner('Add conversation notes or in-call chat messages before generating an AI report.');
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

  const gridCols =
    tiles.length <= 1
      ? 'grid-cols-1 max-w-2xl mx-auto'
      : tiles.length === 2
        ? 'grid-cols-1 md:grid-cols-2'
        : tiles.length <= 4
          ? 'grid-cols-2'
          : 'grid-cols-2 lg:grid-cols-3';

  return (
    <div
      ref={rootRef}
      className="fixed inset-0 z-50 bg-[#050814] text-white flex flex-col"
      role="dialog"
      aria-label="Fluentra Video Call"
    >
      {/* Top Meeting Header */}
      <header className="h-14 px-3 sm:px-5 border-b border-slate-800/80 bg-[#080d20]/95 flex items-center justify-between gap-3 shrink-0">
        <div className="flex items-center gap-3 min-w-0">
          <span
            className={`w-2.5 h-2.5 rounded-full shrink-0 ${
              connState === 'connected'
                ? 'bg-emerald-400 animate-pulse'
                : connState === 'reconnecting'
                  ? 'bg-amber-400 animate-pulse'
                  : connState === 'failed'
                    ? 'bg-rose-500'
                    : 'bg-slate-400'
            }`}
          />
          <div className="min-w-0">
            <div className="flex items-center gap-2 text-sm font-semibold truncate">
              <span className="truncate">{activeCall.topic || 'Fluentra Video Room'}</span>
              <span className="text-slate-400 font-normal hidden sm:inline">·</span>
              <span className="text-xs font-mono text-slate-300 tabular-nums shrink-0">
                {connState === 'connected'
                  ? formatDuration(elapsedSec)
                  : connState === 'reconnecting'
                    ? 'Reconnecting...'
                    : connState === 'failed'
                      ? 'Connection failed'
                      : 'Connecting...'}
              </span>
            </div>
            <p className="text-[11px] text-slate-400 truncate">
              {statusNote || (activeCall.livekitConfigured ? 'LiveKit Encrypted HD' : 'Peer WebRTC Room')}
              {' · '}
              ID: {activeCall.inviteCode || activeCall.sessionId.slice(0, 12)}
            </p>
          </div>
        </div>

        <div className="flex items-center gap-2 shrink-0">
          <span className="hidden sm:inline-flex items-center gap-1.5 text-xs text-slate-300 px-2.5 py-1 rounded-lg bg-white/5 border border-slate-800">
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
            className="min-h-[38px] px-3 rounded-lg bg-white/5 hover:bg-white/10 border border-slate-700/80 text-xs font-medium flex items-center gap-1.5"
          >
            {copiedInvite ? <Check className="w-3.5 h-3.5 text-emerald-400" /> : <Copy className="w-3.5 h-3.5" />}
            <span className="hidden sm:inline">{copiedInvite ? 'Copied Link' : 'Copy Invite'}</span>
          </button>

          <button
            type="button"
            onClick={handleToggleFullscreen}
            className="min-w-[38px] min-h-[38px] rounded-lg bg-white/5 hover:bg-white/10 border border-slate-700/80 flex items-center justify-center text-slate-300"
            aria-label="Toggle fullscreen"
          >
            {isFullscreen ? <Minimize2 className="w-4 h-4" /> : <Maximize2 className="w-4 h-4" />}
          </button>
        </div>
      </header>

      {/* Screen Share Banner / Error Notice */}
      {screenTile && (
        <div className="bg-emerald-600/20 border-b border-emerald-500/40 px-4 py-1.5 text-xs text-emerald-200 flex items-center justify-between">
          <span className="flex items-center gap-2 font-medium">
            <Monitor className="w-4 h-4 text-emerald-400" />
            {screenTile.isLocal ? 'You are sharing your screen' : `${screenTile.name} is sharing their screen`}
          </span>
          {screenTile.isLocal && (
            <button
              type="button"
              onClick={handleToggleScreen}
              className="px-2.5 py-0.5 rounded bg-rose-600/80 hover:bg-rose-600 text-white font-medium"
            >
              Stop Sharing
            </button>
          )}
        </div>
      )}

      {errorBanner && (
        <div className="bg-amber-500/15 border-b border-amber-500/30 px-4 py-2 text-xs text-amber-200 flex flex-wrap items-center justify-between gap-2">
          <span>{errorBanner}</span>
          <div className="flex items-center gap-2 shrink-0">
            {screenSupport.inIframe &&
              /embedded|frame|standalone|permissions policy/i.test(errorBanner) && (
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

      {!errorBanner && screenState === 'unsupported' && screenStateNote && (
        <div className="bg-slate-800/80 border-b border-slate-700/80 px-4 py-2 text-xs text-slate-200 flex flex-wrap items-center justify-between gap-2">
          <span className="flex items-center gap-2">
            <Monitor className="w-3.5 h-3.5 text-amber-300 shrink-0" />
            {screenStateNote}
          </span>
          {screenSupport.inIframe && screenSupport.blockedByPolicy && (
            <a
              href={typeof window !== 'undefined' ? window.location.href : '#'}
              target="_blank"
              rel="noopener noreferrer"
              className="px-2.5 py-1 rounded-lg bg-violet-600 hover:bg-violet-500 text-white text-xs font-semibold whitespace-nowrap"
            >
              Open in New Tab
            </a>
          )}
        </div>
      )}

      {/* Main Stage + Optional Side Drawer */}
      <div className="flex-1 min-h-0 flex overflow-hidden">
        <div className="flex-1 min-w-0 p-3 sm:p-4 flex flex-col gap-3 overflow-y-auto">
          {/* Active Screen Share Stage */}
          {screenTile && screenTile.screenEl && (
            <div
              ref={screenStageRef}
              className="w-full h-[54vh] min-h-[260px] rounded-2xl overflow-hidden bg-black border border-emerald-500/40 relative group"
            >
              <VideoElementMount element={screenTile.screenEl} className="w-full h-full object-contain" />
              <div className="absolute top-3 left-3 px-2.5 py-1 rounded-lg bg-black/70 backdrop-blur-sm text-xs font-medium text-emerald-300 flex items-center gap-1.5">
                <Monitor className="w-3.5 h-3.5" />
                {screenTile.isLocal ? 'Your shared screen' : `${screenTile.name}'s shared screen`}
              </div>
              <button
                type="button"
                onClick={() => void handleScreenStageFullscreen()}
                className="absolute top-3 right-3 p-2 rounded-lg bg-black/70 hover:bg-black/90 border border-slate-700 text-white"
                aria-label="Fullscreen shared screen"
                title="Fullscreen shared screen"
              >
                <Maximize2 className="w-4 h-4" />
              </button>
            </div>
          )}

          {/* Participant Gallery */}
          <div className={`grid ${gridCols} gap-3 flex-1 items-center`}>
            {tiles.map((tile) => {
              const raised = tile.isLocal ? handRaised : Boolean(callHands[tile.identity]);
              return (
                <div
                  key={tile.identity}
                  className={`relative rounded-2xl overflow-hidden bg-[#0b1026] border transition-all aspect-video flex items-center justify-center ${
                    tile.isSpeaking
                      ? 'border-emerald-400 ring-2 ring-emerald-400/40'
                      : 'border-slate-800/90'
                  }`}
                >
                  {tile.videoEnabled && tile.videoEl ? (
                    <VideoElementMount element={tile.videoEl} className="w-full h-full object-cover" />
                  ) : (
                    <div className="flex flex-col items-center gap-2 text-slate-400">
                      <div className="w-16 h-16 rounded-full bg-violet-600/25 border border-violet-500/40 flex items-center justify-center text-xl font-bold text-violet-200">
                        {tile.name.slice(0, 2).toUpperCase()}
                      </div>
                      <span className="text-xs text-slate-400">
                        {activeCall.callType === 'audio' ? 'Voice Call' : 'Camera Off'}
                      </span>
                    </div>
                  )}

                  {raised && (
                    <div className="absolute top-3 left-3 px-2.5 py-1 rounded-lg bg-amber-500 text-slate-950 text-xs font-semibold flex items-center gap-1 shadow">
                      <Hand className="w-3.5 h-3.5" />
                      Hand Raised
                    </div>
                  )}

                  <div className="absolute bottom-2.5 left-2.5 right-2.5 flex items-center justify-between gap-2 pointer-events-none">
                    <span className="px-2.5 py-1 rounded-lg bg-black/65 backdrop-blur-sm text-xs font-medium text-white flex items-center gap-1.5 truncate">
                      {!tile.audioEnabled && <MicOff className="w-3.5 h-3.5 text-rose-400 shrink-0" />}
                      <span className="truncate">
                        {tile.name} {tile.isLocal ? '(You)' : ''}
                      </span>
                    </span>
                  </div>
                </div>
              );
            })}
          </div>
        </div>

        {/* Collapsible Side Drawer: Chat / Participants / Consented AI Coach */}
        {sidePanel !== 'none' && (
          <aside className="w-full sm:w-80 lg:w-96 border-l border-slate-800/80 bg-[#080d20] flex flex-col shrink-0">
            <div className="h-12 px-4 border-b border-slate-800/80 flex items-center justify-between">
              <h3 className="text-sm font-semibold">
                {sidePanel === 'chat'
                  ? 'In-Call Chat'
                  : sidePanel === 'participants'
                    ? `Participants (${tiles.length}/${activeCall.maxParticipants})`
                    : 'AI Coach Companion'}
              </h3>
              <button
                type="button"
                onClick={() => setSidePanel('none')}
                className="p-1.5 rounded-lg text-slate-400 hover:text-white"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {sidePanel === 'chat' && (
              <>
                <div className="flex-1 overflow-y-auto p-3 space-y-2.5">
                  {chatMessages.length === 0 ? (
                    <p className="text-xs text-slate-500 text-center py-8">
                      No messages yet. Share phrases, spelling, or links here.
                    </p>
                  ) : (
                    chatMessages.map((m) => (
                      <div key={m.id} className="rounded-xl bg-[#0b1026] border border-slate-800/70 p-2.5">
                        <div className="flex items-center justify-between text-[11px] text-slate-400 mb-1">
                          <span className="font-semibold text-slate-200">{m.senderName}</span>
                          <span>{new Date(m.ts).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}</span>
                        </div>
                        <p className="text-xs text-slate-100 whitespace-pre-wrap break-words">{m.text}</p>
                      </div>
                    ))
                  )}
                </div>
                <form
                  onSubmit={(e) => {
                    e.preventDefault();
                    void handleSendChat();
                  }}
                  className="p-3 border-t border-slate-800/80 flex gap-2"
                >
                  <input
                    value={chatInput}
                    onChange={(e) => setChatInput(e.target.value)}
                    placeholder="Message call participants..."
                    className="flex-1 bg-[#0b1026] border border-slate-700/80 rounded-xl px-3 py-2 text-xs text-white focus:outline-none focus:border-violet-500"
                  />
                  <button
                    type="submit"
                    className="min-w-[40px] min-h-[40px] rounded-xl bg-violet-600 hover:bg-violet-500 flex items-center justify-center"
                  >
                    <Send className="w-4 h-4" />
                  </button>
                </form>
              </>
            )}

            {sidePanel === 'participants' && (
              <div className="flex-1 overflow-y-auto p-3 space-y-2">
                {tiles.map((t) => (
                  <div
                    key={t.identity}
                    className="flex items-center justify-between gap-2 p-2.5 rounded-xl bg-[#0b1026] border border-slate-800/80"
                  >
                    <div className="min-w-0">
                      <p className="text-xs font-medium text-white truncate">
                        {t.name} {t.isLocal ? '(You)' : ''}
                      </p>
                      <p className="text-[11px] text-slate-400">
                        {t.identity === activeCall.hostId || (t.isLocal && activeCall.isHost) ? 'Host · ' : ''}
                        {t.audioEnabled ? 'Mic on' : 'Muted'}
                      </p>
                    </div>
                    {activeCall.isHost && !t.isLocal && (
                      <button
                        type="button"
                        onClick={() => void handleRemoveParticipant(t.identity)}
                        className="px-2.5 py-1.5 rounded-lg bg-rose-500/15 hover:bg-rose-500/25 text-rose-300 text-xs flex items-center gap-1"
                      >
                        <UserMinus className="w-3.5 h-3.5" />
                        Remove
                      </button>
                    )}
                  </div>
                ))}
              </div>
            )}

            {sidePanel === 'ai' && (
              <div className="flex-1 overflow-y-auto p-3 space-y-3">
                <div className="rounded-xl bg-violet-500/10 border border-violet-500/30 p-3 text-xs space-y-2">
                  <div className="flex items-center gap-2 font-semibold text-violet-200">
                    <ShieldAlert className="w-4 h-4 text-violet-300 shrink-0" />
                    Explicit Consent Required
                  </div>
                  <p className="text-slate-300 leading-relaxed">
                    Fluentra never records or analyzes private calls automatically. All active speakers must opt in below before AI extracts vocabulary or grammar tips.
                  </p>
                  <label className="flex items-center gap-2 pt-1 cursor-pointer select-none">
                    <input
                      type="checkbox"
                      checked={myAiConsent}
                      onChange={(e) => void handleConsentToggle(e.target.checked)}
                      className="rounded border-slate-600 bg-slate-900 text-violet-500"
                    />
                    <span className="text-white font-medium">I consent to AI learning analysis for this session</span>
                  </label>
                </div>

                {myAiConsent && (
                  <div className="space-y-2">
                    <p className="text-[11px] font-semibold uppercase tracking-wider text-slate-400">
                      Session Notes / Consented Quotes
                    </p>
                    <div className="flex gap-2">
                      <input
                        value={manualNote}
                        onChange={(e) => setManualNote(e.target.value)}
                        placeholder="Paste or type a phrase you said..."
                        className="flex-1 bg-[#0b1026] border border-slate-700/80 rounded-lg px-2.5 py-2 text-xs text-white"
                      />
                      <button
                        type="button"
                        onClick={() => {
                          if (!manualNote.trim()) return;
                          setTranscriptLines((prev) => [...prev, `${profile?.displayName || 'Speaker'}: ${manualNote.trim()}`]);
                          setManualNote('');
                        }}
                        className="px-3 rounded-lg bg-white/10 hover:bg-white/15 text-xs font-medium"
                      >
                        Add
                      </button>
                    </div>
                    {transcriptLines.length > 0 && (
                      <div className="rounded-lg bg-[#0b1026] border border-slate-800 p-2 max-h-28 overflow-y-auto text-[11px] text-slate-300 space-y-1">
                        {transcriptLines.map((line, i) => (
                          <p key={i}>{line}</p>
                        ))}
                      </div>
                    )}
                    <button
                      type="button"
                      disabled={!allActiveConsented || generatingReport}
                      onClick={() => void handleGenerateAiReport()}
                      className="w-full min-h-[40px] rounded-xl bg-violet-600 hover:bg-violet-500 disabled:opacity-50 text-xs font-semibold flex items-center justify-center gap-2"
                    >
                      <Sparkles className="w-4 h-4" />
                      {generatingReport ? 'Analyzing Consented Session...' : 'Generate Post-Call AI Report'}
                    </button>
                    {!allActiveConsented && (
                      <p className="text-[11px] text-amber-300">
                        Waiting for other active participant(s) to opt in.
                      </p>
                    )}
                  </div>
                )}

                {postReport && (
                  <div className="rounded-xl bg-[#0b1026] border border-emerald-500/30 p-3 space-y-2.5 text-xs">
                    <p className="font-semibold text-emerald-300">AI Session Report</p>
                    <p className="text-slate-200 leading-relaxed">{postReport.summary}</p>
                    {postReport.vocabularyUpgrades.length > 0 && (
                      <div>
                        <p className="font-semibold text-slate-300 mb-1">Vocabulary Upgrades</p>
                        <ul className="space-y-1 text-slate-400">
                          {postReport.vocabularyUpgrades.map((v, i) => (
                            <li key={i}>
                              <span className="text-white font-medium">{v.word}</span> — {v.meaning}
                            </li>
                          ))}
                        </ul>
                      </div>
                    )}
                    {postReport.grammarFeedback.length > 0 && (
                      <div>
                        <p className="font-semibold text-slate-300 mb-1">Grammar Feedback</p>
                        <ul className="space-y-1 text-slate-400">
                          {postReport.grammarFeedback.map((g, i) => (
                            <li key={i}>
                              “{g.original}” → <span className="text-emerald-300">{g.improved}</span> ({g.reason})
                            </li>
                          ))}
                        </ul>
                      </div>
                    )}
                  </div>
                )}
              </div>
            )}
          </aside>
        )}
      </div>

      {/* Bottom Controls Bar */}
      <footer className="px-3 sm:px-6 py-3 border-t border-slate-800/80 bg-[#080d20]/95 flex flex-wrap items-center justify-center gap-2 sm:gap-3 relative shrink-0">
        {showDevices && (
          <div className="absolute bottom-20 left-1/2 -translate-x-1/2 w-[92vw] max-w-sm rounded-2xl bg-[#0b1026] border border-slate-700 p-4 shadow-2xl space-y-3 z-20">
            <div className="flex items-center justify-between">
              <span className="text-xs font-semibold text-white">Audio & Video Devices</span>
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
            </div>
          </div>
        )}

        <button
          type="button"
          onClick={() => void handleToggleMic()}
          className={`min-h-[44px] px-3.5 rounded-xl border text-xs font-medium flex items-center gap-2 transition ${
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
          className={`min-h-[44px] px-3.5 rounded-xl border text-xs font-medium flex items-center gap-2 transition ${
            camOn
              ? 'bg-white/10 hover:bg-white/15 border-slate-700 text-white'
              : 'bg-rose-600/90 hover:bg-rose-600 border-rose-500 text-white'
          }`}
        >
          {camOn ? <Video className="w-4 h-4" /> : <VideoOff className="w-4 h-4" />}
          <span className="hidden sm:inline">{camOn ? 'Camera' : 'Start Video'}</span>
        </button>

        <button
          type="button"
          disabled={screenState === 'requesting' || screenState === 'selecting'}
          title={
            screenState === 'unsupported'
              ? screenStateNote || 'Screen sharing is not supported on this browser or device.'
              : screenState === 'denied' || screenState === 'failed'
                ? screenStateNote || 'Click to try screen sharing again.'
                : screenOn
                  ? 'Stop sharing your screen'
                  : 'Share your screen, window, or browser tab'
          }
          onClick={() => void handleToggleScreen()}
          className={`min-h-[44px] px-3.5 rounded-xl border text-xs font-medium flex items-center gap-2 transition disabled:opacity-50 disabled:cursor-not-allowed ${
            screenOn
              ? 'bg-emerald-600 hover:bg-emerald-500 border-emerald-500 text-white'
              : screenState === 'denied' || screenState === 'failed' || screenState === 'unsupported'
                ? 'bg-amber-600/20 hover:bg-amber-600/30 border-amber-500/50 text-amber-200'
                : 'bg-white/10 hover:bg-white/15 border-slate-700 text-white'
          }`}
        >
          {screenOn ? <MonitorOff className="w-4 h-4" /> : <Monitor className="w-4 h-4" />}
          <span className={screenOn || screenState === 'requesting' || screenState === 'selecting' ? 'inline' : 'hidden sm:inline'}>
            {screenOn
              ? 'Stop Sharing'
              : screenState === 'requesting' || screenState === 'selecting'
                ? 'Selecting...'
                : screenState === 'unsupported'
                  ? screenSupport.blockedByPolicy
                    ? 'Share Screen'
                    : 'Share Unsupported'
                  : screenState === 'denied' || screenState === 'failed'
                    ? 'Retry Share'
                    : 'Share Screen'}
          </span>
        </button>

        <button
          type="button"
          onClick={handleToggleHand}
          className={`min-h-[44px] px-3.5 rounded-xl border text-xs font-medium flex items-center gap-2 transition ${
            handRaised
              ? 'bg-amber-500 border-amber-400 text-slate-950'
              : 'bg-white/10 hover:bg-white/15 border-slate-700 text-white'
          }`}
        >
          <Hand className="w-4 h-4" />
          <span className="hidden md:inline">{handRaised ? 'Lower Hand' : 'Raise Hand'}</span>
        </button>

        <button
          type="button"
          onClick={() => setSidePanel((p) => (p === 'chat' ? 'none' : 'chat'))}
          className={`min-h-[44px] px-3.5 rounded-xl border text-xs font-medium flex items-center gap-2 transition ${
            sidePanel === 'chat'
              ? 'bg-violet-600 border-violet-500 text-white'
              : 'bg-white/10 hover:bg-white/15 border-slate-700 text-white'
          }`}
        >
          <MessageSquare className="w-4 h-4" />
          <span className="hidden md:inline">Chat</span>
        </button>

        <button
          type="button"
          onClick={() => setSidePanel((p) => (p === 'participants' ? 'none' : 'participants'))}
          className={`min-h-[44px] px-3.5 rounded-xl border text-xs font-medium flex items-center gap-2 transition ${
            sidePanel === 'participants'
              ? 'bg-violet-600 border-violet-500 text-white'
              : 'bg-white/10 hover:bg-white/15 border-slate-700 text-white'
          }`}
        >
          <Users className="w-4 h-4" />
          <span className="hidden md:inline">People ({tiles.length})</span>
        </button>

        <button
          type="button"
          onClick={() => setSidePanel((p) => (p === 'ai' ? 'none' : 'ai'))}
          className={`min-h-[44px] px-3.5 rounded-xl border text-xs font-medium flex items-center gap-2 transition ${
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
          className="min-h-[44px] min-w-[44px] rounded-xl bg-white/10 hover:bg-white/15 border border-slate-700 flex items-center justify-center"
          aria-label="Audio and video settings"
        >
          <Settings2 className="w-4 h-4" />
        </button>

        <button
          type="button"
          onClick={() => void handleLeave()}
          className="min-h-[44px] px-4 rounded-xl bg-rose-600 hover:bg-rose-500 text-white text-xs font-semibold flex items-center gap-2"
        >
          <PhoneOff className="w-4 h-4" />
          <span>Leave</span>
        </button>

        {activeCall.isHost && (
          <button
            type="button"
            onClick={() => void handleEndAll()}
            className="min-h-[44px] px-3.5 rounded-xl bg-rose-950/90 hover:bg-rose-900 border border-rose-500/50 text-rose-200 text-xs font-semibold"
          >
            End for All
          </button>
        )}
      </footer>
    </div>
  );
}
