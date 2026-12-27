// An Evidence panel under a node's description: the files an agent uploaded, one at a time, flicked
// through with prev and next or the arrow keys. Each has approve and reject buttons and a comment.
// "Post review" sends the verdicts to the node's messages, where the next stage's agent reads them.
// "Mark viewed" folds the panel to one line until a file is uploaded after it.
// Files an agent hid are left out of all that, behind an "N hidden" button.

import { type ComponentType, useCallback, useEffect, useState } from "react";
import { BASE, hasNew, type Item, reviewText, type Status, type VerdictRequest, type Viewed, visible } from "../shared/evidence.js";

type DescriptionProps = { node: { id: string; stage: string }; reload: () => Promise<void> };

/** The stage where the panel shows even with nothing uploaded, so it's clear nothing was. */
const REVIEW_STAGE = "prototype_review";

const api = "/api";
const itemsUrl = (node: string) => `${api}${BASE}/nodes/${encodeURIComponent(node)}/items`;
const viewedUrl = (node: string) => `${api}${BASE}/nodes/${encodeURIComponent(node)}/viewed`;
/** A video's opens at its start. */
const fileUrl = (node: string, item: Item) => `${itemsUrl(node)}/${item.id}/file${item.start ? `#t=${item.start}` : ""}`;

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

/** Plays from `start`, and goes back there if the reviewer scrubs or replays from before it. */
function Video({ src, start }: { src: string; start: number }) {
  return (
    <video
      src={src}
      controls
      style={PREVIEW}
      onSeeking={(e) => {
        // The browser may land a hair before the time it's given.
        if (e.currentTarget.currentTime < start - 0.05) e.currentTarget.currentTime = start;
      }}
    />
  );
}

function Preview({ node, item }: { node: string; item: Item }) {
  const src = fileUrl(node, item);
  if (item.kind === "video") return <Video src={src} start={item.start ?? 0} />;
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

/** The file's name, verdict and caption, then the file itself. */
function FileView({ node, item }: { node: string; item: Item }) {
  const status = item.verdict?.status;
  return (
    <>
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
    </>
  );
}

const CARD = { padding: "12px 0", borderTop: "1px solid var(--hairline)" } as const;

/** The files an agent hid, folded to a count until opened. They're to look back at, not to review. */
function Hidden({ node, items }: { node: string; items: Item[] }) {
  const [open, setOpen] = useState(false);
  if (items.length === 0) return null;
  return (
    <>
      <button type="button" className="btn-quiet" aria-expanded={open} onClick={() => setOpen(!open)}>
        {`${items.length} hidden ${open ? "▴" : "▸"}`}
      </button>
      {open
        ? items.map((item) => (
            <div key={item.id} style={CARD}>
              <FileView node={node} item={item} />
              {item.verdict?.comment ? <p className="section-text">{item.verdict.comment}</p> : null}
            </div>
          ))
        : null}
    </>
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
    <div style={CARD}>
      <FileView node={node} item={item} />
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
    </div>
  );
}

function Evidence({ node, reload }: DescriptionProps) {
  const [all, setAll] = useState<Item[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [posted, setPosted] = useState(false);
  const [viewedAt, setViewedAt] = useState<string | null>(null);
  // Opened by hand while nothing's new.
  const [opened, setOpened] = useState(false);

  const load = useCallback(async () => {
    try {
      const [list, viewed] = await Promise.all([send<Item[]>("GET", itemsUrl(node.id)), send<Viewed>("GET", viewedUrl(node.id))]);
      setAll(list);
      setViewedAt(viewed.viewed_at);
      setError(null);
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : String(failure));
    }
  }, [node.id]);

  // The node's page passes a new `node` after any change, an upload included.
  useEffect(() => {
    void load();
  }, [load, node]);

  const items = visible(all ?? []);
  const count = items.length;
  const [index, setIndex] = useState(0);
  // The index stays put when files are added, hidden or cleared, so keep it in range.
  const last = Math.max(count - 1, 0);
  const shown = Math.min(index, last);
  const step = useCallback((by: number) => setIndex((at) => Math.min(Math.max(Math.min(at, last) + by, 0), last)), [last]);

  // Left and right flick through, unless the reviewer is typing.
  useEffect(() => {
    if (count < 2) return;
    function onKey(event: KeyboardEvent) {
      const target = event.target as HTMLElement | null;
      if (target?.closest("input, textarea, select, [contenteditable='true']")) return;
      if (event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
      if (event.key === "ArrowLeft") step(-1);
      else if (event.key === "ArrowRight") step(1);
      else return;
      event.preventDefault();
    }
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [count, step]);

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
  if (all === null) return null;
  const hidden = <Hidden node={node.id} items={all.filter((item) => item.hidden)} />;
  if (items.length === 0) {
    if (all.length === 0 && node.stage !== REVIEW_STAGE) return null;
    return (
      <section className="panel" aria-label="Evidence">
        <h2>Evidence</h2>
        <p className="muted section-text">{all.length === 0 ? "No prototypes uploaded." : "Nothing to review."}</p>
        {hidden}
      </section>
    );
  }

  const saved = (item: Item) => {
    setPosted(false);
    setAll((before) => (before ?? []).map((other) => (other.id === item.id ? item : other)));
  };

  async function post() {
    try {
      await send("POST", `${api}/nodes/${encodeURIComponent(node.id)}/messages`, { body: reviewText(items) });
      setPosted(true);
      await reload();
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : String(failure));
    }
  }

  async function markViewed() {
    try {
      setViewedAt((await send<Viewed>("PUT", viewedUrl(node.id))).viewed_at);
      setOpened(false);
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : String(failure));
    }
  }

  const fresh = hasNew(items, viewedAt);
  if (!fresh && !opened) {
    return (
      <section className="panel" aria-label="Evidence">
        <button type="button" className="btn-quiet" aria-expanded={false} onClick={() => setOpened(true)}>
          {`Evidence: ${items.length} ${items.length === 1 ? "file" : "files"}, all viewed ▸`}
        </button>
      </section>
    );
  }

  const reviewed = items.filter((item) => item.verdict !== null).length;
  const item = items[shown] as Item;
  return (
    <section className="panel" aria-label="Evidence">
      <div className="section-head">
        <h2>
          Evidence <span className="muted">{`${reviewed}/${items.length} reviewed`}</span>
        </h2>
        <div className="action-row" style={{ marginTop: 0 }}>
          <button type="button" className="btn-quiet" disabled={reviewed === 0 || posted} onClick={() => void post()}>
            {posted ? "Posted" : "Post review"}
          </button>
          {fresh ? (
            <button type="button" className="btn-quiet" onClick={() => void markViewed()}>
              Mark viewed
            </button>
          ) : (
            <button type="button" className="btn-quiet" aria-expanded={true} onClick={() => setOpened(false)}>
              Fold ▴
            </button>
          )}
        </div>
      </div>
      {items.length > 1 ? (
        <div className="action-row" style={{ alignItems: "center" }}>
          <button type="button" className="btn-quiet" disabled={shown === 0} onClick={() => step(-1)} aria-label="Previous file">
            ‹ Prev
          </button>
          <span className="muted" aria-live="polite">{`${shown + 1} of ${items.length}`}</span>
          <button type="button" className="btn-quiet" disabled={shown === items.length - 1} onClick={() => step(1)} aria-label="Next file">
            Next ›
          </button>
        </div>
      ) : null}
      <Card key={item.id} node={node.id} item={item} onSaved={saved} />
      {hidden}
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
