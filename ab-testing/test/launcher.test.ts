import { spawn } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { delimiter, join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

const LAUNCHER = fileURLToPath(new URL("../bin/ab-claude.mjs", import.meta.url));
const VARIANT = { sides: { mixed: "b", model: "a" }, env: { AB_TEST_MODE: "on" }, args: ["--plugin-dir", "a folder"] };

let home: string;
let agent: string;
let server: Server;
let answer: { status: number; body: unknown };
let asked: string[];

beforeEach(async () => {
  home = mkdtempSync(join(tmpdir(), "ab-claude-"));
  // Stands in for Claude: says how it was started, and exits with 3.
  agent = join(home, "agent.mjs");
  writeFileSync(
    agent,
    `let stdin = "";
for await (const chunk of process.stdin) stdin += chunk;
console.log(JSON.stringify({ args: process.argv.slice(2), mode: process.env.AB_TEST_MODE ?? null, stdin }));
process.exitCode = 3;
`,
  );
  answer = { status: 200, body: null };
  asked = [];
  server = createServer((request, response) => {
    let body = "";
    request.on("data", (chunk) => (body += chunk));
    request.on("end", () => {
      asked.push(`${request.method} ${request.url} ${body}`);
      response.writeHead(answer.status, { "content-type": "application/json" }).end(JSON.stringify(answer.body));
    });
  });
  await new Promise<void>((done) => server.listen(0, "127.0.0.1", done));
  writeFileSync(join(home, "server.json"), JSON.stringify({ url: `http://127.0.0.1:${(server.address() as AddressInfo).port}` }));
});
afterEach(() => {
  server.close();
  rmSync(home, { recursive: true, force: true });
});

function launch(command: string[], env: NodeJS.ProcessEnv = {}): Promise<{ code: number | null; stdout: string; stderr: string }> {
  return new Promise((done, fail) => {
    const child = spawn(process.execPath, [LAUNCHER, ...command], { env: { ...process.env, AOP_HOME: home, AOP_RUN_ID: "run-1", ...env } });
    let stdout = "";
    let stderr = "";
    child.stdout.on("data", (chunk) => (stdout += chunk));
    child.stderr.on("data", (chunk) => (stderr += chunk));
    child.once("error", fail);
    child.once("close", (code) => done({ code, stdout, stderr }));
    child.stdin.end("the prompt");
  });
}
const launchAgent = async () => {
  const { stdout, ...rest } = await launch([process.execPath, agent, "-p", "--resume", "x"]);
  return { ...rest, started: JSON.parse(stdout) as unknown };
};
const AS_USUAL = { args: ["-p", "--resume", "x"], mode: null, stdin: "the prompt" };

// Every test starts real processes, which is slow on a busy machine.
describe("ab-claude", { timeout: 60_000 }, () => {
  it("adds the variant's environment and arguments, and passes on stdin and the exit code", async () => {
    answer.body = VARIANT;
    const { code, stderr, started } = await launchAgent();
    expect(started).toEqual({ args: ["-p", "--resume", "x", "--plugin-dir", "a folder"], mode: "on", stdin: "the prompt" });
    expect(code).toBe(3);
    expect(stderr).toBe("[ab-testing] mixed: side B, model: side A\n");
    expect(asked).toEqual(['POST /api/ext/ab-testing/assign {"run_id":"run-1"}']);
  });

  it("starts as usual, saying nothing, for a run in no experiment", async () => {
    expect(await launchAgent()).toEqual({ code: 3, stderr: "", started: AS_USUAL });
  });

  it.each([
    ["the extension isn't installed", () => (answer = { status: 404, body: {} })],
    ["the answer isn't a variant", () => (answer.body = {})],
    ["AOP's address is unknown", () => rmSync(join(home, "server.json"))],
    ["AOP can't be reached", () => server.close()],
  ])("starts as usual when %s", async (_why, breakIt) => {
    breakIt();
    const { started, stderr } = await launchAgent();
    expect(started).toEqual(AS_USUAL);
    expect(stderr).toContain("[ab-testing] starting without a variant: ");
  });

  it("fails when the program can't be started", async () => {
    const { code, stderr } = await launch(["no-such-program"]);
    expect(code).toBe(1);
    expect(stderr).toContain("couldn't start no-such-program");
  });

  it.runIf(process.platform === "win32")("runs a batch file from PATH", async () => {
    answer.body = VARIANT;
    const bin = join(home, "a bin");
    mkdirSync(bin);
    writeFileSync(join(bin, "fake-agent.cmd"), `@"${process.execPath}" "${agent}" %*\r\n`);
    // Windows may call it Path, and only one of the two may be passed on.
    const { Path, PATH, ...rest } = process.env;
    const { stdout } = await launch(["fake-agent", "-p"], { ...rest, Path: undefined, PATH: `${bin}${delimiter}${PATH ?? Path}` });
    expect(JSON.parse(stdout)).toMatchObject({ args: ["-p", "--plugin-dir", "a folder"], mode: "on" });
  });
});
