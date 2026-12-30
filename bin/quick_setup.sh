#!/usr/bin/env bash
# mkdir -p ~/myprojects
# cd myprojects
# git clone https://github.com/melvintl/dotfiles.git
# bash dotfiles/bin/quick_setup.sh

set -euo pipefail
DOTFILES="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$DOTFILES"

MODE="setup"
DRY_RUN=0
# Paths already in place are counted, not listed, unless VERBOSE=1 or -v.
VERBOSE="${VERBOSE:-0}"
SKIPPED=0
CHANGED=0
BACKUP_DIR="${BACKUP_DIR:-$HOME/.dotfiles-backup/$(date +%Y%m%d-%H%M%S)}"

usage() {
  cat <<'EOF'
Usage: bin/quick_setup.sh [--dry-run] [-v] [--doctor|--links-only|--bootstrap-only]

Modes:
  setup             Link configs and clone shell/tmux deps (default)
  --links-only      Link/copy configs only; skip dependency clones
  --bootstrap-only  Clone shell/tmux deps only (existing clones are left
                    untouched, never updated); skip config links/copies
  --doctor          Report link/tool status without changing anything; lists
                    only what needs action, with counts for the rest

Options:
  --dry-run         Print changes that would be made without writing
  -v, --verbose     Also list paths that are already in place, and in doctor
                    every check (or VERBOSE=1; empty, 0, false, no and off
                    mean quiet, any other value verbose)
  -h, --help        Show this help
EOF
}

while (($#)); do
  case "$1" in
    --dry-run) DRY_RUN=1 ;;
    -v|--verbose) VERBOSE=1 ;;
    --doctor) MODE="doctor" ;;
    --links-only) MODE="links" ;;
    --bootstrap-only) MODE="bootstrap" ;;
    -h|--help) usage; exit 0 ;;
    *) echo "unknown option: $1" >&2; usage >&2; exit 2 ;;
  esac
  shift
done

# VERBOSE comes from the environment, so it can hold anything, and `((VERBOSE))`
# on a word such as `true` is an unbound variable under `set -u`. Make it
# exactly 0 or 1 once, for every mode.
case "$VERBOSE" in
  "" | 0 | [Ff][Aa][Ll][Ss][Ee] | [Nn][Oo] | [Oo][Ff][Ff]) VERBOSE=0 ;;
  *) VERBOSE=1 ;;
esac

log() { printf '>> %s\n' "$*"; }

# A path with $HOME shown as ~.
tilde() {
  case "$1" in
    "$HOME" | "$HOME"/*) printf '~%s' "${1#"$HOME"}" ;;
    *) printf '%s' "$1" ;;
  esac
}

# A path relative to the repo when it is in it, else as tilde shows it.
short() {
  case "$1" in
    "$DOTFILES"/*) printf '%s' "${1#"$DOTFILES"/}" ;;
    *) tilde "$1" ;;
  esac
}

# Something already in place: counted, and listed only when verbose.
skip() {
  SKIPPED=$((SKIPPED + 1))
  if ((VERBOSE)); then
    log "$*"
  fi
}

changed() { CHANGED=$((CHANGED + 1)); }

summary() {
  local verb="changed"
  if ((DRY_RUN)); then
    verb="would change"
  fi
  local hint=""
  if ((SKIPPED && !VERBOSE)); then
    hint=" (-v lists them)"
  fi
  log "$SKIPPED already in place$hint, $CHANGED $verb"
}

run() {
  if ((DRY_RUN)); then
    local arg
    printf 'dry-run:'
    for arg in "$@"; do
      case "$arg" in
        "$HOME"/*) printf ' ~/%q' "${arg#"$HOME"/}" ;;
        *) printf ' %q' "$arg" ;;
      esac
    done
    printf '\n'
  else
    "$@"
  fi
}

mkdir_p() {
  if [[ -d "$1" ]]; then
    return 0
  fi
  run mkdir -p "$1"
}

backup_path() {
  local target="$1"

  if [[ ! -e "$target" && ! -L "$target" ]]; then
    return 0
  fi

  local relative="${target#"$HOME"/}"
  local backup="$BACKUP_DIR/$relative"
  mkdir_p "$(dirname "$backup")"

  run mv "$target" "$backup"
  if ((!DRY_RUN)); then
    log "Backed up $(tilde "$target") to $(tilde "$backup")"
  fi
}

link_file() {
  local source="$1"
  local target="$2"

  if [[ -L "$target" && "$(readlink "$target")" == "$source" ]]; then
    skip "$(tilde "$target") already links to $(short "$source")"
    return 0
  fi

  changed
  backup_path "$target"
  run ln -s "$source" "$target"
  if ((!DRY_RUN)); then
    log "Linked $(tilde "$target") -> $(short "$source")"
  fi
}

copy_file() {
  local source="$1"
  local target="$2"

  # ! -L: a symlink whose content matches is still not the independent copy we want
  if [[ -f "$target" && ! -L "$target" ]] && cmp -s "$source" "$target"; then
    skip "$(tilde "$target") already matches $(short "$source")"
    return 0
  fi

  changed
  backup_path "$target"
  run cp "$source" "$target"
  if ((!DRY_RUN)); then
    log "Copied $(short "$source") to $(tilde "$target")"
  fi
}

# remove_file <target> <why>: one line either way, saying why it goes.
remove_file() {
  local target="$1" why="$2"
  changed
  if ((DRY_RUN)); then
    printf 'dry-run: rm %s  # %s\n' "$(tilde "$target")" "$why"
  else
    rm "$target"
    log "Removed $(tilde "$target") ($why)"
  fi
}

write_file() {
  local target="$1"
  local content="$2"

  # cmp, not "$(<file)": command substitution strips the trailing newline, so
  # content ending in one would never compare equal.
  # ! -L: a symlink whose content matches is still not the independent file we want
  if [[ -f "$target" && ! -L "$target" ]] && printf '%s' "$content" | cmp -s - "$target"; then
    skip "$(tilde "$target") already up to date"
    return 0
  fi

  changed
  backup_path "$target"
  if ((DRY_RUN)); then
    printf 'dry-run: write %s\n' "$(tilde "$target")"
  else
    printf '%s' "$content" > "$target"
    log "Wrote $(tilde "$target")"
  fi
}

create_dotfiles_env() {
  local quoted_dotfiles
  printf -v quoted_dotfiles '%q' "$DOTFILES"
  write_file "$HOME/.dotfiles.env" "export DOTFILES_DIR=$quoted_dotfiles
"
}

clone_once() {
  local repo="$1" dest="$2"

  if [[ -d "$dest" ]]; then
    skip "$(tilde "$dest") already present"
  else
    changed
    run git clone --quiet --depth 1 "$repo" "$dest"
    if ((!DRY_RUN)); then
      log "Cloned $repo -> $(tilde "$dest")"
    fi
  fi
}

# Single source of truth for unconditional config links/copies; setup and
# doctor both iterate this. Format: kind|source (repo-relative)|target
# ($HOME-relative). Conditional entries (tmux, zsh) stay in code below.
MANIFEST=(
  'link|.bashrc|.bashrc'
  'link|.gitconfig|.gitconfig'
  'link|.gitignore|.gitignore'
  'link|nvim|.config/nvim'
  # Keyboard remap and Omarchy theme configs
  'link|.config/kanata|.config/kanata'
  'link|.config/omarchy/themes/one-dark|.config/omarchy/themes/one-dark'
  # Link the file, not the directory: hunk keeps per-machine state.json next to its config
  'link|.config/lazygit/config.yml|.config/lazygit/config.yml'
  'link|.config/hunk/config.toml|.config/hunk/config.toml'
  # workmux global defaults; per-project .workmux.yaml files override them
  'link|.config/workmux/config.yaml|.config/workmux/config.yaml'
  'link|.config/glow/glow.yml|.config/glow/glow.yml'
  # Leaf history stays machine-local; link only the config and theme.
  'link|.config/leaf/config.toml|.config/leaf/config.toml'
  'link|.config/leaf/one-dark.toml|.config/leaf/one-dark.toml'
  # ripgrep defaults; shell/common.sh points RIPGREP_CONFIG_PATH here.
  'link|.config/ripgrep/config|.config/ripgrep/config'
  # Link the files, not the directory: `ya pkg` installs flavors/ and plugins/
  # next to them per machine.
  'link|.config/yazi/yazi.toml|.config/yazi/yazi.toml'
  'link|.config/yazi/theme.toml|.config/yazi/theme.toml'
  'link|.config/yazi/package.toml|.config/yazi/package.toml'
  'copy|.config/yamllint/config|.config/yamllint/config'
  'copy|.config/pgcli/config|.config/pgcli/config'
)

apply_manifest() {
  local mode="$1" only_kind="${2:-}" entry kind source target
  for entry in "${MANIFEST[@]}"; do
    IFS='|' read -r kind source target <<<"$entry"
    [[ -n "$only_kind" && "$kind" != "$only_kind" ]] && continue
    source="$DOTFILES/$source"
    target="$HOME/$target"
    if [[ "$mode" == "doctor" ]]; then
      case "$kind" in
        link) link_status "$source" "$target" ;;
        copy) file_status "$source" "$target" ;;
      esac
    else
      mkdir_p "$(dirname "$target")"
      case "$kind" in
        link) link_file "$source" "$target" ;;
        copy) copy_file "$source" "$target" ;;
      esac
    fi
  done
}

# Doctor findings. `ok` (in place) and `skip` (an optional tool that is not
# installed) are counted, and listed only when verbose; `warn` and `missing`
# need action and are always listed.
DOC_OK=0
DOC_WARN=0
DOC_MISSING=0
DOC_SKIP=0
SECTION_OK=0
SECTION_SKIP=0
SECTION_OPEN=0

report() {
  local status="$1"
  shift
  case "$status" in
    ok) DOC_OK=$((DOC_OK + 1)) SECTION_OK=$((SECTION_OK + 1)) ;;
    skip) DOC_SKIP=$((DOC_SKIP + 1)) SECTION_SKIP=$((SECTION_SKIP + 1)) ;;
    warn) DOC_WARN=$((DOC_WARN + 1)) ;;
    missing) DOC_MISSING=$((DOC_MISSING + 1)) ;;
  esac
  if ((VERBOSE)) || [[ "$status" == warn || "$status" == missing ]]; then
    printf '%s: %s\n' "$status" "$*"
  fi
}

# Close the open section with a tally of the lines it did not list.
section_end() {
  local tally=""
  if ((SECTION_OPEN && !VERBOSE)); then
    if ((SECTION_OK)); then
      tally="$SECTION_OK ok"
    fi
    if ((SECTION_SKIP)); then
      tally="${tally:+$tally, }$SECTION_SKIP optional not installed"
    fi
    if [[ -n "$tally" ]]; then
      printf '    %s\n' "$tally"
    fi
  fi
  SECTION_OPEN=0
  SECTION_OK=0
  SECTION_SKIP=0
}

section() {
  section_end
  echo "==> $1"
  SECTION_OPEN=1
}

doctor_summary() {
  section_end
  printf 'doctor: %d ok, %d warn, %d missing, %d optional not installed' \
    "$DOC_OK" "$DOC_WARN" "$DOC_MISSING" "$DOC_SKIP"
  if ((!VERBOSE && DOC_OK + DOC_SKIP)); then
    printf ' (make doctor VERBOSE=1 lists them all)'
  fi
  printf '\n'
}

link_status() {
  local source="$1" target="$2"

  if [[ -L "$target" && "$(readlink "$target")" == "$source" ]]; then
    report ok "$target -> $source"
  elif [[ -e "$target" || -L "$target" ]]; then
    report warn "$target exists but does not link to $source"
  else
    report missing "$target -> $source"
  fi
}

file_status() {
  local source="$1" target="$2"

  if [[ -f "$target" && ! -L "$target" ]] && cmp -s "$source" "$target"; then
    report ok "$target matches $source"
  elif [[ -e "$target" || -L "$target" ]]; then
    report warn "$target exists but differs from $source"
  else
    report missing "$target copy of $source"
  fi
}

# The agent-skills repo prints its own report: one row per skill ("ok <agent>
# <skill>" or a problem status), continuation lines indented with a space or a
# tab and "note:" lines that are passed through uncounted, then a footer: a
# whole line "<n> problem(s)", optionally followed by ";" and more text. Fold it
# into the same counts. Its problem rows keep their own format, so they are
# listed as printed rather than as "warn:" lines.
# The report finished only if the footer is its last non-blank line and appears
# once, and a footer of no problems comes with exit status 0 (the linker exits
# 1 when it counted problems, 0 otherwise). Anything else is itself a warning:
# a row that merely looks like a footer must not hide a linker that failed.
agent_skills_status() {
  local output line code=0 footers=0 footer_last=0 footer_zero=0 finished=0
  local footer_re='^([0-9]+) problem\(s\)(;.*)?$'
  local tab=$'\t'
  output=$(bash "$AGENT_SKILLS/bin/link.sh" --doctor) || code=$?
  while IFS= read -r line; do
    line=${line%$'\r'}
    if [[ "$line" =~ ^[[:space:]]*$ ]]; then
      continue
    fi
    if [[ "$line" =~ $footer_re ]]; then
      footers=$((footers + 1))
      footer_last=1
      footer_zero=0
      if [[ "${BASH_REMATCH[1]}" =~ ^0+$ ]]; then
        footer_zero=1
      fi
      if ((VERBOSE || !footer_zero)); then
        printf '%s\n' "$line"
      fi
      continue
    fi
    footer_last=0
    case "$line" in
      ok\ *)
        DOC_OK=$((DOC_OK + 1)) SECTION_OK=$((SECTION_OK + 1))
        if ((VERBOSE)); then
          printf '%s\n' "$line"
        fi
        ;;
      note:* | " "* | "$tab"*) printf '%s\n' "$line" ;;
      *)
        DOC_WARN=$((DOC_WARN + 1))
        printf '%s\n' "$line"
        ;;
    esac
  done <<<"$output"
  if ((footers == 1 && footer_last)) && ! ((footer_zero && code)); then
    finished=1
  fi
  if ((!finished)); then
    report warn "agent-skills report did not finish (exit $code); run 'make doctor' in $AGENT_SKILLS"
  fi
}

# The ~ in these messages is display text, not a path to expand.
# shellcheck disable=SC2088
doctor() {
  section "dotfiles repo"
  report ok "DOTFILES=$DOTFILES"
  if [[ -r "$HOME/.dotfiles.env" ]]; then
    report ok '~/.dotfiles.env exists'
  else
    report missing '~/.dotfiles.env (created by setup; exports DOTFILES_DIR)'
  fi

  section "links"
  apply_manifest doctor link
  if [[ -e "$HOME/.config/tmux/tmux.conf" ]]; then
    report warn '~/.config/tmux/tmux.conf exists; setup leaves ~/.tmux.conf alone'
  else
    link_status "$DOTFILES/.tmux.conf" "$HOME/.tmux.conf"
  fi
  if command -v zsh >/dev/null; then
    link_status "$DOTFILES/.zshrc" "$HOME/.zshrc"
  else
    report warn 'zsh not found; setup skips ~/.zshrc'
  fi
  if command -v voxtype >/dev/null; then
    link_status "$DOTFILES/.config/voxtype/config.toml" "$HOME/.config/voxtype/config.toml"
  else
    report skip 'voxtype not found (optional); setup skips ~/.config/voxtype/config.toml'
  fi

  section "copied configs"
  apply_manifest doctor copy

  section "agent skills"
  if [[ -f "$AGENT_SKILLS/bin/link.sh" ]]; then
    agent_skills_status
  else
    report warn "no agent-skills repo at $AGENT_SKILLS; agent skills are not linked"
  fi

  section "tools"
  # shellcheck source=bin/doctor_tools.sh
  source "$DOTFILES/bin/doctor_tools.sh"
  doctor_tools
  doctor_summary
}

link_configs() {
  create_dotfiles_env

  apply_manifest apply

  # ~/.tmux.conf takes precedence over ~/.config/tmux/tmux.conf, so don't shadow
  # a config another tool owns (Omarchy ships one there)
  if [[ -e "$HOME/.config/tmux/tmux.conf" ]]; then
    log "$HOME/.config/tmux/tmux.conf exists; leaving tmux config alone"
  else
    link_file "$DOTFILES/.tmux.conf" "$HOME/.tmux.conf"
  fi
  # .vimrc moved to legacy/; drop the symlink earlier runs created so Vim does
  # not start with a dangling rc
  if [[ -L "$HOME/.vimrc" && "$(readlink "$HOME/.vimrc")" == "$DOTFILES/.vimrc" ]]; then
    remove_file "$HOME/.vimrc" "stale link; config now lives in legacy/vimrc"
  fi
  # tmux-session was retired; remove only symlinks owned by this repo.
  local retired_link
  for retired_link in "$HOME/.local/bin/tmux-session" "$HOME/.tmux-session"; do
    if [[ -L "$retired_link" && "$(readlink "$retired_link")" == "$DOTFILES/bin/tmux-session" ]]; then
      remove_file "$retired_link" "retired tmux-session link"
    fi
  done

  # zsh is the Mac shell; only link it where zsh exists
  if command -v zsh >/dev/null; then
    link_file "$DOTFILES/.zshrc" "$HOME/.zshrc"
  fi

  # Voice dictation is Linux-only; only link where voxtype is installed
  if command -v voxtype >/dev/null; then
    mkdir_p "$HOME/.config/voxtype"
    link_file "$DOTFILES/.config/voxtype/config.toml" "$HOME/.config/voxtype/config.toml"
  fi

  # Per-machine layer: identity + secrets live in ~/*.local, never in the repo.
  if [[ ! -f "$HOME/.gitconfig.local" ]]; then
    copy_file "$DOTFILES/.gitconfig.local.example" "$HOME/.gitconfig.local"
    if ((!DRY_RUN)); then
      log "Created ~/.gitconfig.local — edit it and set your name/email before committing anything."
    fi
  fi
  for rc in "$HOME/.bashrc.local" "$HOME/.zshrc.local"; do
    if [[ ! -f "$rc" ]]; then
      write_file "$rc" '# Machine-local shell config: API keys, client PATHs, proxies. Not tracked.
'
      run chmod 600 "$rc"
    fi
  done

  link_agent_skills
}

# Agent skills live in their own repo, which links itself into each agent.
# It is used when present and never cloned from here.
AGENT_SKILLS="${AGENT_SKILLS_DIR:-$(dirname "$DOTFILES")/agent-skills}"

link_agent_skills() {
  # The whiteboard skill moved to the agent-skills repo; drop the symlink
  # earlier runs created so its linker is not blocked by a dangling one
  if [[ -L "$HOME/.claude/skills/whiteboard" && "$(readlink "$HOME/.claude/skills/whiteboard")" == "$DOTFILES/pi/agent/skills/whiteboard" ]]; then
    remove_file "$HOME/.claude/skills/whiteboard" "stale link; skill now lives in agent-skills"
  fi

  if [[ ! -f "$AGENT_SKILLS/bin/link.sh" ]]; then
    log "No agent-skills repo at $AGENT_SKILLS; skipping agent skills (clone it there or set AGENT_SKILLS_DIR)"
    return 0
  fi

  local args=()
  if ((DRY_RUN)); then
    args=(--dry-run)
  fi
  bash "$AGENT_SKILLS/bin/link.sh" ${args[@]+"${args[@]}"} \
    || log "agent-skills reported problems; run 'make doctor' in $AGENT_SKILLS"
}

bootstrap_shell_deps() {
  if command -v zsh >/dev/null; then
    # What .zshrc sources. Shallow clones, skipped when already present; the
    # oh-my-zsh installer is avoided because it rewrites ~/.zshrc and runs chsh.
    clone_once https://github.com/ohmyzsh/ohmyzsh.git "$HOME/.oh-my-zsh"
    clone_once https://github.com/zsh-users/zsh-autosuggestions \
      "$HOME/.oh-my-zsh/custom/plugins/zsh-autosuggestions"
    clone_once https://github.com/zsh-users/zsh-syntax-highlighting \
      "$HOME/.oh-my-zsh/custom/plugins/zsh-syntax-highlighting"
    clone_once https://github.com/chriskempson/base16-shell.git "$HOME/.config/base16-shell"
  else
    log "zsh not found; skipping zsh dependency bootstrap"
  fi

  # tmux plugins that .tmux.conf loads with run-shell (no plugin manager).
  clone_once https://github.com/laktak/extrakto "$HOME/.tmux/plugins/extrakto"
  clone_once https://github.com/omerxx/tmux-floax "$HOME/.tmux/plugins/tmux-floax"
}

case "$MODE" in
  setup)
    link_configs
    bootstrap_shell_deps
    summary
    ;;
  links)
    link_configs
    summary
    ;;
  bootstrap)
    bootstrap_shell_deps
    summary
    ;;
  doctor)
    doctor
    ;;
  *)
    echo "internal error: unknown mode $MODE" >&2
    exit 2
    ;;
esac
