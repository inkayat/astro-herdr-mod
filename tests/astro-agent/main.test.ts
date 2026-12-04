import { beforeEach, expect, mock, test } from "bun:test";
import * as fs from "node:fs/promises";

type Click = (event: unknown, cx: unknown) => void;
type Sent = { space: string; name: string; folder: string; argv: string[] };
const clicks = new Map<string, Click>();
const disabled = new Set<string>();
let texts: string[] = [];
let inputs: Record<string, { value(): string; set_value(next: string): void }> = {};
let sent: Sent[] = [];
let commands: [string, unknown][] = [];
let checkedOn: (string | null)[] = [];
let writes = 0;
let stored: string | null = null;
let rolePath = "";
let folderPath: string | null = null;
let failing = "";
let pending: Promise<unknown>[] = [];
let machineLayouts: { name: string | null; layout: string }[] = [];
let focus: { space: string; tab?: string; pane?: string | null; terminal?: string | null; shown?: string | null; cwd: string | null } | null = null;
let activeSpace = "sp1";
let heldChecks: { resolve(value: unknown): void; reject(error: Error): void }[] | null = null;
type Peer = { address: string; name: string | null; labels: Record<string, string> | null; state: string; status: string | null };
let hcCalls: string[][] = [];
let hcResult = { code: 0, stdout: "", stderr: "" };
let peers: Peer[] = [];
let modProps: Record<string, string> | null = null;
let templateNames: string[] = [];
let execTimeouts: (number | undefined)[] = [];
let execFailure: Error | null = null;
const peer = (address: string, name: string | null, status: string | null = "idle", state = "live", labels: Record<string, string> | null = { "astro-agent": "1" }) =>
  ({ address, name, labels, state, status });
const launched = () => sent.map(args => args.argv);
const launchers = () => [["claude"], ["codex", "--no-daemon"], ["gemini"], ["hermes"], ["pi"]].map(run => ({ key: run[0], name: run[0], run, installed: true }));

function element(id?: string): any {
  const node: any = new Proxy({}, {
    get: (_, name) => name === "then" ? undefined : (...args: any[]) => {
      if (name === "child" && typeof args[0] === "string") texts.push(args[0]);
      if (name === "when" && args[0]) args[1](node);
      if (name === "disabled" && args[0]) disabled.add(id!);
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
  exists: (path: string) => {
    if (path.startsWith("/outside/")) throw new Error("outside every granted read root");
    return Promise.resolve(true);
  },
}));
const space = (id: string, folder: string, machine: string | null) => ({ id, name: `${id} name`, folder, machine, active: id === activeSpace, tabs: [] });
mock.module("herdr", () => ({
  appHome: () => "/app",
  checking: () => false,
  closeOverlay() {},
  focused: () => focus,
  exec: (command: string, args: string[], options?: { timeout?: number }) => {
    if (command !== "hc") throw new Error(`unexpected exec ${command}`);
    hcCalls.push(args);
    execTimeouts.push(options?.timeout);
    if (args[0] === "templates") {
      return Promise.resolve({ code: 0, stdout: JSON.stringify({ templates: templateNames.map(name => ({ name, description: "", command: "pi" })) }), stderr: "" });
    }
    return execFailure ? Promise.reject(execFailure) : Promise.resolve(hcResult);
  },
  home: () => "/Users/me",
  knownAgents: ({ on }: { on: string | null }) => {
    checkedOn.push(on);
    if (!heldChecks) return Promise.resolve(launchers());
    const held = Promise.withResolvers();
    heldChecks.push(held);
    return held.promise;
  },
  machines: () => machineLayouts,
  pickFiles: async () => [rolePath],
  pickFolder: async () => folderPath,
  props: () => modProps,
  readTextFile: (_: string) => {
    if (failing === "read") throw new Error("denied /private/secret");
    return Promise.resolve(stored);
  },
  run: (name: string, args: Sent) => { if (name === "tab.new") sent.push(args); else commands.push([name, args]); },
  spaces: () => [space("sp1", "/project", null), space("sp2", "/other", null), space("sp3", "/srv/app", "box"), space("sp4", "/srv/down", "down"), space("sp5", "", null)],
  terminals: () => peers,
  theme: () => ({}),
  writeTextFile: (_: string, text: string) => {
    if (failing === "write") throw new Error("stale /private/secret");
    writes++;
    stored = text;
    return Promise.resolve();
  },
}));

const { default: AstroAgent } = await import("../../src/astro-agent/main");

const cx = {
  focus_handle: () => ({ focus() {} }),
  spawn: (task: (cx: unknown) => Promise<unknown>) => { pending.push(task(cx)); },
  notify() {},
};

function render(view: { render(): unknown }) { clicks.clear(); disabled.clear(); texts = []; view.render(); }

async function open() {
  const view = new AstroAgent() as any;
  view.init(null, cx);
  await Promise.all(pending);
  render(view);
  return async (id: string) => {
    render(view);
    if (!clicks.has(id) || disabled.has(id)) throw new Error(`${id} cannot be clicked`);
    clicks.get(id)!(null, cx);
    await Promise.all(pending);
    render(view);
  };
}

beforeEach(() => {
  inputs = {}; sent = []; checkedOn = []; writes = 0; stored = null; rolePath = ""; folderPath = null; failing = ""; pending = [];
  hcCalls = []; hcResult = { code: 0, stdout: "", stderr: "" }; peers = []; modProps = null;
  commands = []; templateNames = []; execTimeouts = []; execFailure = null;
  focus = null; activeSpace = "sp1"; heldChecks = null;
  machineLayouts = [{ name: null, layout: "ready" }, { name: "box", layout: "ready" }, { name: "down", layout: "unavailable" }];
});

test("a denied instructions path reports the home-folder limit and sends nothing", async () => {
  rolePath = "/outside/role.md";
  const click = await open();
  await click("agent:claude");
  await click("role-pick");
  await click("launch");
  expect(texts.join("\n")).toMatch(/Cannot access \/outside\/role\.md.*home folder/);
  expect(launched()).toEqual([]);
  expect(writes).toBe(0);
});

test("resuming with a denied instructions path reports the home-folder limit and sends nothing", async () => {
  const id = "aa-12345678-8123-4567-8123-123456789abc";
  stored = JSON.stringify({ schema: "astro-agent-instances/1", instances: [{
    id, provider: "claude", cwd: "/project", machine: null, resume: "claude",
    choices: { model: "", effort: "", skills: [], roleRef: "/outside/role.md", memories: false },
  }] });
  const click = await open();
  await click("mode:resume");
  await click(`resume:${id}`);
  expect(texts.join("\n")).toMatch(/Cannot access \/outside\/role\.md.*home folder/);
  expect(launched()).toEqual([]);
});

test("a registry failure names its safe cause and offers a retry only for a failed save", async () => {
  for (const [state, content, cause] of [
    ["", JSON.stringify({ schema: "astro-agent-instances/2", instances: [] }), /invalid or uses an unsupported version/],
    ["read", null, /Could not read/],
    ["write", null, /Could not save.*Try launching again/],
  ] as const) {
    failing = state;
    stored = content;
    const click = await open();
    await click("agent:claude");
    await click("launch");
    const shown = texts.find(text => text.includes("No launch was sent"));
    expect(shown).toMatch(cause);
    expect(shown).not.toMatch(/secret|reopen/i);
    if (state !== "write") expect(shown).not.toMatch(/\btry\b/i);
    expect(stored).toBe(content);
  }
  expect(launched()).toEqual([]);
  expect(writes).toBe(0);
});

test("a typed skill that was not added blocks the launch until added", async () => {
  const click = await open();
  await click("agent:hermes");
  inputs["e.g. code-review"].set_value("code-review");
  await click("launch");
  expect(texts.join("\n")).toMatch(/Add or clear/);
  expect(launched()).toEqual([]);
  await click("skill-add");
  await click("launch");
  expect(launched()).toEqual([["hermes", "chat", "--skills", "code-review"]]);
});

test("only resumable launches depend on the registry, which is left intact when unreadable", async () => {
  stored = "not json";
  const passthrough = await open();
  await passthrough("agent:gemini");
  await passthrough("launch");
  expect(launched()).toEqual([["gemini"]]);
  const resumable = await open();
  await resumable("agent:claude");
  await resumable("launch");
  expect(texts.join("\n")).toMatch(/No launch was sent/);
  expect(launched()).toEqual([["gemini"]]);
  expect(stored).toBe("not json");
  expect(writes).toBe(0);
});

test("without a choice the agent starts in the active workspace and its folder", async () => {
  const click = await open();
  await click("agent:gemini");
  await click("launch");
  expect(sent).toEqual([{ space: "sp1", name: "gemini", folder: "/project", argv: ["gemini"] }]);
  expect(hcCalls).toEqual([]);
});

test("the agent starts in the chosen workspace and project folder", async () => {
  folderPath = "/picked/it's $project";
  const click = await open();
  await click("space:sp2");
  await click("agent:gemini");
  await click("folder-pick");
  await click("launch");
  expect(sent).toEqual([{ space: "sp2", name: "gemini", folder: "/picked/it's $project", argv: ["gemini"] }]);
});

test("another workspace brings its own folder, which a cancelled picker keeps", async () => {
  folderPath = "/picked";
  const click = await open();
  await click("folder-pick");
  await click("space:sp2");
  folderPath = null;
  await click("folder-pick");
  await click("agent:gemini");
  await click("launch");
  expect(sent.map(args => [args.space, args.folder])).toEqual([["sp2", "/other"]]);
});

test("a picked folder can be reset to the workspace folder", async () => {
  folderPath = "/picked";
  const click = await open();
  await click("folder-pick");
  expect(texts).toContain("/picked");
  await click("folder-reset");
  expect(clicks.has("folder-reset")).toBe(false);
  await click("agent:gemini");
  await click("launch");
  expect(sent.map(args => [args.space, args.folder])).toEqual([["sp1", "/project"]]);
});

test("a remote workspace checks its own launchers and keeps its folder", async () => {
  const click = await open();
  await click("agent:claude");
  await click("space:sp3");
  expect(checkedOn).toEqual([null, "box"]);
  expect(clicks.has("folder-pick")).toBe(false);
  expect(clicks.has("launch") && disabled.has("launch")).toBe(true);
  await click("agent:gemini");
  await click("launch");
  expect(sent).toEqual([{ space: "sp3", name: "gemini", folder: "/srv/app", argv: ["gemini"] }]);
});

test("a workspace whose machine is unavailable is not offered", async () => {
  await open();
  expect(clicks.has("space:sp2")).toBe(true);
  expect(clicks.has("space:sp4")).toBe(false);
});

test("the model comes from the launcher's list, never from typed text", async () => {
  const codex = await open();
  await codex("agent:codex");
  expect(Object.keys(inputs)).toEqual(["e.g. code-review", "e.g. reviewer", "Message text"]);
  expect(texts).toContain("GPT-6.2-Sol");
  await codex("model:gpt-6.2-sol");
  await codex("launch");
  const claude = await open();
  await claude("agent:claude");
  expect(texts.join("\n")).toMatch(/Sonnet 5\.5/);
  await claude("model:sonnet");
  await claude("model:");
  await claude("model:opus[1m]");
  await claude("launch");
  expect(launched()).toEqual([
    ["codex", "--no-daemon", "--model", "gpt-6.2-sol"],
    ["claude", "--model", "opus[1m]", "--session-id", expect.stringMatching(/^[0-9a-f-]{36}$/)],
  ]);
});

test("a launcher without a verified model list keeps the provider default and says why", async () => {
  const click = await open();
  await click("agent:hermes");
  expect([...clicks.keys()].filter(id => id.startsWith("model:"))).toEqual([]);
  expect(texts.join("\n")).toMatch(/Hermes.*config\.yaml/);
});

test("a Pi model starts and resumes only on the provider it was listed for", async () => {
  const click = await open();
  await click("agent:pi");
  await click("model:openrouter/moonshotai/kimi-k2.7-code");
  await click("launch");
  const [id] = JSON.parse(stored!).instances.map((instance: { id: string }) => instance.id);
  const resume = await open();
  await resume("mode:resume");
  await resume(`resume:${id}`);
  const session = id.slice(3);
  expect(launched()).toEqual([
    ["pi", "--provider", "openrouter", "--model", "moonshotai/kimi-k2.7-code", "--session-id", session],
    ["pi", "--provider", "openrouter", "--model", "moonshotai/kimi-k2.7-code", "--session", session],
  ]);
});

test("the focused folder is only the first choice; the workspace folder stays one click away", async () => {
  focus = { space: "sp1", cwd: "/project/packages/app" };
  const click = await open();
  expect(texts).toContain("/project/packages/app");
  await click("folder-reset");
  await click("agent:gemini");
  await click("launch");
  expect(sent.map(args => args.folder)).toEqual(["/project"]);
});

test("a focused remote workspace starts in its workspace folder", async () => {
  activeSpace = "sp3";
  focus = { space: "sp3", cwd: "/home/me/elsewhere" };
  const click = await open();
  await click("agent:gemini");
  await click("launch");
  expect(sent).toEqual([{ space: "sp3", name: "gemini", folder: "/srv/app", argv: ["gemini"] }]);
});

test("only the newest launcher check decides what the dialog shows", async () => {
  heldChecks = [];
  const view = new AstroAgent() as any;
  view.init(null, cx);
  for (const id of ["space:sp3", "space:sp2"]) {
    render(view);
    clicks.get(id)!(null, cx);
  }
  expect(checkedOn).toEqual([null, "box", null]);
  heldChecks[2].resolve([{ key: "gemini", name: "gemini", run: ["gemini"], installed: true }]);
  heldChecks[1].resolve(launchers());
  heldChecks[0].reject(new Error("late failure"));
  await Promise.all(pending);
  render(view);
  expect(texts.join("\n")).not.toMatch(/Could not check/);
  expect([...clicks.keys()].filter(id => id.startsWith("agent:"))).toEqual(["agent:gemini"]);
});

test("a named agent starts through herdr-core under its name, in the chosen space and folder", async () => {
  const click = await open();
  await click("agent:claude");
  inputs["e.g. reviewer"].set_value(" reviewer ");
  await click("launch");
  const [{ id }] = JSON.parse(stored!).instances;
  expect(hcCalls).toEqual([["templates", "--json"], ["run", "--bg", "--json", "--no-parent", "--name", "reviewer", "--cwd", "/project",
    "--label", "herdr.space=sp1", "--label", "astro-agent=1", "--", "claude", "--session-id", id.slice(3)]]);
  expect(sent).toEqual([]);
});

test("a named agent in a workspace without a folder starts in the home folder", async () => {
  const click = await open();
  await click("space:sp5");
  await click("agent:gemini");
  inputs["e.g. reviewer"].set_value("helper");
  await click("launch");
  expect(hcCalls.find(args => args[0] === "run")!.slice(6, 8)).toEqual(["--cwd", "/Users/me"]);
});

test("a name herdr-core would refuse is rejected before anything is saved or started", async () => {
  for (const name of ["Reviewer", "t7", "-x", "has space", "a".repeat(33)]) {
    const click = await open();
    await click("agent:claude");
    inputs["e.g. reviewer"].set_value(name);
    await click("launch");
    expect(texts.join("\n")).toMatch(/name/i);
  }
  expect(hcCalls).toEqual([]);
  expect(sent).toEqual([]);
  expect(writes).toBe(0);
});

test("a name a live agent already holds is refused, whether Astro or herdr-core notices first", async () => {
  peers = [peer("t3", "reviewer", "working", "live", null)];
  const listed = await open();
  await listed("agent:claude");
  inputs["e.g. reviewer"].set_value("reviewer");
  await listed("launch");
  expect(texts.join("\n")).toMatch(/reviewer.*already/);
  expect(hcCalls).toEqual([]);
  expect(writes).toBe(0);
  peers = [];
  hcResult = { code: 1, stdout: "", stderr: JSON.stringify({ error: { kind: "name_taken", message: "a live terminal is already named \"reviewer\"" } }) };
  const raced = await open();
  await raced("agent:gemini");
  inputs["e.g. reviewer"].set_value("reviewer");
  await raced("launch");
  expect(texts.join("\n")).toMatch(/already named "reviewer"/);
});

test("an agent in a remote workspace cannot be named and nothing starts", async () => {
  const click = await open();
  await click("space:sp3");
  await click("agent:gemini");
  inputs["e.g. reviewer"].set_value("remote-helper");
  await click("launch");
  expect(texts.join("\n")).toMatch(/this computer/);
  expect(hcCalls).toEqual([]);
  expect(sent).toEqual([]);
});

test("the message view offers only live, named Astro agents on this computer", async () => {
  peers = [peer("t1", "alice"), peer("t2", "bob", null, "finished"), peer("t3", "zed", "idle", "live", null),
    peer("box/t4", "far"), peer("t5", null), peer("t6", "carol", "working")];
  const click = await open();
  await click("mode:message");
  expect([...clicks.keys()].filter(id => id.startsWith("to:"))).toEqual(["to:t1", "to:t6"]);
});

test("a message goes as data only to the chosen agent's address, and only while herdr-core can recheck its status", async () => {
  peers = [peer("t1", "alice"), peer("t6", "carol", "done")];
  const click = await open();
  await click("mode:message");
  await click("to:t1");
  inputs["Message text"].set_value(" -review src/x.rs; $(rm -rf ~) ");
  await click("send");
  expect(texts).toContain("Sent to alice.");
  await click("to:t6");
  inputs["Message text"].set_value("next");
  await click("send");
  expect(texts.join("\n")).toMatch(/carol is done/);
  expect(hcCalls).toEqual([["send", "--json", "--if", "idle", "--", "t1", "-review src/x.rs; $(rm -rf ~)"]]);
});

test("a recipient that is gone, renamed, blocked or not reporting is refused and nothing is sent", async () => {
  for (const now of [[], [peer("t9", "alice")], [peer("t1", "alice", "blocked")], [peer("t1", "alice", null)], [peer("t1", "alice", "done")]]) {
    peers = [peer("t1", "alice")];
    const click = await open();
    await click("mode:message");
    await click("to:t1");
    inputs["Message text"].set_value("hello");
    peers = now;
    await click("send");
    expect(texts.join("\n")).toMatch(/alice/);
    expect(texts).not.toContain("Sent to alice.");
  }
  expect(hcCalls).toEqual([]);
});

test("an empty message is not sent, and a refusal from herdr-core is shown, not reported as sent", async () => {
  peers = [peer("t1", "alice")];
  const click = await open();
  await click("mode:message");
  await click("to:t1");
  await click("send");
  expect(hcCalls).toEqual([]);
  hcResult = { code: 10, stdout: "", stderr: JSON.stringify({ error: { kind: "status_mismatch", message: "t1 is working, not idle" } }) };
  inputs["Message text"].set_value("hello");
  await click("send");
  expect(texts.join("\n")).toMatch(/Not sent to alice: t1 is working, not idle/);
  expect(texts).not.toContain("Sent to alice.");
});

test("docked beside a chat, the composer opens ready, leaves out exactly that chat, and types nowhere else", async () => {
  modProps = { overlay: "o1" };
  await open();
  expect(clicks.has("cancel")).toBe(true);
  modProps = { mode: "message", source: "t1" };
  peers = [peer("t1", "alice"), peer("t6", "bob"), peer("t7", "carol")];
  const click = await open();
  expect(clicks.has("cancel") || clicks.has("mode:new")).toBe(false);
  expect([...clicks.keys()].filter(id => id.startsWith("to:"))).toEqual(["to:t6", "to:t7"]);
  await click("to:t6");
  inputs["Message text"].set_value("please review");
  await click("send");
  expect(hcCalls).toEqual([["send", "--json", "--if", "idle", "--", "t6", "please review"]]);
  expect(sent).toEqual([]);
  expect(commands).toEqual([]);
});

test("a docked composer that does not know its chat offers no recipient", async () => {
  modProps = { mode: "message" };
  peers = [peer("t1", "alice"), peer("t6", "bob")];
  await open();
  expect([...clicks.keys()].filter(id => id.startsWith("to:"))).toEqual([]);
  expect(texts.join("\n")).toMatch(/dock it again/);
});

test("the dialog docks a composer below the chat it was opened from, bound to the terminal shown there", async () => {
  modProps = { overlay: "o1" };
  peers = [peer("t1", "alice"), peer("t9", "ivy")];
  for (const [shown, source] of [[null, "t1"], ["t9", "t9"]]) {
    focus = { space: "sp1", tab: "tb1", pane: "p1", terminal: "t1", shown, cwd: "/project" };
    const click = await open();
    await click("mode:message");
    await click("dock");
    expect(commands.pop()).toEqual(["pane.split", { direction: "down", pane: "p1", mod: "astro-agent", props: { mode: "message", source } }]);
  }
  focus = { space: "sp1", tab: "tb1", pane: null, terminal: "t1", shown: null, cwd: "/project" };
  const block = await open();
  await block("mode:message");
  expect(clicks.has("dock")).toBe(false);
});

test("a send herdr-core may already have typed is reported as unconfirmed, not as not sent", async () => {
  peers = [peer("t1", "alice")];
  const click = await open();
  await click("mode:message");
  await click("to:t1");
  inputs["Message text"].set_value("hello");
  hcResult = { code: 1, stdout: "", stderr: JSON.stringify({ error: { kind: "unavailable", message: "lost the core's reply" } }) };
  await click("send");
  expect(texts.join("\n")).toMatch(/not confirmed.*Check alice/);
  expect(texts.join("\n")).not.toMatch(/Not sent/);
  expect(inputs["Message text"].value()).toBe("hello");
});

test("a send outlasts herdr-core's default 60 s draft hold, and an unanswered send keeps the message", async () => {
  peers = [peer("t1", "alice")];
  const click = await open();
  await click("mode:message");
  await click("to:t1");
  inputs["Message text"].set_value("hello");
  execFailure = new Error("hc took longer than 120 s and was stopped");
  await click("send");
  expect(execTimeouts[0]).toBeGreaterThan(60_000);
  expect(texts.join("\n")).toMatch(/hc took longer.*Check alice/);
  expect(texts).not.toContain("Sent to alice.");
  expect(inputs["Message text"].value()).toBe("hello");
});

test("a launcher that shares a herdr-core template's name cannot be named; unnamed launches are unchanged", async () => {
  templateNames = ["Claude", "reviewer"];
  const named = await open();
  await named("agent:claude");
  inputs["e.g. reviewer"].set_value("lead");
  await named("launch");
  expect(texts.join("\n")).toMatch(/template.*claude/i);
  expect(hcCalls).toEqual([["templates", "--json"]]);
  expect(writes).toBe(0);
  const unnamed = await open();
  await unnamed("agent:claude");
  await unnamed("launch");
  expect(launched()).toEqual([["claude", "--session-id", expect.stringMatching(/^[0-9a-f-]{36}$/)]]);
  const other = await open();
  await other("agent:gemini");
  inputs["e.g. reviewer"].set_value("helper");
  await other("launch");
  expect(hcCalls.at(-1)!.slice(-2)).toEqual(["--", "gemini"]);
});
