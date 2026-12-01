import { describe, expect, test } from "bun:test";
import { COLUMNS, projectCard, groupColumns } from "../mods/astro-board/board.js";
import { openBlockers } from "../mods/astro-board/status.js";
import { entry, parallelFlow, serialFlow, snapshot } from "./fixtures.js";

const column = (snap, extra = {}) => projectCard({ id: "task-1", snapshot: snap, ...extra }).column;

describe("columns", () => {
  test("are the six board stages in order", () => {
    expect(COLUMNS.map((c) => c.title)).toEqual([
      "Todo",
      "In Specification",
      "In Development",
      "In Review",
      "Blocked",
      "Done",
    ]);
  });
});

describe("todo", () => {
  test("a run whose first round nobody has claimed is Todo", () => {
    expect(column(snapshot("build-test-review"))).toBe("todo");
  });

  test("claiming the first round moves it out of Todo", () => {
    expect(column(serialFlow().claimed)).toBe("dev");
  });

  test("a planned workflow's claimed first step is In Specification", () => {
    const snap = snapshot("plan-build-test-review", {
      slots: { planner: { worker: "t-plan", round: "plan#1" } },
    });
    expect(column(snap)).toBe("spec");
  });
});

describe("serial Development -> Review -> Development", () => {
  const flow = serialFlow();
  test.each([
    ["claimed implement", flow.claimed, "dev"],
    ["recorded implement, classify next", flow.classify, "review"],
    ["qa", flow.qa, "review"],
    ["qa failed, back to implement", flow.backToImplement, "dev"],
    ["implement recorded again", flow.reviewAgain, "review"],
  ])("%s", (_name, snap, expected) => {
    expect(column(snap)).toBe(expected);
  });

  test("the card names the transition that moved it", () => {
    const card = projectCard({ id: "t1", snapshot: flow.backToImplement });
    expect(card.lastTransition).toEqual({ step: "qa", run: 1, outcome: "fail", to: "implement", at: 120 });
    expect(card.round).toBe("implement#2");
  });
});

describe("parallel QA and review", () => {
  const flow = parallelFlow();

  test("an open fork is In Review with one chip per member", () => {
    const card = projectCard({ id: "p1", snapshot: flow.fork });
    expect(card.column).toBe("review");
    expect(card.members).toEqual([
      { step: "qa", state: "running" },
      { step: "review", state: "running" },
    ]);
  });

  test("a held member result shows on its chip while the other runs", () => {
    const card = projectCard({ id: "p1", snapshot: flow.qaHeld });
    expect(card.column).toBe("review");
    expect(card.members).toEqual([
      { step: "qa", state: "fail" },
      { step: "review", state: "running" },
    ]);
  });

  test("the joint fix returns the card to In Development", () => {
    expect(column(flow.jointFix)).toBe("dev");
  });

  test("the next fork returns it to In Review", () => {
    expect(column(flow.forkAgain)).toBe("review");
  });

  test("a pending join after a failed review stays In Review", () => {
    const snap = { ...flow.jointFix, current: "verify-review", pendingJoin: { head: "bbbbbbb", held: {} } };
    expect(column(snap)).toBe("review");
  });
});

describe("step classification", () => {
  test.each([
    ["bug-fix", "diagnose", "spec"],
    ["bug-fix", "regression-test", "dev"],
    ["bug-fix", "fix", "dev"],
    ["research-decide", "research", "spec"],
    ["research-decide", "options", "spec"],
    ["research-decide", "challenge", "spec"],
    ["research-decide", "decide", "spec"],
    ["build-test-review", "security", "review"],
    ["build-test-review", "verify-security", "review"],
    ["build-test-review", "ship", "review"],
  ])("%s %s -> %s", (workflow, step, expected) => {
    const snap = snapshot(workflow, { current: step, runs: { [step]: 1 }, history: [entry("x", 1, "done", 1)] });
    expect(column(snap)).toBe(expected);
  });

  test("delivery is In Review with a badge", () => {
    const card = projectCard({ id: "d", snapshot: snapshot("delegated-build", { current: "deliver", history: [entry("implement", 1, "done", 5)] }) });
    expect(card.column).toBe("review");
    expect(card.badges.map((b) => b.text)).toContain("delivering");
  });

  test("a redirect decision is In Development with a badge", () => {
    const card = projectCard({ id: "r", snapshot: snapshot("build-test-review", { current: "redirect", history: [entry("qa", 1, "change-direction", 5)] }) });
    expect(card.column).toBe("dev");
    expect(card.badges.map((b) => b.text)).toContain("redirect pending");
  });

  test("step-back is In Development with a badge", () => {
    const card = projectCard({ id: "s", snapshot: snapshot("build-test-review", { current: "step-back", history: [entry("qa", 3, "fail", 5)] }) });
    expect(card.column).toBe("dev");
    expect(card.badges.map((b) => b.text)).toContain("step back");
  });

  test("an unknown role keeps the column of the last classified step", () => {
    const snap = snapshot("custom", { current: "polish", history: [entry("review", 1, "pass", 5)] });
    const card = projectCard({ id: "c", snapshot: snap });
    expect(card.column).toBe("review");
    expect(card.badges.map((b) => b.text)).toContain("unknown step");
  });
});

describe("terminal states", () => {
  test("complete is Done", () => {
    expect(column(snapshot("build-test-review", { status: "complete", current: "deliver", history: [entry("deliver", 1, "done", 9)] }))).toBe("done");
  });

  test("closed is Done with a closed badge", () => {
    const card = projectCard({ id: "x", snapshot: snapshot("build-test-review", { status: "closed", current: "redirect", history: [entry("redirect", 1, "close", 9)] }) });
    expect(card.column).toBe("done");
    expect(card.badges.map((b) => b.text)).toContain("closed");
  });

  test("escalated is Blocked with the engine's reason", () => {
    const card = projectCard({
      id: "x",
      snapshot: snapshot("build-test-review", {
        status: "escalated",
        current: "qa",
        history: [entry("qa", 1, "blocked", 9)],
        escalation: { reason: "step qa ended blocked, which the definition routes to the captain" },
      }),
    });
    expect(card.column).toBe("blocked");
    expect(card.reason).toBe("step qa ended blocked, which the definition routes to the captain");
  });
});

describe("worker status overlay", () => {
  const flow = serialFlow();

  test("an open blocker from the worker on the current round moves the card to Blocked", () => {
    const card = projectCard({
      id: "t1",
      snapshot: flow.claimed,
      status: { t1: [{ state: "needs-decision", key: "scope", text: "which API?" }] },
    });
    expect(card.column).toBe("blocked");
    expect(card.reason).toBe("which API?");
    expect(card.step).toBe("implement");
  });

  test("an open QA blocker stops blocking after the run is sent back to Development", () => {
    const status = { "t1-qa": openBlockers("blocked [key=fixture]: waiting for a test result\n") };
    expect(column(flow.qa, { status })).toBe("blocked");
    expect(column(flow.backToImplement, { status })).toBe("dev");
  });

  test("a blocked fork member blocks the card", () => {
    const card = projectCard({
      id: "p1",
      snapshot: parallelFlow().fork,
      status: { "p1-review": [{ state: "blocked", key: "", text: "cannot build" }] },
    });
    expect(card.column).toBe("blocked");
  });
});

describe("stale runs", () => {
  test("a running workflow whose owner and workers have no live task is flagged stale", () => {
    const card = projectCard({ id: "t1", snapshot: serialFlow().classify, live: new Set() });
    expect(card.stale).toBe(true);
    expect(card.badges.map((b) => b.text)).toContain("stale");
  });

  test("one live worker keeps it fresh", () => {
    const card = projectCard({ id: "t1", snapshot: serialFlow().classify, live: new Set(["t1-classify"]) });
    expect(card.stale).toBe(false);
  });

  test("a finished workflow is never stale", () => {
    const card = projectCard({ id: "t1", snapshot: snapshot("build-test-review", { status: "complete" }), live: new Set() });
    expect(card.stale).toBe(false);
  });
});

describe("untrusted text", () => {
  test("titles and reasons drop control and bidi characters and are capped", () => {
    const card = projectCard({
      id: "t1",
      snapshot: snapshot("build-test-review", {
        task: "Fix\u001b[31m login\u202e\nsecond line",
        status: "escalated",
        escalation: { reason: "x".repeat(500) },
      }),
    });
    expect(card.title).toBe("Fix [31m login");
    expect(card.reason.length).toBeLessThanOrEqual(240);
    expect(card.reason.endsWith("…")).toBe(true);
  });

  const flowers = "🌻".repeat(69);
  test.each([
    ["at the limit", `${flowers}🌻`, `${flowers}🌻`],
    ["fits before the ellipsis", `春${flowers}の庭`, `春${flowers}…`],
    ["does not fit before the ellipsis", `${flowers}🌻庭`, `${flowers}…`],
  ])("a title preserves whole Unicode characters when its last flower %s", (_label, task, expected) => {
    const card = projectCard({ id: "t1", snapshot: snapshot("build-test-review", { task }) });
    expect(card.title).toBe(expected);
  });

  test("escalation and worker blocker reasons preserve whole Unicode characters", () => {
    const prefix = "🌻".repeat(119);
    const reason = `${prefix}🌻の庭`;
    const escalated = projectCard({
      id: "t1",
      snapshot: snapshot("build-test-review", { status: "escalated", escalation: { reason } }),
    });
    const blocked = projectCard({
      id: "t1",
      snapshot: serialFlow().claimed,
      status: { t1: openBlockers(`blocked: ${reason}\n`) },
    });
    expect(escalated.reason).toBe(`${prefix}…`);
    expect(blocked.reason).toBe(`${prefix}…`);
  });

  test("non-string fields never reach the card as objects", () => {
    const card = projectCard({ id: "t1", snapshot: snapshot("build-test-review", { task: { evil: true }, workflow: 42 }) });
    expect(card.title).toBe("t1");
    expect(card.workflow).toBe("42");
  });
});

describe("grouping", () => {
  test("cards land in their column, most recent activity first", () => {
    const flow = serialFlow();
    const a = projectCard({ id: "a", snapshot: flow.classify });
    const b = projectCard({ id: "b", snapshot: flow.reviewAgain });
    const c = projectCard({ id: "c", snapshot: flow.claimed });
    const columns = groupColumns([a, b, c]);
    expect(columns.find((col) => col.id === "review").cards.map((x) => x.id)).toEqual(["b", "a"]);
    expect(columns.find((col) => col.id === "dev").cards.map((x) => x.id)).toEqual(["c"]);
  });
});
