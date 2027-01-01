// Each subscription in the top bar, beside the agent limit: how much of its limits is used, or when a full
// one resets. They lead to the subscriptions page, as does its tab on the home page.

import type { ComponentType } from "react";
import { Link, NavLink } from "react-router-dom";
import { BASE, label, type State, tooltip } from "../shared/subscriptions.js";
import { send, usePolled } from "./api.js";
import { SubscriptionsPage } from "./page.js";

const loadState = () => send<State>("GET", "/state");

function Subscriptions() {
  const { data, now } = usePolled(loadState);
  if (data === null) return null;
  const { path, problem, holding, subscriptions } = data;
  return (
    <>
      {problem !== null && (
        <Link to={BASE} className="agent-limit" title={`${path}\n${problem}`}>
          <span className="agent-limit-label">{holding ? "subscriptions.yaml is wrong: no agents start" : "subscriptions.yaml is wrong: using the last settings"}</span>
        </Link>
      )}
      {subscriptions.map((one) => (
        <Link key={one.name} to={BASE} className="agent-limit" title={tooltip(one, now)}>
          <span className="agent-limit-label">{label(one, now)}</span>
        </Link>
      ))}
      {problem === null && subscriptions.length === 0 && (
        <Link to={BASE} className="quiet-link">
          Subscriptions
        </Link>
      )}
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

function TabsWithSubscriptions({ Original }: { Original: ComponentType<object> }) {
  return (
    <>
      <Original />
      <NavLink to={BASE} className={({ isActive }) => `home-tab${isActive ? " home-tab-active" : ""}`}>
        Subscriptions
      </NavLink>
    </>
  );
}

export default [
  { id: "aop.common.AgentLimit", version: 1, component: AgentLimitWithSubscriptions },
  { id: "aop.common.ExtraHomeTabs", version: 1, component: TabsWithSubscriptions },
];

export const pages = [{ path: "/", component: SubscriptionsPage }];
