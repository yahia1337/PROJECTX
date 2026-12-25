import { useState } from 'react';
import {
  BarChart2,
  Captions,
  Check,
  Columns,
  Lock,
  MicOff,
  Pin,
  PinOff,
  Plus,
  Send,
  Shield,
  ShieldAlert,
  Sparkles,
  Star,
  Unlock,
  UserCheck,
  UserMinus,
  Users,
  X,
} from 'lucide-react';
import type { CallParticipantTile } from '../../../lib/livekitCallClient';
import type {
  ActiveCallConnection,
  CallPostReport,
  LiveCaptionEntry,
  MeetingParticipantRole,
  MeetingRoomSnapshot,
} from '../../../types/connect';
import type { InCallChatMessage } from '../../../lib/livekitCallClient';

export type ZoomSidePanelTab =
  | 'none'
  | 'chat'
  | 'participants'
  | 'breakout'
  | 'captions'
  | 'polls'
  | 'ai';

interface ZoomSideDrawerProps {
  sidePanel: ZoomSidePanelTab;
  onClose: () => void;
  activeCall: ActiveCallConnection;
  currentUid: string;
  userDisplayName: string;
  tiles: CallParticipantTile[];
  roomSnapshot: MeetingRoomSnapshot | null;
  pinnedUid: string | null;
  onTogglePin: (uid: string) => void;
  raisedHandsRemote: Record<string, string>;
  handRaisedLocal: boolean;
  roleByUid: Record<string, MeetingParticipantRole>;
  // Chat
  chatMessages: InCallChatMessage[];
  chatInput: string;
  onChangeChatInput: (v: string) => void;
  onSendChat: () => void;
  onSendQuickPhrase: (text: string) => void;
  // Host & Participants Controls
  onWaitingDecision: (decision: 'admit' | 'reject' | 'admit_all', targetUid?: string) => void;
  onHostRoomSettings: (patch: {
    locked?: boolean;
    waitingRoomEnabled?: boolean;
    spotlightUid?: string | null;
  }) => void;
  onHostMute: (opts: { all?: boolean; targetUid?: string }) => void;
  onRemoveParticipant: (targetUid: string) => void;
  // Breakout
  activeBreakoutId: string | null;
  onSwitchBreakout: (breakoutId: string | null) => void;
  onBreakoutManage: (payload: {
    action: 'create_and_open' | 'broadcast' | 'close_all';
    rooms?: Array<{ id?: string; name: string; topic?: string; participantUids?: string[] }>;
    broadcastText?: string;
  }) => void;
  // Captions
  captionsSupported: boolean;
  captionsOn: boolean;
  onToggleCaptions: () => void;
  liveCaptions: LiveCaptionEntry[];
  // Polls
  onPollAction: (payload: {
    action: 'create' | 'vote' | 'close';
    question?: string;
    options?: string[];
    optionId?: string;
  }) => void;
  // AI Coach
  myAiConsent: boolean;
  allActiveConsented: boolean;
  onToggleConsent: (checked: boolean) => void;
  transcriptLines: string[];
  manualNote: string;
  onChangeManualNote: (v: string) => void;
  onAddManualNote: () => void;
  onImportCaptionsToAi: () => void;
  generatingReport: boolean;
  onGenerateAiReport: () => void;
  postReport: CallPostReport | null;
}

const QUICK_PHRASES = [
  'Could you repeat that slowly?',
  'Great pronunciation!',
  'How do you spell that word?',
  'Let us switch roles now.',
];

export function ZoomSideDrawer({
  sidePanel,
  onClose,
  activeCall,
  currentUid,
  tiles,
  roomSnapshot,
  pinnedUid,
  onTogglePin,
  raisedHandsRemote,
  handRaisedLocal,
  roleByUid,
  chatMessages,
  chatInput,
  onChangeChatInput,
  onSendChat,
  onSendQuickPhrase,
  onWaitingDecision,
  onHostRoomSettings,
  onHostMute,
  onRemoveParticipant,
  activeBreakoutId,
  onSwitchBreakout,
  onBreakoutManage,
  captionsSupported,
  captionsOn,
  onToggleCaptions,
  liveCaptions,
  onPollAction,
  myAiConsent,
  allActiveConsented,
  onToggleConsent,
  transcriptLines,
  manualNote,
  onChangeManualNote,
  onAddManualNote,
  onImportCaptionsToAi,
  generatingReport,
  onGenerateAiReport,
  postReport,
}: ZoomSideDrawerProps) {
  const [boRoomCount, setBoRoomCount] = useState(2);
  const [boTopics, setBoTopics] = useState<string[]>(['Fluency Practice', 'Topic Debate', 'Vocabulary Lab', 'Roleplay Desk']);
  const [boBroadcastDraft, setBoBroadcastDraft] = useState('');
  const [pollQuestion, setPollQuestion] = useState('Ready to switch roles or move to the next cue card?');
  const [pollOpts, setPollOpts] = useState<string[]>(['Yes, let us switch', 'Need 2 more minutes', 'Move to Breakout Rooms']);

  if (sidePanel === 'none') return null;

  const isHost = activeCall.isHost || roomSnapshot?.hostUid === currentUid;
  const waitingUsers = roomSnapshot?.waitingUsers || [];
  const breakoutRooms = roomSnapshot?.breakoutRooms || [];
  const activePoll = roomSnapshot?.activePoll || null;

  const panelTitle =
    sidePanel === 'chat'
      ? 'In-Meeting Chat'
      : sidePanel === 'participants'
        ? `Participants (${tiles.length}/${activeCall.maxParticipants})`
        : sidePanel === 'breakout'
          ? 'Breakout Rooms'
          : sidePanel === 'captions'
            ? 'Live Transcript & Captions'
            : sidePanel === 'polls'
              ? 'Live Room Polls'
              : 'AI Learning Coach';

  const handleCreateBreakout = () => {
    const remoteUids = tiles.filter((t) => !t.isLocal).map((t) => t.identity);
    const rooms = Array.from({ length: boRoomCount }).map((_, idx) => ({
      id: `bo_${idx + 1}`,
      name: `Room ${idx + 1}`,
      topic: boTopics[idx] || `Practice Room ${idx + 1}`,
      participantUids: remoteUids.filter((__, uIdx) => uIdx % boRoomCount === idx),
    }));
    onBreakoutManage({ action: 'create_and_open', rooms });
  };

  return (
    <aside className="fixed inset-y-0 right-0 z-30 w-full sm:static sm:w-80 lg:w-96 border-l border-slate-800/80 bg-[#080d20] flex flex-col shrink-0">
      <div className="h-12 px-4 border-b border-slate-800/80 flex items-center justify-between shrink-0">
        <h3 className="text-sm font-semibold text-white truncate">{panelTitle}</h3>
        <button
          type="button"
          onClick={onClose}
          className="p-1.5 rounded-lg text-slate-400 hover:text-white"
          aria-label="Close panel"
        >
          <X className="w-4 h-4" />
        </button>
      </div>

      {/* 1. CHAT */}
      {sidePanel === 'chat' && (
        <>
          <div className="px-3 py-2 border-b border-slate-800/70 flex items-center gap-1.5 overflow-x-auto">
            {QUICK_PHRASES.map((phrase) => (
              <button
                key={phrase}
                type="button"
                onClick={() => onSendQuickPhrase(phrase)}
                className="px-2.5 py-1 rounded-lg bg-[#0b1026] hover:bg-white/10 border border-slate-800 text-[11px] text-slate-300 whitespace-nowrap"
              >
                {phrase}
              </button>
            ))}
          </div>

          <div className="flex-1 overflow-y-auto p-3 space-y-2.5">
            {chatMessages.length === 0 ? (
              <p className="text-xs text-slate-500 text-center py-8">
                No messages yet. Share phrases, spelling, or notes with the room.
              </p>
            ) : (
              chatMessages.map((m) => (
                <div key={m.id} className="rounded-xl bg-[#0b1026] border border-slate-800/70 p-2.5">
                  <div className="flex items-center justify-between text-[11px] text-slate-400 mb-1">
                    <span className="font-semibold text-slate-200">{m.senderName}</span>
                    <span className="font-mono tabular-nums">
                      {new Date(m.ts).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}
                    </span>
                  </div>
                  <p className="text-xs text-slate-100 whitespace-pre-wrap break-words">{m.text}</p>
                </div>
              ))
            )}
          </div>

          <form
            onSubmit={(e) => {
              e.preventDefault();
              onSendChat();
            }}
            className="p-3 border-t border-slate-800/80 flex gap-2"
          >
            <input
              value={chatInput}
              onChange={(e) => onChangeChatInput(e.target.value)}
              placeholder="Message everyone in call..."
              className="flex-1 bg-[#0b1026] border border-slate-700/80 rounded-xl px-3 py-2 text-xs text-white focus:outline-none focus:border-violet-500"
            />
            <button
              type="submit"
              className="min-w-[40px] min-h-[40px] rounded-xl bg-violet-600 hover:bg-violet-500 flex items-center justify-center"
              aria-label="Send message"
            >
              <Send className="w-4 h-4" />
            </button>
          </form>
        </>
      )}

      {/* 2. PARTICIPANTS & HOST SECURITY */}
      {sidePanel === 'participants' && (
        <div className="flex-1 overflow-y-auto p-3 space-y-3">
          {isHost && (
            <div className="rounded-xl bg-[#0b1026] border border-slate-800 p-3 space-y-2.5 text-xs">
              <div className="flex items-center gap-1.5 font-semibold text-violet-200">
                <Shield className="w-4 h-4 text-violet-400" />
                <span>Host Security & Controls</span>
              </div>
              <div className="grid grid-cols-2 gap-2">
                <button
                  type="button"
                  onClick={() => onHostMute({ all: true })}
                  className="min-h-[36px] px-2.5 rounded-lg bg-white/5 hover:bg-white/10 border border-slate-700 text-slate-200 font-medium flex items-center justify-center gap-1.5 whitespace-nowrap"
                >
                  <MicOff className="w-3.5 h-3.5 text-rose-400" />
                  Mute All
                </button>
                <button
                  type="button"
                  onClick={() => onHostRoomSettings({ locked: !roomSnapshot?.locked })}
                  className={`min-h-[36px] px-2.5 rounded-lg border font-medium flex items-center justify-center gap-1.5 whitespace-nowrap ${
                    roomSnapshot?.locked
                      ? 'bg-amber-500/20 border-amber-400 text-amber-200'
                      : 'bg-white/5 hover:bg-white/10 border-slate-700 text-slate-200'
                  }`}
                >
                  {roomSnapshot?.locked ? <Lock className="w-3.5 h-3.5" /> : <Unlock className="w-3.5 h-3.5" />}
                  {roomSnapshot?.locked ? 'Unlock Room' : 'Lock Room'}
                </button>
              </div>
              <label className="flex items-center justify-between pt-1 cursor-pointer text-slate-300">
                <span>Enable Waiting Room</span>
                <input
                  type="checkbox"
                  checked={Boolean(roomSnapshot?.waitingRoomEnabled)}
                  onChange={(e) => onHostRoomSettings({ waitingRoomEnabled: e.target.checked })}
                  className="rounded border-slate-600 bg-slate-900 text-violet-500"
                />
              </label>
            </div>
          )}

          {/* Waiting Room Queue */}
          {isHost && waitingUsers.length > 0 && (
            <div className="rounded-xl bg-amber-500/10 border border-amber-500/35 p-3 space-y-2">
              <div className="flex items-center justify-between">
                <span className="text-xs font-semibold text-amber-200">
                  Waiting Room ({waitingUsers.length})
                </span>
                <button
                  type="button"
                  onClick={() => onWaitingDecision('admit_all')}
                  className="px-2.5 py-1 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-[11px] font-semibold text-white"
                >
                  Admit All
                </button>
              </div>
              {waitingUsers.map((w) => (
                <div
                  key={w.uid}
                  className="flex items-center justify-between gap-2 p-2 rounded-lg bg-[#060918] border border-slate-800 text-xs"
                >
                  <span className="truncate text-white font-medium">{w.displayName}</span>
                  <div className="flex items-center gap-1.5 shrink-0">
                    <button
                      type="button"
                      onClick={() => onWaitingDecision('admit', w.uid)}
                      className="px-2 py-1 rounded bg-emerald-600 hover:bg-emerald-500 text-white text-[11px] font-semibold flex items-center gap-1"
                    >
                      <UserCheck className="w-3 h-3" />
                      Admit
                    </button>
                    <button
                      type="button"
                      onClick={() => onWaitingDecision('reject', w.uid)}
                      className="px-2 py-1 rounded bg-rose-600/20 hover:bg-rose-600/35 text-rose-300 text-[11px] font-semibold"
                    >
                      Deny
                    </button>
                  </div>
                </div>
              ))}
            </div>
          )}

          {/* Active Participants */}
          <div className="space-y-2">
            {[...tiles]
              .sort((a, b) => {
                const aHand = a.isLocal ? handRaisedLocal : Boolean(raisedHandsRemote[a.identity]);
                const bHand = b.isLocal ? handRaisedLocal : Boolean(raisedHandsRemote[b.identity]);
                if (aHand !== bHand) return aHand ? -1 : 1;
                if (a.isLocal !== b.isLocal) return a.isLocal ? -1 : 1;
                return 0;
              })
              .map((t) => {
                const raised = t.isLocal ? handRaisedLocal : Boolean(raisedHandsRemote[t.identity]);
                const isPinned = pinnedUid === t.identity;
                const isSpotlit = roomSnapshot?.spotlightUid === t.identity;
                const role = roleByUid[t.identity];
                return (
                  <div
                    key={t.identity}
                    className="flex items-center justify-between gap-2 p-2.5 rounded-xl bg-[#0b1026] border border-slate-800/80"
                  >
                    <div className="min-w-0">
                      <p className="text-xs font-medium text-white truncate flex items-center gap-1.5">
                        <span className="truncate">
                          {t.name} {t.isLocal ? '(You)' : ''}
                        </span>
                        {raised && <span className="text-amber-400">✋</span>}
                      </p>
                      <p className="text-[11px] text-slate-400">
                        {t.identity === activeCall.hostId || (t.isLocal && activeCall.isHost) ? 'Host · ' : ''}
                        {role === 'teacher' ? 'Teacher · ' : ''}
                        {t.audioEnabled ? 'Mic on' : 'Muted'}
                      </p>
                    </div>

                    <div className="flex items-center gap-1 shrink-0">
                      <button
                        type="button"
                        onClick={() => onTogglePin(t.identity)}
                        className={`p-1.5 rounded-lg border text-xs ${
                          isPinned
                            ? 'bg-violet-600 border-violet-500 text-white'
                            : 'bg-white/5 border-slate-700 text-slate-300 hover:text-white'
                        }`}
                        title={isPinned ? 'Unpin' : 'Pin'}
                        aria-label="Pin participant"
                      >
                        {isPinned ? <PinOff className="w-3.5 h-3.5" /> : <Pin className="w-3.5 h-3.5" />}
                      </button>

                      {isHost && (
                        <button
                          type="button"
                          onClick={() =>
                            onHostRoomSettings({ spotlightUid: isSpotlit ? null : t.identity })
                          }
                          className={`p-1.5 rounded-lg border text-xs ${
                            isSpotlit
                              ? 'bg-amber-500 border-amber-400 text-slate-950'
                              : 'bg-white/5 border-slate-700 text-slate-300 hover:text-white'
                          }`}
                          title={isSpotlit ? 'Remove Spotlight' : 'Spotlight for everyone'}
                          aria-label="Spotlight participant"
                        >
                          <Star className="w-3.5 h-3.5" />
                        </button>
                      )}

                      {isHost && !t.isLocal && (
                        <>
                          <button
                            type="button"
                            onClick={() => onHostMute({ targetUid: t.identity })}
                            className="p-1.5 rounded-lg bg-white/5 hover:bg-white/10 border border-slate-700 text-slate-300"
                            title="Mute participant"
                            aria-label="Mute participant"
                          >
                            <MicOff className="w-3.5 h-3.5" />
                          </button>
                          <button
                            type="button"
                            onClick={() => onRemoveParticipant(t.identity)}
                            className="p-1.5 rounded-lg bg-rose-500/15 hover:bg-rose-500/25 border border-rose-500/30 text-rose-300"
                            title="Remove participant"
                            aria-label="Remove participant"
                          >
                            <UserMinus className="w-3.5 h-3.5" />
                          </button>
                        </>
                      )}
                    </div>
                  </div>
                );
              })}
          </div>
        </div>
      )}

      {/* 3. BREAKOUT ROOMS */}
      {sidePanel === 'breakout' && (
        <div className="flex-1 overflow-y-auto p-3 space-y-3 text-xs">
          <div className="rounded-xl bg-[#0b1026] border border-slate-800 p-3 space-y-1">
            <div className="flex items-center justify-between">
              <span className="font-semibold text-white flex items-center gap-1.5">
                <Columns className="w-4 h-4 text-sky-400" />
                Current Audio/Video Channel
              </span>
              <span className="px-2 py-0.5 rounded bg-sky-500/20 text-sky-200 font-semibold">
                {activeBreakoutId
                  ? breakoutRooms.find((b) => b.id === activeBreakoutId)?.name || 'Breakout'
                  : 'Main Room'}
              </span>
            </div>
            {activeBreakoutId && (
              <button
                type="button"
                onClick={() => onSwitchBreakout(null)}
                className="mt-2 w-full min-h-[36px] rounded-lg bg-sky-600 hover:bg-sky-500 text-white font-semibold"
              >
                Return to Main Room
              </button>
            )}
          </div>

          {!roomSnapshot?.breakoutActive ? (
            isHost ? (
              <div className="rounded-xl bg-[#0b1026] border border-slate-800 p-3 space-y-3">
                <p className="text-slate-300 leading-relaxed">
                  Split learners into smaller practice rooms with real separate audio/video channels.
                </p>
                <label className="block">
                  <span className="text-slate-400 block mb-1">Number of Rooms</span>
                  <select
                    value={boRoomCount}
                    onChange={(e) => setBoRoomCount(Number(e.target.value))}
                    className="w-full min-h-[38px] bg-[#060918] border border-slate-700 rounded-lg px-2.5 text-white"
                  >
                    {[2, 3, 4].map((n) => (
                      <option key={n} value={n}>
                        {n} Breakout Rooms
                      </option>
                    ))}
                  </select>
                </label>

                <div className="space-y-2">
                  {Array.from({ length: boRoomCount }).map((_, idx) => (
                    <input
                      key={idx}
                      value={boTopics[idx] || ''}
                      onChange={(e) => {
                        const next = [...boTopics];
                        next[idx] = e.target.value;
                        setBoTopics(next);
                      }}
                      placeholder={`Room ${idx + 1} topic...`}
                      className="w-full min-h-[36px] bg-[#060918] border border-slate-800 rounded-lg px-2.5 text-white"
                    />
                  ))}
                </div>

                <button
                  type="button"
                  onClick={handleCreateBreakout}
                  className="w-full min-h-[40px] rounded-xl bg-violet-600 hover:bg-violet-500 font-semibold text-white flex items-center justify-center gap-1.5"
                >
                  <Plus className="w-4 h-4" />
                  Open All Breakout Rooms
                </button>
              </div>
            ) : (
              <div className="rounded-xl bg-[#0b1026] border border-slate-800 p-5 text-center text-slate-400 space-y-1">
                <Users className="w-6 h-6 text-slate-500 mx-auto" />
                <p>No breakout rooms open yet.</p>
                <p className="text-[11px]">The host can open breakout rooms here at any time.</p>
              </div>
            )
          ) : (
            <div className="space-y-2.5">
              {breakoutRooms.map((b) => {
                const inside = activeBreakoutId === b.id;
                return (
                  <div
                    key={b.id}
                    className={`rounded-xl p-3 border space-y-2 ${
                      inside ? 'bg-sky-600/15 border-sky-500/50' : 'bg-[#0b1026] border-slate-800'
                    }`}
                  >
                    <div className="flex items-center justify-between">
                      <div>
                        <p className="font-semibold text-white">{b.name}</p>
                        {b.topic && <p className="text-[11px] text-slate-400">{b.topic}</p>}
                      </div>
                      <span className="font-mono tabular-nums text-[11px] text-slate-300">
                        {b.participantUids.length} inside
                      </span>
                    </div>
                    {!inside ? (
                      <button
                        type="button"
                        onClick={() => onSwitchBreakout(b.id)}
                        className="w-full min-h-[34px] rounded-lg bg-white/10 hover:bg-white/15 text-white font-semibold"
                      >
                        Join {b.name}
                      </button>
                    ) : (
                      <button
                        type="button"
                        onClick={() => onSwitchBreakout(null)}
                        className="w-full min-h-[34px] rounded-lg bg-sky-600 hover:bg-sky-500 text-white font-semibold"
                      >
                        Leave to Main Room
                      </button>
                    )}
                  </div>
                );
              })}

              {isHost && (
                <div className="rounded-xl bg-[#0b1026] border border-slate-800 p-3 space-y-2.5">
                  <div className="flex gap-1.5">
                    <input
                      value={boBroadcastDraft}
                      onChange={(e) => setBoBroadcastDraft(e.target.value)}
                      placeholder="Broadcast message to all rooms..."
                      className="flex-1 bg-[#060918] border border-slate-700 rounded-lg px-2.5 py-2 text-white"
                    />
                    <button
                      type="button"
                      onClick={() => {
                        if (!boBroadcastDraft.trim()) return;
                        onBreakoutManage({ action: 'broadcast', broadcastText: boBroadcastDraft.trim() });
                        setBoBroadcastDraft('');
                      }}
                      className="px-3 rounded-lg bg-amber-500 hover:bg-amber-400 text-slate-950 font-semibold"
                    >
                      Send
                    </button>
                  </div>
                  <button
                    type="button"
                    onClick={() => {
                      if (activeBreakoutId) onSwitchBreakout(null);
                      onBreakoutManage({ action: 'close_all' });
                    }}
                    className="w-full min-h-[38px] rounded-lg bg-rose-600 hover:bg-rose-500 text-white font-semibold"
                  >
                    Close All Breakout Rooms
                  </button>
                </div>
              )}
            </div>
          )}
        </div>
      )}

      {/* 4. LIVE CAPTIONS & TRANSCRIPT */}
      {sidePanel === 'captions' && (
        <div className="flex-1 flex flex-col min-h-0 p-3 gap-3 text-xs">
          <div className="rounded-xl bg-[#0b1026] border border-slate-800 p-3 flex items-center justify-between gap-2 shrink-0">
            <div className="flex items-center gap-2">
              <Captions className={`w-4 h-4 ${captionsOn ? 'text-emerald-400' : 'text-slate-400'}`} />
              <span>{captionsSupported ? 'Speech-to-Text Captions' : 'Receive Partner Captions'}</span>
            </div>
            <button
              type="button"
              onClick={onToggleCaptions}
              className={`px-3 py-1.5 rounded-lg font-semibold ${
                captionsOn ? 'bg-emerald-600 text-white' : 'bg-white/10 text-slate-200'
              }`}
            >
              {captionsOn ? 'CC On' : 'Turn On'}
            </button>
          </div>

          <div className="flex-1 overflow-y-auto rounded-xl bg-[#060918] border border-slate-800 p-3 space-y-2">
            {liveCaptions.length === 0 ? (
              <p className="text-slate-500 text-center py-8">
                {captionsOn
                  ? 'Listening... Speak clearly in English to generate real-time captions.'
                  : 'Turn on Live Captions to transcribe and sync spoken dialogue.'}
              </p>
            ) : (
              liveCaptions.map((c) => (
                <div key={c.id} className="space-y-0.5">
                  <div className="flex items-center justify-between text-[10px] text-slate-500">
                    <span className="font-semibold text-violet-300">{c.displayName}</span>
                    <span className="font-mono tabular-nums">
                      {new Date(c.ts).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' })}
                    </span>
                  </div>
                  <p className="text-xs text-slate-100 leading-relaxed">{c.text}</p>
                </div>
              ))
            )}
          </div>

          {liveCaptions.length > 0 && (
            <button
              type="button"
              onClick={onImportCaptionsToAi}
              className="min-h-[38px] rounded-xl bg-violet-600 hover:bg-violet-500 font-semibold text-white flex items-center justify-center gap-1.5 shrink-0"
            >
              <Sparkles className="w-4 h-4" />
              Copy Transcript to AI Coach
            </button>
          )}
        </div>
      )}

      {/* 5. LIVE POLLS */}
      {sidePanel === 'polls' && (
        <div className="flex-1 overflow-y-auto p-3 space-y-3 text-xs">
          {activePoll ? (
            <div className="rounded-xl bg-[#0b1026] border border-slate-700 p-3.5 space-y-3">
              <div className="flex items-start justify-between gap-2">
                <div>
                  <span className="text-[10px] uppercase tracking-wider text-violet-300 font-semibold">
                    {activePoll.closed ? 'Poll Closed' : 'Live Poll'}
                  </span>
                  <h4 className="text-sm font-semibold text-white mt-0.5">{activePoll.question}</h4>
                </div>
              </div>

              {(() => {
                const totalVotes = activePoll.options.reduce((s, o) => s + o.voterUids.length, 0);
                return (
                  <div className="space-y-2">
                    {activePoll.options.map((opt) => {
                      const voted = opt.voterUids.includes(currentUid);
                      const pct = totalVotes > 0 ? Math.round((opt.voterUids.length / totalVotes) * 100) : 0;
                      return (
                        <button
                          key={opt.id}
                          type="button"
                          disabled={activePoll.closed}
                          onClick={() => onPollAction({ action: 'vote', optionId: opt.id })}
                          className={`w-full text-left p-2.5 rounded-xl border relative overflow-hidden transition ${
                            voted
                              ? 'border-violet-500 bg-violet-600/15'
                              : 'border-slate-800 bg-[#060918] hover:border-slate-700'
                          }`}
                        >
                          <div
                            className="absolute inset-y-0 left-0 bg-violet-500/15 transition-all"
                            style={{ width: `${pct}%` }}
                          />
                          <div className="relative flex items-center justify-between gap-2">
                            <span className="text-slate-100 font-medium flex items-center gap-1.5">
                              {voted && <Check className="w-3.5 h-3.5 text-violet-300" />}
                              {opt.text}
                            </span>
                            <span className="font-mono tabular-nums text-[11px] text-slate-300">
                              {opt.voterUids.length} ({pct}%)
                            </span>
                          </div>
                        </button>
                      );
                    })}
                    <p className="text-[11px] text-slate-400 font-mono tabular-nums">
                      Total votes: {totalVotes}
                    </p>
                  </div>
                );
              })()}

              {isHost && !activePoll.closed && (
                <button
                  type="button"
                  onClick={() => onPollAction({ action: 'close' })}
                  className="w-full min-h-[36px] rounded-lg bg-white/10 hover:bg-white/15 font-semibold"
                >
                  End Poll
                </button>
              )}
            </div>
          ) : (
            <div className="rounded-xl bg-[#0b1026] border border-slate-800 p-4 text-center text-slate-400">
              <BarChart2 className="w-6 h-6 text-slate-500 mx-auto mb-1" />
              No active poll right now.
            </div>
          )}

          {isHost && (
            <div className="rounded-xl bg-[#0b1026] border border-slate-800 p-3 space-y-2.5">
              <p className="font-semibold text-white">Launch Quick Learning Poll</p>
              <input
                value={pollQuestion}
                onChange={(e) => setPollQuestion(e.target.value)}
                placeholder="Poll question..."
                className="w-full bg-[#060918] border border-slate-700 rounded-lg px-2.5 py-2 text-white"
              />
              {pollOpts.map((opt, idx) => (
                <input
                  key={idx}
                  value={opt}
                  onChange={(e) => {
                    const next = [...pollOpts];
                    next[idx] = e.target.value;
                    setPollOpts(next);
                  }}
                  placeholder={`Option ${idx + 1}`}
                  className="w-full bg-[#060918] border border-slate-800 rounded-lg px-2.5 py-1.5 text-white"
                />
              ))}
              <button
                type="button"
                onClick={() =>
                  onPollAction({
                    action: 'create',
                    question: pollQuestion,
                    options: pollOpts.filter((o) => o.trim().length > 0),
                  })
                }
                className="w-full min-h-[38px] rounded-xl bg-violet-600 hover:bg-violet-500 text-white font-semibold"
              >
                Launch Poll to Room
              </button>
            </div>
          )}
        </div>
      )}

      {/* 6. CONSENTED AI COACH */}
      {sidePanel === 'ai' && (
        <div className="flex-1 overflow-y-auto p-3 space-y-3">
          <div className="rounded-xl bg-violet-500/10 border border-violet-500/30 p-3 text-xs space-y-2">
            <div className="flex items-center gap-2 font-semibold text-violet-200">
              <ShieldAlert className="w-4 h-4 text-violet-300 shrink-0" />
              Explicit Consent Required
            </div>
            <p className="text-slate-300 leading-relaxed">
              Fluentra never records or analyzes private calls automatically. All active speakers must opt in before AI generates vocabulary or grammar feedback.
            </p>
            <label className="flex items-center gap-2 pt-1 cursor-pointer select-none">
              <input
                type="checkbox"
                checked={myAiConsent}
                onChange={(e) => onToggleConsent(e.target.checked)}
                className="rounded border-slate-600 bg-slate-900 text-violet-500"
              />
              <span className="text-white font-medium">I consent to AI learning analysis for this session</span>
            </label>
          </div>

          {myAiConsent && (
            <div className="space-y-2">
              <div className="flex items-center justify-between">
                <p className="text-[11px] font-semibold uppercase tracking-wider text-slate-400">
                  Consented Notes ({transcriptLines.length})
                </p>
                {liveCaptions.length > 0 && (
                  <button
                    type="button"
                    onClick={onImportCaptionsToAi}
                    className="text-[11px] text-violet-300 hover:text-white font-medium"
                  >
                    + Pull Live Captions
                  </button>
                )}
              </div>

              <div className="flex gap-2">
                <input
                  value={manualNote}
                  onChange={(e) => onChangeManualNote(e.target.value)}
                  placeholder="Paste or type a phrase spoken..."
                  className="flex-1 bg-[#0b1026] border border-slate-700/80 rounded-lg px-2.5 py-2 text-xs text-white"
                />
                <button
                  type="button"
                  onClick={onAddManualNote}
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
                onClick={onGenerateAiReport}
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
  );
}
