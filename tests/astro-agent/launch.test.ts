import { describe, expect, test } from "bun:test";
import { capabilities, inboxBinding, namedRun, newLaunch, resumeLaunch, type Choices, type Instance } from "../../src/astro-agent/launch";

const id = "aa-12345678-8123-4567-8123-123456789abc";
const target = { space: "sp1", cwd: "/work/it's $sample", machine: null };
const defaults = { model: "", effort: "", skills: [], roleRef: "", memories: false };
const agent = (key: string, run = [key]) => ({ key, name: key, run, installed: true });
const stock = (key: string) => agent(key, key === "codex" ? ["codex", "--no-daemon"] : [key]);
const cases: { key: string; base?: string[]; selections: Partial<Choices>; argv: string[] }[] = [
  { key: "claude", selections: { model: "sonnet", effort: "high", skills: ["/my plugins/skills $(literal)"], roleRef: "/roles/ops 'notes'.md" },
    argv: ["claude", "--model", "sonnet", "--effort", "high", "--plugin-dir", "/my plugins/skills $(literal)", "--append-system-prompt-file", "/roles/ops 'notes'.md", "--session-id", "12345678-8123-4567-8123-123456789abc"] },
  { key: "pi", selections: { model: "openai-codex/gpt-6.2-sol", modelProvider: "openai-codex", effort: "xhigh", skills: ["/skills/a/SKILL.md", "/skills/b/SKILL.md"], roleRef: "/role.md" },
    argv: ["pi", "--provider", "openai-codex", "--model", "gpt-6.2-sol", "--thinking", "xhigh", "--skill", "/skills/a/SKILL.md", "--skill", "/skills/b/SKILL.md", "--append-system-prompt", "/role.md", "--session-id", "12345678-8123-4567-8123-123456789abc"] },
  { key: "codex", base: ["codex", "--no-daemon"], selections: { model: "gpt-6.2-sol", effort: "high", memories: true },
    argv: ["codex", "--no-daemon", "--model", "gpt-6.2-sol", "-c", "model_reasoning_effort=\"high\"", "--enable", "memories"] },
  { key: "hermes", selections: { effort: "ultra", skills: ["code-review", "triage"] },
    argv: ["hermes", "chat", "--reasoning", "ultra", "--skills", "code-review", "--skills", "triage"] },
  { key: "gemini", selections: { model: "flash-lite" }, argv: ["gemini", "--model", "flash-lite"] },
];

describe("stock launch plans", () => {
  for (const { key, base, selections, argv } of cases) {
    test(`${key} receives the provider's exact argv and the captured folder`, () => {
      const plan = newLaunch(agent(key, base), target, { ...defaults, ...selections }, id);
      expect(plan.args).toEqual({ space: "sp1", name: key, folder: "/work/it's $sample", argv });
    });
  }

  test("default settings do not rewrite Codex's launcher or enable memories", () => {
    expect(newLaunch(agent("codex", ["codex", "--no-daemon"]), target, defaults, id).args.argv)
      .toEqual(["codex", "--no-daemon"]);
  });

  test("remote and customized launchers retain exact argv and reject incompatible settings", () => {
    const custom = agent("claude", ["/custom/claude", "--", "a b", "", "$(literal)"]);
    expect(newLaunch(custom, target, defaults, id).args.argv).toEqual(custom.run);
    expect(capabilities(custom, target.machine).reason).toMatch(/custom/i);
    expect(() => newLaunch(custom, target, { ...defaults, model: "sonnet" }, id)).toThrow(/custom/i);
    const remote = { ...target, machine: "other", cwd: "" };
    expect(newLaunch(agent("pi"), remote, defaults, id).args).toEqual({ space: "sp1", name: "pi", folder: "", argv: ["pi"] });
    expect(() => newLaunch(agent("pi"), remote, { ...defaults, effort: "high" }, id)).toThrow(/remote/i);
    expect(() => newLaunch(agent("codex", ["codex", "--no-daemon"]), remote, { ...defaults, model: "gpt-6.2-sol" }, id)).toThrow(/remote/i);
    expect(capabilities(agent("pi", ["pi", "--no-session"]), null).resume).toBeUndefined();
  });

  test("unsupported fields and unsafe flag operands never produce a plan", () => {
    expect(() => newLaunch(agent("gemini"), target, { ...defaults, effort: "high" }, id)).toThrow(/effort/i);
    expect(() => newLaunch(agent("hermes"), target, { ...defaults, skills: ["a,b"] }, id)).toThrow(/skill/i);
    expect(() => newLaunch(agent("pi"), target, { ...defaults, model: "--no-session" }, id)).toThrow(/model/i);
    expect(() => newLaunch(agent("claude"), target, { ...defaults, roleRef: "../role.md" }, id)).toThrow(/role/i);
    expect(() => newLaunch(agent("pi"), target, { ...defaults, effort: "ultra" }, id)).toThrow(/effort/i);
    expect(() => newLaunch({ ...agent("pi"), installed: false }, target, defaults, id)).toThrow(/installed/i);
  });
});

test("a new launch accepts only a model the launcher lists", () => {
  for (const [key, model] of [["claude", "opus[1m]"], ["claude", "fable"], ["codex", "gpt-5.5"], ["gemini", "auto"]]) {
    expect(newLaunch(stock(key), target, { ...defaults, model }, id).args.argv).toContain(model);
  }
  for (const [key, model] of [["claude", "sonnet[2m]"], ["claude", "claude-sonnet-4"], ["codex", "gpt-5.4"], ["codex", "gpt-daybreak-blue-latest"],
    ["pi", "openai/gpt-5.4"], ["pi", "sonnet"], ["gemini", "gemini-2.5-pro"], ["hermes", "anthropic/claude-sonnet-4"]]) {
    expect(() => newLaunch(stock(key), target, { ...defaults, model }, id)).toThrow(/model/i);
  }
});

test("a new Pi model is bound to the provider it is listed for", () => {
  const model = "nvidia/nvidia/nemotron-3.5-super-vl-120b-a12b";
  expect(newLaunch(agent("pi"), target, { ...defaults, model, modelProvider: "nvidia" }, id).args.argv)
    .toEqual(["pi", "--provider", "nvidia", "--model", "nvidia/nemotron-3.5-super-vl-120b-a12b", "--session-id", "12345678-8123-4567-8123-123456789abc"]);
  for (const modelProvider of [undefined, "", "openrouter", "nvidia/nvidia"]) {
    expect(() => newLaunch(agent("pi"), target, { ...defaults, model, modelProvider }, id)).toThrow(/model/i);
  }
  expect(() => newLaunch(agent("claude"), target, { ...defaults, model: "sonnet", modelProvider: "anthropic" }, id)).toThrow(/model/i);
});

test("a saved conversation resumes with its saved model, even one no longer listed", () => {
  const saved: Instance = { id, provider: "claude", cwd: "/project", machine: null, resume: "claude",
    choices: { ...defaults, model: "claude-sonnet-4-5[1m]" } };
  expect(resumeLaunch(saved, agent("claude"), target).argv)
    .toEqual(["claude", "--model", "claude-sonnet-4-5[1m]", "--resume", "12345678-8123-4567-8123-123456789abc"]);
  for (const model of ["--no-session", "[1m]", "sonnet[2m]"]) {
    expect(() => resumeLaunch({ ...saved, choices: { ...defaults, model } }, agent("claude"), target)).toThrow(/model/i);
  }
  expect(() => resumeLaunch({ ...saved, provider: "pi", resume: "pi", choices: { ...defaults, model: "sonnet[1m]" } }, agent("pi"), target)).toThrow(/model/i);
});

test("a saved Pi model resumes on its saved provider, and a legacy one exactly as saved", () => {
  const saved: Instance = { id, provider: "pi", cwd: "/project", machine: null, resume: "pi", choices: { ...defaults, model: "openai/gpt-6.2-sol" } };
  expect(resumeLaunch(saved, agent("pi"), target).argv)
    .toEqual(["pi", "--model", "openai/gpt-6.2-sol", "--session", "12345678-8123-4567-8123-123456789abc"]);
  expect(resumeLaunch({ ...saved, choices: { ...saved.choices, modelProvider: "openai" } }, agent("pi"), target).argv)
    .toEqual(["pi", "--provider", "openai", "--model", "gpt-6.2-sol", "--session", "12345678-8123-4567-8123-123456789abc"]);
  for (const modelProvider of ["--offline", "openrouter", "openai/gpt-6.2-sol"]) {
    expect(() => resumeLaunch({ ...saved, choices: { ...saved.choices, modelProvider } }, agent("pi"), target)).toThrow(/model/i);
  }
});

test("saved Claude and Pi sessions resume by exact ID, never by latest or create-if-missing", () => {
  const claude = agent("claude");
  const pi = agent("pi");
  const saved = newLaunch(pi, target, { ...defaults, effort: "high", roleRef: "/roles/maintainer.md" }, id).instance;
  expect(resumeLaunch(saved, pi, { ...target, space: "sp2", cwd: "/different" })).toEqual({
    space: "sp2", name: "pi", folder: "/work/it's $sample",
    argv: ["pi", "--thinking", "high", "--append-system-prompt", "/roles/maintainer.md", "--session", "12345678-8123-4567-8123-123456789abc"],
  });
  expect(resumeLaunch(newLaunch(claude, target, defaults, id).instance, claude, target).argv)
    .toEqual(["claude", "--resume", "12345678-8123-4567-8123-123456789abc"]);
  expect(() => resumeLaunch(saved, agent("pi", ["wrapper"]), target)).toThrow(/resume/i);
  expect(() => resumeLaunch(saved, pi, { ...target, machine: "other" })).toThrow(/resume/i);
  const codex = agent("codex", ["codex", "--no-daemon"]);
  expect(() => resumeLaunch(newLaunch(codex, target, defaults, id).instance, codex, target)).toThrow(/resume/i);
});

describe("named launches", () => {
  const args = { space: "sp1", name: "claude", folder: "/work/it's $sample", argv: ["/opt/bin/claude", "--model", "sonnet"] };

  test("herdr-core gets the name, identity, space, folder and the program's own argv as separate arguments", () => {
    expect(namedRun(args, "reviewer", id)).toEqual(["run", "--bg", "--json", "--no-parent", "--name", "reviewer", "--cwd", "/work/it's $sample",
      "--label", "herdr.space=sp1", "--label", `astro-agent=${id}`, "--label", `herdr.tab=${id}`, "--", "/opt/bin/claude", "--model", "sonnet"]);
    expect(namedRun(args, "a".repeat(32), id)).toContain("a".repeat(32));
  });

  test("a name herdr-core refuses or reads as a terminal ID never produces a plan", () => {
    for (const name of ["", "Reviewer", "t7", "t1f", "-x", ".x", "_x", "has space", "a".repeat(33)]) {
      expect(() => namedRun(args, name, id)).toThrow(/name/i);
    }
  });

  test("only a resolved program path, which herdr-core never reads as a template, starts a named agent", () => {
    for (const program of ["claude", "./claude", "-", "", "/opt/bin/claude\n/x"]) {
      expect(() => namedRun({ ...args, argv: [program, "--model", "sonnet"] }, "ok", id)).toThrow(/program/);
    }
    expect(() => namedRun(args, "ok", "aa-1")).toThrow(/identity/);
  });
});

test("only a stock launcher with a registered inbox binding, on this computer, can be named", () => {
  const inbox = { plugin: "/a/astro-inbox", skill: "/a/astro-inbox/skills/astro-inbox", contract: "the contract", firstTurn: "/a/astro-inbox/first-turn.md",
    contractFile: "/a/astro-inbox/contract.md" };
  const extend = (key: string, argv: string[]) => inboxBinding(stock(key), null)?.extend(argv, inbox);
  expect(extend("claude", ["/opt/claude", "--session-id", "x"])).toEqual(["/opt/claude", "--session-id", "x", "--plugin-dir", "/a/astro-inbox"]);
  expect(extend("pi", ["/opt/pi"])).toEqual(["/opt/pi", "--skill", "/a/astro-inbox/skills/astro-inbox"]);
  expect(extend("codex", ["/opt/codex", "--no-daemon"])).toEqual(["/opt/codex", "--no-daemon", "-c", 'developer_instructions="the contract"']);
  // Hermes reads --query-file only in its chat command, which an effort or skill choice already selects.
  expect(extend("hermes", ["/opt/hermes"])).toEqual(["/opt/hermes", "chat", "--query-file", "/a/astro-inbox/first-turn.md"]);
  expect(extend("hermes", ["/opt/hermes", "chat", "--reasoning", "high"]))
    .toEqual(["/opt/hermes", "chat", "--reasoning", "high", "--query-file", "/a/astro-inbox/first-turn.md"]);
  expect(extend("omp", ["/opt/omp"])).toEqual(["/opt/omp", "--append-system-prompt", "/a/astro-inbox/contract.md"]);
  expect(inboxBinding(agent("omp", ["omp", "--profile", "work"]), null)).toBeNull();
  for (const key of ["gemini", "opencode", "a-future-launcher", "toString", "__proto__"]) expect(inboxBinding(stock(key), null)).toBeNull();
  expect(inboxBinding(agent("claude", ["claude", "--dangerously-skip-permissions"]), null)).toBeNull();
  expect(inboxBinding(stock("claude"), "box")).toBeNull();
});
