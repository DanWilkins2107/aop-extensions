// Evidence on disk, one folder per node: its files, and `index.json` listing them in upload order.
// Only the server process writes here, one synchronous call at a time.

import { randomUUID } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { basename, join, resolve } from "node:path";
import { type Item, MAX_BYTES, type Status, typeOf } from "../shared/evidence.js";

/** A request the store refuses, with the HTTP status to answer it with. */
export class Refusal extends Error {
  constructor(
    readonly status: 400 | 404 | 413,
    message: string,
  ) {
    super(message);
  }
}

/** The extension's folder under AOP's state directory, as AOP itself finds that. */
export function defaultRoot(env: NodeJS.ProcessEnv = process.env): string {
  const home = env["AOP_HOME"] ? resolve(env["AOP_HOME"]) : join(homedir(), ".aop");
  return join(home, "ext-data", "pr-evidence");
}

const ID = /^[0-9a-zA-Z][0-9a-zA-Z-]{0,63}$/;

function checkedId(id: string, what: string): string {
  if (!ID.test(id)) throw new Refusal(400, `${what} "${id}" isn't an ID`);
  return id;
}

/** A plain file name: no folders, nothing but letters, digits, dots, dashes, underscores and spaces. */
function cleanName(name: string): string {
  const base = basename(name.replaceAll("\\", "/")).trim();
  if (!/^[\w .-]{1,120}$/.test(base) || base.startsWith(".")) {
    throw new Refusal(400, `"${name}" must be a plain file name of up to 120 letters, digits, spaces, dots, dashes and underscores`);
  }
  return base;
}

export interface Upload {
  name: string;
  data: string;
  caption?: string;
  runId: string | null;
}

export function createStore(root: string = defaultRoot()) {
  const dirOf = (node: string) => join(root, checkedId(node, "Node"));
  const indexOf = (node: string) => join(dirOf(node), "index.json");
  const fileOf = (node: string, item: Item) => join(dirOf(node), `${item.id}${item.name.slice(item.name.lastIndexOf("."))}`);

  function list(node: string): Item[] {
    const index = indexOf(node);
    if (!existsSync(index)) return [];
    return (JSON.parse(readFileSync(index, "utf8")) as { items: Item[] }).items;
  }

  function save(node: string, items: Item[]): void {
    mkdirSync(dirOf(node), { recursive: true });
    const index = indexOf(node);
    writeFileSync(`${index}.tmp`, `${JSON.stringify({ items }, null, 2)}\n`);
    renameSync(`${index}.tmp`, index);
  }

  function find(node: string, id: string): { items: Item[]; at: number } {
    checkedId(id, "Item");
    const items = list(node);
    const at = items.findIndex((item) => item.id === id);
    if (at < 0) throw new Refusal(404, `Node ${node} has no evidence ${id}`);
    return { items, at };
  }

  return {
    list,

    /** Adds the file, replacing any of the same name, whose verdict goes with it. */
    upload(node: string, { name, data, caption, runId }: Upload): Item {
      const clean = cleanName(name);
      const type = typeOf(clean);
      if (type === null) throw new Refusal(400, `"${clean}" isn't a type taken: png, jpg, gif, webp, svg, mp4, webm or html`);
      if (!/^[A-Za-z0-9+/]*={0,2}$/.test(data)) throw new Refusal(400, "data must be the file's bytes in base64");
      const bytes = Buffer.from(data, "base64");
      if (bytes.length === 0) throw new Refusal(400, `"${clean}" is empty`);
      if (bytes.length > MAX_BYTES) throw new Refusal(413, `"${clean}" is ${bytes.length} bytes, over the ${MAX_BYTES / (1024 * 1024)} MB limit`);

      const item: Item = {
        id: randomUUID(),
        name: clean,
        ...type,
        size: bytes.length,
        caption: caption?.trim() ?? "",
        uploaded_at: new Date().toISOString(),
        run_id: runId,
        verdict: null,
      };
      const items = list(node);
      const old = items.findIndex((other) => other.name === clean);
      mkdirSync(dirOf(node), { recursive: true });
      writeFileSync(fileOf(node, item), bytes);
      if (old >= 0) {
        rmSync(fileOf(node, items[old]!), { force: true });
        items[old] = item;
      } else {
        items.push(item);
      }
      save(node, items);
      return item;
    },

    /** The item and its bytes. */
    file(node: string, id: string): { item: Item; bytes: Buffer } {
      const { items, at } = find(node, id);
      const item = items[at]!;
      const path = fileOf(node, item);
      if (!existsSync(path)) throw new Refusal(404, `Evidence ${id}'s file is missing`);
      return { item, bytes: readFileSync(path) };
    },

    /** Sets or, with a null status, clears the item's verdict. */
    judge(node: string, id: string, status: Status | null, comment: string): Item {
      const { items, at } = find(node, id);
      const item: Item = { ...items[at]!, verdict: status === null ? null : { status, comment: comment.trim(), at: new Date().toISOString() } };
      items[at] = item;
      save(node, items);
      return item;
    },
  };
}

export type Store = ReturnType<typeof createStore>;
