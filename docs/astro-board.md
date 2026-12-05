# Astro Board

Astro Board follows workflow runs in one local FirstMate home. It's read-only: it doesn't run programs, control tasks or workers, write to the FirstMate home, or use the network.

## Open and filter the board

1. [Install the mod](../README.md#install), then open **Astro Board** from Herdr's command palette for an overlay, or **Astro Board in a new tab** for a tab.
2. On first use, select `~/.firstmate` or choose a different FirstMate home with **Choose folder…**. Pick the home itself, not its `data/` folder. The board remembers your choice; use **Change** to switch homes.
3. Use **Needs attention** to show blocked runs, or **Find a task…** to filter by title, task ID, workflow, or step.

Run the overlay command again to close it, or close the tab. The board stops watching folders when it closes.

## Read the columns

The first matching rule wins:

| Column | When a run appears there |
| --- | --- |
| Done | The run completed, or stopped without delivering and has a **closed** badge. |
| Blocked | The workflow escalated, or a worker on the current round has an unresolved `blocked` or `needs-decision` status. A `resolved` line with the same key clears that status. |
| Todo | The run has no recorded results and no worker has claimed its first round. |
| In Review | Parallel review steps are open or waiting to join, or the current step is work such as QA, review, security, or delivery. |
| In Specification | The current step is work such as planning, diagnosis, research, or deciding between options. |
| In Development | The current step is work such as implementation, fixes, refactoring, or regression tests. |

Astro classifies steps by role first, then by step ID. For example, a run moves from **In Development** to **In Review** when it reaches QA, and back if it returns to implementation. An unrecognized step gets an **unknown step** badge and stays in the last known column, or defaults to **In Development** if none is known. A running workflow gets a **stale** badge if neither the task nor any of its workers has a FirstMate task record.

## If live updates pause

The board reads `data/<task>/workflow.json` and worker records in `state/`. It watches both folders for changes and displays the current state instead of replaying events. It does not poll. If Herdr stops a watch, the board shows **Paused**. Choose **Refresh** to rescan and reconnect. If the board shows **Not connected**, check that you chose a FirstMate home with a `data/` folder.

Folder watching is local. On macOS and Windows it watches recursively; on Linux, Herdr refuses to watch trees with more than 4,096 non-ignored directories. If the home exceeds that limit, refreshing doesn't remove the limit.

The board treats FirstMate data as plain text and validates task IDs before reading workflow and status files. Herdr's file API cannot tell whether a file is a symlink.
