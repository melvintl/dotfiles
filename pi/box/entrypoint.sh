#!/usr/bin/env bash
set -euo pipefail

# Direct CLI runs need neither Pi initialization nor provider authentication.
if [[ "${1:-}" == --exec ]]; then
  shift
  if [[ $# == 0 ]]; then
    echo 'pi-box: --exec requires a command.' >&2
    exit 2
  fi
  exec "$@"
fi

# Containers share this home; serialize migration without a stale lock on crash.
mkdir -p "$HOME/.pi/agent"
flock --exclusive "$HOME/.pi/agent/.pi-box-init.lock" node /opt/pi-box/init.mjs
exec pi "$@"
