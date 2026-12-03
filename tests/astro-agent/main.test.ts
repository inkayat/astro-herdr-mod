import { beforeEach, expect, mock, test } from "bun:test";
import * as fs from "node:fs/promises";

type Click = (event: unknown, cx: unknown) => void;
const clicks = new Map<string, Click>();
let texts: string[] = [];
let inputs: Record<string, { set_value(next: string): void }> = {};
let launched: string[][] = [];
let writes = 0;
let stored: string | null = null;
let rolePath = "";
let pending: Promise<unknown>[] = [];

function element(id?: string): any {
  const node: any = new Proxy({}, {
    get: (_, name) => name === "then" ? undefined : (...args: any[]) => {
      if (name === "child" && typeof args[0] === "string") texts.push(args[0]);
      if (name === "when" && args[0]) args[1](node);
      if (name === "on_click") clicks.set(id!, args[0]);
      return node;
    },
  });
  return node;
}

mock.module("gpui-kit", () => ({ View: class {}, div: () => element() }));
mock.module("gpui-base", () => ({
  Button: { new: (id: string) => element(id) },
  Input: { new: () => element() },
  InputState: {
    new: ({ placeholder }: { placeholder: string }) => {
      let value = "";
      return inputs[placeholder] = { value: () => value, set_value: (next: string) => { value = next; }, on() {} } as any;
    },
  },
  h_flex: () => element(),
  v_flex: () => element(),
}));
mock.module("fs/promises", () => ({
  ...fs,
  exists: async (path: string) => {
    if (path.startsWith("/outside/")) throw new Error("outside every granted read root");
    return true;
  },
}));
mock.module("herdr", () => ({
  appHome: () => "/app",
  checking: () => false,
  closeOverlay() {},
  focused: () => null,
  knownAgents: async () => ["claude", "gemini", "hermes"].map(key => ({ key, name: key, run: [key], installed: true })),
  pickFiles: async () => [rolePath],
  pickFolder: async () => null,
  props: () => null,
  readTextFile: async () => stored,
  run: (_: string, args: { argv: string[] }) => { launched.push(args.argv); },
  spaces: () => [{ id: "sp1", machine: null, folder: "/project", active: true }],
  theme: () => ({}),
  writeTextFile: async (_: string, text: string) => { writes++; stored = text; },
}));

const { default: AstroAgent } = await import("../../src/astro-agent/main");

const cx = {
  focus_handle: () => ({ focus() {} }),
  spawn: (task: (cx: unknown) => Promise<unknown>) => { pending.push(task(cx)); },
  notify() {},
};

async function open() {
  const view = new AstroAgent() as any;
  view.init(null, cx);
  const render = () => { clicks.clear(); texts = []; view.render(); };
  await Promise.all(pending);
  return async (id: string) => {
    render();
    clicks.get(id)!(null, cx);
    await Promise.all(pending);
    render();
  };
}

beforeEach(() => { inputs = {}; launched = []; writes = 0; stored = null; rolePath = ""; pending = []; });

test("a denied instructions path reports the home-folder limit and sends nothing", async () => {
  rolePath = "/outside/role.md";
  const click = await open();
  await click("agent:claude");
  await click("role-pick");
  await click("launch");
  expect(texts.join("\n")).toMatch(/Cannot access \/outside\/role\.md.*home folder/);
  expect(launched).toEqual([]);
  expect(writes).toBe(0);
});

test("a typed skill that was not added blocks the launch until added", async () => {
  const click = await open();
  await click("agent:hermes");
  inputs["e.g. code-review"].set_value("code-review");
  await click("launch");
  expect(texts.join("\n")).toMatch(/Add or clear/);
  expect(launched).toEqual([]);
  await click("skill-add");
  await click("launch");
  expect(launched).toEqual([["hermes", "chat", "--skills", "code-review"]]);
});

test("only resumable launches depend on the registry, which is left intact when unreadable", async () => {
  stored = "not json";
  const passthrough = await open();
  await passthrough("agent:gemini");
  await passthrough("launch");
  expect(launched).toEqual([["gemini"]]);
  const resumable = await open();
  await resumable("agent:claude");
  await resumable("launch");
  expect(texts.join("\n")).toMatch(/No launch was sent/);
  expect(launched).toEqual([["gemini"]]);
  expect(stored).toBe("not json");
  expect(writes).toBe(0);
});
