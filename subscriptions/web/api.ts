// The page's and the top bar's calls to the extension's routes.

import { useCallback, useEffect, useState } from "react";
import { BASE } from "../shared/subscriptions.js";

const POLL_MS = 30_000;

const messageOf = (failure: unknown) => (failure instanceof Error ? failure.message : String(failure));

export async function send<T>(method: "GET" | "PUT", path: string, body?: unknown): Promise<T> {
  const init: RequestInit = body === undefined ? { method } : { method, headers: { "content-type": "application/json" }, body: JSON.stringify(body) };
  const response = await fetch(`/api${BASE}${path}`, init);
  const payload: unknown = await response.json().catch(() => null);
  if (!response.ok) {
    const message = (payload as { error?: { message?: string } } | null)?.error?.message;
    throw new Error(message ?? `Request failed (${response.status})`);
  }
  return payload as T;
}

/** What `load` last got, read again on a timer. A failed read keeps it. `load` must not change between renders. */
export function usePolled<T>(load: () => Promise<T>) {
  const [data, setData] = useState<T | null>(null);
  const [error, setError] = useState<string | null>(null);
  // Set on every poll, even a failed one, so the resets stay right.
  const [now, setNow] = useState(Date.now);
  const reload = useCallback(async () => {
    try {
      const latest = await load();
      setData(latest);
      setError(null);
    } catch (failure) {
      setError(messageOf(failure));
    }
    setNow(Date.now());
  }, [load]);
  useEffect(() => {
    void reload();
    const timer = setInterval(() => void reload(), POLL_MS);
    return () => clearInterval(timer);
  }, [reload]);
  return { data, error, now, reload };
}

/** Runs one save at a time, keeping its error to show. Resolves to whether it worked. */
export function useSave() {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const run = async (save: () => Promise<unknown>): Promise<boolean> => {
    setBusy(true);
    setError(null);
    try {
      await save();
      return true;
    } catch (failure) {
      setError(messageOf(failure));
      return false;
    } finally {
      setBusy(false);
    }
  };
  return { busy, error, run, clear: () => setError(null) };
}
