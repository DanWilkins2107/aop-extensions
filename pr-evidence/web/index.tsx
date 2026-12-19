// An Evidence panel under a node's description: each file an agent uploaded, shown in place, with
// approve and reject buttons and a comment. "Post review" sends the verdicts to the node's messages,
// where the next stage's agent reads them.

import { type ComponentType, useCallback, useEffect, useState } from "react";
import { BASE, type Item, reviewText, type Status, type VerdictRequest } from "../shared/evidence.js";

type DescriptionProps = { node: { id: string }; reload: () => Promise<void> };

const api = "/api";
const itemsUrl = (node: string) => `${api}${BASE}/nodes/${encodeURIComponent(node)}/items`;
const fileUrl = (node: string, item: Item) => `${itemsUrl(node)}/${item.id}/file`;

async function send<T>(method: string, url: string, body?: unknown): Promise<T> {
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
  return payload as T;
}

const PREVIEW = { width: "100%", maxHeight: 420, border: "1px solid var(--border)", borderRadius: 6, background: "white" } as const;

function Preview({ node, item }: { node: string; item: Item }) {
  const src = fileUrl(node, item);
  if (item.kind === "video") return <video src={src} controls style={PREVIEW} />;
  if (item.kind === "html") {
    // No allow-same-origin: the prototype's scripts run, but can't reach AOP's API.
    return <iframe src={src} title={item.name} sandbox="allow-scripts" style={{ ...PREVIEW, height: 420 }} />;
  }
  return (
    <a href={src} target="_blank" rel="noreferrer">
      <img src={src} alt={item.caption || item.name} style={{ ...PREVIEW, objectFit: "contain" }} />
    </a>
  );
}

function Card({ node, item, onSaved }: { node: string; item: Item; onSaved: (item: Item) => void }) {
  const [comment, setComment] = useState(item.verdict?.comment ?? "");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => setComment(item.verdict?.comment ?? ""), [item.id, item.verdict?.comment]);

  async function judge(status: Status | null) {
    setBusy(true);
    setError(null);
    try {
      const body: VerdictRequest = { status, comment };
      onSaved(await send<Item>("PUT", `${itemsUrl(node)}/${item.id}/verdict`, body));
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : String(failure));
    } finally {
      setBusy(false);
    }
  }

  const status = item.verdict?.status;
  return (
    <li style={{ listStyle: "none", padding: "12px 0", borderTop: "1px solid var(--hairline)" }}>
      <div className="section-head">
        <h3 style={{ fontSize: 13, margin: 0 }}>
          <a href={fileUrl(node, item)} target="_blank" rel="noreferrer">
            {item.name}
          </a>
        </h3>
        <span className={status === undefined ? "muted" : undefined} style={{ fontWeight: 600, color: status === "approved" ? "#1a7f37" : status === "rejected" ? "#cf222e" : undefined }}>
          {status === undefined ? "Not reviewed" : status === "approved" ? "Approved" : "Rejected"}
        </span>
      </div>
      {item.caption ? <p className="muted section-text">{item.caption}</p> : null}
      <Preview node={node} item={item} />
      <textarea rows={2} value={comment} placeholder="Comment" aria-label={`Comment on ${item.name}`} onChange={(e) => setComment(e.target.value)} style={{ marginTop: 8 }} />
      <div className="action-row">
        <button type="button" disabled={busy} onClick={() => void judge("approved")}>
          Approve
        </button>
        <button type="button" disabled={busy} onClick={() => void judge("rejected")}>
          Reject
        </button>
        {status !== undefined ? (
          <button type="button" className="btn-quiet" disabled={busy} onClick={() => void judge(null)}>
            Clear
          </button>
        ) : null}
      </div>
      {error ? (
        <p className="form-error" role="alert">
          {error}
        </p>
      ) : null}
    </li>
  );
}

function Evidence({ node, reload }: DescriptionProps) {
  const [items, setItems] = useState<Item[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [posted, setPosted] = useState(false);

  const load = useCallback(async () => {
    try {
      setItems(await send<Item[]>("GET", itemsUrl(node.id)));
      setError(null);
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : String(failure));
    }
  }, [node.id]);

  // The node's page passes a new `node` after any change, an upload included.
  useEffect(() => {
    void load();
  }, [load, node]);

  if (error !== null) {
    return (
      <section className="panel" aria-label="Evidence">
        <h2>Evidence</h2>
        <p className="form-error" role="alert">
          {error}
        </p>
      </section>
    );
  }
  if (items === null || items.length === 0) return null;

  const saved = (item: Item) => {
    setPosted(false);
    setItems((all) => (all ?? []).map((other) => (other.id === item.id ? item : other)));
  };

  async function post() {
    try {
      await send("POST", `${api}/nodes/${encodeURIComponent(node.id)}/messages`, { body: reviewText(items ?? []) });
      setPosted(true);
      await reload();
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : String(failure));
    }
  }

  const reviewed = items.filter((item) => item.verdict !== null).length;
  return (
    <section className="panel" aria-label="Evidence">
      <div className="section-head">
        <h2>
          Evidence <span className="muted">{`${reviewed}/${items.length} reviewed`}</span>
        </h2>
        <button type="button" className="btn-quiet" disabled={reviewed === 0 || posted} onClick={() => void post()}>
          {posted ? "Posted" : "Post review"}
        </button>
      </div>
      <ul style={{ padding: 0, margin: 0 }}>
        {items.map((item) => (
          <Card key={item.id} node={node.id} item={item} onSaved={saved} />
        ))}
      </ul>
    </section>
  );
}

/** The node's description, then its evidence. */
function DescriptionWithEvidence({ Original, ...props }: DescriptionProps & { Original: ComponentType<DescriptionProps> }) {
  return (
    <>
      <Original {...props} />
      <Evidence {...props} />
    </>
  );
}

export default [{ id: "aop.node.Description", version: 1, component: DescriptionWithEvidence }];
