export type GoogleAuthStrategy = 'popup' | 'redirect';

export interface GoogleAuthEnvironment {
  userAgent: string;
  isStandalone?: boolean;
  inIframe?: boolean;
  maxTouchPoints?: number;
  storageAvailable?: boolean;
  sameOriginAuthDomain?: boolean;
}

export interface PendingOAuthReturnState {
  returnPath: string;
  returnToWorkspace: boolean;
  ts: number;
}

export const OAUTH_RETURN_STORAGE_KEY = 'fluentra_pending_oauth_return_v1';
export const OAUTH_RETURN_TTL_MS = 10 * 60 * 1000;

const IN_APP_BROWSER_RE =
  /FBAN|FBAV|FB_IAB|Messenger|Instagram|Line\/|MicroMessenger|WhatsApp|Snapchat|Twitter|GSA\/|TikTok|BytedanceWebview|musical_ly|LinkedInApp|Telegram|Reddit|Pinterest|Discord|KAKAOTALK|;\s*wv\)/i;
const ANDROID_UA_RE = /Android/i;
const MOBILE_UA_RE = /Android|webOS|iPhone|iPad|iPod|BlackBerry|IEMobile|Opera Mini/i;

export function isInAppBrowser(env: GoogleAuthEnvironment): boolean {
  return IN_APP_BROWSER_RE.test(env.userAgent || '');
}

/**
 * Builds a one-tap Android Chrome intent URL for users stuck in an embedded in-app WebView
 * (WhatsApp, Instagram, Facebook, TikTok, etc.). Returns null on iOS/desktop or non-HTTPS URLs.
 */
export function buildOpenInExternalBrowserUrl(rawUrl: string, userAgent: string): string | null {
  if (!rawUrl || !userAgent) return null;
  if (!ANDROID_UA_RE.test(userAgent) || !IN_APP_BROWSER_RE.test(userAgent)) {
    return null;
  }
  try {
    const parsed = new URL(rawUrl);
    if (parsed.protocol !== 'https:') return null;
    const hostAndPath = `${parsed.host}${parsed.pathname}${parsed.search}${parsed.hash}`;
    const fallback = encodeURIComponent(parsed.href);
    return `intent://${hostAndPath}#Intent;scheme=https;package=com.android.chrome;S.browser_fallback_url=${fallback};end`;
  } catch {
    return null;
  }
}

export function isMobileOrInAppBrowser(env: GoogleAuthEnvironment): boolean {
  const ua = env.userAgent || '';
  if (MOBILE_UA_RE.test(ua)) return true;
  if (IN_APP_BROWSER_RE.test(ua)) return true;
  if (env.isStandalone) return true;
  // iPadOS Safari reports Macintosh UA with touch points
  if (/Macintosh/i.test(ua) && (env.maxTouchPoints ?? 0) > 1) return true;
  return false;
}

export function isEmbeddedIframeBrowser(): boolean {
  if (typeof window === 'undefined') return false;
  try {
    return window.self !== window.top;
  } catch {
    return true;
  }
}

function canWriteStorage(storage: Storage | undefined): boolean {
  if (!storage) return false;
  const probeKey = '__fluentra_storage_probe__';
  try {
    storage.setItem(probeKey, '1');
    const ok = storage.getItem(probeKey) === '1';
    storage.removeItem(probeKey);
    return ok;
  } catch {
    return false;
  }
}

export function probeBrowserStorage(): { sessionStorageOk: boolean; localStorageOk: boolean } {
  if (typeof window === 'undefined') {
    return { sessionStorageOk: true, localStorageOk: true };
  }
  let sessionStorageOk = false;
  let localStorageOk = false;
  try {
    sessionStorageOk = canWriteStorage(window.sessionStorage);
  } catch {
    sessionStorageOk = false;
  }
  try {
    localStorageOk = canWriteStorage(window.localStorage);
  } catch {
    localStorageOk = false;
  }
  return { sessionStorageOk, localStorageOk };
}

export function isSameOriginAuthDomain(authDomain?: string): boolean {
  if (typeof window === 'undefined' || !authDomain) return false;
  const cleanAuthHost = authDomain.trim().toLowerCase().replace(/^https?:\/\//, '').split('/')[0];
  const currentHost = window.location.hostname.trim().toLowerCase();
  return Boolean(cleanAuthHost && currentHost && cleanAuthHost === currentHost);
}

export function detectGoogleAuthEnvironment(authDomain?: string): GoogleAuthEnvironment {
  if (typeof navigator === 'undefined' || typeof window === 'undefined') {
    return {
      userAgent: '',
      isStandalone: false,
      inIframe: false,
      maxTouchPoints: 0,
      storageAvailable: true,
      sameOriginAuthDomain: false,
    };
  }
  const navWithStandalone = navigator as Navigator & { standalone?: boolean };
  const isStandalone =
    Boolean(navWithStandalone.standalone) ||
    (typeof window.matchMedia === 'function' && window.matchMedia('(display-mode: standalone)').matches);
  const storage = probeBrowserStorage();
  return {
    userAgent: navigator.userAgent || '',
    isStandalone,
    inIframe: isEmbeddedIframeBrowser(),
    maxTouchPoints: navigator.maxTouchPoints || 0,
    storageAvailable: storage.sessionStorageOk,
    sameOriginAuthDomain: isSameOriginAuthDomain(authDomain),
  };
}

export function decideGoogleAuthStrategy(env: GoogleAuthEnvironment): GoogleAuthStrategy {
  // Inside an iframe, accounts.google.com sends X-Frame-Options: DENY so top-level redirect cannot render.
  if (env.inIframe) return 'popup';
  // If browser storage (sessionStorage) is blocked, redirect OAuth cannot preserve its initial state.
  if (env.storageAvailable === false) return 'popup';
  // Standalone PWAs and embedded social in-app WebViews typically block window.opener popups.
  if (env.isStandalone || isInAppBrowser(env)) return 'redirect';
  // When using a first-party proxied authDomain (same origin), redirect avoids third-party storage partitioning on mobile.
  if (env.sameOriginAuthDomain && isMobileOrInAppBrowser(env)) return 'redirect';
  // Desktop browsers and mobile browsers using a cross-origin *.firebaseapp.com authDomain should try popup first;
  // AuthContext falls back to redirect on popup-blocked / unsupported only when sessionStorage is usable.
  return 'popup';
}

export function shouldFallbackToRedirectOnPopupError(
  errorCode: string,
  options: { inIframe: boolean; storageAvailable?: boolean }
): boolean {
  if (options.inIframe) return false;
  if (options.storageAvailable === false) return false;
  return (
    errorCode === 'auth/popup-blocked' ||
    errorCode === 'auth/operation-not-supported-in-this-environment'
  );
}

export function isStorageOrRedirectError(err: unknown): boolean {
  const code = extractFirebaseErrorCode(err);
  const msg = err instanceof Error ? err.message : String(err || '');
  const lower = msg.toLowerCase();
  return (
    code === 'auth/missing-initial-state' ||
    code === 'auth/web-storage-unsupported' ||
    code === 'auth/popup-blocked' ||
    code === 'auth/operation-not-supported-in-this-environment' ||
    lower.includes('missing initial state') ||
    lower.includes('sessionstorage') ||
    lower.includes('temporary google sign-in storage') ||
    lower.includes('browser storage is disabled') ||
    lower.includes('disallowed_useragent') ||
    lower.includes('redirect_uri_mismatch')
  );
}

export function sanitizeOAuthReturnPath(rawPath: string | null | undefined): string {
  if (!rawPath || typeof rawPath !== 'string') return '/';
  const trimmed = rawPath.trim();
  if (!trimmed.startsWith('/') || trimmed.startsWith('//') || trimmed.startsWith('/\\')) {
    return '/';
  }
  return trimmed.slice(0, 512);
}

export interface StorageLike {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
}

export function savePendingOAuthReturn(
  storage: StorageLike | null | undefined,
  returnPath: string,
  nowMs = Date.now()
): void {
  if (!storage) return;
  try {
    const payload: PendingOAuthReturnState = {
      returnPath: sanitizeOAuthReturnPath(returnPath),
      returnToWorkspace: true,
      ts: nowMs,
    };
    storage.setItem(OAUTH_RETURN_STORAGE_KEY, JSON.stringify(payload));
  } catch {
    // Ignore storage quota/partitioning failures cleanly
  }
}

export function consumePendingOAuthReturn(
  storage: StorageLike | null | undefined,
  nowMs = Date.now()
): PendingOAuthReturnState | null {
  if (!storage) return null;
  let raw: string | null = null;
  try {
    raw = storage.getItem(OAUTH_RETURN_STORAGE_KEY);
    if (raw !== null) {
      storage.removeItem(OAUTH_RETURN_STORAGE_KEY);
    }
  } catch {
    return null;
  }
  if (!raw) return null;
  try {
    const parsed = JSON.parse(raw) as Partial<PendingOAuthReturnState>;
    const ts = Number(parsed.ts);
    if (!Number.isFinite(ts) || nowMs - ts > OAUTH_RETURN_TTL_MS || nowMs - ts < -60_000) {
      return null;
    }
    return {
      returnPath: sanitizeOAuthReturnPath(parsed.returnPath),
      returnToWorkspace: parsed.returnToWorkspace !== false,
      ts,
    };
  } catch {
    return null;
  }
}

export function clearPendingOAuthReturn(storage: StorageLike | null | undefined): void {
  if (!storage) return;
  try {
    storage.removeItem(OAUTH_RETURN_STORAGE_KEY);
  } catch {
    // Ignore storage errors
  }
}

export function extractFirebaseErrorCode(err: unknown): string {
  if (err && typeof err === 'object' && 'code' in err) {
    const code = (err as { code?: unknown }).code;
    if (typeof code === 'string' && code.trim()) {
      return code.trim();
    }
  }
  const msg = err instanceof Error ? err.message : String(err || '');
  const match = msg.match(/\b(auth\/[a-z0-9-]+)\b/i);
  return match ? match[1].toLowerCase() : '';
}

export function formatFirebaseAuthError(
  err: unknown,
  context: {
    projectId: string;
    authDomain: string;
    hostname?: string;
  }
): string {
  const code = extractFirebaseErrorCode(err);
  const raw = err instanceof Error ? err.message : String(err || '');
  const lower = raw.toLowerCase();

  if (code === 'auth/unauthorized-domain' || lower.includes('auth/unauthorized-domain')) {
    const host = context.hostname || 'this domain';
    return `Domain "${host}" is not authorized for Firebase project "${context.projectId}" (authDomain: ${context.authDomain}). Add "${host}" under Firebase Console → Authentication → Settings → Authorized domains.`;
  }
  if (code === 'auth/popup-blocked' || lower.includes('auth/popup-blocked')) {
    return 'Sign-in popup was blocked by your browser. Please allow popups for this site and try again.';
  }
  if (code === 'auth/cancelled-popup-request' || lower.includes('auth/cancelled-popup-request')) {
    return 'Another sign-in request replaced this popup. Please wait a moment and try signing in once.';
  }
  if (code === 'auth/popup-closed-by-user' || lower.includes('auth/popup-closed-by-user')) {
    return 'Sign-in window was closed before completing. Please try again to finish signing in.';
  }
  if (code === 'auth/redirect-cancelled-by-user' || lower.includes('auth/redirect-cancelled-by-user')) {
    return 'Google sign-in was cancelled before completing. Click "Continue with Google" to try again.';
  }
  if (code === 'auth/redirect-operation-pending' || lower.includes('auth/redirect-operation-pending')) {
    return 'A Google sign-in redirect is already in progress. Please wait a moment and try again.';
  }
  if (
    code === 'auth/operation-not-supported-in-this-environment' ||
    lower.includes('auth/operation-not-supported-in-this-environment')
  ) {
    return 'Popup sign-in is not supported in this browser window. Try opening Fluentra directly in Chrome or Safari.';
  }
  if (code === 'auth/operation-not-allowed' || lower.includes('auth/operation-not-allowed')) {
    return 'This sign-in provider is not enabled in Firebase Console (Authentication → Sign-in method). Please enable Google and Email/Password.';
  }
  if (
    code === 'auth/invalid-credential' ||
    code === 'auth/wrong-password' ||
    code === 'auth/user-not-found' ||
    lower.includes('auth/invalid-credential') ||
    lower.includes('auth/wrong-password') ||
    lower.includes('auth/user-not-found')
  ) {
    return 'Invalid credentials or expired sign-in session. Please check your details and try again.';
  }
  if (code === 'auth/account-exists-with-different-credential') {
    return 'An account with this email already exists using a different sign-in method.';
  }
  if (code === 'auth/email-already-in-use' || lower.includes('auth/email-already-in-use')) {
    return 'An account already exists with this email. Try signing in instead.';
  }
  if (code === 'auth/weak-password' || lower.includes('auth/weak-password')) {
    return 'Password should be at least 8 characters and include letters and numbers.';
  }
  if (code === 'auth/invalid-verification-code' || lower.includes('auth/invalid-verification-code')) {
    return 'That 6-digit verification code is incorrect. Please check your authenticator app.';
  }
  if (code === 'auth/too-many-requests' || lower.includes('auth/too-many-requests')) {
    return 'Too many attempts. Please wait a minute and try again.';
  }
  if (code === 'auth/user-disabled') {
    return 'This account has been disabled. Please contact support for assistance.';
  }
  if (
    code === 'auth/missing-initial-state' ||
    lower.includes('auth/missing-initial-state') ||
    lower.includes('missing initial state') ||
    lower.includes('sessionstorage')
  ) {
    return 'Your browser blocked temporary Google sign-in storage while switching accounts. Open Fluentra directly in Chrome or Safari (outside in-app browsers), allow site cookies/storage, or use Email & Password below.';
  }
  if (code === 'auth/web-storage-unsupported' || lower.includes('auth/web-storage-unsupported')) {
    return 'Browser storage is disabled or blocked (such as strict Private/Incognito mode). Enable cookies/storage for this site or use a standard browser window to sign in.';
  }
  if (lower.includes('disallowed_useragent')) {
    return 'Google blocks sign-in inside in-app browsers. Tap "Open in Chrome" (or copy the link into Chrome/Safari), or use Email & Password below.';
  }
  if (lower.includes('redirect_uri_mismatch')) {
    return 'Google Sign-In redirect settings are still updating for this domain. Try again in a moment, open Fluentra in Chrome/Safari, or use Email & Password below.';
  }
  if (code === 'auth/network-request-failed' || lower.includes('auth/network-request-failed')) {
    return 'Network error during sign-in. Please check your internet connection and try again.';
  }

  return 'Unable to complete sign-in right now. Please check your details and try again.';
}
