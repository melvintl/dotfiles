#!/usr/bin/env bash
set -euo pipefail

# Resolve the revision pinned by the image's Playwright package, never a host
# binary or a user-installed package. Preserve caller flags without adding any
# sandbox bypass or remote-debugging listener.
executable="$(node -p "require('/opt/pi-box/browser/node_modules/playwright').chromium.executablePath()")"
exec "$executable" "$@"
