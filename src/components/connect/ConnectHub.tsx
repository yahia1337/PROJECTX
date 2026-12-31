import { useMemo, useState } from 'react';
import {
  Bell,
  Check,
  Compass,
  LayoutGrid,
  Link2,
  MessageSquare,
  Phone,
  Plus,
  ShieldCheck,
  Sparkles,
  UserCheck,
  Users,
  Video,
  X,
} from 'lucide-react';
import { useAuth } from '../AuthContext';
import { useConnect } from './ConnectContext';
import { DiscoverAndPartnersView } from './DiscoverAndPartnersView';
import { FriendsAndRequestsView } from './FriendsAndRequestsView';
import { ConnectMessagesView } from './ConnectMessagesView';
import { ConnectGroupsView } from './ConnectGroupsView';
import { markAllNotificationsRead, markNotificationRead } from '../../lib/connectService';
import type { ConnectTab, ConversationRecord } from '../../types/connect';

export function ConnectHub() {
  const { user } = useAuth();
  const {
    configInfo,
    friends,
    callHistory,
    notifications,
    presenceMap,
    pendingIncomingRequestsCount,
    unreadMessagesCount,
    unreadNotificationsCount,
    setActiveConversationId,
    startCall,
    joinCallByInvite,
  } = useConnect();

  const [tab, setTab] = useState<ConnectTab>('calls');
  const [groupCallModalOpen, setGroupCallModalOpen] = useState(false);
  const [selectedGroupFriendIds, setSelectedGroupFriendIds] = useState<string[]>([]);
  const [groupTopic, setGroupTopic] = useState('Fluentra Live Speaking Studio');
  const [groupCallType, setGroupCallType] = useState<'video' | 'audio'>('video');
  const [groupMaxParticipants, setGroupMaxParticipants] = useState(6);
  const [waitingRoomEnabled, setWaitingRoomEnabled] = useState(false);
  const [isAiLearningRoom, setIsAiLearningRoom] = useState(false);
  const [inviteJoinInput, setInviteJoinInput] = useState('');
  const [joinError, setJoinError] = useState('');

  const onlineFriends = useMemo(() => {
    if (!user) return [];
    return friends.filter((f) => {
      const otherUid = f.userIds.find((id) => id !== user.uid) || '';
      const st = presenceMap[otherUid];
      return st === 'online' || st === 'in_call' || st === 'away';
    });
  }, [friends, presenceMap, user]);

  const activeRooms = useMemo(
    () => callHistory.filter((c) => c.status === 'active' || c.status === 'ringing').slice(0, 4),
    [callHistory]
  );

  if (!user) return null;

  const tabs: Array<{ id: ConnectTab; label: string; icon: typeof Compass; badge?: number }> = [
    { id: 'calls', label: 'Meetings', icon: Video, badge: activeRooms.length },
    { id: 'messages', label: 'Messages', icon: MessageSquare, badge: unreadMessagesCount },
    { id: 'friends', label: 'Friends', icon: Users, badge: pendingIncomingRequestsCount },
    { id: 'groups', label: 'Groups', icon: LayoutGrid },
    { id: 'discover', label: 'Discover', icon: Compass },
    { id: 'notifications', label: 'Alerts', icon: Bell, badge: unreadNotificationsCount },
  ];

  const handleOpenChatFromView = (convId: string, initialConv?: ConversationRecord) => {
    setActiveConversationId(convId, initialConv);
    setTab('messages');
  };

  const openMeetingModal = (aiMode = false) => {
    setIsAiLearningRoom(aiMode);
    setGroupTopic(aiMode ? 'AI Speaking & Fluency Practice Room' : 'Fluentra Live Speaking Studio');
    setGroupCallType('video');
    setWaitingRoomEnabled(false);
    setGroupCallModalOpen(true);
  };

  const handleStartGroupCall = async () => {
    setGroupCallModalOpen(false);
    await startCall({
      callType: groupCallType,
      mode: isAiLearningRoom && selectedGroupFriendIds.length <= 1 ? 'speaking_partner' : 'group',
      invitedParticipantIds: selectedGroupFriendIds,
      topic: groupTopic,
      maxParticipants: groupMaxParticipants,
      waitingRoomEnabled,
      isAiLearningRoom,
    });
    setSelectedGroupFriendIds([]);
  };

  const handleJoinByCode = async () => {
    const clean = inviteJoinInput.trim();
    if (!clean) return;
    setJoinError('');
    try {
      const code = clean.includes('connectInvite=')
        ? new URL(clean, window.location.origin).searchParams.get('connectInvite') || clean
        : clean;
      await joinCallByInvite(code);
      setInviteJoinInput('');
    } catch (err) {
      setJoinError(err instanceof Error ? err.message : 'Unable to join room.');
    }
  };

  return (
    <div className="space-y-4 sm:space-y-5">
      {/* Call Connect Quick Header */}
      <div className="rounded-2xl bg-gradient-to-br from-[#0b112b] via-[#0d1333] to-[#171238] border border-violet-500/30 p-3.5 sm:p-5 flex flex-col xl:flex-row xl:items-center justify-between gap-3 sm:gap-4 shadow-xl">
        <div className="flex items-center gap-3 min-w-0">
          <div className="w-9 h-9 rounded-xl bg-gradient-to-br from-violet-500 to-fuchsia-600 flex items-center justify-center text-white shrink-0 shadow-lg shadow-violet-600/30">
            <Video className="w-4 h-4" />
          </div>
          <div className="min-w-0">
            <h1 className="text-base sm:text-xl font-display font-bold text-white tracking-tight truncate">
              Fluentra Connect
            </h1>
            <p className="text-[11px] sm:text-xs text-slate-300 truncate">
              Meetings, 1-on-1 calls, encrypted chat &amp; study groups
            </p>
          </div>
        </div>

        <div className="grid grid-cols-2 sm:flex sm:flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => openMeetingModal(false)}
            className="min-h-[42px] px-3 sm:px-4 rounded-xl bg-violet-600 hover:bg-violet-500 text-white text-xs font-semibold flex items-center justify-center gap-1.5 whitespace-nowrap shadow-lg shadow-violet-600/25"
          >
            <Plus className="w-4 h-4 shrink-0" />
            <span>New Meeting</span>
          </button>

          <button
            type="button"
            onClick={() => openMeetingModal(true)}
            className="min-h-[42px] px-3 sm:px-3.5 rounded-xl bg-emerald-600/20 hover:bg-emerald-600/30 border border-emerald-500/40 text-emerald-200 text-xs font-semibold flex items-center justify-center gap-1.5 whitespace-nowrap"
          >
            <Sparkles className="w-4 h-4 shrink-0" />
            <span>AI Room</span>
          </button>

          <form
            onSubmit={(e) => {
              e.preventDefault();
              void handleJoinByCode();
            }}
            className="col-span-2 sm:col-span-1 flex items-center gap-2 w-full sm:w-auto"
          >
            <input
              value={inviteJoinInput}
              onChange={(e) => setInviteJoinInput(e.target.value)}
              placeholder="Paste invite link or room ID..."
              className="min-h-[42px] flex-1 min-w-0 sm:flex-initial sm:w-44 bg-[#060918]/90 border border-slate-700 rounded-xl px-3 text-xs text-white focus:outline-none focus:border-violet-500"
            />
            <button
              type="submit"
              className="min-h-[42px] px-3.5 rounded-xl bg-white/10 hover:bg-white/15 border border-slate-700 text-xs font-semibold text-white flex items-center gap-1.5 whitespace-nowrap shrink-0"
            >
              <Link2 className="w-3.5 h-3.5" />
              <span>Join</span>
            </button>
          </form>
        </div>
      </div>

      {joinError && (
        <div className="rounded-xl bg-rose-500/15 border border-rose-500/35 px-4 py-2.5 text-xs text-rose-200 flex items-center justify-between">
          <span>{joinError}</span>
          <button type="button" onClick={() => setJoinError('')}>
            <X className="w-4 h-4" />
          </button>
        </div>
      )}

      {/* Streamlined Navigation Bar (Mobile 3x2 compact tiles · Tablet & PC 6-column row) */}
      <div className="grid grid-cols-3 sm:grid-cols-6 gap-1.5">
        {tabs.map((item) => {
          const Icon = item.icon;
          const active = tab === item.id;
          return (
            <button
              key={item.id}
              type="button"
              onClick={() => setTab(item.id)}
              className={`relative min-h-[54px] sm:min-h-[44px] py-2 sm:py-0 px-2 sm:px-3 rounded-xl border text-[11px] sm:text-xs font-medium flex flex-col sm:flex-row items-center justify-center gap-1 sm:gap-1.5 whitespace-nowrap transition ${
                active
                  ? 'bg-violet-600/20 border-violet-500/50 text-white shadow-sm shadow-violet-950/40'
                  : 'bg-[#0b1026] border-slate-800/80 text-slate-400 hover:text-white hover:border-slate-700'
              }`}
            >
              <Icon className={`w-4 h-4 shrink-0 ${active ? 'text-violet-300' : 'text-slate-400'}`} />
              <span className="truncate max-w-full">{item.label}</span>
              {typeof item.badge === 'number' && item.badge > 0 && (
                <span className="absolute top-1.5 right-1.5 sm:static px-1.5 py-0.5 rounded-full bg-violet-600 text-[10px] font-bold text-white tabular-nums shrink-0 leading-none">
                  {item.badge}
                </span>
              )}
            </button>
          );
        })}
      </div>

      {/* Essential Call Connect Sub-Views */}
      {tab === 'discover' && <DiscoverAndPartnersView mode="discover" onOpenChat={handleOpenChatFromView} />}
      {tab === 'friends' && <FriendsAndRequestsView onOpenChat={handleOpenChatFromView} />}
      {tab === 'groups' && <ConnectGroupsView />}
      {tab === 'messages' && <ConnectMessagesView />}

      {tab === 'calls' && (
        <div className="space-y-4">
          {activeRooms.length > 0 && (
            <div className="rounded-2xl bg-emerald-950/25 border border-emerald-500/35 p-3.5 sm:p-4 space-y-2.5">
              <div className="flex items-center justify-between gap-2">
                <h3 className="text-xs sm:text-sm font-semibold text-emerald-300">Active Rooms Open Now</h3>
                <span className="text-[11px] text-emerald-200/80 tabular-nums">{activeRooms.length} live</span>
              </div>
              <div className="grid grid-cols-1 md:grid-cols-2 gap-2">
                {activeRooms.map((room) => (
                  <div
                    key={room.id}
                    className="p-3 rounded-xl bg-[#060918] border border-emerald-500/30 flex items-center justify-between gap-2"
                  >
                    <div className="min-w-0">
                      <p className="text-xs font-semibold text-white truncate">
                        {room.topic || `Room hosted by ${room.hostName}`}
                      </p>
                      <p className="text-[11px] text-slate-400">
                        {room.mode.replace('_', ' ')} · {room.status}
                      </p>
                    </div>
                    <button
                      type="button"
                      onClick={() => void joinCallByInvite(room.id)}
                      className="min-h-[36px] px-3 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-xs font-semibold text-white whitespace-nowrap shrink-0"
                    >
                      Rejoin
                    </button>
                  </div>
                ))}
              </div>
            </div>
          )}

          <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
            {/* Online Friends — Quick 1-Click Call */}
            <div className="lg:col-span-5 rounded-2xl bg-[#0b1026] border border-slate-800/80 p-3.5 sm:p-4 space-y-3">
              <div className="flex items-center justify-between gap-2">
                <h3 className="text-sm font-semibold text-white">Online Friends</h3>
                <button
                  type="button"
                  onClick={() => setTab(friends.length === 0 ? 'discover' : 'friends')}
                  className="text-xs text-violet-300 hover:text-white whitespace-nowrap"
                >
                  {friends.length === 0 ? 'Find learners' : `All friends (${friends.length})`}
                </button>
              </div>
              {onlineFriends.length === 0 ? (
                <p className="text-xs text-slate-400 leading-relaxed">
                  No friends online right now. Find speaking partners in Discover or launch a meeting and share the invite link.
                </p>
              ) : (
                <div className="space-y-2">
                  {onlineFriends.slice(0, 4).map((f) => {
                    const otherUid = f.userIds.find((id) => id !== user.uid) || '';
                    const snap = f.profiles?.[otherUid];
                    const name = snap?.displayName || 'Friend';
                    return (
                      <div
                        key={f.id}
                        className="p-2.5 rounded-xl bg-[#060918] border border-slate-800 flex items-center justify-between gap-2"
                      >
                        <div className="min-w-0">
                          <p className="text-xs font-semibold text-white truncate">{name}</p>
                          <p className="text-[11px] text-emerald-400">Online · Ready</p>
                        </div>
                        <div className="flex items-center gap-1.5 shrink-0">
                          <button
                            type="button"
                            onClick={() =>
                              void startCall({
                                callType: 'audio',
                                mode: 'direct',
                                invitedParticipantIds: [otherUid],
                                recipientName: name,
                                topic: `Voice Call with ${name}`,
                              })
                            }
                            className="min-w-[38px] min-h-[38px] rounded-lg bg-sky-600/20 hover:bg-sky-600/35 text-sky-200 flex items-center justify-center"
                            title="Audio Call"
                          >
                            <Phone className="w-4 h-4" />
                          </button>
                          <button
                            type="button"
                            onClick={() =>
                              void startCall({
                                callType: 'video',
                                mode: 'direct',
                                invitedParticipantIds: [otherUid],
                                recipientName: name,
                                topic: `Video Call with ${name}`,
                              })
                            }
                            className="min-w-[38px] min-h-[38px] rounded-lg bg-violet-600 hover:bg-violet-500 text-white flex items-center justify-center"
                            title="Video Call"
                          >
                            <Video className="w-4 h-4" />
                          </button>
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>

            {/* Recent Video & Voice Meetings */}
            <div className="lg:col-span-7 rounded-2xl bg-[#0b1026] border border-slate-800/80 p-3.5 sm:p-5 space-y-3.5">
              <div className="flex items-center justify-between gap-2">
                <div className="min-w-0">
                  <h3 className="text-sm font-semibold text-white">Recent Meetings</h3>
                  <p className="text-[11px] sm:text-xs text-slate-400 truncate">
                    {configInfo?.livekitConfigured
                      ? `LiveKit HD SFU · up to ${configInfo.maxGroupParticipants} participants`
                      : 'WebRTC HD audio & video with screen share'}
                  </p>
                </div>
                <span className="text-xs text-slate-400 tabular-nums shrink-0">
                  {callHistory.length} total
                </span>
              </div>

              {callHistory.length === 0 ? (
                <p className="text-xs text-slate-400 py-3">
                  No calls yet. Tap New Meeting or AI Room above to start a session.
                </p>
              ) : (
                <div className="space-y-2.5">
                  {callHistory.map((call) => (
                    <div
                      key={call.id}
                      className="p-3 rounded-xl bg-[#060918] border border-slate-800/80 flex flex-col sm:flex-row sm:items-center justify-between gap-2.5"
                    >
                      <div className="min-w-0">
                        <div className="flex items-center gap-2 text-xs sm:text-sm font-semibold text-white">
                          {call.callType === 'video' ? (
                            <Video className="w-4 h-4 text-violet-400 shrink-0" />
                          ) : (
                            <Phone className="w-4 h-4 text-sky-400 shrink-0" />
                          )}
                          <span className="truncate">{call.topic || `Meeting hosted by ${call.hostName}`}</span>
                        </div>
                        <p className="text-[11px] sm:text-xs text-slate-400 mt-0.5 truncate">
                          {call.hostName} · {call.mode.replace('_', ' ')} · {call.status}
                        </p>
                        {call.aiSummaryText && (
                          <p className="text-[11px] sm:text-xs text-emerald-300 mt-1.5 line-clamp-2">
                            AI Summary: {call.aiSummaryText}
                          </p>
                        )}
                      </div>

                      {(call.status === 'active' || call.status === 'ringing') && (
                        <button
                          type="button"
                          onClick={() => void joinCallByInvite(call.id)}
                          className="w-full sm:w-auto min-h-[38px] px-4 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-semibold shrink-0 whitespace-nowrap"
                        >
                          Rejoin Room
                        </button>
                      )}
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>
        </div>
      )}

      {tab === 'notifications' && (
        <div className="rounded-2xl bg-[#0b1026] border border-slate-800/80 p-4 sm:p-5 space-y-3">
          <div className="flex items-center justify-between">
            <h3 className="text-sm font-semibold text-white">Connect Notifications</h3>
            {unreadNotificationsCount > 0 && (
              <button
                type="button"
                onClick={() => void markAllNotificationsRead(notifications)}
                className="text-xs text-violet-300 hover:text-white flex items-center gap-1"
              >
                <Check className="w-3.5 h-3.5" />
                Mark all read
              </button>
            )}
          </div>

          {notifications.length === 0 ? (
            <p className="text-xs text-slate-400 py-6">No notifications yet.</p>
          ) : (
            <div className="space-y-2">
              {notifications.map((n) => (
                <button
                  key={n.id}
                  type="button"
                  onClick={() => {
                    void markNotificationRead(n.id);
                    if (n.type === 'friend_request' || n.type === 'friend_accepted') {
                      setTab('friends');
                    } else if (n.type === 'message' && n.targetId) {
                      setActiveConversationId(n.targetId);
                      setTab('messages');
                    } else if (n.type === 'speaking_invite' || n.type === 'incoming_call') {
                      setTab('calls');
                    }
                  }}
                  className={`w-full text-left p-3.5 rounded-xl border transition flex items-start justify-between gap-3 ${
                    n.read
                      ? 'bg-[#060918] border-slate-800/80 text-slate-400'
                      : 'bg-violet-600/10 border-violet-500/40 text-white'
                  }`}
                >
                  <div className="min-w-0">
                    <p className="text-xs font-semibold">{n.title}</p>
                    <p className="text-xs text-slate-400 mt-0.5">{n.body}</p>
                  </div>
                  {!n.read && <span className="w-2 h-2 rounded-full bg-violet-400 shrink-0 mt-1" />}
                </button>
              ))}
            </div>
          )}
        </div>
      )}

      {/* Meeting / AI Learning Room Launcher Modal */}
      {groupCallModalOpen && (
        <div className="fixed inset-0 z-50 bg-black/75 backdrop-blur-sm flex items-center justify-center p-4">
          <div className="w-full max-w-md rounded-2xl bg-[#0b1026] border border-slate-700 p-5 space-y-4 text-white">
            <div className="flex items-center justify-between">
              <div>
                <h3 className="text-base font-semibold">
                  {isAiLearningRoom ? 'Launch AI Learning Room' : 'Create Meeting Room'}
                </h3>
                <p className="text-[11px] text-slate-400">
                  Opens your Pre-Join Studio for camera, mic test &amp; security controls
                </p>
              </div>
              <button
                type="button"
                onClick={() => setGroupCallModalOpen(false)}
                className="text-slate-400 hover:text-white"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="space-y-3 text-xs">
              <label className="block">
                <span className="text-slate-400 block mb-1">Meeting Topic</span>
                <input
                  value={groupTopic}
                  onChange={(e) => setGroupTopic(e.target.value)}
                  maxLength={120}
                  className="w-full min-h-[42px] bg-[#060918] border border-slate-700 rounded-xl px-3 text-white"
                />
              </label>

              <div className="grid grid-cols-2 gap-2.5">
                <label className="block">
                  <span className="text-slate-400 block mb-1">Call Mode</span>
                  <select
                    value={groupCallType}
                    onChange={(e) => setGroupCallType(e.target.value as 'video' | 'audio')}
                    className="w-full min-h-[42px] bg-[#060918] border border-slate-700 rounded-xl px-3 text-white"
                  >
                    <option value="video">HD Video + Audio</option>
                    <option value="audio">Audio Only</option>
                  </select>
                </label>

                <label className="block">
                  <span className="text-slate-400 block mb-1">Max Participants</span>
                  <select
                    value={groupMaxParticipants}
                    onChange={(e) => setGroupMaxParticipants(Number(e.target.value))}
                    className="w-full min-h-[42px] bg-[#060918] border border-slate-700 rounded-xl px-3 text-white"
                  >
                    {[2, 4, 6, 8, 12, 16]
                      .filter((n) => n <= Math.max(8, configInfo?.maxGroupParticipants || 8))
                      .map((n) => (
                        <option key={n} value={n}>
                          {n} speakers
                        </option>
                      ))}
                  </select>
                </label>
              </div>

              <div className="space-y-2 rounded-xl bg-[#060918] border border-slate-800 p-3">
                <label className="flex items-center justify-between gap-2 cursor-pointer">
                  <span className="flex items-center gap-2 text-slate-200">
                    <ShieldCheck className="w-4 h-4 text-emerald-400" />
                    <span>Enable Waiting Room (Host Admit)</span>
                  </span>
                  <input
                    type="checkbox"
                    checked={waitingRoomEnabled}
                    onChange={(e) => setWaitingRoomEnabled(e.target.checked)}
                    className="rounded border-slate-600 bg-[#0b1026] text-violet-500"
                  />
                </label>
                <label className="flex items-center justify-between gap-2 cursor-pointer">
                  <span className="flex items-center gap-2 text-slate-200">
                    <Sparkles className="w-4 h-4 text-violet-400" />
                    <span>AI Learning Room Mode (Captions &amp; Coach)</span>
                  </span>
                  <input
                    type="checkbox"
                    checked={isAiLearningRoom}
                    onChange={(e) => setIsAiLearningRoom(e.target.checked)}
                    className="rounded border-slate-600 bg-[#0b1026] text-violet-500"
                  />
                </label>
              </div>

              <div>
                <span className="text-slate-400 block mb-1.5">
                  Invite Friends (optional — or copy the link in Pre-Join Studio)
                </span>
                {friends.length === 0 ? (
                  <p className="text-slate-500 py-2">
                    No friends added yet — launch now and copy your meeting link to invite anyone!
                  </p>
                ) : (
                  <div className="max-h-36 overflow-y-auto space-y-1.5 pr-1">
                    {friends.map((f) => {
                      const otherUid = f.userIds.find((id) => id !== user.uid) || '';
                      const snap = f.profiles?.[otherUid];
                      const selected = selectedGroupFriendIds.includes(otherUid);
                      return (
                        <button
                          key={f.id}
                          type="button"
                          onClick={() =>
                            setSelectedGroupFriendIds((prev) =>
                              selected ? prev.filter((x) => x !== otherUid) : [...prev, otherUid]
                            )
                          }
                          className={`w-full p-2.5 rounded-xl border flex items-center justify-between text-left ${
                            selected
                              ? 'bg-violet-600/25 border-violet-500 text-white'
                              : 'bg-[#060918] border-slate-800 text-slate-300'
                          }`}
                        >
                          <span>
                            {snap?.displayName || 'Friend'} (@{snap?.username || 'learner'})
                          </span>
                          {selected && <UserCheck className="w-4 h-4 text-violet-300" />}
                        </button>
                      );
                    })}
                  </div>
                )}
              </div>
            </div>

            <button
              type="button"
              onClick={() => void handleStartGroupCall()}
              className="w-full min-h-[44px] rounded-xl bg-violet-600 hover:bg-violet-500 text-xs font-semibold flex items-center justify-center gap-2 whitespace-nowrap"
            >
              <Video className="w-4 h-4" />
              <span>Enter Pre-Join Studio</span>
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
