import { auth } from './firebase';

const MUTATING_METHODS = new Set(['POST', 'PUT', 'PATCH', 'DELETE']);

// Anti-CSRF token is stored strictly in JS memory (never in localStorage or sessionStorage).
let memoryCsrfToken: string | null = null;
let memoryCsrfExpiresAt = 0;
let inflightCsrfPromise: Promise<string | null> | null = null;

function isSameOriginTarget(input: RequestInfo | URL): boolean {
  if (typeof window === 'undefined') return true;
  try {
    const raw =
      typeof input === 'string'
        ? input
        : input instanceof URL
          ? input.toString()
          : input.url;
    if (raw.startsWith('/') && !raw.startsWith('//')) return true;
    const parsed = new URL(raw, window.location.origin);
    return parsed.origin === window.location.origin;
  } catch {
    return false;
  }
}

function createTimeoutSignal(timeoutMs: number): { signal: AbortSignal; cleanup: () => void } {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  return {
    signal: controller.signal,
    cleanup: () => clearTimeout(timer),
  };
}

async function fetchCsrfToken(forceRefresh = false): Promise<string | null> {
  const now = Date.now();
  if (!forceRefresh && memoryCsrfToken && now < memoryCsrfExpiresAt - 60_000) {
    return memoryCsrfToken;
  }
  if (inflightCsrfPromise && !forceRefresh) {
    return inflightCsrfPromise;
  }

  inflightCsrfPromise = (async () => {
    const timeout = createTimeoutSignal(8_000);
    try {
      const res = await fetch('/api/csrf-token', {
        method: 'GET',
        credentials: 'same-origin',
        cache: 'no-store',
        headers: { 'X-Requested-With': 'Fluentra' },
        signal: timeout.signal,
      });
      if (!res.ok) return null;
      const data = (await res.json().catch(() => ({}))) as { token?: unknown; expiresInMs?: unknown };
      if (typeof data.token === 'string' && data.token.length > 20) {
        memoryCsrfToken = data.token;
        const ttl = typeof data.expiresInMs === 'number' ? data.expiresInMs : 2 * 60 * 60 * 1000;
        memoryCsrfExpiresAt = Date.now() + ttl;
        return memoryCsrfToken;
      }
      return null;
    } catch {
      return null;
    } finally {
      timeout.cleanup();
      inflightCsrfPromise = null;
    }
  })();

  return inflightCsrfPromise;
}

export function clearCsrfToken(): void {
  memoryCsrfToken = null;
  memoryCsrfExpiresAt = 0;
}

export async function authFetch(input: RequestInfo | URL, init: RequestInit = {}): Promise<Response> {
  const sameOrigin = isSameOriginTarget(input);
  const method = (init.method || 'GET').toUpperCase();
  const headers = new Headers(init.headers);

  if (!headers.has('Content-Type') && init.body && typeof init.body === 'string') {
    headers.set('Content-Type', 'application/json');
  }

  if (sameOrigin) {
    if (!headers.has('X-Requested-With')) {
      headers.set('X-Requested-With', 'Fluentra');
    }

    const currentUser = auth.currentUser;
    if (currentUser) {
      try {
        const token = await currentUser.getIdToken();
        if (token) {
          headers.set('Authorization', `Bearer ${token}`);
        }
      } catch {
        // Proceed without token; server will enforce auth rules cleanly.
      }
    }

    if (MUTATING_METHODS.has(method)) {
      const csrf = await fetchCsrfToken();
      if (csrf) {
        headers.set('X-CSRF-Token', csrf);
      }
    }
  }

  let response = await fetch(input, {
    ...init,
    headers,
    credentials: sameOrigin ? 'same-origin' : 'omit',
    cache: 'no-store',
  });

  // Transparently refresh a stale Firebase ID token once on 401 (prevents idle-tab session timeout errors)
  if (sameOrigin && response.status === 401 && auth.currentUser && !init.signal?.aborted) {
    try {
      const refreshedToken = await auth.currentUser.getIdToken(true);
      const prevToken = headers.get('Authorization')?.replace(/^Bearer\s+/i, '');
      if (refreshedToken && refreshedToken !== prevToken) {
        headers.set('Authorization', `Bearer ${refreshedToken}`);
        response = await fetch(input, {
          ...init,
          headers,
          credentials: 'same-origin',
          cache: 'no-store',
        });
      }
    } catch {
      // Return original 401 response
    }
  }

  // Handle server-authoritative trial expiration immediately in the UI
  if (sameOrigin && response.status === 403 && typeof window !== 'undefined') {
    const expClone = response.clone();
    try {
      const errData = (await expClone.json()) as { code?: string };
      if (errData?.code === 'TRIAL_EXPIRED') {
        window.dispatchEvent(new CustomEvent('fluentra:trial-expired'));
      }
    } catch {
      // ignore non-JSON 403
    }
  }

  // Transparently refresh and retry once if the server rotated its CSRF signing key (e.g., restart)
  if (sameOrigin && MUTATING_METHODS.has(method) && response.status === 403) {
    const cloned = response.clone();
    try {
      const errData = (await cloned.json()) as { code?: string };
      if (errData?.code === 'CSRF_TOKEN_INVALID') {
        const fresh = await fetchCsrfToken(true);
        if (fresh) {
          headers.set('X-CSRF-Token', fresh);
          return fetch(input, {
            ...init,
            headers,
            credentials: 'same-origin',
            cache: 'no-store',
          });
        }
      }
    } catch {
      // Return original 403 response
    }
  }

  // Automatically retry once on transient server/proxy saturation (502/503/504 on safe GET/HEAD, or explicit AI_QUEUE_BUSY before execution)
  if (
    sameOrigin &&
    (response.status === 503 || response.status === 502 || response.status === 504) &&
    !init.signal?.aborted
  ) {
    let shouldRetry = method === 'GET' || method === 'HEAD';
    if (!shouldRetry && response.status === 503) {
      try {
        const errData = (await response.clone().json()) as { code?: string };
        shouldRetry = errData?.code === 'AI_QUEUE_BUSY' || errData?.code === 'SERVER_BUSY';
      } catch {
        shouldRetry = false;
      }
    }
    if (shouldRetry) {
      const retryAfterHeader = Number(response.headers.get('Retry-After'));
      const waitMs = Number.isFinite(retryAfterHeader) && retryAfterHeader > 0 && retryAfterHeader <= 4
        ? retryAfterHeader * 600 + Math.random() * 400
        : 700 + Math.random() * 450;
      await new Promise<void>((resolve) => {
        const onAbort = () => {
          clearTimeout(timer);
          resolve();
        };
        const timer = setTimeout(() => {
          init.signal?.removeEventListener('abort', onAbort);
          resolve();
        }, waitMs);
        init.signal?.addEventListener('abort', onAbort, { once: true });
      });
      if (!init.signal?.aborted) {
        return fetch(input, {
          ...init,
          headers,
          credentials: sameOrigin ? 'same-origin' : 'omit',
          cache: 'no-store',
        });
      }
    }
  }

  return response;
}

export async function getCurrentIdToken(): Promise<string | null> {
  const currentUser = auth.currentUser;
  if (!currentUser) return null;
  try {
    return await currentUser.getIdToken();
  } catch {
    return null;
  }
}
