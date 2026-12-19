# Agent notes for this repo

Personal dotfiles for macOS and Linux (Omarchy/Arch, Debian, CentOS). Start
with [README.md](README.md): it has the layout, the setup targets and the
checks. This file only lists what is easy to get wrong.

## Workflow

- Never commit to `main`. Work on a branch, push it, open a PR with
  `gh pr create`, and leave the merge to the owner.
- No AI attribution in commits or PR bodies (no `Co-Authored-By` trailers).
- Run `make check` before opening a PR. The Python tests alone:
  `python3 -B -m unittest discover -s tests`.

## Edits here are live

Setup symlinks the repo into `$HOME`, so editing a tracked config changes the
running machine at once, with no install step:

- `pi/agent/*` (settings, extensions, `APPEND_SYSTEM.md`, permission config)
  is linked into `~/.pi/agent/`. A bad `pi/agent/settings.json` or extension
  breaks every Pi session.
- `claude/CLAUDE.md` is linked to `~/.claude/CLAUDE.md` and loads in every
  Claude Code session on every OS. Mark OS-specific rules inline ("On
  macOS: …").
- Shell, tmux, git and Neovim configs are linked from the repo root and
  `nvim/`.

Tests must never write to the real `$HOME`. The existing suites use a
throwaway `HOME` and stub `git clone`; follow that pattern.

## Portability

Scripts run on macOS and Linux. On macOS, `/bin/bash` is 3.2 and the
userland is BSD:

- No GNU-only flags: `realpath -e`/`-s`/`--no-symlinks`, `readlink -f`,
  `sed -i` without a suffix argument, `date -d`, `stat -c`. `bin/pi-box.sh`
  has small portable helpers for path resolution.
- No bash 4+ features in scripts that might run under `/bin/bash`
  (associative arrays, `${var,,}`, `mapfile`).

## Pi

- Sandbox (`srt-sandbox`): setup, policy and troubleshooting are in
  [pi/SANDBOX.md](pi/SANDBOX.md). `make setup-pi` installs its npm deps;
  without them Pi blocks bash.
- Permissions: `pi/agent/extensions/pi-permission-system/config.json`.
  `config.local.json` next to it is per-machine and gitignored.
- Why extensions were added, changed or removed is logged in
  [pi/agent/AUTONOMY-PLAN.md](pi/agent/AUTONOMY-PLAN.md). Add an entry when
  you change the extension set or the permission policy.
- `pi/agent/APPEND_SYSTEM.md` restates parts of the permission and sandbox
  policy (what prompts, what is blocked, protected paths). Update it in the
  same change when you change that policy.
- Pi Box (`bin/pi-box.sh`, `pi/box/`) is a separate Docker image with its own
  pinned packages; changing `pi/agent/settings.json` does not change it.

## Secrets

Identity and secrets live in untracked `~/*.local` files (see "Per-machine
layer" in the README). Never add them to the repo.
