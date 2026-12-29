// Each subscription in the top bar, beside the agent limit: how much of its limits is used, or when a full one resets.

import { type ComponentType, useEffect, useState } from "react";
import { BASE, label, type State, tooltip } from "../shared/subscriptions.js";

const POLL_MS = 30_000;

function Subscriptions() {
  const [state, setState] = useState<State | null>(null);
  // Set on every poll, even a failed one, so the resets stay right.
  const [now, setNow] = useState(Date.now);

  useEffect(() => {
    const load = async () => {
      const latest = await fetch(`/api${BASE}/state`).then(
        (response) => (response.ok ? (response.json() as Promise<State>) : null),
        () => null,
      );
      if (latest) setState(latest);
      setNow(Date.now());
    };
    void load();
    const timer = setInterval(() => void load(), POLL_MS);
    return () => clearInterval(timer);
  }, []);

  if (state === null) return null;
  const { path, problem, holding, subscriptions } = state;
  return (
    <>
      {problem !== null && (
        <span className="agent-limit" title={`${path}\n${problem}`}>
          <span className="agent-limit-label">{holding ? "subscriptions.yaml is wrong: no agents start" : "subscriptions.yaml is wrong: using the last settings"}</span>
        </span>
      )}
      {subscriptions.map((one) => (
        <span key={one.name} className="agent-limit" title={tooltip(one, now)}>
          <span className="agent-limit-label">{label(one, now)}</span>
        </span>
      ))}
    </>
  );
}

/** The subscriptions, then the agent limit. */
function AgentLimitWithSubscriptions({ Original, ...props }: { Original: ComponentType<object> }) {
  return (
    <>
      <Subscriptions />
      <Original {...props} />
    </>
  );
}

export default [{ id: "aop.common.AgentLimit", version: 1, component: AgentLimitWithSubscriptions }];
