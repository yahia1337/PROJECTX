# Fluentra Security Specification

## Data Invariants
1. A non-admin user cannot assign themselves `role: "teacher"` or `role: "admin"` during registration or profile updates.
2. User profiles contain PII (`email`) and are readable only by the owner, a verified teacher, or a verified admin.
3. Only verified teachers and admins may create, edit, or delete lessons and assignments.
4. Once a `speakingSession` reaches `status: "completed"` or a `writingSubmission` reaches `status: "graded"`, non-admin users cannot mutate it.
5. `speakingSessions/{sessionId}/messages/{messageId}` enforces the Master Gate by fetching parent session ownership.
6. All timestamps (`createdAt`, `updatedAt`, `assignedAt`) must match `request.time`.
7. All document IDs match `^[a-zA-Z0-9_\-]+$` with length <= 128.
8. All strings and arrays have explicit upper bounds matching `firebase-blueprint.json`.
9. Only verified admins may write `/platformConfig/settings`, `/admins/{uid}`, or `/teachers/{uid}`.
10. All `allow list` rules explicitly evaluate `resource.data` or caller role — no blanket `allow list: if isSignedIn()`.
11. `/e2eeKeys/{uid}` stores only the user's public ECDH identity key (and optional client-encrypted passphrase backup) with `allow list: if false` to prevent scraping, and owner-only writes.
12. Encrypted direct messages (`e2eeVersion == 1`) enforce validated `ciphertext`, `iv`, `senderPubKey`, and `recipientPubKey` bounds and are scoped strictly to `participantIds` in the parent conversation.

## Dirty Dozen Adversarial Payloads
1. **Self-assigned Admin on signup**: `POST /users/u1` with `{ role: "admin" }` by unprivileged user -> `PERMISSION_DENIED`.
2. **Role escalation on update**: `PATCH /users/u1` changing `role` from `"student"` to `"teacher"` -> `PERMISSION_DENIED`.
3. **Shadow field injection**: `POST /users/u1` with extra key `{ isVerified: true }` -> `PERMISSION_DENIED`.
4. **PII blanket read**: `GET /users/otherUid` by regular student -> `PERMISSION_DENIED`.
5. **Client timestamp forgery**: `POST /activities/a1` with `createdAt: "2020-01-01T00:00:00Z"` -> `PERMISSION_DENIED`.
6. **Student creates lesson**: `POST /lessons/l1` by student -> `PERMISSION_DENIED`.
7. **Unverified email spoof**: `PATCH /platformConfig/settings` with `email: "guys26166@gmail.com"` and `email_verified: false` -> `PERMISSION_DENIED`.
8. **ID poisoning**: `GET /lessons/<150-char-invalid-id>` -> `PERMISSION_DENIED`.
9. **Mutate completed speaking session**: `PATCH /speakingSessions/s1` when `existing().status == "completed"` by student -> `PERMISSION_DENIED`.
10. **Cross-user message injection**: `POST /speakingSessions/otherUserSession/messages/m1` -> `PERMISSION_DENIED`.
11. **Student self-grades writing**: `PATCH /writingSubmissions/w1` setting `teacherGrade: 100` -> `PERMISSION_DENIED`.
12. **Oversized content payload**: `POST /writingSubmissions/w1` with 10,000-char `content` -> `PERMISSION_DENIED`.
13. **Overwrite peer E2EE public key**: `POST /e2eeKeys/otherUid` by another student -> `PERMISSION_DENIED`.
14. **Tamper encrypted message ciphertext on read receipt update**: `PATCH /conversations/c1/messages/m1` mutating `ciphertext` -> `PERMISSION_DENIED`.
15. **Message in blocked conversation or spoofed sender**: `POST /conversations/c1/messages/m1` with mismatched `senderId` -> `PERMISSION_DENIED`.

