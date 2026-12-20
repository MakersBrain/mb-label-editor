#!/usr/bin/env bash
# SPDX-License-Identifier: AGPL-3.0-or-later
set -euo pipefail
digest="sha256:$(printf 'a%.0s' {1..64})"
client=123456789012-smoke.apps.googleusercontent.com
key=AIza$(printf 'x%.0s' {1..35})
container=$(docker run -d --read-only --tmpfs /run --tmpfs /tmp --tmpfs /var/cache/nginx -p 127.0.0.1::8080 \
    -e "MB_RELEASE_DIGEST=$digest" -e MB_DRIVE_ORIGIN=https://studio.staging.makersbrain.net \
    -e "MB_DRIVE_CLIENT_ID=$client" -e "MB_DRIVE_PICKER_KEY=$key" -e MB_DRIVE_PROJECT_NUMBER=123456789012 "$1")
trap 'docker rm -f "$container" >/dev/null' EXIT
url="http://$(docker port "$container" 8080/tcp)"
[[ $(curl --retry 8 --retry-delay 1 --retry-all-errors -fsS "$url/__release") == "$digest" ]]
curl -fsS "$url/" | grep -F '<title>MakersBrain Label Editor</title>'
for path in / /index.html '/drive-open?state=synthetic'; do
    curl -fsS "$url$path" | grep -Fq "https://studio.staging.makersbrain.net $client $key 123456789012"
done
curl -fsSI "$url/drive-open" | grep -i '^cache-control: no-store'
curl -fsS "$url/sw.js" -o /dev/null
[[ $(curl -sS -o /dev/null -w '%{http_code}' "$url/v1/catalog") == 404 ]]
