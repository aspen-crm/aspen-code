---
name: server-code
description: Use to add or change server-side logic on an Aspen instance through a Rust record trigger (before/after insert, update, delete) that derives a stored value, validates a save or cascades a change, or a Rust web API endpoint, in the instance directory's rust/ crate.
---

# Server code

Server code is Rust compiled to a `wasm32-wasip2` component, in the instance directory's one crate
at `rust/`. It runs however a record is written (form, data API, bulk load, runtime MCP), which is
why a rule belongs here and not in a page. `model-first` decides whether it belongs here at all.

## 0. Orient

- **The reference is the Aspen SDK docs** (`aspen-docs`): *Project Configuration*
  (`aspen.server.json`, `entrypoints!`), *Record Triggers*, *Web API*, and the *Record*, *Query*,
  *Log*, *HTTP* and *Runtime Context* services. Read the page for what you use.
- **Add to the crate `aspen init` scaffolded** (`rust/aspen.server.json`, `rust/src/lib.rs`,
  `rust/Cargo.toml`). Never create a second crate or rename it. Keep the `aspen-crm` version it
  pinned; don't patch the crate or swap its source.
- **Read the object you trigger on** for exact field names and each field's `type`/`subtype`:
  `metadata/compiled/object_p/<object>.json` after `aspen compile --metadata`, or `active/` and
  `platform/`.
- **Start from [trigger-patterns.rs](trigger-patterns.rs):** eight handlers and their shared
  helpers. Pattern 7 rejects bad rows and commits the rest; pattern 8 validates, then creates
  another record once the save commits. Copy the helpers and the closest handler. Whole triggers
  in a working model are in the sample instances ([samples.md](../using-aspen/samples.md)).
- **[rust-trigger-notes.md](rust-trigger-notes.md)** has the rules the docs leave out: the
  toolchain pin and lockfile, which platform objects allow triggers, what each event can do, the
  variant per field type, `.failures()` on writes, date math, and what to check when a trigger
  "isn't firing".
- **Querying?** [query-notes.md](query-notes.md) first.

## 1. How it fails

Default, without asking: the before-trigger rejects only the failing row with a field error on
the field the user has to fix (`record.add_field_error`), or a record error when no one field is
at fault, and the other rows commit. A failed write of the trigger's own fails the save
(`check_failures` in the patterns). State the choice in one line with the exact message, e.g.
"Rejects only that row, under `discount_c`: 'Discount can't exceed your 15% cap.'"

Ask the developer how it fails only when the request leaves open something the default can't
settle: one bad row stopping the whole batch, or the save standing without the trigger's follow-on
work. [error-handling.md](error-handling.md) has the one fact about errors the docs lack.

For a **Web API**, give each failure an HTTP status and `ErrorResponse` type from the *Web API*
docs page, and state them the same way. In `aspen.server.json`, `interface` is `"simple"`,
`"single"` (`aspen_crm::web_api::single::{Response, SingleWebApiContext}`), or `"batch"`; older
docs show `"standard"`, which fails `aspen compile --rust`.

## 2. Build

```sh
aspen compile --rust        # cargo build --release --locked for wasm32-wasip2
cd rust && cargo test       # unit tests run as wasm through the CLI's runner
```

The runner is `aspen` from PATH. When it isn't there ("could not execute process `aspen test
rust-runner`"), run `PATH="$HOME/.aspen/bin:$PATH" cargo test` for that command only. If
`aspen test rust-runner` exits with status 137 (`SIGKILL`) on macOS, run pure Rust unit tests
natively with `cargo test --target <host-tuple>` (for example `aarch64-apple-darwin`) and build
the wasm component with `aspen compile --rust`.

A new dependency needs `cd rust && cargo update --workspace` first. A componentization error
naming wit-bindgen is the toolchain pin, not a dependency (the notes).

## 3. Deploy and hand off

Deploy with `build-and-deploy`: on a sandbox, `aspen move --rust --dev` to try a build without a
check-in; the check-in chain to ship it. Then hand the user the check (`build-and-deploy` step 5):
for a rule, one save that passes and one that is rejected, with the message and its field; for a
derived value, the inputs and the value to expect. Summarize what the trigger does, the message
it rejects with, and the cases it skips (an empty optional field, say).
