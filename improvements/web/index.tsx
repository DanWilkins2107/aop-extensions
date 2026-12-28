// The Improvements tab, which stands in for the improvements project: its row is left off the Projects
// tab, and its graph leads to the tab. On an improvement's page: its proposals as diffs under the
// description, and Save locally beside its outcomes. On every other node's page: a + on each message,
// to make an improvement from it.

import type { ExtensionPageProps } from "@aop/web";
import { type ComponentType, useCallback, useEffect, useState } from "react";
import { Link, Navigate, NavLink, useParams } from "react-router-dom";
import { diffLines, diffStats, withContext } from "../shared/diff.js";
import {
  BASE,
  type CaptureRequest,
  CLOSED_STAGES,
  type Improvement,
  type ImprovementsProject,
  type NodeState,
  nodePath,
  type Proposal,
  type ProposeRequest,
  proposalsPath,
  RAISE_PR_STAGE,
  type SaveRequest,
  sourceOf,
  WAITING_STAGES,
} from "../shared/improvements.js";

interface Node {
  id: string;
  stage: string;
  turn: "agent" | "human" | null;
  stage_exists: boolean;
  available_outcomes: { outcome: string; target: string }[];
}

type Reload = () => Promise<void>;
type NodeProps = { node: Node; reload: Reload };
type MessageProps = { message: { id: string; node_id: string } };
type Wrapped<P> = P & { Original: ComponentType<P> };

const STYLES = `
.imp-diff { border: 1px solid var(--border); border-radius: 6px; overflow-x: auto; font-family: ui-monospace, "Cascadia Code", Consolas, monospace; font-size: 12.5px; line-height: 1.5; }
.imp-line { display: flex; min-width: max-content; }
.imp-mark { flex: 0 0 auto; width: 20px; text-align: center; color: var(--muted); user-select: none; }
.imp-text { white-space: pre; padding-right: 8px; }
.imp-add { background: #e6f4ea; }
.imp-remove { background: #fbe9e9; }
.imp-skip { padding: 2px 20px; color: var(--muted); background: var(--canvas); font-family: system-ui, -apple-system, "Segoe UI", sans-serif; }
.imp-path { margin: 0; color: var(--text); overflow-wrap: anywhere; }
.imp-stats { display: flex; align-items: baseline; gap: 12px; font-size: 12.5px; white-space: nowrap; }
.imp-message { position: relative; }
.imp-row { border-left: 3px solid transparent; padding-left: 10px; }
.imp-plus { position: absolute; top: 8px; right: 10px; padding: 0 4px; font-size: 15px; line-height: 1; }
`;

const messageOf = (failure: unknown) => (failure instanceof Error ? failure.message : String(failure));

async function send<T>(method: string, path: string, body?: unknown): Promise<T> {
  const init: RequestInit = { method };
  if (body !== undefined) {
    init.headers = { "content-type": "application/json" };
    init.body = JSON.stringify(body);
  }
  const response = await fetch(`/api${path}`, init);
  const payload: unknown = await response.json().catch(() => null);
  if (!response.ok) {
    const message = (payload as { error?: { message?: string } } | null)?.error?.message;
    throw new Error(message ?? `Request failed (${response.status})`);
  }
  return payload as T;
}

/** Runs one action at a time, keeping its error to show. */
function useAction() {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const run = async (action: () => Promise<void>) => {
    setBusy(true);
    setError(null);
    try {
      await action();
    } catch (failure) {
      setError(messageOf(failure));
    } finally {
      setBusy(false);
    }
  };
  return { busy, error, run };
}

function ActionError({ error }: { error: string | null }) {
  return error === null ? null : (
    <p className="form-error" role="alert">
      {error}
    </p>
  );
}

/** The node's improvement: undefined until it's known, null if it isn't one. Read again whenever the page's node is. */
function useImprovement(node: Node): { improvement: Improvement | null | undefined; error: string | null } {
  const [improvement, setImprovement] = useState<Improvement | null | undefined>(undefined);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    // An answer to an earlier request mustn't replace a later one's.
    let current = true;
    send<NodeState>("GET", nodePath(node.id)).then(
      (state) => {
        if (!current) return;
        setImprovement(state.improvement);
        setError(null);
      },
      (failure: unknown) => {
        if (current) setError(messageOf(failure));
      },
    );
    return () => {
      current = false;
    };
  }, [node]);
  return { improvement, error };
}

function Diff({ proposal }: { proposal: Proposal }) {
  const lines = diffLines(proposal.current, proposal.proposed);
  const { added, removed } = diffStats(lines);
  if (added === 0 && removed === 0) return <p className="muted section-text">Same as the current file.</p>;
  return (
    <div className="imp-diff" role="table" aria-label={`Changes to ${proposal.display_path}`}>
      {withContext(lines).map((chunk, index) =>
        chunk.kind === "skipped" ? (
          <div key={`s${index}`} className="imp-skip" role="row">
            {chunk.count} unchanged line{chunk.count === 1 ? "" : "s"}
          </div>
        ) : (
          chunk.lines.map((line) => (
            <div key={`${line.oldLine ?? "-"}:${line.newLine ?? "-"}`} className={`imp-line imp-${line.kind}`} role="row">
              <span className="imp-mark" aria-hidden="true">
                {line.kind === "add" ? "+" : line.kind === "remove" ? "-" : " "}
              </span>
              <span className="imp-text">{line.text}</span>
            </div>
          ))
        ),
      )}
    </div>
  );
}

/** A file that changed after its proposal was drafted: saving it would undo that change, so it's refused. */
function StaleNote({ node, editable }: { node: Node; editable: boolean }) {
  const canRedraft = node.available_outcomes.some(({ outcome }) => outcome === "redraft");
  const ways = [canRedraft ? "Redraft to draft it again" : null, editable ? "Edit and save to keep it as it is" : null].filter(Boolean);
  return (
    <p className="section-text">
      This file has changed since the proposal was drafted, so nothing can be saved locally until it's updated. The diff is against the file as it is
      now.{ways.length > 0 ? ` ${ways.join(", or ")}.` : ""}
    </p>
  );
}

function ProposalEditor({ node, proposal, reload, onClose }: NodeProps & { proposal: Proposal; onClose: () => void }) {
  const [draft, setDraft] = useState(proposal.proposed);
  const { busy, error, run } = useAction();
  const save = () =>
    run(async () => {
      await send("PUT", proposalsPath(node.id), { path: proposal.path, content: draft } satisfies ProposeRequest);
      await reload();
      onClose();
    });
  return (
    <>
      <textarea
        autoFocus
        className="mono"
        style={{ width: "100%", fontSize: 12.5 }}
        rows={Math.min(24, Math.max(6, draft.split("\n").length + 1))}
        value={draft}
        onChange={(e) => setDraft(e.target.value)}
        aria-label={`Proposed ${proposal.display_path}`}
      />
      <div className="action-row">
        {/* A stale proposal can be saved as it is, which bases it on the file as it is now. */}
        <button type="button" disabled={busy || (draft === proposal.proposed && !proposal.stale)} onClick={() => void save()}>
          Save
        </button>
        <button type="button" className="btn-quiet" disabled={busy} onClick={onClose}>
          Cancel
        </button>
      </div>
      <ActionError error={error} />
    </>
  );
}

function ProposalPart({ node, proposal, reload }: NodeProps & { proposal: Proposal }) {
  const [editing, setEditing] = useState(false);
  const closed = CLOSED_STAGES.includes(node.stage);
  const editable = node.turn === "human" && !closed && node.stage_exists;
  const stale = proposal.stale && !closed;
  const { added, removed } = diffStats(diffLines(proposal.current, proposal.proposed));
  return (
    <section className="panel-part" aria-label={proposal.display_path}>
      <div className="section-head">
        <h3 className="imp-path mono" title={proposal.path}>
          {proposal.display_path}
        </h3>
        <span className="imp-stats muted">
          {stale ? <span style={{ color: "var(--text)" }}>Changed since drafted</span> : null}
          {proposal.current === null ? "New file" : `+${added} −${removed}`}
          {editable && !editing ? (
            <button type="button" className="btn-quiet" onClick={() => setEditing(true)}>
              Edit
            </button>
          ) : null}
        </span>
      </div>
      {stale && !editing ? <StaleNote node={node} editable={editable} /> : null}
      {editing ? <ProposalEditor node={node} proposal={proposal} reload={reload} onClose={() => setEditing(false)} /> : <Diff proposal={proposal} />}
    </section>
  );
}

/** What the improvement would change, as a diff against the real files, which stay untouched until a human saves it. */
function Proposals({ node, reload }: NodeProps) {
  const { improvement, error } = useImprovement(node);
  if (error !== null) return <ActionError error={error} />;
  if (!improvement) return null;
  const { proposals } = improvement;
  return (
    <section className="panel" aria-label="Proposed changes">
      <style>{STYLES}</style>
      <h2>Proposed changes</h2>
      <p className="muted section-text">
        {proposals.length === 0 ? "No changes proposed yet." : "Nothing is written to these files until the change is saved locally or raised as a PR."}
      </p>
      {proposals.map((proposal) => (
        <ProposalPart key={proposal.path} node={node} proposal={proposal} reload={reload} />
      ))}
    </section>
  );
}

function DescriptionWithProposals({ Original, ...props }: Wrapped<NodeProps>) {
  return (
    <>
      <Original {...props} />
      <Proposals {...props} />
    </>
  );
}

function SaveLocally({ node, proposals, reload }: NodeProps & { proposals: Proposal[] }) {
  const { busy, error, run } = useAction();
  const unsaveable =
    proposals.length === 0 ? "There are no proposed changes to save" : proposals.some((p) => p.stale) ? "A file has changed since its proposal was drafted" : null;
  const save = () =>
    run(async () => {
      const body: SaveRequest = { reviewed: proposals.map(({ path, revision }) => ({ path, revision })) };
      await send("POST", `${nodePath(node.id)}/save`, body);
      await reload();
    });
  return (
    <div className="panel-part">
      <button
        type="button"
        disabled={busy || unsaveable !== null}
        title={unsaveable ?? "Writes the proposed changes below to their real files"}
        onClick={() => void save()}
      >
        Save locally → Done
      </button>
      <ActionError error={error} />
    </div>
  );
}

/** The node's outcomes, without those that need a git repo when there isn't one, then Save locally at a human stage. */
function MovingOnWithSave({ Original, ...props }: Wrapped<NodeProps>) {
  const { node, reload } = props;
  const { improvement } = useImprovement(node);
  if (!improvement) return <Original {...props} />;
  const available_outcomes = node.available_outcomes.filter(({ target }) => improvement.repo !== null || target !== RAISE_PR_STAGE);
  const reviewing = node.turn === "human" && node.stage_exists && !WAITING_STAGES.includes(node.stage);
  return (
    <>
      <Original {...props} node={{ ...node, available_outcomes }} />
      {reviewing ? <SaveLocally node={node} proposals={improvement.proposals} reload={reload} /> : null}
    </>
  );
}

/** Whether messages on a node can be captured, asked once for all of its messages. */
const capturable = new Map<string, Promise<boolean>>();

function canCapture(node: string): Promise<boolean> {
  let answer = capturable.get(node);
  if (answer === undefined) {
    answer = send<NodeState>("GET", nodePath(node)).then((state) => state.can_capture);
    capturable.set(node, answer);
    // So that the next visit asks again.
    answer.catch(() => capturable.delete(node));
  }
  return answer;
}

/** A text box for a new improvement, then a choice between going to it and closing, which leaves you where you were. */
function Capture({ source, onClose, onCreated }: { source?: CaptureRequest["source"]; onClose: () => void; onCreated?: () => Promise<void> }) {
  const [text, setText] = useState("");
  const [created, setCreated] = useState<string | null>(null);
  const { busy, error, run } = useAction();

  if (created !== null) {
    return (
      <div style={{ marginTop: 8 }} role="group" aria-label="Improvement created">
        <p className="action-text">Improvement created. An agent is drafting it.</p>
        <div className="action-row">
          <a className="inline-link" href={`/n/${created}`}>
            Go to improvement
          </a>
          <button type="button" onClick={onClose}>
            Close
          </button>
        </div>
      </div>
    );
  }

  const confirm = () =>
    run(async () => {
      const body: CaptureRequest = { body: text, source };
      setCreated((await send<{ id: string }>("POST", `${BASE}/capture`, body)).id);
      await onCreated?.();
    });
  const blank = text.trim() === "";
  return (
    <form
      style={{ marginTop: 8 }}
      onSubmit={(event) => {
        event.preventDefault();
        if (!blank && !busy) void confirm();
      }}
    >
      <textarea
        autoFocus
        rows={3}
        style={{ width: "100%" }}
        value={text}
        onChange={(e) => setText(e.target.value)}
        placeholder="What should agents do differently?"
        aria-label="Improvement"
        onKeyDown={(event) => {
          if (event.key === "Escape" && !busy) onClose();
        }}
      />
      <div className="action-row">
        <button type="submit" disabled={busy || blank}>
          Confirm
        </button>
        <button type="button" className="btn-quiet" disabled={busy} onClick={onClose}>
          Cancel
        </button>
      </div>
      <ActionError error={error} />
    </form>
  );
}

function MessageWithCapture({ Original, ...props }: Wrapped<MessageProps>) {
  const { id, node_id } = props.message;
  const [allowed, setAllowed] = useState(false);
  const [open, setOpen] = useState(false);
  const close = useCallback(() => setOpen(false), []);
  useEffect(() => {
    // Without an answer, there's just no +.
    canCapture(node_id).then(setAllowed, () => setAllowed(false));
  }, [node_id]);

  if (!allowed) return <Original {...props} />;
  return (
    <div className="imp-message">
      <style>{STYLES}</style>
      <Original {...props} />
      <button
        type="button"
        className="btn-quiet imp-plus"
        aria-label="Add an improvement from this message"
        title="Add an improvement from this message"
        aria-expanded={open}
        onClick={() => setOpen(!open)}
      >
        +
      </button>
      {open ? <Capture source={{ node_id, message_id: id }} onClose={close} /> : null}
    </div>
  );
}

/** The improvements project, asked for once per page load, as every project's row needs it. */
let asked: Promise<ImprovementsProject> | null = null;

function askProject(): Promise<ImprovementsProject> {
  if (asked === null) {
    asked = send<ImprovementsProject>("GET", `${BASE}/project`);
    // So that the next visit asks again.
    asked.catch(() => (asked = null));
  }
  return asked;
}

/** Whether `id` is the improvements project: undefined until that's known. If it can't be, no project is. */
function useIsImprovements(id: string): boolean | undefined {
  const [project, setProject] = useState<string | null | undefined>(undefined);
  useEffect(() => {
    askProject().then(
      (answer) => setProject(answer.id),
      () => setProject(null),
    );
  }, []);
  return project === undefined ? undefined : project === id;
}

type RowProps = { project: { id: string } };

function RowUnlessImprovements({ Original, ...props }: Wrapped<RowProps>) {
  return useIsImprovements(props.project.id) === false ? <Original {...props} /> : null;
}

/** An improvement's page links to its project, so that link leads to the tab. */
function GraphUnlessImprovements({ Original }: Wrapped<object>) {
  const improvements = useIsImprovements(useParams()["projectId"] ?? "");
  if (improvements === undefined) return null;
  return improvements ? <Navigate to={BASE} replace /> : <Original />;
}

function TabsWithImprovements({ Original }: Wrapped<object>) {
  return (
    <>
      <Original />
      <NavLink to={BASE} className={({ isActive }) => `home-tab${isActive ? " home-tab-active" : ""}`}>
        Improvements
      </NavLink>
    </>
  );
}

interface ListedNode extends Node {
  title: string;
  body: string;
  created_at: string;
  invalidated_by_parent: boolean;
}

interface Listed extends ImprovementsProject {
  /** Newest first. */
  nodes: ListedNode[];
  colors: Map<string, string | null | undefined>;
}

async function loadList(): Promise<Listed> {
  const project = await send<ImprovementsProject>("GET", `${BASE}/project`);
  if (project.id === null) return { ...project, nodes: [], colors: new Map() };
  const id = encodeURIComponent(project.id);
  const [nodes, { stages }] = await Promise.all([
    send<ListedNode[]>("GET", `/projects/${id}/nodes`),
    send<{ stages: { name: string; color?: string | null }[] }>("GET", `/stages?project=${id}`),
  ]);
  return {
    ...project,
    nodes: nodes.toSorted((a, b) => b.created_at.localeCompare(a.created_at)),
    colors: new Map(stages.map(({ name, color }) => [name, color])),
  };
}

const POLL_MS = 5_000;

function useList() {
  const [list, setList] = useState<Listed | null>(null);
  const [error, setError] = useState<string | null>(null);
  const reload = useCallback(async () => {
    try {
      setList(await loadList());
      setError(null);
    } catch (failure) {
      setError(messageOf(failure));
    }
  }, []);
  useEffect(() => {
    void reload();
    const timer = setInterval(() => void reload(), POLL_MS);
    return () => clearInterval(timer);
  }, [reload]);
  return { list, error, reload };
}

const HIDE_KEY = "aop:hideFinishedImprovements";

/** Whether to hide finished improvements, remembered in this browser where it allows that. */
function useHideFinished() {
  const [hide, setHide] = useState(() => {
    try {
      return localStorage.getItem(HIDE_KEY) === "1";
    } catch {
      return false;
    }
  });
  const change = (next: boolean) => {
    setHide(next);
    try {
      localStorage.setItem(HIDE_KEY, next ? "1" : "0");
    } catch {
      // The toggle still works until the page reloads.
    }
  };
  return [hide, change] as const;
}

const isFinished = (node: ListedNode) => CLOSED_STAGES.includes(node.stage) || node.invalidated_by_parent;

function stageText(node: ListedNode): string {
  const words = node.stage.replaceAll("_", " ").replace(/\bpr\b/, "PR");
  return `${words.charAt(0).toUpperCase()}${words.slice(1)}${node.stage_exists ? "" : ": stage gone"}`;
}

function sourceText(node: ListedNode): string {
  const source = sourceOf(node.body);
  return source === null ? "" : ` · From ${source.project} › ${source.title}`;
}

/** Colour only where a human needs to act. */
function Row({ node, color }: { node: ListedNode; color: string | null | undefined }) {
  return (
    <li className="project-row imp-row" style={node.turn === "human" || !node.stage_exists ? { borderLeftColor: color ?? "#eba23f" } : undefined}>
      <Link to={`/n/${node.id}`} className="project-card">
        <span className="project-name">{node.title}</span>
        <span className="project-path">
          {stageText(node)}
          {sourceText(node)}
        </span>
      </Link>
    </li>
  );
}

function Empty({ title, children }: { title: string; children: string }) {
  return (
    <div className="empty">
      <strong>{title}</strong>
      <p className="muted">{children}</p>
    </div>
  );
}

function ImprovementsPage({ HomeTabs }: ExtensionPageProps) {
  const { list, error, reload } = useList();
  const [adding, setAdding] = useState(false);
  const [hide, setHide] = useHideFinished();
  const id = list?.id ?? null;
  const nodes = list?.nodes ?? [];
  const shown = nodes.filter((node) => !hide || !isFinished(node));
  const tools = (
    <div className="home-tools">
      <label className="graph-filter">
        <input type="checkbox" checked={hide} onChange={(e) => setHide(e.target.checked)} />
        Hide done and invalidated
      </label>
      <button type="button" onClick={() => setAdding(true)} disabled={adding}>
        New improvement
      </button>
    </div>
  );
  return (
    <div className="page page-narrow">
      <style>{STYLES}</style>
      <HomeTabs action={id === null ? null : tools} />
      <ActionError error={error} />
      {list?.problem ? <p className="settings-note">{list.problem}</p> : null}
      {adding ? <Capture onClose={() => setAdding(false)} onCreated={reload} /> : null}
      {id !== null && nodes.length === 0 && !adding ? (
        <Empty title="No improvements yet">Add one from the + beside any message, or with New improvement.</Empty>
      ) : null}
      {nodes.length > 0 && shown.length === 0 && !adding ? (
        <Empty title="Every improvement here is hidden">{`They're all done or invalidated. Turn off "Hide done and invalidated" to see them.`}</Empty>
      ) : null}
      <ul className="project-list">
        {shown.map((node) => (
          <Row key={node.id} node={node} color={list?.colors.get(node.stage)} />
        ))}
      </ul>
      {id === null ? null : (
        <p>
          <Link to={`/p/${id}/settings`} className="quiet-link">
            Project settings
          </Link>
        </p>
      )}
    </div>
  );
}

export default [
  { id: "aop.node.Description", version: 1, component: DescriptionWithProposals },
  { id: "aop.node.MovingOn", version: 1, component: MovingOnWithSave },
  { id: "aop.node.Message", version: 1, component: MessageWithCapture },
  { id: "aop.common.ExtraHomeTabs", version: 1, component: TabsWithImprovements },
  { id: "aop.projects.ProjectRow", version: 1, component: RowUnlessImprovements },
  { id: "aop.page.Graph", version: 1, component: GraphUnlessImprovements },
];

export const pages = [{ path: "/", component: ImprovementsPage }];
