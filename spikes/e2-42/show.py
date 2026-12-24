# SPDX-License-Identifier: AGPL-3.0-or-later
"""Prints the lines of a startwin.mjs run: each run without its task list (with it, given a second argument), then
the summary. Usage: python3 show.py <jsonl> [tasks]"""
import json
import sys

for line in open(sys.argv[1]):
    try:
        record = json.loads(line)
    except ValueError:
        print(line.rstrip())
        continue
    if 'run' in record:
        print({key: value for key, value in record.items() if key != 'tasks'})
        if len(sys.argv) > 2:
            for task in record['tasks']:
                print('   ', task)
    else:
        print(record)
