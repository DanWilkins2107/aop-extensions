// The subscriptions page: a card each, with its live use and the limits you'd change often, then the
// whole file as text for everything else.

import { type FormEvent, useState } from "react";
import { Link } from "react-router-dom";
import {
  type FileView,
  LIMIT_NAMES,
  type LimitName,
  NAMES,
  type OwnLimits,
  type PerLimit,
  type SaveFileRequest,
  type SaveLimitsRequest,
  type State,
  type SubscriptionView,
  tooltip,
} from "../shared/subscriptions.js";
import { send, usePolled, useSave } from "./api.js";

type Reload = () => Promise<void>;

const EXAMPLE = `subscriptions:
  - name: personal
  - name: work
    env: { CLAUDE_CONFIG_DIR: ~/.claude-work }
  - name: codex
    tool: codex
    command: codex --approve-for-me`;

async function load(): Promise<{ state: State; file: FileView }> {
  const [state, file] = await Promise.all([send<State>("GET", "/state"), send<FileView>("GET", "/file")]);
  return { state, file };
}

function Problem({ text }: { text: string | null }) {
  return text === null ? null : (
    <p className="form-error" role="alert" style={{ whiteSpace: "pre-line" }}>
      {text}
    </p>
  );
}

/** The inputs' text, where blank is unset. */
type Draft = Record<LimitName | "max_agents", string>;

const textOf = (value: number | null) => (value === null ? "" : String(value));
const numberOf = (text: string) => (text.trim() === "" ? null : Number(text));
const draftOf = ({ max, max_agents }: OwnLimits): Draft => ({ five_hour: textOf(max.five_hour), weekly: textOf(max.weekly), max_agents: textOf(max_agents) });
const limitsOf = (draft: Draft): OwnLimits => ({
  max: { five_hour: numberOf(draft.five_hour), weekly: numberOf(draft.weekly) },
  max_agents: numberOf(draft.max_agents),
});

function LimitsForm({ name, limits, defaults, reload }: { name: string; limits: OwnLimits; defaults: PerLimit; reload: Reload }) {
  // With what the file set when editing began, which the save is checked against. Null while not editing.
  const [edit, setEdit] = useState<{ draft: Draft; base: OwnLimits } | null>(null);
  const { busy, error, run, clear } = useSave();
  const draft = edit?.draft ?? draftOf(limits);
  const change = (field: keyof Draft, text: string) => setEdit({ draft: { ...draft, [field]: text }, base: edit?.base ?? limits });

  async function save(event: FormEvent) {
    event.preventDefault();
    if (edit === null || busy) return;
    const body: SaveLimitsRequest = { name, limits: limitsOf(edit.draft), base: edit.base };
    if (!(await run(() => send("PUT", "/limits", body)))) return;
    await reload();
    setEdit(null);
  }

  return (
    <form onSubmit={(event) => void save(event)}>
      <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(140px, 1fr))", gap: 12 }}>
        {LIMIT_NAMES.map((limit) => (
          <label key={limit}>
            Max {NAMES[limit]} %
            <input
              type="number"
              min={0}
              max={100}
              step="any"
              disabled={busy}
              placeholder={`${defaults[limit]} (default)`}
              value={draft[limit]}
              onChange={(e) => change(limit, e.target.value)}
            />
          </label>
        ))}
        <label>
          Agents at once
          <input
            type="number"
            min={0}
            step={1}
            disabled={busy}
            placeholder="No limit"
            value={draft.max_agents}
            onChange={(e) => change("max_agents", e.target.value)}
          />
        </label>
      </div>
      {edit === null ? null : (
        <div className="action-row" style={{ marginTop: 12 }}>
          <button type="submit" disabled={busy}>
            Save
          </button>
          <button
            type="button"
            className="btn-quiet"
            disabled={busy}
            onClick={() => {
              setEdit(null);
              clear();
            }}
          >
            Cancel
          </button>
        </div>
      )}
      <Problem text={error} />
    </form>
  );
}

function Card({ view, file, now, reload }: { view: SubscriptionView; file: FileView; now: number; reload: Reload }) {
  const limits = file.limits[view.name];
  return (
    <section className="panel" aria-label={view.name} style={{ marginTop: 14 }}>
      <h2>{view.name}</h2>
      <p className="muted" style={{ margin: "0 0 12px", whiteSpace: "pre-line" }}>
        {tooltip(view, now)}
      </p>
      {limits === undefined ? null : <LimitsForm name={view.name} limits={limits} defaults={file.defaults} reload={reload} />}
    </section>
  );
}

function TextEditor({ file, reload }: { file: FileView; reload: Reload }) {
  const [edit, setEdit] = useState<SaveFileRequest | null>(null);
  const { busy, error, run, clear } = useSave();

  async function save(body: SaveFileRequest) {
    if (!(await run(() => send("PUT", "/file", body)))) return;
    await reload();
    setEdit(null);
  }

  return (
    <section className="file-editor" aria-label="Settings file" style={{ marginTop: 24 }}>
      <div className="section-head">
        <span>
          Settings file <code>{file.path}</code>
          {file.content === null ? <span className="muted"> (no file yet)</span> : null}
        </span>
        {edit === null ? (
          <button type="button" className="btn-quiet" onClick={() => setEdit({ content: file.content ?? "", base: file.content })}>
            Edit
          </button>
        ) : null}
      </div>
      <p className="muted section-text">
        Add or remove subscriptions, and set the default maxes, weights, commands and environment variables. Saves apply without a restart.
      </p>
      {edit === null ? null : (
        <>
          <textarea
            autoFocus
            className="mono file-editor-text"
            rows={Math.min(30, Math.max(10, edit.content.split("\n").length + 1))}
            value={edit.content}
            placeholder={EXAMPLE}
            onChange={(e) => setEdit({ ...edit, content: e.target.value })}
            aria-label={file.path}
            spellCheck={false}
          />
          <p className="muted section-text">Renaming a subscription loses its last known use, and its past sessions can't carry on.</p>
          <div className="action-row">
            <button type="button" disabled={busy || edit.content === (edit.base ?? "")} onClick={() => void save(edit)}>
              Save
            </button>
            <button
              type="button"
              className="btn-quiet"
              disabled={busy}
              onClick={() => {
                setEdit(null);
                clear();
              }}
            >
              Cancel
            </button>
          </div>
        </>
      )}
      <Problem text={error} />
    </section>
  );
}

function NewAccount() {
  return (
    <details style={{ marginTop: 14 }}>
      <summary>Set up a new account</summary>
      <ol>
        <li>
          Choose a folder for it, such as <code>~/.claude-work</code>.
        </li>
        <li>
          Run <code>claude</code> with <code>CLAUDE_CONFIG_DIR</code> set to that folder, or <code>codex</code> with <code>CODEX_HOME</code>, and log in.
        </li>
        <li>Add AOP's plugin and MCP server there too. Without them its agents can't report back, so their nodes fail.</li>
        <li>
          Add it to the settings file, with the same variable in its <code>env</code>:
          <pre className="mono">{EXAMPLE}</pre>
        </li>
      </ol>
    </details>
  );
}

function Loaded({ state, file, now, reload }: { state: State; file: FileView; now: number; reload: Reload }) {
  const { problem, holding, subscriptions } = state;
  return (
    <>
      {problem === null ? null : (
        <Problem text={`The settings file is wrong, so ${holding ? "no agents start" : "the last settings that were right still apply"}. Fix it below.\n${problem}`} />
      )}
      {problem === null && subscriptions.length === 0 ? <p className="muted">None yet, so agents start as usual.</p> : null}
      {subscriptions.map((view) => (
        <Card key={view.name} view={view} file={file} now={now} reload={reload} />
      ))}
      <TextEditor file={file} reload={reload} />
      <NewAccount />
    </>
  );
}

export function SubscriptionsPage() {
  const { data, error, now, reload } = usePolled(load);
  return (
    <div className="page page-narrow">
      <nav className="breadcrumb">
        <Link to="/">Projects</Link>
      </nav>
      <h1 className="settings-title">Subscriptions</h1>
      <Problem text={error} />
      {data === null && error === null ? <p className="muted">Loading…</p> : null}
      {data === null ? null : <Loaded {...data} now={now} reload={reload} />}
    </div>
  );
}
