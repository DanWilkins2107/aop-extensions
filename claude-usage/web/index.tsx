// Claude's usage in the top bar, beside the agent limit: how much of the 5-hour limit is used, when it
// resets, and what today's agents cost. The weekly limit is in the tooltip.

import { type ComponentType, useEffect, useState } from "react";
import { BASE, label, tooltip, type Usage } from "../shared/usage.js";

const POLL_MS = 60_000;

function ClaudeUsage() {
  const [usage, setUsage] = useState<Usage | null>(null);
  // Set on every poll, even a failed one, so the age and the reset stay right.
  const [now, setNow] = useState(Date.now);

  useEffect(() => {
    const load = async () => {
      const latest = await fetch(`/api${BASE}/usage`).then(
        (response) => (response.ok ? (response.json() as Promise<Usage>) : null),
        () => null,
      );
      if (latest) setUsage(latest);
      setNow(Date.now());
    };
    void load();
    const timer = setInterval(() => void load(), POLL_MS);
    return () => clearInterval(timer);
  }, []);

  if (usage === null) return null;
  return (
    <span className="agent-limit" title={tooltip(usage, now)}>
      <span className="agent-limit-label">{label(usage, now)}</span>
    </span>
  );
}

/** The usage, then the agent limit. */
function AgentLimitWithClaudeUsage({ Original, ...props }: { Original: ComponentType<object> }) {
  return (
    <>
      <ClaudeUsage />
      <Original {...props} />
    </>
  );
}

export default [{ id: "aop.common.AgentLimit", version: 1, component: AgentLimitWithClaudeUsage }];
