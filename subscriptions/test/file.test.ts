import { mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { configPath } from "../server/config.js";
import { createFile, type SubscriptionsFile } from "../server/file.js";
import type { OwnLimits } from "../shared/subscriptions.js";

const TEXT = `# The accounts agents run on.
max: { weekly: 90 }
subscriptions:
  - name: personal
    max: { weekly: 100 } # today only
  # For evenings.
  - name: codex
    tool: codex
    command: codex --approve-for-me
    max_agents: 5 # it's slow
`;

let home: string;
let file: SubscriptionsFile;

const text = () => readFileSync(configPath(home), "utf8");
const write = (content: string) => writeFileSync(configPath(home), content);
const own = (five_hour: number | null, weekly: number | null, max_agents: number | null = null): OwnLimits => ({ max: { five_hour, weekly }, max_agents });
const saveLimits = (name: string, limits: OwnLimits) => file.saveLimits({ name, limits, base: file.view().limits[name]! });

beforeEach(() => {
  home = mkdtempSync(join(tmpdir(), "subscriptions-file-"));
  file = createFile(configPath(home));
  write(TEXT);
});
afterEach(() => rmSync(home, { recursive: true, force: true }));

describe("the view", () => {
  it("has the text, the defaults and what each subscription sets itself", () => {
    expect(file.view()).toEqual({
      path: configPath(home),
      content: TEXT,
      defaults: { five_hour: 95, weekly: 90 },
      limits: { personal: own(null, 100), codex: own(null, null, 5) },
    });
  });

  it("still has the text of a file that's wrong, and copes without one", () => {
    write("subscriptions: 3\n");
    expect(file.view()).toMatchObject({ content: "subscriptions: 3\n", limits: {} });
    rmSync(configPath(home));
    expect(file.view()).toMatchObject({ content: null, limits: {} });
  });
});

describe("saving limits", () => {
  it("changes only those, keeping comments", () => {
    saveLimits("personal", own(null, 80));
    saveLimits("codex", own(70, null, 2));
    expect(text()).toBe(
      TEXT.replace("{ weekly: 100 }", "{ weekly: 80 }").replace("max_agents: 5 # it's slow\n", "max_agents: 2 # it's slow\n    max: { five_hour: 70 }\n"),
    );
  });

  it("removes what's cleared", () => {
    saveLimits("personal", own(null, null));
    saveLimits("codex", own(null, null));
    expect(file.view().limits).toEqual({ personal: own(null, null), codex: own(null, null) });
    expect(text()).not.toMatch(/max: \{ weekly: 100|max_agents/);
  });

  it("keeps Windows line endings", () => {
    write(TEXT.replaceAll("\n", "\r\n"));
    saveLimits("personal", own(null, 80));
    expect(text()).toBe(TEXT.replace("100", "80").replaceAll("\n", "\r\n"));
  });

  it("is refused if they've changed, but not for a change elsewhere", () => {
    const base = file.view().limits["personal"]!;
    write(TEXT.replace("max_agents: 5", "max_agents: 6"));
    file.saveLimits({ name: "personal", limits: own(null, 80), base });
    expect(text()).toContain("max_agents: 6");
    expect(() => file.saveLimits({ name: "personal", limits: own(null, 70), base })).toThrow(/have changed/);
    expect(() => file.saveLimits({ name: "gone", limits: own(null, 70), base })).toThrow(/no longer has/);
  });

  it("is refused if it would change another subscription too", () => {
    const shared = "subscriptions:\n  - name: a\n    max: &m { weekly: 50 }\n  - name: b\n    max: *m\n";
    write(shared);
    expect(() => saveLimits("a", own(null, 60))).toThrow(/Edit its text/);
    expect(() => saveLimits("a", own(null, null))).toThrow(/Edit its text/);
    expect(text()).toBe(shared);
    saveLimits("b", own(null, 60));
    expect(file.view().limits).toEqual({ a: own(null, 50), b: own(null, 60) });
  });
});

describe("saving the text", () => {
  it("writes it as it is, and leaves nothing else behind", () => {
    file.save({ content: `${TEXT}# end`, base: TEXT });
    expect(text()).toBe(`${TEXT}# end`);
    expect(readdirSync(home)).toEqual(["subscriptions.yaml"]);
  });

  it("creates the file", () => {
    rmSync(configPath(home));
    file.save({ content: TEXT, base: null });
    expect(text()).toBe(TEXT);
  });

  it("is refused if it's wrong, or the file has changed", () => {
    expect(() => file.save({ content: "subscriptions: [{ name: a, tool: codex }]", base: TEXT })).toThrow(/needs a command/);
    expect(() => file.save({ content: "a: [", base: TEXT })).toThrow(/^Not saved/);
    expect(() => file.save({ content: TEXT, base: "old" })).toThrow(/has changed since/);
    expect(text()).toBe(TEXT);
  });
});
