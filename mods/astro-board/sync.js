// Keeps the board in step with one FirstMate home using folder-change notifications only.
//
// Contract (see README): bin/fm-workflow replaces $FM_HOME/data/<task>/workflow.json by an
// atomic rename on every start, claim and recorded result; worker status lines are appended
// to $FM_HOME/state/<task>.status. The board watches data/ and state/, re-reads only the
// files a batch names, and never replays events: every card is a projection of the file as
// it is now, so repeated, coalesced or late batches cannot move a card the wrong way.
//
// io is injected so the engine runs outside Herdr in tests:
//   watch(dir)      -> promise of changed paths with cancel() (Herdr's watchFolder)
//   readText(path)  -> promise of text, or null when the file is absent
//   listDirs(dir)   -> promise of the names of the directories in dir
//   exists(path)    -> promise of a boolean
import { groupColumns, projectCard } from "./board.js";
import { openBlockers } from "./status.js";
import { isTaskId } from "./text.js";

const EMPTY_BATCH_LIMIT = 3;
const isObject = (v) => v !== null && typeof v === "object" && !Array.isArray(v);

function validHome(path) {
  if (typeof path !== "string" || path.includes("\0")) return false;
  if (!/^(\/|[A-Za-z]:[\\/])/.test(path)) return false;
  return !path.split(/[\\/]/).some((segment) => segment === "..");
}

const normalize = (path) => path.replace(/\\/g, "/").replace(/\/+$/, "");

export function createBoardSync({ home, io }) {
  const root = typeof home === "string" ? normalize(home) : "";
  const dataDir = `${root}/data`;
  const stateDir = `${root}/state`;
  const rootName = root.split("/").pop();

  const snapshots = new Map(); // task id -> last good workflow snapshot
  const blockers = new Map(); // task id -> open status blockers
  const live = new Set(); // task ids that have a task record (state/<id>.meta)
  const loadedWorkers = new Set();
  const flights = new Map(); // read key -> { dirty, done }
  const pending = { data: null, state: null };
  let generation = 0;
  let phase = "stopped";
  let error = "";
  let board = build();

  function build() {
    const status = Object.fromEntries(blockers);
    const cards = [...snapshots].map(([id, snapshot]) => projectCard({ id, snapshot, status, live }));
    const columns = groupColumns(cards);
    const open = cards.filter((c) => c.column !== "done").length;
    const attention = cards.filter((c) => c.column === "blocked").length;
    return { columns, live: phase, error, home: root, open, attention };
  }
  const rebuild = () => {
    board = build();
  };

  /** Ends the current run: cancels both pending watches and discards reads still in flight. */
  function halt(nextPhase, message) {
    generation++;
    for (const key of Object.keys(pending)) {
      pending[key]?.cancel?.();
      pending[key] = null;
    }
    flights.clear();
    phase = nextPhase;
    error = message;
    rebuild();
  }

  // One read per key at a time; a change during a read marks it dirty and it is read again.
  function schedule(gen, key, read) {
    const running = flights.get(key);
    if (running) {
      running.dirty = true;
      return running.done;
    }
    const flight = { dirty: false };
    flight.done = (async () => {
      try {
        do {
          flight.dirty = false;
          await read();
        } while (flight.dirty && gen === generation);
      } finally {
        if (flights.get(key) === flight) flights.delete(key);
      }
    })();
    flights.set(key, flight);
    return flight.done;
  }

  async function attempt(call) {
    try {
      return await call();
    } catch {
      return undefined;
    }
  }

  function workersOf(id, snapshot) {
    const slots = Object.values(isObject(snapshot.slots) ? snapshot.slots : {}).filter(isObject);
    return [id, ...slots.map((s) => s.worker)].filter(isTaskId);
  }
  const trackedWorkers = () => [...new Set([...snapshots].flatMap(([id, s]) => workersOf(id, s)))];

  async function loadWorker(gen, id) {
    const [text, record] = await Promise.all([
      attempt(() => io.readText(`${stateDir}/${id}.status`)),
      attempt(() => io.exists(`${stateDir}/${id}.meta`)),
    ]);
    if (gen !== generation) return;
    loadedWorkers.add(id);
    if (text !== undefined) blockers.set(id, openBlockers(text));
    if (record === true) live.add(id);
    else if (record === false) live.delete(id);
  }

  async function loadWorkflow(gen, id) {
    const text = await attempt(() => io.readText(`${dataDir}/${id}/workflow.json`));
    if (gen !== generation || text === undefined) return; // unreadable: keep the last good card
    if (text === null) {
      snapshots.delete(id);
      return;
    }
    let snapshot;
    try {
      snapshot = JSON.parse(text);
    } catch {
      return;
    }
    if (!isObject(snapshot) || typeof snapshot.current !== "string" || typeof snapshot.status !== "string") return;
    snapshots.set(id, snapshot);
    const fresh = workersOf(id, snapshot).filter((w) => !loadedWorkers.has(w));
    await Promise.all(fresh.map((w) => schedule(gen, `state:${w}`, () => loadWorker(gen, w))));
  }

  async function fullScan(gen) {
    const names = await attempt(() => io.listDirs(dataDir));
    if (gen !== generation || !Array.isArray(names)) return;
    loadedWorkers.clear();
    // Cards whose folder is missing from the listing are re-read, not dropped: a run created
    // or changed after the listing is then kept.
    const ids = new Set([...names.filter(isTaskId), ...snapshots.keys()]);
    await Promise.all([...ids].map((id) => schedule(gen, `data:${id}`, () => loadWorkflow(gen, id))));
  }

  function isRoot(path, dir, name) {
    return path === dir || path.endsWith(`/${rootName}/${name}`);
  }

  // Batch paths are hints: they only select which task to re-read, and every read path is
  // built from the home and a validated task id.
  async function onData(gen, paths) {
    const ids = new Set();
    for (const raw of paths) {
      if (typeof raw !== "string" || !raw) continue;
      const path = normalize(raw);
      if (isRoot(path, dataDir, "data")) return fullScan(gen);
      const match = /(?:^|\/)data\/([^/]+)(?:\/workflow\.json(?:\.[^/]*)?)?$/.exec(path);
      if (match && isTaskId(match[1])) ids.add(match[1]);
    }
    await Promise.all([...ids].map((id) => schedule(gen, `data:${id}`, () => loadWorkflow(gen, id))));
  }

  async function onState(gen, paths) {
    const tracked = new Set(trackedWorkers());
    const ids = new Set();
    for (const raw of paths) {
      if (typeof raw !== "string" || !raw) continue;
      const path = normalize(raw);
      if (isRoot(path, stateDir, "state")) {
        tracked.forEach((id) => ids.add(id));
        break;
      }
      const match = /\/state\/([^/]+)\.(?:status|meta)$/.exec(path);
      if (match && tracked.has(match[1])) ids.add(match[1]);
    }
    await Promise.all([...ids].map((id) => schedule(gen, `state:${id}`, () => loadWorker(gen, id))));
  }

  async function follow(gen, key, dir, handle, notify) {
    let empty = 0;
    for (;;) {
      let paths;
      try {
        paths = await pending[key];
      } catch (e) {
        if (gen !== generation) return;
        halt("paused", `Live updates paused: ${String(e?.message ?? e)}`);
        notify();
        return;
      }
      if (gen !== generation) return;
      // Arm the next batch before reading, so nothing that changes during the read is missed.
      try {
        pending[key] = io.watch(dir);
      } catch (e) {
        halt("paused", `Live updates paused: ${String(e?.message ?? e)}`);
        notify();
        return;
      }
      if (!Array.isArray(paths) || paths.length === 0) {
        // A watch released without changes (reclaimed by Herdr): reload as Herdr advises.
        if (++empty >= EMPTY_BATCH_LIMIT) {
          halt("paused", "Live updates paused: the folder watch keeps closing.");
          notify();
          return;
        }
        await fullScan(gen);
      } else {
        empty = 0;
        await handle(gen, paths);
      }
      if (gen !== generation) return;
      rebuild();
      notify();
    }
  }

  /** Starts (or restarts) following the home. Resolves when the board stops or pauses. */
  async function run(notify) {
    halt("starting", "");
    const gen = generation;
    if (!validHome(root)) {
      halt("error", "Choose an absolute FirstMate home folder.");
      notify();
      return;
    }
    const hasData = await attempt(() => io.exists(dataDir));
    if (gen !== generation) return;
    if (hasData !== true) {
      halt("error", `No data folder in ${root}. Choose a FirstMate home.`);
      notify();
      return;
    }
    try {
      pending.data = io.watch(dataDir);
      pending.state = io.watch(stateDir);
    } catch (e) {
      halt("paused", `Live updates paused: ${String(e?.message ?? e)}`);
      notify();
      return;
    }
    const loops = [follow(gen, "data", dataDir, onData, notify), follow(gen, "state", stateDir, onState, notify)];
    await fullScan(gen);
    if (gen === generation) {
      phase = "live";
      rebuild();
      notify();
    }
    await Promise.all(loops);
  }

  return {
    run,
    stop: () => halt("stopped", ""),
    board: () => board,
  };
}
