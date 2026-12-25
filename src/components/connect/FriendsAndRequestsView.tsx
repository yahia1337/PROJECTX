import { useState } from 'react';
import {
  Ban,
  Bell,
  Check,
  MessageSquare,
  Phone,
  ShieldOff,
  UserMinus,
  Video,
  X,
} from 'lucide-react';
import { useAuth } from '../AuthContext';
import { useConnect } from './ConnectContext';
import {
  acceptFriendRequest,
  blockUser,
  cancelFriendRequest,
  declineFriendRequest,
  formatDefaultUsername,
  getOrCreateDirectConversation,
  removeFriend,
  unblockUser,
} from '../../lib/connectService';
import { safeExternalUrl } from '../../lib/sanitize';
import type { ConversationRecord, FriendProfileSnapshot } from '../../types/connect';

interface FriendsAndRequestsViewProps {
  mode: 'friends' | 'requests';
  onOpenChat: (conversationId: string, initialConv?: ConversationRecord) => void;
}

function formatLastSeen(tsMs?: number): string {
  if (!tsMs || !Number.isFinite(tsMs)) return 'Offline';
  const diffSec = Math.max(0, Math.floor((Date.now() - tsMs) / 1000));
  if (diffSec < 60) return 'Last seen just now';
  const diffMin = Math.floor(diffSec / 60);
  if (diffMin < 60) return `Last seen ${diffMin}m ago`;
  const diffHr = Math.floor(diffMin / 60);
  if (diffHr < 24) return `Last seen ${diffHr}h ago`;
  const diffDays = Math.floor(diffHr / 24);
  return `Last seen ${diffDays}d ago`;
}

export function FriendsAndRequestsView({ mode, onOpenChat }: FriendsAndRequestsViewProps) {
  const { user, profile } = useAuth();
  const {
    myPublicProfile,
    friends,
    friendRequests,
    blocks,
    presenceMap,
    lastSeenMap,
    manualPresence,
    setManualPresence,
    browserNotifPermission,
    requestBrowserNotifications,
    sendUserPing,
    startCall,
  } = useConnect();

  const [statusMsg, setStatusMsg] = useState('');

  if (!user) return null;

  const incomingPending = friendRequests.filter((r) => r.toUid === user.uid && r.status === 'pending');
  const outgoingPending = friendRequests.filter((r) => r.fromUid === user.uid && r.status === 'pending');

  const getFriendSnapshot = (friendship: (typeof friends)[number]): FriendProfileSnapshot => {
    const otherUid = friendship.userIds.find((id) => id !== user.uid) || '';
    const snap = friendship.profiles?.[otherUid];
    if (snap) return snap;
    return {
      uid: otherUid,
      displayName: 'Study Friend',
      username: 'learner',
      cefrLevel: 'B1',
    };
  };

  const handleOpenFriendChat = async (friend: FriendProfileSnapshot) => {
    try {
      setStatusMsg('');
      const myUsername =
        myPublicProfile?.username ||
        formatDefaultUsername(profile?.displayName || user.displayName || 'Learner', user.uid);
      const conv = await getOrCreateDirectConversation(
        {
          uid: user.uid,
          displayName: myPublicProfile?.displayName || profile?.displayName || user.displayName || 'Learner',
          username: myUsername,
          avatarUrl: myPublicProfile?.avatarUrl || profile?.avatarUrl || '',
          cefrLevel: myPublicProfile?.cefrLevel || profile?.cefrLevel || 'B1',
        },
        friend
      );
      onOpenChat(conv.id, conv);
    } catch (err) {
      setStatusMsg(err instanceof Error ? err.message : 'Unable to start direct message.');
    }
  };

  if (mode === 'requests') {
    return (
      <div className="space-y-6">
        {statusMsg && (
          <div className="rounded-xl bg-violet-500/15 border border-violet-500/35 px-4 py-2.5 text-xs text-violet-100 flex items-center justify-between">
            <span>{statusMsg}</span>
            <button type="button" onClick={() => setStatusMsg('')}>
              <X className="w-4 h-4" />
            </button>
          </div>
        )}

        <section className="rounded-2xl bg-[#0b1026] border border-slate-800/80 p-4 sm:p-5 space-y-3">
          <h3 className="text-sm font-semibold text-white">
            Incoming Requests ({incomingPending.length})
          </h3>
          {incomingPending.length === 0 ? (
            <p className="text-xs text-slate-400 py-4">No incoming friend requests right now.</p>
          ) : (
            <div className="space-y-2.5">
              {incomingPending.map((req) => (
                <div
                  key={req.id}
                  className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 p-3 rounded-xl bg-[#060918] border border-slate-800/80"
                >
                  <div className="flex items-center gap-3 min-w-0">
                    <div className="w-10 h-10 rounded-full bg-violet-600/25 border border-violet-500/40 flex items-center justify-center text-xs font-bold text-violet-200 shrink-0 overflow-hidden">
                      {safeExternalUrl(req.fromAvatarUrl, '') ? (
                        <img src={safeExternalUrl(req.fromAvatarUrl, '')} alt={req.fromName} className="w-full h-full object-cover" />
                      ) : (
                        req.fromName.slice(0, 2).toUpperCase()
                      )}
                    </div>
                    <div className="min-w-0">
                      <p className="text-sm font-semibold text-white truncate">{req.fromName}</p>
                      <p className="text-xs text-slate-400 truncate">
                        @{req.fromUsername} · {req.fromCefr}
                      </p>
                    </div>
                  </div>

                  <div className="flex items-center gap-2 shrink-0">
                    <button
                      type="button"
                      onClick={async () => {
                        await acceptFriendRequest(req);
                        sendUserPing(req.fromUid, 'friend_accepted', undefined, `${req.toName} accepted your friend request`);
                        setStatusMsg(`You and ${req.fromName} are now friends!`);
                      }}
                      className="min-h-[40px] px-4 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-semibold flex items-center gap-1.5"
                    >
                      <Check className="w-3.5 h-3.5" />
                      Accept
                    </button>
                    <button
                      type="button"
                      onClick={async () => {
                        await declineFriendRequest(req.id);
                        setStatusMsg(`Declined request from ${req.fromName}.`);
                      }}
                      className="min-h-[40px] px-3.5 rounded-xl bg-white/5 hover:bg-white/10 border border-slate-700 text-slate-300 text-xs font-medium"
                    >
                      Decline
                    </button>
                  </div>
                </div>
              ))}
            </div>
          )}
        </section>

        <section className="rounded-2xl bg-[#0b1026] border border-slate-800/80 p-4 sm:p-5 space-y-3">
          <h3 className="text-sm font-semibold text-white">
            Outgoing Requests ({outgoingPending.length})
          </h3>
          {outgoingPending.length === 0 ? (
            <p className="text-xs text-slate-400 py-4">You have no outgoing pending requests.</p>
          ) : (
            <div className="space-y-2.5">
              {outgoingPending.map((req) => (
                <div
                  key={req.id}
                  className="flex items-center justify-between gap-3 p-3 rounded-xl bg-[#060918] border border-slate-800/80"
                >
                  <div className="min-w-0">
                    <p className="text-sm font-semibold text-white truncate">{req.toName}</p>
                    <p className="text-xs text-slate-400 truncate">
                      @{req.toUsername} · {req.toCefr} · Awaiting reply
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={async () => {
                      await cancelFriendRequest(req.id);
                      setStatusMsg(`Canceled request to ${req.toName}.`);
                    }}
                    className="min-h-[38px] px-3.5 rounded-xl bg-white/5 hover:bg-white/10 border border-slate-700 text-xs text-slate-300 shrink-0"
                  >
                    Cancel
                  </button>
                </div>
              ))}
            </div>
          )}
        </section>
      </div>
    );
  }

  return (
    <div className="space-y-6">
      {statusMsg && (
        <div className="rounded-xl bg-violet-500/15 border border-violet-500/35 px-4 py-2.5 text-xs text-violet-100 flex items-center justify-between">
          <span>{statusMsg}</span>
          <button type="button" onClick={() => setStatusMsg('')}>
            <X className="w-4 h-4" />
          </button>
        </div>
      )}

      <section className="rounded-2xl bg-[#0b1026] border border-slate-800/80 p-4 sm:p-5 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h3 className="text-sm font-semibold text-white">Your Friends ({friends.length})</h3>
          <div className="flex flex-wrap items-center gap-2">
            <select
              aria-label="My availability status"
              value={manualPresence}
              onChange={(e) => setManualPresence(e.target.value as 'online' | 'away' | 'busy')}
              className="min-h-[34px] rounded-lg bg-[#060918] border border-slate-700 px-2.5 text-xs text-slate-200"
            >
              <option value="online">Status: Online</option>
              <option value="away">Status: Away</option>
              <option value="busy">Status: Busy</option>
            </select>
            {browserNotifPermission === 'default' && (
              <button
                type="button"
                onClick={() => void requestBrowserNotifications()}
                className="min-h-[34px] px-3 rounded-lg bg-violet-600/20 hover:bg-violet-600/35 border border-violet-500/40 text-xs text-violet-200 flex items-center gap-1.5"
              >
                <Bell className="w-3.5 h-3.5" />
                Enable Call Alerts
              </button>
            )}
          </div>
        </div>

        {friends.length === 0 ? (
          <p className="text-xs text-slate-400 py-6">
            No friends added yet. Use Discover Students to connect with fellow English learners.
          </p>
        ) : (
          <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
            {friends.map((friendship) => {
              const friend = getFriendSnapshot(friendship);
              const presence = presenceMap[friend.uid] || 'offline';
              const avatar = safeExternalUrl(friend.avatarUrl, '');
              return (
                <div
                  key={friendship.id}
                  className="p-3.5 rounded-xl bg-[#060918] border border-slate-800/80 flex items-center justify-between gap-3"
                >
                  <div className="flex items-center gap-3 min-w-0">
                    <div className="relative shrink-0">
                      {avatar ? (
                        <img src={avatar} alt={friend.displayName} className="w-11 h-11 rounded-full object-cover border border-slate-700" />
                      ) : (
                        <div className="w-11 h-11 rounded-full bg-violet-600/25 border border-violet-500/40 flex items-center justify-center text-xs font-bold text-violet-200">
                          {friend.displayName.slice(0, 2).toUpperCase()}
                        </div>
                      )}
                      <span
                        className={`absolute -bottom-0.5 -right-0.5 w-3 h-3 rounded-full border-2 border-[#060918] ${
                          presence === 'in_call'
                            ? 'bg-amber-400'
                            : presence === 'busy'
                              ? 'bg-rose-400'
                              : presence === 'away'
                                ? 'bg-amber-300'
                                : presence === 'online'
                                  ? 'bg-emerald-400'
                                  : 'bg-slate-600'
                        }`}
                      />
                    </div>
                    <div className="min-w-0">
                      <p className="text-sm font-semibold text-white truncate">{friend.displayName}</p>
                      <p className="text-xs text-slate-400 truncate">
                        @{friend.username} · {friend.cefrLevel} ·{' '}
                        {presence === 'in_call'
                          ? 'In Call'
                          : presence === 'busy'
                            ? 'Busy'
                            : presence === 'away'
                              ? 'Away'
                              : presence === 'online'
                                ? 'Online'
                                : formatLastSeen(lastSeenMap[friend.uid])}
                      </p>
                    </div>
                  </div>

                  <div className="flex items-center gap-1.5 shrink-0">
                    <button
                      type="button"
                      onClick={() => void handleOpenFriendChat(friend)}
                      title="Send Message"
                      className="min-w-[38px] min-h-[38px] px-2.5 rounded-lg bg-white/5 hover:bg-white/10 border border-slate-700 flex items-center justify-center gap-1.5 text-xs text-slate-200"
                    >
                      <MessageSquare className="w-4 h-4 text-violet-300" />
                      <span className="hidden sm:inline">Message</span>
                    </button>
                    <button
                      type="button"
                      onClick={() =>
                        void startCall({
                          callType: 'audio',
                          mode: 'direct',
                          invitedParticipantIds: [friend.uid],
                          recipientName: friend.displayName,
                          topic: `Voice Call with ${friend.displayName}`,
                        })
                      }
                      title="Voice Call"
                      className="min-w-[38px] min-h-[38px] rounded-lg bg-white/5 hover:bg-white/10 border border-slate-700 flex items-center justify-center text-sky-300"
                    >
                      <Phone className="w-4 h-4" />
                    </button>
                    <button
                      type="button"
                      onClick={() =>
                        void startCall({
                          callType: 'video',
                          mode: 'direct',
                          invitedParticipantIds: [friend.uid],
                          recipientName: friend.displayName,
                          topic: `Video Call with ${friend.displayName}`,
                        })
                      }
                      title="Video Call"
                      className="min-w-[38px] min-h-[38px] rounded-lg bg-violet-600/25 hover:bg-violet-600/40 border border-violet-500/40 flex items-center justify-center text-violet-200"
                    >
                      <Video className="w-4 h-4" />
                    </button>
                    <button
                      type="button"
                      onClick={async () => {
                        await removeFriend(user.uid, friend.uid);
                        setStatusMsg(`Removed ${friend.displayName} from friends.`);
                      }}
                      title="Remove Friend"
                      className="min-w-[38px] min-h-[38px] rounded-lg bg-white/5 hover:bg-rose-600/20 border border-slate-700 flex items-center justify-center text-slate-400 hover:text-rose-300"
                    >
                      <UserMinus className="w-4 h-4" />
                    </button>
                    <button
                      type="button"
                      onClick={async () => {
                        await blockUser(user.uid, friend.uid);
                        setStatusMsg(`Blocked ${friend.displayName}.`);
                      }}
                      title="Block User"
                      className="min-w-[38px] min-h-[38px] rounded-lg bg-white/5 hover:bg-rose-600/20 border border-slate-700 flex items-center justify-center text-slate-400 hover:text-rose-300"
                    >
                      <Ban className="w-4 h-4" />
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </section>

      {blocks.length > 0 && (
        <section className="rounded-2xl bg-[#0b1026] border border-slate-800/80 p-4 sm:p-5 space-y-3">
          <h3 className="text-sm font-semibold text-slate-300">Blocked Users ({blocks.length})</h3>
          <div className="space-y-2">
            {blocks.map((b) => (
              <div
                key={b.id}
                className="flex items-center justify-between gap-3 p-2.5 rounded-xl bg-[#060918] border border-slate-800/80 text-xs"
              >
                <span className="text-slate-400 font-mono">User ID: {b.blockedId.slice(0, 12)}…</span>
                <button
                  type="button"
                  onClick={() => void unblockUser(user.uid, b.blockedId)}
                  className="px-3 py-1.5 rounded-lg bg-white/5 hover:bg-white/10 border border-slate-700 text-slate-200 flex items-center gap-1.5"
                >
                  <ShieldOff className="w-3.5 h-3.5" />
                  Unblock
                </button>
              </div>
            ))}
          </div>
        </section>
      )}
    </div>
  );
}
