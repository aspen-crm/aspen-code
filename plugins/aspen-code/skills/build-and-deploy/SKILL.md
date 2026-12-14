---
name: build-and-deploy
description: Use when compiling and deploying an Aspen instance directory: aspen compile, then aspen move save-package and the checkin-prep, checkin-index, checkin-deploy chain, reading aspen status, recovering a stuck package, and handing the user the record check that proves the change.
---

# Build and deploy

Run everything from the instance directory. `aspen move --help` is the authority on the verbs;
this is the order and the judgment around them.

## 1. Compile right before deploying

```sh
aspen compile                 # Rust, then TypeScript, then metadata; stops at the first failure
aspen compile --code          # Rust and TypeScript, no metadata
aspen compile --metadata      # metadata only (offline validator → metadata/compiled/)
aspen compile --rust          # the rust/ crate only
aspen compile --typescript    # the typescript/ project only
```

A tier with no project reports "holds no <tier> project"; compile the tiers you changed instead.
The metadata step reads the layout sections the TypeScript build writes, so after changing a page or
section run `--typescript` before `--metadata`, or plain `aspen compile`.
Read metadata failures as `metadata` step 3 says.

`save-package` bundles the Rust and TypeScript builds **only if they are already built**;
otherwise it warns and ships the metadata alone, and the instance keeps its old code.
The deploy can appear successful while leaving the code unchanged.

## 2. Pre-flight

- `aspen doctor` reports no `problem`; in particular `instance.cli-matches-instance`,
  `configuration.record-matches-login` and `instance.no-package-in-flight` are `ok`.
- `aspen status` reports no check-in in flight (possibly someone else's). If one is, wait and tell
  the
  human; don't clear it.
- A set of related changes: `metadata-reviewer` on the diff first.
- **Config vars:** if `./config_vars.json` exists, `save-package` uploads it after the save, and
  the upload clears every var the file doesn't list. The path is resolved against the shell's
  working directory, so run from the instance directory; `--config-vars-file <FILE>` overrides it,
  and that file must exist. Check it lists every var; if unsure, say so in the deploy question
  below.
- **A config var takes a value only once a saved or checked-in package declares it.** Before
  that, an upload fails "Configuration variable <x> was not found." and leaves nothing staged.
  Order for a new var: save the package that declares it, upload the values (`save-package` does
  it from the file, or `aspen move upload-config-vars`), then `checkin-prep`, which refuses while
  a declared `_c` var has no value ("these configuration variables have no value"). An upload is
  refused while a check-in is in flight, a failed `checkin-prep` included. `clear-package` and
  `checkin-clear` both erase staged values, so after a failed prep run `checkin-clear`, then
  `save-package` (it uploads the file again) and `checkin-prep`.
- **Required:** ask the human, naming the instance (`.aspen/config.toml`), the components going
  out and whether code is included, and wait for a yes. It changes a shared instance, and the
  components it creates can't be deleted yet. A user who already said to deploy this change has
  given it; a different package needs its own.

## 3. Run every check-in phase in order

```sh
aspen move save-package        # metadata/custom + the built rust/ and typescript/ output
aspen move checkin-prep        # pre-release: the instance's full validation
aspen move checkin-index       # the indexes the package needs
aspen move checkin-deploy      # release: makes it live
```

What each phase does is in the *Aspen CLI Developer Guide* (`aspen-docs`).

- `checkin-prep --deploy-when-ready` runs the rest automatically; use it only when the human wants
  the whole chain in one go.
- Capture each phase to a file and filter the cascade as `diagnose` step 3 shows.
- A transient `save-package` error often clears on one retry. Don't retry a check-in phase blindly:
  read `aspen status` first; a poll timeout is a timeout on waiting, not a failure.
- Metadata is live on the next request after `checkin-deploy`.

## Trying code on a sandbox

On a sandbox instance, `aspen move --rust --dev` (or `--typescript`, or both) uploads the code
`aspen compile` built as a development override over the checked-in code, with no check-in.
`aspen move clear-dev` removes it. Metadata, and anything for a production instance, still goes
through the chain above.

## 4. Ask before recovery

A failed prep leaves a package in flight that blocks the next `save-package` ("Operation Save is
not allowed: There is an existing package … that is currently being processed"). These verbs
reach work every builder on the instance has staged. **Required:** get the go-ahead for the exact
verb, saying its scope:

1. `aspen move clear-package` drops the pending package from the dev set. Usually enough.
2. Only when the instance says to ("invoke the checkin-clear action"): `aspen move checkin-clear`
   halts the active check-in and erases the dev and dev-checkin sets.

## 5. Hand it to the user

A green `checkin-deploy` proves the package was accepted, not that it works, and nothing in this
plugin reads or writes records.

1. `aspen status`: the check-in completed and the expected code is checked in.
2. Hand the user a short check, sized to the change: what to open, create or change in the UI, and
   what they should see.
   - A label, layout, list view or tab: where it is in the nav.
   - A derived value: one record to create or edit, its inputs, and the value to expect.
   - A rule: one save that passes and one that is rejected, with the message and the field it
     shows under.
   - A multi-record action: also an interrupted run and its retry.
   - A page or route override: open its route first (Page not found: no `ui_route_p` shipped,
     `custom-ui` §1), then start at the native entry point (the list, the +, the record) and
     finish the task.
3. Report what is implemented, what you checked (compile, `aspen status`, any browser checks) and
   what you handed to the user. Say "deployed and verified" only after the user confirms; name
   sample records and test-only checks as such.
