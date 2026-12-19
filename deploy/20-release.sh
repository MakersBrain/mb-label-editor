#!/bin/sh
# SPDX-License-Identifier: AGPL-3.0-or-later
set -eu
printf '%s\n' "${MB_RELEASE_DIGEST:-unpublished}" > /run/editor-release
