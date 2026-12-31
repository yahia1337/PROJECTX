import { useState } from 'react';
import {
  Phone,
  Plus,
  Sparkles,
  Trash2,
  UserCheck,
  Users,
  Video,
} from 'lucide-react';
import { useAuth } from '../AuthContext';
import { useConnect } from './ConnectContext';
import type { CallType } from '../../types/connect';

export function ConnectGroupsView() {
  const { user } = useAuth();
  const {
    friends,
    savedGroups,
    createSavedGroup,
    deleteSavedGroup,
    callHistory,
    presenceMap,
    startCall,
    joinCallByInvite,
  } = useConnect();

  const [creating, setCreating] = useState(false);
  const [groupName, setGroupName] = useState('');
  const [groupTopic, setGroupTopic] = useState('Weekly English Speaking Club');
  const [callType, setCallType] = useState<CallType>('video');
  const [selectedMemberUids, setSelectedMemberUids] = useState<string[]>([]);
  const [error, setError] = useState('');

  if (!user) return null;

  const toggleMember = (uid: string) => {
    setSelectedMemberUids((prev) =>
      prev.includes(uid) ? prev.filter((id) => id !== uid) : [...prev, uid]
    );
  };

  const handleCreateGroup = () => {
    const cleanName = groupName.trim();
    if (cleanName.length < 2) {
      setError('Enter a group name of at least 2 characters.');
      return;
    }
    setError('');
    createSavedGroup({
      name: cleanName.slice(0, 60),
      topic: groupTopic.trim().slice(0, 120) || cleanName,
      memberUids: selectedMemberUids,
      callType,
    });
    setGroupName('');
    setSelectedMemberUids([]);
    setCreating(false);
  };

  const activeGroupCalls = callHistory.filter(
    (c) => (c.status === 'active' || c.status === 'ringing') && c.mode === 'group'
  );

  return (
    <div className="space-y-4">
      <div className="rounded-2xl bg-[#0b1026] border border-slate-800/80 p-4 sm:p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <h3 className="text-sm sm:text-base font-semibold text-white">Study Groups &amp; Group Rooms</h3>
          <p className="text-xs text-slate-400 mt-1">
            Organize classmates, cohorts, and speaking clubs for 1-click group meetings.
          </p>
        </div>
        <button
          type="button"
          onClick={() => setCreating((v) => !v)}
          className="w-full sm:w-auto min-h-[42px] px-4 rounded-xl bg-violet-600 hover:bg-violet-500 text-xs font-semibold text-white flex items-center justify-center gap-2 whitespace-nowrap"
        >
          <Plus className="w-4 h-4" />
          <span>{creating ? 'Cancel' : 'Create Study Group'}</span>
        </button>
      </div>

      {creating && (
        <div className="rounded-2xl bg-[#0b1026] border border-violet-500/40 p-5 space-y-4">
          <div className="grid grid-cols-1 md:grid-cols-2 gap-3 text-xs">
            <label className="block">
              <span className="text-slate-400 block mb-1">Group Name</span>
              <input
                value={groupName}
                onChange={(e) => setGroupName(e.target.value)}
                placeholder="e.g., IELTS B2 Speaking Cohort"
                maxLength={60}
                className="w-full min-h-[42px] bg-[#060918] border border-slate-700 rounded-xl px-3 text-white"
              />
            </label>
            <label className="block">
              <span className="text-slate-400 block mb-1">Default Meeting Topic</span>
              <input
                value={groupTopic}
                onChange={(e) => setGroupTopic(e.target.value)}
                maxLength={120}
                className="w-full min-h-[42px] bg-[#060918] border border-slate-700 rounded-xl px-3 text-white"
              />
            </label>
          </div>

          <div className="text-xs">
            <span className="text-slate-400 block mb-1.5">Default Room Media</span>
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => setCallType('video')}
                className={`min-h-[40px] px-3.5 rounded-xl border font-semibold flex items-center gap-1.5 ${
                  callType === 'video'
                    ? 'bg-violet-600/25 border-violet-500 text-white'
                    : 'bg-[#060918] border-slate-800 text-slate-400'
                }`}
              >
                <Video className="w-3.5 h-3.5" />
                <span>HD Video + Audio</span>
              </button>
              <button
                type="button"
                onClick={() => setCallType('audio')}
                className={`min-h-[40px] px-3.5 rounded-xl border font-semibold flex items-center gap-1.5 ${
                  callType === 'audio'
                    ? 'bg-sky-600/25 border-sky-500 text-white'
                    : 'bg-[#060918] border-slate-800 text-slate-400'
                }`}
              >
                <Phone className="w-3.5 h-3.5" />
                <span>Audio Room</span>
              </button>
            </div>
          </div>

          <div className="text-xs">
            <span className="text-slate-400 block mb-1.5">
              Select Friends to Auto-Invite ({selectedMemberUids.length} selected)
            </span>
            {friends.length === 0 ? (
              <p className="text-slate-500">
                No friends added yet — you can still create a group and share the room invite link with classmates or teachers.
              </p>
            ) : (
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2 max-h-44 overflow-y-auto pr-1">
                {friends.map((f) => {
                  const otherUid = f.userIds.find((id) => id !== user.uid) || '';
                  const snap = f.profiles?.[otherUid];
                  const selected = selectedMemberUids.includes(otherUid);
                  return (
                    <button
                      key={f.id}
                      type="button"
                      onClick={() => toggleMember(otherUid)}
                      className={`p-2.5 rounded-xl border flex items-center justify-between text-left transition ${
                        selected
                          ? 'bg-violet-600/25 border-violet-500 text-white'
                          : 'bg-[#060918] border-slate-800 text-slate-300 hover:border-slate-700'
                      }`}
                    >
                      <span className="truncate">{snap?.displayName || 'Friend'}</span>
                      {selected && <UserCheck className="w-4 h-4 text-violet-300 shrink-0" />}
                    </button>
                  );
                })}
              </div>
            )}
          </div>

          {error && <p className="text-xs text-rose-300">{error}</p>}

          <div className="flex justify-end">
            <button
              type="button"
              onClick={handleCreateGroup}
              className="min-h-[42px] px-5 rounded-xl bg-violet-600 hover:bg-violet-500 text-xs font-semibold text-white"
            >
              Save Study Group
            </button>
          </div>
        </div>
      )}

      {activeGroupCalls.length > 0 && (
        <div className="rounded-2xl bg-emerald-950/25 border border-emerald-500/35 p-4 space-y-2.5">
          <p className="text-xs font-semibold text-emerald-300">Live Group Meetings Open Now</p>
          <div className="grid grid-cols-1 md:grid-cols-2 gap-2.5">
            {activeGroupCalls.map((call) => (
              <div
                key={call.id}
                className="p-3 rounded-xl bg-[#060918] border border-emerald-500/30 flex items-center justify-between gap-3"
              >
                <div className="min-w-0">
                  <p className="text-xs font-semibold text-white truncate">{call.topic || 'Active Group Room'}</p>
                  <p className="text-[11px] text-slate-400">Host: {call.hostName}</p>
                </div>
                <button
                  type="button"
                  onClick={() => void joinCallByInvite(call.id)}
                  className="min-h-[38px] px-3.5 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-xs font-semibold text-white whitespace-nowrap"
                >
                  Rejoin
                </button>
              </div>
            ))}
          </div>
        </div>
      )}

      {savedGroups.length === 0 ? (
        <div className="rounded-2xl bg-[#0b1026] border border-slate-800/80 p-10 text-center space-y-2">
          <Users className="w-8 h-8 text-violet-400 mx-auto" />
          <p className="text-sm font-semibold text-white">No study groups yet</p>
          <p className="text-xs text-slate-400 max-w-md mx-auto">
            Create a group for your speaking club, study partners, or teacher cohort to launch group meetings with waiting rooms and breakout sessions in one click.
          </p>
        </div>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          {savedGroups.map((g) => {
            const onlineCount = g.memberUids.filter(
              (uid) => presenceMap[uid] === 'online' || presenceMap[uid] === 'in_call'
            ).length;
            return (
              <article
                key={g.id}
                className="rounded-2xl bg-[#0b1026] border border-slate-800/80 p-4 flex flex-col justify-between gap-4"
              >
                <div className="flex items-start justify-between gap-3">
                  <div className="min-w-0">
                    <h4 className="text-sm font-semibold text-white truncate">{g.name}</h4>
                    <p className="text-xs text-slate-400 mt-0.5 truncate">{g.topic}</p>
                    <p className="text-[11px] text-slate-400 mt-1.5 font-mono tabular-nums">
                      {g.memberUids.length} members · {onlineCount} online · {g.callType.toUpperCase()}
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => deleteSavedGroup(g.id)}
                    title="Delete group"
                    className="p-2 rounded-lg text-slate-500 hover:text-rose-300 hover:bg-rose-500/10"
                  >
                    <Trash2 className="w-4 h-4" />
                  </button>
                </div>

                <div className="grid grid-cols-2 sm:flex sm:items-center gap-2 pt-2.5 border-t border-slate-800/80">
                  <button
                    type="button"
                    onClick={() =>
                      void startCall({
                        callType: g.callType,
                        mode: 'group',
                        invitedParticipantIds: g.memberUids,
                        topic: `${g.name} — ${g.topic}`,
                        maxParticipants: 8,
                        waitingRoomEnabled: false,
                      })
                    }
                    className="sm:flex-1 min-h-[40px] px-3 rounded-xl bg-violet-600 hover:bg-violet-500 text-xs font-semibold text-white flex items-center justify-center gap-1.5 whitespace-nowrap"
                  >
                    <Video className="w-3.5 h-3.5 shrink-0" />
                    <span>Start Meeting</span>
                  </button>
                  <button
                    type="button"
                    onClick={() =>
                      void startCall({
                        callType: g.callType,
                        mode: 'group',
                        invitedParticipantIds: g.memberUids,
                        topic: `AI Learning Group: ${g.name}`,
                        maxParticipants: 8,
                        isAiLearningRoom: true,
                      })
                    }
                    className="min-h-[40px] px-3 rounded-xl bg-emerald-600/20 hover:bg-emerald-600/30 border border-emerald-500/40 text-xs font-semibold text-emerald-200 flex items-center justify-center gap-1.5 whitespace-nowrap"
                  >
                    <Sparkles className="w-3.5 h-3.5 shrink-0" />
                    <span>AI Room</span>
                  </button>
                </div>
              </article>
            );
          })}
        </div>
      )}
    </div>
  );
}
