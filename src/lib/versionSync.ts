declare const __FLUENTRA_BUILD_ID__: string | undefined;

const SYNC_RELOAD_AT_KEY = 'fluentra_sync_reload_at';
const CHUNK_RELOAD_KEY = 'fluentra_chunk_reload_at';
const DEV_BOOT_SESSION_KEY = 'fluentra_dev_boot_id';
const MIN_CHECK_INTERVAL_MS = 5_000;
const RELOAD_COOLDOWN_MS = 8_000;
const HEARTBEAT_POLL_MS = 20_000;

let listenersInstalled = false;
let checkInFlight = false;
let lastCheckedAt = 0;
let devBaselineBootId: string | null = null;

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

async function preEvictBrowserHtmlCache(targetUrl: string): Promise<void> {
  try {
    const controller = typeof AbortController !== 'undefined' ? new AbortController() : null;
    const timer = controller ? window.setTimeout(() => controller.abort(), 1_500) : null;
    await fetch(targetUrl, {
      method: 'GET',
      cache: 'reload',
      credentials: 'same-origin',
      headers: {
        Accept: 'text/html',
        'Cache-Control': 'no-cache, no-store',
        Pragma: 'no-cache',
      },
      ...(controller ? { signal: controller.signal } : {}),
    }).catch(() => null);
    if (timer !== null) window.clearTimeout(timer);
  } catch {
    // Proceed cleanly to location replace
  }
}

export async function performCacheBustReload(_targetBuildId = 'asset-refresh'): Promise<boolean> {
  if (typeof window === 'undefined') return false;
  if (typeof navigator !== 'undefined' && navigator.onLine === false) return false;
  if (hasPendingOAuthCallbackParams()) return false;

  try {
    const now = Date.now();
    const lastAt = Number(window.sessionStorage.getItem(SYNC_RELOAD_AT_KEY) || 0);
    if (Number.isFinite(lastAt) && now - lastAt < RELOAD_COOLDOWN_MS) {
      return false;
    }
    window.sessionStorage.setItem(SYNC_RELOAD_AT_KEY, String(now));
    window.sessionStorage.setItem(CHUNK_RELOAD_KEY, String(now));
  } catch {
    // Proceed cleanly if storage is blocked
  }

  const nextUrl = buildCacheBustedUrl();
  await clearLegacyServiceWorkersAndCaches();
  await preEvictBrowserHtmlCache(nextUrl);
  window.location.replace(nextUrl);
  return true;
}

export async function checkForNewBuild(force = false): Promise<void> {
  if (typeof window === 'undefined') return;
  if (typeof navigator !== 'undefined' && navigator.onLine === false) return;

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
    if (!serverBuild || serverBuild === 'unknown') return;

    if (!import.meta.env.PROD) {
      // Dev mode: track server boot ID so restarting the dev server auto-refreshes mobile preview tabs
      if (!devBaselineBootId) {
        let storedBoot: string | null = null;
        try {
          storedBoot = window.sessionStorage.getItem(DEV_BOOT_SESSION_KEY);
          window.sessionStorage.setItem(DEV_BOOT_SESSION_KEY, serverBuild);
        } catch {
          // Ignore storage restrictions
        }
        devBaselineBootId = serverBuild;
        if (storedBoot && storedBoot !== serverBuild) {
          await performCacheBustReload(serverBuild);
        }
        return;
      }
      if (serverBuild !== devBaselineBootId) {
        try {
          window.sessionStorage.setItem(DEV_BOOT_SESSION_KEY, serverBuild);
        } catch {
          // Ignore
        }
        await performCacheBustReload(serverBuild);
      }
      return;
    }

    const clientBuild = getClientBuildId();
    if (!clientBuild || clientBuild === 'dev') return;
    if (serverBuild !== clientBuild) {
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
        if (src.includes('/assets/') || src.includes('/src/')) {
          void performCacheBustReload('asset-load-error');
        }
      }
    },
    true
  );

  // Critical for iOS Safari & Chrome iOS when resuming or switching back to an open tab
  window.addEventListener('pageshow', (ev) => {
    void clearLegacyServiceWorkersAndCaches();
    void checkForNewBuild(ev.persisted);
  });

  window.addEventListener('focus', () => {
    void checkForNewBuild(false);
  });

  window.addEventListener('online', () => {
    void checkForNewBuild(true);
  });

  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible') {
      void checkForNewBuild(false);
    }
  });

  // Periodic background poll while tab is visible so mobile stays synced without manual hard refresh
  window.setInterval(() => {
    if (document.visibilityState === 'visible') {
      void checkForNewBuild(false);
    }
  }, HEARTBEAT_POLL_MS);

  // Initial check shortly after mount so cached HTML immediately upgrades to the latest deploy
  window.setTimeout(() => {
    void checkForNewBuild(true);
  }, 500);
}
