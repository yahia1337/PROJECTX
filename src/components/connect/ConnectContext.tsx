import {
  createContext,
  ReactNode,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import { useAuth } from '../AuthContext';
import { getCurrentIdToken } from '../../lib/authFetch';
import {
  createCallSession,
  ensureMyE2eePublicKey,
  ensurePublicProfile,
  getConnectConfig,
  joinCallSession,
  respondToCall,
  subscribeBlocks,
  subscribeCallHistory,
  subscribeConversations,
  subscribeFriendRequests,
  subscribeFriends,
  subscribeNotifications,
} from '../../lib/connectService';
import type { CefrLevel } from '../../types/fluentra';
import type {
  ActiveCallConnection,
  CallMode,
  CallSessionRecord,
  CallType,
  ConnectConfigInfo,
  ConnectNotificationRecord,
  ConversationRecord,
  FloatingReactionItem,
  FriendRequestRecord,
  FriendshipRecord,
  IncomingCallAlert,
  LiveCaptionEntry,
  MeetingRoomSnapshot,
  OnlinePresence,
  OutgoingCallAlert,
  PublicStudentProfile,
  SavedStudyGroup,
  UserBlockRecord,
} from '../../types/connect';

interface ConnectContextValue {
  myPublicProfile: PublicStudentProfile | null;
  setMyPublicProfile: (p: PublicStudentProfile | null) => void;
  configInfo: ConnectConfigInfo | null;
  friends: FriendshipRecord[];
  friendRequests: FriendRequestRecord[];
  conversations: ConversationRecord[];
  notifications: ConnectNotificationRecord[];
  callHistory: CallSessionRecord[];
  blocks: UserBlockRecord[];
  blockedUidSet: Set<string>;
  friendUidSet: Set<string>;
  presenceMap: Record<string, OnlinePresence>;
  lastSeenMap: Record<string, number>;
  typingByConv: Record<string, number>;
  raisedHandsByCall: Record<string, Record<string, string>>;
  aiConsentSignals: Record<string, Record<string, boolean>>;
  roomSnapshot: MeetingRoomSnapshot | null;
  roomEntryStatus: 'idle' | 'waiting' | 'admitted' | 'rejected';
  roomRejectionReason: string;
  liveCaptions: LiveCaptionEntry[];
  floatingReactions: FloatingReactionItem[];
  forceMuteEvent: { count: number; by: string };
  breakoutBroadcast: { message: string; senderName: string; ts: number } | null;
  savedGroups: SavedStudyGroup[];
  createSavedGroup: (group: Omit<SavedStudyGroup, 'id' | 'createdAtMs'>) => SavedStudyGroup;
  deleteSavedGroup: (id: string) => void;
  incomingCall: IncomingCallAlert | null;
  outgoingCall: OutgoingCallAlert | null;
  activeCall: ActiveCallConnection | null;
  callError: string;
  clearCallError: () => void;
  manualPresence: 'online' | 'away' | 'busy';
  setManualPresence: (status: 'online' | 'away' | 'busy') => void;
  browserNotifPermission: NotificationPermission | 'unsupported';
  requestBrowserNotifications: () => Promise<void>;
  pendingIncomingRequestsCount: number;
  unreadMessagesCount: number;
  unreadNotificationsCount: number;
  activeConversationId: string | null;
  activeConversationFallback: ConversationRecord | null;
  setActiveConversationId: (id: string | null, fallback?: ConversationRecord | null) => void;
  myE2eeFingerprint: string;
  myE2eePublicKeySpki: string;
  refreshMyE2eeIdentity: () => Promise<void>;
  sendTypingSignal: (conversationId: string, recipientUid: string, isTyping: boolean) => void;
  sendUserPing: (
    recipientUid: string,
    eventKind: 'friend_request' | 'friend_accepted' | 'message' | 'speaking_invite',
    targetId?: string,
    preview?: string
  ) => void;
  sendRaiseHandSignal: (sessionId: string, recipientUids: string[], raised: boolean) => void;
  sendAiConsentSignal: (sessionId: string, recipientUids: string[], consented: boolean) => void;
  joinMeetingRoomControl: (sessionId: string, opts?: { waitingRoomEnabled?: boolean; hostUid?: string }) => void;
  leaveMeetingRoomControl: () => void;
  sendWaitingDecision: (sessionId: string, decision: 'admit' | 'reject' | 'admit_all', targetUid?: string) => void;
  sendHostRoomSettings: (
    sessionId: string,
    patch: { locked?: boolean; waitingRoomEnabled?: boolean; spotlightUid?: string | null; muteAllLocked?: boolean }
  ) => void;
  sendHostMute: (sessionId: string, opts: { all?: boolean; targetUid?: string }) => void;
  sendBreakoutManage: (
    sessionId: string,
    payload: {
      action: 'create_and_open' | 'broadcast' | 'close_all';
      rooms?: Array<{ id?: string; name: string; topic?: string; participantUids?: string[] }>;
      broadcastText?: string;
    }
  ) => void;
  sendBreakoutMove: (sessionId: string, targetBreakoutId: string | null, targetUid?: string) => void;
  sendLiveCaption: (sessionId: string, text: string, isFinal: boolean) => void;
  sendRoomReaction: (sessionId: string, emoji: string) => void;
  sendRoomPoll: (
    sessionId: string,
    payload: { action: 'create' | 'vote' | 'close'; question?: string; options?: string[]; optionId?: string }
  ) => void;
  startCall: (params: {
    callType: CallType;
    mode: CallMode;
    invitedParticipantIds: string[];
    recipientName?: string;
    topic?: string;
    cefrLevel?: CefrLevel;
    maxParticipants?: number;
    waitingRoomEnabled?: boolean;
    isAiLearningRoom?: boolean;
  }) => Promise<ActiveCallConnection | null>;
  acceptIncomingCall: () => Promise<void>;
  declineIncomingCall: () => Promise<void>;
  cancelOutgoingCall: () => Promise<void>;
  joinCallByInvite: (inviteOrSession: string) => Promise<void>;
  closeActiveCall: () => void;
}

const ConnectContext = createContext<ConnectContextValue | null>(null);

function readInitialNotifPermission(): NotificationPermission | 'unsupported' {
  if (typeof window === 'undefined' || typeof Notification === 'undefined') {
    return 'unsupported';
  }
  try {
    return Notification.permission;
  } catch {
    return 'unsupported';
  }
}

export function ConnectProvider({ children }: { children: ReactNode }) {
  const { user, profile, isVerified } = useAuth();
  const [myPublicProfile, setMyPublicProfile] = useState<PublicStudentProfile | null>(null);
  const [configInfo, setConfigInfo] = useState<ConnectConfigInfo | null>(null);
  const [friends, setFriends] = useState<FriendshipRecord[]>([]);
  const [friendRequests, setFriendRequests] = useState<FriendRequestRecord[]>([]);
  const [conversations, setConversations] = useState<ConversationRecord[]>([]);
  const [notifications, setNotifications] = useState<ConnectNotificationRecord[]>([]);
  const [callHistory, setCallHistory] = useState<CallSessionRecord[]>([]);
  const [blocks, setBlocks] = useState<UserBlockRecord[]>([]);
  const [presenceMap, setPresenceMap] = useState<Record<string, OnlinePresence>>({});
  const [lastSeenMap, setLastSeenMap] = useState<Record<string, number>>({});
  const [typingByConv, setTypingByConv] = useState<Record<string, number>>({});
  const [raisedHandsByCall, setRaisedHandsByCall] = useState<Record<string, Record<string, string>>>({});
  const [aiConsentSignals, setAiConsentSignals] = useState<Record<string, Record<string, boolean>>>({});
  const [incomingCall, setIncomingCall] = useState<IncomingCallAlert | null>(null);
  const [outgoingCall, setOutgoingCall] = useState<OutgoingCallAlert | null>(null);
  const [activeCall, setActiveCall] = useState<ActiveCallConnection | null>(null);
  const [callError, setCallError] = useState('');
  const [activeConversationId, setActiveConversationIdRaw] = useState<string | null>(null);
  const [activeConversationFallback, setActiveConversationFallback] = useState<ConversationRecord | null>(null);

  const setActiveConversationId = useCallback(
    (id: string | null, fallback?: ConversationRecord | null) => {
      setActiveConversationIdRaw(id);
      setActiveConversationFallback(fallback || null);
    },
    []
  );
  const [myE2eeFingerprint, setMyE2eeFingerprint] = useState('');
  const [myE2eePublicKeySpki, setMyE2eePublicKeySpki] = useState('');
  const [manualPresence, setManualPresence] = useState<'online' | 'away' | 'busy'>('online');
  const [roomSnapshot, setRoomSnapshot] = useState<MeetingRoomSnapshot | null>(null);
  const [roomEntryStatus, setRoomEntryStatus] = useState<'idle' | 'waiting' | 'admitted' | 'rejected'>('idle');
  const [roomRejectionReason, setRoomRejectionReason] = useState('');
  const [liveCaptions, setLiveCaptions] = useState<LiveCaptionEntry[]>([]);
  const [floatingReactions, setFloatingReactions] = useState<FloatingReactionItem[]>([]);
  const [forceMuteEvent, setForceMuteEvent] = useState<{ count: number; by: string }>({ count: 0, by: '' });
  const [breakoutBroadcast, setBreakoutBroadcast] = useState<{ message: string; senderName: string; ts: number } | null>(null);
  const [savedGroups, setSavedGroups] = useState<SavedStudyGroup[]>([]);
  const [isPageHidden, setIsPageHidden] = useState(
    () => typeof document !== 'undefined' && document.hidden
  );
  const [browserNotifPermission, setBrowserNotifPermission] = useState<
    NotificationPermission | 'unsupported'
  >(readInitialNotifPermission);

  const wsRef = useRef<WebSocket | null>(null);
  const reconnectTimerRef = useRef<number | null>(null);
  const notifiedIdsRef = useRef<Set<string>>(new Set());

  const blockedUidSet = useMemo(
    () => new Set(blocks.map((b) => b.blockedId)),
    [blocks]
  );

  const friendUidSet = useMemo(() => {
    const out = new Set<string>();
    if (!user) return out;
    for (const f of friends) {
      for (const uid of f.userIds) {
        if (uid !== user.uid) out.add(uid);
      }
    }
    return out;
  }, [friends, user]);

  // Live refs so WS handlers never read stale closures
  const activeCallRef = useRef<ActiveCallConnection | null>(activeCall);
  const incomingCallRef = useRef<IncomingCallAlert | null>(incomingCall);
  const outgoingCallRef = useRef<OutgoingCallAlert | null>(outgoingCall);
  const blockedUidSetRef = useRef<Set<string>>(blockedUidSet);
  const friendUidSetRef = useRef<Set<string>>(friendUidSet);
  const myPublicProfileRef = useRef<PublicStudentProfile | null>(myPublicProfile);
  const profileRef = useRef(profile);
  const manualPresenceRef = useRef<'online' | 'away' | 'busy'>(manualPresence);

  useEffect(() => { activeCallRef.current = activeCall; }, [activeCall]);
  useEffect(() => { incomingCallRef.current = incomingCall; }, [incomingCall]);
  useEffect(() => { outgoingCallRef.current = outgoingCall; }, [outgoingCall]);
  useEffect(() => { blockedUidSetRef.current = blockedUidSet; }, [blockedUidSet]);
  useEffect(() => { friendUidSetRef.current = friendUidSet; }, [friendUidSet]);
  useEffect(() => { myPublicProfileRef.current = myPublicProfile; }, [myPublicProfile]);
  useEffect(() => { profileRef.current = profile; }, [profile]);
  useEffect(() => { manualPresenceRef.current = manualPresence; }, [manualPresence]);

  const showBrowserNotification = useCallback(
    (dedupeId: string, title: string, body: string) => {
      if (
        typeof document === 'undefined' ||
        typeof Notification === 'undefined' ||
        !document.hidden
      ) {
        return;
      }
      try {
        if (Notification.permission !== 'granted') return;
      } catch {
        return;
      }
      if (notifiedIdsRef.current.has(dedupeId)) return;
      notifiedIdsRef.current.add(dedupeId);
      if (notifiedIdsRef.current.size > 100) {
        const first = notifiedIdsRef.current.values().next().value;
        if (first) notifiedIdsRef.current.delete(first);
      }
      try {
        const n = new Notification(title, { body, tag: dedupeId });
        n.onclick = () => {
          window.focus();
          n.close();
        };
      } catch {
        // ignore browser notification failures
      }
    },
    []
  );

  const requestBrowserNotifications = useCallback(async () => {
    if (typeof window === 'undefined' || typeof Notification === 'undefined') {
      setBrowserNotifPermission('unsupported');
      return;
    }
    try {
      const result = await Notification.requestPermission();
      setBrowserNotifPermission(result);
    } catch {
      try {
        setBrowserNotifPermission(Notification.permission);
      } catch {
        setBrowserNotifPermission('unsupported');
      }
    }
  }, []);

  // Track tab visibility for automatic Away status
  useEffect(() => {
    if (typeof document === 'undefined') return;
    const onVisibilityChange = () => {
      setIsPageHidden(document.hidden);
    };
    document.addEventListener('visibilitychange', onVisibilityChange);
    return () => {
      document.removeEventListener('visibilitychange', onVisibilityChange);
    };
  }, []);

  const refreshMyE2eeIdentity = useCallback(async () => {
    if (!user || !isVerified) {
      setMyE2eeFingerprint('');
      setMyE2eePublicKeySpki('');
      return;
    }
    const id = await ensureMyE2eePublicKey(user.uid);
    setMyE2eeFingerprint(id.keyFingerprint);
    setMyE2eePublicKeySpki(id.publicKeySpki);
  }, [user, isVerified]);

  // Initialize E2EE identity keypair & fetch runtime Connect capabilities once per verified user
  useEffect(() => {
    if (!user || !isVerified) {
      setMyE2eeFingerprint('');
      setMyE2eePublicKeySpki('');
      return;
    }
    let active = true;

    void ensureMyE2eePublicKey(user.uid)
      .then((id) => {
        if (active) {
          setMyE2eeFingerprint(id.keyFingerprint);
          setMyE2eePublicKeySpki(id.publicKeySpki);
        }
      })
      .catch((err) => console.error('E2EE identity sync error:', err));

    void getConnectConfig()
      .then((cfg) => {
        if (active) setConfigInfo(cfg);
      })
      .catch(() => null);

    return () => {
      active = false;
    };
  }, [user?.uid, isVerified]);

  // Provision/sync public profile only when meaningful identity fields change
  const profileDisplayName = profile?.displayName || '';
  const profileCefrLevel = profile?.cefrLevel || '';
  const profileRole = profile?.role || '';
  useEffect(() => {
    if (!user || !profileRef.current || !isVerified) {
      setMyPublicProfile(null);
      return;
    }
    let active = true;
    void ensurePublicProfile(profileRef.current)
      .then((pub) => {
        if (active) setMyPublicProfile(pub);
      })
      .catch((err) => console.error('Public profile sync error:', err));

    return () => {
      active = false;
    };
  }, [user?.uid, isVerified, profileDisplayName, profileCefrLevel, profileRole]);

  // Load saved study groups from per-user storage
  useEffect(() => {
    if (!user) {
      setSavedGroups([]);
      return;
    }
    try {
      const raw = localStorage.getItem(`fluentra_study_groups_${user.uid}`);
      if (raw) {
        const parsed = JSON.parse(raw) as SavedStudyGroup[];
        if (Array.isArray(parsed)) setSavedGroups(parsed.slice(0, 20));
      }
    } catch {
      // ignore storage errors
    }
  }, [user]);

  const createSavedGroup = useCallback(
    (group: Omit<SavedStudyGroup, 'id' | 'createdAtMs'>): SavedStudyGroup => {
      const entry: SavedStudyGroup = {
        ...group,
        id: `grp_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`,
        createdAtMs: Date.now(),
      };
      setSavedGroups((prev) => {
        const next = [entry, ...prev].slice(0, 20);
        if (user) {
          try {
            localStorage.setItem(`fluentra_study_groups_${user.uid}`, JSON.stringify(next));
          } catch {
            // ignore storage errors
          }
        }
        return next;
      });
      return entry;
    },
    [user]
  );

  const deleteSavedGroup = useCallback(
    (id: string) => {
      setSavedGroups((prev) => {
        const next = prev.filter((g) => g.id !== id);
        if (user) {
          try {
            localStorage.setItem(`fluentra_study_groups_${user.uid}`, JSON.stringify(next));
          } catch {
            // ignore storage errors
          }
        }
        return next;
      });
    },
    [user]
  );

  // Real-time Firestore subscriptions (bounded)
  useEffect(() => {
    if (!user || !isVerified) {
      setFriends([]);
      setFriendRequests([]);
      setConversations([]);
      setNotifications([]);
      setCallHistory([]);
      setBlocks([]);
      return;
    }

    const unsubs = [
      subscribeFriends(user.uid, setFriends),
      subscribeFriendRequests(user.uid, setFriendRequests),
      subscribeConversations(user.uid, setConversations),
      subscribeNotifications(user.uid, setNotifications),
      subscribeCallHistory(user.uid, setCallHistory),
      subscribeBlocks(user.uid, setBlocks),
    ];

    return () => {
      unsubs.forEach((fn) => fn());
    };
  }, [user, isVerified]);

  const computeEffectivePresence = useCallback((): OnlinePresence => {
    if (activeCallRef.current) return 'in_call';
    if (manualPresenceRef.current === 'busy') return 'busy';
    if (isPageHidden || manualPresenceRef.current === 'away') return 'away';
    return 'online';
  }, [isPageHidden]);

  // Authenticated /api/connect-ws connection with exponential backoff auto-reconnect
  useEffect(() => {
    if (!user || !isVerified) {
      if (wsRef.current) {
        wsRef.current.close();
        wsRef.current = null;
      }
      return;
    }

    let disposed = false;
    let attempt = 0;
    let heartbeatTimer: number | null = null;

    const connectWs = async () => {
      if (disposed) return;
      const idToken = await getCurrentIdToken();
      if (!idToken || disposed) return;

      const proto = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
      const ws = new WebSocket(`${proto}//${window.location.host}/api/connect-ws`);
      wsRef.current = ws;

      ws.onopen = () => {
        attempt = 0;
        const pub = myPublicProfileRef.current;
        const prof = profileRef.current;
        const initialStatus: OnlinePresence = activeCallRef.current
          ? 'in_call'
          : manualPresenceRef.current === 'busy'
            ? 'busy'
            : typeof document !== 'undefined' && document.hidden
              ? 'away'
              : manualPresenceRef.current;
        ws.send(
          JSON.stringify({
            type: 'auth',
            idToken,
            displayName: pub?.displayName || prof?.displayName || 'Learner',
            role: prof?.role || 'student',
            showOnlineStatus: pub?.showOnlineStatus !== false,
            presence: initialStatus,
            friendUids: Array.from(friendUidSetRef.current),
          })
        );
        heartbeatTimer = window.setInterval(() => {
          if (ws.readyState === WebSocket.OPEN) {
            ws.send(JSON.stringify({ type: 'ping' }));
          }
        }, 25_000);
      };

      ws.onmessage = (ev) => {
        try {
          const msg = JSON.parse(String(ev.data)) as Record<string, unknown>;
          const type = String(msg.type || '');

          if (type === 'authenticated' || type === 'presence_snapshot') {
            const map = msg.presenceMap as Record<string, OnlinePresence> | undefined;
            if (map) {
              setPresenceMap((prev) => ({ ...prev, ...map }));
            }
            const lsMap = msg.lastSeenMap as Record<string, number> | undefined;
            if (lsMap) {
              setLastSeenMap((prev) => ({ ...prev, ...lsMap }));
            }
          } else if (type === 'presence_update' && typeof msg.uid === 'string') {
            const targetUid = msg.uid;
            const nextStatus = (msg.status as OnlinePresence) || 'offline';
            setPresenceMap((prev) => ({
              ...prev,
              [targetUid]: nextStatus,
            }));
            if (typeof msg.lastSeenAtMs === 'number' && Number.isFinite(msg.lastSeenAtMs)) {
              setLastSeenMap((prev) => ({
                ...prev,
                [targetUid]: msg.lastSeenAtMs as number,
              }));
            }
          } else if (type === 'typing' && typeof msg.conversationId === 'string') {
            const convId = msg.conversationId;
            if (msg.isTyping) {
              setTypingByConv((prev) => ({ ...prev, [convId]: Date.now() }));
            } else {
              setTypingByConv((prev) => {
                const next = { ...prev };
                delete next[convId];
                return next;
              });
            }
          } else if (type === 'incoming_call' && typeof msg.sessionId === 'string') {
            const hostId = String(msg.hostId || '');
            const sid = msg.sessionId;
            const pub = myPublicProfileRef.current;
            const prof = profileRef.current;
            const displayName = pub?.displayName || prof?.displayName || 'Learner';

            if (blockedUidSetRef.current.has(hostId)) return;
            if (pub?.allowCallsFrom === 'nobody') return;
            if (pub?.allowCallsFrom === 'friends' && !friendUidSetRef.current.has(hostId)) return;

            // Already in an active call or ringing from another call -> reply busy
            if (activeCallRef.current && activeCallRef.current.sessionId !== sid) {
              void respondToCall({ sessionId: sid, action: 'busy', displayName });
              return;
            }
            if (incomingCallRef.current && incomingCallRef.current.sessionId !== sid) {
              void respondToCall({ sessionId: sid, action: 'busy', displayName });
              return;
            }

            // Simultaneous outgoing + incoming call tie-break by UID ordering
            const currentOut = outgoingCallRef.current;
            if (currentOut && currentOut.recipientUid === hostId) {
              if (user.uid > hostId) {
                // Local user yields outgoing call and accepts incoming prompt
                const outSid = currentOut.sessionId;
                setOutgoingCall(null);
                void respondToCall({ sessionId: outSid, action: 'cancel', displayName });
              } else {
                // Remote user yields; ignore duplicate incoming prompt
                return;
              }
            }

            const hostName = String(msg.hostName || 'Student');
            const callType: CallType = msg.callType === 'audio' ? 'audio' : 'video';
            const createdAtMs = Number(msg.createdAtMs || Date.now());
            const expiresAtMs =
              typeof msg.expiresAtMs === 'number' && Number.isFinite(msg.expiresAtMs)
                ? msg.expiresAtMs
                : createdAtMs + 45_000;

            setIncomingCall({
              sessionId: sid,
              roomName: String(msg.roomName || ''),
              callType,
              mode: (msg.mode as CallMode) || 'direct',
              hostId,
              hostName,
              hostAvatarUrl: typeof msg.hostAvatarUrl === 'string' ? msg.hostAvatarUrl : undefined,
              topic: typeof msg.topic === 'string' ? msg.topic : undefined,
              cefrLevel: msg.cefrLevel as CefrLevel | undefined,
              inviteCode: typeof msg.inviteCode === 'string' ? msg.inviteCode : undefined,
              createdAtMs,
              expiresAtMs,
            });

            showBrowserNotification(
              `call_${sid}`,
              `Incoming ${callType === 'video' ? 'video' : 'voice'} call`,
              `${hostName} is calling you on Fluentra.`
            );
          } else if (type === 'call_participant_joined' && typeof msg.sessionId === 'string') {
            const sid = msg.sessionId;
            setOutgoingCall((prev) => (prev?.sessionId === sid ? null : prev));
          } else if (type === 'call_missed') {
            const sid = String(msg.sessionId || '');
            setIncomingCall((prev) => (prev?.sessionId === sid ? null : prev));
            setOutgoingCall((prev) => (prev?.sessionId === sid ? null : prev));
            if (sid && (outgoingCallRef.current?.sessionId === sid || activeCallRef.current?.sessionId === sid)) {
              setCallError(String(msg.reason || 'No answer — call timed out.'));
              setActiveCall((prev) => (prev && prev.sessionId === sid && prev.mode === 'direct' ? null : prev));
            }
          } else if (type === 'call_ended' || type === 'call_kicked') {
            const sid = String(msg.sessionId || '');
            setIncomingCall((prev) => (prev?.sessionId === sid ? null : prev));
            setOutgoingCall((prev) => (prev?.sessionId === sid ? null : prev));
            setActiveCall((prev) => {
              if (prev?.sessionId === sid) {
                setCallError(String(msg.reason || 'Call ended.'));
                return null;
              }
              return prev;
            });
          } else if (type === 'call_declined') {
            const sid = String(msg.sessionId || '');
            const decliner = String(msg.displayName || 'User');
            const reason = String(msg.reason || 'decline');
            setOutgoingCall((prev) => (prev?.sessionId === sid ? null : prev));
            setCallError(
              reason === 'busy' ? `${decliner} is currently busy on another call.` : `${decliner} declined the call.`
            );
            setActiveCall((prev) => (prev && prev.sessionId === sid && prev.mode === 'direct' ? null : prev));
          } else if (type === 'call_raise_hand' && typeof msg.sessionId === 'string' && typeof msg.uid === 'string') {
            const sid = msg.sessionId;
            const uid = msg.uid;
            setRaisedHandsByCall((prev) => {
              const cur = { ...(prev[sid] || {}) };
              if (msg.raised) cur[uid] = String(msg.displayName || 'Speaker');
              else delete cur[uid];
              return { ...prev, [sid]: cur };
            });
          } else if (type === 'call_ai_consent' && typeof msg.sessionId === 'string' && typeof msg.uid === 'string') {
            const sid = msg.sessionId;
            const uid = msg.uid;
            setAiConsentSignals((prev) => ({
              ...prev,
              [sid]: {
                ...(prev[sid] || {}),
                [uid]: Boolean(msg.consented),
              },
            }));
          } else if (type === 'user_notification' || type === 'connect_notification') {
            const kind = String(msg.eventKind || '');
            const preview = String(msg.preview || 'New activity on Fluentra Connect.');
            const targetId = String(msg.targetId || `${Date.now()}`);
            const title =
              kind === 'friend_request'
                ? 'New friend request'
                : kind === 'friend_accepted'
                  ? 'Friend request accepted'
                  : kind === 'speaking_invite'
                    ? 'Speaking invite'
                    : 'New message';
            showBrowserNotification(`notif_${kind}_${targetId}`, title, preview);
          } else if (type === 'room_state' && msg.room && typeof msg.room === 'object') {
            const r = msg.room as MeetingRoomSnapshot;
            if (activeCallRef.current && r.sessionId === activeCallRef.current.sessionId) {
              setRoomSnapshot(r);
              if (r.joinedUids.includes(user.uid) || r.admittedUids.includes(user.uid) || r.hostUid === user.uid) {
                setRoomEntryStatus('admitted');
              }
            }
          } else if (type === 'room_waiting' && typeof msg.sessionId === 'string') {
            if (activeCallRef.current?.sessionId === msg.sessionId) {
              setRoomEntryStatus('waiting');
            }
          } else if (type === 'room_admitted' && typeof msg.sessionId === 'string') {
            if (activeCallRef.current?.sessionId === msg.sessionId) {
              setRoomEntryStatus('admitted');
            }
          } else if (type === 'room_rejected' && typeof msg.sessionId === 'string') {
            if (activeCallRef.current?.sessionId === msg.sessionId) {
              setRoomEntryStatus('rejected');
              setRoomRejectionReason(String(msg.reason || 'Host declined entry or locked the meeting.'));
            }
          } else if (type === 'room_force_mute' && typeof msg.sessionId === 'string') {
            if (activeCallRef.current?.sessionId === msg.sessionId) {
              setForceMuteEvent((prev) => ({
                count: prev.count + 1,
                by: String(msg.mutedByHost || 'Host'),
              }));
            }
          } else if (type === 'room_caption' && typeof msg.text === 'string') {
            if (activeCallRef.current?.sessionId === msg.sessionId) {
              const entry: LiveCaptionEntry = {
                id: `cap_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
                uid: String(msg.uid || ''),
                displayName: String(msg.displayName || 'Speaker'),
                text: msg.text,
                isFinal: Boolean(msg.isFinal),
                ts: Number(msg.ts || Date.now()),
              };
              setLiveCaptions((prev) => [...prev.slice(-80), entry]);
            }
          } else if (type === 'room_reaction' && typeof msg.emoji === 'string') {
            if (activeCallRef.current?.sessionId === msg.sessionId) {
              const item: FloatingReactionItem = {
                id: `rx_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
                uid: String(msg.uid || ''),
                displayName: String(msg.displayName || 'Participant'),
                emoji: msg.emoji,
                ts: Number(msg.ts || Date.now()),
              };
              setFloatingReactions((prev) => [...prev.slice(-18), item]);
              window.setTimeout(() => {
                setFloatingReactions((prev) => prev.filter((x) => x.id !== item.id));
              }, 3500);
            }
          } else if (type === 'room_breakout_broadcast' && typeof msg.message === 'string') {
            if (activeCallRef.current?.sessionId === msg.sessionId) {
              setBreakoutBroadcast({
                message: msg.message,
                senderName: String(msg.senderName || 'Host'),
                ts: Number(msg.ts || Date.now()),
              });
            }
          }
        } catch {
          // ignore malformed WS frames
        }
      };

      ws.onclose = () => {
        if (heartbeatTimer) window.clearInterval(heartbeatTimer);
        if (disposed) return;
        const delayMs = Math.min(20_000, 1200 * Math.pow(1.6, attempt));
        attempt += 1;
        reconnectTimerRef.current = window.setTimeout(() => {
          void connectWs();
        }, delayMs);
      };
    };

    void connectWs();

    return () => {
      disposed = true;
      if (heartbeatTimer) window.clearInterval(heartbeatTimer);
      if (reconnectTimerRef.current) window.clearTimeout(reconnectTimerRef.current);
      if (wsRef.current && wsRef.current.readyState <= WebSocket.OPEN) {
        wsRef.current.close();
      }
      wsRef.current = null;
    };
  }, [user, isVerified, showBrowserNotification]);

  // Keep friend watch list updated over existing WS
  useEffect(() => {
    const ws = wsRef.current;
    if (!ws || ws.readyState !== WebSocket.OPEN) return;
    ws.send(JSON.stringify({ type: 'watch_friends', friendUids: Array.from(friendUidSet) }));
  }, [friendUidSet]);

  // Push presence updates when call state, manual status, privacy setting, or tab visibility changes
  useEffect(() => {
    const ws = wsRef.current;
    if (!ws || ws.readyState !== WebSocket.OPEN) return;
    ws.send(
      JSON.stringify({
        type: 'presence',
        showOnlineStatus: myPublicProfile?.showOnlineStatus !== false,
        status: computeEffectivePresence(),
      })
    );
  }, [activeCall, manualPresence, isPageHidden, myPublicProfile?.showOnlineStatus, computeEffectivePresence]);

  // Auto-expire incoming call card once expiresAtMs passes
  useEffect(() => {
    if (!incomingCall) return;
    const msLeft = Math.max(0, (incomingCall.expiresAtMs || incomingCall.createdAtMs + 45_000) - Date.now());
    const t = window.setTimeout(() => {
      setIncomingCall((prev) => (prev?.sessionId === incomingCall.sessionId ? null : prev));
    }, msLeft);
    return () => window.clearTimeout(t);
  }, [incomingCall]);

  // Auto-expire typing indicators after 3.5 seconds
  useEffect(() => {
    const keys = Object.keys(typingByConv);
    if (keys.length === 0) return;
    const t = window.setInterval(() => {
      const now = Date.now();
      setTypingByConv((prev) => {
        const next: Record<string, number> = {};
        let changed = false;
        for (const [k, ts] of Object.entries(prev)) {
          if (now - ts < 3500) next[k] = ts;
          else changed = true;
        }
        return changed ? next : prev;
      });
    }, 1000);
    return () => window.clearInterval(t);
  }, [typingByConv]);

  const sendTypingSignal = useCallback((conversationId: string, recipientUid: string, isTyping: boolean) => {
    if (wsRef.current?.readyState === WebSocket.OPEN) {
      wsRef.current.send(
        JSON.stringify({ type: 'typing', conversationId, recipientUid, isTyping })
      );
    }
  }, []);

  const sendUserPing = useCallback(
    (
      recipientUid: string,
      eventKind: 'friend_request' | 'friend_accepted' | 'message' | 'speaking_invite',
      targetId?: string,
      preview?: string
    ) => {
      if (wsRef.current?.readyState === WebSocket.OPEN) {
        wsRef.current.send(
          JSON.stringify({ type: 'notify_user', recipientUid, eventKind, targetId, preview })
        );
      }
    },
    []
  );

  const sendRaiseHandSignal = useCallback((sessionId: string, recipientUids: string[], raised: boolean) => {
    if (wsRef.current?.readyState === WebSocket.OPEN) {
      wsRef.current.send(JSON.stringify({ type: 'raise_hand', sessionId, recipientUids, raised }));
    }
  }, []);

  const sendAiConsentSignal = useCallback((sessionId: string, recipientUids: string[], consented: boolean) => {
    if (wsRef.current?.readyState === WebSocket.OPEN) {
      wsRef.current.send(JSON.stringify({ type: 'ai_consent', sessionId, recipientUids, consented }));
    }
  }, []);

  const joinMeetingRoomControl = useCallback(
    (sessionId: string, opts?: { waitingRoomEnabled?: boolean; hostUid?: string }) => {
      setRoomEntryStatus('idle');
      setRoomRejectionReason('');
      if (wsRef.current?.readyState === WebSocket.OPEN) {
        wsRef.current.send(
          JSON.stringify({
            type: 'room_join',
            sessionId,
            waitingRoomEnabled: opts?.waitingRoomEnabled,
            hostUid: opts?.hostUid,
            role: profileRef.current?.role || 'student',
          })
        );
      } else {
        setRoomEntryStatus('admitted');
      }
    },
    []
  );

  const leaveMeetingRoomControl = useCallback(() => {
    if (wsRef.current?.readyState === WebSocket.OPEN) {
      wsRef.current.send(JSON.stringify({ type: 'room_leave' }));
    }
    setRoomSnapshot(null);
    setRoomEntryStatus('idle');
    setRoomRejectionReason('');
    setLiveCaptions([]);
    setFloatingReactions([]);
    setBreakoutBroadcast(null);
  }, []);

  const sendWaitingDecision = useCallback(
    (sessionId: string, decision: 'admit' | 'reject' | 'admit_all', targetUid?: string) => {
      if (wsRef.current?.readyState === WebSocket.OPEN) {
        wsRef.current.send(
          JSON.stringify({ type: 'host_waiting_decision', sessionId, decision, targetUid })
        );
      }
    },
    []
  );

  const sendHostRoomSettings = useCallback(
    (
      sessionId: string,
      patch: { locked?: boolean; waitingRoomEnabled?: boolean; spotlightUid?: string | null; muteAllLocked?: boolean }
    ) => {
      if (wsRef.current?.readyState === WebSocket.OPEN) {
        wsRef.current.send(JSON.stringify({ type: 'host_room_settings', sessionId, ...patch }));
      }
    },
    []
  );

  const sendHostMute = useCallback((sessionId: string, opts: { all?: boolean; targetUid?: string }) => {
    if (wsRef.current?.readyState === WebSocket.OPEN) {
      wsRef.current.send(JSON.stringify({ type: 'host_mute_participant', sessionId, ...opts }));
    }
  }, []);

  const sendBreakoutManage = useCallback(
    (
      sessionId: string,
      payload: {
        action: 'create_and_open' | 'broadcast' | 'close_all';
        rooms?: Array<{ id?: string; name: string; topic?: string; participantUids?: string[] }>;
        broadcastText?: string;
      }
    ) => {
      if (wsRef.current?.readyState === WebSocket.OPEN) {
        wsRef.current.send(JSON.stringify({ type: 'host_breakout_manage', sessionId, ...payload }));
      }
    },
    []
  );

  const sendBreakoutMove = useCallback(
    (sessionId: string, targetBreakoutId: string | null, targetUid?: string) => {
      if (wsRef.current?.readyState === WebSocket.OPEN) {
        wsRef.current.send(
          JSON.stringify({ type: 'room_breakout_move', sessionId, targetBreakoutId, targetUid })
        );
      }
    },
    []
  );

  const sendLiveCaption = useCallback((sessionId: string, text: string, isFinal: boolean) => {
    if (!text.trim()) return;
    if (isFinal && user) {
      const displayName = myPublicProfileRef.current?.displayName || profileRef.current?.displayName || 'You';
      setLiveCaptions((prev) => [
        ...prev.slice(-80),
        {
          id: `cap_local_${Date.now()}`,
          uid: user.uid,
          displayName,
          text: text.trim(),
          isFinal: true,
          ts: Date.now(),
        },
      ]);
    }
    if (wsRef.current?.readyState === WebSocket.OPEN) {
      wsRef.current.send(JSON.stringify({ type: 'room_caption', sessionId, text, isFinal }));
    }
  }, [user]);

  const sendRoomReaction = useCallback((sessionId: string, emoji: string) => {
    if (wsRef.current?.readyState === WebSocket.OPEN) {
      wsRef.current.send(JSON.stringify({ type: 'room_reaction', sessionId, emoji }));
    }
  }, []);

  const sendRoomPoll = useCallback(
    (
      sessionId: string,
      payload: { action: 'create' | 'vote' | 'close'; question?: string; options?: string[]; optionId?: string }
    ) => {
      if (wsRef.current?.readyState === WebSocket.OPEN) {
        wsRef.current.send(JSON.stringify({ type: 'room_poll', sessionId, ...payload }));
      }
    },
    []
  );

  const startCall = useCallback(
    async (params: {
      callType: CallType;
      mode: CallMode;
      invitedParticipantIds: string[];
      recipientName?: string;
      topic?: string;
      cefrLevel?: CefrLevel;
      maxParticipants?: number;
      waitingRoomEnabled?: boolean;
      isAiLearningRoom?: boolean;
    }): Promise<ActiveCallConnection | null> => {
      setCallError('');
      try {
        const conn = await createCallSession({
          callType: params.callType,
          mode: params.mode,
          invitedParticipantIds: params.invitedParticipantIds,
          topic: params.topic,
          maxParticipants: params.maxParticipants,
          waitingRoomEnabled: params.waitingRoomEnabled,
          hostRole: profile?.role || 'student',
          isAiLearningRoom: params.isAiLearningRoom,
          hostName: myPublicProfile?.displayName || profile?.displayName || 'Learner',
          hostAvatarUrl: myPublicProfile?.avatarUrl || profile?.avatarUrl || '',
          cefrLevel: params.cefrLevel || profile?.cefrLevel || 'B1',
        });
        setActiveCall({
          ...conn,
          hostId: user?.uid || '',
        });
        if (params.mode === 'direct' && params.invitedParticipantIds.length === 1) {
          setOutgoingCall({
            sessionId: conn.sessionId,
            recipientUid: params.invitedParticipantIds[0],
            recipientName: params.recipientName || params.topic?.replace(/^(Voice|Video) Call with\s+/i, '') || 'Student',
            callType: params.callType,
            phase: 'ringing',
            startedAtMs: Date.now(),
          });
        }
        return conn;
      } catch (err) {
        setCallError(err instanceof Error ? err.message : 'Unable to start call.');
        return null;
      }
    },
    [myPublicProfile, profile, user]
  );

  const acceptIncomingCall = useCallback(async () => {
    if (!incomingCall) return;
    setCallError('');
    try {
      const conn = await joinCallSession({
        sessionId: incomingCall.sessionId,
        displayName: myPublicProfile?.displayName || profile?.displayName || 'Learner',
      });
      setIncomingCall(null);
      setActiveCall(conn);
    } catch (err) {
      setCallError(err instanceof Error ? err.message : 'Could not join call.');
      setIncomingCall(null);
    }
  }, [incomingCall, myPublicProfile, profile]);

  const declineIncomingCall = useCallback(async () => {
    if (!incomingCall) return;
    const sid = incomingCall.sessionId;
    setIncomingCall(null);
    await respondToCall({
      sessionId: sid,
      action: 'decline',
      displayName: myPublicProfile?.displayName || profile?.displayName || 'Learner',
    });
  }, [incomingCall, myPublicProfile, profile]);

  const cancelOutgoingCall = useCallback(async () => {
    const out = outgoingCallRef.current;
    const act = activeCallRef.current;
    const sid = out?.sessionId || act?.sessionId;
    setOutgoingCall(null);
    setActiveCall(null);
    if (sid) {
      await respondToCall({
        sessionId: sid,
        action: 'cancel',
        displayName: myPublicProfile?.displayName || profile?.displayName || 'Learner',
      });
    }
  }, [myPublicProfile, profile]);

  const joinCallByInvite = useCallback(
    async (inviteOrSession: string) => {
      setCallError('');
      const clean = inviteOrSession.trim();
      const isInviteCode = clean.startsWith('fc_');
      const conn = await joinCallSession({
        ...(isInviteCode ? { inviteCode: clean } : { sessionId: clean }),
        displayName: myPublicProfile?.displayName || profile?.displayName || 'Learner',
      });
      setActiveCall(conn);
    },
    [myPublicProfile, profile]
  );

  const closeActiveCall = useCallback(() => {
    leaveMeetingRoomControl();
    setOutgoingCall(null);
    setActiveCall(null);
  }, [leaveMeetingRoomControl]);

  const pendingIncomingRequestsCount = useMemo(() => {
    if (!user) return 0;
    return friendRequests.filter((r) => r.toUid === user.uid && r.status === 'pending').length;
  }, [friendRequests, user]);

  const unreadMessagesCount = useMemo(() => {
    if (!user) return 0;
    return conversations.reduce((sum, c) => sum + Number(c.unreadCounts?.[user.uid] || 0), 0);
  }, [conversations, user]);

  const unreadNotificationsCount = useMemo(
    () => notifications.filter((n) => !n.read).length,
    [notifications]
  );

  const value: ConnectContextValue = {
    myPublicProfile,
    setMyPublicProfile,
    configInfo,
    friends,
    friendRequests,
    conversations,
    notifications,
    callHistory,
    blocks,
    blockedUidSet,
    friendUidSet,
    presenceMap,
    lastSeenMap,
    typingByConv,
    raisedHandsByCall,
    aiConsentSignals,
    roomSnapshot,
    roomEntryStatus,
    roomRejectionReason,
    liveCaptions,
    floatingReactions,
    forceMuteEvent,
    breakoutBroadcast,
    savedGroups,
    createSavedGroup,
    deleteSavedGroup,
    incomingCall,
    outgoingCall,
    activeCall,
    callError,
    clearCallError: () => setCallError(''),
    manualPresence,
    setManualPresence,
    browserNotifPermission,
    requestBrowserNotifications,
    pendingIncomingRequestsCount,
    unreadMessagesCount,
    unreadNotificationsCount,
    activeConversationId,
    activeConversationFallback,
    setActiveConversationId,
    myE2eeFingerprint,
    myE2eePublicKeySpki,
    refreshMyE2eeIdentity,
    sendTypingSignal,
    sendUserPing,
    sendRaiseHandSignal,
    sendAiConsentSignal,
    joinMeetingRoomControl,
    leaveMeetingRoomControl,
    sendWaitingDecision,
    sendHostRoomSettings,
    sendHostMute,
    sendBreakoutManage,
    sendBreakoutMove,
    sendLiveCaption,
    sendRoomReaction,
    sendRoomPoll,
    startCall,
    acceptIncomingCall,
    declineIncomingCall,
    cancelOutgoingCall,
    joinCallByInvite,
    closeActiveCall,
  };

  return <ConnectContext.Provider value={value}>{children}</ConnectContext.Provider>;
}

export function useConnect(): ConnectContextValue {
  const ctx = useContext(ConnectContext);
  if (!ctx) {
    throw new Error('useConnect must be used inside ConnectProvider');
  }
  return ctx;
}
