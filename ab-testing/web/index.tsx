// An "Experiments" link in the top bar, beside the agent limit, to a page that lists the running experiments.

import { type ComponentType, useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { BASE, type Definition, type Experiment, type State, type Variant } from "../shared/experiments.js";

const TITLE = "Experiments";
const URL_ = `/api${BASE}`;
const POLL_MS = 30_000;

async function readState(): Promise<State> {
  const response = await fetch(`${URL_}/state`);
  const payload: unknown = await response.json().catch(() => null);
  if (!response.ok) {
    const message = (payload as { error?: { message?: string } } | null)?.error?.message;
    throw new Error(message ?? `Request failed (${response.status})`);
  }
  return payload as State;
}

/** The state, read again on a timer. A failed read keeps the last one. */
function usePolledState(): { state: State | null; error: string | null } {
  const [state, setState] = useState<State | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    let current = true;
    const load = () =>
      readState().then(
        (next) => {
          if (!current) return;
          setState(next);
          setError(null);
        },
        (failure: unknown) => current && setError(failure instanceof Error ? failure.message : String(failure)),
      );
    void load();
    const timer = setInterval(() => void load(), POLL_MS);
    return () => {
      current = false;
      clearInterval(timer);
    };
  }, []);
  return { state, error };
}

function Problem({ text }: { text: string }) {
  return (
    <p className="form-error" role="alert">
      {text}
    </p>
  );
}

/** A variant as it would look on a command line. */
function variantText({ env, args }: Variant): string {
  const parts = [...Object.entries(env).map(([name, value]) => `${name}=${value}`), ...args];
  return parts.length === 0 ? "as usual" : parts.join(" ");
}

function Variants({ variants }: Pick<Definition, "variants">) {
  return (
    <p>
      A: <code>{variantText(variants.a)}</code>
      <br />
      B: <code>{variantText(variants.b)}</code>
    </p>
  );
}

const day = (iso: string) => new Date(iso).toLocaleDateString(undefined, { day: "numeric", month: "short", year: "numeric" });

function ExperimentSection({ experiment }: { experiment: Experiment }) {
  const { name, description, variants, started_at, joined } = experiment;
  return (
    <section style={{ marginTop: 24 }}>
      <h2>{name}</h2>
      {description !== null ? <p>{description}</p> : null}
      <Variants variants={variants} />
      <p className="muted">
        {started_at === null ? "No nodes yet" : `Nodes since ${day(started_at)}: ${joined.a} on A, ${joined.b} on B`}
      </p>
    </section>
  );
}

function Running({ state: { config_path, problem, experiments } }: { state: State }) {
  if (problem !== null) return <Problem text={`${config_path}: ${problem}`} />;
  const results = `${window.location.origin}${URL_}/results`;
  return (
    <>
      <p className="muted">
        {experiments.length === 0 ? "None running. Add one to " : "Running on every new node, from "}
        <code>{config_path}</code>. For results, ask Claude to read <a href={results}>{results}</a>.
      </p>
      {experiments.map((experiment) => (
        <ExperimentSection key={experiment.name} experiment={experiment} />
      ))}
    </>
  );
}

function ExperimentsPage() {
  const { state, error } = usePolledState();
  return (
    <div className="page page-narrow">
      <nav className="breadcrumb">
        <Link to="/">Projects</Link>
      </nav>
      <h1 className="settings-title">{TITLE}</h1>
      {error !== null ? <Problem text={error} /> : null}
      {state === null && error === null ? <p className="muted">Loading…</p> : null}
      {state !== null ? <Running state={state} /> : null}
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

export const pages = [{ path: "/", component: ExperimentsPage }];
