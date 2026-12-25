import {
  addDoc,
  collection,
  deleteDoc,
  doc,
  DocumentData,
  getDoc,
  getDocs,
  limit,
  onSnapshot,
  orderBy,
  query,
  QueryConstraint,
  QueryDocumentSnapshot,
  serverTimestamp,
  setDoc,
  startAfter,
  updateDoc,
  where,
  writeBatch,
} from 'firebase/firestore';
import { authFetch } from './authFetch';
import {
  base64ToBytes,
  computeKeyFingerprint,
  decryptAttachmentBytes,
  decryptDirectPayload,
  encodeCompactLastMessageEnvelope,
  encryptAttachmentBytes,
  encryptDirectPayload,
  exportEncryptedKeyBackup,
  getLocalIdentities,
  getOrCreateLocalIdentity,
  importEncryptedKeyBackup,
  type LocalE2eeIdentity,
  type RemoteE2eeKeyRecord,
} from './e2ee';
import { db, handleFirestoreError, OperationType } from './firebase';
import { safeExternalUrl, sanitizeText } from './sanitize';
import type { CefrLevel, UserProfile } from '../types/fluentra';
import type {
  ActiveCallConnection,
  AllowCallsFrom,
  CallMode,
  CallPostReport,
  CallSessionRecord,
  CallType,
  ConnectAttachmentDoc,
  ConnectConfigInfo,
  ConnectNotificationRecord,
  ConversationRecord,
  DirectMessageRecord,
  FriendProfileSnapshot,
  FriendRequestRecord,
  FriendshipRecord,
  PublicStudentProfile,
  UserBlockRecord,
} from '../types/connect';

import {
  canonicalPairIds,
  directConversationId,
  formatDefaultUsername,
  friendshipDocId,
  isValidUsernameFormat,
} from './connectHelpers';

export {
  canonicalPairIds,
  computeKeyFingerprint,
  decryptAttachmentBytes,
  decryptDirectPayload,
  directConversationId,
  formatDefaultUsername,
  friendshipDocId,
  getLocalIdentities,
  isValidUsernameFormat,
};

export async function ensureMyE2eePublicKey(uid: string): Promise<LocalE2eeIdentity> {
  const localIdentity = await getOrCreateLocalIdentity(uid);
  const keyRef = doc(db, 'e2eeKeys', uid);
  try {
    const existing = await getDoc(keyRef);
    if (!existing.exists()) {
      await setDoc(keyRef, {
        uid,
        algorithm: 'ECDH-P256',
        publicKeySpki: localIdentity.publicKeySpki,
        keyFingerprint: localIdentity.keyFingerprint,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    } else {
      const data = existing.data() as RemoteE2eeKeyRecord;
      if (data.publicKeySpki !== localIdentity.publicKeySpki || data.keyFingerprint !== localIdentity.keyFingerprint) {
        await updateDoc(keyRef, {
          publicKeySpki: localIdentity.publicKeySpki,
          keyFingerprint: localIdentity.keyFingerprint,
          updatedAt: serverTimestamp(),
        });
      }
    }
    return localIdentity;
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, `e2eeKeys/${uid}`);
  }
}

export async function getUserE2eePublicKey(uid: string): Promise<RemoteE2eeKeyRecord | null> {
  if (!uid) return null;
  try {
    const snap = await getDoc(doc(db, 'e2eeKeys', uid));
    return snap.exists() ? (snap.data() as RemoteE2eeKeyRecord) : null;
  } catch (error) {
    handleFirestoreError(error, OperationType.GET, `e2eeKeys/${uid}`);
  }
}

export async function saveEncryptedKeyBackupToCloud(uid: string, passphrase: string): Promise<void> {
  const localIdentity = await ensureMyE2eePublicKey(uid);
  const backupJson = await exportEncryptedKeyBackup(localIdentity, passphrase);
  try {
    await updateDoc(doc(db, 'e2eeKeys', uid), {
      encryptedKeyBackup: backupJson,
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, `e2eeKeys/${uid}`);
  }
}

export async function restoreEncryptedKeyBackupFromCloud(uid: string, passphrase: string): Promise<LocalE2eeIdentity> {
  const remote = await getUserE2eePublicKey(uid);
  if (!remote?.encryptedKeyBackup) {
    throw new Error('No encrypted key backup is saved on this account yet.');
  }
  const restored = await importEncryptedKeyBackup(uid, remote.encryptedKeyBackup, passphrase);
  try {
    await updateDoc(doc(db, 'e2eeKeys', uid), {
      publicKeySpki: restored.publicKeySpki,
      keyFingerprint: restored.keyFingerprint,
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, `e2eeKeys/${uid}`);
  }
  return restored;
}

export async function ensurePublicProfile(profile: UserProfile): Promise<PublicStudentProfile> {
  const ref = doc(db, 'publicProfiles', profile.uid);
  try {
    const existingSnap = await getDoc(ref);
    if (existingSnap.exists()) {
      const data = existingSnap.data() as PublicStudentProfile;
      // Keep display name, avatar, CEFR level gently synced if changed
      if (
        data.displayName !== profile.displayName ||
        data.cefrLevel !== profile.cefrLevel ||
        (data.avatarUrl || '') !== (profile.avatarUrl || '')
      ) {
        await updateDoc(ref, {
          displayName: sanitizeText(profile.displayName, 80) || 'Learner',
          displayNameLower: (sanitizeText(profile.displayName, 80) || 'learner').toLowerCase(),
          avatarUrl: safeExternalUrl(profile.avatarUrl, '').slice(0, 500),
          cefrLevel: profile.cefrLevel,
          updatedAt: serverTimestamp(),
        }).catch(() => null);
      }
      return data;
    }

    let candidateUsername = formatDefaultUsername(profile.displayName, profile.uid);
    const claimRef = doc(db, 'usernameClaims', candidateUsername.toLowerCase());
    const claimSnap = await getDoc(claimRef).catch(() => null);
    if (claimSnap?.exists() && claimSnap.data()?.uid !== profile.uid) {
      candidateUsername = `fl_${profile.uid.slice(0, 10).toLowerCase()}_${Math.floor(Math.random() * 900 + 100)}`.slice(0, 24);
    }

    const cleanName = sanitizeText(profile.displayName, 80) || 'Learner';
    const newProfile: PublicStudentProfile = {
      uid: profile.uid,
      username: candidateUsername,
      usernameLower: candidateUsername.toLowerCase(),
      displayName: cleanName,
      displayNameLower: cleanName.toLowerCase(),
      avatarUrl: safeExternalUrl(profile.avatarUrl, '').slice(0, 500),
      cefrLevel: profile.cefrLevel,
      interests: ['Daily Conversation', 'Travel & Culture'],
      speakingTopics: ['daily_life'],
      bio: sanitizeText(profile.bio || '', 300),
      discoverable: true,
      showOnlineStatus: true,
      onlineStatus: 'online',
      availableForSpeaking: true,
      allowCallsFrom: 'everyone',
      allowSpeakingInvites: true,
    };

    const batch = writeBatch(db);
    batch.set(doc(db, 'usernameClaims', candidateUsername.toLowerCase()), {
      uid: profile.uid,
      username: candidateUsername,
      createdAt: serverTimestamp(),
    });
    batch.set(ref, {
      ...newProfile,
      lastSeenAt: serverTimestamp(),
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
    await batch.commit();
    return newProfile;
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, `publicProfiles/${profile.uid}`);
  }
}

export async function updateMyPublicProfile(
  uid: string,
  current: PublicStudentProfile,
  patch: {
    username?: string;
    displayName?: string;
    bio?: string;
    cefrLevel?: CefrLevel;
    interests?: string[];
    speakingTopics?: string[];
    discoverable?: boolean;
    showOnlineStatus?: boolean;
    availableForSpeaking?: boolean;
    allowCallsFrom?: AllowCallsFrom;
    allowSpeakingInvites?: boolean;
  }
): Promise<PublicStudentProfile> {
  const nextUsername = patch.username !== undefined ? patch.username.trim() : current.username;
  if (!isValidUsernameFormat(nextUsername)) {
    throw new Error('Username must be 3–24 characters using letters, numbers, or underscores.');
  }

  const nextUsernameLower = nextUsername.toLowerCase();
  if (nextUsernameLower !== current.usernameLower) {
    const targetClaimRef = doc(db, 'usernameClaims', nextUsernameLower);
    const existingClaim = await getDoc(targetClaimRef);
    if (existingClaim.exists() && existingClaim.data()?.uid !== uid) {
      throw new Error(`@${nextUsername} is already taken. Try another handle.`);
    }
    const batch = writeBatch(db);
    batch.set(targetClaimRef, {
      uid,
      username: nextUsername,
      createdAt: serverTimestamp(),
    });
    if (current.usernameLower) {
      batch.delete(doc(db, 'usernameClaims', current.usernameLower));
    }
    await batch.commit();
  }

  const nextDisplay =
    patch.displayName !== undefined
      ? sanitizeText(patch.displayName, 80) || current.displayName
      : current.displayName;
  const nextInterests = (patch.interests ?? current.interests).slice(0, 10);
  const nextTopics = (patch.speakingTopics ?? current.speakingTopics).slice(0, 10);

  const updatedFields: Partial<PublicStudentProfile> = {
    username: nextUsername,
    usernameLower: nextUsernameLower,
    displayName: nextDisplay,
    displayNameLower: nextDisplay.toLowerCase(),
    bio: patch.bio !== undefined ? sanitizeText(patch.bio, 300) : current.bio || '',
    cefrLevel: patch.cefrLevel ?? current.cefrLevel,
    interests: nextInterests,
    speakingTopics: nextTopics,
    discoverable: patch.discoverable ?? current.discoverable,
    showOnlineStatus: patch.showOnlineStatus ?? current.showOnlineStatus,
    availableForSpeaking: patch.availableForSpeaking ?? current.availableForSpeaking,
    allowCallsFrom: patch.allowCallsFrom ?? current.allowCallsFrom,
    allowSpeakingInvites: patch.allowSpeakingInvites ?? current.allowSpeakingInvites,
  };

  try {
    await updateDoc(doc(db, 'publicProfiles', uid), {
      ...updatedFields,
      lastSeenAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
    return { ...current, ...updatedFields };
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, `publicProfiles/${uid}`);
  }
}

export async function discoverStudentsPage(params: {
  viewerUid: string;
  cefrFilter?: CefrLevel | 'ALL';
  speakingOnly?: boolean;
  interestFilter?: string;
  searchQuery?: string;
  pageSize?: number;
  cursor?: QueryDocumentSnapshot<DocumentData> | null;
}): Promise<{
  items: PublicStudentProfile[];
  nextCursor: QueryDocumentSnapshot<DocumentData> | null;
  hasMore: boolean;
}> {
  const pageSize = Math.max(6, Math.min(30, params.pageSize ?? 12));
  const rawSearch = (params.searchQuery || '').trim().toLowerCase();

  // Fast direct @username lookup if user entered @handle or exact username without spaces
  if (rawSearch.startsWith('@') && rawSearch.length >= 4 && !params.cursor) {
    const cleanHandle = rawSearch.slice(1).replace(/[^a-z0-9_]/g, '');
    if (cleanHandle.length >= 3) {
      const claimSnap = await getDoc(doc(db, 'usernameClaims', cleanHandle)).catch(() => null);
      if (claimSnap?.exists()) {
        const targetUid = String(claimSnap.data()?.uid || '');
        if (targetUid && targetUid !== params.viewerUid) {
          const profSnap = await getDoc(doc(db, 'publicProfiles', targetUid)).catch(() => null);
          if (profSnap?.exists()) {
            const prof = profSnap.data() as PublicStudentProfile;
            if (prof.discoverable) {
              return { items: [prof], nextCursor: null, hasMore: false };
            }
          }
        }
      }
    }
  }

  const constraints: QueryConstraint[] = [where('discoverable', '==', true)];
  if (params.cefrFilter && params.cefrFilter !== 'ALL') {
    constraints.push(where('cefrLevel', '==', params.cefrFilter));
  } else if (params.speakingOnly) {
    constraints.push(where('availableForSpeaking', '==', true));
  }
  constraints.push(orderBy('updatedAt', 'desc'));
  if (params.cursor) {
    constraints.push(startAfter(params.cursor));
  }
  // Fetch a slightly larger slice when searching/filtering by interest client-side
  const fetchLimit = rawSearch || params.interestFilter || (params.cefrFilter && params.speakingOnly) ? pageSize * 2 : pageSize;
  constraints.push(limit(fetchLimit + 1));

  try {
    const snap = await getDocs(query(collection(db, 'publicProfiles'), ...constraints));
    const docs = snap.docs;
    const hasMore = docs.length > fetchLimit;
    const slicedDocs = hasMore ? docs.slice(0, fetchLimit) : docs;
    const nextCursor = slicedDocs.length > 0 ? slicedDocs[slicedDocs.length - 1] : null;

    const searchClean = rawSearch.replace(/^@/, '');
    const items = slicedDocs
      .map((d) => d.data() as PublicStudentProfile)
      .filter((p) => {
        if (p.uid === params.viewerUid) return false;
        if (params.speakingOnly && !p.availableForSpeaking) return false;
        if (params.interestFilter && !p.interests?.includes(params.interestFilter)) return false;
        if (searchClean) {
          const hitName = p.displayNameLower?.includes(searchClean);
          const hitUser = p.usernameLower?.includes(searchClean);
          const hitInterest = p.interests?.some((i) => i.toLowerCase().includes(searchClean));
          if (!hitName && !hitUser && !hitInterest) return false;
        }
        return true;
      });

    return { items, nextCursor, hasMore };
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, 'publicProfiles');
  }
}

export async function sendFriendRequest(params: {
  fromProfile: PublicStudentProfile;
  toProfile: PublicStudentProfile;
  message?: string;
}): Promise<void> {
  const { fromProfile, toProfile } = params;
  if (fromProfile.uid === toProfile.uid) {
    throw new Error('You cannot send a friend request to yourself.');
  }

  const fId = friendshipDocId(fromProfile.uid, toProfile.uid);
  const existingFriend = await getDoc(doc(db, 'friendships', fId)).catch(() => null);
  if (existingFriend?.exists()) {
    throw new Error(`You and ${toProfile.displayName} are already friends.`);
  }

  const reverseReqId = `${toProfile.uid}_${fromProfile.uid}`;
  const reverseReqSnap = await getDoc(doc(db, 'friendRequests', reverseReqId)).catch(() => null);
  if (reverseReqSnap?.exists() && reverseReqSnap.data()?.status === 'pending') {
    await acceptFriendRequest(reverseReqSnap.data() as FriendRequestRecord, reverseReqId);
    return;
  }

  const reqId = `${fromProfile.uid}_${toProfile.uid}`;
  const reqRef = doc(db, 'friendRequests', reqId);
  const existingReqSnap = await getDoc(reqRef).catch(() => null);
  const cleanMsg = sanitizeText(params.message || '', 200);

  try {
    if (existingReqSnap?.exists()) {
      const existingStatus = existingReqSnap.data()?.status;
      if (existingStatus === 'pending') {
        throw new Error('Friend request already sent and pending.');
      }
      await updateDoc(reqRef, {
        status: 'pending',
        message: cleanMsg,
        fromName: fromProfile.displayName,
        fromUsername: fromProfile.username,
        fromAvatarUrl: fromProfile.avatarUrl || '',
        fromCefr: fromProfile.cefrLevel,
        updatedAt: serverTimestamp(),
      });
    } else {
      await setDoc(reqRef, {
        fromUid: fromProfile.uid,
        toUid: toProfile.uid,
        participantIds: [fromProfile.uid, toProfile.uid],
        fromName: fromProfile.displayName,
        fromUsername: fromProfile.username,
        fromAvatarUrl: fromProfile.avatarUrl || '',
        fromCefr: fromProfile.cefrLevel,
        toName: toProfile.displayName,
        toUsername: toProfile.username,
        toAvatarUrl: toProfile.avatarUrl || '',
        toCefr: toProfile.cefrLevel,
        message: cleanMsg,
        status: 'pending',
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    }

    await addDoc(collection(db, 'notifications'), {
      recipientId: toProfile.uid,
      senderId: fromProfile.uid,
      senderName: fromProfile.displayName,
      senderAvatarUrl: fromProfile.avatarUrl || '',
      type: 'friend_request',
      title: 'New Friend Request',
      body: `${fromProfile.displayName} (@${fromProfile.username}) wants to connect on Fluentra.`,
      targetId: reqId,
      read: false,
      createdAt: serverTimestamp(),
    }).catch(() => null);
  } catch (error) {
    if (error instanceof Error && error.message.includes('already')) throw error;
    handleFirestoreError(error, OperationType.WRITE, `friendRequests/${reqId}`);
  }
}

export async function acceptFriendRequest(req: FriendRequestRecord, reqId?: string): Promise<void> {
  const id = reqId || req.id || `${req.fromUid}_${req.toUid}`;
  const [userA, userB] = canonicalPairIds(req.fromUid, req.toUid);
  const fId = `${userA}_${userB}`;

  const fromSnap: FriendProfileSnapshot = {
    uid: req.fromUid,
    displayName: req.fromName,
    username: req.fromUsername,
    avatarUrl: req.fromAvatarUrl || '',
    cefrLevel: req.fromCefr,
  };
  const toSnap: FriendProfileSnapshot = {
    uid: req.toUid,
    displayName: req.toName,
    username: req.toUsername,
    avatarUrl: req.toAvatarUrl || '',
    cefrLevel: req.toCefr,
  };

  try {
    const batch = writeBatch(db);
    batch.update(doc(db, 'friendRequests', id), {
      status: 'accepted',
      updatedAt: serverTimestamp(),
    });
    batch.set(doc(db, 'friendships', fId), {
      userA,
      userB,
      userIds: [userA, userB],
      profiles: {
        [req.fromUid]: fromSnap,
        [req.toUid]: toSnap,
      },
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
    await batch.commit();

    await addDoc(collection(db, 'notifications'), {
      recipientId: req.fromUid,
      senderId: req.toUid,
      senderName: req.toName,
      senderAvatarUrl: req.toAvatarUrl || '',
      type: 'friend_accepted',
      title: 'Friend Request Accepted',
      body: `${req.toName} (@${req.toUsername}) accepted your friend request.`,
      targetId: fId,
      read: false,
      createdAt: serverTimestamp(),
    }).catch(() => null);
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, `friendships/${fId}`);
  }
}

export async function declineFriendRequest(reqId: string): Promise<void> {
  try {
    await updateDoc(doc(db, 'friendRequests', reqId), {
      status: 'declined',
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, `friendRequests/${reqId}`);
  }
}

export async function cancelFriendRequest(reqId: string): Promise<void> {
  try {
    await updateDoc(doc(db, 'friendRequests', reqId), {
      status: 'canceled',
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, `friendRequests/${reqId}`);
  }
}

export async function removeFriend(uidA: string, uidB: string): Promise<void> {
  const fId = friendshipDocId(uidA, uidB);
  try {
    await deleteDoc(doc(db, 'friendships', fId));
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, `friendships/${fId}`);
  }
}

export async function getConversationById(conversationId: string): Promise<ConversationRecord | null> {
  if (!conversationId) return null;
  try {
    const snap = await getDoc(doc(db, 'conversations', conversationId));
    return snap.exists() ? { id: snap.id, ...(snap.data() as Omit<ConversationRecord, 'id'>) } : null;
  } catch (error) {
    handleFirestoreError(error, OperationType.GET, `conversations/${conversationId}`);
  }
}

export async function getOrCreateDirectConversation(
  me: FriendProfileSnapshot,
  other: FriendProfileSnapshot
): Promise<ConversationRecord> {
  if (!me.uid || !other.uid || me.uid === other.uid) {
    throw new Error('Choose another Fluentra student to send a direct message.');
  }
  const [minUid, maxUid] = canonicalPairIds(me.uid, other.uid);
  const convId = `dm_${minUid}_${maxUid}`;
  const convRef = doc(db, 'conversations', convId);

  try {
    const snap = await getDoc(convRef);
    if (snap.exists()) {
      return { id: snap.id, ...(snap.data() as Omit<ConversationRecord, 'id'>) };
    }

    const baseData = {
      type: 'direct' as const,
      participantIds: [minUid, maxUid],
      participantsMap: {
        [me.uid]: me,
        [other.uid]: other,
      },
      lastMessageText: '',
      unreadCounts: {
        [me.uid]: 0,
        [other.uid]: 0,
      },
    };

    await setDoc(convRef, {
      ...baseData,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });

    return {
      id: convId,
      ...baseData,
    };
  } catch (error) {
    const msg = error instanceof Error ? error.message.toLowerCase() : '';
    if (msg.includes('permission')) {
      throw new Error('Messaging is unavailable for this user (blocked or unverified account).');
    }
    handleFirestoreError(error, OperationType.WRITE, `conversations/${convId}`);
  }
}

export async function sendDirectMessage(params: {
  conversation: ConversationRecord;
  senderUid: string;
  senderName: string;
  senderAvatarUrl?: string;
  text: string;
  messageType?: 'text' | 'image' | 'file' | 'call_event' | 'speaking_invite';
  attachmentMeta?: {
    attachmentId: string;
    attachmentName: string;
    attachmentMime: string;
    attachmentSize: number;
    fileKeyB64?: string;
    fileIvB64?: string;
  };
  callMeta?: {
    callSessionId: string;
    callType: CallType;
  };
}): Promise<void> {
  const cleanText = sanitizeText(params.text, 2000);
  if (!cleanText && !params.attachmentMeta) return;

  const recipientUid = params.conversation.participantIds.find((id) => id !== params.senderUid) || '';
  if (!recipientUid) {
    throw new Error('Conversation recipient could not be determined.');
  }

  // Ensure sender identity key is ready and fetch recipient public ECDH key
  const myIdentity = await ensureMyE2eePublicKey(params.senderUid);
  const recipientKey = await getUserE2eePublicKey(recipientUid);
  if (!recipientKey?.publicKeySpki) {
    const peerName = params.conversation.participantsMap?.[recipientUid]?.displayName || 'This user';
    throw new Error(
      `${peerName} has not initialized their end-to-end encryption keys yet. Ask them to sign into Fluentra once so encrypted messages can be delivered.`
    );
  }

  const envelope = await encryptDirectPayload({
    conversationId: params.conversation.id,
    senderUid: params.senderUid,
    recipientUid,
    myIdentity,
    recipientPubKeySpki: recipientKey.publicKeySpki,
    recipientKeyId: recipientKey.keyFingerprint,
    payload: {
      v: 1,
      t: cleanText,
      ...(params.attachmentMeta
        ? {
            fn: params.attachmentMeta.attachmentName,
            fm: params.attachmentMeta.attachmentMime,
            fk: params.attachmentMeta.fileKeyB64,
            fiv: params.attachmentMeta.fileIvB64,
          }
        : {}),
      ts: Date.now(),
    },
  });

  const sidebarSnippet =
    cleanText || (params.attachmentMeta ? `Attachment: ${params.attachmentMeta.attachmentName}` : 'Message');
  const compactLastMessage = await encodeCompactLastMessageEnvelope({
    conversationId: params.conversation.id,
    senderUid: params.senderUid,
    recipientUid,
    myIdentity,
    recipientPubKeySpki: recipientKey.publicKeySpki,
    recipientKeyId: recipientKey.keyFingerprint,
    previewText: sidebarSnippet,
  });

  const prevUnread = Number(params.conversation.unreadCounts?.[recipientUid] || 0);
  const docAttachmentMeta = params.attachmentMeta
    ? {
        attachmentId: params.attachmentMeta.attachmentId,
        attachmentName: 'Encrypted attachment',
        attachmentMime: params.attachmentMeta.attachmentMime,
        attachmentSize: params.attachmentMeta.attachmentSize,
      }
    : {};

  try {
    await addDoc(collection(db, 'conversations', params.conversation.id, 'messages'), {
      senderId: params.senderUid,
      senderName: sanitizeText(params.senderName, 80) || 'Learner',
      participantIds: params.conversation.participantIds,
      text: '[Encrypted message]',
      messageType: params.messageType || 'text',
      e2eeVersion: envelope.e2eeVersion,
      ciphertext: envelope.ciphertext,
      iv: envelope.iv,
      senderPubKey: envelope.senderPubKey,
      recipientPubKey: envelope.recipientPubKey,
      recipientKeyId: envelope.recipientKeyId,
      ...docAttachmentMeta,
      ...(params.callMeta ? params.callMeta : {}),
      readBy: [params.senderUid],
      reactions: {},
      createdAt: serverTimestamp(),
    });

    await updateDoc(doc(db, 'conversations', params.conversation.id), {
      lastMessageText: '🔒 Encrypted message',
      lastMessageEncrypted: compactLastMessage.slice(0, 1600),
      lastMessageAt: serverTimestamp(),
      lastMessageBy: params.senderUid,
      unreadCounts: {
        ...params.conversation.unreadCounts,
        [params.senderUid]: 0,
        [recipientUid]: prevUnread + 1,
      },
      updatedAt: serverTimestamp(),
    });

    if (params.messageType !== 'call_event') {
      await addDoc(collection(db, 'notifications'), {
        recipientId: recipientUid,
        senderId: params.senderUid,
        senderName: sanitizeText(params.senderName, 80) || 'Learner',
        senderAvatarUrl: params.senderAvatarUrl || '',
        type: params.messageType === 'speaking_invite' ? 'speaking_invite' : 'message',
        title:
          params.messageType === 'speaking_invite'
            ? 'Speaking Partner Invite'
            : `Message from ${params.senderName}`,
        body: '🔒 New end-to-end encrypted message',
        targetId: params.conversation.id,
        read: false,
        createdAt: serverTimestamp(),
      }).catch(() => null);
    }
  } catch (error) {
    handleFirestoreError(
      error,
      OperationType.WRITE,
      `conversations/${params.conversation.id}/messages`
    );
  }
}

async function compressImageToBase64(file: File): Promise<{ mimeType: 'image/webp' | 'image/jpeg'; base64: string; bytes: number }> {
  const dataUrl = await new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result || ''));
    reader.onerror = () => reject(new Error('Could not read selected image.'));
    reader.readAsDataURL(file);
  });

  const img = await new Promise<HTMLImageElement>((resolve, reject) => {
    const el = new Image();
    el.onload = () => resolve(el);
    el.onerror = () => reject(new Error('Unsupported image format.'));
    el.src = dataUrl;
  });

  const maxSide = 1280;
  const scale = Math.min(1, maxSide / Math.max(img.width || 1, img.height || 1));
  const w = Math.max(1, Math.round(img.width * scale));
  const h = Math.max(1, Math.round(img.height * scale));
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('Canvas unavailable.');
  ctx.drawImage(img, 0, 0, w, h);

  const outMime: 'image/webp' | 'image/jpeg' = 'image/jpeg';
  const outUrl = canvas.toDataURL(outMime, 0.8);
  const base64 = outUrl.split(',')[1] || '';
  const bytes = Math.floor((base64.length * 3) / 4);
  return { mimeType: outMime, base64, bytes };
}

export async function uploadValidatedChatAttachment(params: {
  file: File;
  conversation: ConversationRecord;
  uploaderUid: string;
  uploaderName: string;
  uploaderAvatarUrl?: string;
  caption?: string;
}): Promise<void> {
  const { file, conversation, uploaderUid } = params;
  const isImage = ['image/jpeg', 'image/png', 'image/webp'].includes(file.type);
  let mimeType: ConnectAttachmentDoc['mimeType'] = 'text/plain';
  let base64 = '';

  if (isImage) {
    const compressed = await compressImageToBase64(file);
    mimeType = compressed.mimeType;
    base64 = compressed.base64;
  } else if (file.type === 'application/pdf' || file.type === 'text/plain') {
    if (file.size > 480 * 1024) {
      throw new Error('Files must be 480 KB or smaller.');
    }
    mimeType = file.type;
    const buf = await file.arrayBuffer();
    const bytes = new Uint8Array(buf);
    let binary = '';
    for (let i = 0; i < bytes.length; i += 1) {
      binary += String.fromCharCode(bytes[i]);
    }
    base64 = btoa(binary);
  } else {
    throw new Error('Allowed file types: JPEG, PNG, WebP, PDF, or TXT.');
  }

  const checkResp = await authFetch('/api/connect/attachments/validate', {
    method: 'POST',
    body: JSON.stringify({
      conversationId: conversation.id,
      fileName: file.name,
      mimeType,
      dataBase64: base64,
    }),
  });
  const checkData = (await checkResp.json()) as {
    ok?: boolean;
    error?: string;
    fileName?: string;
    mimeType?: ConnectAttachmentDoc['mimeType'];
    sizeBytes?: number;
  };
  if (!checkResp.ok || !checkData.ok) {
    throw new Error(checkData.error || 'Attachment failed safety validation.');
  }

  // Verify recipient key exists before storing encrypted attachment blob
  const recipientUid = conversation.participantIds.find((id) => id !== uploaderUid) || '';
  const recipientKey = await getUserE2eePublicKey(recipientUid);
  if (!recipientKey?.publicKeySpki) {
    throw new Error('Recipient encryption key unavailable; ask them to sign into Fluentra once.');
  }

  const rawBytes = base64ToBytes(base64);
  const encAttach = await encryptAttachmentBytes(rawBytes);

  const attachRef = await addDoc(collection(db, 'connectAttachments'), {
    conversationId: conversation.id,
    uploaderId: uploaderUid,
    participantIds: conversation.participantIds,
    fileName: 'encrypted_attachment',
    mimeType: checkData.mimeType || mimeType,
    sizeBytes: encAttach.encryptedByteLength,
    dataBase64: encAttach.encryptedBase64,
    isEncrypted: true,
    fileIv: encAttach.fileIvB64,
    createdAt: serverTimestamp(),
  });

  const realFileName = checkData.fileName || sanitizeText(file.name, 140);
  await sendDirectMessage({
    conversation,
    senderUid: uploaderUid,
    senderName: params.uploaderName,
    senderAvatarUrl: params.uploaderAvatarUrl,
    text: params.caption || (isImage ? 'Shared an image' : `Shared file: ${realFileName}`),
    messageType: isImage ? 'image' : 'file',
    attachmentMeta: {
      attachmentId: attachRef.id,
      attachmentName: realFileName,
      attachmentMime: checkData.mimeType || mimeType,
      attachmentSize: checkData.sizeBytes || file.size,
      fileKeyB64: encAttach.fileKeyB64,
      fileIvB64: encAttach.fileIvB64,
    },
  });
}

export async function fetchChatAttachment(attachmentId: string): Promise<ConnectAttachmentDoc | null> {
  try {
    const snap = await getDoc(doc(db, 'connectAttachments', attachmentId));
    return snap.exists() ? (snap.data() as ConnectAttachmentDoc) : null;
  } catch {
    return null;
  }
}

export async function markConversationRead(
  conversation: ConversationRecord,
  uid: string,
  messages: DirectMessageRecord[]
): Promise<void> {
  try {
    const batch = writeBatch(db);
    let dirty = false;

    if ((conversation.unreadCounts?.[uid] || 0) > 0) {
      batch.update(doc(db, 'conversations', conversation.id), {
        [`unreadCounts.${uid}`]: 0,
        [`lastReadAt.${uid}`]: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
      dirty = true;
    }

    const unreadMessages = messages.filter((m) => m.senderId !== uid && !m.readBy?.includes(uid)).slice(-20);
    for (const msg of unreadMessages) {
      batch.update(doc(db, 'conversations', conversation.id, 'messages', msg.id), {
        readBy: Array.from(new Set([...(msg.readBy || []), uid])).slice(0, 2),
      });
      dirty = true;
    }

    if (dirty) {
      await batch.commit();
    }
  } catch {
    // non-fatal read receipt error
  }
}

export async function toggleMessageReaction(
  conversationId: string,
  message: DirectMessageRecord,
  uid: string,
  emoji: string
): Promise<void> {
  const currentMap = { ...(message.reactions || {}) };
  const list = Array.isArray(currentMap[emoji]) ? [...currentMap[emoji]] : [];
  if (list.includes(uid)) {
    const filtered = list.filter((u) => u !== uid);
    if (filtered.length === 0) {
      delete currentMap[emoji];
    } else {
      currentMap[emoji] = filtered;
    }
  } else {
    currentMap[emoji] = [...list, uid].slice(0, 2);
  }
  await updateDoc(doc(db, 'conversations', conversationId, 'messages', message.id), {
    reactions: currentMap,
  });
}

export async function blockUser(blockerUid: string, blockedUid: string): Promise<void> {
  if (blockerUid === blockedUid) return;
  const blockId = `${blockerUid}_${blockedUid}`;
  try {
    await setDoc(doc(db, 'userBlocks', blockId), {
      blockerId: blockerUid,
      blockedId: blockedUid,
      createdAt: serverTimestamp(),
    });
    // Also remove active friendship if one exists
    await deleteDoc(doc(db, 'friendships', friendshipDocId(blockerUid, blockedUid))).catch(() => null);
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, `userBlocks/${blockId}`);
  }
}

export async function unblockUser(blockerUid: string, blockedUid: string): Promise<void> {
  const blockId = `${blockerUid}_${blockedUid}`;
  try {
    await deleteDoc(doc(db, 'userBlocks', blockId));
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, `userBlocks/${blockId}`);
  }
}

export async function submitAbuseReport(params: {
  reporterId: string;
  reportedUid: string;
  category: 'harassment' | 'spam' | 'inappropriate_content' | 'impersonation' | 'other';
  details: string;
  contextId?: string;
}): Promise<void> {
  const cleanDetails = sanitizeText(params.details, 500);
  if (cleanDetails.length < 4) {
    throw new Error('Please provide a short description (4+ characters).');
  }
  try {
    await addDoc(collection(db, 'abuseReports'), {
      reporterId: params.reporterId,
      reportedUid: params.reportedUid,
      category: params.category,
      details: cleanDetails,
      ...(params.contextId ? { contextId: params.contextId } : {}),
      status: 'open',
      createdAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, 'abuseReports');
  }
}

export async function markNotificationRead(notifId: string): Promise<void> {
  await updateDoc(doc(db, 'notifications', notifId), { read: true }).catch(() => null);
}

export async function markAllNotificationsRead(items: ConnectNotificationRecord[]): Promise<void> {
  const unread = items.filter((n) => !n.read).slice(0, 30);
  if (unread.length === 0) return;
  const batch = writeBatch(db);
  for (const n of unread) {
    batch.update(doc(db, 'notifications', n.id), { read: true });
  }
  await batch.commit().catch(() => null);
}

export function subscribeFriends(uid: string, cb: (friends: FriendshipRecord[]) => void): () => void {
  const q = query(
    collection(db, 'friendships'),
    where('userIds', 'array-contains', uid),
    orderBy('updatedAt', 'desc'),
    limit(80)
  );
  return onSnapshot(
    q,
    (snap) => {
      cb(snap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<FriendshipRecord, 'id'>) })));
    },
    (err) => console.error('Friends listener error:', err)
  );
}

export function subscribeFriendRequests(uid: string, cb: (reqs: FriendRequestRecord[]) => void): () => void {
  const q = query(
    collection(db, 'friendRequests'),
    where('participantIds', 'array-contains', uid),
    orderBy('updatedAt', 'desc'),
    limit(60)
  );
  return onSnapshot(
    q,
    (snap) => {
      cb(snap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<FriendRequestRecord, 'id'>) })));
    },
    (err) => console.error('Friend requests listener error:', err)
  );
}

export function subscribeConversations(uid: string, cb: (convs: ConversationRecord[]) => void): () => void {
  const q = query(
    collection(db, 'conversations'),
    where('participantIds', 'array-contains', uid),
    orderBy('updatedAt', 'desc'),
    limit(40)
  );
  return onSnapshot(
    q,
    (snap) => {
      cb(snap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<ConversationRecord, 'id'>) })));
    },
    (err) => console.error('Conversations listener error:', err)
  );
}

export function subscribeConversationMessages(
  conversationId: string,
  currentUid: string,
  cb: (msgs: DirectMessageRecord[]) => void,
  onError?: (msg: string) => void
): () => void {
  const q = query(
    collection(db, 'conversations', conversationId, 'messages'),
    where('participantIds', 'array-contains', currentUid),
    orderBy('createdAt', 'asc'),
    limit(80)
  );
  return onSnapshot(
    q,
    (snap) => {
      cb(snap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<DirectMessageRecord, 'id'>) })));
    },
    (err) => {
      console.error('Messages listener error:', err);
      onError?.(err instanceof Error ? err.message : 'Unable to load encrypted messages.');
    }
  );
}

export function subscribeNotifications(
  uid: string,
  cb: (items: ConnectNotificationRecord[]) => void
): () => void {
  const q = query(
    collection(db, 'notifications'),
    where('recipientId', '==', uid),
    orderBy('createdAt', 'desc'),
    limit(40)
  );
  return onSnapshot(
    q,
    (snap) => {
      cb(snap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<ConnectNotificationRecord, 'id'>) })));
    },
    (err) => console.error('Notifications listener error:', err)
  );
}

export function subscribeCallHistory(uid: string, cb: (calls: CallSessionRecord[]) => void): () => void {
  const q = query(
    collection(db, 'callSessions'),
    where('invitedParticipantIds', 'array-contains', uid),
    orderBy('createdAt', 'desc'),
    limit(30)
  );
  return onSnapshot(
    q,
    (snap) => {
      cb(snap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<CallSessionRecord, 'id'>) })));
    },
    (err) => console.error('Call history listener error:', err)
  );
}

export function subscribeBlocks(uid: string, cb: (blocks: UserBlockRecord[]) => void): () => void {
  const q = query(
    collection(db, 'userBlocks'),
    where('blockerId', '==', uid),
    orderBy('createdAt', 'desc'),
    limit(50)
  );
  return onSnapshot(
    q,
    (snap) => {
      cb(snap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<UserBlockRecord, 'id'>) })));
    },
    (err) => console.error('Blocks listener error:', err)
  );
}

// Backend LiveKit + Calling Endpoints
export async function getConnectConfig(): Promise<ConnectConfigInfo> {
  const resp = await authFetch('/api/connect/config');
  if (!resp.ok) {
    throw new Error('Unable to fetch call service configuration.');
  }
  return (await resp.json()) as ConnectConfigInfo;
}

export async function createCallSession(params: {
  callType: CallType;
  mode: CallMode;
  invitedParticipantIds: string[];
  hostName: string;
  hostAvatarUrl?: string;
  topic?: string;
  cefrLevel?: CefrLevel;
  maxParticipants?: number;
  waitingRoomEnabled?: boolean;
  hostRole?: 'student' | 'teacher' | 'admin';
  isAiLearningRoom?: boolean;
}): Promise<ActiveCallConnection> {
  const resp = await authFetch('/api/connect/calls/create', {
    method: 'POST',
    body: JSON.stringify(params),
  });
  const data = (await resp.json()) as {
    ok?: boolean;
    error?: string;
    sessionId: string;
    roomName: string;
    inviteCode: string;
    inviteExpiresAtMs: number;
    maxParticipants: number;
    waitingRoomEnabled?: boolean;
    livekitConfigured: boolean;
    livekitToken: string | null;
    livekitUrl: string | null;
  };
  if (!resp.ok || !data.ok) {
    throw new Error(data.error || 'Could not start call.');
  }
  return {
    sessionId: data.sessionId,
    roomName: data.roomName,
    callType: params.callType,
    mode: params.mode,
    hostId: '',
    isHost: true,
    topic: params.topic,
    inviteCode: data.inviteCode,
    inviteExpiresAtMs: data.inviteExpiresAtMs,
    maxParticipants: data.maxParticipants,
    waitingRoomEnabled: Boolean(data.waitingRoomEnabled ?? params.waitingRoomEnabled),
    isAiLearningRoom: Boolean(params.isAiLearningRoom),
    livekitConfigured: data.livekitConfigured,
    livekitToken: data.livekitToken,
    livekitUrl: data.livekitUrl,
  };
}

export async function fetchBreakoutRoomToken(params: {
  sessionId: string;
  breakoutId?: string | null;
  displayName: string;
}): Promise<{
  roomName: string;
  livekitConfigured: boolean;
  livekitToken: string | null;
  livekitUrl: string | null;
}> {
  const resp = await authFetch('/api/connect/calls/room-token', {
    method: 'POST',
    body: JSON.stringify({
      sessionId: params.sessionId,
      breakoutId: params.breakoutId || '',
      displayName: params.displayName,
    }),
  });
  const data = (await resp.json()) as {
    ok?: boolean;
    error?: string;
    roomName: string;
    livekitConfigured: boolean;
    livekitToken: string | null;
    livekitUrl: string | null;
  };
  if (!resp.ok || !data.ok) {
    throw new Error(data.error || 'Unable to switch room.');
  }
  return {
    roomName: data.roomName,
    livekitConfigured: data.livekitConfigured,
    livekitToken: data.livekitToken,
    livekitUrl: data.livekitUrl,
  };
}

export async function joinCallSession(params: {
  sessionId?: string;
  inviteCode?: string;
  displayName: string;
}): Promise<ActiveCallConnection> {
  const resp = await authFetch('/api/connect/calls/join', {
    method: 'POST',
    body: JSON.stringify(params),
  });
  const data = (await resp.json()) as {
    ok?: boolean;
    error?: string;
    sessionId: string;
    roomName: string;
    callType: CallType;
    mode: CallMode;
    topic?: string;
    hostId: string;
    isHost: boolean;
    maxParticipants: number;
    livekitConfigured: boolean;
    livekitToken: string | null;
    livekitUrl: string | null;
  };
  if (!resp.ok || !data.ok) {
    throw new Error(data.error || 'Unable to join call.');
  }
  return {
    sessionId: data.sessionId,
    roomName: data.roomName,
    callType: data.callType,
    mode: data.mode,
    hostId: data.hostId,
    isHost: data.isHost,
    topic: data.topic,
    maxParticipants: data.maxParticipants,
    livekitConfigured: data.livekitConfigured,
    livekitToken: data.livekitToken,
    livekitUrl: data.livekitUrl,
  };
}

export async function respondToCall(params: {
  sessionId: string;
  action: 'decline' | 'busy' | 'leave' | 'cancel';
  displayName?: string;
}): Promise<void> {
  await authFetch('/api/connect/calls/respond', {
    method: 'POST',
    body: JSON.stringify(params),
  }).catch(() => null);
}

export async function moderateCall(params: {
  sessionId: string;
  action: 'remove_participant' | 'end_all' | 'update_limit';
  targetUid?: string;
  maxParticipants?: number;
}): Promise<void> {
  const resp = await authFetch('/api/connect/calls/moderate', {
    method: 'POST',
    body: JSON.stringify(params),
  });
  if (!resp.ok) {
    const err = (await resp.json().catch(() => ({}))) as { error?: string };
    throw new Error(err.error || 'Unable to apply host call control.');
  }
}

export async function updateCallAiConsent(sessionId: string, uid: string, consented: boolean): Promise<void> {
  await updateDoc(doc(db, 'callSessions', sessionId), {
    [`aiConsentByUid.${uid}`]: consented,
    updatedAt: serverTimestamp(),
  }).catch(() => null);
}

export async function generateConsentedAiCallReport(params: {
  sessionId: string;
  recordingConsent: boolean;
  consentedParticipantIds: string[];
  transcript: string;
  cefrLevel?: CefrLevel;
  topic?: string;
}): Promise<CallPostReport> {
  const resp = await authFetch('/api/connect/calls/ai-summary', {
    method: 'POST',
    body: JSON.stringify(params),
  });
  const data = (await resp.json()) as { ok?: boolean; error?: string } & Partial<CallPostReport>;
  if (!resp.ok || !data.ok) {
    throw new Error(data.error || 'Failed to generate AI learning report.');
  }
  return {
    summary: data.summary || '',
    vocabularyUpgrades: data.vocabularyUpgrades || [],
    grammarFeedback: data.grammarFeedback || [],
    nextPracticePrompt: data.nextPracticePrompt || '',
  };
}
