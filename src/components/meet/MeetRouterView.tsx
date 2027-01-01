import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  ArrowLeft,
  Check,
  ChevronDown,
  ChevronUp,
  Clock,
  Copy,
  Crown,
  Hand,
  LayoutGrid,
  Link2,
  Loader2,
  Lock,
  LogIn,
  MessageSquare,
  Mic,
  MicOff,
  MonitorUp,
  MoreHorizontal,
  PhoneOff,
  Rows3,
  Send,
  Share2,
  ShieldCheck,
  UserPlus,
  Users,
  Video,
  VideoOff,
  VolumeX,
  X,
} from 'lucide-react';
import {
  buildMeetingInvitationText,
  buildMeetingUrl,
  type MeetingChatMessage,
  type MeetingRole,
  type MeetingRoomStatePayload,
  type MeetingRouteStage,
  type PublicMeetingInfo,
} from '../../types/meeting';
import {
  clearMeetingSession,
  copyTextSafe,
  endMeetingByHost,
  fetchPublicMeeting,
  joinMeeting,
  loadMeetingSession,
  MeetingApiError,
  MeetingSessionClient,
  saveMeetingSession,
  shareMeetingNative,
  updateMeetingSettings,
  type MeetingMediaTile,
  type StoredMeetingSession,
} from '../../lib/meetingClient';
import { safeExternalUrl } from '../../lib/sanitize';

interface MeetRouterViewProps {
  meetingId: string;
  stage: MeetingRouteStage;
  currentUser: {
    uid: string;
    displayName: string;
    email?: string;
    avatarUrl?: string;
  } | null;
  authReady: boolean;
  onNavigateStage: (stage: MeetingRouteStage, replace?: boolean) => void;
  onOpenAuth: () => void;
  onExitToApp: () => void;
}

const VideoSurface: React.FC<{
  videoEl: HTMLVideoElement | null;
  mirror?: boolean;
  objectFit?: 'cover' | 'contain';
  className?: string;
}> = ({ videoEl, mirror = false, objectFit = 'cover', className = '' }) => {
  const hostRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const host = hostRef.current;
    if (!host) return;
    host.innerHTML = '';
    if (!videoEl) return;
    videoEl.className = `h-full w-full ${
      objectFit === 'contain' ? 'object-contain' : 'object-cover'
    } ${mirror ? '-scale-x-100' : ''}`;
    videoEl.playsInline = true;
    videoEl.autoplay = true;
    host.appendChild(videoEl);
    void videoEl.play().catch(() => null);
    return () => {
      if (host.contains(videoEl)) {
        host.removeChild(videoEl);
      }
    };
  }, [videoEl, mirror, objectFit]);

  return <div ref={hostRef} className={`h-full w-full ${className}`} />;
};

function initialsOf(name: string): string {
  const parts = (name || 'U').trim().split(/\s+/).filter(Boolean);
  if (parts.length >= 2) return `${parts[0][0]}${parts[1][0]}`.toUpperCase();
  return (parts[0] || 'U').slice(0, 2).toUpperCase();
}

export const MeetRouterView: React.FC<MeetRouterViewProps> = ({
  meetingId,
  stage,
  currentUser,
  authReady,
  onNavigateStage,
  onOpenAuth,
  onExitToApp,
}) => {
  const [meeting, setMeeting] = useState<(PublicMeetingInfo & { passcodePreview?: string }) | null>(
    null
  );
  const [loadingInfo, setLoadingInfo] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);

  // Entry form state
  const [guestName, setGuestName] = useState('');
  const [passcode, setPasscode] = useState('');
  const [joining, setJoining] = useState(false);
  const [joinError, setJoinError] = useState<string | null>(null);

  // Persisted meeting session (survives refresh on /lobby and /room)
  const [session, setSession] = useState<StoredMeetingSession | null>(() =>
    loadMeetingSession(meetingId)
  );

  // Lobby preview state
  const [lobbyMicMuted, setLobbyMicMuted] = useState(false);
  const [lobbyCamOff, setLobbyCamOff] = useState(false);
  const [audioInputs, setAudioInputs] = useState<MediaDeviceInfo[]>([]);
  const [videoInputs, setVideoInputs] = useState<MediaDeviceInfo[]>([]);
  const [selectedAudioId, setSelectedAudioId] = useState('');
  const [selectedVideoId, setSelectedVideoId] = useState('');
  const [previewError, setPreviewError] = useState<string | null>(null);
  const previewVideoRef = useRef<HTMLVideoElement | null>(null);
  const previewStreamRef = useRef<MediaStream | null>(null);

  // Active room state
  const clientRef = useRef<MeetingSessionClient | null>(null);
  const [connState, setConnState] = useState<
    'connecting' | 'waiting' | 'connected' | 'reconnecting' | 'disconnected'
  >('connecting');
  const [roomState, setRoomState] = useState<MeetingRoomStatePayload | null>(null);
  const [tiles, setTiles] = useState<MeetingMediaTile[]>([]);
  const [chatMessages, setChatMessages] = useState<MeetingChatMessage[]>([]);
  const [chatInput, setChatInput] = useState('');
  const [localRole, setLocalRole] = useState<MeetingRole>(session?.role || 'participant');
  const [micMuted, setMicMuted] = useState(false);
  const [camOff, setCamOff] = useState(false);
  const [screenSharing, setScreenSharing] = useState(false);
  const [handRaised, setHandRaised] = useState(false);
  const [audioConnected, setAudioConnected] = useState(true);
  const [virtualBgBlurred, setVirtualBgBlurred] = useState(false);
  const [viewMode, setViewMode] = useState<'gallery' | 'speaker'>('gallery');
  const [sidePanel, setSidePanel] = useState<'none' | 'participants' | 'chat'>('none');
  const [openMenu, setOpenMenu] = useState<
    'none' | 'info' | 'security' | 'audio' | 'video' | 'leave' | 'more' | 'share'
  >('none');
  const [unreadChat, setUnreadChat] = useState(0);
  const [toast, setToast] = useState<string | null>(null);
  const [terminalMessage, setTerminalMessage] = useState<{
    title: string;
    detail: string;
  } | null>(null);
  const [inviteOpen, setInviteOpen] = useState(false);
  const [copiedBadge, setCopiedBadge] = useState<'link' | 'invite' | 'share' | null>(null);
  const chatBottomRef = useRef<HTMLDivElement | null>(null);

  const showToast = useCallback((msg: string) => {
    setToast(msg);
    window.setTimeout(() => {
      setToast((prev) => (prev === msg ? null : prev));
    }, 3000);
  }, []);

  const refreshMeetingInfo = useCallback(async () => {
    setLoadingInfo(true);
    setLoadError(null);
    try {
      const info = await fetchPublicMeeting(meetingId);
      setMeeting(info);
    } catch (err) {
      setLoadError(
        err instanceof Error ? err.message : 'This meeting link is invalid or unavailable.'
      );
    } finally {
      setLoadingInfo(false);
    }
  }, [meetingId]);

  useEffect(() => {
    if (!authReady) return;
    void refreshMeetingInfo();
  }, [authReady, currentUser?.uid, refreshMeetingInfo]);

  useEffect(() => {
    if (currentUser?.displayName && !guestName) {
      setGuestName(currentUser.displayName);
    }
  }, [currentUser?.displayName, guestName]);

  useEffect(() => {
    setSession(loadMeetingSession(meetingId));
    setTerminalMessage(null);
    setChatMessages([]);
    setTiles([]);
    setRoomState(null);
    setOpenMenu('none');
  }, [meetingId]);

  useEffect(() => {
    if (!authReady || loadingInfo) return;
    if ((stage === 'lobby' || stage === 'room') && !session) {
      onNavigateStage('entry', true);
    }
  }, [authReady, loadingInfo, stage, session, onNavigateStage]);

  const stopLobbyPreview = useCallback(() => {
    if (previewStreamRef.current) {
      previewStreamRef.current.getTracks().forEach((t) => t.stop());
      previewStreamRef.current = null;
    }
    if (previewVideoRef.current) {
      previewVideoRef.current.srcObject = null;
    }
  }, []);

  useEffect(() => {
    if (stage !== 'lobby' || !session) {
      stopLobbyPreview();
      return;
    }

    let cancelled = false;
    const startPreview = async () => {
      stopLobbyPreview();
      setPreviewError(null);
      if (typeof navigator === 'undefined' || !navigator.mediaDevices?.getUserMedia) {
        setPreviewError('Camera and microphone preview is not supported in this browser.');
        return;
      }
      try {
        const stream = await navigator.mediaDevices.getUserMedia({
          audio: selectedAudioId ? { deviceId: { ideal: selectedAudioId } } : true,
          video: lobbyCamOff
            ? false
            : {
                width: { ideal: 1280 },
                height: { ideal: 720 },
                ...(selectedVideoId ? { deviceId: { ideal: selectedVideoId } } : {}),
              },
        });
        if (cancelled) {
          stream.getTracks().forEach((t) => t.stop());
          return;
        }
        stream.getAudioTracks().forEach((t) => {
          t.enabled = !lobbyMicMuted;
        });
        previewStreamRef.current = stream;
        if (previewVideoRef.current && !lobbyCamOff) {
          previewVideoRef.current.srcObject = stream;
          void previewVideoRef.current.play().catch(() => null);
        }

        const devices = await navigator.mediaDevices.enumerateDevices().catch(() => []);
        if (!cancelled) {
          const auds = devices.filter((d) => d.kind === 'audioinput');
          const vids = devices.filter((d) => d.kind === 'videoinput');
          setAudioInputs(auds);
          setVideoInputs(vids);
          if (!selectedAudioId && auds[0]?.deviceId) setSelectedAudioId(auds[0].deviceId);
          if (!selectedVideoId && vids[0]?.deviceId) setSelectedVideoId(vids[0].deviceId);
        }
      } catch {
        if (!cancelled) {
          setPreviewError('Camera or mic unavailable — you can still join in listen-only mode.');
        }
      }
    };

    void startPreview();
    return () => {
      cancelled = true;
      stopLobbyPreview();
    };
  }, [stage, session, lobbyCamOff, lobbyMicMuted, selectedAudioId, selectedVideoId, stopLobbyPreview]);

  // Connect live MeetingSessionClient inside /room
  useEffect(() => {
    if (stage !== 'room' || !session || terminalMessage) return;

    const initialMic = Boolean(session.preferredMicMuted);
    const initialCam = Boolean(session.preferredCamOff);
    setMicMuted(initialMic);
    setCamOff(initialCam);
    setLocalRole(session.role);
    setScreenSharing(false);
    setHandRaised(false);
    setChatMessages([]);
    setConnState('connecting');

    if (typeof navigator !== 'undefined' && navigator.mediaDevices?.enumerateDevices) {
      void navigator.mediaDevices
        .enumerateDevices()
        .then((devices) => {
          setAudioInputs(devices.filter((d) => d.kind === 'audioinput'));
          setVideoInputs(devices.filter((d) => d.kind === 'videoinput'));
        })
        .catch(() => null);
    }

    const client = new MeetingSessionClient({
      onConnectionChange: (state) => {
        setConnState(state);
      },
      onRoomState: (room) => {
        setRoomState(room);
        setMeeting((prev) =>
          prev
            ? {
                ...prev,
                title: room.title,
                locked: room.locked,
                allowGuests: room.allowGuests,
                requireAuth: room.requireAuth,
                waitingRoomEnabled: room.waitingRoomEnabled,
                status: room.status,
                participantCount: room.participants.length,
              }
            : prev
        );
      },
      onTilesChange: (nextTiles) => {
        setTiles(nextTiles);
      },
      onChatMessage: (msg) => {
        setChatMessages((prev) => {
          if (prev.some((m) => m.id === msg.id)) return prev;
          return [...prev, msg];
        });
        setSidePanel((curr) => {
          if (curr !== 'chat') setUnreadChat((u) => u + 1);
          return curr;
        });
      },
      onRoleChanged: (role) => {
        setLocalRole(role);
        if (role === 'cohost') showToast('You were assigned as Co-Host');
        else if (role === 'participant') showToast('Co-Host permissions removed');
      },
      onForceMuted: (byName) => {
        setMicMuted(true);
        showToast(`${byName} muted your microphone`);
      },
      onRemoved: (reason) => {
        clearMeetingSession(meetingId);
        setSession(null);
        setTerminalMessage({ title: 'Removed from meeting', detail: reason });
      },
      onRejected: (reason) => {
        clearMeetingSession(meetingId);
        setSession(null);
        setTerminalMessage({ title: 'Entry declined', detail: reason });
      },
      onMeetingEnded: (reason) => {
        clearMeetingSession(meetingId);
        setSession(null);
        setTerminalMessage({ title: 'Meeting ended', detail: reason });
      },
      onError: (message) => {
        showToast(message);
      },
    });
    clientRef.current = client;

    void client.connect({
      meetingId: session.meetingId,
      meetToken: session.meetToken,
      participantId: session.participantId,
      displayName: session.displayName,
      role: session.role,
      isGuest: session.isGuest,
      livekitConfigured: session.livekitConfigured,
      livekitUrl: session.livekitUrl,
      livekitToken: session.livekitToken,
      initialMicMuted: initialMic,
      initialCamOff: initialCam,
      audioInputId: session.preferredAudioInputId,
      videoInputId: session.preferredVideoInputId,
    });

    return () => {
      client.destroy();
      if (clientRef.current === client) {
        clientRef.current = null;
      }
    };
  }, [stage, session, meetingId, terminalMessage, showToast]);

  useEffect(() => {
    if (sidePanel === 'chat') {
      setUnreadChat(0);
      chatBottomRef.current?.scrollIntoView({ behavior: 'smooth' });
    }
  }, [sidePanel, chatMessages.length]);

  const handleEntryContinue = async (e?: React.FormEvent) => {
    e?.preventDefault();
    if (!meeting) return;
    setJoinError(null);

    const displayName = (currentUser?.displayName || guestName).trim();
    if (!currentUser && (meeting.requireAuth || !meeting.allowGuests)) {
      onOpenAuth();
      return;
    }
    if (displayName.length < 2) {
      setJoinError('Please enter your display name (at least 2 characters).');
      return;
    }

    setJoining(true);
    try {
      const existing = loadMeetingSession(meetingId);
      const res = await joinMeeting(meetingId, {
        displayName,
        avatarUrl: currentUser?.avatarUrl,
        passcode: passcode.trim() || undefined,
        existingMeetToken: existing?.meetToken,
      });
      const nextSession: StoredMeetingSession = {
        meetingId: res.meetingId,
        participantId: res.participantId,
        meetToken: res.meetToken,
        displayName: res.displayName,
        role: res.role,
        isGuest: res.isGuest,
        entryState: res.entryState,
        livekitConfigured: res.livekitConfigured,
        livekitUrl: res.livekitUrl,
        livekitToken: res.livekitToken,
        preferredMicMuted: lobbyMicMuted,
        preferredCamOff: lobbyCamOff,
        preferredAudioInputId: selectedAudioId || undefined,
        preferredVideoInputId: selectedVideoId || undefined,
        savedAtMs: Date.now(),
      };
      saveMeetingSession(nextSession);
      setSession(nextSession);
      setLocalRole(res.role);
      setMeeting((prev) => (prev ? { ...prev, ...res.meeting } : res.meeting));
      onNavigateStage('lobby');
    } catch (err) {
      if (err instanceof MeetingApiError && err.code === 'AUTH_REQUIRED') {
        setJoinError(err.message);
      } else {
        setJoinError(err instanceof Error ? err.message : 'Unable to join this meeting.');
      }
    } finally {
      setJoining(false);
    }
  };

  const handleEnterRoomFromLobby = () => {
    if (!session) return;
    stopLobbyPreview();
    const updated: StoredMeetingSession = {
      ...session,
      preferredMicMuted: lobbyMicMuted,
      preferredCamOff: lobbyCamOff,
      preferredAudioInputId: selectedAudioId || undefined,
      preferredVideoInputId: selectedVideoId || undefined,
      savedAtMs: Date.now(),
    };
    saveMeetingSession(updated);
    setSession(updated);
    onNavigateStage('room');
  };

  const handleLeaveRoom = () => {
    setOpenMenu('none');
    clientRef.current?.leave();
    clientRef.current = null;
    clearMeetingSession(meetingId);
    setSession(null);
    onExitToApp();
  };

  const handleEndForEveryone = async () => {
    if (localRole !== 'host') return;
    setOpenMenu('none');
    clientRef.current?.endMeetingForAll();
    try {
      await endMeetingByHost(meetingId);
    } catch {
      // WS handler already closes room
    }
    clearMeetingSession(meetingId);
    setSession(null);
    setTerminalMessage({
      title: 'Meeting ended',
      detail: 'You ended this meeting for all participants.',
    });
  };

  const handleToggleMic = async () => {
    if (!clientRef.current) return;
    const enabled = await clientRef.current.toggleMic();
    setMicMuted(!enabled);
  };

  const handleToggleCam = async () => {
    if (!clientRef.current) return;
    const enabled = await clientRef.current.toggleCam();
    setCamOff(!enabled);
  };

  const handleToggleScreenShare = async () => {
    if (!clientRef.current) return;
    try {
      const active = await clientRef.current.toggleScreenShare();
      setScreenSharing(active);
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err || '');
      showToast(msg || 'Screen sharing is unavailable on this device or browser.');
    }
  };

  // Auto-initiate screen sharing if joined via Direct Share action (?share=true)
  useEffect(() => {
    if (stage !== 'room' || !clientRef.current) return;
    try {
      const urlParams = new URLSearchParams(window.location.search);
      if (urlParams.get('share') === 'true' && connState === 'connected' && !screenSharing) {
        const cleanUrl = window.location.pathname;
        window.history.replaceState({}, '', cleanUrl);
        void clientRef.current.startScreenShare().then((ok) => {
          if (ok) setScreenSharing(true);
        });
      }
    } catch {
      // ignore URL inspection errors
    }
  }, [stage, connState, screenSharing]);

  const handleToggleHand = () => {
    if (!clientRef.current) return;
    const next = !handRaised;
    setHandRaised(next);
    clientRef.current.setHandRaised(next);
  };

  const handleSendChat = (e: React.FormEvent) => {
    e.preventDefault();
    const text = chatInput.trim();
    if (!text || !clientRef.current) return;
    clientRef.current.sendChat(text);
    setChatInput('');
  };

  const handleHostSetting = async (patch: {
    locked?: boolean;
    waitingRoomEnabled?: boolean;
    allowGuests?: boolean;
    requireAuth?: boolean;
  }) => {
    clientRef.current?.updateHostSettings(patch);
    if (currentUser) {
      try {
        const updated = await updateMeetingSettings(meetingId, patch);
        setMeeting((prev) => (prev ? { ...prev, ...updated } : updated));
      } catch (err) {
        showToast(err instanceof Error ? err.message : 'Could not update meeting setting.');
      }
    }
  };

  const inviteText = useMemo(() => {
    if (!meeting) return '';
    return buildMeetingInvitationText({
      title: meeting.title,
      hostName: meeting.hostName,
      meetingId: meeting.meetingId,
      passcode: meeting.passcodePreview || passcode || null,
    });
  }, [meeting, passcode]);

  const triggerCopied = (kind: 'link' | 'invite' | 'share') => {
    setCopiedBadge(kind);
    window.setTimeout(() => setCopiedBadge((prev) => (prev === kind ? null : prev)), 2000);
  };

  const handleCopyLink = async () => {
    if (!meeting) return;
    if (await copyTextSafe(buildMeetingUrl(meeting.meetingId, 'entry'))) triggerCopied('link');
  };

  const handleCopyInvite = async () => {
    if (!meeting) return;
    if (await copyTextSafe(inviteText)) triggerCopied('invite');
  };

  const handleShareInvite = async () => {
    if (!meeting) return;
    const out = await shareMeetingNative({
      title: meeting.title,
      hostName: meeting.hostName,
      meetingId: meeting.meetingId,
      passcode: meeting.passcodePreview || passcode || null,
    });
    if (out !== 'failed') triggerCopied('share');
  };

  const isModerator = localRole === 'host' || localRole === 'cohost';
  const isHost = localRole === 'host';
  const waitingList = roomState?.waitingList || [];
  const participants = roomState?.participants || [];
  const screenShareTile = tiles.find((t) => t.screenSharing && t.screenEl) || null;
  const activeSpeakerTile = useMemo(() => {
    return (
      tiles.find((t) => !t.isLocal && t.isSpeaking) ||
      tiles.find((t) => !t.isLocal) ||
      tiles[0] ||
      null
    );
  }, [tiles]);

  const gridClass = useMemo(() => {
    const count = tiles.length;
    if (count <= 1) return 'grid-cols-1 max-w-4xl mx-auto';
    if (count === 2) return 'grid-cols-1 sm:grid-cols-2 max-w-5xl mx-auto';
    if (count <= 4) return 'grid-cols-1 sm:grid-cols-2 max-w-5xl mx-auto';
    return 'grid-cols-2 lg:grid-cols-3 max-w-6xl mx-auto';
  }, [tiles.length]);

  if (terminalMessage) {
    return (
      <div className="flex min-h-[100dvh] items-center justify-center bg-[#131518] p-4 text-slate-100">
        <div className="w-full max-w-md rounded-2xl border border-white/10 bg-[#1B1F24] p-7 text-center shadow-2xl">
          <h1 className="text-lg font-semibold text-white">{terminalMessage.title}</h1>
          <p className="mt-2 text-sm text-slate-400">{terminalMessage.detail}</p>
          <button
            type="button"
            onClick={onExitToApp}
            className="mt-6 inline-flex min-h-[44px] w-full items-center justify-center rounded-xl bg-[#0E72ED] px-5 text-sm font-semibold text-white transition hover:bg-[#1A7FF5]"
          >
            Back to Fluentra
          </button>
        </div>
      </div>
    );
  }

  if (loadingInfo || !authReady) {
    return (
      <div className="flex min-h-[100dvh] flex-col items-center justify-center gap-3 bg-[#131518] text-slate-300">
        <Loader2 className="h-7 w-7 animate-spin text-[#0E72ED]" />
        <p className="text-xs text-slate-400">Connecting...</p>
      </div>
    );
  }

  if (loadError || !meeting) {
    return (
      <div className="flex min-h-[100dvh] items-center justify-center bg-[#131518] p-4 text-slate-100">
        <div className="w-full max-w-md rounded-2xl border border-white/10 bg-[#1B1F24] p-7 text-center shadow-2xl">
          <AlertTriangle className="mx-auto mb-3 h-9 w-9 text-amber-400" />
          <h1 className="text-lg font-semibold text-white">Meeting Not Found</h1>
          <p className="mt-2 text-sm text-slate-400">
            {loadError || 'This meeting link is invalid or has expired.'}
          </p>
          <button
            type="button"
            onClick={onExitToApp}
            className="mt-6 inline-flex min-h-[44px] w-full items-center justify-center gap-2 rounded-xl border border-white/10 bg-white/[0.05] px-5 text-sm font-semibold text-white hover:bg-white/[0.1]"
          >
            <ArrowLeft className="h-4 w-4" /> Back to Fluentra
          </button>
        </div>
      </div>
    );
  }

  // ===== STAGE 1: /meet/:meetingId (Clean Zoom Web Entry) =====
  if (stage === 'entry') {
    const blockedEnded = meeting.status === 'ended' || meeting.isExpired;
    const mustSignIn = !currentUser && (meeting.requireAuth || !meeting.allowGuests);

    return (
      <div className="flex min-h-[100dvh] flex-col bg-[#131518] text-slate-100">
        <header className="flex items-center justify-between border-b border-white/[0.08] px-5 py-3">
          <button
            type="button"
            onClick={onExitToApp}
            className="text-sm font-bold tracking-tight text-white whitespace-nowrap"
          >
            Fluentra
          </button>

          {!currentUser ? (
            <button
              type="button"
              onClick={onOpenAuth}
              className="text-xs font-semibold text-[#6BA8FF] hover:text-white whitespace-nowrap"
            >
              Sign In
            </button>
          ) : (
            <span className="max-w-[160px] truncate text-xs text-slate-300">
              {currentUser.displayName}
            </span>
          )}
        </header>

        <main className="flex flex-1 items-center justify-center p-4">
          <div className="w-full max-w-md rounded-2xl border border-white/10 bg-[#1B1F24] p-6 shadow-2xl sm:p-7">
            <div className="flex items-center gap-3.5">
              {safeExternalUrl(meeting.hostAvatarUrl, '') ? (
                <img
                  src={safeExternalUrl(meeting.hostAvatarUrl, '')}
                  alt={meeting.hostName}
                  className="h-11 w-11 rounded-full border border-white/10 object-cover"
                />
              ) : (
                <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full bg-[#0E72ED]/20 text-xs font-bold text-[#6BA8FF]">
                  {initialsOf(meeting.hostName)}
                </div>
              )}
              <div className="min-w-0">
                <h1 className="truncate text-lg font-semibold text-white">{meeting.title}</h1>
                <p className="mt-0.5 truncate text-xs text-slate-400">
                  Hosted by {meeting.hostName} · ID{' '}
                  <span className="font-mono tabular-nums text-slate-300">{meeting.meetingId}</span>
                </p>
              </div>
            </div>

            <div className="mt-3 flex flex-wrap items-center gap-2 text-xs text-slate-400">
              <span>{meeting.participantCount} in meeting</span>
              {meeting.waitingRoomEnabled && (
                <>
                  <span>·</span>
                  <span>Waiting Room on</span>
                </>
              )}
              {meeting.requiresPasscode && (
                <>
                  <span>·</span>
                  <span>Passcode required</span>
                </>
              )}
              {meeting.locked && (
                <>
                  <span>·</span>
                  <span className="text-amber-300">Meeting locked</span>
                </>
              )}
            </div>

            {blockedEnded ? (
              <div className="mt-6 border-t border-white/[0.08] pt-5 text-center">
                <p className="text-sm text-rose-200">
                  {meeting.isExpired
                    ? 'This meeting link has expired.'
                    : 'This meeting has already ended.'}
                </p>
                <button
                  type="button"
                  onClick={onExitToApp}
                  className="mt-4 inline-flex min-h-[44px] w-full items-center justify-center rounded-xl bg-white/10 px-5 text-sm font-semibold text-white hover:bg-white/15"
                >
                  Return to Fluentra
                </button>
              </div>
            ) : mustSignIn ? (
              <div className="mt-6 space-y-4 border-t border-white/[0.08] pt-5">
                <p className="text-xs text-slate-300">
                  The host requires participants to sign in with a Fluentra account before joining.
                </p>
                <button
                  type="button"
                  onClick={onOpenAuth}
                  className="inline-flex min-h-[44px] w-full items-center justify-center gap-2 rounded-xl bg-[#0E72ED] px-5 text-sm font-semibold text-white hover:bg-[#1A7FF5]"
                >
                  <LogIn className="h-4 w-4" /> Sign in to Join
                </button>
              </div>
            ) : (
              <form onSubmit={handleEntryContinue} className="mt-6 space-y-4 border-t border-white/[0.08] pt-5">
                {!currentUser && (
                  <div>
                    <label className="mb-1.5 block text-xs font-medium text-slate-300">
                      Your Name
                    </label>
                    <input
                      type="text"
                      value={guestName}
                      onChange={(e) => setGuestName(e.target.value)}
                      maxLength={60}
                      required
                      placeholder="Enter your name"
                      className="min-h-[44px] w-full rounded-xl border border-white/10 bg-[#111317] px-3.5 text-sm text-white placeholder-slate-500 outline-none focus:border-[#0E72ED]"
                    />
                  </div>
                )}

                {meeting.requiresPasscode && !meeting.isHost && !meeting.isCoHost && (
                  <div>
                    <label className="mb-1.5 block text-xs font-medium text-slate-300">
                      Meeting Passcode
                    </label>
                    <input
                      type="text"
                      value={passcode}
                      onChange={(e) => setPasscode(e.target.value)}
                      maxLength={32}
                      required
                      placeholder="Enter passcode"
                      className="min-h-[44px] w-full rounded-xl border border-white/10 bg-[#111317] px-3.5 font-mono text-sm text-white placeholder-slate-500 outline-none focus:border-[#0E72ED]"
                    />
                  </div>
                )}

                {joinError && (
                  <p className="rounded-xl border border-rose-500/40 bg-rose-500/10 px-3.5 py-2 text-xs text-rose-200">
                    {joinError}
                  </p>
                )}

                <button
                  type="submit"
                  disabled={joining}
                  className="inline-flex min-h-[46px] w-full items-center justify-center gap-2 rounded-xl bg-[#0E72ED] px-5 text-sm font-semibold text-white transition hover:bg-[#1A7FF5] disabled:opacity-60"
                >
                  {joining ? (
                    <>
                      <Loader2 className="h-4 w-4 animate-spin" /> Joining...
                    </>
                  ) : currentUser ? (
                    'Continue'
                  ) : (
                    'Join as Guest'
                  )}
                </button>

                {!currentUser && (
                  <button
                    type="button"
                    onClick={onOpenAuth}
                    className="block w-full text-center text-xs font-medium text-slate-400 hover:text-white"
                  >
                    Or sign in with Fluentra
                  </button>
                )}
              </form>
            )}

            <div className="mt-5 flex items-center justify-between border-t border-white/[0.08] pt-3.5 text-xs text-slate-400">
              <button
                type="button"
                onClick={handleCopyLink}
                className="inline-flex items-center gap-1.5 hover:text-white"
              >
                {copiedBadge === 'link' ? (
                  <Check className="h-3.5 w-3.5 text-emerald-400" />
                ) : (
                  <Link2 className="h-3.5 w-3.5" />
                )}
                {copiedBadge === 'link' ? 'Copied' : 'Copy Link'}
              </button>
              <button
                type="button"
                onClick={handleShareInvite}
                className="inline-flex items-center gap-1.5 hover:text-white"
              >
                {copiedBadge === 'share' ? (
                  <Check className="h-3.5 w-3.5 text-emerald-400" />
                ) : (
                  <Share2 className="h-3.5 w-3.5" />
                )}
                Share
              </button>
            </div>
          </div>
        </main>
      </div>
    );
  }

  // ===== STAGE 2: /meet/:meetingId/lobby (Zoom Pre-Join Preview) =====
  if (stage === 'lobby') {
    return (
      <div className="flex min-h-[100dvh] flex-col bg-[#131518] text-slate-100">
        <header className="flex items-center justify-between border-b border-white/[0.08] px-5 py-3">
          <button
            type="button"
            onClick={() => onNavigateStage('entry')}
            className="inline-flex items-center gap-1.5 text-xs font-medium text-slate-300 hover:text-white"
          >
            <ArrowLeft className="h-3.5 w-3.5" /> Back
          </button>
          <span className="font-mono text-xs tabular-nums text-slate-400">
            ID {meeting.meetingId}
          </span>
        </header>

        <main className="mx-auto flex w-full max-w-4xl flex-1 flex-col items-center justify-center gap-7 p-4 lg:flex-row">
          {/* Zoom-style Centered Preview Stage */}
          <div className="w-full flex-1">
            <div className="relative aspect-video w-full overflow-hidden rounded-2xl border border-white/10 bg-[#1B1F24] shadow-2xl">
              {!lobbyCamOff ? (
                <video
                  ref={previewVideoRef}
                  autoPlay
                  playsInline
                  muted
                  className="h-full w-full -scale-x-100 object-cover"
                />
              ) : (
                <div className="flex h-full w-full flex-col items-center justify-center gap-2 bg-[#1B1F24]">
                  <div className="flex h-20 w-20 items-center justify-center rounded-full bg-[#0E72ED]/20 text-xl font-bold text-[#6BA8FF]">
                    {initialsOf(session?.displayName || 'You')}
                  </div>
                  <p className="text-xs text-slate-400">{session?.displayName}</p>
                </div>
              )}

              {/* Bottom Floating Zoom Mic / Cam Bar inside preview */}
              <div className="absolute inset-x-0 bottom-0 flex items-center justify-between bg-gradient-to-t from-black/80 via-black/35 to-transparent px-4 py-3">
                <span className="truncate text-xs font-medium text-white">
                  {session?.displayName || 'You'}
                  {session?.isGuest ? ' (Guest)' : ''}
                </span>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => setLobbyMicMuted((m) => !m)}
                    className={`flex h-10 w-10 items-center justify-center rounded-full transition ${
                      lobbyMicMuted
                        ? 'bg-[#E02828] text-white'
                        : 'bg-black/60 text-white hover:bg-black/80'
                    }`}
                    aria-label={lobbyMicMuted ? 'Unmute' : 'Mute'}
                  >
                    {lobbyMicMuted ? <MicOff className="h-4 w-4" /> : <Mic className="h-4 w-4" />}
                  </button>
                  <button
                    type="button"
                    onClick={() => setLobbyCamOff((c) => !c)}
                    className={`flex h-10 w-10 items-center justify-center rounded-full transition ${
                      lobbyCamOff
                        ? 'bg-[#E02828] text-white'
                        : 'bg-black/60 text-white hover:bg-black/80'
                    }`}
                    aria-label={lobbyCamOff ? 'Start Video' : 'Stop Video'}
                  >
                    {lobbyCamOff ? (
                      <VideoOff className="h-4 w-4" />
                    ) : (
                      <Video className="h-4 w-4" />
                    )}
                  </button>
                </div>
              </div>
            </div>

            {previewError && <p className="mt-2.5 text-xs text-amber-300">{previewError}</p>}

            {(audioInputs.length > 0 || videoInputs.length > 0) && (
              <div className="mt-3 grid grid-cols-1 gap-2.5 sm:grid-cols-2">
                {audioInputs.length > 0 && (
                  <select
                    value={selectedAudioId}
                    onChange={(e) => setSelectedAudioId(e.target.value)}
                    aria-label="Select Microphone"
                    className="min-h-[40px] w-full rounded-xl border border-white/10 bg-[#1B1F24] px-3 text-xs text-slate-200 outline-none focus:border-[#0E72ED]"
                  >
                    {audioInputs.map((d, idx) => (
                      <option key={d.deviceId || idx} value={d.deviceId}>
                        {d.label || `Microphone ${idx + 1}`}
                      </option>
                    ))}
                  </select>
                )}
                {videoInputs.length > 0 && (
                  <select
                    value={selectedVideoId}
                    onChange={(e) => setSelectedVideoId(e.target.value)}
                    aria-label="Select Camera"
                    className="min-h-[40px] w-full rounded-xl border border-white/10 bg-[#1B1F24] px-3 text-xs text-slate-200 outline-none focus:border-[#0E72ED]"
                  >
                    {videoInputs.map((d, idx) => (
                      <option key={d.deviceId || idx} value={d.deviceId}>
                        {d.label || `Camera ${idx + 1}`}
                      </option>
                    ))}
                  </select>
                )}
              </div>
            )}
          </div>

          {/* Right Action Column */}
          <div className="w-full max-w-xs space-y-5 text-center lg:text-left">
            <div>
              <h1 className="text-xl font-semibold text-white">{meeting.title}</h1>
              <p className="mt-1 text-xs text-slate-400">
                Host: {meeting.hostName} · {meeting.participantCount} in room
              </p>
              {session?.entryState === 'waiting' && (
                <p className="mt-2 text-xs text-amber-300">
                  Waiting room is enabled — the host will admit you.
                </p>
              )}
            </div>

            <button
              type="button"
              onClick={handleEnterRoomFromLobby}
              className="inline-flex min-h-[46px] w-full items-center justify-center rounded-xl bg-[#0E72ED] px-6 text-sm font-semibold text-white transition hover:bg-[#1A7FF5]"
            >
              {session?.entryState === 'waiting' ? 'Enter Waiting Room' : 'Join Meeting'}
            </button>

            <div className="flex items-center justify-center gap-5 text-xs text-slate-400 lg:justify-start">
              <button type="button" onClick={handleCopyLink} className="hover:text-white">
                {copiedBadge === 'link' ? 'Link Copied' : 'Copy Link'}
              </button>
              <button type="button" onClick={handleCopyInvite} className="hover:text-white">
                {copiedBadge === 'invite' ? 'Invite Copied' : 'Copy Invite'}
              </button>
              <button type="button" onClick={handleShareInvite} className="hover:text-white">
                Share
              </button>
            </div>
          </div>
        </main>
      </div>
    );
  }

  // ===== STAGE 3: /meet/:meetingId/room =====
  if (connState === 'waiting') {
    return (
      <div className="flex min-h-[100dvh] flex-col items-center justify-center bg-[#131518] p-4 text-slate-100">
        <div className="w-full max-w-md rounded-2xl border border-white/10 bg-[#1B1F24] p-7 text-center shadow-2xl">
          <Clock className="mx-auto mb-3 h-8 w-8 animate-pulse text-[#0E72ED]" />
          <h1 className="text-lg font-semibold text-white">Waiting for the host to let you in</h1>
          <p className="mt-2 text-sm text-slate-400">
            {meeting.title} · Hosted by {meeting.hostName}
          </p>
          <button
            type="button"
            onClick={handleLeaveRoom}
            className="mt-6 inline-flex min-h-[42px] w-full items-center justify-center rounded-xl border border-white/10 bg-white/[0.05] text-sm font-medium text-white hover:bg-white/[0.1]"
          >
            Leave
          </button>
        </div>
      </div>
    );
  }

  const toggleMenu = (target: typeof openMenu) => {
    setOpenMenu((prev) => (prev === target ? 'none' : target));
  };

  return (
    <div className="relative flex h-[100dvh] flex-col overflow-hidden bg-[#111315] text-slate-100">
      {/* Zoom Minimal Top Bar (44px) */}
      <header className="relative z-30 flex h-11 shrink-0 items-center justify-between border-b border-white/[0.07] bg-[#16181C] px-3 sm:px-4">
        <div className="flex min-w-0 items-center gap-2">
          {/* Zoom Green Shield Info Popover Trigger */}
          <button
            type="button"
            onClick={() => toggleMenu('info')}
            className="flex h-7 w-7 shrink-0 items-center justify-center rounded-md bg-emerald-500/15 text-emerald-400 transition hover:bg-emerald-500/25"
            title="Meeting Information"
            aria-label="Meeting Information"
          >
            <ShieldCheck className="h-4 w-4" />
          </button>
          <span className="truncate text-xs font-medium text-slate-200 sm:text-sm">
            {meeting.title}
          </span>
          {meeting.locked && (
            <span className="inline-flex items-center gap-1 text-[11px] text-amber-300 whitespace-nowrap">
              <Lock className="h-3 w-3" /> Locked
            </span>
          )}
          {connState === 'reconnecting' && (
            <span className="text-[11px] text-amber-300 whitespace-nowrap">Reconnecting...</span>
          )}
        </div>

        <div className="flex shrink-0 items-center gap-1.5">
          {isModerator && waitingList.length > 0 && (
            <button
              type="button"
              onClick={() => setSidePanel('participants')}
              className="rounded-md bg-amber-500 px-2 py-1 text-[11px] font-semibold text-slate-950 hover:bg-amber-400 whitespace-nowrap"
            >
              Admit ({waitingList.length})
            </button>
          )}
          <button
            type="button"
            onClick={() => setViewMode((v) => (v === 'gallery' ? 'speaker' : 'gallery'))}
            className="inline-flex h-7 items-center gap-1 rounded-md border border-white/10 bg-white/[0.04] px-2 text-[11px] font-medium text-slate-200 hover:bg-white/[0.09] whitespace-nowrap"
            title="Switch View"
          >
            {viewMode === 'gallery' ? (
              <>
                <Rows3 className="h-3.5 w-3.5" /> <span className="hidden sm:inline">Speaker</span>
              </>
            ) : (
              <>
                <LayoutGrid className="h-3.5 w-3.5" /> <span className="hidden sm:inline">Gallery</span>
              </>
            )}
          </button>
          {/* Mobile Top-Right Red End/Leave (Zoom Mobile Standard) */}
          <button
            type="button"
            onClick={() => toggleMenu('leave')}
            className="flex sm:hidden h-7 items-center gap-1 rounded-md bg-[#E02828] px-2.5 text-[11px] font-bold text-white transition hover:bg-[#F03838]"
          >
            <span>{isHost ? 'End' : 'Leave'}</span>
            <ChevronDown className="h-3 w-3" />
          </button>
        </div>

        {/* Meeting Info Popover (Zoom Green Shield Popup) */}
        {openMenu === 'info' && (
          <div className="absolute left-3 top-12 z-50 w-72 rounded-xl border border-white/10 bg-[#1B1F24] p-4 text-xs shadow-2xl">
            <div className="flex items-start justify-between gap-2">
              <div className="min-w-0">
                <p className="truncate font-semibold text-white">{meeting.title}</p>
                <p className="mt-0.5 text-slate-400">Host: {meeting.hostName}</p>
              </div>
              <button
                type="button"
                onClick={() => setOpenMenu('none')}
                className="text-slate-400 hover:text-white"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            </div>
            <div className="mt-3 space-y-1.5 border-t border-white/[0.08] pt-3 text-slate-300">
              <div className="flex justify-between">
                <span className="text-slate-400">Meeting ID</span>
                <span className="font-mono tabular-nums text-white">{meeting.meetingId}</span>
              </div>
              {meeting.passcodePreview && (
                <div className="flex justify-between">
                  <span className="text-slate-400">Passcode</span>
                  <span className="font-mono tabular-nums text-white">
                    {meeting.passcodePreview}
                  </span>
                </div>
              )}
            </div>
            <div className="mt-3 flex gap-2">
              <button
                type="button"
                onClick={handleCopyLink}
                className="flex-1 rounded-lg bg-[#0E72ED] py-1.5 font-semibold text-white hover:bg-[#1A7FF5]"
              >
                {copiedBadge === 'link' ? 'Copied' : 'Copy Link'}
              </button>
              <button
                type="button"
                onClick={handleCopyInvite}
                className="flex-1 rounded-lg border border-white/10 bg-white/[0.05] py-1.5 font-semibold text-white hover:bg-white/[0.1]"
              >
                {copiedBadge === 'invite' ? 'Copied' : 'Copy Invite'}
              </button>
            </div>
          </div>
        )}
      </header>

      {/* Main Video Stage + Right Panel */}
      <div className="relative flex min-h-0 flex-1 overflow-hidden">
        <main
          className="flex min-w-0 flex-1 flex-col overflow-y-auto p-2.5 sm:p-4"
          onClick={() => {
            if (openMenu !== 'none') setOpenMenu('none');
          }}
        >
          {toast && (
            <div className="fixed left-1/2 top-14 z-50 flex -translate-x-1/2 items-center gap-2.5 rounded-xl border border-white/10 bg-[#14171D]/95 px-4 py-2.5 text-xs font-medium text-white shadow-2xl backdrop-blur-md">
              <span>{toast}</span>
              {/new (browser )?tab|embedded|standalone/i.test(toast) && (
                <a
                  href={typeof window !== 'undefined' ? window.location.href : '#'}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="rounded-lg bg-[#0E72ED] px-2.5 py-1 text-[11px] font-semibold text-white transition hover:bg-[#1A7FF5] whitespace-nowrap"
                >
                  Open in New Tab
                </a>
              )}
            </div>
          )}

          {/* Screen Share Spotlight or Speaker View */}
          {screenShareTile ? (
            <div className="flex flex-1 flex-col gap-2.5">
              <div className="relative min-h-[260px] flex-1 overflow-hidden rounded-xl border border-white/10 bg-black">
                <VideoSurface videoEl={screenShareTile.screenEl} objectFit="contain" />
                <div className="absolute left-3 top-3 rounded bg-black/75 px-2.5 py-1 text-[11px] font-medium text-emerald-300">
                  {screenShareTile.displayName} is sharing screen
                </div>
              </div>
              <div className="grid grid-cols-2 gap-2 sm:grid-cols-4 lg:grid-cols-6">
                {tiles.map((tile) => (
                  <ParticipantTileView key={tile.participantId} tile={tile} compact />
                ))}
              </div>
            </div>
          ) : viewMode === 'speaker' && activeSpeakerTile && tiles.length > 1 ? (
            <div className="flex flex-1 flex-col gap-2.5">
              <div className="grid grid-cols-3 gap-2 sm:grid-cols-5 lg:grid-cols-6">
                {tiles
                  .filter((t) => t.participantId !== activeSpeakerTile.participantId)
                  .map((tile) => (
                    <ParticipantTileView key={tile.participantId} tile={tile} compact />
                  ))}
              </div>
              <div className="flex min-h-[260px] flex-1 items-center justify-center">
                <div className="aspect-video w-full max-w-5xl">
                  <ParticipantTileView tile={activeSpeakerTile} />
                </div>
              </div>
            </div>
          ) : (
            <div className={`grid w-full flex-1 content-center gap-2.5 ${gridClass}`}>
              {tiles.map((tile) => (
                <ParticipantTileView key={tile.participantId} tile={tile} />
              ))}
            </div>
          )}
        </main>

        {/* Clean Zoom-style Right Side Panel (People or Chat) */}
        {sidePanel !== 'none' && (
          <aside className="absolute inset-y-0 right-0 z-40 flex w-full max-w-[320px] flex-col border-l border-white/[0.08] bg-[#191C21] shadow-2xl sm:static">
            <div className="flex h-11 shrink-0 items-center justify-between border-b border-white/[0.08] px-4">
              <span className="text-xs font-semibold text-white">
                {sidePanel === 'participants'
                  ? `Participants (${participants.length || tiles.length})`
                  : 'Meeting Chat'}
              </span>
              <button
                type="button"
                onClick={() => setSidePanel('none')}
                className="rounded p-1 text-slate-400 hover:bg-white/[0.08] hover:text-white"
                aria-label="Close panel"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="flex-1 overflow-y-auto p-3">
              {sidePanel === 'participants' ? (
                <div className="space-y-3">
                  {isModerator && waitingList.length > 0 && (
                    <div className="border-b border-white/[0.08] pb-3">
                      <div className="mb-2 flex items-center justify-between text-xs">
                        <span className="font-semibold text-amber-300">
                          Waiting ({waitingList.length})
                        </span>
                        <button
                          type="button"
                          onClick={() => clientRef.current?.sendWaitingDecision('admit_all')}
                          className="font-semibold text-[#6BA8FF] hover:text-white"
                        >
                          Admit all
                        </button>
                      </div>
                      <div className="space-y-1.5">
                        {waitingList.map((w) => (
                          <div
                            key={w.participantId}
                            className="flex items-center justify-between gap-2 rounded-lg bg-white/[0.04] px-2.5 py-2"
                          >
                            <div className="min-w-0">
                              <p className="truncate text-xs font-medium text-white">
                                {w.displayName}
                              </p>
                              <p className="text-[11px] text-slate-400">
                                {w.isGuest ? 'Guest' : 'Member'}
                              </p>
                            </div>
                            <div className="flex shrink-0 gap-1.5">
                              <button
                                type="button"
                                onClick={() =>
                                  clientRef.current?.sendWaitingDecision('admit', w.participantId)
                                }
                                className="rounded bg-[#0E72ED] px-2 py-1 text-[11px] font-semibold text-white hover:bg-[#1A7FF5]"
                              >
                                Admit
                              </button>
                              <button
                                type="button"
                                onClick={() =>
                                  clientRef.current?.sendWaitingDecision('reject', w.participantId)
                                }
                                className="rounded bg-white/[0.08] px-2 py-1 text-[11px] font-medium text-slate-200 hover:bg-rose-600 hover:text-white"
                              >
                                Remove
                              </button>
                            </div>
                          </div>
                        ))}
                      </div>
                    </div>
                  )}

                  <div className="divide-y divide-white/[0.05]">
                    {participants.map((p) => {
                      const isSelf = p.participantId === session?.participantId;
                      return (
                        <div
                          key={p.participantId}
                          className="flex items-center justify-between gap-2 py-2.5"
                        >
                          <div className="flex min-w-0 items-center gap-2.5">
                            <div className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-white/10 text-[11px] font-semibold text-slate-200">
                              {initialsOf(p.displayName)}
                            </div>
                            <div className="min-w-0">
                              <p className="truncate text-xs font-medium text-white">
                                {p.displayName}
                                {isSelf ? ' (Me)' : ''}
                              </p>
                              <p className="text-[11px] text-slate-400 capitalize">
                                {p.role === 'cohost' ? 'Co-host' : p.role}
                                {p.isGuest ? ' · Guest' : ''}
                              </p>
                            </div>
                          </div>

                          <div className="flex shrink-0 items-center gap-1">
                            {p.micMuted ? (
                              <MicOff className="h-3.5 w-3.5 text-rose-400" />
                            ) : (
                              <Mic className="h-3.5 w-3.5 text-slate-300" />
                            )}
                            {isModerator && !isSelf && p.role !== 'host' && (
                              <>
                                <button
                                  type="button"
                                  onClick={() => clientRef.current?.muteParticipant(p.participantId)}
                                  className="rounded px-1.5 py-1 text-[10px] text-slate-300 hover:bg-white/10"
                                  title="Mute"
                                >
                                  <VolumeX className="h-3.5 w-3.5" />
                                </button>
                                {isHost && (
                                  <button
                                    type="button"
                                    onClick={() =>
                                      clientRef.current?.setCoHost(
                                        p.participantId,
                                        p.role !== 'cohost'
                                      )
                                    }
                                    className={`rounded px-1.5 py-1 text-[10px] hover:bg-white/10 ${
                                      p.role === 'cohost' ? 'text-[#6BA8FF]' : 'text-slate-300'
                                    }`}
                                    title={p.role === 'cohost' ? 'Revoke Co-Host' : 'Make Co-Host'}
                                  >
                                    <Crown className="h-3.5 w-3.5" />
                                  </button>
                                )}
                                <button
                                  type="button"
                                  onClick={() =>
                                    clientRef.current?.removeParticipant(p.participantId)
                                  }
                                  className="rounded px-1.5 py-1 text-[10px] text-rose-300 hover:bg-rose-500/20"
                                  title="Remove"
                                >
                                  <X className="h-3.5 w-3.5" />
                                </button>
                              </>
                            )}
                          </div>
                        </div>
                      );
                    })}
                  </div>
                </div>
              ) : (
                <div className="flex h-full flex-col space-y-2.5">
                  {chatMessages.length === 0 ? (
                    <p className="py-12 text-center text-xs text-slate-500">
                      Messages sent here are visible to everyone in the meeting.
                    </p>
                  ) : (
                    chatMessages.map((msg) => {
                      const mine = msg.participantId === session?.participantId;
                      return (
                        <div key={msg.id} className="text-xs">
                          <div className="flex items-baseline justify-between gap-2 text-[11px]">
                            <span
                              className={`font-semibold ${mine ? 'text-[#6BA8FF]' : 'text-slate-200'}`}
                            >
                              {mine ? 'You' : msg.senderName}
                            </span>
                            <span className="tabular-nums text-[10px] text-slate-500">
                              {new Date(msg.ts).toLocaleTimeString([], {
                                hour: '2-digit',
                                minute: '2-digit',
                              })}
                            </span>
                          </div>
                          <p className="mt-0.5 break-words text-slate-300">{msg.text}</p>
                        </div>
                      );
                    })
                  )}
                  <div ref={chatBottomRef} />
                </div>
              )}
            </div>

            {sidePanel === 'participants' && isModerator && (
              <div className="flex items-center justify-between border-t border-white/[0.08] px-3 py-2.5">
                <button
                  type="button"
                  onClick={() => setInviteOpen(true)}
                  className="text-xs font-medium text-[#6BA8FF] hover:text-white"
                >
                  Invite
                </button>
                <button
                  type="button"
                  onClick={() => clientRef.current?.muteAll()}
                  className="text-xs font-medium text-slate-300 hover:text-white"
                >
                  Mute All
                </button>
              </div>
            )}

            {sidePanel === 'chat' && (
              <form onSubmit={handleSendChat} className="border-t border-white/[0.08] p-3">
                <div className="flex items-center gap-2">
                  <input
                    type="text"
                    value={chatInput}
                    onChange={(e) => setChatInput(e.target.value)}
                    maxLength={600}
                    placeholder="Type message here..."
                    className="min-h-[38px] min-w-0 flex-1 rounded-lg border border-white/10 bg-[#111317] px-3 text-xs text-white placeholder-slate-500 outline-none focus:border-[#0E72ED]"
                  />
                  <button
                    type="submit"
                    className="flex h-[38px] w-[38px] shrink-0 items-center justify-center rounded-lg bg-[#0E72ED] text-white hover:bg-[#1A7FF5]"
                    aria-label="Send"
                  >
                    <Send className="h-3.5 w-3.5" />
                  </button>
                </div>
              </form>
            )}
          </aside>
        )}
      </div>

      {/* Authentic Zoom Bottom Control Bar */}
      <footer className="relative z-40 flex h-16 shrink-0 items-center justify-between border-t border-white/[0.08] bg-[#181A1E] px-2 sm:px-4">
        {/* Mobile Zoom 5-Action Bottom Toolbar (< sm screens) */}
        <div className="flex sm:hidden w-full items-center justify-around">
          {/* 1. Mute / Unmute */}
          <button
            type="button"
            onClick={() => void handleToggleMic()}
            className={`flex min-h-[48px] min-w-[54px] flex-col items-center justify-center rounded-xl px-1 transition active:bg-white/[0.1] ${
              micMuted ? 'text-[#E02828]' : 'text-slate-200'
            }`}
          >
            {micMuted ? <MicOff className="h-5 w-5" /> : <Mic className="h-5 w-5" />}
            <span className="mt-1 text-[10px] font-medium">{micMuted ? 'Unmute' : 'Mute'}</span>
          </button>

          {/* 2. Video */}
          <button
            type="button"
            onClick={() => void handleToggleCam()}
            className={`flex min-h-[48px] min-w-[54px] flex-col items-center justify-center rounded-xl px-1 transition active:bg-white/[0.1] ${
              camOff ? 'text-[#E02828]' : 'text-slate-200'
            }`}
          >
            {camOff ? <VideoOff className="h-5 w-5" /> : <Video className="h-5 w-5" />}
            <span className="mt-1 text-[10px] font-medium">{camOff ? 'Start Video' : 'Stop Video'}</span>
          </button>

          {/* 3. Share */}
          <button
            type="button"
            onClick={() => toggleMenu('share')}
            className={`flex min-h-[48px] min-w-[54px] flex-col items-center justify-center rounded-xl px-1 text-emerald-400 transition active:bg-white/[0.1] ${
              screenSharing ? 'bg-emerald-500/15' : ''
            }`}
          >
            <MonitorUp className="h-5 w-5" />
            <span className="mt-1 text-[10px] font-medium">
              {screenSharing ? 'Sharing' : 'Share'}
            </span>
          </button>

          {/* 4. Participants */}
          <button
            type="button"
            onClick={() => setSidePanel((p) => (p === 'participants' ? 'none' : 'participants'))}
            className={`relative flex min-h-[48px] min-w-[54px] flex-col items-center justify-center rounded-xl px-1 text-slate-200 transition active:bg-white/[0.1] ${
              sidePanel === 'participants' ? 'bg-white/[0.12]' : ''
            }`}
          >
            <Users className="h-5 w-5" />
            <span className="mt-1 text-[10px] tabular-nums font-medium">
              Participants ({participants.length || tiles.length})
            </span>
          </button>

          {/* 5. More */}
          <button
            type="button"
            onClick={() => toggleMenu('more')}
            className={`relative flex min-h-[48px] min-w-[54px] flex-col items-center justify-center rounded-xl px-1 text-slate-200 transition active:bg-white/[0.1] ${
              openMenu === 'more' ? 'bg-white/[0.12]' : ''
            }`}
          >
            <MoreHorizontal className="h-5 w-5" />
            <span className="mt-1 text-[10px] font-medium">More</span>
            {(unreadChat > 0 || handRaised) && (
              <span className="absolute right-2.5 top-1.5 h-2 w-2 rounded-full bg-[#0E72ED]" />
            )}
          </button>
        </div>

        {/* Desktop Zoom Web Toolbar (>= sm screens) */}
        <div className="hidden sm:flex items-center gap-1">
          <div className="flex items-center">
            <button
              type="button"
              onClick={() => void handleToggleMic()}
              className="flex min-h-[48px] min-w-[48px] flex-col items-center justify-center rounded-lg px-2 text-slate-200 transition hover:bg-white/[0.08]"
            >
              {micMuted ? (
                <MicOff className="h-5 w-5 text-[#E02828]" />
              ) : (
                <Mic className="h-5 w-5" />
              )}
              <span className="mt-1 text-[10px]">
                {micMuted ? 'Unmute' : 'Mute'}
              </span>
            </button>
            {audioInputs.length > 0 && (
              <button
                type="button"
                onClick={() => toggleMenu('audio')}
                className="h-8 w-5 items-center justify-center rounded text-slate-400 hover:bg-white/[0.08] hover:text-white flex"
                aria-label="Select Microphone"
              >
                <ChevronUp className="h-3.5 w-3.5" />
              </button>
            )}
          </div>

          <div className="flex items-center">
            <button
              type="button"
              onClick={() => void handleToggleCam()}
              className="flex min-h-[48px] min-w-[48px] flex-col items-center justify-center rounded-lg px-2 text-slate-200 transition hover:bg-white/[0.08]"
            >
              {camOff ? (
                <VideoOff className="h-5 w-5 text-[#E02828]" />
              ) : (
                <Video className="h-5 w-5" />
              )}
              <span className="mt-1 text-[10px]">
                {camOff ? 'Start Video' : 'Stop Video'}
              </span>
            </button>
            {videoInputs.length > 0 && (
              <button
                type="button"
                onClick={() => toggleMenu('video')}
                className="h-8 w-5 items-center justify-center rounded text-slate-400 hover:bg-white/[0.08] hover:text-white flex"
                aria-label="Select Camera"
              >
                <ChevronUp className="h-3.5 w-3.5" />
              </button>
            )}
          </div>
        </div>

        {/* Center (Desktop only): Security, Participants, Chat, Share Screen, Hand, Invite */}
        <div className="relative hidden sm:flex items-center gap-1 sm:gap-1.5">
          {isModerator && (
            <button
              type="button"
              onClick={() => toggleMenu('security')}
              className={`flex min-h-[48px] min-w-[44px] flex-col items-center justify-center rounded-lg px-2 text-slate-200 transition hover:bg-white/[0.08] ${
                openMenu === 'security' ? 'bg-white/[0.12]' : ''
              }`}
              title="Security"
            >
              <ShieldCheck className="h-5 w-5" />
              <span className="mt-1 text-[10px]">Security</span>
            </button>
          )}

          <button
            type="button"
            onClick={() => setSidePanel((p) => (p === 'participants' ? 'none' : 'participants'))}
            className={`relative flex min-h-[48px] min-w-[44px] flex-col items-center justify-center rounded-lg px-2 text-slate-200 transition hover:bg-white/[0.08] ${
              sidePanel === 'participants' ? 'bg-white/[0.12]' : ''
            }`}
            title="Participants"
          >
            <Users className="h-5 w-5" />
            <span className="mt-1 text-[10px] tabular-nums">
              Participants ({participants.length || tiles.length})
            </span>
          </button>

          <button
            type="button"
            onClick={() => setSidePanel((p) => (p === 'chat' ? 'none' : 'chat'))}
            className={`relative flex min-h-[48px] min-w-[44px] flex-col items-center justify-center rounded-lg px-2 text-slate-200 transition hover:bg-white/[0.08] ${
              sidePanel === 'chat' ? 'bg-white/[0.12]' : ''
            }`}
            title="Chat"
          >
            <MessageSquare className="h-5 w-5" />
            <span className="mt-1 text-[10px]">Chat</span>
            {unreadChat > 0 && (
              <span className="absolute right-1.5 top-1.5 flex h-4 min-w-[16px] items-center justify-center rounded-full bg-[#0E72ED] px-1 text-[9px] font-bold text-white tabular-nums">
                {unreadChat}
              </span>
            )}
          </button>

          <button
            type="button"
            onClick={() => void handleToggleScreenShare()}
            className={`flex min-h-[48px] min-w-[44px] flex-col items-center justify-center rounded-lg px-2 transition hover:bg-white/[0.08] text-emerald-400 ${
              screenSharing ? 'bg-emerald-500/15' : ''
            }`}
            title="Share Screen"
          >
            <MonitorUp className="h-5 w-5" />
            <span className="mt-1 text-[10px] font-medium">
              {screenSharing ? 'Stop Share' : 'Share Screen'}
            </span>
          </button>

          <button
            type="button"
            onClick={handleToggleHand}
            className={`flex min-h-[48px] min-w-[44px] flex-col items-center justify-center rounded-lg px-2 transition hover:bg-white/[0.08] ${
              handRaised ? 'text-amber-400' : 'text-slate-200'
            }`}
            title="Raise Hand"
          >
            <Hand className="h-5 w-5" />
            <span className="mt-1 text-[10px]">Raise Hand</span>
          </button>

          <button
            type="button"
            onClick={() => setInviteOpen(true)}
            className="flex min-h-[48px] min-w-[44px] flex-col items-center justify-center rounded-lg px-2 text-slate-200 transition hover:bg-white/[0.08]"
            title="Invite"
          >
            <UserPlus className="h-5 w-5" />
            <span className="mt-1 text-[10px]">Invite</span>
          </button>
        </div>

        {/* Far Right (Desktop only): Zoom Red Leave / End Button */}
        <div className="relative hidden sm:flex items-center">
          {isHost ? (
            <>
              <button
                type="button"
                onClick={() => toggleMenu('leave')}
                className="inline-flex min-h-[36px] items-center gap-1 rounded-lg bg-[#E02828] px-3.5 text-xs font-semibold text-white transition hover:bg-[#F03838]"
              >
                <span>End</span>
                <ChevronDown className="h-3.5 w-3.5" />
              </button>
              {openMenu === 'leave' && (
                <div className="absolute bottom-14 right-0 z-50 w-52 rounded-xl border border-white/10 bg-[#1B1F24] p-2 shadow-2xl">
                  <button
                    type="button"
                    onClick={() => void handleEndForEveryone()}
                    className="mb-1.5 flex w-full items-center justify-center rounded-lg bg-[#E02828] px-3 py-2 text-xs font-semibold text-white hover:bg-[#F03838]"
                  >
                    End Meeting for All
                  </button>
                  <button
                    type="button"
                    onClick={handleLeaveRoom}
                    className="flex w-full items-center justify-center rounded-lg bg-white/[0.08] px-3 py-2 text-xs font-medium text-white hover:bg-white/[0.15]"
                  >
                    Leave Meeting
                  </button>
                </div>
              )}
            </>
          ) : (
            <button
              type="button"
              onClick={handleLeaveRoom}
              className="inline-flex min-h-[36px] items-center gap-1.5 rounded-lg bg-[#E02828] px-3.5 text-xs font-semibold text-white transition hover:bg-[#F03838]"
            >
              <span>Leave</span>
            </button>
          )}
        </div>

        {/* Popovers & Drawers */}
        {openMenu === 'audio' && (
          <div className="absolute bottom-16 left-2 sm:left-4 z-50 w-64 rounded-xl border border-white/10 bg-[#1B1F24] p-2 text-xs shadow-2xl space-y-1">
            <p className="px-2 py-1 text-[11px] font-semibold text-slate-400">Select Microphone</p>
            {audioInputs.map((d, i) => (
              <button
                key={d.deviceId || i}
                type="button"
                onClick={() => {
                  setSelectedAudioId(d.deviceId);
                  void clientRef.current?.switchDevice('audioinput', d.deviceId);
                  setOpenMenu('none');
                }}
                className="flex w-full items-center justify-between rounded-lg px-2.5 py-2 text-left text-slate-200 hover:bg-[#0E72ED] hover:text-white"
              >
                <span className="truncate">{d.label || `Microphone ${i + 1}`}</span>
                {selectedAudioId === d.deviceId && <Check className="h-3.5 w-3.5 shrink-0" />}
              </button>
            ))}
            <div className="border-t border-white/[0.08] pt-1 mt-1">
              <button
                type="button"
                onClick={() => {
                  const nextState = !audioConnected;
                  setAudioConnected(nextState);
                  if (!nextState) {
                    setMicMuted(true);
                    clientRef.current?.setMicMuted(true);
                    showToast('Computer audio disconnected. Click Join Audio to reconnect.');
                  } else {
                    showToast('Computer audio reconnected.');
                  }
                  setOpenMenu('none');
                }}
                className="flex w-full items-center gap-2 rounded-lg px-2.5 py-2 text-left font-medium text-amber-300 hover:bg-white/[0.06]"
              >
                <VolumeX className="h-3.5 w-3.5" />
                <span>{audioConnected ? 'Disconnect Audio' : 'Join Computer Audio'}</span>
              </button>
            </div>
          </div>
        )}

        {openMenu === 'video' && (
          <div className="absolute bottom-16 left-16 z-50 w-64 rounded-xl border border-white/10 bg-[#1B1F24] p-2 text-xs shadow-2xl space-y-1">
            <p className="px-2 py-1 text-[11px] font-semibold text-slate-400">Select Camera</p>
            {videoInputs.map((d, i) => (
              <button
                key={d.deviceId || i}
                type="button"
                onClick={() => {
                  setSelectedVideoId(d.deviceId);
                  void clientRef.current?.switchDevice('videoinput', d.deviceId);
                  setOpenMenu('none');
                }}
                className="flex w-full items-center justify-between rounded-lg px-2.5 py-2 text-left text-slate-200 hover:bg-[#0E72ED] hover:text-white"
              >
                <span className="truncate">{d.label || `Camera ${i + 1}`}</span>
                {selectedVideoId === d.deviceId && <Check className="h-3.5 w-3.5 shrink-0" />}
              </button>
            ))}
            <div className="border-t border-white/[0.08] pt-1 mt-1">
              <button
                type="button"
                onClick={() => {
                  setVirtualBgBlurred((v) => !v);
                  setOpenMenu('none');
                  showToast(virtualBgBlurred ? 'Virtual background blur disabled' : 'Virtual background blur enabled');
                }}
                className="flex w-full items-center justify-between rounded-lg px-2.5 py-2 text-left text-slate-200 hover:bg-white/[0.06]"
              >
                <span>Virtual Background Blur</span>
                <span className={`h-2 w-2 rounded-full ${virtualBgBlurred ? 'bg-emerald-400' : 'bg-slate-600'}`} />
              </button>
            </div>
          </div>
        )}

        {openMenu === 'security' && isModerator && (
          <div className="absolute bottom-16 left-1/2 -translate-x-1/2 sm:left-24 sm:translate-x-0 z-50 w-64 rounded-xl border border-white/10 bg-[#1B1F24] p-2 text-xs shadow-2xl">
            <p className="px-2.5 py-1.5 text-[11px] font-semibold text-slate-400">
              Meeting Security
            </p>
            <label className="flex cursor-pointer items-center justify-between rounded-lg px-2.5 py-2 hover:bg-white/[0.06]">
              <span>Lock Meeting</span>
              <input
                type="checkbox"
                checked={Boolean(roomState?.locked)}
                onChange={(e) => void handleHostSetting({ locked: e.target.checked })}
                className="h-4 w-4 accent-[#0E72ED]"
              />
            </label>
            <label className="flex cursor-pointer items-center justify-between rounded-lg px-2.5 py-2 hover:bg-white/[0.06]">
              <span>Enable Waiting Room</span>
              <input
                type="checkbox"
                checked={Boolean(roomState?.waitingRoomEnabled)}
                onChange={(e) =>
                  void handleHostSetting({ waitingRoomEnabled: e.target.checked })
                }
                className="h-4 w-4 accent-[#0E72ED]"
              />
            </label>
            {isHost && (
              <>
                <label className="flex cursor-pointer items-center justify-between rounded-lg px-2.5 py-2 hover:bg-white/[0.06]">
                  <span>Allow Guests</span>
                  <input
                    type="checkbox"
                    checked={Boolean(roomState?.allowGuests && !roomState?.requireAuth)}
                    onChange={(e) =>
                      void handleHostSetting({
                        allowGuests: e.target.checked,
                        ...(e.target.checked ? { requireAuth: false } : {}),
                      })
                    }
                    className="h-4 w-4 accent-[#0E72ED]"
                  />
                </label>
                <label className="flex cursor-pointer items-center justify-between rounded-lg px-2.5 py-2 hover:bg-white/[0.06]">
                  <span>Require Sign-In</span>
                  <input
                    type="checkbox"
                    checked={Boolean(roomState?.requireAuth)}
                    onChange={(e) =>
                      void handleHostSetting({
                        requireAuth: e.target.checked,
                        ...(e.target.checked ? { allowGuests: false } : {}),
                      })
                    }
                    className="h-4 w-4 accent-[#0E72ED]"
                  />
                </label>
              </>
            )}
            <button
              type="button"
              onClick={() => {
                clientRef.current?.muteAll();
                setOpenMenu('none');
              }}
              className="mt-1 flex w-full items-center gap-2 rounded-lg border-t border-white/[0.08] px-2.5 py-2 text-left text-slate-200 hover:bg-white/[0.06]"
            >
              <VolumeX className="h-3.5 w-3.5" /> Mute All Participants
            </button>
          </div>
        )}

        {/* Mobile Leave/End Confirmation Sheet */}
        {openMenu === 'leave' && (
          <div
            className="fixed inset-0 z-50 flex flex-col justify-end bg-black/60 sm:hidden backdrop-blur-sm"
            onClick={() => setOpenMenu('none')}
          >
            <div
              className="w-full rounded-t-2xl border-t border-white/10 bg-[#181B20] p-4 text-slate-100 shadow-2xl"
              onClick={(e) => e.stopPropagation()}
            >
              <div className="flex items-center justify-between border-b border-white/[0.08] pb-3 mb-3">
                <span className="text-sm font-semibold text-white">
                  {isHost ? 'End or Leave Meeting' : 'Leave Meeting'}
                </span>
                <button
                  type="button"
                  onClick={() => setOpenMenu('none')}
                  className="text-slate-400 hover:text-white"
                >
                  <X className="h-4 w-4" />
                </button>
              </div>

              <div className="space-y-2">
                {isHost && (
                  <button
                    type="button"
                    onClick={() => void handleEndForEveryone()}
                    className="flex w-full min-h-[46px] items-center justify-center rounded-xl bg-[#E02828] px-4 text-xs font-semibold text-white hover:bg-[#F03838]"
                  >
                    End Meeting for All
                  </button>
                )}
                <button
                  type="button"
                  onClick={handleLeaveRoom}
                  className="flex w-full min-h-[46px] items-center justify-center rounded-xl border border-white/10 bg-white/[0.06] px-4 text-xs font-medium text-white hover:bg-white/[0.12]"
                >
                  Leave Meeting
                </button>
              </div>
            </div>
          </div>
        )}

        {/* Mobile Zoom More Bottom Sheet */}
        {openMenu === 'more' && (
          <div
            className="fixed inset-0 z-50 flex flex-col justify-end bg-black/60 sm:hidden backdrop-blur-sm"
            onClick={() => setOpenMenu('none')}
          >
            <div
              className="w-full rounded-t-2xl border-t border-white/10 bg-[#181B20] p-4 text-slate-100 shadow-2xl max-h-[75dvh] overflow-y-auto"
              onClick={(e) => e.stopPropagation()}
            >
              <div className="flex items-center justify-between border-b border-white/[0.08] pb-3 mb-3">
                <span className="text-sm font-semibold text-white">Meeting Options</span>
                <button
                  type="button"
                  onClick={() => setOpenMenu('none')}
                  className="text-slate-400 hover:text-white"
                >
                  <X className="h-4 w-4" />
                </button>
              </div>

              <div className="space-y-1 text-xs">
                <button
                  type="button"
                  onClick={() => {
                    setSidePanel('chat');
                    setOpenMenu('none');
                  }}
                  className="flex w-full min-h-[44px] items-center justify-between rounded-xl px-3 py-2.5 text-left text-slate-200 hover:bg-white/[0.06] active:bg-white/[0.1]"
                >
                  <div className="flex items-center gap-2.5">
                    <MessageSquare className="h-4 w-4 text-[#0E72ED]" />
                    <span>In-Meeting Chat</span>
                  </div>
                  {unreadChat > 0 && (
                    <span className="rounded-full bg-[#0E72ED] px-2 py-0.5 text-[10px] font-bold text-white">
                      {unreadChat}
                    </span>
                  )}
                </button>

                <button
                  type="button"
                  onClick={() => {
                    handleToggleHand();
                    setOpenMenu('none');
                  }}
                  className="flex w-full min-h-[44px] items-center gap-2.5 rounded-xl px-3 py-2.5 text-left text-slate-200 hover:bg-white/[0.06] active:bg-white/[0.1]"
                >
                  <Hand className={`h-4 w-4 ${handRaised ? 'text-amber-400' : 'text-slate-400'}`} />
                  <span>{handRaised ? 'Lower Hand' : 'Raise Hand'}</span>
                </button>

                <button
                  type="button"
                  onClick={() => {
                    setInviteOpen(true);
                    setOpenMenu('none');
                  }}
                  className="flex w-full min-h-[44px] items-center gap-2.5 rounded-xl px-3 py-2.5 text-left text-slate-200 hover:bg-white/[0.06] active:bg-white/[0.1]"
                >
                  <UserPlus className="h-4 w-4 text-emerald-400" />
                  <span>Invite Contacts & Copy Link</span>
                </button>

                <button
                  type="button"
                  onClick={() => {
                    setViewMode((v) => (v === 'gallery' ? 'speaker' : 'gallery'));
                    setOpenMenu('none');
                  }}
                  className="flex w-full min-h-[44px] items-center gap-2.5 rounded-xl px-3 py-2.5 text-left text-slate-200 hover:bg-white/[0.06] active:bg-white/[0.1]"
                >
                  <Rows3 className="h-4 w-4 text-[#6BA8FF]" />
                  <span>Switch to {viewMode === 'gallery' ? 'Speaker View' : 'Gallery View'}</span>
                </button>

                {isModerator && (
                  <div className="border-t border-white/[0.08] pt-2 mt-2">
                    <p className="px-3 py-1 text-[11px] font-semibold text-slate-400">Host Tools</p>
                    <label className="flex min-h-[42px] cursor-pointer items-center justify-between rounded-xl px-3 py-2 hover:bg-white/[0.06]">
                      <span>Lock Meeting</span>
                      <input
                        type="checkbox"
                        checked={Boolean(roomState?.locked)}
                        onChange={(e) => void handleHostSetting({ locked: e.target.checked })}
                        className="h-4 w-4 accent-[#0E72ED]"
                      />
                    </label>
                    <label className="flex min-h-[42px] cursor-pointer items-center justify-between rounded-xl px-3 py-2 hover:bg-white/[0.06]">
                      <span>Waiting Room</span>
                      <input
                        type="checkbox"
                        checked={Boolean(roomState?.waitingRoomEnabled)}
                        onChange={(e) => void handleHostSetting({ waitingRoomEnabled: e.target.checked })}
                        className="h-4 w-4 accent-[#0E72ED]"
                      />
                    </label>
                    <button
                      type="button"
                      onClick={() => {
                        clientRef.current?.muteAll();
                        setOpenMenu('none');
                        showToast('All participants muted');
                      }}
                      className="flex w-full min-h-[42px] items-center gap-2 rounded-xl px-3 py-2 text-rose-300 hover:bg-white/[0.06]"
                    >
                      <VolumeX className="h-4 w-4" /> Mute All Participants
                    </button>
                  </div>
                )}
              </div>
            </div>
          </div>
        )}

        {/* Mobile Zoom Share Sheet */}
        {openMenu === 'share' && (
          <div
            className="fixed inset-0 z-50 flex flex-col justify-end bg-black/60 sm:hidden backdrop-blur-sm"
            onClick={() => setOpenMenu('none')}
          >
            <div
              className="w-full rounded-t-2xl border-t border-white/10 bg-[#181B20] p-4 text-slate-100 shadow-2xl"
              onClick={(e) => e.stopPropagation()}
            >
              <div className="flex items-center justify-between border-b border-white/[0.08] pb-3 mb-3">
                <span className="text-sm font-semibold text-white">Share Content</span>
                <button
                  type="button"
                  onClick={() => setOpenMenu('none')}
                  className="text-slate-400 hover:text-white"
                >
                  <X className="h-4 w-4" />
                </button>
              </div>

              <div className="space-y-2 text-xs">
                <button
                  type="button"
                  onClick={() => {
                    setOpenMenu('none');
                    void handleToggleScreenShare();
                  }}
                  className="flex w-full min-h-[48px] items-center gap-3 rounded-xl bg-white/[0.04] px-3.5 py-2.5 text-left text-white hover:bg-white/[0.08] active:bg-white/[0.12]"
                >
                  <MonitorUp className="h-5 w-5 text-emerald-400" />
                  <div>
                    <p className="font-semibold">{screenSharing ? 'Stop Screen Sharing' : 'Share Screen'}</p>
                    <p className="text-[11px] text-slate-400">Broadcast your device display or window</p>
                  </div>
                </button>

                <button
                  type="button"
                  onClick={() => {
                    setOpenMenu('none');
                    void handleCopyLink();
                  }}
                  className="flex w-full min-h-[48px] items-center gap-3 rounded-xl bg-white/[0.04] px-3.5 py-2.5 text-left text-white hover:bg-white/[0.08] active:bg-white/[0.12]"
                >
                  <Link2 className="h-5 w-5 text-[#0E72ED]" />
                  <div>
                    <p className="font-semibold">Copy Meeting Link</p>
                    <p className="text-[11px] text-slate-400">Share direct invitation URL</p>
                  </div>
                </button>

                <button
                  type="button"
                  onClick={() => {
                    setOpenMenu('none');
                    void handleShareInvite();
                  }}
                  className="flex w-full min-h-[48px] items-center gap-3 rounded-xl bg-white/[0.04] px-3.5 py-2.5 text-left text-white hover:bg-white/[0.08] active:bg-white/[0.12]"
                >
                  <Share2 className="h-5 w-5 text-amber-400" />
                  <div>
                    <p className="font-semibold">Share Invitation</p>
                    <p className="text-[11px] text-slate-400">Use native mobile share menu or apps</p>
                  </div>
                </button>
              </div>
            </div>
          </div>
        )}
      </footer>

      {/* Invite Modal */}
      {inviteOpen && (
        <div
          className="fixed inset-0 z-[130] flex items-center justify-center bg-black/75 p-4 backdrop-blur-sm"
          role="dialog"
          aria-modal="true"
        >
          <div className="w-full max-w-md rounded-2xl border border-white/10 bg-[#1B1F24] p-5 shadow-2xl">
            <div className="flex items-center justify-between">
              <h2 className="text-base font-semibold text-white">Invite People</h2>
              <button
                type="button"
                onClick={() => setInviteOpen(false)}
                className="flex h-8 w-8 items-center justify-center rounded-lg text-slate-400 hover:bg-white/10 hover:text-white"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
            <pre className="mt-3 whitespace-pre-wrap break-words rounded-xl border border-white/[0.08] bg-[#111317] p-3 font-sans text-xs leading-relaxed text-slate-300">
              {inviteText}
            </pre>
            <div className="mt-4 grid grid-cols-3 gap-2">
              <button
                type="button"
                onClick={handleCopyLink}
                className="inline-flex min-h-[40px] items-center justify-center gap-1.5 rounded-xl border border-white/10 bg-white/[0.05] text-xs font-semibold text-white hover:bg-white/[0.1]"
              >
                {copiedBadge === 'link' ? <Check className="h-3.5 w-3.5 text-emerald-400" /> : <Link2 className="h-3.5 w-3.5" />}
                Copy Link
              </button>
              <button
                type="button"
                onClick={handleCopyInvite}
                className="inline-flex min-h-[40px] items-center justify-center gap-1.5 rounded-xl border border-white/10 bg-white/[0.05] text-xs font-semibold text-white hover:bg-white/[0.1]"
              >
                {copiedBadge === 'invite' ? <Check className="h-3.5 w-3.5 text-emerald-400" /> : <Copy className="h-3.5 w-3.5" />}
                Copy Invite
              </button>
              <button
                type="button"
                onClick={handleShareInvite}
                className="inline-flex min-h-[40px] items-center justify-center gap-1.5 rounded-xl bg-[#0E72ED] text-xs font-semibold text-white hover:bg-[#1A7FF5]"
              >
                {copiedBadge === 'share' ? <Check className="h-3.5 w-3.5" /> : <Share2 className="h-3.5 w-3.5" />}
                Share
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};

const ParticipantTileView: React.FC<{ tile: MeetingMediaTile; compact?: boolean }> = ({
  tile,
  compact = false,
}) => {
  return (
    <div
      className={`relative aspect-video overflow-hidden rounded-xl bg-[#1B1F24] ${
        tile.isSpeaking
          ? 'ring-2 ring-[#2D8CFF]'
          : 'border border-white/[0.08]'
      }`}
    >
      {tile.videoEl && !tile.camOff ? (
        <VideoSurface videoEl={tile.videoEl} mirror={tile.isLocal} />
      ) : (
        <div className="flex h-full w-full items-center justify-center bg-[#1B1F24]">
          {tile.avatarUrl ? (
            <img
              src={tile.avatarUrl}
              alt={tile.displayName}
              className={`${compact ? 'h-10 w-10' : 'h-16 w-16 sm:h-20 sm:w-20'} rounded-full object-cover`}
            />
          ) : (
            <div
              className={`${
                compact ? 'h-10 w-10 text-xs' : 'h-16 w-16 text-lg sm:h-20 sm:w-20'
              } flex items-center justify-center rounded-full bg-[#262B33] font-semibold text-slate-200`}
            >
              {initialsOf(tile.displayName)}
            </div>
          )}
        </div>
      )}

      {tile.handRaised && (
        <div className="absolute right-2 top-2 flex h-7 w-7 items-center justify-center rounded-md bg-amber-400 text-slate-950 shadow">
          <Hand className="h-3.5 w-3.5" />
        </div>
      )}

      {/* Zoom's iconic bottom-left dark translucent nameplate */}
      <div className="absolute bottom-2 left-2 flex max-w-[85%] items-center gap-1.5 rounded bg-black/70 px-2 py-1 text-[11px] font-medium text-white">
        {tile.micMuted && <MicOff className="h-3 w-3 shrink-0 text-[#E02828]" />}
        <span className="truncate">
          {tile.displayName}
          {tile.isLocal ? ' (You)' : ''}
        </span>
      </div>
    </div>
  );
};
