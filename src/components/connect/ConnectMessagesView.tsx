import { ChangeEvent, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowLeft,
  Check,
  CheckCheck,
  Download,
  FileText,
  KeyRound,
  Lock,
  Paperclip,
  Phone,
  Plus,
  RotateCw,
  Search,
  Send,
  ShieldCheck,
  Smile,
  Sparkles,
  Video,
  X,
} from 'lucide-react';
import { useAuth } from '../AuthContext';
import { useConnect } from './ConnectContext';
import {
  discoverStudentsPage,
  fetchChatAttachment,
  formatDefaultUsername,
  getConversationById,
  getOrCreateDirectConversation,
  getUserE2eePublicKey,
  markConversationRead,
  restoreEncryptedKeyBackupFromCloud,
  saveEncryptedKeyBackupToCloud,
  sendDirectMessage,
  subscribeConversationMessages,
  toggleMessageReaction,
  uploadValidatedChatAttachment,
} from '../../lib/connectService';
import {
  computePairSafetyCode,
  decodeCompactLastMessageEnvelope,
  decryptAttachmentBytes,
  decryptDirectPayload,
  getLocalIdentities,
  type RemoteE2eeKeyRecord,
} from '../../lib/e2ee';
import { safeExternalUrl } from '../../lib/sanitize';
import type {
  ConversationRecord,
  DirectMessageRecord,
  FriendProfileSnapshot,
  PublicStudentProfile,
} from '../../types/connect';

const QUICK_EMOJIS = ['👍', '👏', '🔥', '😂', '🎉', '💡', '❤️', '🙌'];

interface DecryptedMessageView {
  text: string;
  fileName?: string;
  fileKeyB64?: string;
  fileIvB64?: string;
  status: 'e2ee_ok' | 'legacy_plain' | 'missing_key' | 'tampered';
}

const SAFE_RASTER_IMAGE_MIMES = new Set([
  'image/png',
  'image/jpeg',
  'image/jpg',
  'image/gif',
  'image/webp',
  'image/avif',
]);

const SAFE_DOWNLOAD_MIMES = new Set([
  ...SAFE_RASTER_IMAGE_MIMES,
  'application/pdf',
  'text/plain',
  'application/json',
  'audio/mpeg',
  'audio/wav',
  'audio/ogg',
  'audio/webm',
  'video/mp4',
  'video/webm',
]);

function normalizeAttachmentMime(raw: string | undefined, allowImageOnly: boolean): string {
  const clean = (raw || '').split(';')[0].trim().toLowerCase();
  if (allowImageOnly) {
    return SAFE_RASTER_IMAGE_MIMES.has(clean) ? clean : 'application/octet-stream';
  }
  return SAFE_DOWNLOAD_MIMES.has(clean) ? clean : 'application/octet-stream';
}

function AttachmentPreview({
  attachmentId,
  attachmentName,
  attachmentMime,
  fileKeyB64,
  fileIvB64,
  isImage,
}: {
  attachmentId: string;
  attachmentName?: string;
  attachmentMime?: string;
  fileKeyB64?: string;
  fileIvB64?: string;
  isImage: boolean;
}) {
  const [loadedUrl, setLoadedUrl] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [attachError, setAttachError] = useState('');
  const loadedUrlRef = useRef<string | null>(null);

  const loadAttachment = async () => {
    if (loadedUrlRef.current || loading) return;
    setLoading(true);
    setAttachError('');
    try {
      const doc = await fetchChatAttachment(attachmentId);
      if (!doc?.dataBase64) {
        setAttachError('Attachment not found.');
        return;
      }

      let bytes: Uint8Array;
      if (doc.isEncrypted) {
        const effectiveIv = fileIvB64 || doc.fileIv;
        if (!fileKeyB64 || !effectiveIv) {
          setAttachError('Encrypted attachment key unavailable on this device.');
          return;
        }
        bytes = await decryptAttachmentBytes({
          encryptedBase64: doc.dataBase64,
          fileKeyB64,
          fileIvB64: effectiveIv,
        });
      } else {
        const binStr = atob(doc.dataBase64);
        bytes = new Uint8Array(binStr.length);
        for (let i = 0; i < binStr.length; i += 1) {
          bytes[i] = binStr.charCodeAt(i);
        }
      }

      const bufferCopy = bytes.buffer.slice(
        bytes.byteOffset,
        bytes.byteOffset + bytes.byteLength
      ) as ArrayBuffer;
      const safeMime = normalizeAttachmentMime(doc.mimeType || attachmentMime, isImage);
      const blob = new Blob([bufferCopy], { type: safeMime });
      if (loadedUrlRef.current) {
        URL.revokeObjectURL(loadedUrlRef.current);
      }
      const url = URL.createObjectURL(blob);
      loadedUrlRef.current = url;
      setLoadedUrl(url);
    } catch {
      setAttachError('Unable to decrypt attachment.');
    } finally {
      setLoading(false);
    }
  };

  const canPreviewImage =
    isImage && SAFE_RASTER_IMAGE_MIMES.has((attachmentMime || '').split(';')[0].trim().toLowerCase());

  useEffect(() => {
    if (canPreviewImage) {
      void loadAttachment();
    }
    return () => {
      if (loadedUrlRef.current) {
        URL.revokeObjectURL(loadedUrlRef.current);
        loadedUrlRef.current = null;
      }
    };
  }, [attachmentId, canPreviewImage, fileKeyB64, fileIvB64]);

  if (attachError) {
    return (
      <div className="mt-2 px-3 py-2 rounded-lg bg-rose-500/15 border border-rose-500/30 text-[11px] text-rose-200">
        {attachError}
      </div>
    );
  }

  if (canPreviewImage) {
    return loadedUrl ? (
      <a href={loadedUrl} download={attachmentName || 'image.png'} className="block mt-2">
        <img
          src={loadedUrl}
          alt={attachmentName || 'Shared image'}
          className="max-h-56 rounded-xl border border-slate-700/80 object-contain bg-black/30"
        />
      </a>
    ) : (
      <div className="mt-2 px-3 py-2 rounded-lg bg-black/20 text-[11px] text-slate-400">
        {loading ? 'Decrypting image...' : 'Encrypted image'}
      </div>
    );
  }

  if (loadedUrl) {
    return (
      <a
        href={loadedUrl}
        download={attachmentName || 'attachment'}
        className="mt-2 px-3 py-2 rounded-xl bg-black/25 hover:bg-black/40 border border-slate-700/80 inline-flex items-center gap-2 text-xs text-slate-200"
      >
        <FileText className="w-4 h-4 text-sky-400 shrink-0" />
        <span className="truncate max-w-[180px]">{attachmentName || 'Encrypted file'}</span>
        <span className="text-emerald-300 underline inline-flex items-center gap-1 ml-1">
          <Download className="w-3.5 h-3.5" />
          Save
        </span>
      </a>
    );
  }

  return (
    <button
      type="button"
      onClick={() => void loadAttachment()}
      disabled={loading}
      className="mt-2 px-3 py-2 rounded-xl bg-black/25 hover:bg-black/40 border border-slate-700/80 flex items-center gap-2 text-xs text-slate-200 disabled:opacity-60"
    >
      <FileText className="w-4 h-4 text-sky-400 shrink-0" />
      <span className="truncate max-w-[180px]">{attachmentName || 'Encrypted file'}</span>
      <Download className="w-3.5 h-3.5 text-slate-400" />
    </button>
  );
}

export function ConnectMessagesView() {
  const { user, profile } = useAuth();
  const {
    myPublicProfile,
    friends,
    conversations,
    activeConversationId,
    activeConversationFallback,
    setActiveConversationId,
    myE2eeFingerprint,
    myE2eePublicKeySpki,
    refreshMyE2eeIdentity,
    presenceMap,
    typingByConv,
    blockedUidSet,
    sendTypingSignal,
    sendUserPing,
    startCall,
    joinCallByInvite,
  } = useConnect();

  const [fallbackConv, setFallbackConv] = useState<ConversationRecord | null>(
    activeConversationFallback || null
  );
  const [messages, setMessages] = useState<DirectMessageRecord[]>([]);
  const [decryptedById, setDecryptedById] = useState<Record<string, DecryptedMessageView>>({});
  const [sidebarPreviews, setSidebarPreviews] = useState<Record<string, string>>({});
  const [peerE2eeKey, setPeerE2eeKey] = useState<RemoteE2eeKeyRecord | null>(null);
  const [safetyCode, setSafetyCode] = useState<string>('');
  const [refreshingKey, setRefreshingKey] = useState(false);

  const [textDraft, setTextDraft] = useState('');
  const [showEmojiPicker, setShowEmojiPicker] = useState(false);
  const [sending, setSending] = useState(false);
  const [uploadingFile, setUploadingFile] = useState(false);
  const [chatError, setChatError] = useState('');

  // New conversation quick picker
  const [newChatOpen, setNewChatOpen] = useState(false);
  const [userSearch, setUserSearch] = useState('');
  const [discoverResults, setDiscoverResults] = useState<PublicStudentProfile[]>([]);
  const [searchingUsers, setSearchingUsers] = useState(false);

  // E2EE Safety & Key Backup modal
  const [securityModalOpen, setSecurityModalOpen] = useState(false);
  const [backupPassphrase, setBackupPassphrase] = useState('');
  const [backupStatus, setBackupStatus] = useState('');
  const [backupBusy, setBackupBusy] = useState(false);

  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const bottomRef = useRef<HTMLDivElement | null>(null);
  const typingThrottleRef = useRef(0);

  const visibleConversations = useMemo(() => {
    const filtered = conversations.filter((c) => {
      const other = c.participantIds.find((id) => id !== user?.uid);
      return other ? !blockedUidSet.has(other) : true;
    });
    if (fallbackConv && !filtered.some((c) => c.id === fallbackConv.id)) {
      const other = fallbackConv.participantIds.find((id) => id !== user?.uid);
      if (!other || !blockedUidSet.has(other)) {
        return [fallbackConv, ...filtered];
      }
    }
    return filtered;
  }, [conversations, fallbackConv, blockedUidSet, user?.uid]);

  // If activeConversationId was just opened (e.g. from "Send Message") before snapshot updates, fetch doc immediately
  useEffect(() => {
    if (!activeConversationId) {
      setFallbackConv(null);
      return;
    }
    if (activeConversationFallback && activeConversationFallback.id === activeConversationId) {
      setFallbackConv(activeConversationFallback);
      return;
    }
    if (conversations.some((c) => c.id === activeConversationId)) {
      setFallbackConv(null);
      return;
    }
    let active = true;
    void getConversationById(activeConversationId)
      .then((conv) => {
        if (active && conv) setFallbackConv(conv);
      })
      .catch(() => null);
    return () => {
      active = false;
    };
  }, [activeConversationId, activeConversationFallback, conversations]);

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

  // Load peer's E2EE public key and compute shared safety verification number
  useEffect(() => {
    if (!otherPeer?.uid) {
      setPeerE2eeKey(null);
      setSafetyCode('');
      return;
    }
    let active = true;
    void getUserE2eePublicKey(otherPeer.uid)
      .then(async (rec) => {
        if (!active) return;
        setPeerE2eeKey(rec);
        if (rec?.publicKeySpki && myE2eePublicKeySpki) {
          const code = await computePairSafetyCode(myE2eePublicKeySpki, rec.publicKeySpki);
          if (active) setSafetyCode(code);
        } else {
          setSafetyCode('');
        }
      })
      .catch(() => {
        if (active) {
          setPeerE2eeKey(null);
          setSafetyCode('');
        }
      });
    return () => {
      active = false;
    };
  }, [otherPeer?.uid, myE2eePublicKeySpki]);

  const refreshPeerKey = useCallback(async () => {
    if (!otherPeer?.uid) return;
    setRefreshingKey(true);
    setChatError('');
    try {
      const rec = await getUserE2eePublicKey(otherPeer.uid);
      setPeerE2eeKey(rec);
      if (rec?.publicKeySpki && myE2eePublicKeySpki) {
        const code = await computePairSafetyCode(myE2eePublicKeySpki, rec.publicKeySpki);
        setSafetyCode(code);
      }
    } catch (err) {
      setChatError(err instanceof Error ? err.message : 'Unable to refresh peer key.');
    } finally {
      setRefreshingKey(false);
    }
  }, [otherPeer?.uid, myE2eePublicKeySpki]);

  // Subscribe to messages for the active conversation scoped by current user UID
  useEffect(() => {
    if (!selectedConv || !user) {
      setMessages([]);
      setDecryptedById({});
      return;
    }
    setChatError('');
    const unsub = subscribeConversationMessages(
      selectedConv.id,
      user.uid,
      (list) => {
        setMessages(list);
        void markConversationRead(selectedConv, user.uid, list);
      },
      (errMsg) => setChatError(errMsg)
    );
    return () => unsub();
  }, [selectedConv?.id, user?.uid]);

  // Decrypt all active thread messages strictly on-device
  useEffect(() => {
    if (!selectedConv || !user || messages.length === 0) {
      setDecryptedById({});
      return;
    }
    let active = true;
    void (async () => {
      const localIdentities = await getLocalIdentities(user.uid);
      const out: Record<string, DecryptedMessageView> = {};
      for (const m of messages) {
        if (m.e2eeVersion === 1 && m.ciphertext && m.iv) {
          const res = await decryptDirectPayload({
            conversationId: selectedConv.id,
            senderId: m.senderId,
            participantIds: m.participantIds,
            currentUid: user.uid,
            localIdentities,
            envelope: {
              e2eeVersion: m.e2eeVersion,
              ciphertext: m.ciphertext,
              iv: m.iv,
              senderPubKey: m.senderPubKey,
              recipientPubKey: m.recipientPubKey,
            },
          });
          if (res.ok) {
            out[m.id] = {
              text: res.payload.t || '',
              fileName: res.payload.fn || m.attachmentName,
              fileKeyB64: res.payload.fk,
              fileIvB64: res.payload.fiv,
              status: 'e2ee_ok',
            };
          } else {
            out[m.id] = {
              text:
                res.reason === 'missing_key'
                  ? 'Encrypted on another device key — restore your recovery passphrase in Safety Settings to unlock.'
                  : 'Unable to verify encrypted message integrity.',
              status: res.reason,
            };
          }
        } else {
          out[m.id] = {
            text: m.text,
            fileName: m.attachmentName,
            status: 'legacy_plain',
          };
        }
      }
      if (active) setDecryptedById(out);
    })();
    return () => {
      active = false;
    };
  }, [messages, selectedConv?.id, user?.uid, myE2eeFingerprint]);

  // Decrypt conversation sidebar previews client-side
  useEffect(() => {
    if (!user || visibleConversations.length === 0) {
      setSidebarPreviews({});
      return;
    }
    let active = true;
    void (async () => {
      const localIdentities = await getLocalIdentities(user.uid);
      const next: Record<string, string> = {};
      for (const conv of visibleConversations) {
        if (conv.lastMessageEncrypted) {
          const preview = await decodeCompactLastMessageEnvelope({
            compact: conv.lastMessageEncrypted,
            conversationId: conv.id,
            currentUid: user.uid,
            localIdentities,
          });
          next[conv.id] = preview ? `🔒 ${preview}` : '🔒 Encrypted message';
        } else if (conv.lastMessageText) {
          next[conv.id] = conv.lastMessageText;
        }
      }
      if (active) setSidebarPreviews(next);
    })();
    return () => {
      active = false;
    };
  }, [visibleConversations, user?.uid, myE2eeFingerprint]);

  // Quick New Chat student search
  useEffect(() => {
    if (!newChatOpen || !user) return;
    let active = true;
    const t = window.setTimeout(() => {
      setSearchingUsers(true);
      void discoverStudentsPage({
        viewerUid: user.uid,
        searchQuery: userSearch,
        pageSize: 10,
      })
        .then((res) => {
          if (active) {
            setDiscoverResults(res.items.filter((s) => !blockedUidSet.has(s.uid)));
          }
        })
        .catch(() => null)
        .finally(() => {
          if (active) setSearchingUsers(false);
        });
    }, 180);
    return () => {
      active = false;
      window.clearTimeout(t);
    };
  }, [newChatOpen, userSearch, user?.uid, blockedUidSet]);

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

  const handleStartConversationWith = async (target: FriendProfileSnapshot) => {
    setChatError('');
    try {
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
        target
      );
      setFallbackConv(conv);
      setActiveConversationId(conv.id);
      setNewChatOpen(false);
    } catch (err) {
      setChatError(err instanceof Error ? err.message : 'Unable to start conversation.');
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
    setSending(true);
    setChatError('');
    try {
      sendTypingSignal(selectedConv.id, otherPeer.uid, false);
      await sendDirectMessage({
        conversation: selectedConv,
        senderUid: user.uid,
        senderName: myPublicProfile?.displayName || profile?.displayName || user.displayName || 'Learner',
        senderAvatarUrl: myPublicProfile?.avatarUrl || profile?.avatarUrl,
        text: clean,
      });
      setTextDraft('');
      sendUserPing(otherPeer.uid, 'message', selectedConv.id, '🔒 Encrypted message');
    } catch (err) {
      setChatError(err instanceof Error ? err.message : 'Unable to send encrypted message.');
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
        uploaderName: myPublicProfile?.displayName || profile?.displayName || user.displayName || 'Learner',
        uploaderAvatarUrl: myPublicProfile?.avatarUrl || profile?.avatarUrl,
      });
      sendUserPing(otherPeer.uid, 'message', selectedConv.id, '🔒 Encrypted attachment');
    } catch (err) {
      setChatError(err instanceof Error ? err.message : 'Failed to upload encrypted attachment.');
    } finally {
      setUploadingFile(false);
    }
  };

  const isPeerTyping = selectedConv ? Boolean(typingByConv[selectedConv.id]) : false;

  return (
    <div className="rounded-2xl bg-[#0b1026] border border-slate-800/80 overflow-hidden grid grid-cols-1 lg:grid-cols-12 h-[calc(100dvh-16rem)] min-h-[440px] max-h-[680px] lg:h-[600px]">
      {/* Left Conversation Sidebar */}
      <aside
        className={`lg:col-span-4 border-r border-slate-800/80 flex flex-col min-h-0 ${
          selectedConv ? 'hidden lg:flex' : 'flex'
        }`}
      >
        <div className="h-14 px-4 border-b border-slate-800/80 flex items-center justify-between gap-2">
          <div className="flex items-center gap-2 min-w-0">
            <h3 className="text-sm font-semibold text-white truncate">Direct Messages</h3>
            <span className="text-xs text-slate-400">({visibleConversations.length})</span>
          </div>
          <button
            type="button"
            onClick={() => setNewChatOpen((o) => !o)}
            className="min-h-[32px] px-2.5 rounded-lg bg-violet-600/20 hover:bg-violet-600/35 border border-violet-500/40 text-[11px] font-semibold text-violet-200 flex items-center gap-1 whitespace-nowrap"
          >
            <Plus className="w-3.5 h-3.5" />
            <span>New Message</span>
          </button>
        </div>

        {newChatOpen && (
          <div className="p-3 border-b border-slate-800/80 bg-[#080d20] space-y-2">
            <div className="relative">
              <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                value={userSearch}
                onChange={(e) => setUserSearch(e.target.value)}
                placeholder="Find friend or @username to message..."
                className="w-full min-h-[36px] bg-[#060918] border border-slate-700 rounded-lg pl-8 pr-3 text-xs text-white focus:outline-none focus:border-violet-500"
              />
            </div>
            <div className="max-h-44 overflow-y-auto space-y-1">
              {friends.length > 0 && !userSearch.trim() && (
                <>
                  <p className="text-[10px] uppercase tracking-wider text-slate-500 px-1 pt-1">Friends</p>
                  {friends.map((f) => {
                    const otherUid = f.userIds.find((id) => id !== user.uid) || '';
                    const snap = f.profiles?.[otherUid] || {
                      uid: otherUid,
                      displayName: 'Study Friend',
                      username: 'learner',
                      cefrLevel: 'B1' as const,
                    };
                    return (
                      <button
                        key={f.id}
                        type="button"
                        onClick={() => void handleStartConversationWith(snap)}
                        className="w-full px-2.5 py-2 rounded-lg hover:bg-white/5 flex items-center justify-between text-left text-xs text-white"
                      >
                        <span className="truncate font-medium">{snap.displayName}</span>
                        <span className="text-[11px] text-slate-400 shrink-0 ml-2">@{snap.username}</span>
                      </button>
                    );
                  })}
                </>
              )}
              {searchingUsers ? (
                <p className="text-[11px] text-slate-400 px-1 py-2">Searching students...</p>
              ) : (
                discoverResults
                  .filter((s) => !friends.some((f) => f.userIds.includes(s.uid)) || userSearch.trim().length > 0)
                  .map((s) => (
                    <button
                      key={s.uid}
                      type="button"
                      onClick={() =>
                        void handleStartConversationWith({
                          uid: s.uid,
                          displayName: s.displayName,
                          username: s.username,
                          avatarUrl: s.avatarUrl || '',
                          cefrLevel: s.cefrLevel,
                        })
                      }
                      className="w-full px-2.5 py-2 rounded-lg hover:bg-white/5 flex items-center justify-between text-left text-xs text-slate-200"
                    >
                      <span className="truncate">{s.displayName}</span>
                      <span className="text-[11px] text-slate-400 shrink-0 ml-2">@{s.username}</span>
                    </button>
                  ))
              )}
            </div>
          </div>
        )}

        <div className="flex-1 overflow-y-auto divide-y divide-slate-800/50">
          {visibleConversations.length === 0 ? (
            <div className="p-6 text-center text-xs text-slate-400 space-y-2">
              <p>No conversations yet.</p>
              <p>Click &ldquo;New Message&rdquo; above or click &ldquo;Send Message&rdquo; on any student card.</p>
            </div>
          ) : (
            visibleConversations.map((conv) => {
              const otherId = conv.participantIds.find((id) => id !== user.uid) || '';
              const peer = conv.participantsMap?.[otherId];
              const unread = Number(conv.unreadCounts?.[user.uid] || 0);
              const presence = presenceMap[otherId] || 'offline';
              const active = conv.id === selectedConv?.id;
              const avatar = safeExternalUrl(peer?.avatarUrl, '');
              const previewText =
                typingByConv[conv.id]
                  ? 'Typing...'
                  : sidebarPreviews[conv.id] || conv.lastMessageText || `@${peer?.username || 'learner'}`;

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
                    <p className="text-xs text-slate-400 truncate mt-0.5">{previewText}</p>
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
            <header className="h-14 px-3 sm:px-4 border-b border-slate-800/80 flex items-center justify-between gap-2 sm:gap-3 shrink-0">
              <div className="flex items-center gap-2.5 sm:gap-3 min-w-0">
                <button
                  type="button"
                  onClick={() => setActiveConversationId(null)}
                  className="lg:hidden min-w-[36px] min-h-[36px] rounded-lg bg-white/5 flex items-center justify-center text-slate-300 shrink-0"
                  aria-label="Back to conversations"
                >
                  <ArrowLeft className="w-4 h-4" />
                </button>
                <div className="min-w-0">
                  <div className="flex items-center gap-1.5 sm:gap-2 min-w-0">
                    <h4 className="text-sm font-semibold text-white truncate">{otherPeer.displayName}</h4>
                    <button
                      type="button"
                      onClick={() => {
                        setBackupStatus('');
                        setSecurityModalOpen(true);
                      }}
                      title="View end-to-end encryption keys and safety number"
                      className={`px-1.5 sm:px-2 py-0.5 rounded-md border text-[10px] font-medium flex items-center gap-1 shrink-0 ${
                        peerE2eeKey
                          ? 'bg-emerald-500/15 border-emerald-500/35 text-emerald-300 hover:bg-emerald-500/25'
                          : 'bg-amber-500/15 border-amber-500/35 text-amber-200 hover:bg-amber-500/25'
                      }`}
                    >
                      <Lock className="w-2.5 h-2.5" />
                      <span className="sm:hidden">{peerE2eeKey ? 'E2EE' : 'Pending'}</span>
                      <span className="hidden sm:inline">{peerE2eeKey ? 'E2EE Encrypted' : 'Pending Key'}</span>
                    </button>
                    {!peerE2eeKey && (
                      <button
                        type="button"
                        onClick={() => void refreshPeerKey()}
                        disabled={refreshingKey}
                        title="Check if user key is available"
                        className="p-1 rounded text-slate-400 hover:text-white"
                      >
                        <RotateCw className={`w-3 h-3 ${refreshingKey ? 'animate-spin' : ''}`} />
                      </button>
                    )}
                  </div>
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
                      recipientName: otherPeer.displayName,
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
                      recipientName: otherPeer.displayName,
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
              <div className="px-4 py-2 bg-rose-500/15 border-b border-rose-500/30 text-xs text-rose-200 flex items-center justify-between gap-2">
                <span>{chatError}</span>
                <button type="button" onClick={() => setChatError('')}>
                  <X className="w-4 h-4" />
                </button>
              </div>
            )}

            <div className="flex-1 overflow-y-auto p-4 space-y-3 bg-[#060918]/50">
              <div className="mx-auto max-w-md rounded-xl bg-emerald-500/10 border border-emerald-500/25 px-3 py-2 text-[11px] text-emerald-200/90 flex items-center justify-center gap-1.5 text-center">
                <ShieldCheck className="w-3.5 h-3.5 text-emerald-400 shrink-0" />
                <span>
                  Messages and files are end-to-end encrypted with ECDH P-256 + AES-256-GCM. Only you and{' '}
                  {otherPeer.displayName} can read them.
                </span>
              </div>

              {messages.length === 0 ? (
                <div className="py-8 px-4 text-center space-y-3.5 max-w-md mx-auto">
                  <div className="w-12 h-12 rounded-2xl bg-violet-600/15 border border-violet-500/30 flex items-center justify-center text-violet-300 mx-auto">
                    <Sparkles className="w-6 h-6" />
                  </div>
                  <div>
                    <p className="text-sm font-semibold text-white">Start your encrypted conversation</p>
                    <p className="text-xs text-slate-400 mt-1 leading-relaxed">
                      Send a message to {otherPeer.displayName}! Every message and attachment is encrypted on-device.
                    </p>
                  </div>
                  <div className="flex flex-col gap-2 pt-1 text-left">
                    {[
                      `👋 Hi ${otherPeer.displayName}, great to connect with you on Fluentra!`,
                      `🎯 Would you like to practice English conversation together?`,
                      `📚 What speaking topics or CEFR goals are you practicing right now?`,
                    ].map((promptText) => (
                      <button
                        key={promptText}
                        type="button"
                        onClick={() => setTextDraft(promptText)}
                        className="px-3.5 py-2.5 rounded-xl bg-[#0b1026] hover:bg-violet-600/20 border border-slate-800 hover:border-violet-500/40 text-xs text-slate-300 hover:text-white transition"
                      >
                        {promptText}
                      </button>
                    ))}
                  </div>
                </div>
              ) : (
                messages.map((m) => {
                  const mine = m.senderId === user.uid;
                  const readByOther = m.readBy?.includes(otherPeer.uid);
                  const reactionEntries = Object.entries(m.reactions || {});
                  const decoded = decryptedById[m.id];
                  const bodyText = decoded ? decoded.text : m.e2eeVersion === 1 ? 'Decrypting...' : m.text;
                  const decryptedFailed = decoded?.status === 'missing_key' || decoded?.status === 'tampered';

                  return (
                    <div key={m.id} className={`flex flex-col ${mine ? 'items-end' : 'items-start'}`}>
                      <div
                        className={`max-w-[82%] sm:max-w-[70%] rounded-2xl px-3.5 py-2.5 text-xs ${
                          decryptedFailed
                            ? 'bg-amber-950/50 border border-amber-500/40 text-amber-200'
                            : mine
                              ? 'bg-violet-600 text-white rounded-br-sm'
                              : 'bg-[#0b1026] border border-slate-800 text-slate-100 rounded-bl-sm'
                        }`}
                      >
                        {bodyText && (
                          <p className="whitespace-pre-wrap break-words leading-relaxed">{bodyText}</p>
                        )}

                        {m.attachmentId && (
                          <AttachmentPreview
                            attachmentId={m.attachmentId}
                            attachmentName={decoded?.fileName || m.attachmentName}
                            attachmentMime={m.attachmentMime}
                            fileKeyB64={decoded?.fileKeyB64}
                            fileIvB64={decoded?.fileIvB64}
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

                        <div className="mt-1 flex items-center justify-end gap-1.5 text-[10px] opacity-80">
                          {m.e2eeVersion === 1 && (
                            <span title="End-to-end encrypted">
                              <Lock className="w-2.5 h-2.5 inline" />
                            </span>
                          )}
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
              className="p-2.5 sm:p-3 border-t border-slate-800/80 bg-[#080d20] flex items-center gap-1.5 sm:gap-2"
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
                title="Share encrypted image, PDF, or text note (up to 480 KB)"
                className="min-w-[40px] sm:min-w-[42px] min-h-[40px] sm:min-h-[42px] shrink-0 rounded-xl bg-white/5 hover:bg-white/10 border border-slate-700 flex items-center justify-center text-slate-300"
              >
                <Paperclip className="w-4 h-4" />
              </button>
              <button
                type="button"
                onClick={() => setShowEmojiPicker((s) => !s)}
                title="Insert emoji"
                className="min-w-[40px] sm:min-w-[42px] min-h-[40px] sm:min-h-[42px] shrink-0 rounded-xl bg-white/5 hover:bg-white/10 border border-slate-700 flex items-center justify-center text-slate-300"
              >
                <Smile className="w-4 h-4" />
              </button>
              <input
                value={textDraft}
                onChange={(e) => handleInputChange(e.target.value)}
                placeholder={
                  uploadingFile
                    ? 'Encrypting file...'
                    : `Message @${otherPeer.username}...`
                }
                disabled={uploadingFile}
                className="flex-1 min-w-0 min-h-[40px] sm:min-h-[42px] bg-[#060918] border border-slate-700 rounded-xl px-3 text-xs text-white focus:outline-none focus:border-violet-500"
              />
              <button
                type="submit"
                disabled={!textDraft.trim() || sending || uploadingFile}
                aria-label="Send message"
                className="min-w-[42px] sm:min-w-[44px] min-h-[40px] sm:min-h-[42px] px-3 sm:px-4 shrink-0 rounded-xl bg-violet-600 hover:bg-violet-500 disabled:opacity-50 text-white flex items-center justify-center gap-1.5 text-xs font-semibold"
              >
                <Send className="w-4 h-4" />
                <span className="hidden sm:inline">{sending ? 'Sending...' : 'Send'}</span>
              </button>
            </form>
          </>
        ) : (
          <div className="flex-1 flex flex-col items-center justify-center text-center p-8 space-y-2.5">
            <div className="w-11 h-11 rounded-2xl bg-emerald-500/15 border border-emerald-500/35 flex items-center justify-center text-emerald-300">
              <Lock className="w-5 h-5" />
            </div>
            <p className="text-sm font-semibold text-white">End-to-End Encrypted Messaging</p>
            <p className="text-xs text-slate-400 max-w-sm">
              Select a conversation on the left or click New Message to send encrypted messages and files directly to any Fluentra student.
            </p>
          </div>
        )}
      </section>

      {/* Safety Number & Passphrase Key Backup Modal */}
      {securityModalOpen && otherPeer && (
        <div className="fixed inset-0 z-50 bg-black/75 backdrop-blur-sm flex items-center justify-center p-4">
          <div className="w-full max-w-md rounded-2xl bg-[#0b1026] border border-slate-700 p-5 space-y-4 text-white">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2">
                <ShieldCheck className="w-5 h-5 text-emerald-400" />
                <h3 className="text-base font-semibold">Encryption Verification</h3>
              </div>
              <button
                type="button"
                onClick={() => setSecurityModalOpen(false)}
                className="text-slate-400 hover:text-white"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="rounded-xl bg-[#060918] border border-slate-800 p-3.5 space-y-2 text-xs">
              <div>
                <p className="text-slate-400 text-[11px]">Pairwise Safety Verification Number</p>
                <p className="font-mono text-sm font-semibold text-emerald-300 tracking-wider mt-0.5">
                  {safetyCode || 'Waiting for peer encryption key...'}
                </p>
              </div>
              <div className="pt-2 border-t border-slate-800 grid grid-cols-2 gap-2 text-[11px]">
                <div>
                  <span className="text-slate-400 block">Your Device Key</span>
                  <span className="font-mono text-slate-200">{myE2eeFingerprint || 'Loading...'}</span>
                </div>
                <div>
                  <span className="text-slate-400 block">{otherPeer.displayName}&apos;s Key</span>
                  <span className="font-mono text-slate-200">{peerE2eeKey?.keyFingerprint || 'Not ready'}</span>
                </div>
              </div>
            </div>

            <div className="rounded-xl bg-[#060918] border border-slate-800 p-3.5 space-y-2.5 text-xs">
              <div className="flex items-center gap-1.5 font-semibold text-slate-200">
                <KeyRound className="w-4 h-4 text-violet-400" />
                <span>Multi-Device Key Backup (Optional)</span>
              </div>
              <p className="text-[11px] text-slate-400 leading-relaxed">
                Encrypt your private identity key locally with your own passphrase so you can restore chat history if you sign in on another browser. Neither Fluentra nor Firebase ever sees your passphrase.
              </p>
              <input
                type="password"
                value={backupPassphrase}
                onChange={(e) => setBackupPassphrase(e.target.value)}
                placeholder="Enter recovery passphrase (6+ characters)"
                className="w-full min-h-[40px] bg-[#0b1026] border border-slate-700 rounded-xl px-3 text-xs text-white"
              />
              {backupStatus && (
                <p className="text-[11px] text-violet-200">{backupStatus}</p>
              )}
              <div className="grid grid-cols-2 gap-2">
                <button
                  type="button"
                  disabled={backupBusy || backupPassphrase.trim().length < 6}
                  onClick={async () => {
                    setBackupBusy(true);
                    setBackupStatus('');
                    try {
                      await saveEncryptedKeyBackupToCloud(user.uid, backupPassphrase);
                      setBackupStatus('Encrypted private key backup saved.');
                    } catch (err) {
                      setBackupStatus(err instanceof Error ? err.message : 'Backup failed.');
                    } finally {
                      setBackupBusy(false);
                    }
                  }}
                  className="min-h-[38px] rounded-xl bg-violet-600 hover:bg-violet-500 disabled:opacity-50 text-xs font-semibold"
                >
                  Save Backup
                </button>
                <button
                  type="button"
                  disabled={backupBusy || backupPassphrase.trim().length < 6}
                  onClick={async () => {
                    setBackupBusy(true);
                    setBackupStatus('');
                    try {
                      await restoreEncryptedKeyBackupFromCloud(user.uid, backupPassphrase);
                      await refreshMyE2eeIdentity();
                      setBackupStatus('Device key restored from encrypted backup!');
                    } catch (err) {
                      setBackupStatus(err instanceof Error ? err.message : 'Restore failed.');
                    } finally {
                      setBackupBusy(false);
                    }
                  }}
                  className="min-h-[38px] rounded-xl bg-white/10 hover:bg-white/15 border border-slate-700 disabled:opacity-50 text-xs font-semibold"
                >
                  Restore Key
                </button>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
