#!/usr/bin/env bash
# SPDX-License-Identifier: AGPL-3.0-or-later
# Build the public Sheets editor from the three local release commits.
set -euo pipefail

root=$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)
host=labels.makersbrain.app
approval="${XDG_CONFIG_HOME:-$HOME/.config}/makersbrain/label-editor-addon/$host.origins"
if [[ ! -s "$approval" ]]; then
    printf 'Missing verified production add-on origins in %s\n' "$approval" >&2
    exit 1
fi
origins=$(<"$approval")
frame='https://[a-z0-9-]+-script\.googleusercontent\.com'
if [[ ! "$origins" =~ ^$frame(,$frame)*$ ]]; then
    printf 'Expected comma-separated, exact Apps Script frame origins in %s\n' "$approval" >&2
    exit 1
fi

context=$(mktemp -d)
trap 'rm -rf -- "$context"' EXIT
for repo in mb-label-editor mb-printer-sdk mb-ui; do
    source_dir="$root/../$repo"
    revision=$(git -C "$source_dir" rev-parse HEAD)
    printf '%s %s\n' "$repo" "$revision"
    mkdir "$context/$repo"
    git -C "$source_dir" archive "$revision" | tar -xf - -C "$context/$repo"
    case "$repo" in
        mb-label-editor) editor_revision=$revision ;;
        mb-printer-sdk) sdk_revision=$revision ;;
    esac
done

# Include the local container recipe even when preparing the first release.
cp "$root/Dockerfile" "$context/mb-label-editor/"
cp "$root/deploy/public-editor.conf" "$context/mb-label-editor/deploy/"
image="mb-label-editor-public:${editor_revision:0:8}"
docker build --target public-editor --file "$context/mb-label-editor/Dockerfile" \
    --build-arg "MB_BUILD_TAG=${editor_revision:0:8}" \
    --build-arg "MB_SDK_GIT_COMMIT=$sdk_revision" \
    --build-arg "VITE_ASSET_CATALOG_URL=https://$host" \
    --build-arg "VITE_GOOGLE_SHEETS_ADDON_ORIGINS=$origins" \
    --tag "$image" "$context"
docker image inspect --format '{{.Id}}' "$image"
