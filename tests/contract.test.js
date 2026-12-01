// Contract with the real producer: drives firstmate-config's bin/fm-workflow through
// synthetic rounds and projects each state file it writes. Opt-in, because it needs a
// firstmate-config checkout: FMC_ROOT=/path/to/firstmate-config bun test tests/contract.test.js
import { afterAll, describe, expect, test } from "bun:test";
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { projectCard } from "../mods/astro-board/board.js";

const FMC_ROOT = process.env.FMC_ROOT;
const T = mkdtempSync(join(tmpdir(), "astro-board-contract-"));
afterAll(() => rmSync(T, { recursive: true, force: true }));

let reports = 0;
function report(kind, body) {
  const file = join(T, `report-${++reports}.md`);
  writeFileSync(file, `Synthetic report.\n\n\`\`\`${kind}\n${JSON.stringify(body)}\n\`\`\`\n`);
  return file;
}
const result = (base, commit, answers = []) =>
  report("result", { status: "done", evidence: [{ command: "bun test", observed: "PASS" }], answers, unverified: [], base, commit });
const risk = (commit) => report("risk", { tier: "medium", security: "not-required", commit, sensitive: [], checklist: [], reasons: ["synthetic"] });
const verdict = (v, commit, feedback = []) => report("verdict", { verdict: v, commit, feedback });
const finding = (id) => ({ id, severity: "IMPORTANT", what: "synthetic acceptance check fails", where: "src/app.js:1" });

function next(state, args) {
  const env = { ...process.env, FM_CONFIG_ROOT: FMC_ROOT, FM_SKILLS_ROOT: join(T, "skills") };
  const out = spawnSync(join(FMC_ROOT, "bin", "fm-workflow"), ["next", "build-test-review", state, ...args], { env, encoding: "utf8" });
  if (out.status !== 0) throw new Error(`fm-workflow next ${args.join(" ")}: ${out.stderr || out.stdout}`);
}
const read = (state) => JSON.parse(readFileSync(state, "utf8"));

/** Claim (launch, then bind a session) the round of `step` for its role alias, as fixture workers do. */
function claim(state, step) {
  const w = read(state);
  const alias = w.definition.steps[step].role;
  const round = `${step}#${w.runs[step]}`;
  const worker = `fixture-${alias}`;
  const session = `fixture-session-${alias}`;
  const previous = w.slots[alias]?.round;
  if (previous === undefined) next(state, ["--worker", worker, "--round", round]);
  if (previous !== round) next(state, ["--worker", worker, "--round", round, "--session", session]);
  return ["--worker", worker, "--round", round, "--session", session];
}
function record(state, step, file) {
  next(state, [...claim(state, step), "--report", file]);
}
const columnOf = (state) => projectCard({ id: "contract", snapshot: read(state) }).column;

function startRun(name, parallel) {
  const state = join(T, name, "data", "contract", "workflow.json");
  mkdirSync(join(T, name, "data", "contract"), { recursive: true });
  mkdirSync(join(T, "skills"), { recursive: true });
  next(state, ["--task", "Synthetic contract task", ...(parallel ? ["--parallel"] : [])]);
  return state;
}

describe.skipIf(!FMC_ROOT)("real fm-workflow snapshots", () => {
  test("serial: Todo -> Development -> Review -> Development -> Review", () => {
    const state = startRun("serial", false);
    const seen = [columnOf(state)];
    claim(state, "implement");
    seen.push(columnOf(state));
    record(state, "implement", result("aaaaaaa", "bbbbbbb"));
    seen.push(columnOf(state));
    record(state, "classify", risk("bbbbbbb"));
    seen.push(columnOf(state));
    record(state, "qa", verdict("FAIL", "bbbbbbb", [finding("QA-1")]));
    seen.push(columnOf(state));
    record(state, "implement", result("aaaaaaa", "ccccccc", [{ id: "QA-1", status: "fixed", evidence: "bun test: PASS" }]));
    seen.push(columnOf(state));
    expect(seen).toEqual(["todo", "dev", "review", "review", "dev", "review"]);
    expect(read(state).current).toBe("classify");
  }, 60_000);

  test("parallel: fork -> joint fix -> fork again", () => {
    const state = startRun("parallel", true);
    record(state, "implement", result("aaaaaaa", "bbbbbbb"));
    record(state, "classify", risk("bbbbbbb"));
    const fork = projectCard({ id: "contract", snapshot: read(state) });
    expect(fork.column).toBe("review");
    expect(fork.members.map((m) => m.step)).toEqual(["qa", "review"]);
    record(state, "qa", verdict("FAIL", "bbbbbbb", [finding("QA-1")]));
    expect(columnOf(state)).toBe("review");
    record(state, "review", verdict("PASS", "bbbbbbb"));
    expect(columnOf(state)).toBe("dev");
    record(state, "implement", result("aaaaaaa", "ccccccc", [{ id: "qa/QA-1", status: "fixed", evidence: "bun test: PASS" }]));
    record(state, "classify", risk("ccccccc"));
    expect(columnOf(state)).toBe("review");
    expect(read(state).fork).toBeTruthy();
  }, 60_000);
});
