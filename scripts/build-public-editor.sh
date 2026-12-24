#!/usr/bin/env bash
# SPDX-License-Identifier: AGPL-3.0-or-later
# Build the public Sheets editor from four clean Git archives: the editor, both SDKs and MB UI.
set -euo pipefail

root=$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)
host=studio.makersbrain.app
approval="${XDG_CONFIG_HOME:-$HOME/.config}/makersbrain/studio-addon/$host.origins"
if [[ -n "${SHEETS_ADDON_ORIGINS:-}" ]]; then
    origins=$SHEETS_ADDON_ORIGINS
elif [[ -s "$approval" ]]; then
    origins=$(<"$approval")
else
    printf 'Missing verified production add-on origins in %s\n' "$approval" >&2
    exit 1
fi
frame='https://[a-z0-9-]+-script\.googleusercontent\.com'
if [[ ! "$origins" =~ ^$frame(,$frame)*$ ]]; then
    printf 'Expected comma-separated, exact Apps Script frame origins in %s\n' "$approval" >&2
    exit 1
fi
if [[ -n "${VITE_GOOGLE_CLIENT_ID:-}${VITE_GOOGLE_PICKER_API_KEY:-}${VITE_GOOGLE_CLOUD_PROJECT_NUMBER:-}" ]]; then
    if [[ -z "${VITE_GOOGLE_CLIENT_ID:-}" || -z "${VITE_GOOGLE_PICKER_API_KEY:-}" ||
          ! "${VITE_GOOGLE_CLOUD_PROJECT_NUMBER:-}" =~ ^[0-9]+$ ]]; then
        echo 'Drive requires a client ID, browser Picker key and numeric project number together.' >&2
        exit 1
    fi
fi

context=$(mktemp -d)
trap 'rm -rf -- "$context"' EXIT
for repo in mb-studio mb-printer-sdk mb-studio-sdk mb-ui; do
    source_dir="$root/../$repo"
    # This checkout may still carry its pre-rename directory name locally.
    [[ "$repo" == mb-studio ]] && source_dir=$root
    revision=$(git -C "$source_dir" rev-parse HEAD)
    printf '%s %s\n' "$repo" "$revision"
    mkdir "$context/$repo"
    git -C "$source_dir" archive "$revision" | tar -xf - -C "$context/$repo"
    case "$repo" in
        mb-studio) editor_revision=$revision ;;
        mb-printer-sdk) sdk_revision=$revision ;;
        mb-studio-sdk) studio_sdk_revision=$revision ;;
    esac
done

image=${EDITOR_IMAGE:-mb-studio-public:${editor_revision:0:8}}
docker build --target public-editor --file "$context/mb-studio/Dockerfile" \
    --build-arg "MB_BUILD_TAG=${editor_revision:0:8}" \
    --build-arg "MB_SDK_GIT_COMMIT=$sdk_revision" \
    --build-arg "MB_STUDIO_SDK_GIT_COMMIT=$studio_sdk_revision" \
    --build-arg VITE_ASSET_CATALOG_URL= \
    --build-arg VITE_GOOGLE_CLIENT_ID \
    --build-arg VITE_GOOGLE_PICKER_API_KEY \
    --build-arg VITE_GOOGLE_CLOUD_PROJECT_NUMBER \
    --build-arg "VITE_GOOGLE_SHEETS_ADDON_ORIGINS=$origins" \
    --tag "$image" "$context"
docker image inspect --format '{{.Id}}' "$image"
