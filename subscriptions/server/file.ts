// The page's edits to `subscriptions.yaml`: its whole text, or one subscription's limits, changed in
// place so the file's comments stay.

import { randomUUID } from "node:crypto";
import { mkdirSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import { isDeepStrictEqual } from "node:util";
import { isMap, parseDocument } from "yaml";
import { type FileView, LIMIT_NAMES, type OwnLimits, type SaveFileRequest, type SaveLimitsRequest } from "../shared/subscriptions.js";
import { DEFAULT_MAX, parseSource } from "./config.js";

/** An edit that isn't saved, and why. */
export class Refusal extends Error {
  constructor(
    readonly status: 400 | 409,
    message: string,
  ) {
    super(message);
  }
}

type Source = ReturnType<typeof parseSource>;

const messageOf = (error: unknown) => (error instanceof Error ? error.message : String(error));

function parsed(content: string): Source {
  try {
    return parseSource(content);
  } catch (error) {
    throw new Refusal(400, `Not saved: ${messageOf(error)}`);
  }
}

const ownLimits = ({ max, max_agents }: Source["subscriptions"][number]): OwnLimits => ({
  max: { five_hour: max.five_hour ?? null, weekly: max.weekly ?? null },
  max_agents: max_agents ?? null,
});

/** `content` with the limits of the subscription at `index` changed. */
function withLimits(content: string, index: number, before: OwnLimits, after: OwnLimits): string {
  const doc = parseDocument(content);
  const at = ["subscriptions", index];
  const set = (path: (string | number)[], value: number | null) => (value === null ? doc.deleteIn(path) : doc.setIn(path, value));

  if (after.max_agents !== before.max_agents) set([...at, "max_agents"], after.max_agents);
  if (!isDeepStrictEqual(after.max, before.max)) {
    const own = Object.fromEntries(LIMIT_NAMES.flatMap((name) => (after.max[name] === null ? [] : [[name, after.max[name]]])));
    if (Object.keys(own).length === 0) doc.deleteIn([...at, "max"]);
    else if (!isMap(doc.getIn([...at, "max"]))) doc.setIn([...at, "max"], doc.createNode(own, { flow: true }));
    else for (const name of LIMIT_NAMES) if (after.max[name] !== before.max[name]) set([...at, "max", name], after.max[name]);
  }
  const text = doc.toString({ lineWidth: 0 });
  return content.includes("\r\n") ? text.replace(/\r?\n/g, "\r\n") : text;
}

/** Whether `after` differs from `source` only in the limits at `index`, which are now `limits`. */
function changesOnly(source: Source, after: Source, index: number, limits: OwnLimits): boolean {
  const rest = (from: Source) => ({ ...from, subscriptions: from.subscriptions.map((one, i) => (i === index ? { ...one, max: null, max_agents: null } : one)) });
  const changed = after.subscriptions[index];
  return changed !== undefined && isDeepStrictEqual(ownLimits(changed), limits) && isDeepStrictEqual(rest(after), rest(source));
}

export function createFile(path: string) {
  const read = (): string | null => (statSync(path, { throwIfNoEntry: false }) === undefined ? null : readFileSync(path, "utf8"));

  /** Replaces the file in one step, so an agent starting never reads half of it. */
  const write = (content: string): void => {
    const temp = `${path}.${randomUUID()}.tmp`;
    try {
      mkdirSync(dirname(path), { recursive: true });
      // `env` can hold secrets, so the file stays as private as it was.
      const mode = statSync(path, { throwIfNoEntry: false })?.mode ?? 0o600;
      writeFileSync(temp, content, { flag: "wx", mode });
      renameSync(temp, path);
    } catch (error) {
      rmSync(temp, { force: true });
      throw new Refusal(409, `Couldn't write ${path}: ${messageOf(error)}`);
    }
  };

  return {
    view(): FileView {
      const content = read();
      let source: Source | null = null;
      try {
        source = content === null ? null : parseSource(content);
      } catch {
        // The page shows what's wrong from `/state`.
      }
      return {
        path,
        content,
        defaults: { five_hour: source?.max.five_hour ?? DEFAULT_MAX, weekly: source?.max.weekly ?? DEFAULT_MAX },
        limits: Object.fromEntries((source?.subscriptions ?? []).map((one) => [one.name, ownLimits(one)])),
      };
    },

    save({ content, base }: SaveFileRequest): void {
      if (read() !== base) throw new Refusal(409, `${path} has changed since you began editing. Nothing was saved. Copy your changes, cancel, then edit again.`);
      parsed(content);
      write(content);
    },

    saveLimits({ name, limits, base }: SaveLimitsRequest): void {
      const content = read() ?? "";
      const source = parsed(content);
      const index = source.subscriptions.findIndex((one) => one.name === name);
      const one = source.subscriptions[index];
      if (one === undefined) throw new Refusal(409, `${path} no longer has a subscription named "${name}". Nothing was saved.`);
      const before = ownLimits(one);
      if (!isDeepStrictEqual(before, base)) throw new Refusal(409, `The limits of "${name}" have changed since you began editing. Nothing was saved. Cancel, then edit again.`);

      let next: string | null = null;
      try {
        const edited = withLimits(content, index, before, limits);
        // YAML anchors can share one value between subscriptions, so an edit could reach further than this one.
        if (changesOnly(source, parseSource(edited), index, limits)) next = edited;
      } catch {
        // Such as removing a value that an alias elsewhere needs.
      }
      if (next === null) throw new Refusal(409, `Not saved: ${path} is written in a way that can't be changed here. Edit its text instead.`);
      write(next);
    },
  };
}

export type SubscriptionsFile = ReturnType<typeof createFile>;
