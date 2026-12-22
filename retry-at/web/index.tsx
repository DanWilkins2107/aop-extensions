// A "Restart at" pane in the top bar, beside the agent limit: pick a time, such as when a rate limit
// resets. Agents pause now, and at that time the limit comes back and every failed node retries.

import { type ComponentType, useCallback, useEffect, useState } from "react";
import { BASE, type Restart, type RestartRequest } from "../shared/restartAt.js";

const URL_ = `/api${BASE}/restart`;
/** How often the pane checks whether the restart has fired. */
const POLL_MS = 30_000;

async function send<T>(method: string, body?: unknown): Promise<T> {
  const init: RequestInit = { method };
  if (body !== undefined) {
    init.headers = { "content-type": "application/json" };
    init.body = JSON.stringify(body);
  }
  const response = await fetch(URL_, init);
  const payload: unknown = await response.json().catch(() => null);
  if (!response.ok) {
    const message = (payload as { error?: { message?: string } } | null)?.error?.message;
    throw new Error(message ?? `Request failed (${response.status})`);
  }
  return payload as T;
}

/** `date` as a `datetime-local` input's value, in the browser's time zone. */
function localValue(date: Date): string {
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

/** The next whole hour. */
function nextHour(): string {
  const date = new Date(Date.now() + 60 * 60 * 1000);
  date.setMinutes(0, 0, 0);
  return localValue(date);
}

const formatted = (iso: string) => new Date(iso).toLocaleString(undefined, { weekday: "short", hour: "2-digit", minute: "2-digit" });

const panel = {
  position: "absolute",
  top: "calc(100% + 6px)",
  right: 0,
  zIndex: 20,
  display: "flex",
  flexDirection: "column",
  gap: 8,
  width: 260,
  padding: 10,
  background: "#212529",
  border: "1px solid #495057",
  borderRadius: 6,
  color: "#e9ecef",
} as const;

function RestartAt() {
  const [restart, setRestart] = useState<Restart | null | undefined>(undefined);
  const [open, setOpen] = useState(false);
  const [value, setValue] = useState(nextHour);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  /** Whether it worked. */
  const act = useCallback(async (action: () => Promise<Restart | null>): Promise<boolean> => {
    setBusy(true);
    setError(null);
    try {
      setRestart(await action());
      return true;
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : String(failure));
      return false;
    } finally {
      setBusy(false);
    }
  }, []);

  useEffect(() => {
    const load = () => void send<Restart | null>("GET").then(setRestart, () => setRestart(null));
    load();
    const timer = setInterval(load, POLL_MS);
    return () => clearInterval(timer);
  }, []);

  if (restart === undefined) return null;
  return (
    <span className="agent-limit" style={{ position: "relative" }}>
      <button
        type="button"
        aria-expanded={open}
        title="Pause every agent, then restart all work at a set time"
        onClick={() => setOpen(!open)}
      >
        {restart ? `Restarts ${formatted(restart.at)}` : "Restart at…"}
      </button>
      {open ? (
        <span style={panel} role="dialog" aria-label="Restart at">
          {restart ? (
            <>
              <span>{`Agents are paused. At ${formatted(restart.at)} they start again and every failed node retries.`}</span>
              <button type="button" disabled={busy} onClick={() => void act(() => send("DELETE").then(() => null))}>
                Cancel and resume now
              </button>
            </>
          ) : (
            <>
              <span>Pause every agent now. At this time they start again and every failed node retries.</span>
              <input type="datetime-local" value={value} onChange={(e) => setValue(e.target.value)} />
              <button
                type="button"
                disabled={busy || value === ""}
                onClick={() => {
                  const body: RestartRequest = { at: new Date(value).toISOString() };
                  void act(() => send<Restart>("PUT", body)).then((done) => done && setOpen(false));
                }}
              >
                Pause until then
              </button>
            </>
          )}
          {error ? (
            <span className="agent-limit-error" role="alert">
              {error}
            </span>
          ) : null}
        </span>
      ) : null}
    </span>
  );
}

/** The agent limit, then the restart pane. */
function AgentLimitWithRestartAt({ Original, ...props }: { Original: ComponentType<object> }) {
  return (
    <>
      <Original {...props} />
      <RestartAt />
    </>
  );
}

export default [{ id: "aop.common.AgentLimit", version: 1, component: AgentLimitWithRestartAt }];
