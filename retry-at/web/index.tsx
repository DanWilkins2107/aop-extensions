// A "Retry at" control under a failed node's Retry button: pick a time, and the node retries then,
// such as once a rate limit resets. A pending retry shows its time, with a Cancel button.

import { type ComponentType, useCallback, useEffect, useState } from "react";
import { BASE, type Pending, type ScheduleRequest } from "../shared/retryAt.js";

type MovingOnProps = { node: { id: string; stage: string }; reload: () => Promise<void> };

const url = (node: string) => `/api${BASE}/nodes/${encodeURIComponent(node)}`;

async function send<T>(method: string, to: string, body?: unknown): Promise<T> {
  const init: RequestInit = { method };
  if (body !== undefined) {
    init.headers = { "content-type": "application/json" };
    init.body = JSON.stringify(body);
  }
  const response = await fetch(to, init);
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

/** An hour from now, to the minute. */
function anHourOn(): string {
  const date = new Date(Date.now() + 60 * 60 * 1000);
  date.setSeconds(0, 0);
  return localValue(date);
}

const formatted = (iso: string) => new Date(iso).toLocaleString(undefined, { weekday: "short", hour: "2-digit", minute: "2-digit", day: "numeric", month: "short" });

function RetryAt({ node }: { node: string }) {
  const [pending, setPending] = useState<Pending | null | undefined>(undefined);
  const [value, setValue] = useState(anHourOn);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const act = useCallback(async (action: () => Promise<Pending | null>) => {
    setBusy(true);
    setError(null);
    try {
      setPending(await action());
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : String(failure));
    } finally {
      setBusy(false);
    }
  }, []);

  useEffect(() => {
    void act(() => send<Pending | null>("GET", url(node)));
  }, [act, node]);

  if (pending === undefined && error === null) return null;
  return (
    <div className="action-row" style={{ alignItems: "center", flexWrap: "wrap" }}>
      {pending ? (
        <>
          <span>{`Retries at ${formatted(pending.at)}`}</span>
          <button type="button" className="btn-quiet" disabled={busy} onClick={() => void act(() => send("DELETE", url(node)).then(() => null))}>
            Cancel
          </button>
        </>
      ) : (
        <>
          <label style={{ display: "flex", alignItems: "center", gap: 6 }}>
            Retry at
            <input type="datetime-local" value={value} onChange={(e) => setValue(e.target.value)} />
          </label>
          <button
            type="button"
            disabled={busy || value === ""}
            onClick={() => {
              const body: ScheduleRequest = { at: new Date(value).toISOString() };
              void act(() => send<Pending>("PUT", url(node), body));
            }}
          >
            Schedule
          </button>
        </>
      )}
      {error ? (
        <p className="form-error" role="alert">
          {error}
        </p>
      ) : null}
    </div>
  );
}

/** What the stage offers, then, on a failed node, a time to retry it at. */
function MovingOnWithRetryAt({ Original, ...props }: MovingOnProps & { Original: ComponentType<MovingOnProps> }) {
  return (
    <>
      <Original {...props} />
      {props.node.stage === "failed" ? <RetryAt node={props.node.id} /> : null}
    </>
  );
}

export default [{ id: "aop.node.MovingOn", version: 1, component: MovingOnWithRetryAt }];
