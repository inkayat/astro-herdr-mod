import { afterEach, beforeEach, expect, test } from "bun:test";
import { chmodSync, copyFileSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

// The inbox command runs for real under sh with the system jq; only herdr-core's `hc` is a test double that answers
// `get` from fixtures shaped like `hc get --json` output and records every call.
const alice = "aa-11111111-1111-4111-8111-111111111111";
const bob = "aa-22222222-2222-4222-8222-222222222222";
const bob2 = "aa-33333333-3333-4333-8333-333333333333";
const notice = "Astro inbox: you have a new message. Use your astro-inbox skill to read and acknowledge it.";
let dir = "";

type Status = { app: string; state: string; msg?: string } | null;
function terminal(address: string, name: string, id: string | null, status: Status = { app: "claude-code", state: "idle" }, state = "live", extra: Record<string, string> = {}) {
  return JSON.stringify({ address, argv: ["/opt/bin/claude", "--session-id", "x"], cwd: "/w", foreground: { argv: ["claude"], cwd: "/w", name: "claude", pid: 7 },
    labels: { ...(id ? { "astro-agent": id } : {}), "herdr.space": "sp1", where: "lab / 3", ...extra }, name, notify: true, parent: null, state, status, template: null, turn: 1 });
}
function hold(key: string, json: string) { writeFileSync(join(dir, "hc", "terminals", `${key}.json`), json); }
function calls() {
  const log = join(dir, "hc", "calls");
  return existsSync(log) ? readFileSync(log, "utf8").split("\n").filter(Boolean).map(line => line.split("\t").slice(0, -1)) : [];
}
function run(args: string[], me = "") {
  const env: Record<string, string> = { PATH: `${join(dir, "hc", "bin")}:/usr/bin:/bin`, FAKE_HC: join(dir, "hc") };
  if (me) env.HC_TERMINAL_ID = me;
  const r = Bun.spawnSync(["sh", join(dir, "astro-msg"), ...args], { env });
  return { code: r.exitCode, out: r.stdout.toString(), err: r.stderr.toString() };
}
/** What the panel and the skill do: ask for a draft path, write the message there as data, then send that draft. */
function send(to: string, body: string, { me = "", id = "" } = {}) {
  const draft = run(["draft"], me);
  expect(draft.code).toBe(0);
  const path = draft.out.trim();
  writeFileSync(path, body);
  return { ...run(["send", ...(id ? ["--id", id] : []), "--draft", path, "--", to], me), path };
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

test("a message written to a private draft is queued byte for byte, and only a fixed notice is typed", () => {
  // The old here-document marker on a line of its own must stay message text.
  const body = "Review src/x.rs; $(rm -rf ~) `id` \"quoted\"\nASTRO_MESSAGE\nlast line without newline";
  const r = send("bob", body, { id: bob });
  expect(r.code).toBe(0);
  const [msg] = files(bob, "queued");
  expect(r.out).toBe(`queued ${msg} for bob\nnotified bob\n`);
  expect(existsSync(r.path)).toBe(false);
  expect(files(bob, "tmp")).toEqual([]);
  const text = readFileSync(join(box(bob, "queued"), msg), "utf8");
  expect(text).toMatch(new RegExp(`^id: ${msg}\nfrom: person\nto: bob ${bob}\nat: \\d{4}-\\d\\d-\\d\\dT\\d\\d:\\d\\d:\\d\\dZ\n\n`));
  expect(text.slice(text.indexOf("\n\n") + 2)).toBe(body);
  expect(statSync(join(box(bob, "queued"), msg)).mode & 0o077).toBe(0);
  expect(statSync(join(dir, "drafts")).mode & 0o077).toBe(0);
  expect(calls().filter(call => call[0] === "send")).toEqual([["send", "--json", "--if", "idle", "--", "t2", notice]]);
  expect(calls().flat().some(arg => arg.includes("rm -rf"))).toBe(false);
});

test("an agent's message names its sender and reaches the recipient after that agent completed a turn", () => {
  // Braces inside the status message are text, not structure.
  hold("t2", terminal("t2", "bob", bob, { app: "claude-code", msg: "done } {\"state\":\"blocked\"}", state: "done" }));
  const r = send("bob", "please check x\n", { me: "t1" });
  expect(r.code).toBe(0);
  const [msg] = files(bob, "queued");
  expect(readFileSync(join(box(bob, "queued"), msg), "utf8")).toContain(`\nfrom: alice ${alice}\n`);
  // The notice carries no content, so a done agent gets it without herdr-core's idle/working recheck; blocked is still refused by Core.
  expect(calls().filter(call => call[0] === "send")).toEqual([["send", "--json", "--", "t2", notice]]);
});

test("after queueing, a recipient that cannot take a notice, or a notice herdr-core refuses or does not confirm, keeps the message queued", () => {
  for (const [status, failure, code, said] of [
    [{ app: "claude-code", state: "blocked" }, "", 10, /^not notified: bob is blocked$/m],
    [null, "", 10, /^not notified: bob is not reporting a status$/m],
    [{ app: "pi", state: "idle" }, "", 10, /^not notified: bob does not report as Claude Code$/m],
    [{ app: "claude-code", state: "working" }, '{"error":{"kind":"blocked","message":"t2 is blocked (permission)"}}', 10, /^not notified: t2 is blocked/m],
    [{ app: "claude-code", state: "working" }, "connection reset", 11, /^notice unconfirmed: connection reset$/m],
  ] as const) {
    rmSync(join(dir, "hc", "calls"), { force: true });
    rmSync(join(dir, "hc", "send-fails"), { force: true });
    hold("t2", terminal("t2", "bob", bob, status));
    if (failure) writeFileSync(join(dir, "hc", "send-fails"), failure);
    const r = send("bob", "hello");
    expect(r.code).toBe(code);
    expect(r.out).toMatch(/^queued \S+ for bob\n/);
    expect(r.out).toMatch(said);
    expect(calls().filter(call => call[0] === "send").length).toBe(failure ? 1 : 0);
  }
  expect(files(bob, "queued").length).toBe(5);
});

test("a reused name gets a fresh inbox; a send bound to the earlier agent is refused before queueing", () => {
  send("bob", "for the first bob");
  hold("bob", terminal("t9", "bob", bob2)); hold("t9", terminal("t9", "bob", bob2));
  const stale = send("bob", "late", { id: bob });
  expect(stale.code).toBe(2);
  expect(stale.out).toBe("refused: the name bob now belongs to a different agent; choose it again\n");
  expect(send("bob", "for the second bob").code).toBe(0);
  expect(files(bob, "queued").length).toBe(1);
  expect(files(bob2, "queued").length).toBe(1);
  expect(run(["inbox"], "t9").out).not.toMatch(/first bob/);
});

test("nothing is queued for a missing, stopped, mismatched, non-Astro, address-shaped or empty target", () => {
  hold("carol", terminal("t3", "carol", null));
  hold("dave", terminal("t4", "dave", bob2, null, "finished", { state: "live" }));
  hold("erin", terminal("t5", "frank", bob2));
  hold("far", terminal("box/t6", "far", bob2));
  for (const [name, body, why] of [["nobody", "hi", /no running agent is named nobody/], ["carol", "hi", /carol is not a named Astro Agent/],
    ["dave", "hi", /dave is not running/], ["erin", "hi", /erin is not running here/], ["far", "hi", /far is not running here/],
    ["t2", "hi", /not an agent name: t2/], ["bob", " \n ", /the message is empty/], ["../bob", "hi", /not an agent name/]] as const) {
    const r = send(name, body);
    expect(r.code).toBe(2);
    expect(r.out).toMatch(new RegExp(`^refused: ${why.source}`));
  }
  expect(existsSync(join(dir, "inbox"))).toBe(false);
  expect(calls().filter(call => call[0] === "send")).toEqual([]);
});

test("only a draft Astro handed out is read, and identifiers must be whole tokens", () => {
  writeFileSync(join(dir, "outside"), "not a draft");
  const draft = run(["draft"]).out.trim();
  writeFileSync(draft, "fine");
  for (const path of [join(dir, "outside"), `${draft}\n${draft}`, join(dir, "drafts", "..", "outside")]) {
    const r = run(["send", "--draft", path, "--", "bob"]);
    expect(r.code).toBe(2);
    expect(r.out).toMatch(/^refused: /);
  }
  send("alice", "first");
  const [msg] = files(alice, "queued");
  for (const command of ["read", "ack"]) {
    expect(run([command, `x\n${msg}`], "t1").code).not.toBe(0);
    expect(run([command, `${msg}\nx`], "t1").code).not.toBe(0);
  }
  expect(files(alice, "queued")).toEqual([msg]);
  expect(run(["send", "--id", `${bob}\n${alice}`, "--draft", draft, "--", "bob"]).out).toMatch(/^refused: /);
});

test("an explicit but empty agent id is refused, not treated as a send by name", () => {
  const draft = run(["draft"]).out.trim();
  writeFileSync(draft, "bound to an agent");
  const r = run(["send", "--id", "", "--draft", draft, "--", "bob"]);
  expect(r.code).toBe(2);
  expect(r.out).toBe("refused: not an Astro agent id\n");
  expect(existsSync(draft)).toBe(false);
  expect(existsSync(join(dir, "inbox"))).toBe(false);
});

test("a draft named through another spelling of the same private folder is accepted", () => {
  // An app home given with a trailing slash, or through a symlinked parent such as macOS's /var, names the same folder.
  for (const spell of [(path: string) => path.replace("/drafts/", "//drafts/"), (path: string) => `${realpathSync(join(dir, "drafts"))}/${path.split("/").pop()}`]) {
    const draft = spell(run(["draft"]).out.trim());
    writeFileSync(draft, "same folder");
    const r = run(["send", "--draft", draft, "--", "bob"]);
    expect(r.out).toMatch(/^queued \S+ for bob\n/);
    expect(existsSync(draft)).toBe(false);
  }
  expect(files(bob, "queued").length).toBe(2);
});

test("a receiver reads its own queued messages oldest first and acknowledges them, which moves them to acked", () => {
  send("alice", "first");
  Bun.sleepSync(1100);
  send("alice", "second");
  send("bob", "not for alice");
  const list = run(["inbox"], "t1").out.trim().split("\n");
  expect(list.map(line => line.split(" ")[0])).toEqual(files(alice, "queued").sort());
  const [first, second] = list.map(line => line.split(" ")[0]);
  expect(run(["read", first], "t1").out).toMatch(/\n\nfirst$/);
  expect(run(["ack", first], "t1").out).toBe(`acknowledged ${first}\n`);
  expect(files(alice, "queued")).toEqual([second]);
  expect(files(alice, "acked")).toEqual([first]);
  expect(run(["read", first], "t1").out).toMatch(/\n\nfirst$/);
  expect(run(["ack", first], "t1").code).not.toBe(0);
  expect(run(["read", files(bob, "queued")[0]], "t1").code).not.toBe(0);
  expect(run(["ack", "../../bob/queued/x"], "t1").code).not.toBe(0);
  expect(run(["inbox"]).code).not.toBe(0);
});
