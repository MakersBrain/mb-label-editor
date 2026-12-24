#!/bin/sh
# SPDX-License-Identifier: AGPL-3.0-or-later
# Runs startwin.mjs in the web dev shell with Playwright's pinned headless shell, at 4x, and writes its lines to
# <out>; show.py then prints them. Usage: [DIST=<dist dir>] sw.sh <runs> <out>. MB_STUDIO defaults to this checkout,
# whose production build (apps/pwa/dist, `npm run build`) it serves unless DIST names another.
here=$(CDPATH= cd -- "$(dirname -- "$0")" && pwd)
export MB_STUDIO="${MB_STUDIO:-$(CDPATH= cd -- "$here/../.." && pwd)}"
out=$(realpath -m -- "$2")
cd "$here" && exec nix develop --no-write-lock-file "path:$HOME/projects-caddy/nix-dev-shells/web" -c bash -c \
  'export CHROMIUM_PATH=$PLAYWRIGHT_BROWSERS_PATH/chromium_headless_shell-1217/chrome-headless-shell-linux64/chrome-headless-shell; node startwin.mjs "$MB_STUDIO" "$0" 4 > "$1" 2>&1; python3 show.py "$1"' \
  "$1" "$out"
