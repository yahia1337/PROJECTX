# Security Summary

**Reviewed Files**: 22 core app, server, config, and Firestore rule files (`server.ts`, `server/connect/*`, `server/callCenterService.ts`, `server/fluentraxService.ts`, `server/trial/trialService.ts`, `firestore.rules`, `index.html`, `package.json`, `vite.config.ts`, `Dockerfile`, `fly.toml`, `vercel.json`, `src/lib/*`, `src/components/connect/ConnectMessagesView.tsx`, `src/components/meet/MeetRouterView.tsx`, `src/components/callcenter/CallCenterTerminal.tsx`, `src/components/SubscriptionPage.tsx`, `src/components/AuthModal.tsx`, `src/components/SpeakingCoach.tsx`).
**Issues Resolved**: 8 code issues fixed across both deep-scan passes; 2 external deployment config items flagged for follow-up.

### Issues Resolved
| Area | File | Line | What Was Happening | Impact | Status | How It Was Fixed |
|---|---|---|---|---|---|---|
| API Fallback Handling | `server.ts` | 6735 | Unknown `/api/*` paths fell through to the SPA HTML fallback and returned `200 OK` HTML instead of JSON `404`. | Medium | Fixed | Added `app.all('/api/*', ...)` JSON `404` handlers before Vite middleware (dev) and static/SPA fallback (prod), plus a `/api/` check inside `app.get('*')`. |
| Attachment Preview & Memory Safety | `src/components/connect/ConnectMessagesView.tsx` | 65 | Decrypted chat attachment blobs trusted raw `mimeType` (allowing unsafe types like `text/html` or `image/svg+xml`), `useEffect` cleanup captured a stale object URL, and non-image downloads nested an `<a>` inside a `<button>`. | High | Fixed | Added strict MIME allowlists for raster image previews and safe downloads (defaulting unknown types to `application/octet-stream`), tracked/revoked blob URLs via `loadedUrlRef`, and separated the loaded `<a>` link from the unloaded `<button>`. |
| Avatar URL Validation | `src/components/meet/MeetRouterView.tsx` | 727 | `meeting.hostAvatarUrl` was placed directly into `<img src>` without URL scheme filtering. | Medium | Fixed | Wrapped `meeting.hostAvatarUrl` with `safeExternalUrl(..., '')` so only `https://` or single-slash relative paths render; invalid URLs fall back to initials. |
| Call Center Fail-Closed Auth Guard | `server/callCenterService.ts` | 751 | `/api/call-center/abandon-call` fell back to `'unknown'` instead of returning `401` if `req.authUser?.uid` were absent. | Low | Fixed | Added an explicit `if (!uid)` `401` return and removed the `'unknown'` fallback. |
| Duplicate Live Timer Prevention | `src/components/SpeakingCoach.tsx` | 1045 | Starting a live timer interval did not clear any previously active `timerRef.current`. | Low | Fixed | Cleared any existing `timerRef.current` before starting a new `setInterval`. |
| Resilient JSON Parsing | `src/components/callcenter/CallCenterTerminal.tsx`, `src/components/WritingLab.tsx`, `src/components/TeacherDashboard.tsx`, `src/components/PhonemePronunciationCoach.tsx`, `src/components/ielts/IeltsSpeakingLab.tsx`, `src/components/ielts/IeltsWritingLab.tsx`, `src/components/ielts/mock/MockWritingRunner.tsx` | — | Several API handlers called `res.json()` before checking `res.ok`, throwing a `SyntaxError` on non-JSON proxy errors. | Low | Fixed | Switched all listed handlers to `res.json().catch(() => ({}))` so unexpected error bodies show clean fallback messages. |
| Missing Favicon | `index.html` | 12 | No `<link rel="icon">` was defined, causing browser `/favicon.ico` requests to miss. | Low | Fixed | Added an inline SVG data-URI favicon matching Fluentra branding. |
| Deployment Config Placeholder | `vercel.json` | 5 | Contains literal placeholder `https://YOUR_CLOUD_RUN_URL/api/:path*`. | Medium | Needs Follow-Up | Replace with the real backend URL before deploying to Vercel (not needed when publishing directly from AI Studio / Cloud Run). |
| Dev Dependency Audit Warnings | `package.json` | 22 | `bun audit` flagged 3 moderate advisories in transitive `minimatch` / `@isaacs/nonrecursive-glob-match` pulled in by `eslint` and `@firebase/eslint-plugin-security-rules`. | Low | Needs Follow-Up | Lint-only tooling; keep `eslint` out of runtime usage or upgrade once upstream publishes patched releases. |

### Safeguards Verified
| Area | File | How It's Protected |
|---|---|---|
| API Keys & Secrets | `server.ts`, `server/connect/connectRoutes.ts`, `.env.example` | `GEMINI_API_KEY`, Stripe secrets, and LiveKit secrets stay server-side in `process.env`; zero private keys appear in `src/` or `vite.config.ts`. |
| Authentication & Role Checks | `server.ts`, `server/callCenterService.ts`, `server/fluentraxService.ts` | Protected AI, Call Center, Connect, and Admin endpoints enforce verified Firebase ID tokens (`401`/`403` when missing or unauthorized). |
| Webhook Verification | `server/trial/trialService.ts`, `server/connect/connectRoutes.ts` | Stripe and LiveKit webhooks fail closed (`503`) when secrets are unset and verify signed raw bodies before processing. |
| Database Rules | `firestore.rules` | Global default-deny rule active; strict owner/teacher/admin scoping, monotonic progress bounds, and zero ESLint security-rule errors. |
| HTTP Security Headers | `server.ts` | Sets HSTS, `X-Content-Type-Options: nosniff`, `Referrer-Policy`, `Permissions-Policy`, `Cross-Origin-Opener-Policy: same-origin-allow-popups`, and production CSP. |
| Payment & External Links | `src/components/SubscriptionPage.tsx`, `src/lib/sanitize.ts` | Stripe Checkout and Customer Portal URLs are verified to start with `https://` via `safeExternalUrl`. |
| Test Suites | `tests/*.ts` | `npm run security:gate` passes TypeScript checks, Firestore rules ESLint, 13/13 security tests, 19/19 trial tests, and 7/7 feature tests; 11/11 meeting-link tests also pass. |

## PoC Verification

### 1. Unknown `/api/*` Route Returning HTML `200 OK`
#### Summary
| Field | Value |
|---|---|
| Issue Type | Improper API Fallback Response |
| Impact | Medium |
| Affected File | `server.ts:6735` |
| Test Scenario | `GET /api/nonexistent-route` and `POST /api/nonexistent-route` against the live server |

#### How It Was Fixed
Added `app.all('/api/*', ...)` returning `404` JSON before Vite middleware in dev and before static/SPA fallback in prod, plus an explicit `reqPath.startsWith('/api/')` guard inside `app.get('*')`.

#### Step-by-Step Trace
| Step | What Happens in the Code | Outcome |
|---|---|---|
| 1 | Request for `/api/nonexistent-route` passes registered `/api/*` handlers | No route matches |
| 2 | Reaches `app.all('/api/*', ...)` guard in `server.ts:6735` (dev) / `server.ts:6762` (prod) | Sets `no-store` headers and sends HTTP `404` |
| 3 | Response body returned as `{ "error": "API endpoint not found." }` | **Handled Safely** |

#### Conclusion
**Fix Verified** - Unknown API paths now return a structured `404` JSON error instead of serving `index.html`.

### 2. Unsafe MIME Type & Stale Object URL in Encrypted Attachment Preview
#### Summary
| Field | Value |
|---|---|
| Issue Type | Untrusted Blob MIME Handling & Resource Leak |
| Impact | High |
| Affected File | `src/components/connect/ConnectMessagesView.tsx:65` |
| Test Scenario | Peer sends an encrypted attachment claiming `mimeType: "image/svg+xml"` or `"text/html"` |

#### How It Was Fixed
Introduced `SAFE_RASTER_IMAGE_MIMES` and `SAFE_DOWNLOAD_MIMES` allowlists so non-raster files never auto-preview as images and unknown MIME types downgrade to `application/octet-stream`, while storing object URLs in `loadedUrlRef` so cleanup always revokes them.

#### Step-by-Step Trace
| Step | What Happens in the Code | Outcome |
|---|---|---|
| 1 | Message arrives with `attachmentMime: "image/svg+xml"` | `canPreviewImage` evaluates `false` |
| 2 | User clicks download button; `normalizeAttachmentMime` runs | Returns `'application/octet-stream'` |
| 3 | Standalone `<a download>` renders when decrypted; unmount revokes `loadedUrlRef.current` | **Handled Safely** |

#### Conclusion
**Fix Verified** - Untrusted attachment types cannot render executable content inline, object URLs are properly revoked, and HTML button/anchor nesting is clean.

### 3. Unsanitized Host Avatar URL on Meeting Join Screen
#### Summary
| Field | Value |
|---|---|
| Issue Type | Unsafe Dynamic Image URL |
| Impact | Medium |
| Affected File | `src/components/meet/MeetRouterView.tsx:727` |
| Test Scenario | Meeting metadata returns `hostAvatarUrl: "javascript:alert(1)"` or `"data:image/svg+xml,..."` |

#### How It Was Fixed
Filtered `meeting.hostAvatarUrl` through `safeExternalUrl(..., '')` so only `https://` or single-slash relative paths are passed to `<img src>`.

#### Step-by-Step Trace
| Step | What Happens in the Code | Outcome |
|---|---|---|
| 1 | Meeting payload carries non-`https:` `hostAvatarUrl` | Enters JSX condition |
| 2 | `safeExternalUrl(meeting.hostAvatarUrl, '')` rejects invalid scheme | Returns `''` |
| 3 | Renders initials fallback badge instead of `<img>` | **Handled Safely** |

#### Conclusion
**Fix Verified** - Meeting join cards only render valid `https://` or relative avatar URLs.
