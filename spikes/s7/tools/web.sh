#!/bin/sh
# SPDX-License-Identifier: AGPL-3.0-or-later
# Runs a command in spikes/s7 inside the web dev shell: Node 22 and
# Playwright's browser builds chromium-1217 (Chromium 147.0.7727.15),
# firefox-1511 (Firefox 148.0.2) and webkit-2272 (WebKit 26.4), which
# playwright-core 1.59.1 drives.
set -eu
here=$(CDPATH= cd -- "$(dirname -- "$0")/.." && pwd)
cd "$here"
exec nix develop --no-write-lock-file "path:$HOME/projects-caddy/nix-dev-shells/web" -c "$@"
