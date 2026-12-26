// A "Restart failed agents at" link in the top bar, beside the agent limit, to a page that queues
// times, such as when a rate limit resets. At each one, or on "Now", every failed node retries.

import type { ExtensionPageProps } from "@aop/web";
import { type ComponentType, useCallback, useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { restartAfterReset, USAGE_EXTENSION, USAGE_URL, type Usage } from "../shared/rateLimit.js";
import { BASE, type RestartRequest, type Restarts } from "../shared/restarts.js";

const TITLE = "Restart failed agents at";
const URL_ = `/api${BASE}/restarts`;
/** How often the page checks whether a restart has fired. */
const POLL_MS = 30_000;

async function send(method: string, url: string, body?: RestartRequest): Promise<Restarts> {
  const init: RequestInit = { method };
  if (body !== undefined) {
    init.headers = { "content-type": "application/json" };
    init.body = JSON.stringify(body);
  }
  const response = await fetch(url, init);
  const payload: unknown = await response.json().catch(() => null);
  if (!response.ok) {
    const message = (payload as { error?: { message?: string } } | null)?.error?.message;
    throw new Error(message ?? `Request failed (${response.status})`);
  }
  return payload as Restarts;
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

const formatted = (iso: string) =>
  new Date(iso).toLocaleString(undefined, { weekday: "short", day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });

const row = { display: "flex", alignItems: "center", gap: 8, marginTop: 12 } as const;

/** Why there's no reset time to offer. */
const CHECKING = "Checking when Claude's rate limit resets…";
const UNREADABLE = "Couldn't read Claude's rate limit.";
const NO_RESET = "No upcoming reset known: it comes from the latest Claude run that reported its limits.";

/** Queues a restart for just after Claude's rate limit resets, as claude-usage last read it. */
function AfterResetButton({ busy, onPick }: { busy: boolean; onPick: (at: string) => void }) {
  const [at, setAt] = useState<string | null>(null);
  const [problem, setProblem] = useState<string | null>(CHECKING);

  useEffect(() => {
    const load = async () => {
      try {
        const response = await fetch(USAGE_URL);
        if (!response.ok) throw new Error(`Request failed (${response.status})`);
        const next = restartAfterReset((await response.json()) as Usage, Date.now());
        setAt(next);
        setProblem(next === null ? NO_RESET : null);
      } catch {
        setAt(null);
        setProblem(UNREADABLE);
      }
    };
    void load();
    const timer = setInterval(() => void load(), POLL_MS);
    return () => clearInterval(timer);
  }, []);

  return (
    <div style={{ marginTop: 12 }}>
      <button type="button" disabled={busy || at === null} onClick={() => at !== null && onPick(at)}>
        Next rate limit reset{at === null ? "" : ` (${formatted(at)})`}
      </button>
      <p className="muted">
        {problem} Claude only: for other agents, add a time or use Now.
      </p>
    </div>
  );
}

function RestartsPage({ hasExtension }: ExtensionPageProps) {
  const [times, setTimes] = useState<string[] | null>(null);
  const [value, setValue] = useState(nextHour);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const act = useCallback(async (request: Promise<Restarts>): Promise<void> => {
    setBusy(true);
    try {
      setTimes((await request).times);
      setError(null);
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : String(failure));
    } finally {
      setBusy(false);
    }
  }, []);

  useEffect(() => {
    void act(send("GET", URL_));
    // A failed poll keeps the last list, and the next one catches up.
    const poll = () => void send("GET", URL_).then((restarts) => setTimes(restarts.times), () => {});
    const timer = setInterval(poll, POLL_MS);
    return () => clearInterval(timer);
  }, [act]);

  return (
    <div className="page page-narrow">
      <nav className="breadcrumb">
        <Link to="/">Projects</Link>
      </nav>
      <h1 className="settings-title">{TITLE}</h1>
      <form
        style={row}
        onSubmit={(event) => {
          event.preventDefault();
          void act(send("POST", URL_, { at: new Date(value).toISOString() }));
        }}
      >
        <input
          type="datetime-local"
          aria-label={TITLE}
          required
          style={{ width: "auto" }}
          value={value}
          onChange={(event) => setValue(event.target.value)}
        />
        <button type="submit" className="btn-primary" disabled={busy}>
          Add time
        </button>
        <button type="button" disabled={busy} onClick={() => void act(send("POST", `${URL_}/now`))}>
          Now
        </button>
      </form>
      {hasExtension(USAGE_EXTENSION) ? (
        <AfterResetButton busy={busy} onPick={(at) => void act(send("POST", URL_, { at }))} />
      ) : null}
      {error ? (
        <p className="form-error" role="alert">
          {error}
        </p>
      ) : null}
      {times === null && error === null ? <p className="muted">Loading…</p> : null}
      {times?.length === 0 ?<p className="muted">No times queued.</p> : null}
      <ul style={{ listStyle: "none", margin: 0, padding: 0 }}>
        {times?.map((at) => (
          <li key={at} style={row}>
            <time dateTime={at}>{formatted(at)}</time>
            <button
              type="button"
              aria-label={`Remove ${formatted(at)}`}
              disabled={busy}
              onClick={() => void act(send("DELETE", `${URL_}/${encodeURIComponent(at)}`))}
            >
              Remove
            </button>
          </li>
        ))}
      </ul>
    </div>
  );
}

/** The agent limit, then the link. */
function AgentLimitWithLink({ Original, ...props }: { Original: ComponentType<object> }) {
  return (
    <>
      <Original {...props} />
      <Link to={BASE} className="quiet-link">
        {TITLE}
      </Link>
    </>
  );
}

export default [{ id: "aop.common.AgentLimit", version: 1, component: AgentLimitWithLink }];

export const pages = [{ path: "/", component: RestartsPage }];
