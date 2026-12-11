# Aspen Code

The Claude Code and Codex plugin for building on an Aspen instance with the **aspenup** CLI
(`aspen login` / `init` / `compile` / `doctor` / `move`).

It covers authoring: the model, the code, and deploying them.

Each Aspen release has its own build of the plugin: the version is the release it is verified
against, then the build (`<release>-build.<N>`). Each release has its own branch, and an instance
serves the marketplace that installs from its own, so the plugin follows the instance from release
to release ([Install](#install)).

## Setting up

Start `claude` (or `codex`) in the folder where your Aspen project should live, e.g. `~/Aspen`,
and paste the prompt that the **Customize with AI** task on your instance's home page copies. It
reads:

```text
Download `<instance URL>/api/v24.3/downloads/aspen-code/setup` and its SHA-256 checksum from `<instance URL>/api/v24.3/downloads/aspen-code/setup/sha256` with `curl -fsSL` (use curl.exe on Windows). If the guide's SHA-256 does not match the checksum, stop and tell me. Otherwise read the whole guide and follow its setup steps. My Aspen instance URL is <instance URL>.
```

It installs the plugin for the instance's release and the Aspen CLI, hands you the login, creates
the instance directory and its dependencies, and gives you the first prompt. The instance serves
[setup/README.md](setup/README.md) for its release from the same place as the CLI; a person can
work it too.

## What it does

1. **Gets the machine ready.** A session-start check (offline, silent outside an instance folder
   and the folder directly above one) notices when the CLI is missing, not logged in, or logged in
   to a different instance than the directory, and prompts the model to walk the user through it.
2. **Installs the CLI** with the user's consent, from the instance, which redirects to its own
   environment:
   - macOS/Linux: `curl --proto '=https' --tlsv1.2 -LsSf <instance URL>/api/v24.3/downloads/cli/installer/shell | sh`
   - Windows: `& ([scriptblock]::Create((irm <instance URL>/api/v24.3/downloads/cli/installer/powershell))) -Yes -NoModifyPath`
3. **Signs in with OAuth.** The model runs `aspen login -i <instance URL>` with the CLI's own
   overrides for a harness driving the browser hand-off (`--agent no`, `ASPEN_INTERACTIVE=1`). A
   browser opens, the user approves, and the token goes to the OS keychain. The model never sees
   or asks for a credential.
4. **Creates the instance directory** with `aspen init`, then **installs what it needs to build**
   (`aspen init` installs nothing). A bundled script shows the plan, then installs the Rust
   toolchain the crate pins (with `wasm32-wasip2`), the crate's dependencies, and `typescript/`'s
   npm packages; with separate consent it also installs rustup. Then `aspen doctor` confirms it.
5. **Builds on it:** decide whether a component should exist and which tier it belongs in, author
   metadata, Rust triggers and web APIs, and TypeScript pages, validate offline with
   `aspen compile`, deploy through the check-in chain with the user's go-ahead, and hand the user a
   short check to run in the app.

| Skill | When |
|---|---|
| `using-aspen` | The router; any Aspen change starts here |
| `getting-started` | Install/update the CLI, OAuth login, `aspen init`, install the project's dependencies, `aspen doctor` |
| `lean-data-model` | Before creating any object, field, picklist or tab: should it exist? |
| `model-first` | Before any feature: metadata, trigger, or page? |
| `metadata` | Authoring `metadata/custom/` and validating with `aspen compile --metadata` |
| `server-code` | Rust record triggers and web APIs in `rust/` (eight patterns that build against the release) |
| `custom-ui` | TypeScript pages and layout sections in `typescript/`: where they go, design tokens and components, build/lint checks, and a rendered check when a browser tool is available |
| `build-and-deploy` | `aspen compile` → `save-package` → `checkin-prep` → `checkin-index` → `checkin-deploy` → hand-off to the user |
| `diagnose` | Failed compiles/check-ins, version skew, login trouble, triggers that don't fire |

Agents: `schema-explorer` and `metadata-reviewer`, both read-only.

**Docs:** the plugin connects the [Aspen documentation](https://docs.aspencrm.ai/current/) as the
`aspen-docs` MCP server (`https://docs.aspencrm.ai/mcp`, public endpoint, no login). The
component-type reference lives there, not in the skills; the skills keep the loop and what the docs
leave out. The skills assume the whole site, including Platform, Customization (CLI, Aspen SDK,
Custom UI), API and AQL.

**Guard:** before any `aspen` command runs, a hook checks it is run from an instance directory
whose instance matches both the session's folder and the login. It refuses a deploy verb outside
an instance folder or against a mismatched login, and asks before a command leaves the session's
folder.

**UI guard:** before a file write or edit in an instance's `typescript/`, a hook denies a hardcoded color,
spacing, radius, type value or shadow where the design system publishes a token, an `--ap-*` name
the installed `@aspen-crm/sdk` does not define, a table/button/select/textarea rebuilt from
semantic tokens alone, a native `<select>`/`<datalist>`/date or time `<input>` (the browser draws
their menus and calendars), and a text glyph or emoji standing in for an icon; each has a
documented exemption comment. It judges the file as the change leaves it and denies only findings
the change adds. `custom-ui` carries the anatomy of Aspen's select, lookup and date
controls and the icons they draw. It asks once when a write first
declares a page, layout section or page tab. `custom-ui`'s `lint-ui-tokens.mjs` runs the
same checks over a tree, for CI and for files a shell command wrote, which no hook sees.

**Instance folder:** `aspen init` outside `~/Aspen` asks first. A session that starts in the
folder just above an instance folder is told to move into it, and one inside it is pointed at its
`LESSONS.md`.

## Install

| | Claude Code | Codex |
|---|---|---|
| Add the marketplace | `claude plugin marketplace add <instance URL>/api/v24.3/downloads/aspen-code/marketplace` | `codex plugin marketplace add aspen-crm/aspen-code --ref release/<x.y.z>` |
| Install | `claude plugin install aspen-code@aspen-code` | `codex plugin add aspen-code@aspen-code` |
| Update | automatic, with `autoUpdate` on (below) | `codex plugin marketplace upgrade aspen-code` |

**Claude Code follows the instance.** The marketplace the instance serves names the branch of its
own release, `release/<x.y.z>`, so when the instance moves to another release the next marketplace
update moves the plugin with it. Turn auto-update on for it: in `~/.claude/settings.json`, add
`"autoUpdate": true` beside the `source` that `marketplace add` wrote under
`extraKnownMarketplaces.aspen-code`. An instance folder made by `aspen init` declares the same
marketplace with auto-update on in its `.claude/settings.json`, which takes precedence over the
user's own settings. A marketplace added from GitHub has to be removed before the instance's can be
added under the same name: `claude plugin marketplace remove aspen-code` (it uninstalls the
plugin), then add and install as above.

**Codex** has no URL marketplaces and no auto-update, so it installs from the release's branch
(the setup guide each instance serves names it). When the instance serves another release, the
session-start note has the model move the plugin to it.

**Already have `aspen-code@aspen`?** That is an older copy of this plugin. Uninstall it first
or you will have two sets of Aspen skills:
`/plugin uninstall aspen-code@aspen`, or `codex plugin remove aspen-code@aspen`.

No git? Claude Code can add `https://raw.githubusercontent.com/aspen-crm/aspen-code/main/setup/marketplace.json`
instead, which installs the latest release zip; [setup/README.md](setup/README.md) covers Codex.

Then start a **new** session. In Codex, review and trust the plugin's hooks (plugin install does
not trust hooks, and an update with a new hook asks again); without them the skills still work,
and the model checks the CLI itself. The hooks and setup scripts are JavaScript that needs
Node.js `^24.11.1` on PATH, the version the UI tooling needs.

Try: *"Set me up to build on my Aspen instance."*

## Develop

This repository is published from Aspen's source tree: its branches are written by the publish
job, not by pull requests.

To try a change locally: `claude --plugin-dir ./plugins/aspen-code`, or point the marketplace at
a checkout (`/plugin marketplace add ~/path/to/aspen-code`).

## License

[Apache License 2.0](LICENSE).
