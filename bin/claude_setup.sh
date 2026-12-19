#!/usr/bin/env bash
# Symlink the Claude Code user instructions from this repo into ~/.claude.
#
# Only CLAUDE.md is linked. The rest of ~/.claude (settings, history, caches,
# credentials, per-project memory) is per-machine and stays out of the repo.
# Skills are not handled here: they live in the agent-skills repo.
#
# A file already at the destination that is not the correct symlink is moved
# to CLAUDE.md.backup-<timestamp> next to it before the link is created.
#
# Usage: bin/claude_setup.sh [-n|--dry-run]

set -euo pipefail

DOTFILES="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
SRC="$DOTFILES/claude/CLAUDE.md"
DEST_DIR="${CLAUDE_CONFIG_DIR:-$HOME/.claude}"
DEST="$DEST_DIR/CLAUDE.md"
BACKUP="$DEST.backup-$(date +%Y%m%d-%H%M%S)"

dry_run=0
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

if [[ ! -e "$SRC" ]]; then
  echo "missing $SRC" >&2
  exit 1
fi

if [[ -L "$DEST" && "$(readlink "$DEST")" == "$SRC" ]]; then
  echo "ok      CLAUDE.md"
  exit 0
fi

run mkdir -p "$DEST_DIR"
if [[ -e "$DEST" || -L "$DEST" ]]; then
  echo "backup  CLAUDE.md -> $BACKUP"
  run mv "$DEST" "$BACKUP"
fi
echo "link    CLAUDE.md -> $SRC"
run ln -s "$SRC" "$DEST"
