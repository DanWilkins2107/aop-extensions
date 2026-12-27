// Evidence on disk, one folder per node: its files, and `index.json` listing them in upload order.
// Only the server process writes here, one synchronous call at a time.

import { randomUUID } from "node:crypto";
import { appendFileSync, existsSync, mkdirSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { basename, dirname, join, resolve } from "node:path";
import { type Item, MAX_ANY, MAX_BYTES, mb, PART_BYTES, type PartResponse, type Status, typeOf, type Viewed, visible } from "../shared/evidence.js";
import { secondsOf } from "./duration.js";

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

/** A file sent whole as `data`, or in parts already sent to `upload`. */
export type Upload = { name: string; caption?: string; start?: number; runId: string | null } & ({ data: string } | { upload: string });

function decoded(data: string): Buffer {
  if (!/^[A-Za-z0-9+/]*={0,2}$/.test(data)) throw new Refusal(400, "data must be the file's bytes in base64");
  return Buffer.from(data, "base64");
}

/** Refuses a `start` that isn't inside the video. */
function checkStart(start: number, { name, kind, mime }: Pick<Item, "name" | "kind" | "mime">, bytes: Buffer): void {
  if (kind !== "video") throw new Refusal(400, `"${name}" isn't a video, so it can't have a start`);
  if (!Number.isFinite(start) || start < 0) throw new Refusal(400, "start must be 0 or more seconds");
  if (start === 0) return;
  const seconds = secondsOf(bytes, mime);
  if (seconds === null) throw new Refusal(400, `Can't set a start: "${name}" doesn't say how long it is`);
  if (start >= seconds) throw new Refusal(400, `start is ${start} seconds, but "${name}" is only ${seconds.toFixed(1)} seconds long`);
}

export function createStore(root: string = defaultRoot()) {
  const dirOf = (node: string) => join(root, checkedId(node, "Node"));
  const indexOf = (node: string) => join(dirOf(node), "index.json");
  const viewedOf = (node: string) => join(dirOf(node), "viewed.json");
  const fileOf = (node: string, item: Item) => join(dirOf(node), `${item.id}${item.name.slice(item.name.lastIndexOf("."))}`);
  // Parts of a file still being sent. Clearing the node's evidence drops them too.
  const partOf = (node: string, upload: string) => join(dirOf(node), ".parts", checkedId(upload, "Upload"));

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

    /** Adds one part of a file too big for one request, starting a new upload when `upload` is null. */
    part(node: string, upload: string | null, data: string): PartResponse {
      const bytes = decoded(data);
      if (bytes.length === 0) throw new Refusal(400, "A part can't be empty");
      if (bytes.length > PART_BYTES) throw new Refusal(413, `A part is at most ${mb(PART_BYTES)}`);
      const id = upload ?? randomUUID();
      const path = partOf(node, id);
      if (upload !== null && !existsSync(path)) throw new Refusal(404, `Node ${node} has no upload ${upload}`);
      const size = (upload === null ? 0 : statSync(path).size) + bytes.length;
      if (size > MAX_ANY) {
        rmSync(path, { force: true });
        throw new Refusal(413, `The file is over the ${mb(MAX_ANY)} limit`);
      }
      mkdirSync(dirname(path), { recursive: true });
      appendFileSync(path, bytes);
      return { upload: id, size };
    },

    /** Adds the file, replacing any of the same name, whose verdict goes with it. The new one isn't hidden, even if the old one was. */
    upload(node: string, upload: Upload): Item {
      const { name, caption, start, runId } = upload;
      const clean = cleanName(name);
      const type = typeOf(clean);
      if (type === null) throw new Refusal(400, `"${clean}" isn't a type taken: png, jpg, gif, webp, svg, mp4, webm or html`);
      const uploadId = "upload" in upload ? upload.upload : null;
      const part = uploadId !== null ? partOf(node, uploadId) : null;
      if (part !== null && !existsSync(part)) throw new Refusal(404, `Node ${node} has no upload ${uploadId}`);
      const size = part !== null ? statSync(part).size : null;
      const bytes = "data" in upload ? decoded(upload.data) : null;
      const length = size ?? bytes!.length;
      if (length === 0) throw new Refusal(400, `"${clean}" is empty`);
      const max = MAX_BYTES[type.kind];
      if (length > max) {
        if (part !== null) rmSync(part, { force: true });
        throw new Refusal(413, `"${clean}" is ${length} bytes, over the ${mb(max)} limit for ${type.kind === "html" ? "html" : `${type.kind}s`}`);
      }
      if (start !== undefined) {
        try {
          checkStart(start, { name: clean, ...type }, bytes ?? readFileSync(part!));
        } catch (error) {
          if (part !== null) rmSync(part, { force: true });
          throw error;
        }
      }

      const item: Item = {
        id: randomUUID(),
        name: clean,
        ...type,
        size: length,
        caption: caption?.trim() ?? "",
        uploaded_at: new Date().toISOString(),
        run_id: runId,
        verdict: null,
        ...(start ? { start } : {}),
      };
      const items = list(node);
      const old = items.findIndex((other) => other.name === clean);
      mkdirSync(dirOf(node), { recursive: true });
      if (part !== null) renameSync(part, fileOf(node, item));
      else writeFileSync(fileOf(node, item), bytes!);
      if (old >= 0) {
        rmSync(fileOf(node, items[old]!), { force: true });
        items[old] = item;
      } else {
        items.push(item);
      }
      save(node, items);
      return item;
    },

    /** Removes the node's evidence whose names start with `prefix`, or all of it, returning how many files went. */
    clear(node: string, prefix = ""): number {
      const items = list(node);
      if (prefix === "") {
        rmSync(dirOf(node), { recursive: true, force: true });
        return items.length;
      }
      const [gone, kept] = [items.filter((item) => item.name.startsWith(prefix)), items.filter((item) => !item.name.startsWith(prefix))];
      if (gone.length === 0) return 0;
      for (const item of gone) rmSync(fileOf(node, item), { force: true });
      save(node, kept);
      return gone.length;
    },

    /** Hides the node's evidence whose names start with `prefix`, returning how many files that newly hid. */
    hide(node: string, prefix: string): number {
      if (prefix === "") throw new Refusal(400, "prefix can't be empty");
      const items = list(node);
      const hiding = visible(items).filter((item) => item.name.startsWith(prefix));
      if (hiding.length === 0) return 0;
      for (const item of hiding) item.hidden = true;
      save(node, items);
      return hiding.length;
    },

    /** The item and its bytes. */
    file(node: string, id: string): { item: Item; bytes: Buffer } {
      const { items, at } = find(node, id);
      const item = items[at]!;
      const path = fileOf(node, item);
      if (!existsSync(path)) throw new Refusal(404, `Evidence ${id}'s file is missing`);
      return { item, bytes: readFileSync(path) };
    },

    /** Sets where the video starts playing. Its verdict stays, since the file is the same. */
    setStart(node: string, id: string, start: number): Item {
      const { item: old, bytes } = this.file(node, id);
      checkStart(start, old, bytes);
      const { items, at } = find(node, id);
      const item: Item = { ...old, start };
      if (start === 0) delete item.start;
      items[at] = item;
      save(node, items);
      return item;
    },

    /** When the node's evidence was last marked viewed. */
    viewed(node: string): Viewed {
      const path = viewedOf(node);
      if (!existsSync(path)) return { viewed_at: null };
      return JSON.parse(readFileSync(path, "utf8")) as Viewed;
    },

    /** Marks the node's evidence viewed now. Files uploaded later count as new. */
    markViewed(node: string): Viewed {
      const viewed: Viewed = { viewed_at: new Date().toISOString() };
      mkdirSync(dirOf(node), { recursive: true });
      writeFileSync(viewedOf(node), `${JSON.stringify(viewed)}\n`);
      return viewed;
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
