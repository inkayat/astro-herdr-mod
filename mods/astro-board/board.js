// Projects one firstmate-config workflow snapshot ($FM_HOME/data/<task>/workflow.json)
// onto a board card. Pure: the same snapshot and status always give the same card.
import { cleanText, firstLine, isTaskId } from "./text.js";

export const COLUMNS = [
  { id: "todo", title: "Todo", tone: "dim" },
  { id: "spec", title: "In Specification", tone: "accent" },
  { id: "dev", title: "In Development", tone: "working" },
  { id: "review", title: "In Review", tone: "review" },
  { id: "blocked", title: "Blocked", tone: "blocked" },
  { id: "done", title: "Done", tone: "done" },
];

// Role names from firstmate-config roles/, then step ids as a fallback for roles not listed.
const BY_ROLE = {
  planner: "spec",
  debugger: "spec",
  researcher: "spec",
  architecture: "spec",
  "tenth-man": "spec",
  "senior-fullstack": "dev",
  implementer: "dev",
  "test-engineer": "dev",
  refactorist: "dev",
  "risk-classifier": "review",
  qa: "review",
  "ui-qa": "review",
  "code-reviewer": "review",
  "finding-verifier": "review",
  "security-engineer": "review",
  "release-engineer": "review",
};
const BY_STEP = {
  plan: "spec",
  diagnose: "spec",
  research: "spec",
  options: "spec",
  challenge: "spec",
  decide: "spec",
  implement: "dev",
  fix: "dev",
  refactor: "dev",
  "regression-test": "dev",
  "step-back": "dev",
  redirect: "dev",
  classify: "review",
  qa: "review",
  "ui-verify": "review",
  review: "review",
  "verify-review": "review",
  security: "review",
  "verify-security": "review",
  ship: "review",
  deliver: "review",
};
const STEP_BADGES = {
  redirect: { text: "redirect pending", tone: "working" },
  "step-back": { text: "step back", tone: "blocked" },
  deliver: { text: "delivering", tone: "review" },
};
const DEFAULT_PARALLEL = ["qa", "review"];

const isObject = (v) => v !== null && typeof v === "object" && !Array.isArray(v);
const own = (o, k) => isObject(o) && typeof k === "string" && Object.hasOwn(o, k);
const count = (v) => (Number.isSafeInteger(v) && v >= 0 ? v : null);
const time = (v) => (typeof v === "number" && Number.isFinite(v) ? v : 0);

/** The column a step belongs to, or null when neither its role nor its id is known. */
function stepColumn(definition, step) {
  const spec = own(definition?.steps, step) && isObject(definition.steps[step]) ? definition.steps[step] : null;
  const alias = typeof spec?.role === "string" ? spec.role : null;
  const role = alias && own(definition.roles, alias) ? definition.roles[alias] : alias;
  if (own(BY_ROLE, role)) return BY_ROLE[role];
  if (own(BY_STEP, step)) return BY_STEP[step];
  if (spec?.kind === "deliver") return "review";
  if (spec?.kind === "decision") return "dev";
  return null;
}

/**
 * @param {{id: string, snapshot: object, status?: Record<string, {state: string, key: string, text: string}[]>, live?: Set<string> | null}} input
 *   status: open blockers per FirstMate task id; live: task ids that still have a task record, or null when unknown.
 */
export function projectCard({ id, snapshot, status = {}, live = null }) {
  const w = isObject(snapshot) ? snapshot : {};
  const definition = isObject(w.definition) ? w.definition : {};
  const current = typeof w.current === "string" ? w.current : "";
  const runs = isObject(w.runs) ? w.runs : {};
  const runOf = (step) => (own(runs, step) ? count(runs[step]) : null);
  const history = Array.isArray(w.history) ? w.history.filter(isObject) : [];
  const slots = Object.values(isObject(w.slots) ? w.slots : {}).filter(isObject);
  const fork = isObject(w.fork) ? w.fork : null;
  const pendingJoin = isObject(w.pendingJoin);
  const run = runOf(current);
  const round = run === null ? current : `${current}#${run}`;
  // A claim counts as the engine recorded it; only file reads require a safe task id.
  const claimed = (r) => slots.some((s) => s.round === r && typeof s.worker === "string" && s.worker !== "");
  const badges = [];

  const parallel = Array.isArray(definition.parallel?.steps) ? definition.parallel.steps.filter((s) => typeof s === "string") : DEFAULT_PARALLEL;
  const activeRounds = fork ? parallel.map((s) => `${s}#${runOf(s)}`) : [round];
  const activeWorkers = slots.filter((s) => activeRounds.includes(s.round) && isTaskId(s.worker)).map((s) => s.worker);
  const members = fork
    ? parallel.map((step) => {
        const held = own(fork.held, step) && isObject(fork.held[step]) ? fork.held[step] : null;
        const state = held ? cleanText(held.outcome, 24) || "done" : claimed(`${step}#${runOf(step)}`) ? "running" : "waiting";
        return { step: cleanText(step, 40), state };
      })
    : [];

  let column;
  let reason = "";
  if (w.status === "complete") {
    column = "done";
  } else if (w.status === "closed") {
    column = "done";
    badges.push({ text: "closed", tone: "dim" });
  } else if (w.status === "escalated") {
    column = "blocked";
    reason = cleanText(w.escalation?.reason, 240) || "escalated to the captain";
  } else {
    const blockers = activeWorkers.flatMap((worker) => (Array.isArray(status[worker]) ? status[worker] : []));
    if (blockers.length) {
      const last = blockers.at(-1);
      column = "blocked";
      reason = cleanText(last.text, 240) || cleanText(last.state, 40);
    } else if (history.length === 0 && !claimed(round)) {
      column = "todo";
    } else if (fork || pendingJoin) {
      column = "review";
    } else {
      column = stepColumn(definition, current);
      if (column === null) {
        const known = history.map((h) => stepColumn(definition, h.step)).filter(Boolean);
        column = known.at(-1) ?? "dev";
        badges.push({ text: "unknown step", tone: "dim" });
      }
    }
    if (own(STEP_BADGES, current) && !fork) badges.push(STEP_BADGES[current]);
  }

  let stale = false;
  if (live && w.status === "running") {
    const ids = [id, ...slots.map((s) => s.worker).filter(isTaskId)];
    stale = !ids.some((x) => live.has(x));
    if (stale) badges.push({ text: "stale", tone: "dim" });
  }

  const last = history.at(-1);
  return {
    id,
    title: cleanText(firstLine(w.task), 140) || id,
    workflow: cleanText(w.workflow, 60),
    column,
    step: cleanText(current, 40),
    round: cleanText(round, 48),
    badges,
    members,
    reason,
    stale,
    lastTransition: last
      ? { step: cleanText(last.step, 40), run: count(last.run), outcome: cleanText(last.outcome, 24), to: cleanText(current, 40), at: time(last.at) }
      : null,
    activity: Math.max(time(last?.at), time(fork?.openedAt)),
  };
}

/** Cards grouped by column, most recent activity first. */
export function groupColumns(cards) {
  return COLUMNS.map((c) => ({
    ...c,
    cards: cards.filter((card) => card.column === c.id).sort((a, b) => b.activity - a.activity || a.id.localeCompare(b.id)),
  }));
}
