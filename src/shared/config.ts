const rawApiBase = (import.meta.env.VITE_API_BASE_URL as string | undefined)?.trim() ?? "";
const rawWsBase = (import.meta.env.VITE_WS_BASE_URL as string | undefined)?.trim() ?? "";

export const API_BASE_URL = rawApiBase.replace(/\/$/, "");

export function buildApiUrl(path: string): string {
  const normalized = path.startsWith("/") ? path : `/${path}`;
  return `${API_BASE_URL}${normalized}`;
}

export function buildWsUrl(roomCode: string): string {
  const path = `/ws/${encodeURIComponent(roomCode)}`;
  if (rawWsBase) {
    return `${rawWsBase.replace(/\/$/, "")}${path}`;
  }
  const proto = window.location.protocol === "https:" ? "wss:" : "ws:";
  return `${proto}//${window.location.host}${path}`;
}

export function resolveMediaUrl(url: string): string {
  if (/^https?:\/\//i.test(url) || url.startsWith("blob:")) {
    return url;
  }
  return buildApiUrl(url);
}
