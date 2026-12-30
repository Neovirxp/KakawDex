import AsyncStorage from "@react-native-async-storage/async-storage";
import { ApiError, NetworkError, type Api } from "./api";
import type { TransactionInput } from "./types";

/**
 * Offline outbox for new transactions. Each entry carries a client_id, so sending it twice
 * (e.g. the response was lost) never creates a duplicate on the server.
 */
export interface QueuedTx {
  client_id: string;
  input: TransactionInput & { client_id: string };
  queued_at: string;
  error?: string; // set when the server rejected it (needs the user's attention)
}

const KEY = "kakawdex.outbox";

export async function listQueue(): Promise<QueuedTx[]> {
  const raw = await AsyncStorage.getItem(KEY);
  return raw ? JSON.parse(raw) : [];
}

async function write(items: QueuedTx[]) {
  await AsyncStorage.setItem(KEY, JSON.stringify(items));
}

export async function enqueue(input: TransactionInput & { client_id: string }) {
  const items = await listQueue();
  if (!items.some((i) => i.client_id === input.client_id)) {
    items.push({ client_id: input.client_id, input, queued_at: new Date().toISOString() });
    await write(items);
  }
}

export async function discard(clientId: string) {
  await write((await listQueue()).filter((i) => i.client_id !== clientId));
}

/** Sends queued transactions in order. Stops at the first network failure. Returns how many were sent. */
export async function flushQueue(api: Api): Promise<{ sent: number; remaining: number }> {
  const items = await listQueue();
  let sent = 0;
  const keep: QueuedTx[] = [];
  let offline = false;
  for (const item of items) {
    if (offline || item.error) {
      keep.push(item);
      continue;
    }
    try {
      await api("/transactions", { method: "POST", body: item.input });
      sent++;
    } catch (e) {
      if (e instanceof NetworkError) {
        offline = true;
        keep.push(item);
      } else {
        keep.push({ ...item, error: e instanceof ApiError ? e.message : String(e) });
      }
    }
  }
  await write(keep);
  return { sent, remaining: keep.length };
}
