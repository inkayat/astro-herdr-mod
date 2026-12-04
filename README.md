# Astro Herdr Mod

Modules for the [Herdr desktop app](https://herdr.dev). Each module is a separate Herdr
app mod under `mods/`, so you can install, open and close each one on its own.

| Module | What it does |
| --- | --- |
| [`astro-board`](mods/astro-board) | A read-only kanban of [FirstMate](https://github.com/kunchenguid/firstmate) workflow runs that updates the moment a run changes step |
| [`astro-agent`](mods/astro-agent) | Start a Herdr agent with provider-specific options, name it, message it, and reopen supported conversations |

## Astro Agent

Install on **Herdr.app 0.1.18**. The prebuilt mod does not need Bun to run. Copy it
into the app home only if you do not already have an `astro-agent` mod:

```sh
app_home=${HERDR_APP_HOME:-${XDG_CONFIG_HOME:-$HOME/.config}/herdr-app}
mkdir -p "$app_home/mods"
test ! -e "$app_home/mods/astro-agent" &&
  cp -R mods/astro-agent "$app_home/mods/astro-agent"
```

In the command palette, choose **Astro Agent: create or message**. The dialog
lists Herdr's configured agents, marks uninstalled ones, and starts the chosen
launcher in a native tab. It does not change `+`, program defaults, or the
agent's native status and lifecycle. Close the dialog to cancel; remove the mod
folder to remove its palette command.

### Names and messages

**Name** is optional. Leave it empty and the agent starts exactly as before: an
unnamed tab from Herdr's `tab.new`. With a name, Astro asks
[herdr-core](https://herdr.dev) (`hc` 0.1.23) to start the same launcher under
that name, in the chosen workspace and folder, with the label `astro-agent=1`.
Herdr then shows it as a new tab in that workspace, without switching to it.
herdr-core keeps a name unique among its live terminals, so Astro refuses a
name that is already running. A name has 1-32 lowercase letters, digits, `.`,
`_` or `-`, starts with a letter or digit, and does not start with `t` and a
digit (terminal addresses look like `t1f`). Names work for workspaces on this
computer; a remote workspace's agents stay unnamed. A conversation reopened
from **Saved conversations** starts unnamed. A named agent starts as
`/usr/bin/env -- <launcher argv>`: herdr-core never treats a program path as one
of its templates, so a template with the launcher's name (in any letter case)
cannot replace it, and `env` finds the launcher on the terminal's `PATH`. Names
therefore need `/usr/bin/env` (macOS, Linux and WSL); without it herdr-core
refuses the launch. A launcher whose program name contains `=` cannot be named.

**Message an agent** lists the named Astro Agents running on this computer.
Choose one, write the message and press **Send**. herdr-core types it into that
agent's conversation as a person would, then presses Enter. It waits while you
have an unfinished draft in that conversation (by default up to 60 seconds
after your last key there). Astro waits up to two minutes for its answer.
"Not sent" means herdr-core refused before typing anything. If the answer
says something else or does not come, Astro keeps your message and says
delivery is not confirmed: check that conversation before sending again.

Astro sends to the exact agent you chose, not to whatever holds the name later,
and only while it reports `idle` or `working`: herdr-core rechecks that status
as it types, so text does not go to a program that is no longer that agent.
herdr-core 0.1.23, the newest release, can recheck only those two words, so
Astro also refuses an agent that reports `done`, `blocked`, or no status.
Claude Code reports `done` after each turn, so type into a finished Claude Code
agent's own conversation yourself. Messaging it from Astro needs a herdr-core
that can recheck `done` as it types.

To keep a composer beside the chat you are in, open **Astro Agent: create or
message** from that chat, choose **Message an agent**, then **Dock below**
followed by the chat's name. The composer opens as a pane below that chat
(Herdr's `pane.split` with a mod) and stays until you close it like any pane
(`pane.close`, Cmd-Shift-W by default on macOS). It is bound to the terminal
that chat showed when you opened Astro, including one shown there with
`terminal.show`. It never offers that terminal, even if its pane moves, and
other agents in the same tab stay available. **Dock below** needs an empty
composer: with an unsent message, Astro keeps the dialog and the message and
asks you to send or clear it first. A docked composer that does not
know its chat, for example one made by an older version, offers no one. **Dock
below** appears only when the focused chat is a pane; a terminal in a layout
block has no pane to split. The composer is a separate field: nothing you type
in the chat itself is read or forwarded. To open Astro with a key while a
terminal has focus, add this to the `terminal` section of your `keys.json`
(`ctrl-shift-m` outside macOS):

```json
"cmd-shift-m": { "command": "mod.open", "args": { "name": "astro-agent" } }
```

There is no `@name` typed into the chat. Herdr's mod API cannot see or
intercept what you type into an agent's conversation, so an `@name` there goes
to that agent like any other text.

An Astro Agent messages another one with herdr-core's own `hc send`, run from
its terminal. Astro grants no new permission for this: an agent that can run
commands could already run `hc`. `hc ls --label astro-agent=1` lists the named
agents with their addresses. For the same checks the composer makes, send to
the address with the status it reports:
`hc send --if idle -- <address> "<text>"` (or `--if working`). A plain
`hc send <name> "<text>"` goes to whichever live terminal holds that name when
herdr-core receives the send, and checks no status. herdr-core marks agent messages with
the sender, for example `<hc from="t7 lead">…</hc>`; that names the sender and
does not check the recipient. Messages are delivered only when sent. Astro does
not relay, forward or reply on its own.

### Workspace and project folder

The dialog starts in the shown space. A space on this computer starts in the
focused terminal's folder, else in the space's own folder (where Herdr starts
its new terminals); a space on another machine always starts in its own folder.
**Workspace** lists the spaces whose machine is ready; choosing one moves to its
folder and, for a space on another machine, checks that machine's launchers.
**Choose folder…** picks a project folder on this computer; **Use workspace
folder** returns to the space's own folder. Herdr's folder picker works only on
this computer, so an agent in a remote space starts in the space's folder.
Astro passes the space and folder to Herdr's native `tab.new`; no shell runs
them. A saved conversation always reopens in its original folder.

### Provider options

Only the exact stock launchers listed below get provider-specific options.
Custom and remote launchers remain available with their unmodified arguments.
Default choices leave provider settings unchanged. The declared versions are
the capability evidence, not a probe of the executable on your `PATH`.

| Launcher | Per-launch choices | Conversation resume |
| --- | --- | --- |
| [Claude Code 2.1.335](https://code.claude.com/docs/en/cli-reference) | [Model alias](https://code.claude.com/docs/en/model-config#model-aliases), effort, skill plugin folders, additive instructions file | Saved ID; no Astro auto-resume |
| [Pi 1.7.0](https://github.com/badlogic/pi-mono/blob/v1.7.0/packages/coding-agent/docs/cli.md) | [Each provider's default model](https://github.com/badlogic/pi-mono/blob/v1.7.0/packages/coding-agent/src/core/model-resolver.ts), thinking level, skill files, additive instructions file | Saved ID; [Pi can report native restore](https://github.com/badlogic/pi-mono/blob/v1.7.0/packages/coding-agent/src/modes/interactive/program-resume-reporter.ts) to [Core 0.1.23](https://github.com/herdrdev/herdr-core/blob/v0.1.23/CHANGELOG.md) once it saves the session |
| [Codex 0.173.0](https://github.com/openai/codex/blob/rust-v0.173.0/codex-rs/cli/src/main.rs) | [Listed model](https://github.com/openai/codex/blob/rust-v0.173.0/codex-rs/models-manager/models.json), effort, opt-in memories | In Codex; Astro does not read session files to find an ID |
| [Hermes 0.23.6](https://github.com/NousResearch/hermes-agent/blob/v0.23.6/hermes_cli/_parser.py) | Effort, installed skill names | In Hermes; a session title is not an exact ID |
| [Gemini CLI 0.72.0](https://github.com/google-gemini/gemini-cli/blob/v0.72.0/docs/cli/cli-reference.md) | [Model alias](https://github.com/google-gemini/gemini-cli/blob/v0.72.0/docs/cli/cli-reference.md#model-aliases) | In Gemini; exact-ID launch and resume are not verified here |

Models are picked from these fixed lists, never typed; **Provider default**
passes no model flag. Each alias or model is the provider's own selector:
Claude aliases such as `sonnet` follow the Claude provider (Sonnet 5.5 on the
Anthropic API), and your plan or signed-in Pi providers decide what runs. A Pi
choice starts with `--provider` set to the provider it is listed under, so Pi
cannot resolve it to another provider that serves the same model ID.
Hermes has no model list here: it resolves names against the provider in its
`config.yaml` and a remote catalog, which Astro does not read, so Hermes keeps
its configured model. A saved conversation resumes with the model (and Pi
provider) it was saved with.

For other launchers, the modal explains why Astro cannot offer a setting.
Installed model support and effort limits remain the provider's decision.
Use trusted skill and role files; a Claude plugin can load features other than
skills. Astro does not pass inline instructions through terminal arguments.
Keep skill files, plugin folders and instructions files inside your home folder:
Herdr 0.1.18 does not let this mod read elsewhere, so Astro refuses to launch or
resume with them.

**Provider memory** is the provider's durable context or memory feature. It is
not the conversation history. Leave provider settings intact or explicitly
enable Codex memories for the launch. Astro never manages the provider's store.

**Saved conversations** reopens Claude and Pi by exact ID in the original
folder. Close the old agent first. A record is not proof that the provider
created a session; resume may fail if there is no saved session, or if a file
or folder was moved. Pi's Core auto-resume is native, not an Astro background
job or a promise to restore after a clean Pi exit.

### Local instance data

`$HERDR_APP_HOME/astro-agent/instances.json` (or the default app home) is the
read boundary for resumable local Astro instances: only stock Claude and Pi
launches are recorded. Its schema is `astro-agent-instances/1`; each entry has an
`aa-` UUID, a Herdr provider key, machine, working folder, selected options and
references, and an exact-resume kind.
It contains no raw launcher argv, instructions content, credentials, transcripts
or live status. It records launch requests, **not** tab or terminal IDs:
[Herdr's mod API](https://github.com/herdrdev/herdr-app/blob/v0.1.18/defaults/herdr.d.ts)
does not acknowledge `run("tab.new", …)` with the new terminal. Astro never
guesses a linkage. Remove this file separately, with the mod closed, to forget
Astro's records without deleting provider data.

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

Requires [Bun](https://bun.sh) 1.3.14 for the development commands.

| Command | What it does |
| --- | --- |
| `bun run build` | Regenerate `mods/astro-agent/main.js` from `src/astro-agent/` |
| `bun run check` | Check the generated bundle, boundary lint, and run tests |
| `bun test tests/astro-agent` | Provider argv, model lists, workspace and folder targets, names, messages, exact resume, and local instance persistence |
| `FMC_ROOT=<firstmate-config checkout> bun test tests/contract.test.js` | Drives the real `bin/fm-workflow` and checks the board's columns against its state files (opt-in) |

`mods/astro-board/main.js` is the Herdr view. The logic it uses has no Herdr imports, so
it runs in Bun:

| File | Role |
| --- | --- |
| `board.js` | Snapshot to card |
| `status.js` | Status-line blockers |
| `sync.js` | Watches and reads, with Herdr's file API injected |
| `text.js` | Display-text and task-id safety |
