#!/bin/sh
# SPDX-License-Identifier: AGPL-3.0-or-later
# Runs a command in spikes/s7/rust inside the makersbrain dev shell, with the
# SDK's pinned Rust 1.98.0 first on PATH (RUST_BIN overrides it). Compiling
# cargo commands go through `cargo reapi --`, which the shell provides.
#   tools/rust.sh cargo reapi -- build -p s7-check --release
set -eu
here=$(CDPATH= cd -- "$(dirname -- "$0")/.." && pwd)
rust_bin=${RUST_BIN:-/nix/store/qj9xc4168xp6qd2k3xzawzxywd4ykdji-rust-minimal-1.98.0/bin}
cd "$here/rust"
export RUST_BIN="$rust_bin"
exec nix develop --no-write-lock-file "path:$HOME/projects-caddy/nix-dev-shells/makersbrain" \
  -c bash -c 'export PATH="$RUST_BIN:$PATH"; exec "$@"' rust.sh "$@"
