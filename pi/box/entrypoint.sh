#!/usr/bin/env bash
set -euo pipefail

# Containers share this home; serialize migration without a stale lock on crash.
mkdir -p "$HOME/.pi/agent"
flock --exclusive "$HOME/.pi/agent/.pi-box-init.lock" node /opt/pi-box/init.mjs
exec pi "$@"
