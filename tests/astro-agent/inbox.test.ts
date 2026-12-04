import { afterEach, beforeEach, expect, test } from "bun:test";
import { chmodSync, copyFileSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

// The inbox command runs for real under sh; only herdr-core's `hc` is a test double that answers `get` from
// fixtures shaped like `hc get --json` output and records every call.
const alice = "aa-11111111-1111-4111-8111-111111111111";
const bob = "aa-22222222-2222-4222-8222-222222222222";
const bob2 = "aa-33333333-3333-4333-8333-333333333333";
const notice = "Astro inbox: you have a new message. Use your astro-inbox skill to read and acknowledge it.";
let dir = "";

function terminal(address: string, name: string, id: string | null, status: { app: string; state: string } | null = { app: "claude-code", state: "idle" }, state = "live") {
  const labels = id ? `{"astro-agent":"${id}","herdr.space":"sp1","where":"lab / 3"}` : `{"where":"lab / 4"}`;
  return `{"address":"${address}","argv":["/opt/bin/claude","--session-id","x"],"cwd":"/w","foreground":{"argv":["claude"],"cwd":"/w","name":"claude","pid":7},`
    + `"labels":${labels},"name":"${name}","notify":true,"parent":null,"state":"${state}","status":${status ? JSON.stringify(status) : "null"},"template":null,"turn":1}`;
}
function hold(key: string, json: string) { writeFileSync(join(dir, "hc", "terminals", `${key}.json`), json); }
function calls() {
  const log = join(dir, "hc", "calls");
  return existsSync(log) ? readFileSync(log, "utf8").split("\n").filter(Boolean).map(line => line.split("\t").slice(0, -1)) : [];
}
function run(args: string[], { me = "", stdin = "" } = {}) {
  const env: Record<string, string> = { PATH: `${join(dir, "hc", "bin")}:/usr/bin:/bin`, FAKE_HC: join(dir, "hc") };
  if (me) env.HC_TERMINAL_ID = me;
  const r = Bun.spawnSync(["sh", join(dir, "astro-msg"), ...args], { env, stdin: new TextEncoder().encode(stdin) });
  return { code: r.exitCode, out: r.stdout.toString(), err: r.stderr.toString() };
}
const box = (id: string, state: string) => join(dir, "inbox", id, state);
const files = (id: string, state: string) => existsSync(box(id, state)) ? readdirSync(box(id, state)) : [];

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "astro-msg-"));
  copyFileSync(join(import.meta.dir, "../../src/astro-agent/astro-msg.sh"), join(dir, "astro-msg"));
  mkdirSync(join(dir, "hc", "bin"), { recursive: true });
  mkdirSync(join(dir, "hc", "terminals"));
  writeFileSync(join(dir, "hc", "bin", "hc"), `#!/bin/sh
printf '%s\\t' "$@" >> "$FAKE_HC/calls"; printf '\\n' >> "$FAKE_HC/calls"
case $1 in
  get) for t; do :; done; f="$FAKE_HC/terminals/$t.json"
    [ -f "$f" ] || { echo '{"error":{"kind":"not_found","message":"no terminal"}}' >&2; exit 3; }; cat "$f";;
  send) [ -f "$FAKE_HC/send-fails" ] && { cat "$FAKE_HC/send-fails" >&2; exit 9; }; echo '{"started":true}';;
esac
`);
  chmodSync(join(dir, "hc", "bin", "hc"), 0o755);
  hold("alice", terminal("t1", "alice", alice)); hold("t1", terminal("t1", "alice", alice));
  hold("bob", terminal("t2", "bob", bob)); hold("t2", terminal("t2", "bob", bob));
});
afterEach(() => rmSync(dir, { recursive: true, force: true }));

test("a person's message is queued whole in the named agent's own inbox, and only a fixed notice is typed", () => {
  const body = "Review src/x.rs; $(rm -rf ~) `id` \"quoted\"\nsecond line";
  const r = run(["send", "--id", bob, "--body", body, "--", "bob"]);
  expect(r.code).toBe(0);
  const [msg] = files(bob, "queued");
  expect(r.out).toBe(`queued ${msg} for bob\nnotified bob\n`);
  expect(files(bob, "tmp")).toEqual([]);
  const text = readFileSync(join(box(bob, "queued"), msg), "utf8");
  expect(text).toMatch(new RegExp(`^id: ${msg}\nfrom: person\nto: bob ${bob}\nat: \\d{4}-\\d\\d-\\d\\dT\\d\\d:\\d\\d:\\d\\dZ\n\n`));
  expect(text.endsWith(`\n\n${body}\n`)).toBe(true);
  expect(statSync(join(box(bob, "queued"), msg)).mode & 0o077).toBe(0);
  const sends = calls().filter(call => call[0] === "send");
  expect(sends).toEqual([["send", "--json", "--if", "idle", "--", "t2", notice]]);
});

test("an agent's message names its sender and reaches the recipient after that agent completed a turn", () => {
  hold("t2", terminal("t2", "bob", bob, { app: "claude-code", state: "done" }));
  const r = run(["send", "bob"], { me: "t1", stdin: "please check x\n" });
  expect(r.code).toBe(0);
  const [msg] = files(bob, "queued");
  expect(readFileSync(join(box(bob, "queued"), msg), "utf8")).toContain(`\nfrom: alice ${alice}\n`);
  // The notice carries no content, so a done agent gets it without herdr-core's idle/working recheck; blocked is still refused by Core.
  expect(calls().filter(call => call[0] === "send")).toEqual([["send", "--json", "--", "t2", notice]]);
});

test("a notice that cannot be delivered, or a recipient that cannot take one, leaves the message queued and is not retried", () => {
  for (const [status, failing] of [[{ app: "claude-code", state: "blocked" }, false], [null, false], [{ app: "pi", state: "idle" }, false],
    [{ app: "claude-code", state: "working" }, true]] as const) {
    rmSync(join(dir, "hc", "calls"), { force: true });
    hold("t2", terminal("t2", "bob", bob, status));
    if (failing) writeFileSync(join(dir, "hc", "send-fails"), "t2 is blocked");
    const r = run(["send", "bob"], { stdin: "hello" });
    expect(r.code).toBe(10);
    expect(r.out).toMatch(/^queued \S+ for bob\n$/);
    expect(r.err).toMatch(/queued; not notified/);
    expect(calls().filter(call => call[0] === "send").length).toBe(failing ? 1 : 0);
  }
  expect(files(bob, "queued").length).toBe(4);
});

test("a reused name gets a fresh inbox; a send bound to the earlier agent is refused", () => {
  run(["send", "bob"], { stdin: "for the first bob" });
  hold("bob", terminal("t9", "bob", bob2)); hold("t9", terminal("t9", "bob", bob2));
  const stale = run(["send", "--id", bob, "--body", "late", "--", "bob"]);
  expect(stale.code).not.toBe(0);
  expect(stale.err).toMatch(/now belongs to a different agent/);
  expect(run(["send", "bob"], { stdin: "for the second bob" }).code).toBe(0);
  expect(files(bob, "queued").length).toBe(1);
  expect(files(bob2, "queued").length).toBe(1);
  expect(run(["inbox"], { me: "t9" }).out).not.toMatch(/first bob/);
});

test("no message is queued for a missing, stopped, non-Astro or empty target", () => {
  hold("carol", terminal("t3", "carol", null));
  hold("dave", terminal("t4", "dave", bob2, null, "finished"));
  for (const [name, body, why] of [["nobody", "hi", /no running agent is named nobody/], ["carol", "hi", /not a named Astro Agent/],
    ["dave", "hi", /dave is not running/], ["bob", " \n ", /empty/], ["../bob", "hi", /not an agent name/]] as const) {
    const r = run(["send", name], { stdin: body });
    expect(r.code).not.toBe(0);
    expect(r.code).not.toBe(10);
    expect(r.err).toMatch(why);
  }
  expect(readdirSync(dir).includes("inbox")).toBe(false);
});

test("a receiver reads its own queued messages oldest first and acknowledges them, which moves them to acked", () => {
  run(["send", "alice"], { stdin: "first" });
  Bun.sleepSync(1100);
  run(["send", "alice"], { stdin: "second" });
  run(["send", "bob"], { stdin: "not for alice" });
  const list = run(["inbox"], { me: "t1" }).out.trim().split("\n");
  expect(list.map(line => line.split(" ")[0])).toEqual(files(alice, "queued").sort());
  const [first, second] = list.map(line => line.split(" ")[0]);
  expect(run(["read", first], { me: "t1" }).out).toMatch(/\n\nfirst\n$/);
  expect(run(["ack", first], { me: "t1" }).out).toBe(`acknowledged ${first}\n`);
  expect(files(alice, "queued")).toEqual([second]);
  expect(files(alice, "acked")).toEqual([first]);
  expect(run(["read", first], { me: "t1" }).out).toMatch(/\n\nfirst\n$/);
  expect(run(["ack", first], { me: "t1" }).code).not.toBe(0);
  expect(run(["read", files(bob, "queued")[0]], { me: "t1" }).code).not.toBe(0);
  expect(run(["ack", "../../bob/queued/x"], { me: "t1" }).code).not.toBe(0);
  expect(run(["inbox"]).code).not.toBe(0);
});
