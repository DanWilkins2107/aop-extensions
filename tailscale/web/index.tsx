// A "Phone access" link in the top bar, beside the agent limit, to a page that serves AOP to your tailnet.

import { type ComponentType, useCallback, useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { BASE, type State } from "../shared/tailscale.js";

const TITLE = "Phone access";
const POLL_MS = 15_000;

async function send(method: "GET" | "POST", path: string): Promise<State> {
  const response = await fetch(`/api${BASE}${path}`, { method });
  const payload: unknown = await response.json().catch(() => null);
  if (!response.ok) {
    const message = (payload as { error?: { message?: string } } | null)?.error?.message;
    throw new Error(message ?? `Request failed (${response.status})`);
  }
  return payload as State;
}

function Problem({ text }: { text: string | null }) {
  return text === null ? null : (
    <p className="form-error" role="alert" style={{ whiteSpace: "pre-line" }}>
      {text}
    </p>
  );
}

function servedText({ on, url }: State): string {
  if (url !== null) return "Yes, to your tailnet only.";
  return on ? "No, though it's turned on." : "No, it's turned off.";
}

function Allowed({ config, login }: State) {
  return (
    <section className="panel" aria-label="Who's let in" style={{ marginTop: 14 }}>
      <h2>Who's let in</h2>
      {config.problem === null ? null : <Problem text={`${config.path} is wrong, so nobody is let in.\n${config.problem}`} />}
      {config.problem === null && config.allow.length === 0 ? <p className="muted">Nobody yet.</p> : null}
      <ul>
        {config.allow.map((one) => (
          <li key={one}>{one}</li>
        ))}
      </ul>
      <p className="muted">
        List Tailscale logins in <code>{config.path}</code>. Edits to them apply without a restart.
      </p>
      <pre className="mono">{`allow:\n  - ${login ?? "you@example.com"}`}</pre>
    </section>
  );
}

function TailscalePage() {
  const [state, setState] = useState<State | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const act = useCallback(async (request: Promise<State>): Promise<void> => {
    try {
      setState(await request);
      setError(null);
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : String(failure));
    }
  }, []);

  useEffect(() => {
    const load = () => void act(send("GET", "/state"));
    load();
    const timer = setInterval(load, POLL_MS);
    return () => clearInterval(timer);
  }, [act]);

  async function turn(path: "/on" | "/off") {
    setBusy(true);
    await act(send("POST", path));
    setBusy(false);
  }

  return (
    <div className="page page-narrow">
      <nav className="breadcrumb">
        <Link to="/">Projects</Link>
      </nav>
      <h1 className="settings-title">{TITLE}</h1>
      <p>Open AOP on your phone, or any device on your tailnet, through Tailscale.</p>
      <p>
        <strong>Anyone let in has full control of AOP, including starting agents on this machine.</strong>
      </p>
      <Problem text={error} />
      {state === null && error === null ? <p className="muted">Loading…</p> : null}
      {state === null ? null : (
        <>
          <section className="panel" aria-label="Status" style={{ marginTop: 14 }}>
            <p>Tailscale: {state.tailscale.message}</p>
            <p>AOP served: {servedText(state)}</p>
            {state.url === null ? null : (
              <p>
                Open on your phone: <a href={state.url}>{state.url}</a>
              </p>
            )}
            <Problem text={state.problem} />
            <div className="action-row">
              <button type="button" className="btn-primary" disabled={busy || state.on} onClick={() => void turn("/on")}>
                Turn on
              </button>
              <button type="button" disabled={busy || !state.on} onClick={() => void turn("/off")}>
                Turn off
              </button>
            </div>
          </section>
          <Allowed {...state} />
        </>
      )}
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

export const pages = [{ path: "/", component: TailscalePage }];
