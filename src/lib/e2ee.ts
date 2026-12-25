// True Client-Side End-to-End Encryption (E2EE) using Web Crypto API
// ECDH (P-256) + HKDF (SHA-256) + AES-GCM (256-bit) with Additional Authenticated Data (AAD)

export interface LocalE2eeIdentity {
  uid: string;
  keyFingerprint: string;
  publicKeySpki: string;
  privateKey: CryptoKey;
  publicKey: CryptoKey;
  createdAtMs: number;
}

export interface RemoteE2eeKeyRecord {
  uid: string;
  algorithm: 'ECDH-P256';
  publicKeySpki: string;
  keyFingerprint: string;
  encryptedKeyBackup?: string;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface DecryptedE2eePayload {
  v: 1;
  t: string;
  fn?: string;
  fm?: string;
  fk?: string;
  fiv?: string;
  ts?: number;
}

export interface E2eeMessageEnvelope {
  e2eeVersion: 1;
  ciphertext: string;
  iv: string;
  senderPubKey: string;
  recipientPubKey: string;
  recipientKeyId: string;
}

const DB_NAME = 'fluentra_e2ee_keystore';
const STORE_NAME = 'identities_v1';

const utf8Encoder = new TextEncoder();
const utf8Decoder = new TextDecoder();

// Fallback in-memory store for SSR/Node/private contexts without IndexedDB
const memoryStore = new Map<string, Array<{
  uid: string;
  keyFingerprint: string;
  publicKeySpki: string;
  privateKey: CryptoKey;
  publicKey: CryptoKey;
  pkcs8B64?: string;
  createdAtMs: number;
}>>();

const derivedAesCache = new Map<string, CryptoKey>();
const importedPubCache = new Map<string, CryptoKey>();

function getSubtle(): SubtleCrypto {
  const subtle = globalThis.crypto?.subtle;
  if (!subtle) {
    throw new Error('End-to-end encryption requires a secure Web Crypto environment (HTTPS or localhost).');
  }
  return subtle;
}

function getRandomBytes(length: number): Uint8Array {
  const buf = new Uint8Array(length);
  globalThis.crypto.getRandomValues(buf);
  return buf;
}

export function bytesToBase64(bytes: Uint8Array): string {
  if (typeof btoa === 'function') {
    let binary = '';
    const chunk = 0x8000;
    for (let i = 0; i < bytes.length; i += chunk) {
      binary += String.fromCharCode(...bytes.subarray(i, i + chunk));
    }
    return btoa(binary);
  }
  return Buffer.from(bytes).toString('base64');
}

export function base64ToBytes(b64: string): Uint8Array {
  if (typeof atob === 'function') {
    const bin = atob(b64);
    const bytes = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i += 1) {
      bytes[i] = bin.charCodeAt(i);
    }
    return bytes;
  }
  return new Uint8Array(Buffer.from(b64, 'base64'));
}

function toArrayBuffer(bytes: Uint8Array): ArrayBuffer {
  return bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer;
}

function buildAad(conversationId: string, senderUid: string, recipientUid: string): ArrayBuffer {
  return toArrayBuffer(utf8Encoder.encode(`fluentra-e2ee-v1|${conversationId}|${senderUid}|${recipientUid}`));
}

export async function computeKeyFingerprint(publicKeySpki: string): Promise<string> {
  const subtle = getSubtle();
  const hashBuf = await subtle.digest('SHA-256', toArrayBuffer(base64ToBytes(publicKeySpki)));
  const hex = Array.from(new Uint8Array(hashBuf).slice(0, 8))
    .map((b) => b.toString(16).padStart(2, '0').toUpperCase())
    .join('');
  return `${hex.slice(0, 4)}-${hex.slice(4, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}`;
}

export async function computePairSafetyCode(pubA: string, pubB: string): Promise<string> {
  const subtle = getSubtle();
  const sorted = pubA < pubB ? [pubA, pubB] : [pubB, pubA];
  const digest = await subtle.digest('SHA-256', toArrayBuffer(utf8Encoder.encode(`${sorted[0]}|${sorted[1]}`)));
  const bytes = new Uint8Array(digest).slice(0, 12);
  const digits = Array.from(bytes)
    .map((b) => String(b % 100).padStart(2, '0'))
    .join('');
  return `${digits.slice(0, 4)}-${digits.slice(4, 8)}-${digits.slice(8, 12)}-${digits.slice(12, 16)}-${digits.slice(16, 20)}`;
}

async function openKeyDb(): Promise<IDBDatabase | null> {
  if (typeof indexedDB === 'undefined') return null;
  try {
    return await new Promise<IDBDatabase | null>((resolve) => {
      const req = indexedDB.open(DB_NAME, 1);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains(STORE_NAME)) {
          db.createObjectStore(STORE_NAME, { keyPath: 'uid' });
        }
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => resolve(null);
    });
  } catch {
    return null;
  }
}

interface StoredIdbRecord {
  uid: string;
  activeFingerprint: string;
  keys: Array<{
    keyFingerprint: string;
    publicKeySpki: string;
    privateKey: CryptoKey;
    publicKey: CryptoKey;
    createdAtMs: number;
  }>;
}

async function loadStoredIdentities(uid: string): Promise<LocalE2eeIdentity[]> {
  const mem = memoryStore.get(uid);
  if (mem && mem.length > 0) {
    return mem.map((entry) => ({
      uid: entry.uid,
      keyFingerprint: entry.keyFingerprint,
      publicKeySpki: entry.publicKeySpki,
      privateKey: entry.privateKey,
      publicKey: entry.publicKey,
      createdAtMs: entry.createdAtMs,
    }));
  }

  const idb = await openKeyDb();
  if (!idb) return [];
  try {
    const record = await new Promise<StoredIdbRecord | undefined>((resolve) => {
      const tx = idb.transaction(STORE_NAME, 'readonly');
      const store = tx.objectStore(STORE_NAME);
      const req = store.get(uid);
      req.onsuccess = () => resolve(req.result as StoredIdbRecord | undefined);
      req.onerror = () => resolve(undefined);
    });
    if (!record?.keys?.length) return [];
    const list: LocalE2eeIdentity[] = record.keys.map((k) => ({
      uid,
      keyFingerprint: k.keyFingerprint,
      publicKeySpki: k.publicKeySpki,
      privateKey: k.privateKey,
      publicKey: k.publicKey,
      createdAtMs: k.createdAtMs,
    }));
    memoryStore.set(uid, list);
    return list;
  } catch {
    return [];
  } finally {
    idb.close();
  }
}

async function saveIdentityToStore(identity: LocalE2eeIdentity): Promise<void> {
  const existingMem = memoryStore.get(identity.uid) || [];
  const deduped = [
    identity,
    ...existingMem.filter((k) => k.keyFingerprint !== identity.keyFingerprint),
  ].slice(0, 8);
  memoryStore.set(identity.uid, deduped);

  const idb = await openKeyDb();
  if (!idb) return;
  try {
    const current = await new Promise<StoredIdbRecord | undefined>((resolve) => {
      const tx = idb.transaction(STORE_NAME, 'readonly');
      const req = tx.objectStore(STORE_NAME).get(identity.uid);
      req.onsuccess = () => resolve(req.result as StoredIdbRecord | undefined);
      req.onerror = () => resolve(undefined);
    });
    const mergedKeys = [
      {
        keyFingerprint: identity.keyFingerprint,
        publicKeySpki: identity.publicKeySpki,
        privateKey: identity.privateKey,
        publicKey: identity.publicKey,
        createdAtMs: identity.createdAtMs,
      },
      ...(current?.keys || []).filter((k) => k.keyFingerprint !== identity.keyFingerprint),
    ].slice(0, 8);

    await new Promise<void>((resolve) => {
      const tx = idb.transaction(STORE_NAME, 'readwrite');
      tx.objectStore(STORE_NAME).put({
        uid: identity.uid,
        activeFingerprint: identity.keyFingerprint,
        keys: mergedKeys,
      } satisfies StoredIdbRecord);
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
    });
  } catch {
    // ignore IndexedDB persistence errors cleanly
  } finally {
    idb.close();
  }
}

export async function generateIdentityKeyPair(uid: string): Promise<LocalE2eeIdentity> {
  const subtle = getSubtle();
  const keyPair = await subtle.generateKey(
    { name: 'ECDH', namedCurve: 'P-256' },
    true,
    ['deriveBits', 'deriveKey']
  );
  const spkiBuf = await subtle.exportKey('spki', keyPair.publicKey);
  const publicKeySpki = bytesToBase64(new Uint8Array(spkiBuf));
  const keyFingerprint = await computeKeyFingerprint(publicKeySpki);

  const identity: LocalE2eeIdentity = {
    uid,
    keyFingerprint,
    publicKeySpki,
    privateKey: keyPair.privateKey,
    publicKey: keyPair.publicKey,
    createdAtMs: Date.now(),
  };
  await saveIdentityToStore(identity);
  return identity;
}

export async function getLocalIdentities(uid: string): Promise<LocalE2eeIdentity[]> {
  return loadStoredIdentities(uid);
}

export async function getOrCreateLocalIdentity(uid: string): Promise<LocalE2eeIdentity> {
  const list = await loadStoredIdentities(uid);
  if (list.length > 0) return list[0];
  return generateIdentityKeyPair(uid);
}

export async function importPublicSpkiKey(spkiB64: string): Promise<CryptoKey> {
  const cached = importedPubCache.get(spkiB64);
  if (cached) return cached;
  const subtle = getSubtle();
  const key = await subtle.importKey(
    'spki',
    toArrayBuffer(base64ToBytes(spkiB64)),
    { name: 'ECDH', namedCurve: 'P-256' },
    false,
    []
  );
  importedPubCache.set(spkiB64, key);
  return key;
}

async function deriveConversationAesKey(
  myPrivateKey: CryptoKey,
  myFingerprint: string,
  peerPubKeySpki: string,
  conversationId: string
): Promise<CryptoKey> {
  const cacheKey = `${myFingerprint}|${peerPubKeySpki}|${conversationId}`;
  const cached = derivedAesCache.get(cacheKey);
  if (cached) return cached;

  const subtle = getSubtle();
  const peerPubKey = await importPublicSpkiKey(peerPubKeySpki);

  const sharedBits = await subtle.deriveBits(
    { name: 'ECDH', public: peerPubKey },
    myPrivateKey,
    256
  );
  const hkdfBase = await subtle.importKey('raw', sharedBits, 'HKDF', false, ['deriveKey']);
  const aesKey = await subtle.deriveKey(
    {
      name: 'HKDF',
      hash: 'SHA-256',
      salt: toArrayBuffer(utf8Encoder.encode(conversationId)),
      info: toArrayBuffer(utf8Encoder.encode('fluentra-dm-e2ee-v1')),
    },
    hkdfBase,
    { name: 'AES-GCM', length: 256 },
    false,
    ['encrypt', 'decrypt']
  );

  derivedAesCache.set(cacheKey, aesKey);
  return aesKey;
}

export async function encryptDirectPayload(params: {
  conversationId: string;
  senderUid: string;
  recipientUid: string;
  myIdentity: LocalE2eeIdentity;
  recipientPubKeySpki: string;
  recipientKeyId: string;
  payload: DecryptedE2eePayload;
}): Promise<E2eeMessageEnvelope> {
  const subtle = getSubtle();
  const aesKey = await deriveConversationAesKey(
    params.myIdentity.privateKey,
    params.myIdentity.keyFingerprint,
    params.recipientPubKeySpki,
    params.conversationId
  );

  const ivBytes = getRandomBytes(12);
  const plaintextBytes = utf8Encoder.encode(JSON.stringify(params.payload));
  const aad = buildAad(params.conversationId, params.senderUid, params.recipientUid);

  const cipherBuf = await subtle.encrypt(
    { name: 'AES-GCM', iv: toArrayBuffer(ivBytes), additionalData: aad },
    aesKey,
    toArrayBuffer(plaintextBytes)
  );

  return {
    e2eeVersion: 1,
    ciphertext: bytesToBase64(new Uint8Array(cipherBuf)),
    iv: bytesToBase64(ivBytes),
    senderPubKey: params.myIdentity.publicKeySpki,
    recipientPubKey: params.recipientPubKeySpki,
    recipientKeyId: params.recipientKeyId,
  };
}

export async function decryptDirectPayload(params: {
  conversationId: string;
  senderId: string;
  participantIds: string[];
  currentUid: string;
  localIdentities: LocalE2eeIdentity[];
  envelope: {
    e2eeVersion?: number;
    ciphertext?: string;
    iv?: string;
    senderPubKey?: string;
    recipientPubKey?: string;
  };
}): Promise<{ ok: true; payload: DecryptedE2eePayload } | { ok: false; reason: 'missing_key' | 'tampered' }> {
  const { envelope, currentUid, senderId, participantIds, conversationId, localIdentities } = params;
  if (
    envelope.e2eeVersion !== 1 ||
    !envelope.ciphertext ||
    !envelope.iv ||
    !envelope.senderPubKey ||
    !envelope.recipientPubKey
  ) {
    return { ok: false, reason: 'tampered' };
  }

  const recipientUid = participantIds.find((id) => id !== senderId) || '';
  if (!recipientUid) return { ok: false, reason: 'tampered' };

  const myExpectedPubKey = senderId === currentUid ? envelope.senderPubKey : envelope.recipientPubKey;
  const peerPubKey = senderId === currentUid ? envelope.recipientPubKey : envelope.senderPubKey;

  const matchingIdentity = localIdentities.find((id) => id.publicKeySpki === myExpectedPubKey);
  if (!matchingIdentity) {
    return { ok: false, reason: 'missing_key' };
  }

  try {
    const subtle = getSubtle();
    const aesKey = await deriveConversationAesKey(
      matchingIdentity.privateKey,
      matchingIdentity.keyFingerprint,
      peerPubKey,
      conversationId
    );
    const aad = buildAad(conversationId, senderId, recipientUid);
    const plainBuf = await subtle.decrypt(
      {
        name: 'AES-GCM',
        iv: toArrayBuffer(base64ToBytes(envelope.iv)),
        additionalData: aad,
      },
      aesKey,
      toArrayBuffer(base64ToBytes(envelope.ciphertext))
    );
    const parsed = JSON.parse(utf8Decoder.decode(plainBuf)) as DecryptedE2eePayload;
    return { ok: true, payload: parsed };
  } catch {
    return { ok: false, reason: 'tampered' };
  }
}

export async function encryptAttachmentBytes(rawBytes: Uint8Array): Promise<{
  encryptedBase64: string;
  encryptedByteLength: number;
  fileKeyB64: string;
  fileIvB64: string;
}> {
  const subtle = getSubtle();
  const fileKey = await subtle.generateKey({ name: 'AES-GCM', length: 256 }, true, ['encrypt', 'decrypt']);
  const iv = getRandomBytes(12);
  const cipherBuf = await subtle.encrypt(
    { name: 'AES-GCM', iv: toArrayBuffer(iv) },
    fileKey,
    toArrayBuffer(rawBytes)
  );
  const exportedRawKey = await subtle.exportKey('raw', fileKey);
  const cipherBytes = new Uint8Array(cipherBuf);
  return {
    encryptedBase64: bytesToBase64(cipherBytes),
    encryptedByteLength: cipherBytes.byteLength,
    fileKeyB64: bytesToBase64(new Uint8Array(exportedRawKey)),
    fileIvB64: bytesToBase64(iv),
  };
}

export async function decryptAttachmentBytes(params: {
  encryptedBase64: string;
  fileKeyB64: string;
  fileIvB64: string;
}): Promise<Uint8Array> {
  const subtle = getSubtle();
  const rawKeyBytes = base64ToBytes(params.fileKeyB64);
  const ivBytes = base64ToBytes(params.fileIvB64);
  const fileKey = await subtle.importKey(
    'raw',
    toArrayBuffer(rawKeyBytes),
    { name: 'AES-GCM', length: 256 },
    false,
    ['decrypt']
  );
  const plainBuf = await subtle.decrypt(
    { name: 'AES-GCM', iv: toArrayBuffer(ivBytes) },
    fileKey,
    toArrayBuffer(base64ToBytes(params.encryptedBase64))
  );
  return new Uint8Array(plainBuf);
}

// Compact encrypted sidebar preview: 1|iv|ct|senderId|recipientId|senderPubKey|recipientPubKey
export async function encodeCompactLastMessageEnvelope(params: {
  conversationId: string;
  senderUid: string;
  recipientUid: string;
  myIdentity: LocalE2eeIdentity;
  recipientPubKeySpki: string;
  recipientKeyId: string;
  previewText: string;
}): Promise<string> {
  const env = await encryptDirectPayload({
    conversationId: params.conversationId,
    senderUid: params.senderUid,
    recipientUid: params.recipientUid,
    myIdentity: params.myIdentity,
    recipientPubKeySpki: params.recipientPubKeySpki,
    recipientKeyId: params.recipientKeyId,
    payload: { v: 1, t: params.previewText.slice(0, 140) },
  });
  return `1|${env.iv}|${env.ciphertext}|${params.senderUid}|${params.recipientUid}|${env.senderPubKey}|${env.recipientPubKey}`;
}

export async function decodeCompactLastMessageEnvelope(params: {
  compact?: string;
  conversationId: string;
  currentUid: string;
  localIdentities: LocalE2eeIdentity[];
}): Promise<string | null> {
  if (!params.compact) return null;
  const parts = params.compact.split('|');
  if (parts.length !== 7 || parts[0] !== '1') return null;
  const [, iv, ciphertext, senderId, recipientUid, senderPubKey, recipientPubKey] = parts;
  const res = await decryptDirectPayload({
    conversationId: params.conversationId,
    senderId,
    participantIds: [senderId, recipientUid],
    currentUid: params.currentUid,
    localIdentities: params.localIdentities,
    envelope: {
      e2eeVersion: 1,
      iv,
      ciphertext,
      senderPubKey,
      recipientPubKey,
    },
  });
  return res.ok ? res.payload.t : null;
}

// Passphrase-protected private key backup so users can unlock old history across devices
export async function exportEncryptedKeyBackup(
  identity: LocalE2eeIdentity,
  passphrase: string
): Promise<string> {
  if (passphrase.trim().length < 6) {
    throw new Error('Recovery passphrase must be at least 6 characters.');
  }
  const subtle = getSubtle();
  const salt = getRandomBytes(16);
  const iv = getRandomBytes(12);
  const baseKey = await subtle.importKey(
    'raw',
    toArrayBuffer(utf8Encoder.encode(passphrase)),
    'PBKDF2',
    false,
    ['deriveKey']
  );
  const wrappingKey = await subtle.deriveKey(
    { name: 'PBKDF2', salt: toArrayBuffer(salt), iterations: 250_000, hash: 'SHA-256' },
    baseKey,
    { name: 'AES-GCM', length: 256 },
    false,
    ['encrypt']
  );
  const pkcs8 = new Uint8Array(await subtle.exportKey('pkcs8', identity.privateKey));
  const payload = utf8Encoder.encode(
    JSON.stringify({
      pkcs8: bytesToBase64(pkcs8),
      spki: identity.publicKeySpki,
    })
  );
  const wrapped = new Uint8Array(
    await subtle.encrypt({ name: 'AES-GCM', iv: toArrayBuffer(iv) }, wrappingKey, toArrayBuffer(payload))
  );
  return JSON.stringify({
    v: 1,
    s: bytesToBase64(salt),
    i: bytesToBase64(iv),
    c: bytesToBase64(wrapped),
  });
}

export async function importEncryptedKeyBackup(
  uid: string,
  backupJson: string,
  passphrase: string
): Promise<LocalE2eeIdentity> {
  const subtle = getSubtle();
  let parsed: { v?: number; s?: string; i?: string; c?: string };
  try {
    parsed = JSON.parse(backupJson) as typeof parsed;
  } catch {
    throw new Error('Invalid encrypted key backup format.');
  }
  if (parsed.v !== 1 || !parsed.s || !parsed.i || !parsed.c) {
    throw new Error('Unsupported encrypted key backup version.');
  }
  const baseKey = await subtle.importKey(
    'raw',
    toArrayBuffer(utf8Encoder.encode(passphrase)),
    'PBKDF2',
    false,
    ['deriveKey']
  );
  const wrappingKey = await subtle.deriveKey(
    {
      name: 'PBKDF2',
      salt: toArrayBuffer(base64ToBytes(parsed.s)),
      iterations: 250_000,
      hash: 'SHA-256',
    },
    baseKey,
    { name: 'AES-GCM', length: 256 },
    false,
    ['decrypt']
  );

  let unwrapped: { pkcs8?: string; spki?: string };
  try {
    const buf = await subtle.decrypt(
      { name: 'AES-GCM', iv: toArrayBuffer(base64ToBytes(parsed.i)) },
      wrappingKey,
      toArrayBuffer(base64ToBytes(parsed.c))
    );
    unwrapped = JSON.parse(utf8Decoder.decode(buf)) as { pkcs8?: string; spki?: string };
  } catch {
    throw new Error('Incorrect recovery passphrase.');
  }

  if (!unwrapped.pkcs8 || !unwrapped.spki) {
    throw new Error('Corrupted key backup payload.');
  }

  const privateKey = await subtle.importKey(
    'pkcs8',
    toArrayBuffer(base64ToBytes(unwrapped.pkcs8)),
    { name: 'ECDH', namedCurve: 'P-256' },
    true,
    ['deriveBits', 'deriveKey']
  );
  const publicKey = await subtle.importKey(
    'spki',
    toArrayBuffer(base64ToBytes(unwrapped.spki)),
    { name: 'ECDH', namedCurve: 'P-256' },
    true,
    []
  );
  const keyFingerprint = await computeKeyFingerprint(unwrapped.spki);
  const restored: LocalE2eeIdentity = {
    uid,
    keyFingerprint,
    publicKeySpki: unwrapped.spki,
    privateKey,
    publicKey,
    createdAtMs: Date.now(),
  };
  await saveIdentityToStore(restored);
  return restored;
}

export function clearE2eeCachesForTests(): void {
  memoryStore.clear();
  derivedAesCache.clear();
  importedPubCache.clear();
}
