/**
 * HTTP client for the local API (OSS 0.1.0).
 *
 *   • base URL comes from VITE_API_BASE or defaults to http://127.0.0.1:8787
 *   • bearer token is read from localStorage ("erp-agent-saas.token")
 *   • errors normalise to ApiError { status, code, message }
 */

const STORAGE_KEY = "erp-agent-saas.token";
const USER_KEY = "erp-agent-saas.user";

/**
 * API base URL resolution order:
 *   1. runtime `window.__API_BASE__` (used by isolated E2E / previews on a
 *      non-default API port without rebuilding the bundle),
 *   2. build-time `VITE_API_BASE`,
 *   3. local default `http://127.0.0.1:8787`.
 */
function resolveApiBase(): string {
  const env = (import.meta as unknown as { env?: Record<string, string> }).env;
  const win = (typeof window !== "undefined" ? window : undefined) as
    | (Window & { __API_BASE__?: string })
    | undefined;
  const runtime = win?.__API_BASE__;
  if (typeof runtime === "string" && runtime) return runtime.replace(/\/$/, "");
  return env?.VITE_API_BASE ?? "http://127.0.0.1:8787";
}

export const API_BASE: string = resolveApiBase();

export class ApiError extends Error {
  status: number;
  code: string;
  details?: unknown;
  constructor(status: number, code: string, message: string, details?: unknown) {
    super(message);
    this.status = status;
    this.code = code;
    this.details = details;
  }
}

export function getToken(): string | null {
  try {
    return localStorage.getItem(STORAGE_KEY);
  } catch {
    return null;
  }
}

export function setToken(token: string | null): void {
  try {
    if (token) localStorage.setItem(STORAGE_KEY, token);
    else localStorage.removeItem(STORAGE_KEY);
  } catch {
    /* ignore */
  }
}

export interface StoredUser {
  id: string;
  email: string;
  name: string;
  role: string;
}

export function getStoredUser(): StoredUser | null {
  try {
    const raw = localStorage.getItem(USER_KEY);
    return raw ? (JSON.parse(raw) as StoredUser) : null;
  } catch {
    return null;
  }
}

export function setStoredUser(user: StoredUser | null): void {
  try {
    if (user) localStorage.setItem(USER_KEY, JSON.stringify(user));
    else localStorage.removeItem(USER_KEY);
  } catch {
    /* ignore */
  }
}

interface RequestOptions {
  method?: "GET" | "POST" | "PATCH" | "DELETE";
  body?: unknown;
  signal?: AbortSignal;
}

export async function request<T>(path: string, opts: RequestOptions = {}): Promise<T> {
  const headers: Record<string, string> = {};
  const token = getToken();
  if (token) headers.Authorization = `Bearer ${token}`;
  if (opts.body !== undefined) headers["Content-Type"] = "application/json";

  let res: Response;
  try {
    res = await fetch(`${API_BASE}${path}`, {
      method: opts.method ?? "GET",
      headers,
      body: opts.body !== undefined ? JSON.stringify(opts.body) : undefined,
      signal: opts.signal,
    });
  } catch (e) {
    throw new ApiError(0, "NETWORK_ERROR", "无法连接到本地 API 服务（请确认 npm run server 已启动）");
  }

  const text = await res.text();
  let data: unknown = null;
  if (text) {
    try {
      data = JSON.parse(text);
    } catch {
      data = text;
    }
  }
  if (!res.ok) {
    const err = (data as { error?: { code?: string; message?: string; details?: unknown } })?.error;
    if (res.status === 401) {
      // token invalid/expired → drop it so the app returns to login
      setToken(null);
      setStoredUser(null);
    }
    throw new ApiError(res.status, err?.code ?? "HTTP_ERROR", err?.message ?? `请求失败 (${res.status})`, err?.details);
  }
  return data as T;
}
