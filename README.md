# dotfiles

Terminal-first dotfiles for a keyboard-driven workflow: shell, tmux, Neovim, git, agent tooling, and small CLI utilities.

See [what each tool is for](INSTALL.md#what-each-tool-is-for) for a quick map of the terminal stack.

## Layout

```text
.
├── .bashrc / .zshrc  shell entrypoints: bash for Omarchy, zsh elsewhere
├── .tmux.conf        plain tmux config, no framework
├── .gitconfig        git aliases, delta pager, local identity include
├── shell/            shared aliases, PATH setup, and shell helpers
├── nvim/             Neovim setup
├── pi/               pi coding-agent config, specs, and Pi Box Docker setup
├── claude/           Claude Code user instructions (CLAUDE.md)
├── .config/          app configs: kanata, lazygit, yazi, etc.
├── bin/              helper scripts and bootstrap scripts
└── legacy/           retired Vim/i3 configs kept for reference
```

More detail in the sub-READMEs: [nvim](nvim/README.md), [kanata](.config/kanata/README.md), [voxtype](.config/voxtype/README.md), [Omarchy One Dark theme](.config/omarchy/themes/one-dark/README.md), [legacy](legacy/README.md).

## Setup

For shell and app configs, use `make setup` on both new and existing machines. [Pi config](#pi-config) uses the separate `make setup-pi` target. `make setup` is idempotent — existing links and clones are detected and skipped, only what's missing gets applied — so the fresh-machine command and the routine update command are the same. Preview any run with `make setup-dry-run`, which lists only what would change (add `VERBOSE=1` to also list what is already in place); inspect current state with `make doctor`.

### New machine

```bash
git clone https://github.com/melvintl/dotfiles.git ~/myprojects/dotfiles
cd ~/myprojects/dotfiles

# 1. Install the CLI/tooling first. Pick one platform target after reading it.
make install-macos
# make install-debian
# make install-centos

# 2. Optional: check what's already there — useful if the machine had a
#    previous setup, or the distro ships its own default configs.
make doctor          # inspect current links/tools (VERBOSE=1 lists every check)
make setup-dry-run   # preview what setup would change

# 3. Then wire up the dotfiles.
make setup           # link configs and bootstrap shell deps
```

Tooling is documented in [INSTALL.md](INSTALL.md), including [what each tool is for](INSTALL.md#what-each-tool-is-for); read the underlying install script before running one.

### Existing machine: pulling changes merged elsewhere

After a PR lands on main (e.g. from another computer):

```bash
git pull
make setup
```

Configs are symlinked into the repo, so edits to already-linked files take effect on pull by themselves — just reload the app (`prefix+r` for tmux, restart nvim). `make setup` is for what pull can't do: a commit that added a *new* config link or dependency clone does nothing until setup applies it. Running it after every pull is safe; skipping it when nothing new was added is also fine.

One thing neither pull nor setup does: update the cloned dependencies themselves (`clone_once` is clone-if-missing). To update oh-my-zsh or a tmux plugin, `git pull` inside its clone.

### What `make setup` does

- backs up existing targets into `~/.dotfiles-backup/...`
- links configs into place
- links [agent skills](#agent-skills) if that repo is cloned next to this one
- writes `~/.dotfiles.env` with the actual clone path (`DOTFILES_DIR`)
- clones shell dependencies that `.zshrc` sources: oh-my-zsh, its two plugins, and base16-shell
- clones the tmux plugins `.tmux.conf` loads: extrakto (prefix+e) and tmux-floax (prefix+f) into `~/.tmux/plugins/`

It does **not** install CLI tools — that's the `make install-*` targets. For partial setup, `make setup-links` runs only the config links and `make setup-bootstrap` only the shell/tmux dependency clones; together they equal `make setup`.

If you only want a subset, manually symlink the pieces you care about instead. Common examples:

```bash
ln -s ~/myprojects/dotfiles/.zshrc     ~/.zshrc
ln -s ~/myprojects/dotfiles/.tmux.conf ~/.tmux.conf
ln -s ~/myprojects/dotfiles/nvim       ~/.config/nvim
```

### What `make doctor` checks

`make doctor` is read-only and advisory (warnings do not cause a nonzero exit).
It lists only what needs action: `warn` and `missing` lines. Checks that pass
(`ok`) and optional tools that are not installed (`skip`: voxtype, StyLua,
Terraform tooling) are counted per section, and the last line totals every
check. `make doctor VERBOSE=1` lists them all (an empty `VERBOSE`, `0`, `false`,
`no` and `off` mean quiet; any other value means verbose).

The agent-skills section is that repo's own report, so its problem rows, notes
and problem count are listed as it prints them (`not linked  pi  tldr`, not
`warn: ...`). Each problem row counts as a warning in the total, and so does a
report that did not finish: one whose last line is not its single closing count
(`N problem(s)`, optionally followed by `;` and more text), or that counts no
problems but exits non-zero.

It keeps the link, copied-config and agent-skills diagnostics, and reports:

- Neovim >= 0.12.0 and tree-sitter CLI >= 0.26.1, required by the
  [pinned nvim-treesitter](https://github.com/nvim-treesitter/nvim-treesitter/blob/9a168f6357ed21c3a636e1727bc7d382abc451b8/README.md#requirements).
- tmux >= 3.5 for `.tmux.conf`'s `extended-keys-format`
  ([introduced in 3.5](https://github.com/tmux/tmux/blob/3.5/CHANGES)), including
  letter-suffixed releases like `3.5a`.
- fzf >= 0.48.0 for native `.zshrc` integration. Older fzf is OK when
  `~/.fzf.zsh` exists (the legacy fallback); a missing fzf still needs installing.
- Optional StyLua's detected version for repo development, with no invented
  minimum (CI pins 2.4.0), plus presence checks for the remaining tools.

Versioned tools show their detected version, relevant minimum, status and a
remediation hint on warnings. Unknown/malformed output or failed version probes
warn without stopping the rest of the report. Comparisons use numeric version
cores, retaining suffixes in the display; Neovim nightly/dev builds are allowed
by the pinned plugin; other prereleases warn as unverified. These checks are
not full runtime compatibility tests: they do not load configs/plugins, source
legacy fzf bindings, check installation provenance, or build parsers.
Doctor checks the current `PATH`; run it from the shell you use day to day.
When changing config requirements or the plugin lock, recheck the minimums in
`bin/doctor_tools.sh` and its offline regression fixtures.

### Pi config

`make setup` does not apply the Pi coding-agent config. If you use Pi, run its separate setup target from the repo root:

```bash
make setup-pi-dry-run   # preview changes
make setup-pi           # apply Pi config
```

These targets wrap `bin/pi_setup.sh`, which links the shared config from `pi/agent/` into `~/.pi/agent/` (everything except skills, see [Agent skills](#agent-skills)), backing up conflicting files in `~/.pi/agent.backup-...`. It also runs `npm ci` for extensions with a `package-lock.json` (the bash sandbox, `srt-sandbox`), because `node_modules` is gitignored and Pi blocks the bash tool while the sandbox is enabled but missing its dependencies. On Linux it warns if the sandbox's system tools (`bwrap`, `socat`, `rg`) are missing. Re-run `make setup-pi` after pulling changes that add Pi config items, or change an extension's lockfile. It does not install Pi itself; see [INSTALL.md](INSTALL.md#ai-tools). Sandbox setup, policy and troubleshooting are in [pi/SANDBOX.md](pi/SANDBOX.md#setup-on-a-new-machine).

`pi/agent/APPEND_SYSTEM.md` adds personal defaults to Pi's system prompt. A trusted project's `.pi/APPEND_SYSTEM.md` replaces it rather than adding to it, so in such a project these defaults don't apply. Keep project conventions in `AGENTS.md`, and enforce restrictions in the permission extension or the sandbox, not in the prompt.

### Pi Box (optional)

[Pi Box](pi/box/README.md) runs Pi and its selected extensions in Docker for
unattended coding, without sharing host Pi credentials or configuration.
`make setup-pi` also links its launcher into `~/.local/bin/pi-box`.

```bash
pi-box --build       # first setup or after image/config changes
cd ~/myprojects/my-app
pi-box              # mount this project and open Pi
```

The image, pinned extensions, theme, and custom `/clear` live in `pi/box/`;
login, sessions, and personal settings persist in a separate Docker volume.
See its README for first login, workmux support, and isolation limitations.

### Claude Code config

`make setup` does not apply the Claude Code config either. Run its own target from the repo root:

```bash
make setup-claude-dry-run   # preview changes
make setup-claude           # link CLAUDE.md
```

These targets wrap `bin/claude_setup.sh`, which links `claude/CLAUDE.md` to `~/.claude/CLAUDE.md` (or `$CLAUDE_CONFIG_DIR/CLAUDE.md`), moving an existing file aside to `CLAUDE.md.backup-<timestamp>`. Only that file is shared: the rest of `~/.claude` (settings, history, caches, credentials, memory) stays per-machine.

The same file is used on every OS, so mark a rule that applies to one OS inline, for example "On macOS: …". Claude Code tells the model which platform it is on. If OS-specific rules grow beyond a few lines, move them to per-OS files and have setup link the right one to a fixed name that `CLAUDE.md` imports.

### Agent skills

Skills for Claude Code and Pi are not kept in this repo. They live in a separate `agent-skills` repo, which symlinks each skill into the agents it is for.

`make setup` looks for that repo at `$AGENT_SKILLS_DIR`, defaulting to an `agent-skills` directory next to this one. If it is there, setup runs its linker and `make doctor` includes its report. If it is not, setup prints a one-line note and carries on; it never clones it.

## Per-machine layer

Identity and secrets never go in this repo. Each config sources an untracked `~/*.local` file last:

- `~/.gitconfig.local` — name/email, signing key, `includeIf` for work dirs (template: `.gitconfig.local.example`)
- `~/.bashrc.local`, `~/.zshrc.local` — API keys, client PATHs

`quick_setup.sh` seeds them if missing; `.gitignore` keeps them out of every repo.

## Windows notes

- Use Windows Terminal with the `JetBrainsMono Nerd Font Mono` patched font.
- Theme: `One Half Dark`.
- Recent Windows Terminal + Ubuntu 24+ handles clipboard with no extra setup.

## Development checks

Run the non-destructive repo checks before pushing changes:

```bash
make check
```

Besides syntax, lint and format checks, it runs the setup integration tests (`bin/test_setup.sh`, also `make test-setup`): the real `make setup` and `make setup-dry-run` against a throwaway `HOME` with `git clone` stubbed, so they are offline and never touch your home directory. They cover fresh links, backups of existing configs, idempotent reruns, dry-run and broken symlinks; a link added to the setup manifest needs a matching `EXPECTED_LINKS` entry in the test.

The Python suite also runs offline doctor regression tests (`tests/test_doctor.py`,
also `make test-doctor`) with a controlled `PATH` and throwaway `HOME`. They cover
missing, old, minimum, newer, suffixed, malformed and failed version probes,
legacy fzf fallback, existing config diagnostics, and unchanged HOME contents/mtimes.

The same check runs in GitHub Actions, where it also runs ShellCheck, starts Neovim headless against `nvim/`, and runs `stylua --check`. Locally those need `shellcheck`, `nvim`, `stylua` and `RUN_NVIM_SMOKE=1`; the check only warns when an optional tool is missing.

A separate CI job runs the [Pi Visual smoke suite](pi/agent/extensions/pi-visual/README.md#visual-quality-loop) with Node.js 24 and explicitly configured Chrome, so unavailable browser checks fail rather than skip. The suite is not part of local `make check`.

Format the Neovim config with `make fmt` (settings in `.stylua.toml`).

When changing Neovim config, opt into the heavier startup test — everything `make check` does, plus booting Neovim headless against the repo config with plugins restored from `lazy-lock.json` (slow, needs network):

```bash
make check-smoke
```
