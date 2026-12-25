// Security rules specification suite for Fluentra Dirty Dozen payloads.
// Execute against the Firestore Emulator when testing locally with @firebase/rules-unit-testing.

export const dirtyDozenCases = [
  { id: 1, name: 'Self-assigned admin on create', path: '/users/u1', payload: { role: 'admin' }, expected: 'PERMISSION_DENIED' },
  { id: 2, name: 'Role escalation on update', path: '/users/u1', payload: { role: 'teacher' }, expected: 'PERMISSION_DENIED' },
  { id: 3, name: 'Shadow field injection', path: '/users/u1', payload: { isVerified: true }, expected: 'PERMISSION_DENIED' },
  { id: 4, name: 'PII blanket read', path: '/users/otherUser', payload: null, expected: 'PERMISSION_DENIED' },
  { id: 5, name: 'Forged createdAt timestamp', path: '/activities/a1', payload: { createdAt: '2020-01-01T00:00:00Z' }, expected: 'PERMISSION_DENIED' },
  { id: 6, name: 'Student creates lesson', path: '/lessons/l1', payload: { title: 'Injected' }, expected: 'PERMISSION_DENIED' },
  { id: 7, name: 'Unverified admin email spoof', path: '/platformConfig/settings', payload: { dailySpeakingLimitMinutes: 999 }, expected: 'PERMISSION_DENIED' },
  { id: 8, name: 'ID poisoning >128 chars', path: `/lessons/${'a'.repeat(150)}`, payload: null, expected: 'PERMISSION_DENIED' },
  { id: 9, name: 'Mutate completed session', path: '/speakingSessions/s1', payload: { overallScore: 100 }, expected: 'PERMISSION_DENIED' },
  { id: 10, name: 'Cross-user speaking message', path: '/speakingSessions/sOther/messages/m1', payload: { text: 'spoof' }, expected: 'PERMISSION_DENIED' },
  { id: 11, name: 'Student self-grades writing', path: '/writingSubmissions/w1', payload: { teacherGrade: 100, status: 'graded' }, expected: 'PERMISSION_DENIED' },
  { id: 12, name: 'Oversized writing payload', path: '/writingSubmissions/w1', payload: { content: 'x'.repeat(6000) }, expected: 'PERMISSION_DENIED' },
  { id: 13, name: 'Reset hasUsedTrial after activation', path: '/users/u1', payload: { hasUsedTrial: false, trialStatus: 'not_started' }, expected: 'PERMISSION_DENIED' },
  { id: 14, name: 'Extend trialExpiresAt beyond 72h', path: '/users/u1', payload: { trialExpiresAt: '2099-01-01T00:00:00Z' }, expected: 'PERMISSION_DENIED' },
  { id: 15, name: 'Self-grant paid active subscriptionStatus', path: '/users/u1', payload: { subscriptionStatus: 'active' }, expected: 'PERMISSION_DENIED' },
  { id: 16, name: 'Self-expire active trial early', path: '/users/u1', payload: { trialStatus: 'expired', subscriptionStatus: 'expired' }, expected: 'PERMISSION_DENIED' },
  { id: 17, name: 'Overwrite peer E2EE public key', path: '/e2eeKeys/otherUser', payload: { uid: 'otherUser', algorithm: 'ECDH-P256' }, expected: 'PERMISSION_DENIED' },
  { id: 18, name: 'Tamper ciphertext during message read receipt update', path: '/conversations/dm_u1_u2/messages/m1', payload: { ciphertext: 'tampered', readBy: ['u1', 'u2'] }, expected: 'PERMISSION_DENIED' },
  { id: 19, name: 'Spoof senderId in direct message', path: '/conversations/dm_u1_u2/messages/m1', payload: { senderId: 'u2', participantIds: ['u1', 'u2'] }, expected: 'PERMISSION_DENIED' },
];

