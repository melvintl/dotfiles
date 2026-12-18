#!/usr/bin/env bash
# Symlink pi coding-agent config from this repo into ~/.pi/agent.
#
# Skills are not handled here: they live in the agent-skills repo, which
# links itself into ~/.pi/agent/skills.
#
# Anything already at a destination that is not the correct symlink is moved
# into a timestamped backup directory before the link is created.
#
# pi-plan-mode.json is copied rather than linked: the extension opens its
# settings with O_NOFOLLOW and ignores a symlink. Re-run this script after
# editing it in the repo.
#
# Extensions with a package-lock.json (today only srt-sandbox) get their npm
# dependencies installed with `npm ci`, because node_modules is gitignored.
# Without them srt-sandbox fails to start and pi blocks the bash tool. The
# install is skipped when node_modules is already newer than the lockfile.
# On Linux the script also warns if the sandbox's system tools (bwrap, socat,
# rg) are missing. See pi/SANDBOX.md.
#
# Usage: bin/pi_setup.sh [-n|--dry-run]

set -euo pipefail

DOTFILES="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
SRC="$DOTFILES/pi/agent"
DEST="${PI_CODING_AGENT_DIR:-${PI_AGENT_DIR:-$HOME/.pi/agent}}"
BACKUP="$HOME/.pi/agent.backup-$(date +%Y%m%d-%H%M%S)"

LINK_ITEMS=(
  APPEND_SYSTEM.md
  settings.json
  models.json
  pi-lsp.json
  extensions
  prompts
  themes
)

COPY_ITEMS=(
  pi-plan-mode.json
)

dry_run=0
backed_up=0
case "${1:-}" in
  -n|--dry-run) dry_run=1 ;;
  "") ;;
  *) echo "usage: $0 [-n|--dry-run]" >&2; exit 2 ;;
esac

run() {
  if (( dry_run )); then
    echo "  would: $*"
  else
    "$@"
  fi
}

backup() {
  local path="$1"
  if (( ! backed_up )); then
    run mkdir -p "$BACKUP"
    backed_up=1
  fi
  run mv "$path" "$BACKUP/"
}

run mkdir -p "$DEST"

for item in "${LINK_ITEMS[@]}"; do
  src="$SRC/$item"
  dest="$DEST/$item"

  if [[ ! -e "$src" ]]; then
    echo "skip    $item (missing in dotfiles: $src)"
    continue
  fi

  if [[ -L "$dest" && "$(readlink "$dest")" == "$src" ]]; then
    echo "ok      $item"
    continue
  fi

  if [[ -e "$dest" || -L "$dest" ]]; then
    echo "backup  $item -> $BACKUP/"
    backup "$dest"
  fi

  echo "link    $item -> $src"
  run ln -s "$src" "$dest"
done

for item in "${COPY_ITEMS[@]}"; do
  src="$SRC/$item"
  dest="$DEST/$item"

  if [[ ! -f "$src" ]]; then
    echo "skip    $item (missing in dotfiles: $src)"
    continue
  fi

  if [[ -f "$dest" && ! -L "$dest" ]] && cmp -s "$src" "$dest"; then
    echo "ok      $item (copy)"
    continue
  fi

  if [[ -e "$dest" || -L "$dest" ]]; then
    echo "backup  $item -> $BACKUP/"
    backup "$dest"
  fi

  echo "copy    $item <- $src"
  run cp "$src" "$dest"
done

src="$DOTFILES/bin/pi-box.sh"
dest="$HOME/.local/bin/pi-box"
if [[ -L "$dest" && "$(readlink "$dest")" == "$src" ]]; then
  echo "ok      pi-box launcher"
else
  if [[ -e "$dest" || -L "$dest" ]]; then
    echo "backup  pi-box launcher -> $BACKUP/"
    backup "$dest"
  fi
  run mkdir -p "$HOME/.local/bin"
  echo "link    pi-box launcher -> $src"
  run ln -s "$src" "$dest"
fi

# Extension npm dependencies. node_modules is gitignored, so a fresh clone has
# none; npm writes node_modules/.package-lock.json on every install, which makes
# it a cheap "installed and up to date" marker.
for lock in "$SRC"/extensions/*/package-lock.json; do
  [[ -e "$lock" ]] || continue
  dir="$(dirname "$lock")"
  name="extensions/$(basename "$dir")"
  marker="$dir/node_modules/.package-lock.json"

  if [[ -f "$marker" && ! "$lock" -nt "$marker" ]]; then
    echo "ok      $name deps"
    continue
  fi
  if ! command -v npm >/dev/null 2>&1; then
    echo "warn    $name deps: npm not found; install Node.js, then re-run (pi blocks bash while srt-sandbox is enabled and missing its deps)"
    continue
  fi

  echo "npm ci  $name"
  if (( dry_run )); then
    echo "  would: (cd $dir && npm ci --no-audit --no-fund)"
  elif ! (cd "$dir" && npm ci --no-audit --no-fund); then
    echo "warn    $name deps: npm ci failed; run it by hand in $dir"
  fi
done

# srt-sandbox on Linux needs these on PATH; macOS uses the built-in sandbox-exec.
if [[ "$(uname -s)" == "Linux" ]]; then
  for tool in bwrap socat rg; do
    command -v "$tool" >/dev/null 2>&1 || echo "warn    $tool not found: srt-sandbox needs it on Linux (see pi/SANDBOX.md)"
  done
fi

if (( backed_up )); then
  echo
  echo "Previous files saved in: $BACKUP"
fi
