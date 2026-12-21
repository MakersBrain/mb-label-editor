<!-- SPDX-License-Identifier: AGPL-3.0-or-later -->

# Studio document v6

The v6 document schema and its fixtures now live in
[mb-printer-sdk](https://github.com/MakersBrain/mb-printer-sdk), which is
their one owner. Story E1-03 of the [E1 stories](../stories/e1-v6-schema.md)
moved them there from this folder at mb-studio commit `67a986b`: the fixtures
unchanged, the schema with only its `$comment` naming its new README, and the
README fitted to the SDK.
Phase 2 of the [universal editor plan](../universal-editor-plan.md) moves them
on to `mb-studio-sdk`. Do not copy them back: change them in the SDK, then pin
the new SDK commit here with `npm run sdk:pin`.

| What | In mb-printer-sdk |
| --- | --- |
| The schema, JSON Schema 2020-12 | [`schema/studio-v6.schema.json`](https://github.com/MakersBrain/mb-printer-sdk/blob/main/schema/studio-v6.schema.json) |
| The description that was this README: the fixtures, the mapping from today's model, the rules beyond JSON Schema, and the workshop questions W1 to W14 with their decisions and evidence | [`schema/studio-v6.md`](https://github.com/MakersBrain/mb-printer-sdk/blob/main/schema/studio-v6.md) |
| Documents the schema accepts | [`fixtures/v6/valid/`](https://github.com/MakersBrain/mb-printer-sdk/tree/main/fixtures/v6/valid) |
| Documents the schema rejects, each a valid one with one change | [`fixtures/v6/invalid/`](https://github.com/MakersBrain/mb-printer-sdk/tree/main/fixtures/v6/invalid) |

The links show the SDK's `main`. This repository builds against the SDK commit
in `.github/sdk-ref`, and the files at that commit are the ones that count.
With mb-printer-sdk checked out beside this repository, as CI does:

```sh
git -C ../mb-printer-sdk show "$(cat .github/sdk-ref)":schema/studio-v6.schema.json
git -C ../mb-printer-sdk ls-tree -r --name-only "$(cat .github/sdk-ref)" fixtures/v6
```

The SDK's CI checks the schema against the 2020-12 metaschema and every
fixture against the schema, in `crates/mb-studio-render/tests/schema.rs`.
