import { describe, expect, test } from "bun:test";
import { capabilities, newLaunch, resumeLaunch, type Choices } from "../../src/astro-agent/launch";

const id = "aa-12345678-8123-4567-8123-123456789abc";
const target = { space: "sp1", cwd: "/work/it's $sample", machine: null };
const defaults = { model: "", effort: "", skills: [], roleRef: "", memories: false };
const agent = (key: string, run = [key]) => ({ key, name: key, run, installed: true });
const cases: { key: string; base?: string[]; selections: Partial<Choices>; argv: string[] }[] = [
  { key: "claude", selections: { model: "sonnet", effort: "high", skills: ["/my plugins/skills $(literal)"], roleRef: "/roles/ops 'notes'.md" },
    argv: ["claude", "--model", "sonnet", "--effort", "high", "--plugin-dir", "/my plugins/skills $(literal)", "--append-system-prompt-file", "/roles/ops 'notes'.md", "--session-id", "12345678-8123-4567-8123-123456789abc"] },
  { key: "pi", selections: { model: "openai/gpt-5.4", effort: "xhigh", skills: ["/skills/a/SKILL.md", "/skills/b/SKILL.md"], roleRef: "/role.md" },
    argv: ["pi", "--model", "openai/gpt-5.4", "--thinking", "xhigh", "--skill", "/skills/a/SKILL.md", "--skill", "/skills/b/SKILL.md", "--append-system-prompt", "/role.md", "--session-id", "12345678-8123-4567-8123-123456789abc"] },
  { key: "codex", base: ["codex", "--no-daemon"], selections: { model: "gpt-5.4", effort: "high", memories: true },
    argv: ["codex", "--no-daemon", "--model", "gpt-5.4", "-c", "model_reasoning_effort=\"high\"", "--enable", "memories"] },
  { key: "hermes", selections: { model: "anthropic/claude-sonnet-4", effort: "ultra", skills: ["code-review", "triage"] },
    argv: ["hermes", "chat", "--model", "anthropic/claude-sonnet-4", "--reasoning", "ultra", "--skills", "code-review", "--skills", "triage"] },
  { key: "gemini", selections: { model: "flash" }, argv: ["gemini", "--model", "flash"] },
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

test("only Claude accepts the extended-context model suffix", () => {
  const claude = agent("claude");
  const plan = newLaunch(claude, target, { ...defaults, model: "sonnet[1m]" }, id);
  expect(plan.args.argv).toContain("sonnet[1m]");
  expect(resumeLaunch(plan.instance, claude, target).argv).toContain("sonnet[1m]");
  for (const model of ["[1m]", "-x[1m]", "sonnet[2m]", "sonnet[1m]x", "son[1m]net", `${"a".repeat(197)}[1m]`]) {
    expect(() => newLaunch(claude, target, { ...defaults, model }, id)).toThrow(/model/i);
  }
  expect(() => newLaunch(agent("pi"), target, { ...defaults, model: "sonnet[1m]" }, id)).toThrow(/model/i);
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
