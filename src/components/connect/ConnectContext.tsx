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
  FriendRequestRecord,
  FriendshipRecord,
  IncomingCallAlert,
  OnlinePresence,
  PublicStudentProfile,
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
  typingByConv: Record<string, number>;
  raisedHandsByCall: Record<string, Record<string, string>>;
  aiConsentSignals: Record<string, Record<string, boolean>>;
  incomingCall: IncomingCallAlert | null;
  activeCall: ActiveCallConnection | null;
  callError: string;
  clearCallError: () => void;
  pendingIncomingRequestsCount: number;
  unreadMessagesCount: number;
  unreadNotificationsCount: number;
  activeConversationId: string | null;
  setActiveConversationId: (id: string | null) => void;
  sendTypingSignal: (conversationId: string, recipientUid: string, isTyping: boolean) => void;
  sendUserPing: (recipientUid: string, eventKind: 'friend_request' | 'friend_accepted' | 'message' | 'speaking_invite', targetId?: string, preview?: string) => void;
  sendRaiseHandSignal: (sessionId: string, recipientUids: string[], raised: boolean) => void;
  sendAiConsentSignal: (sessionId: string, recipientUids: string[], consented: boolean) => void;
  startCall: (params: {
    callType: CallType;
    mode: CallMode;
    invitedParticipantIds: string[];
    topic?: string;
    cefrLevel?: CefrLevel;
    maxParticipants?: number;
  }) => Promise<ActiveCallConnection | null>;
  acceptIncomingCall: () => Promise<void>;
  declineIncomingCall: () => Promise<void>;
  joinCallByInvite: (inviteOrSession: string) => Promise<void>;
  closeActiveCall: () => void;
}

const ConnectContext = createContext<ConnectContextValue | null>(null);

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
  const [typingByConv, setTypingByConv] = useState<Record<string, number>>({});
  const [raisedHandsByCall, setRaisedHandsByCall] = useState<Record<string, Record<string, string>>>({});
  const [aiConsentSignals, setAiConsentSignals] = useState<Record<string, Record<string, boolean>>>({});
  const [incomingCall, setIncomingCall] = useState<IncomingCallAlert | null>(null);
  const [activeCall, setActiveCall] = useState<ActiveCallConnection | null>(null);
  const [callError, setCallError] = useState('');
  const [activeConversationId, setActiveConversationId] = useState<string | null>(null);

  const wsRef = useRef<WebSocket | null>(null);
  const reconnectTimerRef = useRef<number | null>(null);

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

  // Provision public profile & fetch runtime Connect capabilities
  useEffect(() => {
    if (!user || !profile || !isVerified) {
      setMyPublicProfile(null);
      return;
    }
    let active = true;
    void ensurePublicProfile(profile)
      .then((pub) => {
        if (active) setMyPublicProfile(pub);
      })
      .catch((err) => console.error('Public profile sync error:', err));

    void getConnectConfig()
      .then((cfg) => {
        if (active) setConfigInfo(cfg);
      })
      .catch(() => null);

    return () => {
      active = false;
    };
  }, [user, profile, isVerified]);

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
        ws.send(
          JSON.stringify({
            type: 'auth',
            idToken,
            displayName: myPublicProfile?.displayName || profile?.displayName || 'Learner',
            showOnlineStatus: myPublicProfile?.showOnlineStatus !== false,
            presence: activeCall ? 'in_call' : 'online',
            friendUids: Array.from(friendUidSet),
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
          } else if (type === 'presence_update' && typeof msg.uid === 'string') {
            setPresenceMap((prev) => ({
              ...prev,
              [msg.uid as string]: (msg.status as OnlinePresence) || 'offline',
            }));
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
            if (blockedUidSet.has(hostId)) return;
            if (myPublicProfile?.allowCallsFrom === 'nobody') return;
            if (myPublicProfile?.allowCallsFrom === 'friends' && !friendUidSet.has(hostId)) return;
            if (activeCall) {
              void respondToCall({ sessionId: msg.sessionId, action: 'busy', displayName: profile?.displayName });
              return;
            }
            setIncomingCall({
              sessionId: msg.sessionId,
              roomName: String(msg.roomName || ''),
              callType: msg.callType === 'audio' ? 'audio' : 'video',
              mode: (msg.mode as CallMode) || 'direct',
              hostId,
              hostName: String(msg.hostName || 'Student'),
              hostAvatarUrl: typeof msg.hostAvatarUrl === 'string' ? msg.hostAvatarUrl : undefined,
              topic: typeof msg.topic === 'string' ? msg.topic : undefined,
              cefrLevel: msg.cefrLevel as CefrLevel | undefined,
              inviteCode: typeof msg.inviteCode === 'string' ? msg.inviteCode : undefined,
              createdAtMs: Number(msg.createdAtMs || Date.now()),
            });
          } else if (type === 'call_ended' || type === 'call_kicked') {
            const sid = String(msg.sessionId || '');
            setIncomingCall((prev) => (prev?.sessionId === sid ? null : prev));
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
            setCallError(`${decliner} declined the call.`);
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
  }, [user, isVerified]);

  // Keep friend watch list & in-call presence updated over existing WS
  useEffect(() => {
    const ws = wsRef.current;
    if (!ws || ws.readyState !== WebSocket.OPEN) return;
    ws.send(JSON.stringify({ type: 'watch_friends', friendUids: Array.from(friendUidSet) }));
  }, [friendUidSet]);

  useEffect(() => {
    const ws = wsRef.current;
    if (!ws || ws.readyState !== WebSocket.OPEN) return;
    ws.send(
      JSON.stringify({
        type: 'presence',
        showOnlineStatus: myPublicProfile?.showOnlineStatus !== false,
        status: activeCall ? 'in_call' : 'online',
      })
    );
  }, [activeCall, myPublicProfile?.showOnlineStatus]);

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

  const startCall = useCallback(
    async (params: {
      callType: CallType;
      mode: CallMode;
      invitedParticipantIds: string[];
      topic?: string;
      cefrLevel?: CefrLevel;
      maxParticipants?: number;
    }): Promise<ActiveCallConnection | null> => {
      setCallError('');
      try {
        const conn = await createCallSession({
          ...params,
          hostName: myPublicProfile?.displayName || profile?.displayName || 'Learner',
          hostAvatarUrl: myPublicProfile?.avatarUrl || profile?.avatarUrl || '',
          cefrLevel: params.cefrLevel || profile?.cefrLevel || 'B1',
        });
        setActiveCall({
          ...conn,
          hostId: user?.uid || '',
        });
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
    setActiveCall(null);
  }, []);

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
    typingByConv,
    raisedHandsByCall,
    aiConsentSignals,
    incomingCall,
    activeCall,
    callError,
    clearCallError: () => setCallError(''),
    pendingIncomingRequestsCount,
    unreadMessagesCount,
    unreadNotificationsCount,
    activeConversationId,
    setActiveConversationId,
    sendTypingSignal,
    sendUserPing,
    sendRaiseHandSignal,
    sendAiConsentSignal,
    startCall,
    acceptIncomingCall,
    declineIncomingCall,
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
