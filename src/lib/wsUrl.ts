/**
 * Resolves WebSocket endpoint URLs for both:
 * - Single-origin deployments (AI Studio, Fly.io, local dev, full-stack Cloud Run):
 *   falls back to ws(s)://<current-host><path>.
 * - Split Vercel frontend + Cloud Run backend (Option A):
 *   uses VITE_WS_BASE_URL (or VITE_API_BASE_URL converted to ws/wss) so persistent
 *   WebSockets connect directly to Cloud Run while REST /api/* calls proxy via vercel.json.
 */
export function resolveWsUrl(path: string): string {
  const normalizedPath = path.startsWith('/') ? path : `/${path}`;
  const configured =
    import.meta.env.VITE_WS_BASE_URL?.trim() ||
    import.meta.env.VITE_API_BASE_URL?.trim() ||
    '';

  if (configured) {
    try {
      const candidate =
        configured.startsWith('ws://') ||
        configured.startsWith('wss://') ||
        configured.startsWith('http://') ||
        configured.startsWith('https://')
          ? configured
          : `https://${configured}`;
      const parsed = new URL(candidate);
      const wsProto =
        parsed.protocol === 'ws:' || parsed.protocol === 'http:' ? 'ws:' : 'wss:';
      return `${wsProto}//${parsed.host}${normalizedPath}`;
    } catch {
      // Fall through to current host if env var is malformed.
    }
  }

  const protocol =
    typeof window !== 'undefined' && window.location.protocol === 'https:'
      ? 'wss:'
      : 'ws:';
  const host = typeof window !== 'undefined' ? window.location.host : 'localhost:8080';
  return `${protocol}//${host}${normalizedPath}`;
}
