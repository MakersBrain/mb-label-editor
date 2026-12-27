#!/usr/bin/env sh
# SPDX-License-Identifier: AGPL-3.0-or-later
# What Drive API v3's media endpoint answers a browser origin, without a token: the CORS preflight for a ranged GET
# with Authorization, a ranged GET without a token, and one with an invalid token. The file ID does not exist and no
# credential is sent, so this shows only the CORS headers, not a 206. Run in the web shell (curl):
#   tools/web.sh sh tools/drive-cors-probe.sh > evidence/drive-cors-probe.txt
set -eu
origin=${ORIGIN:-http://localhost:47100}
url="https://www.googleapis.com/drive/v3/files/s7-spike-no-such-file?alt=media"
agent="s7-spike-client"
date -u '+probed %Y-%m-%dT%H:%M:%SZ'
curl --version | head -n 1
echo
echo "== OPTIONS (preflight for GET with authorization and range)"
curl -sS -o /dev/null -D - -A "$agent" -X OPTIONS "$url" \
  -H "Origin: $origin" -H "Access-Control-Request-Method: GET" -H "Access-Control-Request-Headers: authorization,range"
echo "== GET with Range, no token"
curl -sS -o /dev/null -D - -A "$agent" "$url" -H "Origin: $origin" -H "Range: bytes=0-99"
echo "== GET with Range, invalid token"
curl -sS -o /dev/null -D - -A "$agent" "$url" -H "Origin: $origin" -H "Range: bytes=0-99" -H "Authorization: Bearer invalid"
echo "== GET revisions media with Range, invalid token"
curl -sS -o /dev/null -D - -A "$agent" "https://www.googleapis.com/drive/v3/files/s7-spike-no-such-file/revisions/1?alt=media" \
  -H "Origin: $origin" -H "Range: bytes=0-99" -H "Authorization: Bearer invalid"
