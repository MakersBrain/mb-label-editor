#!/bin/sh
# SPDX-License-Identifier: AGPL-3.0-or-later
# Builds the parse probe (probe/, the E2-41 review's) for wasm32 against the mb-studio-sdk checkout beside mb-studio,
# through `cargo reapi --`. Run inside the makersbrain dev shell with Rust 1.98.0 and wasm32-unknown-unknown first on
# PATH. Writes probe/target/wasm32-unknown-unknown/release/e241_probe.wasm.
set -eu
here=$(CDPATH= cd -- "$(dirname -- "$0")/.." && pwd)
cargo reapi -- build --manifest-path "$here/probe/Cargo.toml" --target wasm32-unknown-unknown --release --locked
ls -l "$here/probe/target/wasm32-unknown-unknown/release/e241_probe.wasm"
