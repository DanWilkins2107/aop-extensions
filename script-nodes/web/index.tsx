// Script nodes on the board: a "Script" type in the New node dialog, a "Script" card on the graph, and
// on the node's page, its script in place of the schedule editor.

import { type ComponentType, useState } from "react";
import { type Script, SCRIPT_TYPE, type NodeScript } from "../shared/scripts.js";
import { pickScript, useScripts } from "./state.js";

/** The parts of AOP's own props that the overrides read. */
interface NodeProps {
  id: string;
  type: string;
  stage: string;
}
interface StagesProps {
  stages: { name: string; turn: string; color: string | null }[];
  types: { name: string; start: string }[];
}

/** How a script node's stage reads, in place of `scheduled`. */
const SCRIPT_STAGE = { name: "script", turn: "agent", color: "#7c6f9f" };

const isScriptNode = (node: NodeProps) => node.type === SCRIPT_TYPE && node.stage === "scheduled";

const time = (iso: string) => new Date(iso).toLocaleString(undefined, { weekday: "short", hour: "2-digit", minute: "2-digit" });

function lastRunText({ last_run: run }: NodeScript): string {
  if (run === null) return "Not yet.";
  if (run.error !== null) return `${time(run.started_at)}: failed. ${run.error}`;
  const created = run.created === 0 ? "nothing to create" : `created ${run.created} ${run.created === 1 ? "child" : "children"}`;
  return `${time(run.started_at)}: ${created}.`;
}

function Running({ current, script }: { current: NodeScript; script: Script | undefined }) {
  if (script === undefined) {
    return (
      <p className="form-error" role="alert">
        {current.script} isn't in the config any more, so nothing runs.
      </p>
    );
  }
  return (
    <>
      <p className="action-text">
        Runs every {script.every_minutes} min, and creates the children it asks for. {script.description}
      </p>
      <p className="action-text">
        <code>{script.run}</code>
      </p>
      <p className="action-text">Last run: {lastRunText(current)}</p>
    </>
  );
}

/** Which script a node runs, and how it last went. */
function ScriptPanel({ node }: { node: NodeProps }) {
  const { state, error: loadError } = useScripts();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  if (state === null) return <p className="action-text muted">{loadError === null ? "Loading…" : `Scripts couldn't be loaded: ${loadError}`}</p>;

  const current = state.nodes[node.id];
  const names = state.scripts.map((script) => script.name);
  // Still listed, so the picker shows what the node has.
  const options = current === undefined || names.includes(current.script) ? names : [current.script, ...names];

  async function pick(script: string | null) {
    setBusy(true);
    try {
      await pickScript(node.id, script);
      setError(null);
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : String(failure));
    } finally {
      setBusy(false);
    }
  }

  return (
    <div>
      <label>
        Script{" "}
        <select
          style={{ width: "auto" }}
          disabled={busy}
          value={current?.script ?? ""}
          onChange={(event) => void pick(event.target.value === "" ? null : event.target.value)}
        >
          <option value="">None</option>
          {options.map((name) => (
            <option key={name}>{name}</option>
          ))}
        </select>
      </label>
      {state.problem !== null ? (
        <p className="form-error" role="alert">
          No scripts can run. {state.config_path}: {state.problem}
        </p>
      ) : null}
      {current !== undefined && state.problem === null ? (
        <Running current={current} script={state.scripts.find((script) => script.name === current.script)} />
      ) : null}
      {error !== null ? (
        <p className="form-error" role="alert">
          {error}
        </p>
      ) : null}
    </div>
  );
}

type ScheduleEditorProps = { node: NodeProps };

function ScriptOrSchedule({ Original, ...props }: ScheduleEditorProps & { Original: ComponentType<ScheduleEditorProps> }) {
  return isScriptNode(props.node) ? <ScriptPanel key={props.node.id} node={props.node} /> : <Original {...props} />;
}

type CardProps = { data: { node: NodeProps; stages: StagesProps | null } };

/** What a script node's card shows beside "Script". */
function cardDetail(current: NodeScript | undefined): string {
  if (current === undefined) return "none picked";
  return current.last_run?.error ? `${current.script} failing` : current.script;
}

function ScriptCard({ Original, ...props }: CardProps & { Original: ComponentType<CardProps> }) {
  const { state } = useScripts();
  const { node, stages } = props.data;
  const data = {
    ...props.data,
    node: { ...node, stage: SCRIPT_STAGE.name, type: state === null ? node.type : cardDetail(state.nodes[node.id]) },
    stages: stages && { ...stages, stages: [...stages.stages, SCRIPT_STAGE] },
  };
  return <Original {...props} data={data} />;
}

function Card({ Original, ...props }: CardProps & { Original: ComponentType<CardProps> }) {
  // Its own component, so only script cards poll.
  return isScriptNode(props.data.node) ? <ScriptCard Original={Original} {...props} /> : <Original {...props} />;
}

type NewNodeProps = { stages: StagesProps };

/** AOP's dialog leaves out types that start at `scheduled`, so the script type is given another start to show. The server uses the real one. */
function NewNodeWithScript({ Original, ...props }: NewNodeProps & { Original: ComponentType<NewNodeProps> }) {
  const types = props.stages.types.map((type) => (type.name === SCRIPT_TYPE ? { ...type, start: SCRIPT_STAGE.name } : type));
  return <Original {...props} stages={{ ...props.stages, types }} />;
}

export default [
  { id: "aop.common.NewNodeDialog", version: 1, component: NewNodeWithScript },
  { id: "aop.graph.StageCard", version: 1, component: Card },
  { id: "aop.node.ScheduleEditor", version: 1, component: ScriptOrSchedule },
];
