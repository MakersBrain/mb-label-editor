#!/bin/sh
# SPDX-License-Identifier: AGPL-3.0-or-later
# Builds both SDK packages at the checkouts beside mb-studio, as CI builds them, but through `cargo reapi --` and with
# wasm-bindgen 0.2.127 and binaryen 129 already on disk: it writes a copy of each SDK's own
# scripts/build_wasm_packages.sh with those three lines changed, and runs it. Run inside the makersbrain dev shell
# (it provides Node and cargo-reapi) with Rust 1.98.0 and wasm32-unknown-unknown first on PATH:
#   WASM_BINDGEN=<.../bin/wasm-bindgen> BINARYEN=<binaryen dir> sh build-sdks.sh
set -eu
here=$(CDPATH= cd -- "$(dirname -- "$0")" && pwd)
sdks="${SDKS_DIR:-$(CDPATH= cd -- "$here/../../../.." && pwd)}"
: "${WASM_BINDGEN:?path to wasm-bindgen 0.2.127}"
: "${BINARYEN:?folder holding bin/wasm-opt of binaryen 129}"
out=$(mktemp -d)
trap 'rm -rf "$out"' EXIT
for pair in mb-printer-sdk:mb-printer-wasm mb-studio-sdk:mb-studio-wasm; do
  repo=${pair%%:*}
  crate=${pair##*:}
  sed -e "s#^sdk_root=.*#sdk_root=$sdks/$repo#" \
    -e "s#^tool=.*#tool=$WASM_BINDGEN#" \
    -e "s#^binaryen=.*#binaryen=$BINARYEN#" \
    -e 's#^cargo rustc #cargo reapi -- rustc #' \
    "$sdks/$repo/scripts/build_wasm_packages.sh" > "$out/build-$crate.sh"
  (cd "$sdks/$repo/crates/$crate" && npm ci --silent)
  sh "$out/build-$crate.sh" "$crate"
done
