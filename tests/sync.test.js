import { afterEach, describe, expect, test } from "bun:test";
import { appendFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, renameSync, rmSync, unlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createBoardSync } from "../mods/astro-board/sync.js";
import { parallelFlow, serialFlow, snapshot } from "./fixtures.js";

const homes = [];
afterEach(() => {
  for (const home of homes.splice(0)) rmSync(home, { recursive: true, force: true });
});

function makeHome() {
  const home = mkdtempSync(join(tmpdir(), "astro-board-"));
  mkdirSync(join(home, "data"));
  mkdirSync(join(home, "state"));
  homes.push(home);
  return home;
}

/** Writes like fm-workflow: a temp file in the task folder, renamed over workflow.json. */
function writeSnapshot(home, id, snap) {
  const dir = join(home, "data", id);
  mkdirSync(dir, { recursive: true });
  const tmp = join(dir, "workflow.json.Ab12Cd");
  writeFileSync(tmp, typeof snap === "string" ? snap : JSON.stringify(snap));
  renameSync(tmp, join(dir, "workflow.json"));
  return join(dir, "workflow.json");
}

/** Herdr's watchFolder stand-in: each call is one pending batch the test resolves by hand. */
function fakeIo(hooks = {}) {
  const watches = [];
  const reads = [];
  const io = {
    watch(dir) {
      const w = { dir, settled: false, cancelled: false };
      const promise = new Promise((resolve, reject) => Object.assign(w, { resolve, reject }));
      promise.cancel = () => {
        if (w.settled) return;
        w.settled = true;
        w.cancelled = true;
        w.resolve([]);
      };
      watches.push(w);
      return promise;
    },
    async readText(path) {
      reads.push(path);
      let text;
      try {
        text = readFileSync(path, "utf8");
      } catch {
        text = null;
      }
      await hooks.afterRead?.(path);
      return text;
    },
    async listDirs(dir) {
      const names = readdirSync(dir, { withFileTypes: true }).filter((d) => d.isDirectory()).map((d) => d.name);
      await hooks.afterList?.(dir);
      return names;
    },
    async exists(path) {
      return existsSync(path);
    },
  };
  const pending = (name) => watches.filter((w) => !w.settled && w.dir.endsWith(`/${name}`));
  return {
    io,
    watches,
    reads,
    pending,
    fire(name, paths) {
      const w = pending(name).at(-1);
      if (!w) throw new Error(`no pending ${name} watch`);
      w.settled = true;
      w.resolve(paths);
    },
    fail(name, error) {
      const w = pending(name).at(-1);
      w.settled = true;
      w.reject(error);
    },
  };
}

function notifier() {
  const waiters = [];
  const notify = () => waiters.splice(0).forEach((resolve) => resolve());
  notify.next = () => new Promise((resolve) => waiters.push(resolve));
  return notify;
}

const quiet = () => new Promise((resolve) => setTimeout(resolve, 20));
const cardOf = (sync, id) => sync.board().columns.flatMap((c) => c.cards).find((c) => c.id === id);
const columnOf = (sync, id) => cardOf(sync, id)?.column;

async function start(home, hooks) {
  const fake = fakeIo(hooks);
  const notify = notifier();
  const sync = createBoardSync({ home, io: fake.io });
  const ready = notify.next();
  const done = sync.run(notify);
  await ready;
  return { sync, notify, done, ...fake };
}

async function step(ctx, name, paths) {
  const changed = ctx.notify.next();
  ctx.fire(name, paths);
  await changed;
}

describe("snapshot and catch-up", () => {
  test("the first scan shows every run already on disk", async () => {
    const home = makeHome();
    const flow = serialFlow();
    writeSnapshot(home, "t1", flow.qa);
    writeSnapshot(home, "t2", snapshot("build-test-review"));
    mkdirSync(join(home, "data", "plain-task"));
    const ctx = await start(home);
    expect(columnOf(ctx.sync, "t1")).toBe("review");
    expect(columnOf(ctx.sync, "t2")).toBe("todo");
    expect(cardOf(ctx.sync, "plain-task")).toBeUndefined();
    expect(ctx.sync.board().live).toBe("live");
    ctx.sync.stop();
  });

  test("a batch naming the watched root rescans everything", async () => {
    const home = makeHome();
    writeSnapshot(home, "gone", snapshot("build-test-review"));
    const ctx = await start(home);
    writeSnapshot(home, "fresh", serialFlow().classify);
    rmSync(join(home, "data", "gone"), { recursive: true });
    await step(ctx, "data", [join(home, "data")]);
    expect(columnOf(ctx.sync, "fresh")).toBe("review");
    expect(cardOf(ctx.sync, "gone")).toBeUndefined();
    ctx.sync.stop();
  });

  test("an empty watch batch catches up runs created since the last scan", async () => {
    const home = makeHome();
    const ctx = await start(home);
    try {
      writeSnapshot(home, "fresh", serialFlow().classify);
      await step(ctx, "data", []);
      expect(columnOf(ctx.sync, "fresh")).toBe("review");
      expect(ctx.sync.board().live).toBe("live");
    } finally {
      ctx.sync.stop();
      await ctx.done;
    }
  });

  test("three consecutive empty batches pause updates; refresh reads the latest snapshot", async () => {
    const home = makeHome();
    const flow = serialFlow();
    writeSnapshot(home, "t1", flow.claimed);
    const ctx = await start(home);
    let running = ctx.done;
    try {
      for (let batches = 0; batches < 2; batches++) {
        await step(ctx, "data", []);
        expect(ctx.sync.board().live).toBe("live");
      }
      await step(ctx, "data", []);
      expect(ctx.sync.board().live).toBe("paused");
      expect(ctx.pending("state")).toEqual([]);
      await running;

      writeSnapshot(home, "t1", flow.backToImplement);
      const refreshed = ctx.notify.next();
      running = ctx.sync.run(ctx.notify);
      await refreshed;
      expect(ctx.sync.board().live).toBe("live");
      expect(cardOf(ctx.sync, "t1").round).toBe("implement#2");
    } finally {
      ctx.sync.stop();
      await running;
    }
  });

  test("a change made while the first scan runs is still seen", async () => {
    const home = makeHome();
    const fake = fakeIo({
      afterList: async () => {
        // Created after the listing: only the data watch, armed before the scan, can report it.
        if (columnOf(sync, "late")) return;
        fake.fire("data", [writeSnapshot(home, "late", serialFlow().classify)]);
      },
    });
    const notify = notifier();
    const sync = createBoardSync({ home, io: fake.io });
    const first = notify.next();
    sync.run(notify);
    await first;
    await quiet();
    expect(columnOf(sync, "late")).toBe("review");
    sync.stop();
  });

  test("after a failed watch the board pauses, and running it again catches up", async () => {
    const home = makeHome();
    writeSnapshot(home, "t1", serialFlow().claimed);
    const ctx = await start(home);
    const paused = ctx.notify.next();
    ctx.fail("data", new Error("too many watched folders"));
    await paused;
    await ctx.done;
    expect(ctx.sync.board().live).toBe("paused");
    expect(ctx.pending("state")).toEqual([]);

    writeSnapshot(home, "t1", serialFlow().classify);
    const again = ctx.notify.next();
    const rerun = ctx.sync.run(ctx.notify);
    await again;
    expect(columnOf(ctx.sync, "t1")).toBe("review");
    expect(ctx.sync.board().live).toBe("live");
    ctx.sync.stop();
    await rerun;
  });
});

describe("event-driven moves", () => {
  test("serial: Development -> Review -> Development -> Review on each recorded transition", async () => {
    const home = makeHome();
    const flow = serialFlow();
    const path = writeSnapshot(home, "t1", flow.base);
    const ctx = await start(home);
    expect(columnOf(ctx.sync, "t1")).toBe("todo");
    const seen = [];
    for (const snap of [flow.claimed, flow.classify, flow.backToImplement, flow.reviewAgain]) {
      writeSnapshot(home, "t1", snap);
      await step(ctx, "data", [join(home, "data", "t1", "workflow.json.Ab12Cd"), path]);
      seen.push(columnOf(ctx.sync, "t1"));
    }
    expect(seen).toEqual(["dev", "review", "dev", "review"]);
    ctx.sync.stop();
  });

  test("parallel: fork -> joint fix -> fork again", async () => {
    const home = makeHome();
    const flow = parallelFlow();
    const path = writeSnapshot(home, "p1", flow.implementing);
    const ctx = await start(home);
    const seen = [columnOf(ctx.sync, "p1")];
    for (const snap of [flow.fork, flow.qaHeld, flow.jointFix, flow.forkAgain]) {
      writeSnapshot(home, "p1", snap);
      await step(ctx, "data", [path]);
      seen.push(columnOf(ctx.sync, "p1"));
    }
    expect(seen).toEqual(["dev", "review", "review", "dev", "review"]);
    expect(cardOf(ctx.sync, "p1").members.map((m) => m.step)).toEqual(["qa", "review"]);
    ctx.sync.stop();
  });

  test("only the temp file name in a batch is enough to reload the run", async () => {
    const home = makeHome();
    writeSnapshot(home, "t1", serialFlow().claimed);
    const ctx = await start(home);
    writeSnapshot(home, "t1", serialFlow().classify);
    await step(ctx, "data", [join(home, "data", "t1", "workflow.json.Zz99Yy")]);
    expect(columnOf(ctx.sync, "t1")).toBe("review");
    ctx.sync.stop();
  });

  test("a change reported while the first scan is still reading that run is read again", async () => {
    const home = makeHome();
    const flow = serialFlow();
    const path = writeSnapshot(home, "t1", flow.claimed);
    let first = true;
    const fake = fakeIo({
      afterRead: async (p) => {
        if (!first || p !== path) return;
        first = false;
        // The scan already holds the old text; the event for the new one arrives meanwhile.
        writeSnapshot(home, "t1", flow.classify);
        fake.fire("data", [path]);
        await quiet();
      },
    });
    const notify = notifier();
    const sync = createBoardSync({ home, io: fake.io });
    const ready = notify.next();
    sync.run(notify);
    await ready;
    await quiet();
    expect(columnOf(sync, "t1")).toBe("review");
    sync.stop();
  });

  test("a change during a notification-triggered read is seen by the next batch", async () => {
    const home = makeHome();
    const flow = serialFlow();
    const path = writeSnapshot(home, "t1", flow.claimed);
    let followRead = false;
    const ctx = await start(home, {
      afterRead(p) {
        if (!followRead || p !== path) return;
        followRead = false;
        const latePath = writeSnapshot(home, "late", flow.backToImplement);
        // A watch armed after this write cannot report it.
        if (ctx.pending("data").length) ctx.fire("data", [latePath]);
      },
    });
    try {
      followRead = true;
      writeSnapshot(home, "t1", flow.classify);
      await step(ctx, "data", [path]);
      await new Promise(setImmediate); // Drain the queued batch and the fake I/O microtasks.
      expect(columnOf(ctx.sync, "t1")).toBe("review");
      expect(columnOf(ctx.sync, "late")).toBe("dev");
    } finally {
      ctx.sync.stop();
      await ctx.done;
    }
  });

  test("a worker's blocked status line moves the card to Blocked until resolved", async () => {
    const home = makeHome();
    writeSnapshot(home, "t1", serialFlow().claimed);
    const status = join(home, "state", "t1.status");
    writeFileSync(status, "working [at=1]: started\n");
    const ctx = await start(home);
    expect(columnOf(ctx.sync, "t1")).toBe("dev");
    appendFileSync(status, "needs-decision [key=api] [at=2]: REST or RPC?\n");
    await step(ctx, "state", [status]);
    expect(columnOf(ctx.sync, "t1")).toBe("blocked");
    appendFileSync(status, "resolved [key=api] [at=3]: REST\n");
    await step(ctx, "state", [status]);
    expect(columnOf(ctx.sync, "t1")).toBe("dev");
    ctx.sync.stop();
  });

  test("a state-root notification catches up a tracked worker's new blocker", async () => {
    const home = makeHome();
    writeSnapshot(home, "t1", serialFlow().claimed);
    const ctx = await start(home);
    try {
      expect(columnOf(ctx.sync, "t1")).toBe("dev");
      const state = join(home, "state");
      writeFileSync(join(state, "t1.status"), "needs-decision [key=fixture]: select a label\n");
      await step(ctx, "state", [state]);
      expect(columnOf(ctx.sync, "t1")).toBe("blocked");
      expect(cardOf(ctx.sync, "t1").reason).toBe("select a label");
    } finally {
      ctx.sync.stop();
      await ctx.done;
    }
  });

  test("losing the last live task record flags the run stale", async () => {
    const home = makeHome();
    writeSnapshot(home, "t1", serialFlow().claimed);
    const meta = join(home, "state", "t1.meta");
    writeFileSync(meta, "kind=ship\n");
    const ctx = await start(home);
    expect(cardOf(ctx.sync, "t1").stale).toBe(false);
    unlinkSync(meta);
    await step(ctx, "state", [meta]);
    expect(cardOf(ctx.sync, "t1").stale).toBe(true);
    ctx.sync.stop();
  });
});

describe("invalid input", () => {
  test("event paths are hints only: traversal and foreign paths never read outside the home", async () => {
    const home = makeHome();
    writeSnapshot(home, "t1", serialFlow().claimed);
    const ctx = await start(home);
    ctx.reads.length = 0;
    await step(ctx, "data", [
      `${home}/data/../workflow.json`,
      `${home}/data/../../etc/workflow.json`,
      "/elsewhere/data/t9/workflow.json",
      join(home, "data", ".hidden", "workflow.json"),
      join(home, "data", "t1", "deep", "workflow.json"),
      "",
      42,
    ]);
    expect(ctx.reads).toEqual([join(home, "data", "t9", "workflow.json")]);
    ctx.sync.stop();
  });

  test("malformed JSON keeps the last good card", async () => {
    const home = makeHome();
    const path = writeSnapshot(home, "t1", serialFlow().classify);
    const ctx = await start(home);
    writeSnapshot(home, "t1", "{ not json");
    await step(ctx, "data", [path]);
    expect(columnOf(ctx.sync, "t1")).toBe("review");
    writeSnapshot(home, "t1", JSON.stringify(["not", "a", "workflow"]));
    await step(ctx, "data", [path]);
    expect(columnOf(ctx.sync, "t1")).toBe("review");
    ctx.sync.stop();
  });

  test("unsafe worker ids from a snapshot never become file reads", async () => {
    const home = makeHome();
    const snap = { ...serialFlow().claimed, slots: { implementer: { worker: "../../outside", round: "implement#1" } } };
    writeSnapshot(home, "t1", snap);
    const ctx = await start(home);
    expect(ctx.reads.some((p) => p.includes(".."))).toBe(false);
    expect(columnOf(ctx.sync, "t1")).toBe("dev");
    ctx.sync.stop();
  });

  test("a home without a data folder reports an error and arms no watch", async () => {
    const home = mkdtempSync(join(tmpdir(), "astro-board-"));
    homes.push(home);
    const fake = fakeIo();
    const notify = notifier();
    const sync = createBoardSync({ home, io: fake.io });
    await sync.run(notify);
    expect(sync.board().live).toBe("error");
    expect(sync.board().error).toContain("data");
    expect(fake.watches).toEqual([]);
  });

  test("a relative home is refused", async () => {
    const fake = fakeIo();
    const sync = createBoardSync({ home: "relative/home", io: fake.io });
    await sync.run(notifier());
    expect(sync.board().live).toBe("error");
    expect(fake.watches).toEqual([]);
  });
});

describe("closing", () => {
  test("stop cancels every pending watch and ends the run", async () => {
    const home = makeHome();
    writeSnapshot(home, "t1", serialFlow().claimed);
    const ctx = await start(home);
    expect(ctx.pending("data").length).toBe(1);
    expect(ctx.pending("state").length).toBe(1);
    ctx.sync.stop();
    await ctx.done;
    expect(ctx.watches.every((w) => w.settled)).toBe(true);
    expect(ctx.watches.filter((w) => w.cancelled).length).toBe(2);
    expect(ctx.sync.board().live).toBe("stopped");
  });

  test("a read in flight when the board closes changes nothing", async () => {
    const home = makeHome();
    const path = writeSnapshot(home, "t1", serialFlow().claimed);
    let ctx;
    let closeDuringRead = false;
    ctx = await start(home, {
      afterRead: async () => {
        if (!closeDuringRead) return;
        closeDuringRead = false;
        ctx.sync.stop();
      },
    });
    writeSnapshot(home, "t1", serialFlow().classify);
    closeDuringRead = true;
    ctx.fire("data", [path]);
    await quiet();
    expect(columnOf(ctx.sync, "t1")).toBe("dev");
    expect(ctx.pending("data")).toEqual([]);
  });
});
