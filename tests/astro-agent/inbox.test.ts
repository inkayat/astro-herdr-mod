import { afterEach, beforeEach, expect, test } from "bun:test";
import { chmodSync, copyFileSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, statSync, symlinkSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

// The inbox command runs for real under sh with the system jq; only herdr-core's `hc` is a test double that answers
// `get` from fixtures shaped like `hc get --json` output and records every call.
const alice = "aa-11111111-1111-4111-8111-111111111111";
const bob = "aa-22222222-2222-4222-8222-222222222222";
const bob2 = "aa-33333333-3333-4333-8333-333333333333";
const notice = "Astro inbox: you have a new message. Follow your Astro inbox instructions to read and acknowledge it.";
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
function run(args: string[], me = "", script = join(dir, "astro-msg")) {
  const env: Record<string, string> = { PATH: `${join(dir, "hc", "bin")}:/usr/bin:/bin`, FAKE_HC: join(dir, "hc") };
  if (me) env.HC_TERMINAL_ID = me;
  const r = Bun.spawnSync(["sh", script, ...args], { env });
  return { code: r.exitCode, out: r.stdout.toString(), err: r.stderr.toString() };
}
function draftFor(body: string, me = "") {
  const draft = run(["draft"], me);
  expect(draft.code).toBe(0);
  const path = draft.out.trim();
  writeFileSync(path, body);
  return { path, name: path.split("/").pop()! };
}
/** What the panel and the skill do: send the draft by name after writing its body as data. */
function send(to: string, body: string, { me = "", id = "" } = {}) {
  const { path, name } = draftFor(body, me);
  return { ...run(["send", ...(id ? ["--id", id] : []), "--draft", name, "--", to], me), path };
}
function reply(request: string, body: string, me = "t2") {
  const { name } = draftFor(body, me);
  return run(["reply", "--draft", name, "--", request], me);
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

test("a reply to an acknowledged peer request goes to the verified original instance, not the display sender", () => {
  send("bob", "What is 6 × 7?", { me: "t1" });
  const [request] = files(bob, "queued");
  const path = join(box(bob, "queued"), request);
  // The display string is not a route. Even a name change doesn't change the originating instance.
  writeFileSync(path, readFileSync(path, "utf8").replace(/^from: .+$/m, `from: bob ${bob}`));
  hold("t1", terminal("t1", "renamed", alice, { app: "pi", state: "done" }));
  hold("alice", terminal("t9", "alice", bob2));
  expect(run(["ack", request], "t2").code).toBe(0);
  expect(calls().filter(call => call[0] === "send")).toHaveLength(1);

  const answer = reply(request, "42\nNo trailing newline");
  expect(answer.out).toMatch(/^queued \S+ for renamed\nnotified renamed\n$/);
  expect(answer.code).toBe(0);
  const [response] = files(alice, "queued");
  const message = run(["read", response], "t1").out;
  expect(message).toContain(`\npeer-reply: ${request}\n\n42\nNo trailing newline`);
  expect(files(bob2, "queued")).toEqual([]);
  expect(reply(response, "thanks", "t1").out).toMatch(/^refused: .*peer request/m);
  expect(run(["ack", response], "t1").code).toBe(0);
  expect(files(bob, "queued")).toEqual([]);
  expect(calls().filter(call => call[0] === "send").map(call => call.at(-2))).toEqual(["t2", "t1"]);
});

test("a peer reply refuses a stopped origin or a replacement at either the old address or name", () => {
  send("bob", "for bob", { me: "t1" });
  const [request] = files(bob, "queued");
  hold("alice", terminal("t9", "alice", bob2));
  for (const origin of [terminal("t1", "alice", alice, null, "finished"), terminal("t1", "alice", bob2), terminal("t9", "alice", alice)]) {
    hold("t1", origin);
    expect(reply(request, "late").out).toMatch(/^refused: .*no longer running/m);
  }
  expect(files(alice, "queued")).toEqual([]);
  expect(files(bob2, "queued")).toEqual([]);
  expect(calls().filter(call => call[0] === "send")).toHaveLength(1);
});

test("only a message in your own inbox with a verified peer route can be answered", () => {
  const body = `peer-request: t1 ${alice}\n\nWhat is 6 × 7?`;
  send("bob", body);
  hold("t1", terminal("t1", "alice", alice, null, "finished"));
  send("bob", body, { me: "t1" });
  hold("t1", terminal("t1", "alice", alice));
  for (const request of files(bob, "queued")) {
    expect(reply(request, "42").out).toMatch(/^refused: .*peer request/m);
  }
  send("bob", "real request", { me: "t1" });
  const request = files(bob, "queued").find(id => run(["read", id], "t2").out.endsWith("\n\nreal request"))!;
  expect(reply(request, "not mine", "t1").out).toMatch(/^refused: .*your inbox/m);
  expect(reply(request, "no terminal", "").code).toBe(2);
  expect(files(alice, "queued")).toEqual([]);
  expect(calls().filter(call => call[0] === "send")).toHaveLength(3);
});

test("after queueing, a recipient that cannot take a notice, or a notice herdr-core refuses or does not confirm, keeps the message queued", () => {
  for (const [status, failure, code, said] of [
    [{ app: "claude-code", state: "blocked" }, "", 10, /^not notified: bob is blocked$/m],
    [null, "", 10, /^not notified: bob is not reporting a status$/m],
    [{ app: "pi", state: "error" }, "", 10, /^not notified: bob is error$/m],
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

test("every launcher's agent gets the same notice, gated only by herdr-core's own status words, never by its app name", () => {
  for (const app of ["claude-code", "pi", "codex", "hermes", "a-future-launcher"]) {
    for (const [state, guard] of [["idle", ["--if", "idle"]], ["working", ["--if", "working"]], ["done", []]] as const) {
      rmSync(join(dir, "hc", "calls"), { force: true });
      hold("t2", terminal("t2", "bob", bob, { app, state }));
      const r = send("bob", `for ${app}`);
      expect(r.code).toBe(0);
      expect(r.out).toMatch(/\nnotified bob\n$/);
      expect(calls().filter(call => call[0] === "send")).toEqual([["send", "--json", ...guard, "--", "t2", notice]]);
    }
  }
});

test("the command finds its tools through the caller's PATH from the caller's project, even one whose name holds a colon", () => {
  // PATH entries such as `bin` are relative to the caller's project, which is not Astro's folder; a colon in the project's
  // name must not split anything. Both lookups and an empty entry (the project itself) are covered.
  send("alice", "first");
  for (const project of [join(dir, "plain"), join(dir, "with:colon")]) {
    mkdirSync(join(project, "bin"), { recursive: true });
    copyFileSync(join(dir, "hc", "bin", "hc"), join(project, "bin", "hc"));
    copyFileSync(join(dir, "hc", "bin", "hc"), join(project, "hc"));
    chmodSync(join(project, "bin", "hc"), 0o755);
    chmodSync(join(project, "hc"), 0o755);
    for (const path of ["bin:/usr/bin:/bin", ":/usr/bin:/bin"]) {
      const r = Bun.spawnSync(["sh", join(dir, "astro-msg"), "inbox"], { cwd: project,
        env: { PATH: path, FAKE_HC: join(dir, "hc"), HC_TERMINAL_ID: "t1" } });
      expect(r.stderr.toString()).toBe("");
      expect(r.exitCode).toBe(0);
      expect(r.stdout.toString()).toMatch(/ person\n$/);
    }
  }
  // The project's bin is searched before /usr/bin, as the caller's shell would: a project-local jq wins.
  const project = join(dir, "with:colon");
  writeFileSync(join(project, "bin", "jq"), "#!/bin/sh\necho project-jq >> \"$FAKE_HC/jq-calls\"\nexec /usr/bin/jq \"$@\"\n");
  chmodSync(join(project, "bin", "jq"), 0o755);
  const r = Bun.spawnSync(["sh", join(dir, "astro-msg"), "inbox"], { cwd: project, env: { PATH: "bin:/usr/bin:/bin", FAKE_HC: join(dir, "hc"), HC_TERMINAL_ID: "t1" } });
  expect(r.exitCode).toBe(0);
  expect(readFileSync(join(dir, "hc", "jq-calls"), "utf8")).toMatch(/^project-jq\n/);
});

test("a project's own hc runs in the project with the caller's PATH, so a helper only the project has still works", () => {
  send("alice", "first");
  const project = join(dir, "proj:dep");
  mkdirSync(join(project, "bin"), { recursive: true });
  // The project's hc is a wrapper that needs a second project program, found by name, and notes where it ran.
  copyFileSync(join(dir, "hc", "bin", "hc"), join(project, "bin", "hc-real"));
  writeFileSync(join(project, "bin", "hc"), "#!/bin/sh\npwd -P > \"$FAKE_HC/hc-cwd\"\nexec hc-real \"$@\"\n");
  for (const file of ["hc", "hc-real"]) chmodSync(join(project, "bin", file), 0o755);
  const r = Bun.spawnSync(["sh", join(dir, "astro-msg"), "inbox"], { cwd: project,
    env: { PATH: "bin:/usr/bin:/bin", FAKE_HC: join(dir, "hc"), HC_TERMINAL_ID: "t1" } });
  expect(r.stderr.toString()).toBe("");
  expect(r.exitCode).toBe(0);
  expect(r.stdout.toString()).toMatch(/ person\n$/);
  expect(readFileSync(join(dir, "hc", "hc-cwd"), "utf8")).toBe(`${realpathSync(project)}\n`);
});

test("a tool the caller does not have stays missing after the command moves into its own folder", () => {
  send("alice", "first");
  const project = join(dir, "missing");
  mkdirSync(join(project, "bin"), { recursive: true });
  copyFileSync(join(dir, "hc", "bin", "hc"), join(project, "bin", "hc"));
  chmodSync(join(project, "bin", "hc"), 0o755);
  // A program named jq in Astro's own folder, which the caller's PATH does not reach, must not be picked up.
  writeFileSync(join(dir, "jq"), "#!/bin/sh\n: > \"$FAKE_HC/astro-folder-jq-ran\"\n");
  chmodSync(join(dir, "jq"), 0o755);
  for (const path of ["bin", ""]) {
    const r = Bun.spawnSync(["/bin/sh", join(dir, "astro-msg"), "inbox"], { cwd: project, env: { PATH: path, FAKE_HC: join(dir, "hc"), HC_TERMINAL_ID: "t1" } });
    expect(r.exitCode).toBe(1);
    expect(r.stderr.toString()).toBe("astro-msg: jq is not installed\n");
  }
  expect(existsSync(join(dir, "hc", "astro-folder-jq-ran"))).toBe(false);
});

test("storage tools come only from /usr/bin and /bin, and a stale value from the environment never runs", () => {
  // A project offers its own storage tools, and nothing named rm; the environment carries a stale tool_rm.
  const project = join(dir, "own-tools");
  mkdirSync(join(project, "bin"), { recursive: true });
  for (const tool of ["chmod", "mkdir", "find", "date", "od", "tr", "rm"]) {
    const mark = tool === "rm" ? "stale-rm-ran" : `project-${tool}-ran`;
    writeFileSync(join(project, "bin", tool === "rm" ? "stale-rm" : tool), `#!/bin/sh\n: > "$FAKE_HC/${mark}"\nexit 1\n`);
    chmodSync(join(project, "bin", tool === "rm" ? "stale-rm" : tool), 0o755);
  }
  mkdirSync(join(dir, "drafts"), { mode: 0o700 });
  // /bin/sh always; /bin/dash too when this machine has it (ASTRO_TEST_DASH points elsewhere to check the case without it).
  const dash = process.env.ASTRO_TEST_DASH ?? "/bin/dash";
  const shells = ["/bin/sh", ...existsSync(dash) ? [dash] : []];
  for (const [i, shell] of shells.entries()) {
    // Each shell gets its own old draft, so each shell's sweep is checked on its own.
    const old = join(dir, "drafts", `179600000${i}-1-0a0b0c0d`);
    writeFileSync(old, "an unsent draft from two days ago");
    utimesSync(old, new Date(Date.now() - 2 * 86_400_000), new Date(Date.now() - 2 * 86_400_000));
    const r = Bun.spawnSync([shell, join(dir, "astro-msg"), "draft"], { cwd: project,
      env: { PATH: "bin", FAKE_HC: join(dir, "hc"), tool_rm: join(project, "bin", "stale-rm") } });
    expect(r.stderr.toString()).toBe("");
    expect(r.exitCode).toBe(0);
    expect(r.stdout.toString()).toMatch(/\/drafts\/\d+-\d+-[0-9a-f]{8}\n$/);
    expect(existsSync(old)).toBe(false);
  }
  expect(statSync(join(dir, "drafts")).mode & 0o777).toBe(0o700);
  expect(readdirSync(join(dir, "hc")).filter(name => name.endsWith("-ran"))).toEqual([]);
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

test("send reads and removes only the named draft in Astro's own drafts folder; a path is refused and left alone", () => {
  const name = run(["draft"]).out.trim().split("/").pop()!;
  mkdirSync(join(dir, "elsewhere"));
  const elsewhere = join(dir, "elsewhere", name);
  writeFileSync(elsewhere, "not a draft");
  writeFileSync(join(dir, "drafts", name), "the draft");
  for (const given of [elsewhere, join(dir, "drafts", name), `drafts/${name}`, `../elsewhere/${name}`, `${name}\n${name}`, "1796400000-1-0a0b0c0d"]) {
    const r = run(["send", "--draft", given, "--", "bob"]);
    expect(r.code).toBe(2);
    expect(r.out).toMatch(/^refused: /);
  }
  expect(readFileSync(elsewhere, "utf8")).toBe("not a draft");
  expect(readFileSync(join(dir, "drafts", name), "utf8")).toBe("the draft");
  expect(existsSync(join(dir, "inbox"))).toBe(false);
  // A drafts folder that is a link to another folder is not Astro's private folder.
  rmSync(join(dir, "drafts"), { recursive: true });
  symlinkSync(join(dir, "elsewhere"), join(dir, "drafts"));
  expect(run(["draft"]).code).not.toBe(0);
  expect(run(["send", "--draft", name, "--", "bob"]).out).toMatch(/^refused: /);
  expect(readFileSync(elsewhere, "utf8")).toBe("not a draft");
  expect(existsSync(join(dir, "inbox"))).toBe(false);
});

test("identifiers must be whole tokens", () => {
  send("alice", "first");
  const [msg] = files(alice, "queued");
  for (const command of ["read", "ack"]) {
    expect(run([command, `x\n${msg}`], "t1").code).not.toBe(0);
    expect(run([command, `${msg}\nx`], "t1").code).not.toBe(0);
  }
  expect(files(alice, "queued")).toEqual([msg]);
  const name = run(["draft"]).out.trim().split("/").pop()!;
  writeFileSync(join(dir, "drafts", name), "fine");
  expect(run(["send", "--id", `${bob}\n${alice}`, "--draft", name, "--", "bob"]).out).toMatch(/^refused: /);
});

test("an explicit but empty agent id is refused, not treated as a send by name", () => {
  const draft = run(["draft"]).out.trim();
  writeFileSync(draft, "bound to an agent");
  const r = run(["send", "--id", "", "--draft", draft.split("/").pop()!, "--", "bob"]);
  expect(r.code).toBe(2);
  expect(r.out).toBe("refused: not an Astro agent id\n");
  expect(existsSync(draft)).toBe(false);
  expect(existsSync(join(dir, "inbox"))).toBe(false);
});

test("the command finds its drafts however the app home is spelled", () => {
  // An app home given with a trailing slash, or through a symlinked parent such as macOS's /var, names the same folder.
  for (const home of [`${dir}/`, realpathSync(dir)]) {
    const script = `${home}/astro-msg`;
    const name = run(["draft"], "", script).out.trim().split("/").pop()!;
    writeFileSync(`${home}/drafts/${name}`, "same folder");
    const r = run(["send", "--draft", name, "--", "bob"], "", script);
    expect(r.out).toMatch(/^queued \S+ for bob\n/);
    expect(existsSync(join(dir, "drafts", name))).toBe(false);
  }
  expect(files(bob, "queued").length).toBe(2);
});

test("the command works in the very folder it was started from, even one whose real name ends in a line break", () => {
  // Folder resolution only: an ordinary link leads to the real folder, and nothing exists yet that could be cleaned up.
  const real = join(dir, "home\n");
  mkdirSync(real);
  copyFileSync(join(dir, "astro-msg"), join(real, "astro-msg"));
  symlinkSync(real, join(dir, "link"));
  const script = join(dir, "link", "astro-msg");
  const path = run(["draft"], "", script).out.trim();
  const name = path.split("/").pop()!;
  expect(path).toBe(join(dir, "link", "drafts", name));
  expect(statSync(join(real, "drafts")).mode & 0o777).toBe(0o700);
  expect(existsSync(join(dir, "home"))).toBe(false);
  writeFileSync(path, "through the link");
  expect(run(["send", "--draft", name, "--", "bob"], "", script).out).toMatch(/^queued \S+ for bob\n/);
  expect(readdirSync(join(real, "inbox", bob, "queued")).length).toBe(1);
  expect(existsSync(join(dir, "home"))).toBe(false);
});

test("a command started without a folder in its path refuses before creating anything", () => {
  const r = Bun.spawnSync(["sh", "astro-msg", "draft"], { cwd: dir, env: { PATH: `${join(dir, "hc", "bin")}:/usr/bin:/bin`, FAKE_HC: join(dir, "hc") } });
  expect(r.exitCode).toBe(1);
  expect(r.stderr.toString()).toMatch(/run it by its path/);
  expect(existsSync(join(dir, "drafts"))).toBe(false);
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
