#!/bin/sh
# SPDX-License-Identifier: AGPL-3.0-or-later
# Builds the D2 variant of the Studio module (one allocation per put, d2-variant-a.patch) as web glue into
# <worktree>/pkg-web, for store-node.mjs. <worktree> is a scratch worktree of mb-studio-sdk at the pin, patch applied:
#   git -C mb-studio-sdk worktree add <worktree> <pin> && git -C <worktree> apply d2-variant-a.patch
#   WASM_BINDGEN=... BINARYEN=... sh build-variant-a.sh <worktree>
# Run in the makersbrain dev shell with Rust 1.98.0 first on PATH.
set -eu
root=${1:?worktree}
: "${WASM_BINDGEN:?path to wasm-bindgen 0.2.127}"
: "${BINARYEN:?folder holding bin/wasm-opt of binaryen 129}"
cargo reapi -- rustc --manifest-path "$root/Cargo.toml" -p mb-studio-wasm --lib --crate-type cdylib \
  --target wasm32-unknown-unknown --profile wasm-release --locked
rm -rf "$root/pkg-web"
"$WASM_BINDGEN" "$root/target/wasm32-unknown-unknown/wasm-release/mb_studio_wasm.wasm" --target web \
  --out-dir "$root/pkg-web"
"$BINARYEN/bin/wasm-opt" -Oz "$root/pkg-web/mb_studio_wasm_bg.wasm" -o "$root/pkg-web/opt.wasm"
mv "$root/pkg-web/opt.wasm" "$root/pkg-web/mb_studio_wasm_bg.wasm"
