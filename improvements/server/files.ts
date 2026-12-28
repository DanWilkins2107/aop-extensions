// The real files: which ones an improvement may change, what they hold now, and writing them.

import { createHash, randomUUID } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, realpathSync, renameSync, rmSync, statSync, writeFileSync } from "node:fs";
import { basename, dirname, isAbsolute, join, relative, resolve, sep } from "node:path";
import { Refusal } from "./refusal.js";

/** Whether `path` is `folder` or inside it. Both absolute. Case follows the platform's own paths. */
export function isWithin(path: string, folder: string): boolean {
  const rel = relative(folder, path);
  return rel === "" || (rel !== ".." && !rel.startsWith(`..${sep}`) && !isAbsolute(rel));
}

/** A path with symlinks resolved, including for a file that doesn't exist yet. */
export function canonicalPath(path: string): string {
  let dir = resolve(path);
  const rest: string[] = [];
  while (!existsSync(dir)) {
    const up = dirname(dir);
    if (up === dir) break;
    rest.unshift(basename(dir));
    dir = up;
  }
  try {
    return join(realpathSync.native(dir), ...rest);
  } catch {
    return resolve(path);
  }
}

/** The git repo holding `path`, if any, found by looking for `.git` in it and each folder above it. */
export function repoAround(path: string): string | null {
  for (let dir = resolve(path); ; dir = dirname(dir)) {
    if (existsSync(join(dir, ".git"))) return dir;
    if (dirname(dir) === dir) return null;
  }
}

/** What an improvement may change: files in `folder` and the `prompts`, but never what's `forbidden`. */
export interface Allowed {
  folder: string;
  prompts: string[];
  /** Files and folders. */
  forbidden: string[];
}

const notAllowed = (message: string) => new Refusal(400, "path_not_allowed", message);

export function assertAbsolute(path: string): void {
  if (!isAbsolute(path)) throw notAllowed(`The path must be a full path: ${path}`);
}

/** Checks a file an improvement may change, returning it with symlinks resolved. */
export function allowedTarget(allowed: Allowed, path: string): string {
  assertAbsolute(path);
  const target = canonicalPath(path);
  if (allowed.forbidden.some((file) => isWithin(target, canonicalPath(file)))) {
    throw notAllowed(`Improvements can never change ${target}: it's AOP's own config or state`);
  }
  if (existsSync(target) && !statSync(target).isFile()) throw notAllowed(`${target} isn't a file`);
  if (allowed.prompts.map(canonicalPath).includes(target)) return target;
  const folder = canonicalPath(allowed.folder);
  if (target !== folder && isWithin(target, folder)) return target;
  throw notAllowed(`${target} is outside ${allowed.folder}, and isn't a stage prompt. Improvements can only change those`);
}

export function displayPath(folder: string, path: string): string {
  const base = canonicalPath(folder);
  return isWithin(path, base) ? relative(base, path).replaceAll("\\", "/") : path;
}

/** The file's text, or null if there's no such file. */
export function readCurrent(path: string): string | null {
  try {
    return statSync(path).isFile() ? readFileSync(path, "utf8") : null;
  } catch {
    return null;
  }
}

/** What a file holds now, to compare a proposal's base with: `sha256:<hex>` of its bytes, or `absent`. */
export function baseOf(path: string): string {
  let bytes: Buffer;
  try {
    bytes = readFileSync(path);
  } catch {
    return "absent";
  }
  return `sha256:${createHash("sha256").update(bytes).digest("hex")}`;
}

const errorText = (error: unknown) => (error instanceof Error ? error.message : String(error));

/**
 * Writes every file in the plan. Each is written beside its target first, so a failure there, such
 * as a full disk or no permission, leaves every real file as it was, and is thrown. Only the renames
 * after that can fail part way, and then the failure is returned with what they did write.
 */
export function writeAll(plan: { target: string; content: string }[]): { written: string[]; failure?: Refusal } {
  const staged: { temp: string; target: string }[] = [];
  const discard = () => {
    for (const { temp } of staged) rmSync(temp, { force: true });
  };
  for (const { target, content } of plan) {
    const temp = `${target}.aop-${randomUUID()}.tmp`;
    try {
      mkdirSync(dirname(target), { recursive: true });
      writeFileSync(temp, content, { flag: "wx" });
    } catch (error) {
      rmSync(temp, { force: true });
      discard();
      throw new Refusal(409, "refused", `Couldn't write ${target}: ${errorText(error)}. Nothing was written`);
    }
    staged.push({ temp, target });
  }

  const written: string[] = [];
  for (const [i, { temp, target }] of staged.entries()) {
    try {
      renameSync(temp, target);
    } catch (error) {
      staged.splice(0, i);
      discard();
      const before = written.join(", ") || "nothing";
      return { written, failure: new Refusal(409, "refused", `Couldn't write ${target}: ${errorText(error)}. Written before it: ${before}`) };
    }
    written.push(target);
  }
  return { written };
}
