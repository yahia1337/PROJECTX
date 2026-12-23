import { useState } from 'react';
import {
  Bell,
  Check,
  Compass,
  Link2,
  MessageSquare,
  Phone,
  Plus,
  Sparkles,
  UserCheck,
  UserPlus,
  Users,
  Video,
  X,
} from 'lucide-react';
import { useAuth } from '../AuthContext';
import { useConnect } from './ConnectContext';
import { DiscoverAndPartnersView } from './DiscoverAndPartnersView';
import { FriendsAndRequestsView } from './FriendsAndRequestsView';
import { ConnectMessagesView } from './ConnectMessagesView';
import { markAllNotificationsRead, markNotificationRead } from '../../lib/connectService';
import type { ConnectTab } from '../../types/connect';

export function ConnectHub() {
  const { user } = useAuth();
  const {
    configInfo,
    friends,
    callHistory,
    notifications,
    pendingIncomingRequestsCount,
    unreadMessagesCount,
    unreadNotificationsCount,
    setActiveConversationId,
    startCall,
    joinCallByInvite,
  } = useConnect();

  const [tab, setTab] = useState<ConnectTab>('discover');
  const [groupCallModalOpen, setGroupCallModalOpen] = useState(false);
  const [selectedGroupFriendIds, setSelectedGroupFriendIds] = useState<string[]>([]);
  const [groupTopic, setGroupTopic] = useState('Group English Practice Room');
  const [groupCallType, setGroupCallType] = useState<'video' | 'audio'>('video');
  const [groupMaxParticipants, setGroupMaxParticipants] = useState(6);
  const [inviteJoinInput, setInviteJoinInput] = useState('');
  const [joinError, setJoinError] = useState('');

  if (!user) return null;

  const tabs: Array<{ id: ConnectTab; label: string; icon: typeof Compass; badge?: number }> = [
    { id: 'discover', label: 'Discover', icon: Compass },
    { id: 'partners', label: 'Speaking Partners', icon: Sparkles },
    { id: 'friends', label: 'Friends', icon: Users, badge: friends.length > 0 ? undefined : undefined },
    { id: 'requests', label: 'Requests', icon: UserPlus, badge: pendingIncomingRequestsCount },
    { id: 'messages', label: 'Messages', icon: MessageSquare, badge: unreadMessagesCount },
    { id: 'calls', label: 'Calls & Rooms', icon: Video },
    { id: 'notifications', label: 'Notifications', icon: Bell, badge: unreadNotificationsCount },
  ];

  const handleOpenChatFromView = (convId: string) => {
    setActiveConversationId(convId);
    setTab('messages');
  };

  const handleStartGroupCall = async () => {
    setGroupCallModalOpen(false);
    await startCall({
      callType: groupCallType,
      mode: 'group',
      invitedParticipantIds: selectedGroupFriendIds,
      topic: groupTopic,
      maxParticipants: groupMaxParticipants,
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
    <div className="space-y-5">
      {/* Header Banner */}
      <div className="rounded-2xl bg-[#0b1026] border border-slate-800/80 p-5 flex flex-col lg:flex-row lg:items-center justify-between gap-4">
        <div>
          <h1 className="text-xl sm:text-2xl font-display font-bold text-white">Fluentra Connect</h1>
          <p className="text-xs sm:text-sm text-slate-400 mt-1">
            Discover fellow learners, message friends in real time, and practice English face-to-face in HD video rooms.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          <button
            type="button"
            onClick={() => setGroupCallModalOpen(true)}
            className="min-h-[44px] px-4 rounded-xl bg-violet-600 hover:bg-violet-500 text-white text-xs font-semibold flex items-center gap-2"
          >
            <Plus className="w-4 h-4" />
            <span>New Video Room</span>
          </button>

          <form
            onSubmit={(e) => {
              e.preventDefault();
              void handleJoinByCode();
            }}
            className="flex items-center gap-2"
          >
            <input
              value={inviteJoinInput}
              onChange={(e) => setInviteJoinInput(e.target.value)}
              placeholder="Paste invite link or ID..."
              className="min-h-[44px] w-44 sm:w-52 bg-[#060918] border border-slate-700 rounded-xl px-3 text-xs text-white focus:outline-none focus:border-violet-500"
            />
            <button
              type="submit"
              className="min-h-[44px] px-3.5 rounded-xl bg-white/10 hover:bg-white/15 border border-slate-700 text-xs font-semibold text-white flex items-center gap-1.5"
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

      {/* Navigation Sub-Tabs */}
      <div className="flex items-center gap-1.5 overflow-x-auto pb-1">
        {tabs.map((item) => {
          const Icon = item.icon;
          const active = tab === item.id;
          return (
            <button
              key={item.id}
              type="button"
              onClick={() => setTab(item.id)}
              className={`min-h-[42px] px-3.5 rounded-xl border text-xs font-medium flex items-center gap-2 whitespace-nowrap transition ${
                active
                  ? 'bg-violet-600/20 border-violet-500/50 text-white'
                  : 'bg-[#0b1026] border-slate-800/80 text-slate-400 hover:text-white hover:border-slate-700'
              }`}
            >
              <Icon className={`w-4 h-4 ${active ? 'text-violet-300' : 'text-slate-400'}`} />
              <span>{item.label}</span>
              {typeof item.badge === 'number' && item.badge > 0 && (
                <span className="px-1.5 py-0.5 rounded-full bg-violet-600 text-[10px] font-bold text-white tabular-nums">
                  {item.badge}
                </span>
              )}
            </button>
          );
        })}
      </div>

      {/* Tab Content */}
      {tab === 'discover' && <DiscoverAndPartnersView mode="discover" onOpenChat={handleOpenChatFromView} />}
      {tab === 'partners' && <DiscoverAndPartnersView mode="partners" onOpenChat={handleOpenChatFromView} />}
      {tab === 'friends' && <FriendsAndRequestsView mode="friends" onOpenChat={handleOpenChatFromView} />}
      {tab === 'requests' && <FriendsAndRequestsView mode="requests" onOpenChat={handleOpenChatFromView} />}
      {tab === 'messages' && <ConnectMessagesView />}

      {tab === 'calls' && (
        <div className="rounded-2xl bg-[#0b1026] border border-slate-800/80 p-5 space-y-4">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
            <div>
              <h3 className="text-sm font-semibold text-white">Recent Video & Voice Calls</h3>
              <p className="text-xs text-slate-400">
                {configInfo?.livekitConfigured
                  ? `LiveKit HD SFU active · up to ${configInfo.maxGroupParticipants} participants per group room`
                  : 'Peer-to-peer WebRTC ready · configure LIVEKIT_URL / API keys on server for multi-party SFU rooms'}
              </p>
            </div>
            <button
              type="button"
              onClick={() => setGroupCallModalOpen(true)}
              className="min-h-[40px] px-4 rounded-xl bg-violet-600 hover:bg-violet-500 text-xs font-semibold text-white self-start sm:self-auto"
            >
              Start Group Room
            </button>
          </div>

          {callHistory.length === 0 ? (
            <p className="text-xs text-slate-400 py-6">
              No calls yet. Start a voice/video call with a friend or invite a Speaking Partner.
            </p>
          ) : (
            <div className="space-y-2.5">
              {callHistory.map((call) => (
                <div
                  key={call.id}
                  className="p-3.5 rounded-xl bg-[#060918] border border-slate-800/80 flex flex-col sm:flex-row sm:items-center justify-between gap-3"
                >
                  <div className="min-w-0">
                    <div className="flex items-center gap-2 text-sm font-semibold text-white">
                      {call.callType === 'video' ? (
                        <Video className="w-4 h-4 text-violet-400 shrink-0" />
                      ) : (
                        <Phone className="w-4 h-4 text-sky-400 shrink-0" />
                      )}
                      <span className="truncate">{call.topic || `Call hosted by ${call.hostName}`}</span>
                    </div>
                    <p className="text-xs text-slate-400 mt-0.5">
                      Host: {call.hostName} · Mode: {call.mode.replace('_', ' ')} · Status: {call.status}
                    </p>
                    {call.aiSummaryText && (
                      <p className="text-xs text-emerald-300 mt-1.5 line-clamp-2">
                        AI Summary: {call.aiSummaryText}
                      </p>
                    )}
                  </div>

                  {(call.status === 'active' || call.status === 'ringing') && (
                    <button
                      type="button"
                      onClick={() => void joinCallByInvite(call.id)}
                      className="min-h-[38px] px-4 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-semibold shrink-0"
                    >
                      Rejoin Room
                    </button>
                  )}
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {tab === 'notifications' && (
        <div className="rounded-2xl bg-[#0b1026] border border-slate-800/80 p-5 space-y-3">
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
                    if (n.type === 'friend_request') setTab('requests');
                    else if (n.type === 'friend_accepted') setTab('friends');
                    else if (n.type === 'message' && n.targetId) {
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

      {/* Group Video Call Creation Modal */}
      {groupCallModalOpen && (
        <div className="fixed inset-0 z-50 bg-black/70 backdrop-blur-sm flex items-center justify-center p-4">
          <div className="w-full max-w-md rounded-2xl bg-[#0b1026] border border-slate-700 p-5 space-y-4 text-white">
            <div className="flex items-center justify-between">
              <h3 className="text-base font-semibold">Create Group Call Room</h3>
              <button type="button" onClick={() => setGroupCallModalOpen(false)} className="text-slate-400 hover:text-white">
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="space-y-3 text-xs">
              <label className="block">
                <span className="text-slate-400 block mb-1">Room Topic</span>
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
                    <option value="video">Video + Audio</option>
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
                    {[2, 4, 6, 8].filter((n) => n <= (configInfo?.maxGroupParticipants || 8)).map((n) => (
                      <option key={n} value={n}>
                        {n} speakers
                      </option>
                    ))}
                  </select>
                </label>
              </div>

              <div>
                <span className="text-slate-400 block mb-1.5">Invite Friends (optional — you can also share the link)</span>
                {friends.length === 0 ? (
                  <p className="text-slate-500 py-2">No friends yet — create the room and share its invite link!</p>
                ) : (
                  <div className="max-h-40 overflow-y-auto space-y-1.5 pr-1">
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
                          <span>{snap?.displayName || 'Friend'} (@{snap?.username || 'learner'})</span>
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
              className="w-full min-h-[44px] rounded-xl bg-violet-600 hover:bg-violet-500 text-xs font-semibold flex items-center justify-center gap-2"
            >
              <Video className="w-4 h-4" />
              Launch Video Room
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
