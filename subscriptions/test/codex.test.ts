import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { limitsFrom, readCodexLimits } from "../server/codex.js";

const NOW = Date.parse("2026-12-29T12:00:00Z");
const RESETS = Date.parse("2026-12-29T14:00:00Z") / 1000;
const window = (usedPercent: number, windowDurationMins: number) => ({ usedPercent, windowDurationMins, resetsAt: RESETS });

describe("limitsFrom", () => {
  it("tells the limits apart by how long they last, preferring Codex's own", () => {
    const result = {
      rateLimits: { primary: window(1, 300), secondary: null },
      rateLimitsByLimitId: { codex: { primary: window(60, 10_080), secondary: window(25, 300) } },
    };
    expect(limitsFrom(result, NOW)).toEqual({
      at: "2026-12-29T12:00:00.000Z",
      five_hour: { used: 25, resets_at: "2026-12-29T14:00:00.000Z" },
      weekly: { used: 60, resets_at: "2026-12-29T14:00:00.000Z" },
    });
    expect(limitsFrom({ rateLimits: { primary: window(1, 300), secondary: null } }, NOW)?.weekly).toBeNull();
    expect(limitsFrom({ rateLimits: { primary: null, secondary: null } }, NOW)).toBeNull();
  });
});

describe("readCodexLimits", { timeout: 60_000 }, () => {
  let folder: string;
  beforeEach(() => void (folder = mkdtempSync(join(tmpdir(), "codex-limits-"))));
  afterEach(() => rmSync(folder, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }));

  /** A stand-in for `codex app-server`, which answers each request with `answer`. */
  const server = (answer: string) => {
    const file = join(folder, "server.mjs");
    writeFileSync(
      file,
      `import { createInterface } from "node:readline";
       const reply = (message) => console.log(JSON.stringify(message));
       let ready = false;
       createInterface({ input: process.stdin }).on("line", (line) => {
         const { id, method } = JSON.parse(line);
         if (method === "initialize") reply({ id, result: {} });
         else if (method === "initialized") ready = true;
         else if (method === "account/rateLimits/read" && ready) { ${answer} }
       });`,
    );
    return `"${process.execPath}" "${file}"`;
  };

  it("asks the account its environment points at", async () => {
    const command = server("reply({ id, result: { rateLimits: { primary: { usedPercent: Number(process.env.USED), windowDurationMins: 300, resetsAt: null }, secondary: null } } });");
    expect((await readCodexLimits({ USED: "42" }, command)).five_hour).toEqual({ used: 42, resets_at: null });
  });

  it("says why it couldn't", async () => {
    await expect(readCodexLimits({}, server('reply({ id, error: { code: -1, message: "not logged in" } });'))).rejects.toThrow("not logged in");
    await expect(readCodexLimits({}, server("process.exit(3);"))).rejects.toThrow("it exited with code 3");
    await expect(readCodexLimits({}, server(""), 3_000)).rejects.toThrow("in time");
  });
});
