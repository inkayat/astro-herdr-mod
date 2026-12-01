# Astro Herdr Mod

Modules for the [Herdr desktop app](https://herdr.dev). Each module is a separate Herdr
app mod under `mods/`, so you can install, open and close each one on its own.

| Module | What it does |
| --- | --- |
| [`astro-board`](mods/astro-board) | A read-only kanban of [FirstMate](https://github.com/kunchenguid/firstmate) workflow runs that updates the moment a run changes step |

## Astro Board

The board follows the workflow runs of one FirstMate home. It shows six columns:
Todo, In Specification, In Development, In Review, Blocked and Done.

### How the board stays live

`bin/fm-workflow` keeps each run's state in `<FirstMate home>/data/<task>/workflow.json`. On
every start, claim and recorded result it replaces that file with an atomic rename.

- **Watching:** the board watches `data/` and `state/` with Herdr's `watchFolder`, a
  folder-change notification with no polling. On a change it re-reads only the runs
  that changed and redraws.
- **Example:** when the workflow records an implementation result and moves on to
  `classify` or `qa`, the card moves from In Development to In Review. When QA or review
  sends the run back to `implement`, the card moves back to In Development.
- **State, not history:** cards always show the file as it is now. Repeated, merged or
  late notifications cannot move a card the wrong way.
- **Catching up:** opening the board, re-choosing the home, or Refresh after a pause
  rescans everything. A notification that names the watched folder itself also triggers a
  full rescan.
- **No timers:** if Herdr stops a watch, the board shows *Paused* with a Refresh button.
  It never falls back to a timer.

### Column rules

The first rule that matches decides the column.

| Column | When |
| --- | --- |
| Done | The run is `complete`. A `closed` run (stopped without delivering) is also here, with a *closed* badge. |
| Blocked | The run is `escalated`, with the engine's reason. Also when a worker on the current round has an open `blocked` or `needs-decision` status line: one not yet followed by a `resolved` line with the same key. |
| Todo | The run has recorded nothing and nobody has claimed its first round. |
| In Review | Parallel QA and review are open, or a join is pending. Also any review-side step: `classify`, `qa`, `ui-verify`, `review`, `verify-review`, `security`, `verify-security`, `ship`, and `deliver` (with a *delivering* badge). |
| In Specification | `plan`, `diagnose`, `research`, `options`, `challenge`, `decide`. |
| In Development | `implement`, `fix`, `refactor`, `regression-test`, `step-back` (with a badge), and `redirect` (with a *redirect pending* badge). |

Steps are classified by the role in the run's embedded definition first, then by step
id, so custom workflows that reuse the standard roles land correctly.

An unknown step keeps the column of its last known step and gets an *unknown step* badge.

A running workflow whose task and workers all lack a FirstMate task record
(`state/<id>.meta`) gets a *stale* badge.

### What it never does

- **No polling and no timers.** It does not call models or run programs.
- **No writes.** It never writes to the FirstMate home.
- **No task control.** It never controls a task or a worker.
- **No network.** It sends nothing anywhere.
- **Untrusted file contents.** Everything read from the FirstMate home is shown as plain
  text, with control and bidirectional characters removed and lengths capped.
- **Constrained paths.** Change notifications only choose which run to re-read. Every
  read path is built from the chosen home and a validated task id (letters, digits, `.`,
  `_`, `-`; no leading dot). Traversal names such as `..` are never read.

### Install

Copy the module folder into your Herdr app home, then check it:

```sh
cp -R mods/astro-board ~/.config/herdr-app/mods/astro-board
herdr-app check ~/.config/herdr-app/mods/astro-board
```

If you already have a mod named `astro-board`, use another folder name. The board is not
docked anywhere by default (`"place": "none"`).

- **Open it:** from the command palette, choose **Astro Board** (an overlay; run it again
  to close it) or **Astro Board in a new tab**.
- **First use:** choose your FirstMate home folder. The default is `~/.firstmate`. The
  choice is stored in the mod's local storage.
- **Close:** close the overlay or tab. Closing cancels both folder watches.
- **Remove:** delete the folder.

### Limits

- **Local only.** Only a home on this computer can be followed: `watchFolder` is local.
- **Platform.** macOS and Windows watch recursively. Linux refuses a watch on a tree
  with more than 4096 directories, and a busy FirstMate `data/` folder can exceed that;
  the board then shows *Paused*.
- **Symlinks.** Herdr's file API cannot tell whether a file is a symlink. The board lists
  only directories that report themselves as directories, and it only parses what it reads
  as JSON or status text.

## Development

Requires [Bun](https://bun.sh).

| Command | What it does |
| --- | --- |
| `bun run check` | Boundary lint, then all tests |
| `bun test tests` | Projection, status parsing and the event engine (synthetic fixtures) |
| `FMC_ROOT=<firstmate-config checkout> bun test tests/contract.test.js` | Drives the real `bin/fm-workflow` and checks the board's columns against its state files (opt-in) |

`mods/astro-board/main.js` is the Herdr view. The logic it uses has no Herdr imports, so
it runs in Bun:

| File | Role |
| --- | --- |
| `board.js` | Snapshot to card |
| `status.js` | Status-line blockers |
| `sync.js` | Watches and reads, with Herdr's file API injected |
| `text.js` | Display-text and task-id safety |
