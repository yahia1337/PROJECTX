import { ChangeEvent, useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowLeft,
  Check,
  CheckCheck,
  Download,
  FileText,
  Paperclip,
  Phone,
  Send,
  Smile,
  Video,
  X,
} from 'lucide-react';
import { useAuth } from '../AuthContext';
import { useConnect } from './ConnectContext';
import {
  fetchChatAttachment,
  markConversationRead,
  sendDirectMessage,
  subscribeConversationMessages,
  toggleMessageReaction,
  uploadValidatedChatAttachment,
} from '../../lib/connectService';
import { safeExternalUrl } from '../../lib/sanitize';
import type { ConversationRecord, DirectMessageRecord } from '../../types/connect';

const QUICK_EMOJIS = ['👍', '👏', '🔥', '😂', '🎉', '💡', '❤️', '🙌'];

function AttachmentPreview({
  attachmentId,
  attachmentName,
  attachmentMime,
  isImage,
}: {
  attachmentId: string;
  attachmentName?: string;
  attachmentMime?: string;
  isImage: boolean;
}) {
  const [loadedUrl, setLoadedUrl] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);

  const loadAttachment = async () => {
    if (loadedUrl || loading) return;
    setLoading(true);
    try {
      const doc = await fetchChatAttachment(attachmentId);
      if (!doc?.dataBase64) return;
      const binStr = atob(doc.dataBase64);
      const bytes = new Uint8Array(binStr.length);
      for (let i = 0; i < binStr.length; i += 1) {
        bytes[i] = binStr.charCodeAt(i);
      }
      const blob = new Blob([bytes], { type: doc.mimeType || attachmentMime || 'application/octet-stream' });
      const url = URL.createObjectURL(blob);
      setLoadedUrl(url);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    if (isImage) {
      void loadAttachment();
    }
    return () => {
      if (loadedUrl) URL.revokeObjectURL(loadedUrl);
    };
  }, [attachmentId, isImage]);

  if (isImage) {
    return loadedUrl ? (
      <a href={loadedUrl} download={attachmentName || 'image.jpg'} className="block mt-2">
        <img
          src={loadedUrl}
          alt={attachmentName || 'Shared image'}
          className="max-h-56 rounded-xl border border-slate-700/80 object-contain bg-black/30"
        />
      </a>
    ) : (
      <div className="mt-2 px-3 py-2 rounded-lg bg-black/20 text-[11px] text-slate-400">
        {loading ? 'Loading image...' : 'Image attachment'}
      </div>
    );
  }

  return (
    <button
      type="button"
      onClick={async () => {
        if (!loadedUrl) await loadAttachment();
      }}
      className="mt-2 px-3 py-2 rounded-xl bg-black/25 hover:bg-black/40 border border-slate-700/80 flex items-center gap-2 text-xs text-slate-200"
    >
      <FileText className="w-4 h-4 text-sky-400 shrink-0" />
      <span className="truncate max-w-[180px]">{attachmentName || 'Document'}</span>
      {loadedUrl ? (
        <a
          href={loadedUrl}
          download={attachmentName || 'attachment'}
          className="text-emerald-300 underline flex items-center gap-1 ml-1"
          onClick={(e) => e.stopPropagation()}
        >
          <Download className="w-3.5 h-3.5" />
          Save
        </a>
      ) : (
        <Download className="w-3.5 h-3.5 text-slate-400" />
      )}
    </button>
  );
}

export function ConnectMessagesView() {
  const { user } = useAuth();
  const {
    myPublicProfile,
    conversations,
    activeConversationId,
    setActiveConversationId,
    presenceMap,
    typingByConv,
    blockedUidSet,
    sendTypingSignal,
    sendUserPing,
    startCall,
    joinCallByInvite,
  } = useConnect();

  const [messages, setMessages] = useState<DirectMessageRecord[]>([]);
  const [textDraft, setTextDraft] = useState('');
  const [showEmojiPicker, setShowEmojiPicker] = useState(false);
  const [sending, setSending] = useState(false);
  const [uploadingFile, setUploadingFile] = useState(false);
  const [chatError, setChatError] = useState('');

  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const bottomRef = useRef<HTMLDivElement | null>(null);
  const typingThrottleRef = useRef(0);

  const visibleConversations = useMemo(
    () =>
      conversations.filter((c) => {
        const other = c.participantIds.find((id) => id !== user?.uid);
        return other ? !blockedUidSet.has(other) : true;
      }),
    [conversations, blockedUidSet, user?.uid]
  );

  const selectedConv: ConversationRecord | null = useMemo(
    () => visibleConversations.find((c) => c.id === activeConversationId) || null,
    [visibleConversations, activeConversationId]
  );

  const otherPeer = useMemo(() => {
    if (!selectedConv || !user) return null;
    const otherUid = selectedConv.participantIds.find((id) => id !== user.uid) || '';
    const snap = selectedConv.participantsMap?.[otherUid];
    return {
      uid: otherUid,
      displayName: snap?.displayName || 'Study Partner',
      username: snap?.username || 'learner',
      avatarUrl: snap?.avatarUrl || '',
      cefrLevel: snap?.cefrLevel || 'B1',
    };
  }, [selectedConv, user]);

  useEffect(() => {
    if (!selectedConv || !user) {
      setMessages([]);
      return;
    }
    const unsub = subscribeConversationMessages(selectedConv.id, (list) => {
      setMessages(list);
      void markConversationRead(selectedConv, user.uid, list);
    });
    return () => unsub();
  }, [selectedConv?.id, user?.uid]);

  useEffect(() => {
    bottomRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [messages.length]);

  if (!user) return null;

  const formatMsgTime = (ts: unknown): string => {
    if (!ts) return '';
    try {
      const date =
        typeof (ts as { toDate?: () => Date }).toDate === 'function'
          ? (ts as { toDate: () => Date }).toDate()
          : new Date(String(ts));
      return date.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
    } catch {
      return '';
    }
  };

  const handleInputChange = (val: string) => {
    setTextDraft(val);
    if (!selectedConv || !otherPeer) return;
    const now = Date.now();
    if (now - typingThrottleRef.current > 1500) {
      typingThrottleRef.current = now;
      sendTypingSignal(selectedConv.id, otherPeer.uid, val.trim().length > 0);
    }
  };

  const handleSend = async () => {
    if (!selectedConv || !otherPeer || !textDraft.trim() || sending) return;
    const clean = textDraft.trim();
    setTextDraft('');
    setSending(true);
    setChatError('');
    try {
      sendTypingSignal(selectedConv.id, otherPeer.uid, false);
      await sendDirectMessage({
        conversation: selectedConv,
        senderUid: user.uid,
        senderName: myPublicProfile?.displayName || 'Learner',
        senderAvatarUrl: myPublicProfile?.avatarUrl,
        text: clean,
      });
      sendUserPing(otherPeer.uid, 'message', selectedConv.id, clean.slice(0, 120));
    } catch (err) {
      setChatError(err instanceof Error ? err.message : 'Unable to send message.');
    } finally {
      setSending(false);
    }
  };

  const handleFileChange = async (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file || !selectedConv || !otherPeer) return;
    setUploadingFile(true);
    setChatError('');
    try {
      await uploadValidatedChatAttachment({
        file,
        conversation: selectedConv,
        uploaderUid: user.uid,
        uploaderName: myPublicProfile?.displayName || 'Learner',
        uploaderAvatarUrl: myPublicProfile?.avatarUrl,
      });
      sendUserPing(otherPeer.uid, 'message', selectedConv.id, `Shared ${file.name}`);
    } catch (err) {
      setChatError(err instanceof Error ? err.message : 'Failed to upload attachment.');
    } finally {
      setUploadingFile(false);
    }
  };

  const isPeerTyping = selectedConv ? Boolean(typingByConv[selectedConv.id]) : false;

  return (
    <div className="rounded-2xl bg-[#0b1026] border border-slate-800/80 overflow-hidden grid grid-cols-1 lg:grid-cols-12 min-h-[540px] max-h-[74vh]">
      {/* Left Conversation Sidebar */}
      <aside
        className={`lg:col-span-4 border-r border-slate-800/80 flex flex-col min-h-0 ${
          selectedConv ? 'hidden lg:flex' : 'flex'
        }`}
      >
        <div className="h-14 px-4 border-b border-slate-800/80 flex items-center justify-between">
          <h3 className="text-sm font-semibold text-white">Direct Messages</h3>
          <span className="text-xs text-slate-400">{visibleConversations.length}</span>
        </div>

        <div className="flex-1 overflow-y-auto divide-y divide-slate-800/50">
          {visibleConversations.length === 0 ? (
            <div className="p-6 text-center text-xs text-slate-400">
              No conversations yet. Find friends in Discover Students and click Message.
            </div>
          ) : (
            visibleConversations.map((conv) => {
              const otherId = conv.participantIds.find((id) => id !== user.uid) || '';
              const peer = conv.participantsMap?.[otherId];
              const unread = Number(conv.unreadCounts?.[user.uid] || 0);
              const presence = presenceMap[otherId] || 'offline';
              const active = conv.id === selectedConv?.id;
              const avatar = safeExternalUrl(peer?.avatarUrl, '');

              return (
                <button
                  key={conv.id}
                  type="button"
                  onClick={() => setActiveConversationId(conv.id)}
                  className={`w-full p-3.5 text-left flex items-center gap-3 transition-colors ${
                    active ? 'bg-violet-600/15' : 'hover:bg-white/5'
                  }`}
                >
                  <div className="relative shrink-0">
                    {avatar ? (
                      <img src={avatar} alt={peer?.displayName || 'User'} className="w-10 h-10 rounded-full object-cover border border-slate-700" />
                    ) : (
                      <div className="w-10 h-10 rounded-full bg-violet-600/25 border border-violet-500/40 flex items-center justify-center text-xs font-bold text-violet-200">
                        {(peer?.displayName || 'SP').slice(0, 2).toUpperCase()}
                      </div>
                    )}
                    <span
                      className={`absolute -bottom-0.5 -right-0.5 w-3 h-3 rounded-full border-2 border-[#0b1026] ${
                        presence === 'in_call'
                          ? 'bg-amber-400'
                          : presence === 'online'
                            ? 'bg-emerald-400'
                            : 'bg-slate-600'
                      }`}
                    />
                  </div>
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-sm font-semibold text-white truncate">
                        {peer?.displayName || 'Study Partner'}
                      </span>
                      {unread > 0 && (
                        <span className="px-1.5 py-0.5 rounded-full bg-violet-600 text-[10px] font-bold text-white tabular-nums">
                          {unread}
                        </span>
                      )}
                    </div>
                    <p className="text-xs text-slate-400 truncate mt-0.5">
                      {typingByConv[conv.id] ? 'Typing...' : conv.lastMessageText || `@${peer?.username || 'learner'}`}
                    </p>
                  </div>
                </button>
              );
            })
          )}
        </div>
      </aside>

      {/* Right Active Message Thread */}
      <section
        className={`lg:col-span-8 flex flex-col min-h-0 ${
          selectedConv ? 'flex' : 'hidden lg:flex'
        }`}
      >
        {selectedConv && otherPeer ? (
          <>
            <header className="h-14 px-4 border-b border-slate-800/80 flex items-center justify-between gap-3 shrink-0">
              <div className="flex items-center gap-3 min-w-0">
                <button
                  type="button"
                  onClick={() => setActiveConversationId(null)}
                  className="lg:hidden min-w-[36px] min-h-[36px] rounded-lg bg-white/5 flex items-center justify-center text-slate-300"
                  aria-label="Back to conversations"
                >
                  <ArrowLeft className="w-4 h-4" />
                </button>
                <div className="min-w-0">
                  <h4 className="text-sm font-semibold text-white truncate">{otherPeer.displayName}</h4>
                  <p className="text-[11px] text-slate-400 truncate">
                    @{otherPeer.username} · {otherPeer.cefrLevel} ·{' '}
                    {isPeerTyping
                      ? 'Typing...'
                      : presenceMap[otherPeer.uid] === 'in_call'
                        ? 'In a call'
                        : presenceMap[otherPeer.uid] === 'online'
                          ? 'Online'
                          : 'Offline'}
                  </p>
                </div>
              </div>

              <div className="flex items-center gap-2 shrink-0">
                <button
                  type="button"
                  onClick={() =>
                    void startCall({
                      callType: 'audio',
                      mode: 'direct',
                      invitedParticipantIds: [otherPeer.uid],
                      topic: `Voice Call with ${otherPeer.displayName}`,
                    })
                  }
                  className="min-h-[38px] px-3 rounded-xl bg-white/5 hover:bg-white/10 border border-slate-700 text-xs text-sky-300 flex items-center gap-1.5"
                >
                  <Phone className="w-3.5 h-3.5" />
                  <span className="hidden sm:inline">Audio</span>
                </button>
                <button
                  type="button"
                  onClick={() =>
                    void startCall({
                      callType: 'video',
                      mode: 'direct',
                      invitedParticipantIds: [otherPeer.uid],
                      topic: `Video Call with ${otherPeer.displayName}`,
                    })
                  }
                  className="min-h-[38px] px-3 rounded-xl bg-violet-600 hover:bg-violet-500 text-xs font-semibold text-white flex items-center gap-1.5"
                >
                  <Video className="w-3.5 h-3.5" />
                  <span className="hidden sm:inline">Video Call</span>
                </button>
              </div>
            </header>

            {chatError && (
              <div className="px-4 py-2 bg-rose-500/15 border-b border-rose-500/30 text-xs text-rose-200 flex items-center justify-between">
                <span>{chatError}</span>
                <button type="button" onClick={() => setChatError('')}>
                  <X className="w-4 h-4" />
                </button>
              </div>
            )}

            <div className="flex-1 overflow-y-auto p-4 space-y-3 bg-[#060918]/50">
              {messages.length === 0 ? (
                <p className="text-xs text-slate-500 text-center py-12">
                  Start your conversation with {otherPeer.displayName}! Say hello or practice a quick topic.
                </p>
              ) : (
                messages.map((m) => {
                  const mine = m.senderId === user.uid;
                  const readByOther = m.readBy?.includes(otherPeer.uid);
                  const reactionEntries = Object.entries(m.reactions || {});

                  return (
                    <div key={m.id} className={`flex flex-col ${mine ? 'items-end' : 'items-start'}`}>
                      <div
                        className={`max-w-[82%] sm:max-w-[70%] rounded-2xl px-3.5 py-2.5 text-xs ${
                          mine
                            ? 'bg-violet-600 text-white rounded-br-sm'
                            : 'bg-[#0b1026] border border-slate-800 text-slate-100 rounded-bl-sm'
                        }`}
                      >
                        <p className="whitespace-pre-wrap break-words leading-relaxed">{m.text}</p>

                        {m.attachmentId && (
                          <AttachmentPreview
                            attachmentId={m.attachmentId}
                            attachmentName={m.attachmentName}
                            attachmentMime={m.attachmentMime}
                            isImage={m.messageType === 'image'}
                          />
                        )}

                        {m.callSessionId && (
                          <button
                            type="button"
                            onClick={() => void joinCallByInvite(m.callSessionId!)}
                            className="mt-2 px-3 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white text-[11px] font-semibold flex items-center gap-1.5"
                          >
                            <Video className="w-3.5 h-3.5" />
                            Join Speaking Call
                          </button>
                        )}

                        <div className="mt-1 flex items-center justify-end gap-1.5 text-[10px] opacity-75">
                          <span>{formatMsgTime(m.createdAt)}</span>
                          {mine && (
                            readByOther ? <CheckCheck className="w-3.5 h-3.5 text-sky-200" /> : <Check className="w-3 h-3" />
                          )}
                        </div>
                      </div>

                      <div className="flex items-center gap-1 mt-1 px-1">
                        {reactionEntries.map(([emoji, uids]) => (
                          <button
                            key={emoji}
                            type="button"
                            onClick={() => void toggleMessageReaction(selectedConv.id, m, user.uid, emoji)}
                            className={`px-1.5 py-0.5 rounded-md text-[11px] border ${
                              uids.includes(user.uid)
                                ? 'bg-violet-600/30 border-violet-500 text-white'
                                : 'bg-[#0b1026] border-slate-800 text-slate-300'
                            }`}
                          >
                            {emoji} {uids.length}
                          </button>
                        ))}
                        <button
                          type="button"
                          onClick={() => void toggleMessageReaction(selectedConv.id, m, user.uid, '👍')}
                          className="text-[11px] text-slate-500 hover:text-slate-300 px-1"
                          title="React"
                        >
                          +👍
                        </button>
                      </div>
                    </div>
                  );
                })
              )}
              <div ref={bottomRef} />
            </div>

            {showEmojiPicker && (
              <div className="px-4 py-2 border-t border-slate-800/80 bg-[#080d20] flex items-center gap-2 flex-wrap">
                {QUICK_EMOJIS.map((em) => (
                  <button
                    key={em}
                    type="button"
                    onClick={() => {
                      setTextDraft((p) => p + em);
                      setShowEmojiPicker(false);
                    }}
                    className="w-9 h-9 rounded-lg hover:bg-white/10 text-base flex items-center justify-center"
                  >
                    {em}
                  </button>
                ))}
              </div>
            )}

            <form
              onSubmit={(e) => {
                e.preventDefault();
                void handleSend();
              }}
              className="p-3 border-t border-slate-800/80 bg-[#080d20] flex items-center gap-2"
            >
              <input
                ref={fileInputRef}
                type="file"
                accept="image/jpeg,image/png,image/webp,application/pdf,text/plain"
                onChange={(e) => void handleFileChange(e)}
                className="hidden"
              />
              <button
                type="button"
                disabled={uploadingFile}
                onClick={() => fileInputRef.current?.click()}
                title="Share image, PDF, or text note (up to 480 KB)"
                className="min-w-[42px] min-h-[42px] rounded-xl bg-white/5 hover:bg-white/10 border border-slate-700 flex items-center justify-center text-slate-300"
              >
                <Paperclip className="w-4 h-4" />
              </button>
              <button
                type="button"
                onClick={() => setShowEmojiPicker((s) => !s)}
                title="Insert emoji"
                className="min-w-[42px] min-h-[42px] rounded-xl bg-white/5 hover:bg-white/10 border border-slate-700 flex items-center justify-center text-slate-300"
              >
                <Smile className="w-4 h-4" />
              </button>
              <input
                value={textDraft}
                onChange={(e) => handleInputChange(e.target.value)}
                placeholder={uploadingFile ? 'Validating & uploading file...' : `Message @${otherPeer.username}...`}
                disabled={uploadingFile}
                className="flex-1 min-h-[42px] bg-[#060918] border border-slate-700 rounded-xl px-3.5 text-xs text-white focus:outline-none focus:border-violet-500"
              />
              <button
                type="submit"
                disabled={!textDraft.trim() || sending || uploadingFile}
                className="min-w-[44px] min-h-[42px] px-4 rounded-xl bg-violet-600 hover:bg-violet-500 disabled:opacity-50 text-white flex items-center justify-center"
              >
                <Send className="w-4 h-4" />
              </button>
            </form>
          </>
        ) : (
          <div className="flex-1 flex flex-col items-center justify-center text-center p-8 space-y-2">
            <p className="text-sm font-semibold text-white">Select a conversation</p>
            <p className="text-xs text-slate-400 max-w-sm">
              Pick a friend on the left to chat in real time, share notes or images, and start instant voice or video calls.
            </p>
          </div>
        )}
      </section>
    </div>
  );
}
