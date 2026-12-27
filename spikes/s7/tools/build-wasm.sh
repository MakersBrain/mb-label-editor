#!/bin/sh
# SPDX-License-Identifier: AGPL-3.0-or-later
# Builds the spike's Studio-module variants as mb-studio-sdk's
# scripts/build_wasm_packages.sh builds the Studio module: the cdylib alone
# with the wasm-release profile (LTO, one codegen unit, opt-level s), then
# wasm-bindgen 0.2.127 --target web, then wasm-opt -Oz. Run inside the
# makersbrain shell (tools/rust.sh sh ../tools/build-wasm.sh base zip ref rczip).
# WASM_BINDGEN defaults to the SDK checkout's .tools copy, which its script
# installs; wasm-opt comes from the shell (binaryen 129, as the SDK pins).
set -eu
here=$(CDPATH= cd -- "$(dirname -- "$0")/.." && pwd)
sdk="$here/../../../mb-studio-sdk"
bindgen=${WASM_BINDGEN:-$sdk/.tools/wasm-bindgen/bin/wasm-bindgen}
"$bindgen" --version | grep -q '0.2.127'
wasm-opt --version | grep -q 'version 129'
out="$here/out/wasm"
mkdir -p "$out"
cd "$here/rust"
for variant in "$@"; do
  crate="s7-wasm-$variant"
  lib=$(printf '%s' "$crate" | tr - _)
  cargo reapi -- rustc -p "$crate" --lib --crate-type cdylib --target wasm32-unknown-unknown \
    --profile wasm-release
  "$bindgen" "target/wasm32-unknown-unknown/wasm-release/$lib.wasm" --target web \
    --out-dir "$out/$variant" --out-name "$lib"
  wasm-opt -Oz "$out/$variant/${lib}_bg.wasm" -o "$out/$variant/${lib}_bg.opt.wasm"
  mv "$out/$variant/${lib}_bg.opt.wasm" "$out/$variant/${lib}_bg.wasm"
  echo "$variant: $(wc -c < "$out/$variant/${lib}_bg.wasm") bytes"
done
