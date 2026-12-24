#!/bin/sh
# SPDX-License-Identifier: AGPL-3.0-or-later
# Every measurement of the E2-42 record, into results/. Start the dev server first (README.md).
set -eu
cd "$(dirname "$0")"
mkdir -p results
./run.sh plan 7 4 > results/plan-4x.jsonl 2>&1
./run.sh plan 5 1 > results/plan-1x.jsonl 2>&1
./run.sh e2e 5 4 > results/e2e-4x.jsonl 2>&1
./run.sh exec 5 4 > results/exec-4x.jsonl 2>&1
EXEC_INPUT=object ./run.sh exec 5 4 > results/exec-4x-object.jsonl 2>&1
SCRIPT=calls.mjs ./run.sh 5 > results/calls-4x.jsonl 2>&1
for s in equal mixed ascending descending single twoDocuments; do
  ./run.sh store 3 $s > results/store-direct-$s.jsonl 2>&1
  VIA=app ./run.sh store 3 $s > results/store-app-$s.jsonl 2>&1
done
