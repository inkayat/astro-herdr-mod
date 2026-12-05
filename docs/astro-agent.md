# Astro Agent

[Install the mod](../README.md#install), then choose **Astro Agent: create or message** in Herdr's command palette. **New agent** lists the launchers configured in Herdr and marks any that aren't installed. Pick a launcher and choose **Launch agent** to open a new tab.

## Choose a workspace and folder

- **Workspace** lists spaces on machines that are ready. The dialog starts in the current space if it's ready.
- **Project folder** starts in the focused terminal's folder for that local space, or in the workspace folder if there isn't one. Use **Choose folder…** to pick a different local folder, or **Use workspace folder** to reset it.
- On another machine, Astro checks that machine's launchers and starts in its workspace folder. The folder picker is local only.

For supported local launchers, **Name** sets the new tab's name in Herdr and makes the agent [reachable by that name](astro-inbox.md#name-an-agent). Leave the dialog open until Herdr opens the tab. Leave **Name** blank for an ordinary Herdr tab.

## Set provider options

These options apply to the exact stock launchers on this computer. Custom launchers and launchers on other machines keep their configured arguments. The listed versions are what the options were checked against, not versions Astro detects on your `PATH`.

| Launcher | Options for this launch |
| --- | --- |
| [Claude Code 2.1.335](https://code.claude.com/docs/en/cli-reference) | Model alias, effort, skill plugin folders, and an additive instructions file |
| [Pi 1.7.0](https://github.com/badlogic/pi-mono/blob/v1.7.0/packages/coding-agent/docs/cli.md) | Each provider's default model, thinking level, `SKILL.md` files, and an additive instructions file |
| Codex 0.173.0 (`codex --no-daemon`) | [Listed model](https://github.com/openai/codex/blob/rust-v0.173.0/codex-rs/models-manager/models.json), effort, and opt-in memories |
| Hermes 0.23.6 | Effort and installed skill names; Hermes keeps its configured model |
| [Gemini CLI 0.72.0](https://github.com/google-gemini/gemini-cli/blob/v0.72.0/docs/cli/cli-reference.md) | Model alias |

**Provider default** passes no model flag. Other choices come from the list, not free text. Claude aliases follow your provider, and Astro pins each Pi model to the provider it is listed under. Your provider and account still decide which models and effort levels are available.

Use trusted files and keep them inside your home folder. Herdr 0.1.18 doesn't let this mod read skill files, plugin folders, or instructions files outside it. A Claude plugin can load features other than skills. Astro passes file references, not inline instructions.

**Provider memory** is separate from conversation history. You can enable Codex memories for a launch or leave its settings unchanged. Astro doesn't manage the provider's memory store.

## Reopen a saved conversation

**Saved conversations** reopens local stock Claude Code and Pi sessions by exact ID. Close the original agent first, choose a local workspace with the original launcher available, then select **Resume in a new tab**. The conversation reopens unnamed in its original folder, with its saved options, including the model and Pi provider. Resume other launchers from their own tools, not from Astro.

A saved entry records a launch request, not proof that the provider created a session. Resume can fail if the session was never saved or a required file or folder moved. Pi 1.7.0 can report a saved session for [herdr-core 0.1.23](https://github.com/herdrdev/herdr-core/blob/v0.1.23/CHANGELOG.md) to restore natively. That isn't an Astro background job or a promise to restore after a clean Pi exit.

Astro stores these entries in `astro-agent/instances.json` under your [Herdr app home](../README.md#install). The file holds launch choices and references, not transcripts, credentials, instruction contents, or live terminal state. To forget the entries without deleting provider data, close the mod and remove this file.
