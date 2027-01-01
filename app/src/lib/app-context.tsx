import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { AppState } from "react-native";
import { clearServerConfig, createApi, loadServerConfig, normalizeUrl, saveServerConfig, type Api, type ServerConfig } from "./api";
import { flushQueue, listQueue, type QueuedTx } from "./queue";

interface AppCtx {
  ready: boolean;
  config: ServerConfig | null;
  api: Api;
  /** Verifies the server answers with this token, then stores it. Throws on failure. */
  connect(c: ServerConfig): Promise<void>;
  disconnect(): Promise<void>;
  /** Increments whenever data changes, so screens refetch. */
  dataVersion: number;
  invalidate(): void;
  queue: QueuedTx[];
  refreshQueue(): Promise<void>;
  sync(): Promise<void>;
}

const Ctx = createContext<AppCtx | null>(null);

const notConnected: Api = async () => {
  throw new Error("not connected");
};

export function AppProvider({ children }: { children: ReactNode }) {
  const [ready, setReady] = useState(false);
  const [config, setConfig] = useState<ServerConfig | null>(null);
  const [dataVersion, setDataVersion] = useState(0);
  const [queue, setQueue] = useState<QueuedTx[]>([]);
  const syncing = useRef(false);

  const api = useMemo(() => (config ? createApi(config) : notConnected), [config]);
  const invalidate = useCallback(() => setDataVersion((v) => v + 1), []);
  const refreshQueue = useCallback(async () => setQueue(await listQueue()), []);

  const sync = useCallback(async () => {
    if (!config || syncing.current) return;
    syncing.current = true;
    try {
      const { sent } = await flushQueue(api);
      if (sent) invalidate();
    } finally {
      syncing.current = false;
      await refreshQueue();
    }
  }, [api, config, invalidate, refreshQueue]);

  useEffect(() => {
    (async () => {
      setConfig(await loadServerConfig());
      await refreshQueue();
      setReady(true);
    })();
  }, [refreshQueue]);

  // Try to send the outbox when the app starts and whenever it comes back to the foreground.
  useEffect(() => {
    if (!config) return;
    sync();
    const sub = AppState.addEventListener("change", (s) => {
      if (s === "active") {
        sync();
        invalidate();
      }
    });
    return () => sub.remove();
  }, [config, sync, invalidate]);

  const connect = useCallback(async (c: ServerConfig) => {
    const cfg = { url: normalizeUrl(c.url), token: c.token.trim() };
    await createApi(cfg)("/accounts", { timeoutMs: 8000 });
    await saveServerConfig(cfg);
    setConfig(cfg);
  }, []);

  const disconnect = useCallback(async () => {
    await clearServerConfig();
    setConfig(null);
  }, []);

  const value = useMemo(
    () => ({ ready, config, api, connect, disconnect, dataVersion, invalidate, queue, refreshQueue, sync }),
    [ready, config, api, connect, disconnect, dataVersion, invalidate, queue, refreshQueue, sync],
  );
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

export function useApp(): AppCtx {
  const c = useContext(Ctx);
  if (!c) throw new Error("useApp outside AppProvider");
  return c;
}

/**
 * GETs `path` (null = skip), or POSTs `body` to it when one is given (for queries too big for a URL), and refetches
 * when the path, the body or the data version changes.
 */
export function useFetch<T>(path: string | null, body?: unknown) {
  const { api, dataVersion } = useApp();
  const [nonce, setNonce] = useState(0);
  const bodyKey = body === undefined ? "" : JSON.stringify(body);
  const key = path ? `${path}#${bodyKey}#${dataVersion}#${nonce}` : null;
  const [result, setResult] = useState<{ key: string; data?: T; error?: Error } | null>(null);
  const [lastData, setLastData] = useState<T | undefined>();

  useEffect(() => {
    if (!path || !key) return;
    let cancelled = false;
    (bodyKey ? api<T>(path, { method: "POST", body: JSON.parse(bodyKey) }) : api<T>(path))
      .then((data) => {
        if (cancelled) return;
        setResult({ key, data });
        setLastData(data);
      })
      .catch((error) => {
        if (!cancelled) setResult({ key, error });
      });
    return () => {
      cancelled = true;
    };
  }, [api, path, key, bodyKey]);

  const reload = useCallback(() => setNonce((n) => n + 1), []);
  const current = result?.key === key ? result : null;
  return {
    // Keep showing the previous data while a refetch is in flight.
    data: current?.data ?? lastData,
    error: current?.error,
    loading: !!key && !current,
    reload,
  };
}
