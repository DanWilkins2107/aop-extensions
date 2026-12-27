// An "Experiments" link in the top bar, beside the agent limit, to a page that starts and stops
// experiments and compares their two sides.

import { type ComponentType, type FormEvent, useCallback, useEffect, useState } from "react";
import { Link } from "react-router-dom";
import {
  BASE,
  type Definition,
  type Experiment,
  isOpen,
  type Results,
  type SideResults,
  type Spread,
  type StartRequest,
  type State,
  type Variant,
} from "../shared/experiments.js";

const TITLE = "Experiments";
const URL_ = `/api${BASE}`;
const POLL_MS = 30_000;
const DEFAULT_LIMIT = 20;

async function request<T>(url: string, body?: unknown): Promise<T> {
  const init: RequestInit =
    body === undefined ? {} : { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) };
  const response = await fetch(url, init);
  const payload: unknown = await response.json().catch(() => null);
  if (!response.ok) {
    const message = (payload as { error?: { message?: string } } | null)?.error?.message;
    throw new Error(message ?? `Request failed (${response.status})`);
  }
  return payload as T;
}

const messageOf = (failure: unknown) => (failure instanceof Error ? failure.message : String(failure));

/** What `url` answers, read again on a timer. A failed read keeps the last answer. */
function usePolled<T>(url: string): { data: T | null; error: string | null; set: (data: T) => void } {
  const [data, setData] = useState<T | null>(null);
  const [error, setError] = useState<string | null>(null);
  const set = useCallback((next: T) => {
    setData(next);
    setError(null);
  }, []);
  useEffect(() => {
    let current = true;
    const load = () =>
      request<T>(url).then(
        (next) => current && set(next),
        (failure: unknown) => current && setError(messageOf(failure)),
      );
    void load();
    const timer = setInterval(() => void load(), POLL_MS);
    return () => {
      current = false;
      clearInterval(timer);
    };
  }, [url, set]);
  return { data, error, set };
}

function Problem({ text }: { text: string | null }) {
  if (text === null) return null;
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

interface Choices {
  projects: { id: string; name: string }[];
  definitions: Definition[];
}

function StartForm({ projects, definitions, onStarted }: Choices & { onStarted: (state: State) => void }) {
  const [name, setName] = useState(definitions[0]?.name ?? "");
  const [project, setProject] = useState(projects[0]?.id ?? "");
  const [types, setTypes] = useState<string[]>([]);
  const [type, setType] = useState("");
  const [limit, setLimit] = useState(DEFAULT_LIMIT);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // Projects can follow different processes, so each has its own types.
  useEffect(() => {
    let current = true;
    setTypes([]);
    setType("");
    request<{ start: string; types: { name: string }[] }>(`/api/stages?project=${encodeURIComponent(project)}`).then(
      (process) => {
        if (!current) return;
        setTypes(process.types.map((one) => one.name));
        setType(process.start);
      },
      (failure: unknown) => current && setError(messageOf(failure)),
    );
    return () => {
      current = false;
    };
  }, [project]);

  async function start(event: FormEvent) {
    event.preventDefault();
    setBusy(true);
    try {
      onStarted(await request<State>(`${URL_}/experiments`, { name, project_id: project, type, limit } satisfies StartRequest));
    } catch (failure) {
      setError(messageOf(failure));
      setBusy(false);
    }
  }

  const chosen = definitions.find((definition) => definition.name === name);
  return (
    <form onSubmit={(event) => void start(event)}>
      <label>
        Experiment
        <select value={name} onChange={(event) => setName(event.target.value)}>
          {definitions.map((definition) => (
            <option key={definition.name}>{definition.name}</option>
          ))}
        </select>
      </label>
      {chosen !== undefined ? (
        <>
          {chosen.description !== null ? <p className="muted">{chosen.description}</p> : null}
          <Variants variants={chosen.variants} />
        </>
      ) : null}
      <label>
        Project
        <select value={project} onChange={(event) => setProject(event.target.value)}>
          {projects.map(({ id, name: label }) => (
            <option key={id} value={id}>
              {label}
            </option>
          ))}
        </select>
      </label>
      <label>
        Type of node
        <select value={type} onChange={(event) => setType(event.target.value)}>
          {types.map((one) => (
            <option key={one}>{one}</option>
          ))}
        </select>
      </label>
      <label>
        Nodes, half on each side
        <input type="number" required min={2} max={200} step={2} value={limit} onChange={(event) => setLimit(event.target.valueAsNumber)} />
      </label>
      <button type="submit" className="btn-primary" disabled={busy || type === "" || chosen === undefined}>
        Start
      </button>
      <Problem text={error} />
    </form>
  );
}

const compact = new Intl.NumberFormat(undefined, { notation: "compact", maximumFractionDigits: 1 });
const minutes = (ms: number) => `${(ms / 60_000).toFixed(1)} min`;

const spreadText = (spread: Spread | null, format: (value: number) => string) =>
  spread === null ? "–" : `${format(spread.median)} (${format(spread.mean)})`;

const ROWS: { label: string; value: (side: SideResults) => string }[] = [
  { label: "Nodes joined", value: (side) => String(side.joined) },
  { label: "Finished", value: (side) => String(side.finished) },
  { label: "Broken down, invalidated or deleted", value: (side) => String(side.dropped) },
  { label: "Output tokens per finished node, median (mean)", value: (side) => spreadText(side.output_tokens, (n) => compact.format(n)) },
  { label: "Agent time per finished node, median (mean)", value: (side) => spreadText(side.agent_ms, minutes) },
  { label: "Failed runs, all nodes", value: (side) => String(side.failed_runs) },
  { label: "Times sent back, all nodes", value: (side) => String(side.sent_back) },
];

function ResultsTable({ id }: { id: string }) {
  const { data, error } = usePolled<Results>(`${URL_}/experiments/${encodeURIComponent(id)}/results`);
  return (
    <>
      <Problem text={error} />
      {data === null ? (
        error === null && <p className="muted">Loading…</p>
      ) : (
        <div className="runs-scroll">
          <table className="runs-table">
            <thead>
              <tr>
                <th />
                <th className="num">A</th>
                <th className="num">B</th>
              </tr>
            </thead>
            <tbody>
              {ROWS.map(({ label, value }) => (
                <tr key={label}>
                  <th scope="row">{label}</th>
                  <td className="num">{value(data.a)}</td>
                  <td className="num">{value(data.b)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </>
  );
}

const day = (iso: string) => new Date(iso).toLocaleString(undefined, { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });

function statusText({ joined, limit, stopped_at }: Experiment): string {
  if (stopped_at !== null) return `stopped ${day(stopped_at)} at ${joined} of ${limit} nodes`;
  return joined < limit ? `taking nodes, ${joined} of ${limit} so far` : `all ${limit} nodes joined`;
}

function ExperimentSection({ experiment, onChange }: { experiment: Experiment; onChange: (state: State) => void }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function stop() {
    setBusy(true);
    try {
      onChange(await request<State>(`${URL_}/experiments/${encodeURIComponent(experiment.id)}/stop`, {}));
      setError(null);
    } catch (failure) {
      setError(messageOf(failure));
    } finally {
      setBusy(false);
    }
  }

  return (
    <section style={{ marginTop: 24 }}>
      <h2>{experiment.name}</h2>
      <p className="muted">
        New {experiment.type} nodes in {experiment.project.name}. Started {day(experiment.started_at)}, {statusText(experiment)}.
      </p>
      <Variants variants={experiment.variants} />
      {isOpen(experiment) ? (
        <button type="button" disabled={busy} onClick={() => void stop()}>
          Stop taking nodes
        </button>
      ) : null}
      <Problem text={error} />
      <details open={isOpen(experiment)}>
        <summary>Results</summary>
        <ResultsTable id={experiment.id} />
      </details>
    </section>
  );
}

function ExperimentsPage() {
  const { data: state, error, set } = usePolled<State>(`${URL_}/state`);
  const { data: projects, error: projectsError } = usePolled<Choices["projects"]>("/api/projects");
  const taking = state?.experiments.some(isOpen) === true;

  return (
    <div className="page page-narrow">
      <nav className="breadcrumb">
        <Link to="/">Projects</Link>
      </nav>
      <h1 className="settings-title">{TITLE}</h1>
      <Problem text={error ?? projectsError} />
      {state === null && error === null ? <p className="muted">Loading…</p> : null}
      {state !== null && state.problem !== null ? <Problem text={`${state.config_path}: ${state.problem}`} /> : null}
      {state !== null && projects !== null && !taking && state.definitions.length > 0 && projects.length > 0 ? (
        <StartForm projects={projects} definitions={state.definitions} onStarted={set} />
      ) : null}
      {state?.experiments.map((experiment) => (
        <ExperimentSection key={experiment.id} experiment={experiment} onChange={set} />
      ))}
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
