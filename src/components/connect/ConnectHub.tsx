import { useMemo, useState } from 'react';
import {
  Award,
  BarChart3,
  Bell,
  BookOpen,
  Captions,
  Check,
  CheckCircle2,
  Compass,
  Cpu,
  Database,
  GraduationCap,
  LayoutGrid,
  Link2,
  Lock,
  MessageSquare,
  MonitorUp,
  Phone,
  Plus,
  Radio,
  ShieldCheck,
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
import { ConnectGroupsView } from './ConnectGroupsView';
import { ConnectAnalyticsView } from './ConnectAnalyticsView';
import { ReadingPronunciationLab } from './ReadingPronunciationLab';
import { markAllNotificationsRead, markNotificationRead } from '../../lib/connectService';
import type { ConnectTab, ConversationRecord } from '../../types/connect';

const KEY_FEATURES = [
  'Real Video Meetings',
  'Screen Sharing',
  'Group Calls',
  'AI Integration',
  'Live Transcription',
  'Learning Analytics',
  'Mobile Friendly',
  'Enterprise Ready',
] as const;

export function ConnectHub() {
  const { user, profile } = useAuth();
  const {
    configInfo,
    friends,
    callHistory,
    notifications,
    savedGroups,
    presenceMap,
    pendingIncomingRequestsCount,
    unreadMessagesCount,
    unreadNotificationsCount,
    setActiveConversationId,
    startCall,
    joinCallByInvite,
  } = useConnect();

  const [tab, setTab] = useState<ConnectTab>('engine');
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
    { id: 'engine', label: 'Fluentra Engine', icon: Cpu },
    { id: 'calls', label: 'Meetings', icon: Video, badge: activeRooms.length },
    { id: 'partners', label: 'AI Learning Rooms', icon: GraduationCap },
    { id: 'discover', label: 'Discover', icon: Compass },
    { id: 'friends', label: 'Friends', icon: Users, badge: friends.length },
    { id: 'groups', label: 'Groups', icon: LayoutGrid, badge: savedGroups.length },
    { id: 'requests', label: 'Requests', icon: UserPlus, badge: pendingIncomingRequestsCount },
    { id: 'messages', label: 'Messages', icon: MessageSquare, badge: unreadMessagesCount },
    { id: 'reading', label: 'Improve Your Reading', icon: BookOpen },
    { id: 'analytics', label: 'Analytics', icon: BarChart3 },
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
    <div className="space-y-5">
      {/* Fluentra Engine Command Header */}
      <div className="relative overflow-hidden rounded-2xl bg-gradient-to-br from-[#0b112b] via-[#0d1333] to-[#171238] border border-violet-500/30 p-5 flex flex-col xl:flex-row xl:items-center justify-between gap-4 shadow-xl">
        <div className="space-y-1.5">
          <div className="flex flex-wrap items-center gap-2.5">
            <div className="w-9 h-9 rounded-xl bg-gradient-to-br from-violet-500 to-fuchsia-600 flex items-center justify-center text-white font-display font-bold shadow-lg shadow-violet-600/30">
              F
            </div>
            <div>
              <div className="flex flex-wrap items-center gap-2">
                <h1 className="text-xl sm:text-2xl font-display font-bold text-white tracking-tight">
                  Fluentra <span className="text-violet-300">Engine</span>
                </h1>
                <span className="px-2.5 py-0.5 rounded-lg bg-violet-500/20 border border-violet-400/30 text-[11px] font-medium text-violet-200 whitespace-nowrap">
                  Zoom-Like Experience · Built for Learning
                </span>
              </div>
              <p className="text-xs text-slate-300 mt-0.5">
                A Next-Gen Real-Time Communication Platform · Learn Together Anywhere
              </p>
            </div>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => openMeetingModal(false)}
            className="min-h-[44px] px-4 rounded-xl bg-violet-600 hover:bg-violet-500 text-white text-xs font-semibold flex items-center gap-2 whitespace-nowrap shadow-lg shadow-violet-600/25"
          >
            <Plus className="w-4 h-4" />
            <span>New Zoom Meeting</span>
          </button>

          <button
            type="button"
            onClick={() => openMeetingModal(true)}
            className="min-h-[44px] px-3.5 rounded-xl bg-emerald-600/20 hover:bg-emerald-600/30 border border-emerald-500/40 text-emerald-200 text-xs font-semibold flex items-center gap-2 whitespace-nowrap"
          >
            <Sparkles className="w-4 h-4" />
            <span>AI Learning Room</span>
          </button>

          <form
            onSubmit={(e) => {
              e.preventDefault();
              void handleJoinByCode();
            }}
            className="flex items-center gap-2 w-full sm:w-auto"
          >
            <input
              value={inviteJoinInput}
              onChange={(e) => setInviteJoinInput(e.target.value)}
              placeholder="Paste meeting link or fc_ ID..."
              className="min-h-[44px] flex-1 min-w-0 sm:flex-initial sm:w-48 bg-[#060918]/90 border border-slate-700 rounded-xl px-3 text-xs text-white focus:outline-none focus:border-violet-500"
            />
            <button
              type="submit"
              className="min-h-[44px] px-3.5 rounded-xl bg-white/10 hover:bg-white/15 border border-slate-700 text-xs font-semibold text-white flex items-center gap-1.5 whitespace-nowrap shrink-0"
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

      {/* Navigation Sub-Tabs inside Connect */}
      <div className="flex items-center gap-1.5 overflow-x-auto no-scrollbar pb-1 -mx-1 px-1">
        {tabs.map((item) => {
          const Icon = item.icon;
          const active = tab === item.id;
          return (
            <button
              key={item.id}
              type="button"
              onClick={() => setTab(item.id)}
              className={`min-h-[44px] px-3.5 rounded-xl border text-xs font-medium flex items-center gap-2 whitespace-nowrap shrink-0 transition ${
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

      {/* Fluentra Engine Visual Architecture & Quick-Launch Hub */}
      {tab === 'engine' && (
        <div className="space-y-5">
          {/* Core 3-Column Platform Grid mirroring the Fluentra Engine blueprint */}
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 items-stretch">
            {/* Left Column: Users */}
            <section className="lg:col-span-3 rounded-2xl bg-[#0b1026] border border-violet-500/25 p-4 flex flex-col justify-between gap-3">
              <div>
                <h2 className="text-xs font-semibold uppercase tracking-wider text-violet-300 mb-3">
                  Users
                </h2>
                <div className="space-y-2">
                  <button
                    type="button"
                    onClick={() => setTab('discover')}
                    className="w-full min-h-[44px] px-3 rounded-xl bg-[#060918] hover:bg-violet-600/15 border border-slate-800 hover:border-violet-500/40 flex items-center justify-between text-xs text-white transition"
                  >
                    <span className="flex items-center gap-2.5">
                      <Users className="w-4 h-4 text-violet-400" />
                      <span className="font-medium">Students</span>
                    </span>
                    <span className="text-[11px] text-slate-400">Discover</span>
                  </button>

                  <button
                    type="button"
                    onClick={() => setTab('discover')}
                    className="w-full min-h-[44px] px-3 rounded-xl bg-[#060918] hover:bg-violet-600/15 border border-slate-800 hover:border-violet-500/40 flex items-center justify-between text-xs text-white transition"
                  >
                    <span className="flex items-center gap-2.5">
                      <GraduationCap className="w-4 h-4 text-sky-400" />
                      <span className="font-medium">Teachers</span>
                    </span>
                    <span className="text-[11px] text-slate-400">
                      {profile?.role === 'teacher' ? 'Host Mode' : 'Directory'}
                    </span>
                  </button>

                  <button
                    type="button"
                    onClick={() => setTab('friends')}
                    className="w-full min-h-[44px] px-3 rounded-xl bg-[#060918] hover:bg-violet-600/15 border border-slate-800 hover:border-violet-500/40 flex items-center justify-between text-xs text-white transition"
                  >
                    <span className="flex items-center gap-2.5">
                      <UserCheck className="w-4 h-4 text-emerald-400" />
                      <span className="font-medium">Friends</span>
                    </span>
                    <span className="text-[11px] font-mono tabular-nums text-emerald-300">
                      {friends.length}
                    </span>
                  </button>

                  <button
                    type="button"
                    onClick={() => setTab('groups')}
                    className="w-full min-h-[44px] px-3 rounded-xl bg-[#060918] hover:bg-violet-600/15 border border-slate-800 hover:border-violet-500/40 flex items-center justify-between text-xs text-white transition"
                  >
                    <span className="flex items-center gap-2.5">
                      <LayoutGrid className="w-4 h-4 text-amber-400" />
                      <span className="font-medium">Groups</span>
                    </span>
                    <span className="text-[11px] font-mono tabular-nums text-amber-300">
                      {savedGroups.length}
                    </span>
                  </button>
                </div>
              </div>

              <div className="pt-2 border-t border-slate-800/80 text-[11px] text-slate-400 flex items-center justify-between">
                <span>Active Online Friends</span>
                <span className="font-mono tabular-nums text-emerald-400 font-semibold">
                  {onlineFriends.length} live
                </span>
              </div>
            </section>

            {/* Center Column: Fluentra Platform Architecture */}
            <section className="lg:col-span-6 rounded-2xl bg-[#0b1026] border border-violet-500/35 p-4 flex flex-col justify-between gap-3.5">
              <div className="flex items-center justify-between">
                <h2 className="text-xs font-semibold uppercase tracking-wider text-violet-300">
                  Fluentra Platform
                </h2>
                <span className="text-[11px] text-emerald-300 flex items-center gap-1">
                  <Radio className="w-3.5 h-3.5 animate-pulse" />
                  <span>{configInfo?.livekitConfigured ? 'SFU Live' : 'WebRTC Live'}</span>
                </span>
              </div>

              {/* 5 Interactive Platform Modules */}
              <div className="grid grid-cols-2 sm:grid-cols-5 gap-2">
                <button
                  type="button"
                  onClick={() => setTab('calls')}
                  className="p-2.5 rounded-xl bg-[#060918] hover:bg-sky-500/15 border border-slate-800 hover:border-sky-500/40 text-center space-y-1.5 transition"
                >
                  <Video className="w-5 h-5 text-sky-400 mx-auto" />
                  <p className="text-[11px] font-semibold text-white leading-tight">
                    Meetings
                    <span className="block text-[10px] font-normal text-slate-400">Call & Connect</span>
                  </p>
                </button>

                <button
                  type="button"
                  onClick={() => setTab('partners')}
                  className="p-2.5 rounded-xl bg-[#060918] hover:bg-emerald-500/15 border border-slate-800 hover:border-emerald-500/40 text-center space-y-1.5 transition"
                >
                  <GraduationCap className="w-5 h-5 text-emerald-400 mx-auto" />
                  <p className="text-[11px] font-semibold text-white leading-tight">
                    AI Learning Rooms
                  </p>
                </button>

                <button
                  type="button"
                  onClick={() => setTab('messages')}
                  className="p-2.5 rounded-xl bg-[#060918] hover:bg-violet-500/15 border border-slate-800 hover:border-violet-500/40 text-center space-y-1.5 transition"
                >
                  <Users className="w-5 h-5 text-violet-400 mx-auto" />
                  <p className="text-[11px] font-semibold text-white leading-tight">
                    Social Connect
                  </p>
                </button>

                <button
                  type="button"
                  onClick={() => setTab('analytics')}
                  className="p-2.5 rounded-xl bg-[#060918] hover:bg-amber-500/15 border border-slate-800 hover:border-amber-500/40 text-center space-y-1.5 transition"
                >
                  <BarChart3 className="w-5 h-5 text-amber-400 mx-auto" />
                  <p className="text-[11px] font-semibold text-white leading-tight">
                    Analytics
                  </p>
                </button>

                <button
                  type="button"
                  onClick={() => openMeetingModal(false)}
                  className="col-span-2 sm:col-span-1 p-2.5 rounded-xl bg-gradient-to-br from-amber-500/15 to-violet-600/20 hover:from-amber-500/25 hover:to-violet-600/30 border border-amber-400/40 text-center space-y-1.5 transition"
                >
                  <Award className="w-5 h-5 text-amber-300 mx-auto" />
                  <p className="text-[11px] font-semibold text-white leading-tight">
                    Premium Studio
                  </p>
                </button>
              </div>

              {/* Fluentra Core Services Band */}
              <div className="rounded-xl bg-gradient-to-r from-blue-950/80 to-indigo-950/80 border border-blue-500/30 p-3 flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                <div>
                  <p className="text-xs font-semibold text-white">Fluentra Core Services (Express)</p>
                  <p className="text-[11px] text-blue-200/80">
                    Auth · Meeting Management · Breakout Orchestration · Permissions
                  </p>
                </div>
                <span className="px-2.5 py-1 rounded-lg bg-blue-500/20 border border-blue-400/30 text-[10px] font-mono text-blue-200 whitespace-nowrap self-start sm:self-auto">
                  /api/connect-ws
                </span>
              </div>

              {/* Firebase + LiveKit Dual Engine Layer */}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                <div className="rounded-xl bg-amber-950/25 border border-amber-500/35 p-3 space-y-1">
                  <div className="flex items-center justify-between">
                    <span className="text-xs font-semibold text-amber-300 flex items-center gap-1.5">
                      <Database className="w-3.5 h-3.5" />
                      Firebase Auth &amp; Data
                    </span>
                  </div>
                  <p className="text-[11px] text-slate-300">
                    Verified Users · Call History · Direct Messaging
                  </p>
                </div>

                <div className="rounded-xl bg-sky-950/30 border border-sky-500/35 p-3 space-y-1">
                  <div className="flex items-center justify-between">
                    <span className="text-xs font-semibold text-sky-300 flex items-center gap-1.5">
                      <MonitorUp className="w-3.5 h-3.5" />
                      {configInfo?.livekitConfigured ? 'LiveKit SFU + WebRTC' : 'WebRTC Media Engine'}
                    </span>
                  </div>
                  <p className="text-[11px] text-slate-300">
                    HD Audio/Video · Screen Share · Breakout Channels
                  </p>
                </div>
              </div>

              {/* Bottom Engine Backend Pill */}
              <div className="rounded-xl bg-violet-950/35 border border-violet-500/30 px-3.5 py-2.5 flex flex-wrap items-center justify-between gap-2">
                <span className="text-xs font-semibold text-violet-200">
                  Fluentra Engine Backend · Secure · Scalable · Reliable
                </span>
                <button
                  type="button"
                  onClick={() => openMeetingModal(false)}
                  className="text-[11px] font-semibold text-white bg-violet-600 hover:bg-violet-500 px-3 py-1 rounded-lg whitespace-nowrap"
                >
                  Open Zoom Studio →
                </button>
              </div>
            </section>

            {/* Right Column: Key Features */}
            <section className="lg:col-span-3 rounded-2xl bg-[#0b1026] border border-cyan-500/25 p-4 flex flex-col justify-between gap-3">
              <div>
                <h2 className="text-xs font-semibold uppercase tracking-wider text-cyan-300 mb-3">
                  Key Features
                </h2>
                <ul className="space-y-2">
                  {KEY_FEATURES.map((feat) => (
                    <li key={feat} className="flex items-center gap-2 text-xs text-slate-200">
                      <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0" />
                      <span>{feat}</span>
                    </li>
                  ))}
                </ul>
              </div>

              <div className="pt-2 border-t border-slate-800/80 grid grid-cols-2 gap-1.5 text-[11px]">
                <div className="p-2 rounded-lg bg-[#060918] border border-slate-800 flex items-center gap-1.5 text-slate-300">
                  <ShieldCheck className="w-3.5 h-3.5 text-emerald-400 shrink-0" />
                  <span className="truncate">Waiting Room</span>
                </div>
                <div className="p-2 rounded-lg bg-[#060918] border border-slate-800 flex items-center gap-1.5 text-slate-300">
                  <Captions className="w-3.5 h-3.5 text-sky-400 shrink-0" />
                  <span className="truncate">Live Captions</span>
                </div>
              </div>
            </section>
          </div>

          {/* Active Rooms & Quick Call Bar */}
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
            <div className="rounded-2xl bg-[#0b1026] border border-slate-800/80 p-4 space-y-3">
              <div className="flex items-center justify-between">
                <h3 className="text-sm font-semibold text-white">Online Friends — Quick 1-Click Call</h3>
                <button
                  type="button"
                  onClick={() => setTab('friends')}
                  className="text-xs text-violet-300 hover:text-white"
                >
                  View all ({friends.length})
                </button>
              </div>
              {onlineFriends.length === 0 ? (
                <p className="text-xs text-slate-400 py-3">
                  No friends online right now. Discover learners or start a meeting and share your invite link!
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
                        <div className="flex items-center gap-1.5">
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
                            className="p-2 rounded-lg bg-sky-600/20 hover:bg-sky-600/35 text-sky-200"
                            title="Audio Call"
                          >
                            <Phone className="w-3.5 h-3.5" />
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
                            className="p-2 rounded-lg bg-violet-600 hover:bg-violet-500 text-white"
                            title="Video Call"
                          >
                            <Video className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>

            <div className="rounded-2xl bg-[#0b1026] border border-slate-800/80 p-4 space-y-3">
              <div className="flex items-center justify-between">
                <h3 className="text-sm font-semibold text-white">Active Meetings &amp; Rejoin</h3>
                <button
                  type="button"
                  onClick={() => setTab('calls')}
                  className="text-xs text-violet-300 hover:text-white"
                >
                  History ({callHistory.length})
                </button>
              </div>
              {activeRooms.length === 0 ? (
                <div className="py-3 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                  <p className="text-xs text-slate-400">
                    No active meeting open. Launch a Zoom studio room with waiting room, breakout rooms, polls &amp; screen share.
                  </p>
                  <button
                    type="button"
                    onClick={() => openMeetingModal(false)}
                    className="min-h-[38px] px-3.5 rounded-xl bg-violet-600 hover:bg-violet-500 text-xs font-semibold text-white whitespace-nowrap self-start"
                  >
                    Launch Now
                  </button>
                </div>
              ) : (
                <div className="space-y-2">
                  {activeRooms.map((room) => (
                    <div
                      key={room.id}
                      className="p-2.5 rounded-xl bg-[#060918] border border-emerald-500/30 flex items-center justify-between gap-2"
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
                        className="min-h-[34px] px-3 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-xs font-semibold text-white whitespace-nowrap"
                      >
                        Rejoin
                      </button>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>

          {/* Guarantee Strip matching bottom bar of Fluentra Engine */}
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
            {[
              { label: 'Reliable Performance', sub: 'Low-latency HD media & sync', icon: Cpu, color: 'text-amber-400' },
              { label: 'Top-Level Security', sub: 'Host lock, waiting room & JWT', icon: Lock, color: 'text-emerald-400' },
              { label: 'Scalable Architecture', sub: 'Breakout channels & SFU ready', icon: BarChart3, color: 'text-sky-400' },
              { label: 'Better Learning Experience', sub: 'Live captions, polls & AI review', icon: Sparkles, color: 'text-violet-400' },
            ].map((item) => {
              const Icon = item.icon;
              return (
                <div
                  key={item.label}
                  className="rounded-xl bg-[#0b1026] border border-slate-800/80 px-3.5 py-2.5 flex items-center gap-2.5"
                >
                  <Icon className={`w-4 h-4 ${item.color} shrink-0`} />
                  <div className="min-w-0">
                    <p className="text-xs font-semibold text-white truncate">{item.label}</p>
                    <p className="text-[11px] text-slate-400 truncate">{item.sub}</p>
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      )}

      {/* Existing & New Sub-Views */}
      {tab === 'discover' && <DiscoverAndPartnersView mode="discover" onOpenChat={handleOpenChatFromView} />}
      {tab === 'partners' && <DiscoverAndPartnersView mode="partners" onOpenChat={handleOpenChatFromView} />}
      {tab === 'friends' && <FriendsAndRequestsView mode="friends" onOpenChat={handleOpenChatFromView} />}
      {tab === 'groups' && <ConnectGroupsView />}
      {tab === 'requests' && <FriendsAndRequestsView mode="requests" onOpenChat={handleOpenChatFromView} />}
      {tab === 'messages' && <ConnectMessagesView />}
      {tab === 'reading' && <ReadingPronunciationLab />}
      {tab === 'analytics' && <ConnectAnalyticsView onStartMeeting={() => openMeetingModal(false)} />}

      {tab === 'calls' && (
        <div className="rounded-2xl bg-[#0b1026] border border-slate-800/80 p-5 space-y-4">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
            <div>
              <h3 className="text-sm font-semibold text-white">Recent Video &amp; Voice Meetings</h3>
              <p className="text-xs text-slate-400">
                {configInfo?.livekitConfigured
                  ? `LiveKit HD SFU active · up to ${configInfo.maxGroupParticipants} participants per group room`
                  : 'Peer-to-peer WebRTC ready · waiting room, breakout rooms, screen share & captions enabled'}
              </p>
            </div>
            <button
              type="button"
              onClick={() => openMeetingModal(false)}
              className="min-h-[40px] px-4 rounded-xl bg-violet-600 hover:bg-violet-500 text-xs font-semibold text-white self-start sm:self-auto whitespace-nowrap"
            >
              Start Group Meeting
            </button>
          </div>

          {callHistory.length === 0 ? (
            <p className="text-xs text-slate-400 py-6">
              No calls yet. Start a Zoom meeting, invite a friend, or join an AI Learning Room.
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
                      <span className="truncate">{call.topic || `Meeting hosted by ${call.hostName}`}</span>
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
                      className="min-h-[38px] px-4 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-semibold shrink-0 whitespace-nowrap"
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

      {/* Zoom Meeting / AI Learning Room Launcher Modal */}
      {groupCallModalOpen && (
        <div className="fixed inset-0 z-50 bg-black/75 backdrop-blur-sm flex items-center justify-center p-4">
          <div className="w-full max-w-md rounded-2xl bg-[#0b1026] border border-slate-700 p-5 space-y-4 text-white">
            <div className="flex items-center justify-between">
              <div>
                <h3 className="text-base font-semibold">
                  {isAiLearningRoom ? 'Launch AI Learning Room' : 'Create Zoom Meeting Room'}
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
