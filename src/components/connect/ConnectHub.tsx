import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Bell,
  Calendar,
  Check,
  Compass,
  Copy,
  LayoutGrid,
  Link2,
  MessageSquare,
  Phone,
  Plus,
  Search,
  Share2,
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
import { CreateMeetingModal } from '../meet/CreateMeetingModal';
import { markAllNotificationsRead, markNotificationRead } from '../../lib/connectService';
import {
  copyTextSafe,
  fetchMyMeetings,
  shareMeetingNative,
} from '../../lib/meetingClient';
import {
  buildMeetingInvitationText,
  buildMeetingUrl,
  extractMeetingIdFromInput,
  type HostMeetingSummary,
  type MeetingType,
} from '../../types/meeting';
import type { ConnectTab, ConversationRecord } from '../../types/connect';

export function ConnectHub() {
  const { user, profile } = useAuth();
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
  const [createMeetingOpen, setCreateMeetingOpen] = useState(false);
  const [createMeetingInitialType, setCreateMeetingInitialType] = useState<MeetingType>('instant');
  const [myMeetings, setMyMeetings] = useState<HostMeetingSummary[]>([]);
  const [meetingSearch, setMeetingSearch] = useState('');
  const [showJoinInput, setShowJoinInput] = useState(false);
  const [nowClock, setNowClock] = useState(() => new Date());
  const [copiedMeetingBadge, setCopiedMeetingBadge] = useState<string | null>(null);
  const [selectedGroupFriendIds, setSelectedGroupFriendIds] = useState<string[]>([]);
  const [groupTopic, setGroupTopic] = useState('Fluentra Live Speaking Studio');
  const [groupCallType, setGroupCallType] = useState<'video' | 'audio'>('video');
  const [groupMaxParticipants, setGroupMaxParticipants] = useState(6);
  const [waitingRoomEnabled, setWaitingRoomEnabled] = useState(false);
  const [isAiLearningRoom, setIsAiLearningRoom] = useState(false);
  const [inviteJoinInput, setInviteJoinInput] = useState('');
  const [joinError, setJoinError] = useState('');

  useEffect(() => {
    const timer = window.setInterval(() => setNowClock(new Date()), 30_000);
    return () => window.clearInterval(timer);
  }, []);

  const refreshMyMeetings = useCallback(async () => {
    if (!user) return;
    try {
      const list = await fetchMyMeetings();
      setMyMeetings(list.filter((m) => m.status !== 'ended' && !m.isExpired));
    } catch {
      // Non-blocking
    }
  }, [user]);

  useEffect(() => {
    void refreshMyMeetings();
  }, [refreshMyMeetings]);

  const filteredMeetings = useMemo(() => {
    const q = meetingSearch.trim().toLowerCase();
    if (!q) return myMeetings;
    return myMeetings.filter(
      (m) =>
        m.title.toLowerCase().includes(q) ||
        m.meetingId.toLowerCase().includes(q) ||
        m.type.toLowerCase().includes(q)
    );
  }, [myMeetings, meetingSearch]);

  const navigateToMeetingRoute = useCallback((meetingId: string) => {
    const path = `/meet/${encodeURIComponent(meetingId)}`;
    try {
      window.history.pushState({}, '', path);
      window.dispatchEvent(new PopStateEvent('popstate'));
    } catch {
      window.location.href = path;
    }
  }, []);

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
    const meetId = extractMeetingIdFromInput(clean);
    if (meetId) {
      setInviteJoinInput('');
      navigateToMeetingRoute(meetId);
      return;
    }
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
    <div className="space-y-4">
      {/* Clean Zoom-style Top Bar */}
      <div className="flex flex-col gap-3 rounded-2xl border border-white/[0.08] bg-[#14171D] p-3.5 sm:flex-row sm:items-center sm:justify-between sm:px-5 sm:py-4">
        <div className="min-w-0">
          <h1 className="text-base font-semibold tracking-tight text-white sm:text-lg">
            Fluentra Connect
          </h1>
          <p className="text-xs text-slate-400">
            Meetings, calls, messages &amp; speaking groups
          </p>
        </div>

        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => {
              setCreateMeetingInitialType('instant');
              setCreateMeetingOpen(true);
            }}
            className="inline-flex min-h-[40px] items-center justify-center gap-1.5 rounded-xl bg-[#0E72ED] px-4 text-xs font-semibold text-white transition hover:bg-[#1A7FF5] whitespace-nowrap"
          >
            <Plus className="h-4 w-4" />
            <span>New Meeting</span>
          </button>
          <button
            type="button"
            onClick={() => openMeetingModal(true)}
            className="inline-flex min-h-[40px] items-center justify-center gap-1.5 rounded-xl border border-white/10 bg-white/[0.04] px-3.5 text-xs font-medium text-slate-200 transition hover:bg-white/[0.08] whitespace-nowrap"
          >
            <Sparkles className="h-3.5 w-3.5 text-emerald-400" />
            <span>AI Room</span>
          </button>
        </div>
      </div>

      {/* Navigation Tabs */}
      <div className="grid grid-cols-3 gap-1.5 sm:grid-cols-6">
        {tabs.map((item) => {
          const Icon = item.icon;
          const active = tab === item.id;
          return (
            <button
              key={item.id}
              type="button"
              onClick={() => setTab(item.id)}
              className={`relative flex min-h-[48px] flex-col items-center justify-center gap-1 rounded-xl border px-2 text-[11px] font-medium transition sm:min-h-[42px] sm:flex-row sm:gap-1.5 sm:text-xs whitespace-nowrap ${
                active
                  ? 'border-[#0E72ED]/50 bg-[#0E72ED]/15 text-white'
                  : 'border-white/[0.07] bg-[#14171D] text-slate-400 hover:border-white/15 hover:text-white'
              }`}
            >
              <Icon className={`h-4 w-4 shrink-0 ${active ? 'text-[#6BA8FF]' : 'text-slate-400'}`} />
              <span className="max-w-full truncate">{item.label}</span>
              {typeof item.badge === 'number' && item.badge > 0 && (
                <span className="absolute right-1.5 top-1.5 rounded-full bg-[#0E72ED] px-1.5 py-0.5 text-[10px] font-bold leading-none text-white tabular-nums sm:static">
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
          {/* Authentic Zoom Workplace Home 2-Column Dashboard */}
          <div className="grid grid-cols-1 gap-4 lg:grid-cols-12">
            {/* Left Column: Zoom 2x2 Action Tiles + Join by ID */}
            <div className="flex flex-col justify-between rounded-2xl border border-white/[0.08] bg-[#14171D] p-5 lg:col-span-5">
              <div className="mx-auto grid w-full max-w-xs grid-cols-2 gap-x-6 gap-y-5 py-2">
                <button
                  type="button"
                  onClick={() => {
                    setCreateMeetingInitialType('instant');
                    setCreateMeetingOpen(true);
                  }}
                  className="group flex flex-col items-center gap-2 text-center"
                >
                  <div className="flex h-16 w-16 items-center justify-center rounded-2xl bg-[#F26D21] text-white shadow-md transition-transform group-hover:scale-105">
                    <Video className="h-7 w-7" />
                  </div>
                  <span className="text-xs font-medium text-slate-200">New Meeting</span>
                </button>

                <button
                  type="button"
                  onClick={() => setShowJoinInput((s) => !s)}
                  className="group flex flex-col items-center gap-2 text-center"
                >
                  <div className="flex h-16 w-16 items-center justify-center rounded-2xl bg-[#0E72ED] text-white shadow-md transition-transform group-hover:scale-105">
                    <Plus className="h-7 w-7" />
                  </div>
                  <span className="text-xs font-medium text-slate-200">Join</span>
                </button>

                <button
                  type="button"
                  onClick={() => {
                    setCreateMeetingInitialType('scheduled');
                    setCreateMeetingOpen(true);
                  }}
                  className="group flex flex-col items-center gap-2 text-center"
                >
                  <div className="flex h-16 w-16 items-center justify-center rounded-2xl bg-[#0E72ED] text-white shadow-md transition-transform group-hover:scale-105">
                    <Calendar className="h-7 w-7" />
                  </div>
                  <span className="text-xs font-medium text-slate-200">Schedule</span>
                </button>

                <button
                  type="button"
                  onClick={() => {
                    setCreateMeetingInitialType('personal');
                    setCreateMeetingOpen(true);
                  }}
                  className="group flex flex-col items-center gap-2 text-center"
                >
                  <div className="flex h-16 w-16 items-center justify-center rounded-2xl bg-[#0E72ED] text-white shadow-md transition-transform group-hover:scale-105">
                    <Users className="h-7 w-7" />
                  </div>
                  <span className="text-xs font-medium text-slate-200">Personal Room</span>
                </button>
              </div>

              {/* Quick Join by Link or Meeting ID */}
              <div className="mt-5 border-t border-white/[0.07] pt-4">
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
                    autoFocus={showJoinInput}
                    placeholder="Enter Meeting ID or invite link"
                    className="min-h-[40px] min-w-0 flex-1 rounded-xl border border-white/10 bg-[#0D0F13] px-3 text-xs text-white placeholder-slate-500 outline-none focus:border-[#0E72ED]"
                  />
                  <button
                    type="submit"
                    className="min-h-[40px] shrink-0 rounded-xl bg-[#0E72ED] px-4 text-xs font-semibold text-white transition hover:bg-[#1A7FF5]"
                  >
                    Join
                  </button>
                </form>
                {joinError && (
                  <p className="mt-2 text-xs text-rose-300">{joinError}</p>
                )}
              </div>
            </div>

            {/* Right Column: Zoom Clock Banner + Meetings List */}
            <div className="flex flex-col overflow-hidden rounded-2xl border border-white/[0.08] bg-[#14171D] lg:col-span-7">
              <div className="flex flex-wrap items-center justify-between gap-3 border-b border-white/[0.07] bg-[#191D25] px-5 py-4">
                <div>
                  <div className="text-2xl font-semibold tracking-tight text-white tabular-nums">
                    {nowClock.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}
                  </div>
                  <div className="text-xs text-slate-400">
                    {nowClock.toLocaleDateString([], {
                      weekday: 'long',
                      month: 'long',
                      day: 'numeric',
                    })}
                  </div>
                </div>

                {myMeetings.length > 0 && (
                  <div className="relative w-full sm:w-52">
                    <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-slate-500" />
                    <input
                      value={meetingSearch}
                      onChange={(e) => setMeetingSearch(e.target.value)}
                      placeholder="Search meetings..."
                      className="min-h-[36px] w-full rounded-lg border border-white/10 bg-[#0D0F13] pl-8 pr-3 text-xs text-white placeholder-slate-500 outline-none focus:border-[#0E72ED]"
                    />
                  </div>
                )}
              </div>

              <div className="flex-1 p-4 sm:p-5">
                {activeRooms.length > 0 && (
                  <div className="mb-4 divide-y divide-white/[0.06] border-b border-white/[0.08] pb-3">
                    {activeRooms.map((room) => (
                      <div key={room.id} className="flex items-center justify-between gap-3 py-2">
                        <div className="min-w-0">
                          <p className="truncate text-xs font-semibold text-emerald-300">
                            Live · {room.topic || `Room hosted by ${room.hostName}`}
                          </p>
                          <p className="text-[11px] text-slate-400">
                            {room.mode.replace('_', ' ')}
                          </p>
                        </div>
                        <button
                          type="button"
                          onClick={() => void joinCallByInvite(room.id)}
                          className="min-h-[32px] shrink-0 rounded-lg bg-emerald-600 px-3 text-xs font-semibold text-white hover:bg-emerald-500"
                        >
                          Rejoin
                        </button>
                      </div>
                    ))}
                  </div>
                )}

                {filteredMeetings.length === 0 ? (
                  <div className="flex min-h-[160px] flex-col items-center justify-center text-center">
                    <p className="text-sm font-medium text-slate-300">
                      {myMeetings.length === 0 ? 'No upcoming meetings' : 'No matching meetings'}
                    </p>
                    <p className="mt-1 text-xs text-slate-500">
                      Create an instant, scheduled, or personal room to share an invitation link.
                    </p>
                  </div>
                ) : (
                  <div className="divide-y divide-white/[0.06]">
                    {filteredMeetings.slice(0, 6).map((m) => (
                      <div
                        key={m.meetingId}
                        className="flex flex-col justify-between gap-2.5 py-3 first:pt-0 last:pb-0 sm:flex-row sm:items-center"
                      >
                        <div className="min-w-0">
                          <p className="truncate text-sm font-medium text-white">{m.title}</p>
                          <p className="mt-0.5 truncate text-xs text-slate-400">
                            <span className="capitalize">{m.type}</span>
                            {' · '}
                            <span className="font-mono tabular-nums text-slate-300">
                              ID {m.meetingId}
                            </span>
                            {m.passcodePreview ? ` · Passcode ${m.passcodePreview}` : ''}
                            {m.scheduledAtIso
                              ? ` · ${new Date(m.scheduledAtIso).toLocaleString([], {
                                  month: 'short',
                                  day: 'numeric',
                                  hour: '2-digit',
                                  minute: '2-digit',
                                })}`
                              : ''}
                          </p>
                        </div>

                        <div className="flex shrink-0 items-center gap-1.5">
                          <button
                            type="button"
                            onClick={async () => {
                              if (await copyTextSafe(buildMeetingUrl(m.meetingId, 'entry'))) {
                                setCopiedMeetingBadge(`link_${m.meetingId}`);
                                window.setTimeout(() => setCopiedMeetingBadge(null), 1800);
                              }
                            }}
                            className="inline-flex h-8 items-center gap-1 rounded-lg border border-white/10 px-2.5 text-[11px] font-medium text-slate-300 hover:bg-white/[0.06] hover:text-white"
                            title="Copy link"
                          >
                            {copiedMeetingBadge === `link_${m.meetingId}` ? (
                              <Check className="h-3 w-3 text-emerald-400" />
                            ) : (
                              <Link2 className="h-3 w-3" />
                            )}
                            Link
                          </button>
                          <button
                            type="button"
                            onClick={async () => {
                              const txt = buildMeetingInvitationText({
                                title: m.title,
                                hostName: m.hostName,
                                meetingId: m.meetingId,
                                passcode: m.passcodePreview || null,
                              });
                              if (await copyTextSafe(txt)) {
                                setCopiedMeetingBadge(`inv_${m.meetingId}`);
                                window.setTimeout(() => setCopiedMeetingBadge(null), 1800);
                              }
                            }}
                            className="inline-flex h-8 items-center gap-1 rounded-lg border border-white/10 px-2.5 text-[11px] font-medium text-slate-300 hover:bg-white/[0.06] hover:text-white"
                            title="Copy invitation"
                          >
                            {copiedMeetingBadge === `inv_${m.meetingId}` ? (
                              <Check className="h-3 w-3 text-emerald-400" />
                            ) : (
                              <Copy className="h-3 w-3" />
                            )}
                            Invite
                          </button>
                          <button
                            type="button"
                            onClick={() => {
                              void shareMeetingNative({
                                title: m.title,
                                hostName: m.hostName,
                                meetingId: m.meetingId,
                                passcode: m.passcodePreview || null,
                              });
                            }}
                            className="inline-flex h-8 items-center justify-center rounded-lg border border-white/10 px-2 text-slate-300 hover:bg-white/[0.06] hover:text-white"
                            title="Share"
                            aria-label="Share meeting"
                          >
                            <Share2 className="h-3.5 w-3.5" />
                          </button>
                          <button
                            type="button"
                            onClick={() => navigateToMeetingRoute(m.meetingId)}
                            className="inline-flex h-8 items-center justify-center rounded-lg bg-[#0E72ED] px-3.5 text-xs font-semibold text-white transition hover:bg-[#1A7FF5]"
                          >
                            Start
                          </button>
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </div>
          </div>

          {/* Streamlined Friends & Recent Calls */}
          <div className="grid grid-cols-1 gap-4 lg:grid-cols-12">
            <div className="rounded-2xl border border-white/[0.08] bg-[#14171D] p-4 lg:col-span-5">
              <div className="mb-3 flex items-center justify-between gap-2">
                <h3 className="text-sm font-semibold text-white">Online Friends</h3>
                <button
                  type="button"
                  onClick={() => setTab(friends.length === 0 ? 'discover' : 'friends')}
                  className="text-xs font-medium text-[#6BA8FF] hover:text-white"
                >
                  {friends.length === 0 ? 'Find learners' : `All (${friends.length})`}
                </button>
              </div>
              {onlineFriends.length === 0 ? (
                <p className="text-xs text-slate-400">
                  No friends online right now. Share a meeting link to invite anyone.
                </p>
              ) : (
                <div className="divide-y divide-white/[0.06]">
                  {onlineFriends.slice(0, 4).map((f) => {
                    const otherUid = f.userIds.find((id) => id !== user.uid) || '';
                    const snap = f.profiles?.[otherUid];
                    const name = snap?.displayName || 'Friend';
                    return (
                      <div key={f.id} className="flex items-center justify-between gap-2 py-2.5">
                        <div className="min-w-0">
                          <p className="truncate text-xs font-medium text-white">{name}</p>
                          <p className="text-[11px] text-emerald-400">Online</p>
                        </div>
                        <div className="flex shrink-0 items-center gap-1.5">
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
                            className="flex h-8 w-8 items-center justify-center rounded-lg border border-white/10 text-slate-200 hover:bg-white/[0.08]"
                            title="Audio Call"
                          >
                            <Phone className="h-3.5 w-3.5" />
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
                            className="flex h-8 w-8 items-center justify-center rounded-lg bg-[#0E72ED] text-white hover:bg-[#1A7FF5]"
                            title="Video Call"
                          >
                            <Video className="h-3.5 w-3.5" />
                          </button>
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>

            <div className="rounded-2xl border border-white/[0.08] bg-[#14171D] p-4 lg:col-span-7">
              <div className="mb-3 flex items-center justify-between gap-2">
                <h3 className="text-sm font-semibold text-white">Recent Calls</h3>
                <span className="text-xs text-slate-500 tabular-nums">{callHistory.length}</span>
              </div>

              {callHistory.length === 0 ? (
                <p className="py-2 text-xs text-slate-400">
                  No call history yet. Start a meeting or invite a friend.
                </p>
              ) : (
                <div className="divide-y divide-white/[0.06]">
                  {callHistory.slice(0, 5).map((call) => (
                    <div
                      key={call.id}
                      className="flex flex-col justify-between gap-2 py-2.5 sm:flex-row sm:items-center"
                    >
                      <div className="min-w-0">
                        <p className="truncate text-xs font-medium text-white">
                          {call.topic || `Meeting hosted by ${call.hostName}`}
                        </p>
                        <p className="mt-0.5 truncate text-[11px] text-slate-400">
                          {call.hostName} · {call.mode.replace('_', ' ')} · {call.status}
                        </p>
                      </div>
                      {(call.status === 'active' || call.status === 'ringing') && (
                        <button
                          type="button"
                          onClick={() => void joinCallByInvite(call.id)}
                          className="min-h-[32px] shrink-0 rounded-lg bg-emerald-600 px-3 text-xs font-semibold text-white hover:bg-emerald-500"
                        >
                          Rejoin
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
      <CreateMeetingModal
        open={createMeetingOpen}
        initialType={createMeetingInitialType}
        hostName={profile?.displayName || user.displayName || user.email?.split('@')[0] || 'Fluentra Host'}
        hostAvatarUrl={user.photoURL || undefined}
        onClose={() => setCreateMeetingOpen(false)}
        onCreated={() => {
          void refreshMyMeetings();
        }}
        onStartMeeting={(meetingId) => {
          navigateToMeetingRoute(meetingId);
        }}
      />
    </div>
  );
}
