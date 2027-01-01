import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { Hono } from "hono";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { Aop, AopNode } from "../server/aop.js";
import { createImprovements } from "../server/improvements.js";
import { routes } from "../server/routes.js";
import { createStore } from "../server/store.js";
import { type Improvement, type NodeState, type Proposal, sourceOf } from "../shared/improvements.js";

const AS_AGENT: Record<string, string> = { "x-aop-run-id": "run-1" };
const AS_HUMAN: Record<string, string> = {};

let home: string;
let app: Hono;
let nodes: Map<string, AopNode>;
let posted: string[];
let created: { project: string; title: string; body: string }[];

const skills = () => join(home, "skills");
const skill = () => join(skills(), "write-tests", "SKILL.md");
const extra = () => join(skills(), "extra", "SKILL.md");
const prompt = () => join(home, "prompts", "implement.md");

function write(path: string, text: string): void {
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, text);
}

const aop: Aop = {
  node: async (id) => nodes.get(id) ?? null,
  projects: async () => [
    { id: "imp", name: "Improvements" },
    { id: "work", name: "Chess" },
  ],
  messages: async () => [{ id: "m", body: "Skipped the tests\nagain" }],
  configFiles: async () => [
    { path: join(home, "config.yaml"), kind: "config" },
    { path: join(home, "stages.yaml"), kind: "stages" },
    { path: prompt(), kind: "prompt" },
  ],
  createNode: async (project, node) => {
    created.push({ project, ...node });
    return { id: "new" };
  },
  post: async (_node, body) => void posted.push(body),
  finish: async (id) => void Object.assign(nodes.get(id)!, { stage: "done", turn: null }),
};

const moveTo = (stage: string, turn: AopNode["turn"]) => Object.assign(nodes.get("i")!, { stage, turn });

beforeEach(() => {
  home = realpathSync.native(mkdtempSync(join(tmpdir(), "improvements-")));
  write(join(home, "improvements.yaml"), "project: Improvements\n");
  write(skill(), "Old skill.\n");
  write(prompt(), "Old prompt.\n");
  nodes = new Map([
    ["i", { id: "i", project_id: "imp", title: "Better tests", stage: "draft_change", turn: "agent" }],
    ["w", { id: "w", project_id: "work", title: "Add [clock]", stage: "review", turn: "human" }],
  ]);
  posted = [];
  created = [];
  app = new Hono();
  const store = createStore(join(home, "ext-data", "improvements"));
  for (const route of routes(createImprovements({ aop, store, home }))) app.on(route.method, route.path, (c) => route.handler(c));
});
afterEach(() => rmSync(home, { recursive: true, force: true }));

async function call<T>(method: string, path: string, body?: unknown, headers = AS_HUMAN): Promise<{ status: number; body: T; error: string }> {
  const answer = await app.request(path, {
    method,
    headers: { "content-type": "application/json", ...headers },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
  const payload = await answer.json();
  return { status: answer.status, body: payload as T, error: payload?.error?.message ?? "" };
}

const propose = (path: string, content: string, headers = AS_AGENT) => call<Proposal>("PUT", "/nodes/i/proposals", { path, content }, headers);
const withdraw = (path: string, headers = AS_AGENT) => call("DELETE", "/nodes/i/proposals", { path }, headers);
const shown = async () => (await call<Improvement>("GET", "/nodes/i/proposals")).body.proposals;
const save = (reviewed: Proposal[], headers = AS_HUMAN) =>
  call<{ written: string[] }>("POST", "/nodes/i/save", { reviewed: reviewed.map(({ path, revision }) => ({ path, revision })) }, headers);

describe("proposing", () => {
  it("stores the change and leaves the real file alone", async () => {
    await propose(skill(), "First draft.\n");
    await propose(skill(), "New skill.\n");
    expect(await shown()).toMatchObject([
      { path: skill(), display_path: "write-tests/SKILL.md", proposed: "New skill.\n", current: "Old skill.\n", stale: false, updated_by: "agent" },
    ]);
    expect(readFileSync(skill(), "utf8")).toBe("Old skill.\n");
  });

  it("takes stage prompts and new files", async () => {
    expect((await propose(prompt(), "x")).status).toBe(200);
    expect((await propose(extra(), "x")).body.current).toBeNull();
  });

  it("refuses every other file", async () => {
    const refused = ["config.yaml", "stages.yaml", "improvements.yaml", "aop.db", "logs/run.log", "ext-data/improvements/i.json", "other.md", "skills/../elsewhere.md", "skills"];
    for (const file of refused) expect((await propose(`${home}/${file}`, "x")).status, file).toBe(400);
    expect((await propose("skills/write-tests/SKILL.md", "x")).status, "a relative path").toBe(400);
    expect(await shown()).toEqual([]);
  });

  it("refuses AOP's own files even inside the improvements folder", async () => {
    write(join(home, "improvements.yaml"), "project: Improvements\npath: ./logs\n");
    expect((await propose(join(home, "logs", "x.md"), "x")).error).toContain("AOP's own config or state");
  });

  it("refuses a folder that holds AOP's home", async () => {
    write(join(home, "improvements.yaml"), "project: Improvements\npath: ..\n");
    expect((await propose(skill(), "x")).error).toContain("can't be AOP_HOME");
  });

  it("is a human's alone on a human's turn", async () => {
    await propose(skill(), "Reviewed.\n");
    moveTo("review_change", "human");
    expect((await propose(skill(), "Swapped in.\n")).error).toContain("an agent can't change the proposals");
    expect((await withdraw(skill())).status).toBe(409);
    expect((await shown())[0]!.proposed).toBe("Reviewed.\n");
    expect((await propose(skill(), "Human edit.\n", AS_HUMAN)).body.updated_by).toBe("human");
  });

  it("is refused once the improvement is over, and on other projects' nodes", async () => {
    moveTo("done", null);
    expect((await propose(skill(), "Late.\n", AS_HUMAN)).status).toBe(409);
    expect((await call("PUT", "/nodes/w/proposals", { path: skill(), content: "x" })).error).toBe("Only improvements have proposals");
  });

  it("can be withdrawn", async () => {
    await propose(skill(), "x");
    expect((await withdraw(skill())).status).toBe(200);
    expect(await shown()).toEqual([]);
  });

  it.runIf(process.platform === "win32")("keeps one proposal per file, whatever its case", async () => {
    await propose(extra(), "one");
    await propose(join(skills(), "EXTRA", "skill.md"), "two");
    expect((await shown()).map((proposal) => proposal.proposed)).toEqual(["two"]);
  });
});

describe("saving locally", { timeout: 30_000 }, () => {
  async function inReview(): Promise<Proposal[]> {
    await propose(skill(), "New skill.\n");
    await propose(extra(), "Extra.\n");
    moveTo("review_change", "human");
    return shown();
  }

  const expectNothingWritten = () => {
    expect(readFileSync(skill(), "utf8")).toBe("Old skill.\n");
    expect(readdirSync(skills())).toEqual(["write-tests"]);
  };

  it("writes what was reviewed, says so on the node, and finishes it", async () => {
    const saved = await save(await inReview());
    expect(saved.status, saved.error).toBe(200);
    expect([readFileSync(skill(), "utf8"), readFileSync(extra(), "utf8")]).toEqual(["New skill.\n", "Extra.\n"]);
    expect(readdirSync(dirname(skill())), "no temporary files left").toEqual(["SKILL.md"]);
    expect(posted).toEqual([expect.stringContaining(skill())]);
    expect(nodes.get("i")!.stage).toBe("done");
  });

  it("is refused to an agent's run", async () => {
    expect((await save(await inReview(), AS_AGENT)).error).toContain("Only a human");
    expectNothingWritten();
  });

  it.each([
    ["draft_change", "agent"],
    ["ask_human_question", "human"],
    ["failed", "human"],
    ["externally_blocked", "human"],
    ["done", null],
  ] as const)("is refused at %s", async (stage, turn) => {
    const reviewed = await inReview();
    moveTo(stage, turn);
    expect((await save(reviewed)).status).toBe(409);
    expectNothingWritten();
  });

  it("is refused when the proposals aren't the ones shown", async () => {
    const reviewed = await inReview();
    expect((await save(reviewed.slice(1))).error).toContain("changed since they were shown");
    await propose(skill(), "Edited in another tab.\n", AS_HUMAN);
    expect((await save(reviewed)).error).toContain("changed since they were shown");
    expectNothingWritten();
  });

  it("is refused when a real file has changed, until its proposal is saved again", async () => {
    await inReview();
    writeFileSync(skill(), "Someone's edit.\n");
    expect((await save(await shown())).error).toContain("Changed since the proposal was drafted");
    expect(readFileSync(skill(), "utf8")).toBe("Someone's edit.\n");
    expect(existsSync(extra())).toBe(false);

    await propose(skill(), "New skill.\n", AS_HUMAN);
    expect((await save(await shown())).status).toBe(200);
  });

  it("checks each path again", async () => {
    const reviewed = await inReview();
    write(join(home, "improvements.yaml"), "project: Improvements\npath: ./other\n");
    expect((await save(reviewed)).status).toBe(400);
    expectNothingWritten();
  });

  it("writes nothing if one file can't be written", async () => {
    await inReview();
    writeFileSync(join(skills(), "extra"), "a file, not a folder");
    expect((await save(await shown())).error).toContain("Nothing was written");
    expect(readFileSync(skill(), "utf8")).toBe("Old skill.\n");
    expect(readdirSync(dirname(skill())), "no temporary files left").toEqual(["SKILL.md"]);
    expect(nodes.get("i")!.stage).toBe("review_change");
  });
});

describe("capturing", () => {
  const capture = (node_id: string, message_id: string) =>
    call<{ id: string }>("POST", "/capture", { body: "Always run them\nplease", source: { node_id, message_id } });

  it("creates a node in the improvements project, quoting and linking the message", async () => {
    expect((await capture("w", "m")).body).toEqual({ id: "new" });
    expect(created).toEqual([
      {
        project: "imp",
        title: "Always run them",
        body: "Always run them\nplease\n\nFrom [Add clock](/n/w#m-m) in Chess:\n\n> Skipped the tests\n> again",
      },
    ]);
  });

  it("leaves a description that names its source", async () => {
    await capture("w", "m");
    expect(sourceOf(created[0]!.body)).toEqual({ project: "Chess", title: "Add clock" });
    expect(sourceOf("Always run them")).toBeNull();
  });

  it("takes one with no message", async () => {
    expect((await call("POST", "/capture", { body: "Always run them\nplease" })).status).toBe(201);
    expect(created).toEqual([{ project: "imp", title: "Always run them", body: "Always run them\nplease" }]);
  });

  it("is refused on an improvement, and for a message that isn't there", async () => {
    expect((await capture("i", "m")).status).toBe(409);
    expect((await capture("w", "nope")).status).toBe(404);
    expect(created).toEqual([]);
  });
});

describe("the Improvements tab", () => {
  const project = async () => (await call("GET", "/project")).body;

  it("finds the project", async () => {
    expect(await project()).toEqual({ id: "imp", problem: null });
  });

  it("says what's missing until improvements are set up", async () => {
    write(join(home, "improvements.yaml"), "project: Nowhere\n");
    expect(await project()).toEqual({ id: null, problem: expect.stringContaining('no project "Nowhere"') });
    rmSync(join(home, "improvements.yaml"));
    expect(await project()).toEqual({ id: null, problem: expect.stringContaining("doesn't exist yet") });
  });
});

describe("what a node's page is told", () => {
  const state = async (id: string) => (await call<NodeState>("GET", `/nodes/${id}`)).body;

  it("tells improvements from other nodes", async () => {
    expect(await state("w")).toEqual({ can_capture: true, improvement: null });
    expect(await state("i")).toEqual({ can_capture: false, improvement: { folder: skills(), repo: null, prompts: [prompt()], proposals: [] } });
  });

  it("names the git repo the folder is in", async () => {
    mkdirSync(join(skills(), ".git"));
    expect((await state("i")).improvement!.repo).toBe(skills());
  });

  it.each([
    ["an unknown project", "project: Nowhere\n"],
    ["no project", "path: ./skills\n"],
    ["bad YAML", "project: [\n"],
  ])("offers nothing when improvements.yaml has %s", async (_name, text) => {
    write(join(home, "improvements.yaml"), text);
    expect(await state("w")).toEqual({ can_capture: false, improvement: null });
    expect((await propose(skill(), "x")).error).toContain("aren't set up");
  });

  it("offers nothing without improvements.yaml", async () => {
    rmSync(join(home, "improvements.yaml"));
    expect(await state("w")).toEqual({ can_capture: false, improvement: null });
  });
});
