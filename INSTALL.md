# Install Checklist

Tools the configs in this repo expect on `PATH`. Copy the block for your platform — each section is one command (or one per package manager).

Scope: dev-environment tooling only. The retired i3 desktop config and its packages live under [legacy](legacy/README.md).

---

## macOS (Homebrew)

`bin/new_macos.sh` runs everything below except the Python linters and the Karabiner driver step. Safe to re-run; it upgrades the listed tools when they are outdated.

```bash
# Formulae
brew install \
  zsh tmux neovim \
  tree-sitter-cli \
  fzf ripgrep the_silver_searcher fd bat glow jq jless yazi tldr \
  direnv pipx zoxide \
  pgcli pspg \
  yamllint shellcheck \
  kanata \
  lazygit git-delta gh hunk difftastic \
  visidata

# NB: `tree-sitter-cli` is the binary nvim-treesitter (main branch) shells out
# to when building parsers. The similarly named `tree-sitter` formula is the C
# library only — installing it does NOT put a `tree-sitter` command on PATH,
# and without the CLI every Neovim startup re-downloads all parsers and fails
# to compile them ("ENOENT: 'tree-sitter'").

# fzf keybindings/completion: .zshrc uses `fzf --zsh` (fzf 0.48+), so brew's
# fzf needs no extra install step.

# workmux — git-worktree + tmux orchestration for parallel agents
# (tapped formula; the `.tmux.conf` prefix+a dashboard popup expects it
# on PATH)
brew install raine/workmux/workmux

# Terraform + language server from HashiCorp's tap (homebrew-core's
# `terraform` is frozen at 1.5.7, the last MPL release); tflint is in core.
brew install hashicorp/tap/terraform hashicorp/tap/terraform-ls tflint

# Casks (fonts + kanata driver)
brew install --cask \
  font-jetbrains-mono-nerd-font \
  font-fontawesome \
  karabiner-elements

# Activate the Karabiner virtual HID driver kanata needs (one-time):
/Applications/.Karabiner-VirtualHIDDevice-Manager.app/Contents/MacOS/Karabiner-VirtualHIDDevice-Manager activate
# Then approve in System Settings → General → Login Items & Extensions → Driver Extensions.
# See .config/kanata/README.md for the full procedure.
```

---

## Debian / Ubuntu (apt)

```bash
sudo apt update && sudo apt install -y \
  zsh tmux neovim \
  fzf ripgrep silversearcher-ag fd-find bat jq tldr \
  direnv pipx zoxide \
  pgcli pspg \
  yamllint shellcheck \
  lazygit git-delta gh \
  visidata \
  git curl wget openssh-server build-essential
```

Notes:
- apt `neovim` is usually older than the 0.12+ this nvim config needs (see `nvim/README.md`); use the [official release](https://github.com/neovim/neovim/releases) if so.
- apt `fzf` doesn't create the `~/.fzf.zsh` that `.zshrc` sources — clone upstream and run its installer instead: `git clone --depth 1 https://github.com/junegunn/fzf.git ~/.fzf && ~/.fzf/install --key-bindings --completion --no-update-rc`.
- `fd-find` installs the binary as `fdfind`; alias it: `ln -s $(which fdfind) ~/.local/bin/fd`.
- `bat` installs as `batcat` on older Ubuntu; same trick: `ln -s $(which batcat) ~/.local/bin/bat`.
- `lazygit`, `git-delta`, `gh` require recent Ubuntu (24.04+) or their respective PPAs; fall back to the GitHub releases on older distros.
- `zoxide` shell integration is already wired up in `.zshrc` and only kicks in once the binary is on `PATH`.
- `jless` isn't packaged on apt — install via `cargo install jless` or grab a binary from <https://github.com/PaulJuliusMartinez/jless/releases>.
- `yazi` lands in apt only on Ubuntu 24.04+; on older releases use `cargo install --locked yazi-fm yazi-cli` or the GitHub releases.
- `glow` isn't packaged on apt — install via Homebrew on Linux (`brew install glow`), `mise use -g glow`, or the GitHub releases.
- `hunk` isn't packaged on apt: `curl -fsSL https://hunk.dev/install.sh | sh` (standalone binary in `~/.hunk`) or `mise use -g hunk`.
- `difftastic` (`difft`, behind the `git dft` alias) isn't packaged on apt — install via `cargo install --locked difftastic`.
- Kanata isn't packaged on apt; grab the latest release binary from <https://github.com/jtroo/kanata/releases> if you want it on Linux.
- `tree-sitter` CLI >= 0.26.1 (needed by the pinned nvim-treesitter to build parsers): use `cargo install tree-sitter-cli` if apt has no sufficiently new package. Upstream explicitly excludes npm installs; see [requirements](nvim/README.md#other-binaries-that-are-required).
- Terraform isn't in Debian/Ubuntu's repos. Either add [HashiCorp's apt repo](https://developer.hashicorp.com/terraform/install#linux) (`sudo apt install terraform terraform-ls`) or use mise (see [Terraform](#terraform)). `tflint`: `mise use -g tflint` or its [install script](https://github.com/terraform-linters/tflint#installation).
- `workmux` isn't packaged on apt — install via `curl -fsSL https://raw.githubusercontent.com/raine/workmux/main/scripts/install.sh | bash`, `cargo install workmux`, or Homebrew on Linux (`brew install raine/workmux/workmux`).

---

## Arch Linux (pacman + AUR)

Omarchy and other Arch boxes. Most Neovim language servers and linters are in the
official repos here, so prefer pacman over `npm -g` / `pipx` on this platform.

```bash
# Base dev tooling (official repos)
sudo pacman -S --needed \
  zsh tmux neovim \
  tree-sitter-cli \
  fzf ripgrep the_silver_searcher fd bat glow jq jless yazi tldr \
  direnv python-pipx zoxide \
  pgcli \
  yamllint shellcheck \
  lazygit git-delta github-cli difftastic \
  visidata \
  git curl wget openssh base-devel

# Language servers + linters/formatters for Neovim (official repos)
sudo pacman -S --needed \
  jedi-language-server typescript-language-server pyright rust-analyzer lua-language-server \
  ruff python-pylint python-flake8 mypy python-black \
  prettier eslint \
  python-debugpy

# AUR (via yay, shipped with Omarchy)
yay -S pspg leaf-markdown-viewer
# kanata is AUR too, if you want it on Linux: yay -S kanata
```

Notes:
- `hunk` ships with Omarchy through mise. On other Arch boxes: `mise use -g hunk` or `curl -fsSL https://hunk.dev/install.sh | sh`.
- `reorder-python-imports` (an ALE Python fixer) isn't packaged: `pipx install reorder-python-imports`.
- `rust-analyzer` from pacman is standalone and needs no rustup. If you install the
  Rust toolchain via `rustup` instead, use `rustup component add rust-analyzer` and
  skip the pacman package to avoid two copies on `PATH`.
- `workmux` isn't in the official repos — install via `mise use -g cargo:raine/workmux` (fits Omarchy) or `cargo install workmux`.
- Terraform: `terraform` and `tflint` are in extra; `terraform-ls` is in the AUR. Alternatively, use mise for all three (see [Terraform](#terraform)).
- Skip the npm-globals section below on Arch unless a tool is missing from the repos —
  and note that if `node` comes from a version manager (mise, nvm, asdf), `npm -g`
  binaries live inside that runtime's directory and disappear when you change versions.

---

## npm globals (language servers + JS tooling for Neovim)

Assumes `node`/`npm` on `PATH` — none of the platform lists above install it.
Use mise (`mise use -g node@lts`, ships with Omarchy) or nvm.

```bash
npm install -g \
  pyright \
  typescript typescript-language-server \
  prettier eslint
```

---

## pipx / pip (Python tooling for Neovim + CLI)

```bash
# pipx for tools you invoke as commands
pipx install ruff
pipx install pylint
pipx install flake8
pipx install mypy
pipx install black
pipx install reorder-python-imports
pipx install jedi-language-server

# pip (inside a venv / project) for libraries Neovim's DAP and pytest hooks load
pip install debugpy pytest pytest-picked pytest-testmon
```

---

## Rust (rust-analyzer LSP)

```bash
# If rustup is already installed:
rustup component add rust-analyzer

# Otherwise, install rustup first:
# curl --proto '=https' --tlsv1.2 -sSf https://sh.rustup.rs | sh
```

---

## Terraform

`terraform` (also used by the `terraform fmt` fix-on-save in Neovim and by
`terraform-ls`), `terraform-ls` (Neovim LSP) and `tflint` (optional ALE linter).
mise works the same on every platform and is how Omarchy gets them:

```bash
mise use -g terraform terraform-ls tflint
```

Platform packages instead: macOS is covered by `bin/new_macos.sh`; Debian/RHEL
can use HashiCorp's apt/rpm repos — see the notes in each section above. Shell
completion for `terraform` is wired up in `.bashrc`/`.zshrc` and activates once
the binary is on `PATH`; don't run `terraform -install-autocomplete`, which
appends a hard-coded binary path to the rc file.

---

## Leaf Markdown viewer

On Arch/Omarchy, Leaf is included in the AUR command above. Install it on its own with:

```bash
yay -S --needed leaf-markdown-viewer
```

On other Linux/macOS machines, use the [upstream installer](https://leaf.rivolink.mg/docs/installation/):

```bash
curl -fsSL https://leaf.rivolink.mg/install.sh | sh
```

Then run `make setup` (or `make setup-links`) to link
`.config/leaf/config.toml` and `one-dark.toml` into `~/.config/leaf/`.
`make doctor` reports both links and whether `leaf` is on `PATH`.
Setup does not install the binary; history remains machine-local.

Open a document with `leaf README.md`. The custom One Dark palette covers the
UI and Markdown; fenced code uses Leaf's built-in syntax colors. Press **Ctrl+E**
to open Neovim at the source line corresponding to the viewport middle and
centre it. `shell/common.sh` also sets Neovim as `EDITOR`, `VISUAL`, and `SUDO_EDITOR`.

---

## Manual / one-off

- **oh-my-zsh, zsh-autosuggestions, zsh-syntax-highlighting, base16-shell**:
  cloned by `bin/quick_setup.sh` when zsh is present (shallow clones into
  `~/.oh-my-zsh`, `~/.oh-my-zsh/custom/plugins/`, `~/.config/base16-shell`).
  Re-run the script to add them on an existing machine.
- **bun** (optional JS runtime): `curl -fsSL https://bun.sh/install | bash` — `shell/common.sh` puts `~/.bun/bin` on `PATH` and `.zshrc` loads its completions when present.

---

## AI tools

CLIs for AI coding workflows. Install whichever you use.

```bash
# Claude Code — Anthropic's CLI coding agent
curl -fsSL https://claude.ai/install.sh | bash        # macOS / Linux / WSL (auto-updates)

# ollama — local LLM runtime
brew install ollama                              # macOS
# curl -fsSL https://ollama.com/install.sh | sh  # Linux

# Pi — minimal terminal coding harness (pi.dev)
curl -fsSL https://pi.dev/install.sh | sh
```

---

## What each tool is for

| Category | Tools |
| --- | --- |
| Shell | `zsh`, `oh-my-zsh` (theme `robbyrussell`, plugins `git`, `git-extras`), `base16-shell`, `direnv`, `tmux`, `extrakto` (tmux prefix+e: fzf over pane text), `tmux-floax` (tmux prefix+f: persistent floating shell), `zoxide`, `pipx` |
| Editors | `neovim`, `tree-sitter-cli` (parser builds for nvim-treesitter) |
| Search / files | `fzf`, `ripgrep`, `the_silver_searcher` (`ag`), `fd`, `bat`, `glow`, `leaf` (Markdown viewer with line-aware Neovim editing), `jq`, `jless`, `yazi`, `tldr`, `visidata` |
| Neovim LSPs | `jedi-language-server`, `pyright`, `typescript-language-server`, `rust-analyzer`, `terraform-ls` |
| Neovim linters / formatters (via ALE) | `ruff`, `pylint`, `flake8`, `mypy`, `black`, `reorder-python-imports`, `prettier`, `eslint` |
| Neovim debug / test | `debugpy`, `pytest`, `pytest-picked`, `pytest-testmon` |
| Git tooling | `lazygit`, `git-delta`, `gh`, `difftastic` (`difft`, syntax-aware diffs via `git dft`), `hunk` (diff review of agent changes), `workmux` (git-worktree + tmux orchestration for parallel agents; tmux prefix+a dashboard) |
| AI | `claude`, `ollama`, `pi` |
| JS runtime | `node` (via mise/nvm; npm globals need it), `bun` (optional) |
| Infrastructure | `terraform`, `tflint` (optional Terraform linter via ALE) |
| Database | `pgcli`, `pspg` |
| Lint | `yamllint`, `shellcheck` |
| Keyboard | `kanata` (+ Karabiner driver on macOS) |
| Fonts | JetBrainsMono Nerd Font (Mono), FontAwesome |
