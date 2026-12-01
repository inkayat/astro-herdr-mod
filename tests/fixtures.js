// Synthetic workflow snapshots shaped like the files bin/fm-workflow writes
// ($FM_HOME/data/<task>/workflow.json). Only the fields the board reads are filled in.

const ROLES = {
  planner: "planner",
  implementer: "senior-fullstack",
  classifier: "risk-classifier",
  qa: "qa",
  reviewer: "code-reviewer",
  verifier: "finding-verifier",
  security: "security-engineer",
  shipper: "release-engineer",
  debugger: "debugger",
  tester: "test-engineer",
  researcher: "researcher",
  architect: "architecture",
  challenger: "tenth-man",
};

const CODE_REVIEW_STEPS = {
  implement: { kind: "work", role: "implementer", output: "result" },
  classify: { kind: "work", role: "classifier", output: "risk" },
  qa: { kind: "work", role: "qa", output: "verdict" },
  review: { kind: "work", role: "reviewer", output: "verdict" },
  "verify-review": { kind: "work", role: "verifier", output: "verdict" },
  security: { kind: "work", role: "security", output: "verdict" },
  "verify-security": { kind: "work", role: "verifier", output: "verdict" },
  ship: { kind: "work", role: "shipper", output: "verdict" },
  deliver: { kind: "deliver", role: null, output: null },
  redirect: { kind: "decision", role: null, output: null },
  "step-back": { kind: "work", role: "implementer", output: "result" },
};

export const DEFINITIONS = {
  "build-test-review": { name: "build-test-review", start: "implement", roles: ROLES, steps: CODE_REVIEW_STEPS },
  "build-test-review-parallel": {
    name: "build-test-review",
    start: "implement",
    roles: ROLES,
    steps: CODE_REVIEW_STEPS,
    parallel: { steps: ["qa", "review"] },
  },
  "plan-build-test-review": {
    name: "plan-build-test-review",
    start: "plan",
    roles: ROLES,
    steps: { plan: { kind: "work", role: "planner", output: "report" }, ...CODE_REVIEW_STEPS },
  },
  "bug-fix": {
    name: "bug-fix",
    start: "diagnose",
    roles: ROLES,
    steps: {
      diagnose: { kind: "work", role: "debugger", output: "report" },
      "regression-test": { kind: "work", role: "tester", output: "result" },
      fix: { kind: "work", role: "implementer", output: "result" },
      ...CODE_REVIEW_STEPS,
    },
  },
  "research-decide": {
    name: "research-decide",
    start: "research",
    roles: ROLES,
    steps: {
      research: { kind: "work", role: "researcher", output: "report" },
      options: { kind: "work", role: "architect", output: "report" },
      challenge: { kind: "work", role: "challenger", output: "verdict" },
      decide: { kind: "decision", role: null, output: null },
    },
  },
  "delegated-build": {
    name: "delegated-build",
    start: "implement",
    roles: ROLES,
    steps: {
      implement: CODE_REVIEW_STEPS.implement,
      deliver: CODE_REVIEW_STEPS.deliver,
      redirect: CODE_REVIEW_STEPS.redirect,
    },
  },
  custom: {
    name: "custom-flow",
    start: "polish",
    roles: { stylist: "copy-editor" },
    steps: { polish: { kind: "work", role: "stylist", output: "report" } },
  },
};

/** A running workflow at its start step, nothing claimed yet. */
export function snapshot(definitionName = "build-test-review", overrides = {}) {
  const definition = DEFINITIONS[definitionName];
  return {
    engine: definition.parallel ? 4 : 3,
    workflow: definition.name,
    version: 3,
    task: "Synthetic task: add a settings page",
    status: "running",
    current: definition.start,
    runs: { [definition.start]: 1 },
    loops: {},
    history: [],
    slots: {},
    escalation: null,
    definition,
    ...overrides,
  };
}

/** History entry as JQ_APPLY records it. */
export function entry(step, run, outcome, at, worker) {
  return { step, run, outcome, at, ...(worker ? { worker, session: `s-${worker}` } : {}) };
}

/** A serial build-test-review run walked through Development -> Review -> Development -> Review. */
export function serialFlow() {
  const base = snapshot("build-test-review");
  const claimed = { ...base, slots: { implementer: { worker: "t1", round: "implement#1", session: "s1" } } };
  const classify = {
    ...claimed,
    current: "classify",
    runs: { implement: 1, classify: 1 },
    history: [entry("implement", 1, "done", 100, "t1")],
    slots: { ...claimed.slots, classifier: { worker: "t1-classify", round: "classify#1", session: "s2" } },
  };
  const qa = {
    ...classify,
    current: "qa",
    runs: { implement: 1, classify: 1, qa: 1 },
    history: [...classify.history, entry("classify", 1, "medium", 110, "t1-classify")],
    slots: { ...classify.slots, qa: { worker: "t1-qa", round: "qa#1", session: "s3" } },
  };
  const backToImplement = {
    ...qa,
    current: "implement",
    runs: { implement: 2, classify: 1, qa: 1 },
    history: [...qa.history, entry("qa", 1, "fail", 120, "t1-qa")],
  };
  const reviewAgain = {
    ...backToImplement,
    current: "classify",
    runs: { implement: 2, classify: 2, qa: 1 },
    history: [...backToImplement.history, entry("implement", 2, "done", 130, "t1")],
  };
  return { base, claimed, classify, qa, backToImplement, reviewAgain };
}

/** A parallel (engine 4) run: QA and review fork, joint fix, then a second fork. */
export function parallelFlow() {
  const base = snapshot("build-test-review-parallel");
  const implementing = { ...base, slots: { implementer: { worker: "p1", round: "implement#1", session: "s1" } } };
  const fork = {
    ...implementing,
    current: "qa",
    runs: { implement: 1, classify: 1, qa: 1, review: 1 },
    history: [entry("implement", 1, "done", 100, "p1"), entry("classify", 1, "low", 105, "p1-classify")],
    fork: { head: "bbbbbbb", openedAt: 105, held: {} },
    slots: {
      ...implementing.slots,
      qa: { worker: "p1-qa", round: "qa#1", session: "s2" },
      reviewer: { worker: "p1-review", round: "review#1", session: "s3" },
    },
  };
  const qaHeld = { ...fork, fork: { ...fork.fork, held: { qa: { outcome: "fail", receivedAt: 110 } } } };
  const jointFix = {
    ...qaHeld,
    current: "implement",
    runs: { implement: 2, classify: 1, qa: 1, review: 1 },
    fork: undefined,
    history: [...fork.history, entry("qa", 1, "fail", 110, "p1-qa"), entry("review", 1, "pass", 112, "p1-review")],
  };
  delete jointFix.fork;
  const forkAgain = {
    ...jointFix,
    current: "qa",
    runs: { implement: 2, classify: 2, qa: 2, review: 2 },
    history: [...jointFix.history, entry("implement", 2, "done", 120, "p1"), entry("classify", 2, "low", 125, "p1-classify")],
    fork: { head: "ccccccc", openedAt: 125, held: {} },
  };
  return { base, implementing, fork, qaHeld, jointFix, forkAgain };
}
