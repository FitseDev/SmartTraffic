const rawApiBase = (import.meta.env.VITE_API_BASE || '').trim().replace(/\/+$/, '');
const rawWsBase = (import.meta.env.VITE_WS_BASE || '').trim().replace(/\/+$/, '');

export const hasRemoteBackend = Boolean(rawApiBase || rawWsBase);

export function apiUrl(path) {
  return `${rawApiBase}${path}`;
}

export function wsUrl(path) {
  if (rawWsBase) return `${rawWsBase}${path}`;
  if (rawApiBase) {
    try {
      const url = new URL(rawApiBase, window.location.origin);
      url.protocol = url.protocol === 'https:' ? 'wss:' : 'ws:';
      const basePath = url.pathname.replace(/\/+$/, '');
      return `${url.origin}${basePath}${path}`;
    } catch {
      // fall through to same-origin websocket
    }
  }
  const protocol = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
  return `${protocol}//${window.location.host}${path}`;
}
