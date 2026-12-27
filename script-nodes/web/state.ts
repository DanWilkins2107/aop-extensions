// One copy of the extension's state, shared by every card and page, read again while any is showing.

import { useSyncExternalStore } from "react";
import { BASE, type PickRequest, type ScriptsState } from "../shared/scripts.js";

const POLL_MS = 10_000;

export interface Loaded {
  /** Null until it first loads. */
  state: ScriptsState | null;
  /** Why the last read failed, or null. */
  error: string | null;
}

let loaded: Loaded = { state: null, error: null };
const listeners = new Set<() => void>();
let timer: ReturnType<typeof setInterval> | undefined;

function set(next: Loaded): void {
  loaded = next;
  for (const listener of listeners) listener();
}

async function request(path: string, init?: RequestInit): Promise<ScriptsState> {
  const response = await fetch(`${BASE}${path}`, init);
  const payload: unknown = await response.json().catch(() => null);
  if (!response.ok) {
    const message = (payload as { error?: { message?: string } } | null)?.error?.message;
    throw new Error(message ?? `Request failed (${response.status})`);
  }
  return payload as ScriptsState;
}

const messageOf = (failure: unknown) => (failure instanceof Error ? failure.message : String(failure));

const load = () =>
  request("/state").then(
    (state) => set({ state, error: null }),
    (failure: unknown) => set({ ...loaded, error: messageOf(failure) }),
  );

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  if (timer === undefined) {
    void load();
    timer = setInterval(() => void load(), POLL_MS);
  }
  return () => {
    listeners.delete(listener);
    if (listeners.size > 0) return;
    clearInterval(timer);
    timer = undefined;
  };
}

export const useScripts = (): Loaded => useSyncExternalStore(subscribe, () => loaded);

/** Sets the script a node runs, or stops it running one. Rejects with why it couldn't. */
export async function pickScript(node: string, script: string | null): Promise<void> {
  const body: PickRequest = { script };
  const headers = { "content-type": "application/json" };
  set({ state: await request(`/nodes/${encodeURIComponent(node)}`, { method: "PUT", headers, body: JSON.stringify(body) }), error: null });
}
