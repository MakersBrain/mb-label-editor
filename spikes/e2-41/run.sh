#!/bin/sh
# SPDX-License-Identifier: AGPL-3.0-or-later
# Runs bench.mjs in the web dev shell with Playwright's pinned headless shell, against the editor's dev server in
# test mode at ORIGIN (default http://127.0.0.1:4351). MB_STUDIO defaults to this checkout.
#   ./run.sh <document.json> <runs> [rate] [calls] [container]
here=$(CDPATH= cd -- "$(dirname -- "$0")" && pwd)
export MB_STUDIO="${MB_STUDIO:-$(CDPATH= cd -- "$here/../.." && pwd)}"
origin="${ORIGIN:-http://127.0.0.1:4351}"
cd "$here" && exec nix develop --no-write-lock-file "path:$HOME/projects-caddy/nix-dev-shells/web" -c bash -c \
  'export CHROMIUM_PATH=$PLAYWRIGHT_BROWSERS_PATH/chromium_headless_shell-1217/chrome-headless-shell-linux64/chrome-headless-shell; node bench.mjs "$@"' \
  bench "$origin" "$@"
