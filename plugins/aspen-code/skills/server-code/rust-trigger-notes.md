# Rust trigger notes

The rules `trigger-patterns.rs` follows, for when none of its handlers is your case. The *Record
Triggers*, *Record Service* and *Query Service* docs pages (`aspen-docs`) cover the API; this file
is what they leave out. Checked against the SDK and the pinned release unless marked *observed on
a live instance*.

## The crate

- `aspen init` scaffolds one crate at `rust/`, named after the instance. Leave the name:
  `save-package` finds the build by it and always deploys it as the codefile `server_main_c`. Add
  every trigger and web API to it: one `aspen.server.json`, one `src/lib.rs` with `entrypoints!`,
  a module per handler.
- `rust/rust-toolchain.toml` pins the channel and the `wasm32-wasip2` target; keep it. On another
  channel the crate compiles and links, then fails componentization with an error that names
  wit-bindgen and reads like a dependency problem *(observed on a live instance)*:
  ```
  error: failed to parse core wasm for componentization
    0: decoding custom section component-type:wit-bindgen:<version>:aspen-entrypoints:...
    1: invalid leading byte (0x63) for component defined type
  ```
- `rust/Cargo.lock` is committed and `aspen compile --rust` builds `--locked`. Date and decimal
  math uses the SDK's re-exports (`use aspen_crm::{jiff, rust_decimal};`), which need no entry in
  `rust/Cargo.toml`. After adding any dependency, run `cd rust && cargo update --workspace` and
  commit the lock.
- `aspen-crm` is pinned exactly (`=<version>`, the one this CLI ships); `aspen doctor`
  (`rust.sdk-pin`) flags anything else. Raise it and the two TypeScript packages together.
- The samples here and in `trigger-patterns.rs` are for `aspen-crm` 0.3.0, the crate the pinned
  release's CLI pins.
- `cargo test` in `rust/` runs the tests as wasm through `aspen test rust-runner`
  (`rust/.cargo/config.toml`). Keep business logic in plain functions so it tests without a record
  context; if `rust-runner` exits with status 137 (`SIGKILL`) on macOS, run those pure unit tests
  natively with `cargo test --target <host-tuple>` (for example `aarch64-apple-darwin`).
- To confirm a type or method, grep the crate after the first build:
  `ls -d ~/.cargo/registry/src/*/aspen-crm-*/src/` (`record/types.rs` has `RecordFieldValue`,
  `record/trigger/` the contexts, `services/` the builders).

## Which objects can have a trigger

Every custom (`_c`) object, and these platform objects:

`account_p`, `account_address_p`, `activity_p`, `bundle_item_p`, `campaign_p`, `campaign_member_p`,
`case_p`, `close_period_p`, `contact_p`, `contact_address_p`, `contact_role_p`, `lead_p`,
`opportunity_p`, `opportunity_line_p`, `opportunity_pricebook_p`, `pricebook_p`,
`pricebook_entry_p`, `product_p`, `product_category_p`, `product_category_item_p`, `program_p`,
`quote_p`, `quote_line_p`, `task_p`, `tax_rate_p`, `team_p`, `team_role_p`.

A trigger on any other `_p` object (`user_p`, `note_p`) compiles, deploys and never fires, and so
does one whose `object` is misspelled: nothing checks it against metadata. `entrypoints!` does
reject an unknown `events` string at compile time.

## What each event can do

| Event | Records expose | Can |
|---|---|---|
| `before_insert`, `before_update` | `get`, `set` | set fields on the batch, `add_field_error`, `add_record_error`, query |
| `before_delete` | `id()` | `add_record_error`, query |
| `after_insert`, `after_update` | `get` | write other records, query |
| `after_delete` | `id()`; the row is already gone | write other records, query |

- **Never write to the records the trigger runs on.** The platform refuses the nested write
  ("Cannot initiate new trigger with record ids …") and the user's save fails. Set a value on the
  record itself with `record.set` in a before-trigger; it lands in the same write.
- A before-trigger's record writes are refused by the platform, so it writes nothing. A delete
  that needs the row's fields to cascade can be refused in `before_delete` but not cascaded.
- An after-trigger fails only by `Err`, which rolls back the whole batch.
- A trigger that writes other records of its own object re-fires on them: write only on change.
- Collect across the batch, then at most one insert and one update per object, each at most 500
  records.

## Reading the batch

- An update batch holds the fields the caller sent, possibly unchanged, plus `id_p`. A field's
  presence doesn't prove it changed: read the stored row by `id_p` in `before_update`, where it is
  still the old one. A field the caller didn't send is absent; query it.
- `id_p` is in every update and `after_insert` record; a `before_insert` record has none yet.
- The after batch is the before batch as the before-trigger left it, minus every rejected row. A
  field set with `record.set` in `before_*` reads back in `after_*`; `record.set(field,
  FieldState::Absent)` takes it out of the batch, and an update then keeps the stored value.
- The batch and record types are structs, not traits. Share a body across events with
  `&MutableBatch<'_>` or `&ImmutableBatch<'_>`; `fn f<R: MutableObjectRecord>` fails "expected
  trait, found struct".
- `runtime_context().current_user_id()` is the acting user.

## The variant per field type

A `RecordFieldValue` variant is `<Type><Subtype>` of the field's own metadata, for writes, batch
reads and query cells alike. Read `type`/`subtype` in the object's JSON; never infer it from the
name or from how many `allowed-objects` a polyid has. A wrong variant compiles and fails the row at
the write. The ones that catch people out:

| `type` / `subtype` | variant |
|---|---|
| `id` / `lookup` | `RecordFieldValue::IdLookup` |
| `id` / `parent` | `RecordFieldValue::IdParent` |
| `polyid` / `lookup` | `RecordFieldValue::PolyidLookup` |
| `polyid` / `parent` | `RecordFieldValue::PolyidParent` |
| `picklist` / `object_ref` | `RecordFieldValue::PicklistObjectRef` |
| `datetime` / `datetime` | `RecordFieldValue::Datetime` |

An access control profile field reads as `AccessControlProfileRef`; a write takes it or
`PicklistAccessControlProfileRef`. `SecurityProfileRef`, `PicklistStateRef` and
`PicklistLifecycleRef` are not variants in the pinned SDK.

A polyid always needs its discriminator, the field its `related-object-field` names, written
beside it as `PicklistObjectRef` with the target object's name, even when `allowed-objects` has
one entry. Without it the row fails.

```rust
.field("owner_p", RecordFieldValue::PolyidParent(owner_id))
.field("owneron_p", RecordFieldValue::PicklistObjectRef("user_p".to_string()))
```

Owner fields on the pinned release's platform objects:

| Object | `owner_p` | Write |
|---|---|---|
| `account_p`, `contact_p` | `id`/`lookup` to `team_p` | `IdLookup` of a team id, no `*on_p` |
| `case_p`, `lead_p`, `opportunity_p` | `polyid`/`lookup`, allowed `user_p` | `PolyidLookup` + `owneron_p` |
| `task_p`, `email_p`, `meeting_p`, `activity_p` | `polyid`/`parent`, allowed `user_p` | `PolyidParent` + `owneron_p` |

A query cell is `Option<ValidFieldValue>`, matched as
`Some(Some(ValidFieldValue::RecordFieldValue(value)))`; the `cell_*` helpers in
`trigger-patterns.rs` do it.

## Check `.failures()` on every write

`execute_insert` and `execute_update` return `Result<BatchProcessed, BatchFailure>`. `Err` is a
whole-batch failure: a malformed request, more than 500 records, a write to the triggering
records. A row the platform rejects (wrong variant, missing discriminator or required field)
comes back inside `Ok`, in `.failures()`, where a bare `?` never sees it. Bind the result and turn
its failures into an error, as `check_failures` in `trigger-patterns.rs` does.

## The SDK's value types

`aspen_crm::types::{Uuid, Timestamp, Date, Time, Decimal}` are thin wrappers for the field
values: no serde, no `FromStr`, no `now()`, and only `Uuid` has `Display`. Parse, format,
serialize and compute in the crates the SDK re-exports, at the versions it converts from:
`use aspen_crm::{jiff, rust_decimal, uuid};`. Its `uuid` has `serde`; to derive serde on a `jiff`
or `rust_decimal` type, add that crate with the `serde` feature to `rust/Cargo.toml` at major 1
and update the lock as in "The crate". Convert at the SDK boundary with `From`/`TryFrom`:
`aspen_crm::types::Uuid::from(uuid::Uuid::parse_str(s)?)`, `jiff::Timestamp::try_from(ts)?`.

## Dates and decimals

Do date and decimal math in `jiff` and `rust_decimal`, then `.into()` the result for the field.
Add calendar units (`.days()`, `.months()`) to a date, never to a `Timestamp`:
`Timestamp::now() + Span::new().days(7)` compiles, then fails at runtime, and the user's save shows
the error.

```rust
use aspen_crm::jiff::{self, Span, Timestamp};

let due_date: aspen_crm::types::Date = Timestamp::now()
    .in_tz("UTC")
    .map(|z| z.date().saturating_add(Span::new().days(7)))
    .unwrap_or_else(|_| jiff::civil::Date::new(2000, 1, 1).unwrap())
    .into();
```

`Timestamp::now().into()` is a `Datetime` value. With `use aspen_crm::rust_decimal::Decimal as Dec`,
`Dec::new(35, 2)` is 0.35.

## Picklist values

A trigger writes an item's `name`, byte for byte, and nothing checks it until the save. Items are
scoped to `parent-objects`: on `contact_role_p.role_p`, `champion_p` is for account roles only, so
writing it on an opportunity role fails the user's save. Read the item in its picklist JSON first.

## Debugging a trigger that "isn't firing"

In this order, cheapest first:

1. **Was the code in the package?** `save-package` ships only code already built; otherwise it
   warns and ships the metadata alone. `aspen compile` right before it; `aspen status` shows the
   checked-in code.
2. **Did `checkin-deploy` run**, not just `checkin-prep`?
3. **Is the registration right?** `object` spelled as in metadata and on the allow-list above.
4. **Do picklist strings match** the item names exactly?
5. **Does every query have a `LIMIT`?** One without fails at query time.
6. **Are write results checked with `.failures()`?**
7. **Make the catch-all loud.** No CLI command reads `info!`/`warn!` output, but an `Err` shows on
   the save that fired the trigger. Turn the catch-all arm into a temporary
   `other => error::bail!("unexpected status_c: {other:?}")`, redeploy, have the user fire it
   once and read the error, then restore the real handling.
