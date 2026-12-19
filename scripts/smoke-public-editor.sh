#!/usr/bin/env bash
# SPDX-License-Identifier: AGPL-3.0-or-later
set -euo pipefail
digest="sha256:$(printf 'a%.0s' {1..64})"
container=$(docker run -d -p 127.0.0.1::8080 -e "MB_RELEASE_DIGEST=$digest" "$1")
trap 'docker rm -f "$container" >/dev/null' EXIT
url="http://$(docker port "$container" 8080/tcp)"
[[ $(curl --retry 8 --retry-delay 1 --retry-all-errors -fsS "$url/__release") == "$digest" ]]
curl -fsS "$url/" | grep -F '<title>MakersBrain Label Editor</title>'
curl -fsS "$url/sw.js" -o /dev/null
[[ $(curl -sS -o /dev/null -w '%{http_code}' "$url/v1/catalog") == 404 ]]
