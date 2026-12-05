# Astro Herdr Mod

Two independent mods for the [Herdr desktop app](https://herdr.dev):

- **Astro Agent** opens coding agents in Herdr tabs. Pick a launcher, workspace, and project folder, or give a supported local agent a name so you can message it.
- **Astro Board** shows live [FirstMate](https://github.com/kunchenguid/firstmate) workflow runs on a read-only kanban board.

## Install

Use Herdr.app 0.1.18. The `mods/` folders are ready to use; you don't need Bun to install them.

From this repository, run the snippet once for each mod you want. Set `mod` to `astro-agent` or `astro-board`:

```sh
mod=astro-agent
app_home=${HERDR_APP_HOME:-${XDG_CONFIG_HOME:-$HOME/.config}/herdr-app}
mod_dir="$app_home/mods/$mod"
mkdir -p "$app_home/mods" &&
  test ! -e "$mod_dir" && test ! -L "$mod_dir" &&
  cp -R "mods/$mod" "$mod_dir"
```

You can also copy the folder by hand into the `mods` folder in your Herdr app home (normally `~/.config/herdr-app`). Keep its name and don't copy over an existing mod. To check a copy, run `herdr-app check "$mod_dir"`. To uninstall, close the mod and remove its folder from the app home's `mods` folder.

## Open a mod

In Herdr's command palette:

- Choose **Astro Agent: create or message**, select an installed launcher, then choose **Launch agent**. Leave **Name** blank if you don't need messaging. Astro Agent doesn't replace Herdr's `+` menu or change your launcher defaults.
- Choose **Astro Board** to open an overlay or **Astro Board in a new tab** to keep it open alongside your work. On first use, select your FirstMate home, usually `~/.firstmate`.

## Documentation

- [Astro Agent](docs/astro-agent.md): workspace and launcher options, provider settings, and saved conversations.
- [Astro inbox](docs/astro-inbox.md): supported launchers, messages, receipts, and Codex approvals.
- [Astro Board](docs/astro-board.md): read the columns, filter runs, and recover from paused updates.

## Development

Use [Bun](https://bun.sh) 1.3.14. Run `bun run build` to regenerate the Astro Agent bundle and `bun run check` to check the bundle, lint, and run tests. Use `bun test tests/astro-agent` to run just the Agent tests.

The Board integration test is opt-in. Set `FMC_ROOT` to a firstmate-config checkout and run `bun test tests/contract.test.js`.
