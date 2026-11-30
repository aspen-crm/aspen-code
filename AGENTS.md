# Working on aspen-code

The Claude Code + Codex plugins for the aspenup `aspen` CLI, in one marketplace: `aspen-code`
(skills, two read-only agents, the hooks) and two add-ons that depend on it,
`aspen-instance-migration` and `aspen-salesforce-migration`, all in `plugins/`. See
[README.md](README.md) for what ships.

## Rules

- **The CLI is the authority.** Every verb, flag and path a skill states must be one the current
  CLI has: check `aspen <command> --help`, and when behavior matters, the CLI source
  (`app/server/packages/aspen/src` in x-platform, at the pinned release). If a skill disagrees
  with the CLI, fix the skill.
- **The instance directory's `AGENTS.md` (written by `aspen init`) owns layout and naming.**
  Skills point to it and add only what it does not say; don't restate it in a way that can drift.
- **Never teach a CLI shape that does not exist** (`metacode/`, `.aspen/bin/aspen` in the
  folder, `./ac validate`, `aspen download`, API-key login). Nothing checks this for you; read
  `aspen --help`.
- **The model never handles a credential.** It runs OAuth `aspen login` with `--agent no` and
  `ASPEN_INTERACTIVE=1` (`getting-started` §2): the user approves in the browser and the token
  goes to the OS keyring. Never `--api-key`.
  `instance-migration` signs in through the browser once per instance (`scripts/signin.mjs`): a
  background process keeps the token in memory, behind a socket in a 0700 directory, until an hour
  passes with no command or `signout`, then revokes it. It is never written to disk.
- **Every skill is routed from `using-aspen`**, and its frontmatter `description` says *when* to
  use it. Keep bodies procedures, not essays.
- **Agents are read-only** — never give `schema-explorer` or `metadata-reviewer` Write/Edit.
- **Hooks stay offline, read-only and fail open**: they never run the CLI (the aspenup proxy can
  reach the network), never read a secret, and exit 0 with no output on any error. There are four:
  `session-start.mjs` (readiness note, the move into an instance folder, its `LESSONS.md`),
  `guard-instance.mjs` (right binary, folder and instance for every `aspen` command, and
  `aspen init` only under `~/Aspen` without a confirm), `guard-ui.mjs` (design tokens, native
  controls and glyph icons on every write in `typescript/`, and a question when a write first
  declares a page, layout section or `custom_page` tab) and `guard-ui-shell.mjs` (the same checks
  after a shell command, which goes around `guard-ui.mjs`). Anything else the plugin enforces
  lives in skill prose.
- **Write for both hosts.** Codex reads these skills, the instance's `AGENTS.md` (not
  `CLAUDE.md`) and the hooks. A Claude Code tool name carries its Codex counterpart; an approval
  gate is one `Required:` line, which Codex treats as a hard stop; Codex specifics go in
  `using-aspen`'s "In Codex" section.
- **Installing is consented, planned and idempotent.** `install-deps.mjs` prints its plan by
  default, installs project dependencies only with `--run` and machine-wide tools only with
  `--machine`, and skips anything already satisfied. Keep new install steps to that shape.
- **One pinned x-platform release.** `plugins/aspen-code/xplatform.json` (written by
  `scripts/pin-xplatform.mjs` from a release branch) is the release every skill is verified
  against: CLI, metadata, App API, Rust toolchain, SDK crate and npm packages. Check a claim
  against that ref's source (`git show origin/release/<x.y.z>:<path>`), not `main`. Never
  hand-edit the pin; re-pin, then re-verify the skills. `main` follows the newest release; each
  release shipped keeps a `release/<x.y.z>` branch (the release workflow moves it), and a fix for
  an older release goes on that branch, never through `main`.
- **Plugins read only their own folder.** A file two plugins need is copied, never linked:
  `scripts/sync-shared.mjs` lists each source and its copies (the pin, the migration loader and
  its mapping format). Edit the source, run it; the validator fails on a stale copy.
- **One version for every plugin**, bumped in both manifests of each on every shipped change.

## Verify before "done"

```sh
node scripts/validate.mjs
node --test plugins/*/test/*.test.mjs
claude plugin validate . && for p in plugins/*/; do claude plugin validate "$p"; done
```

A skill change that states CLI behavior is verified against the CLI (help, source, or a real run
on a dev instance), not from memory — say which in the PR.
