const USERNAME_RE = /^[a-zA-Z0-9_]{3,24}$/;

export function canonicalPairIds(uidA: string, uidB: string): [string, string] {
  return uidA < uidB ? [uidA, uidB] : [uidB, uidA];
}

export function directConversationId(uidA: string, uidB: string): string {
  const [minUid, maxUid] = canonicalPairIds(uidA, uidB);
  return `dm_${minUid}_${maxUid}`;
}

export function friendshipDocId(uidA: string, uidB: string): string {
  const [minUid, maxUid] = canonicalPairIds(uidA, uidB);
  return `${minUid}_${maxUid}`;
}

export function formatDefaultUsername(displayName: string, uid: string): string {
  const base = displayName
    .toLowerCase()
    .replace(/[^a-z0-9_]/g, '_')
    .replace(/_+/g, '_')
    .replace(/^_+|_+$/g, '')
    .slice(0, 14);
  const stem = base.length >= 3 ? base : 'learner';
  const suffix = uid.replace(/[^a-zA-Z0-9]/g, '').toLowerCase().slice(0, 5) || 'fl100';
  return `${stem}_${suffix}`.slice(0, 24);
}

export function isValidUsernameFormat(raw: string): boolean {
  return USERNAME_RE.test(raw.trim());
}
