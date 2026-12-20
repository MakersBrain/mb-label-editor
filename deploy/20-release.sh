#!/bin/sh
# SPDX-License-Identifier: AGPL-3.0-or-later
set -eu
printf '%s\n' "${MB_RELEASE_DIGEST:-unpublished}" > /run/editor-release

# Render only public browser identifiers. Keep the image and its static assets read-only.
origin=${MB_DRIVE_ORIGIN:-}
client=${MB_DRIVE_CLIENT_ID:-}
key=${MB_DRIVE_PICKER_KEY:-}
number=${MB_DRIVE_PROJECT_NUMBER:-}
if [ -z "$origin$client$key$number" ]; then
    cp /srv/editor/index.html /run/editor-index.html
else
    invalid() { echo 'Invalid Studio browser configuration' >&2; exit 1; }
    case "$origin" in
        https://studio.staging.makersbrain.net|https://studio.makersbrain.app) ;;
        *) invalid ;;
    esac
    # Reject line breaks and metacharacters before formatting the HTML.
    case "$client$key$number" in *[!a-zA-Z0-9._-]*) invalid ;; esac
    printf '%s\n' "$number" | grep -Eq '^[1-9][0-9]*$' || invalid
    printf '%s\n' "$client" | grep -Eq "^$number-[A-Za-z0-9_-]+[.]apps[.]googleusercontent[.]com$" || invalid
    printf '%s\n' "$key" | grep -Eq '^AIza[A-Za-z0-9_-]{35}$' || invalid
    sed "s|<head>|<head><meta name=\"mb-studio-drive\" content=\"$origin $client $key $number\">|" \
        /srv/editor/index.html > /run/editor-index.html
    grep -q 'name="mb-studio-drive"' /run/editor-index.html || invalid
fi
chmod 644 /run/editor-index.html
