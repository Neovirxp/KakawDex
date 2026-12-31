import * as SecureStore from "expo-secure-store";
import { Platform } from "react-native";

export interface ServerConfig {
  url: string; // e.g. http://100.x.y.z:4600 or https://my-mac.tailnet.ts.net
  token: string;
}

const KEY = "kakawdex.server";

// SecureStore is native-only; the web build (dev convenience) falls back to localStorage.
const store = {
  get: (k: string) => (Platform.OS === "web" ? Promise.resolve(globalThis.localStorage?.getItem(k) ?? null) : SecureStore.getItemAsync(k)),
  set: (k: string, v: string) => (Platform.OS === "web" ? Promise.resolve(globalThis.localStorage?.setItem(k, v)) : SecureStore.setItemAsync(k, v)),
  del: (k: string) => (Platform.OS === "web" ? Promise.resolve(globalThis.localStorage?.removeItem(k)) : SecureStore.deleteItemAsync(k)),
};

export async function loadServerConfig(): Promise<ServerConfig | null> {
  const raw = await store.get(KEY);
  if (!raw) return null;
  try {
    const c = JSON.parse(raw);
    return c?.url && c?.token ? c : null;
  } catch {
    return null;
  }
}
export const saveServerConfig = (c: ServerConfig) => store.set(KEY, JSON.stringify(c));
export const clearServerConfig = () => store.del(KEY);

export function normalizeUrl(input: string): string {
  let u = input.trim().replace(/\/+$/, "");
  if (u && !/^https?:\/\//i.test(u)) u = `http://${u}`;
  return u;
}

/** Thrown when the server answered with an error status. */
export class ApiError extends Error {
  constructor(
    public status: number,
    message: string,
    public body?: unknown,
  ) {
    super(message);
  }
}
/** Thrown when the server could not be reached at all (offline, wrong address, timeout). */
export class NetworkError extends Error {}

/** `raw` sends a file as-is (e.g. a PDF) instead of a JSON body. */
export type ApiInit = { method?: string; body?: unknown; raw?: { data: Blob; type: string }; timeoutMs?: number };
export type Api = <T = any>(path: string, init?: ApiInit) => Promise<T>;

export function createApi(config: ServerConfig): Api {
  return async function api<T>(path: string, init: ApiInit = {}) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), init.timeoutMs ?? 10_000);
    let res: Response;
    try {
      res = await fetch(`${config.url}${path}`, {
        method: init.method ?? "GET",
        headers: {
          Authorization: `Bearer ${config.token}`,
          ...(init.raw ? { "Content-Type": init.raw.type } : init.body !== undefined ? { "Content-Type": "application/json" } : {}),
        },
        body: init.raw ? init.raw.data : init.body !== undefined ? JSON.stringify(init.body) : undefined,
        signal: controller.signal,
      });
    } catch (e: any) {
      throw new NetworkError(e?.name === "AbortError" ? "timeout" : String(e?.message ?? e));
    } finally {
      clearTimeout(timer);
    }
    if (res.status === 204) return undefined as T;
    const text = await res.text();
    const body = text ? safeJson(text) : undefined;
    if (!res.ok) {
      const msg = (body as any)?.error ?? `HTTP ${res.status}`;
      const issues = (body as any)?.issues?.map((i: any) => `${i.path}: ${i.message}`).join("\n");
      throw new ApiError(res.status, issues ? `${msg}\n${issues}` : msg, body);
    }
    return body as T;
  };
}

function safeJson(text: string) {
  try {
    return JSON.parse(text);
  } catch {
    return text;
  }
}

export function qs(params: Record<string, string | number | boolean | undefined | null>): string {
  const parts = Object.entries(params)
    .filter(([, v]) => v !== undefined && v !== null && v !== "")
    .map(([k, v]) => `${encodeURIComponent(k)}=${encodeURIComponent(String(v))}`);
  return parts.length ? `?${parts.join("&")}` : "";
}
