declare const __FLUENTRA_BUILD_ID__: string | undefined;

const SYNC_RELOAD_AT_KEY = 'fluentra_sync_reload_at';
const SYNC_RELOAD_TARGET_KEY = 'fluentra_sync_target_build';
const CHUNK_RELOAD_KEY = 'fluentra_chunk_reload_at';
const MIN_CHECK_INTERVAL_MS = 45_000;
const RELOAD_COOLDOWN_MS = 30_000;

let listenersInstalled = false;
let checkInFlight = false;
let lastCheckedAt = 0;

export function getClientBuildId(): string {
  if (typeof __FLUENTRA_BUILD_ID__ === 'string' && __FLUENTRA_BUILD_ID__.trim()) {
    return __FLUENTRA_BUILD_ID__.trim();
  }
  if (typeof document !== 'undefined') {
    const meta = document.querySelector('meta[name="fluentra-build"]');
    const content = meta?.getAttribute('content')?.trim();
    if (content) return content;
  }
  return 'dev';
}

export async function clearLegacyServiceWorkersAndCaches(): Promise<void> {
  if (typeof window === 'undefined') return;
  try {
    if ('serviceWorker' in navigator && typeof navigator.serviceWorker.getRegistrations === 'function') {
      const regs = await navigator.serviceWorker.getRegistrations();
      await Promise.all(regs.map((r) => r.unregister().catch(() => false)));
    }
  } catch {
    // Ignore restricted/unsupported serviceWorker access
  }
  try {
    if ('caches' in window && typeof window.caches?.keys === 'function') {
      const keys = await window.caches.keys();
      await Promise.all(keys.map((k) => window.caches.delete(k).catch(() => false)));
    }
  } catch {
    // Ignore CacheStorage access issues
  }
}

export function buildCacheBustedUrl(): string {
  try {
    const url = new URL(window.location.href);
    url.searchParams.set('_r', String(Date.now()));
    return url.toString();
  } catch {
    const cleanSearch = window.location.search.replace(/([?&])_r=\d+/g, '').replace(/[?&]$/, '');
    const sep = cleanSearch ? '&' : '?';
    return `${window.location.pathname}${cleanSearch}${sep}_r=${Date.now()}${window.location.hash}`;
  }
}

export function stripCacheBustQueryParam(): void {
  if (typeof window === 'undefined' || !window.history?.replaceState) return;
  try {
    const url = new URL(window.location.href);
    if (!url.searchParams.has('_r')) return;
    url.searchParams.delete('_r');
    const cleanSearch = url.searchParams.toString();
    const nextUrl = `${url.pathname}${cleanSearch ? `?${cleanSearch}` : ''}${url.hash}`;
    window.history.replaceState(null, '', nextUrl);
  } catch {
    // Ignore malformed URLs
  }
}

function hasPendingOAuthCallbackParams(): boolean {
  try {
    const params = new URLSearchParams(window.location.search);
    return params.has('code') || params.has('state') || params.has('error');
  } catch {
    return false;
  }
}

export async function performCacheBustReload(targetBuildId = 'asset-refresh'): Promise<boolean> {
  if (typeof window === 'undefined') return false;
  if (typeof navigator !== 'undefined' && navigator.onLine === false) return false;
  if (hasPendingOAuthCallbackParams()) return false;

  try {
    const now = Date.now();
    const lastAt = Number(window.sessionStorage.getItem(SYNC_RELOAD_AT_KEY) || 0);
    const lastTarget = window.sessionStorage.getItem(SYNC_RELOAD_TARGET_KEY) || '';
    if (Number.isFinite(lastAt) && now - lastAt < RELOAD_COOLDOWN_MS) {
      return false;
    }
    if (targetBuildId && targetBuildId !== 'asset-refresh' && lastTarget === targetBuildId && now - lastAt < 120_000) {
      return false;
    }
    window.sessionStorage.setItem(SYNC_RELOAD_AT_KEY, String(now));
    window.sessionStorage.setItem(SYNC_RELOAD_TARGET_KEY, targetBuildId);
    window.sessionStorage.setItem(CHUNK_RELOAD_KEY, String(now));
  } catch {
    // Proceed cleanly if storage is blocked
  }

  await clearLegacyServiceWorkersAndCaches();
  window.location.replace(buildCacheBustedUrl());
  return true;
}

export async function checkForNewBuild(force = false): Promise<void> {
  if (typeof window === 'undefined') return;
  if (!import.meta.env.PROD) return;
  if (typeof navigator !== 'undefined' && navigator.onLine === false) return;

  const clientBuild = getClientBuildId();
  if (!clientBuild || clientBuild === 'dev') return;

  const now = Date.now();
  if (checkInFlight) return;
  if (!force && now - lastCheckedAt < MIN_CHECK_INTERVAL_MS) return;

  checkInFlight = true;
  lastCheckedAt = now;
  try {
    const res = await fetch(`/api/build-version?t=${now}`, {
      method: 'GET',
      cache: 'no-store',
      headers: {
        'Cache-Control': 'no-cache, no-store',
        Pragma: 'no-cache',
      },
    });
    if (!res.ok) return;
    const data = (await res.json().catch(() => null)) as { buildId?: unknown } | null;
    const serverBuild = typeof data?.buildId === 'string' ? data.buildId.trim() : '';
    if (serverBuild && serverBuild !== 'dev' && serverBuild !== 'unknown' && serverBuild !== clientBuild) {
      await performCacheBustReload(serverBuild);
    }
  } catch {
    // Network blip or offline; try again next focus/resume
  } finally {
    checkInFlight = false;
  }
}

export function initMobileSyncListeners(): void {
  if (typeof window === 'undefined' || listenersInstalled) return;
  listenersInstalled = true;

  stripCacheBustQueryParam();
  void clearLegacyServiceWorkersAndCaches();

  // Recover automatically when an older cached tab requests a purged Vite split chunk
  window.addEventListener('vite:preloadError', (ev) => {
    ev.preventDefault();
    void performCacheBustReload('vite-preload-error');
  });

  // Catch runtime failed <link rel="stylesheet"> / lazy <script> loads
  window.addEventListener(
    'error',
    (ev) => {
      const target = ev.target as HTMLElement | null;
      if (!target) return;
      if (target.tagName === 'SCRIPT' || (target.tagName === 'LINK' && (target as HTMLLinkElement).rel === 'stylesheet')) {
        const src = (target as HTMLScriptElement).src || (target as HTMLLinkElement).href || '';
        if (src.includes('/assets/')) {
          void performCacheBustReload('asset-load-error');
        }
      }
    },
    true
  );

  // Critical for iOS Safari / iOS Chrome bfcache restoration when resuming an open tab after deploy
  window.addEventListener('pageshow', (ev) => {
    if (ev.persisted) {
      void clearLegacyServiceWorkersAndCaches();
      void checkForNewBuild(true);
    }
  });

  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible') {
      void checkForNewBuild(false);
    }
  });

  // Initial check shortly after mount so cached HTML immediately upgrades to the latest deploy
  window.setTimeout(() => {
    void checkForNewBuild(true);
  }, 800);
}
