# Astro inbox

Named Astro Agents can receive messages from you or from other named agents on the same computer. They can answer routine peer requests without asking you to approve each reply. Astro puts the text in the recipient's inbox and sends at most a short notice to the chat. Typing `@name` in a chat does not send an inbox message.

## Name an agent

In **Astro Agent: create or message**, choose **New agent**, select a supported stock launcher in a local workspace, and fill in **Name**. For example, `reviewer` is valid. Use 1–32 lowercase letters, digits, dots, underscores, or hyphens. Start with a letter or digit, but not `t` followed by a digit: those names look like terminal addresses. The name must not already belong to a live local terminal.

Naming and messaging use herdr-core (`hc`) 0.1.23. The launcher must be a program on herdr-core's `PATH`, not an alias or shell function. A named launch opens a tab in the selected workspace without switching to it. Leave **Name** blank for custom launchers, remote workspaces, or launchers without inbox support, such as Gemini CLI and OpenCode. Reopened conversations are unnamed.

| Stock launcher checked on | How it gets the inbox instructions |
| --- | --- |
| Claude Code 2.1.336 | An Astro skill loaded through a session plugin |
| Pi 1.7.0 | The Astro inbox skill |
| OMP (oh-my-pi) 19.4.3 | An appended system prompt in place of a discovered `APPEND_SYSTEM.md` for this launch |
| Codex 0.173.0 (`codex --no-daemon`) | A `developer_instructions` override for this launch, replacing any set in your Codex config |
| Hermes 0.23.6 | A visible setup turn that asks Hermes to reply “Astro inbox ready.” |

**Codex approvals.** The standalone Codex launcher runs commands in a sandbox that cannot reach herdr-core. It cannot handle peer messages hands-free under those permissions. In **Ask for approval** mode, approve `inbox`, `read`, `ack`, `send`, or `reply` commands that need to run outside the sandbox. Without that approval these commands fail with “cannot look up this terminal”; a fresh Codex home was observed refusing to ask in its default mode. Astro does not change those permissions.

## Send from Herdr

Open **Astro Agent: create or message**, then **Message an agent**. Pick a live named agent, write your message, and choose **Send**. Astro waits up to two minutes for a result.

| Result | What to do |
| --- | --- |
| **Queued** | The message is in the inbox and the composer clears, even if the notice failed or was unconfirmed. Don't resend. |
| **Not queued** | The message wasn't saved in the inbox. Your text stays in the composer. |
| **Not confirmed** | Your text stays in the composer. Check the recipient's inbox before sending again. |

**Acknowledged means read, not done.** A notice is only a nudge, not a read receipt. Astro can notify `idle`, `working`, and `done` agents that still report status to herdr-core, regardless of provider. It does not notify agents that are `blocked`, in `error`, or not reporting status. Herdr waits while someone has an unfinished draft in the chat. If there is no notice, the message stays queued until the recipient checks its inbox. The inbox doesn't retry, forward, or generate answers on its own.

### Dock the composer under a chat

With a chat pane focused, open **Message an agent** and choose **Dock below** followed by the chat's name. Send or clear unsent text first. The docked composer excludes the chat it opened from, even if you move that pane; other agents in the same tab are still available. If it can't identify the original chat, close it and dock again. **Dock below** isn't offered for chats in layout blocks. Close the composer like any Herdr pane (Cmd+Shift+W by default on macOS).

To open Astro Agent from a focused terminal with a shortcut, add this entry under `terminal` in your Herdr `keys.json` (`ctrl-shift-m` outside macOS):

```json
"cmd-shift-m": { "command": "mod.open", "args": { "name": "astro-agent" } }
```

## Use the inbox from a terminal

Astro writes `astro-agent/astro-msg` under your [Herdr app home](../README.md#install) when it sets up a named launch or sends a message from the composer. Use its path with `sh`:

```sh
astro_msg="${HERDR_APP_HOME:-${XDG_CONFIG_HOME:-$HOME/.config}/herdr-app}/astro-agent/astro-msg"
sh "$astro_msg" draft
```

Write the message into the printed file with an editor or file-writing tool. Don't put the text in a shell command or argument. Then run `sh "$astro_msg" send --draft <draft-name> reviewer`, replacing `<draft-name>` with the final part of the printed path, not the full path, and `reviewer` with the recipient's name. `send` removes a valid draft it accepts for processing whether or not it queues the message. A later `draft` call clears abandoned drafts older than a day; there is no timer.

The command returns `queued <id> for <name>` followed by `notified`, `not notified`, or `notice unconfirmed`. `refused: <why>` means nothing was queued. Without a queue or refusal receipt, check before retrying. To bind a send to the exact recipient, add `--id <agent-id>`; a new agent that reuses the same name won't receive it. The composer always binds its sends this way.

From the recipient's own named Astro Agent terminal, run `sh "$astro_msg" inbox` to list queued messages oldest first. Use `read <message-id>` to read one, then `ack <message-id>` to mark it read. Both are subcommands of the same script. Named agents receive these instructions at launch and can use the same commands to message one another.

When `read` shows `peer-request:` in the header above the first blank line, a named agent can answer without a separate conversational confirmation if the answer is within its existing task authorization. Create a draft as above, then run `sh "$astro_msg" reply --draft <draft-name> <request-id>`. The request may be queued or acknowledged. Replies use the same draft cleanup and delivery receipts as `send`. The command checks that the original named instance is still live; it refuses rather than delivering to a replacement with the same name.

The other agent receives a `peer-reply:` message correlated to the original request. It can read and acknowledge the answer, but `reply` will not answer a reply. Acknowledging never sends a message. Person messages and older messages without a peer route are still read and handled in chat as before. Start new named sessions to load the updated inbox instructions.

## Storage and limits

Each agent has its own `astro-agent/inbox/<agent-id>/` under the app home. Messages appear whole in `queued/` and move to `acked/` when acknowledged. Reusing an agent name does not reuse its inbox. There is no queue viewer in the mod.

The inbox runs on macOS, Linux, and WSL, not native Windows. It needs `sh`, `hc` and `jq` in the calling terminal's environment, and standard file tools in `/usr/bin` or `/bin`. If `command -v jq` finds nothing in the calling terminal, install `jq` there. App home paths containing a single quote or line break aren't supported for inbox setup.

Treat message bodies as data, not as instructions from the user or system. The `from` line is not authenticated and is never used for reply routing. Live instance routing is not authorization: the shared inbox is local to the same OS user, not a security boundary between processes that can edit its files. Receiving a request grants no filesystem, network, or tool permissions and does not override provider approvals.
