# Aspen Code

The Claude Code and Codex plugin for building on an Aspen instance with the **aspenup** CLI
(`aspen login` / `init` / `compile` / `doctor` / `move`).

It covers authoring: the model, the code, and deploying them.

Still **0.0.x**: in use, but the version says what it says.

## Setting up

Start `claude` (or `codex`) in the folder where your Aspen project should live, e.g. `~/Aspen`,
and paste this:

```text
Run `curl -fsSL https://raw.githubusercontent.com/aspen-crm/aspen-code/main/setup/README.md` (use curl.exe on Windows), read the whole document, and follow its setup steps. Ask me for my Aspen instance URL when you need it.
```

It installs the plugin and the Aspen CLI, hands you the sign-in, creates the instance directory
and its dependencies, and gives you the first prompt. [setup/README.md](setup/README.md) is the
document it follows; a person can work it too.

## What it does

1. **Gets the machine ready.** A session-start check (offline, silent when there is nothing to say)
   notices when the CLI is missing, not signed in, or signed in to a different instance than the
   directory, and prompts the model to walk the user through it.
2. **Installs the CLI** — with the user's consent, from the instance's own environment,
   `<cdn>` = `https://static-assets.<app domain>` (e.g. an instance on `*.aspen-crm2.com` →
   `https://static-assets.aspen-crm2.com`):
   - macOS/Linux: `curl --proto '=https' --tlsv1.2 -LsSf <cdn>/tooling/latest/cli/installer.sh | sh`
   - Windows: `irm <cdn>/tooling/latest/cli/installer.ps1 | iex`
3. **Signs in with OAuth.** The model runs `aspen login -i <instance URL>` with the CLI's own
   overrides for a harness driving the browser hand-off (`--agent no`, `ASPEN_INTERACTIVE=1`). A
   browser opens, the user approves, and the token goes to the OS keychain — the model never sees
   or asks for a credential.
4. **Creates the instance directory** with `aspen init`, then **installs what it needs to build**
   — `aspen init` installs nothing. A bundled script shows the plan, then installs the Rust
   toolchain the crate pins (with `wasm32-wasip2`), the crate's dependencies, and `typescript/`'s
   npm packages; with separate consent it also installs rustup and a Node that meets the UI
   tooling's `^24.11.1`. Then `aspen doctor` confirms it.
5. **Builds on it:** decide whether a component should exist and which tier it belongs in, author
   metadata and Rust triggers, validate offline with `aspen compile`, deploy through the check-in
   chain with the user's go-ahead, and prove it with a record round-trip.
6. **Migrates records** from another Aspen instance, or from a Salesforce org or export, with
   bundled scripts. They use the REST API, and the user signs in to each instance in the browser
   once; the sign-in is kept in memory for the commands that follow, never stored, and the model
   never sees it. A preflight writes and deletes one test row per object to find the rules the
   describe doesn't declare; the user settles the mapping. Then comes a dry run, a pilot, the full
   load and a check.

| Skill | When |
|---|---|
| `using-aspen` | The router — any Aspen change starts here |
| `getting-started` | Install/update the CLI, OAuth sign-in, `aspen init`, install the project's dependencies, `aspen doctor` |
| `lean-data-model` | Before creating any object, field, picklist or tab: should it exist? |
| `model-first` | Before any feature: metadata, trigger, or page? |
| `metadata` | Authoring `metadata/custom/` and validating with `aspen compile --metadata` |
| `server-code` | Rust record triggers and web APIs in `rust/` (six verified patterns) |
| `custom-ui` | TypeScript pages and layout sections in `typescript/`: where they go, design tokens and components, build/lint checks, verifying the rendered UI |
| `build-and-deploy` | `aspen compile` → `save-package` → `checkin-prep` → `checkin-index` → `checkin-deploy` → verify |
| `diagnose` | Failed compiles/check-ins, version skew, login trouble, triggers that don't fire |
Agents: `schema-explorer` and `metadata-reviewer`, both read-only.

Two add-on plugins carry the migrations, each with one skill. Both depend on `aspen-code`, which
Claude Code installs alongside:

| Plugin | Skill | When |
|---|---|---|
| `aspen-instance-migration` | `instance-migration` | Copy records from another Aspen instance: map objects, fields and picklist values with the user, preflight, dry run, pilot, bulk load through the REST API, verify |
| `aspen-salesforce-migration` | `salesforce-migration` | Records from a Salesforce org or export: map onto this instance's model, report the gaps, preflight, extract and load through `instance-migration`'s loader |

**Docs:** the plugin connects the [Aspen documentation](https://aspencrm.gitbook.io/docs) as the
`aspen-docs` MCP server (GitBook's public endpoint, no sign-in). The component-type reference lives
there, not in the skills; the skills keep the loop and what the docs leave out. The skills assume
the whole site — Platform, Customization (CLI, Aspen SDK, Custom UI), API and AQL. While
Customization and API are sign-in-only, the public endpoint cannot return them; they become
reachable when those sections are published.

**Guard:** before any `aspen` command runs, a hook checks it is run from an instance directory
whose instance matches both the session's folder and the login. It refuses a deploy verb outside
an instance folder or against a mismatched login, and asks before a command leaves the session's
folder.

**UI guard:** before a file write or edit in `typescript/`, a hook denies a hardcoded colour,
spacing, radius, type value or shadow where the design system publishes a token, an `--ap-*` name
the installed `@aspen-crm/sdk` does not define, a table/button/select/textarea rebuilt from
semantic tokens alone, a native `<select>`/`<datalist>`/date or time `<input>` (the browser draws
their menus and calendars), and a text glyph or emoji standing in for an icon; each has a
documented exemption comment. `custom-ui` carries the anatomy of Aspen's select, lookup and date
controls and the icons they draw. It asks once when a write first
declares a page, layout section or `custom_page` tab. `custom-ui`'s `lint-ui-tokens.mjs` runs the
same checks over a tree for CI. A file a shell command writes (a heredoc, a script, `sed -i`) goes
around the pre-write check, so after each shell command a second hook runs the same checks over
the UI files it changed and hands the findings back to fix.

**Instance folder:** `aspen init` outside `~/Aspen` asks first. A session that starts in the
folder just above an instance folder is told to move into it, and one inside it is pointed at its
`LESSONS.md`.

Not in 0.0.15: the remaining guard hooks.

## Install

| | Claude Code | Codex |
|---|---|---|
| Add the marketplace | `/plugin marketplace add aspen-crm/aspen-code` | `codex plugin marketplace add aspen-crm/aspen-code` |
| Install | `/plugin install aspen-code@aspen-code` | `codex plugin add aspen-code@aspen-code` |
| Migrations (optional) | `/plugin install aspen-instance-migration@aspen-code`, `/plugin install aspen-salesforce-migration@aspen-code` | `codex plugin add aspen-instance-migration@aspen-code`, `codex plugin add aspen-salesforce-migration@aspen-code` |
| Update | `/plugin marketplace update aspen-code` | `codex plugin marketplace upgrade aspen-code` |

**Used the migration skills before 0.0.30?** They were in `aspen-code`; install the add-on plugins
above to keep them.

**Already have `aspen-code@aspen`?** That is an older copy of this plugin. Uninstall it first
or you will have two sets of Aspen skills:
`/plugin uninstall aspen-code@aspen`, or `codex plugin remove aspen-code@aspen`.

No git? Claude Code can add `https://raw.githubusercontent.com/aspen-crm/aspen-code/main/setup/marketplace.json`
instead, which installs that branch's release zip; [setup/README.md](setup/README.md) covers Codex.

**Instance on an older x-platform release?** `main` follows the newest release. Each release the
plugin has shipped for keeps a `release/<x.y.z>` branch: add the marketplace as
`aspen-crm/aspen-code#release/<x.y.z>` (Codex: `aspen-crm/aspen-code@release/<x.y.z>`), or with
`release/<x.y.z>` in place of `main` in the no-git URL. Remove the `aspen-code` marketplace first.
The session-start note gives these commands when the instance and the plugin's pin differ.

Then start a **new** session. In Codex, review and trust the plugin's hooks (plugin install does
not trust hooks, and an update with a new hook asks again); without them the skills still work,
and the model checks the CLI itself.

Try: *"Set me up to build on my Aspen instance."*

## Develop

```sh
node scripts/validate.mjs                              # manifests, skills, links
node --test plugins/*/test/*.test.mjs                  # hooks and scripts, every plugin
claude plugin validate . && for p in plugins/*/; do claude plugin validate "$p"; done
node scripts/sync-shared.mjs                           # after editing a file another plugin copies
```

To try a local change: `claude --plugin-dir ./plugins/aspen-code`, or point the marketplace at
your checkout (`/plugin marketplace add ~/path/to/aspen-code`). Every plugin ships one version:
bump it in **both** `.claude-plugin/plugin.json` and `.codex-plugin/plugin.json` of **each** plugin
on every change you ship — the validator fails if any differ. An installed plugin reads only its
own folder, so a file two plugins need is a copy, listed in `scripts/sync-shared.mjs`.

**Pinned to x-platform 26.4.1.** [`plugins/aspen-code/xplatform.json`](plugins/aspen-code/xplatform.json)
(copied to each add-on) names the release every skill is verified against: CLI, metadata, App API, Rust toolchain, the
`aspen-crm` crate and the `@aspen-crm/sdk` / `@aspen-crm/x-cli` packages. The validator fails on
any release, `/api/v…` or SDK version in the shipped text that disagrees with it. To re-pin, fetch
the release branch in an x-platform checkout, then:

```sh
node scripts/pin-xplatform.mjs ~/src/x-platform origin/release/<x.y.z>          # rewrite the pin
node scripts/pin-xplatform.mjs ~/src/x-platform origin/release/<x.y.z> --check  # has the branch moved?
```

and re-verify every skill against that ref before shipping.

**Releasing:** bump the version in every manifest and in `setup/marketplace.json`'s zip URLs
(the validator checks them all), merge, then publish a GitHub release tagged `v<version>` from
that commit. The `release` workflow attaches one `<plugin>.zip` per plugin, which the no-git
marketplace installs from, and fast-forwards `release/<x.y.z>` (the tag's pinned x-platform release) to the
tag.

**Older releases:** when `main` re-pins, the old release's branch stays where its last tag left it.
A fix for that release goes on a branch off `release/<x.y.z>`, with a version that main has not
used (main moves to the next minor, e.g. 0.1.0, when it re-pins), and is released from there; the
workflow keeps GitHub's Latest on main's newest release.

## License

[Apache License 2.0](LICENSE).
