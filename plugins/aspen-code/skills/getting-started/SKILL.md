---
name: getting-started
description: Use when the aspen CLI is missing or out of date, not logged in or logged in to the wrong instance, there is no instance directory yet, or its build dependencies (Rust toolchain, crates, Node, npm packages) are missing, such as a fresh machine, a first session, or when the session-start note says so.
---

# Getting started

Six steps, each ending in a check. Start at the first one not yet done; the session-start note
usually says which.

## 1. Install or update the CLI with consent

**Installed already: update it**, since a found CLI is often behind the promoted release:

```sh
aspenup self update     # the launcher → the promoted release ("already the promoted release" when current)
aspenup update          # in an instance directory: the aspen toolchain that instance serves
```

`self update` never changes which `aspen` runs; in an instance directory the proxy runs the
toolchain that instance serves. Don't install a newer toolchain than the instance serves; that is
the `instance.cli-matches-instance` mismatch. Report the versions before and after, then step 2.

**Not installed:** the CLI ships as **aspenup**, a launcher that installs `aspen` and `aspenc` and
later fetches each instance's toolchain, always from the environment it was installed from. So
install it from the instance itself, whose installer route redirects to its own environment, on
any domain. Ask for the instance URL if you don't have it. An existing install can't serve this
instance when the `cdn:` host `aspenup show` prints differs from the `location:` host of
`curl -sI <instance URL>/api/v24.3/downloads/cli/installer/shell`; tell the user and, with
consent, reinstall.

Say what it does (downloads from the instance's environment, installs to `~/.aspen`).
**Required:** ask before running it:

```sh
curl --proto '=https' --tlsv1.2 -LsSf <instance URL>/api/v24.3/downloads/cli/installer/shell | sh -s -- -y --no-modify-path
```

```powershell
& ([scriptblock]::Create((irm <instance URL>/api/v24.3/downloads/cli/installer/powershell))) -Yes -NoModifyPath
```

`-y`/`-Yes` answers the installer's own prompt (the user's consent to you is the confirmation) and
`--no-modify-path`/`-NoModifyPath` leaves the shell profile and PATH alone. A 404 means the
instance predates that route: run the same command with
`https://static-assets.<last two labels of the instance host>/tooling/latest/cli/installer.sh`
(`installer.ps1` on Windows) in place of the route. If the host blocks the
command, don't work around it: give the user the command for their OS to run in a terminal and
wait for them.

**Check:** `~/.aspen/bin/aspen --version` (Windows: `& "$HOME\.aspen\bin\aspen.exe" --version`).
This session's PATH predates the install, so use that full path for the rest of the session. Don't
suggest a PATH or shell-profile change, even when the installer prints one.

## 2. Run the login for the user to approve in the browser

`aspen login` is OAuth in a browser. Under an agent it refuses ("Interactive login is not
supported (an agent is driving this invocation)") unless told the user is there: `--agent no`
overrides the agent detection for that command, `ASPEN_INTERACTIVE=1` the terminal detection.
Never pass `--api-key`/`-k`; the guard hook refuses any other shape of `aspen login`.

The instance URL looks like `https://<host>/<domain>/<instance>` (the browser address minus
anything after the instance name). Tell the user a browser will open for them to log in and
approve, then run it with a timeout of at least 6 minutes (the CLI waits up to 5):

```sh
ASPEN_INTERACTIVE=1 aspen login -i https://<host>/<domain>/<instance> --agent no --credential-store keyring
```

```powershell
$env:ASPEN_INTERACTIVE='1'; aspen login -i https://<host>/<domain>/<instance> --agent no --credential-store keyring; Remove-Item Env:ASPEN_INTERACTIVE
```

- **No browser opened:** give the user the "Open this URL to log in…" URL it printed; it holds no
  secret.
- **"Login succeeded"** ends it; the token went to the OS keyring. Don't add `--debug`.
- **No keyring** (headless Linux): `--credential-store keyring` makes it fail rather than offer
  the credentials file. Have the user run
  `aspen login -i <url>` in their own terminal, where the CLI can ask them.
- **Denied or timed out:** say so and offer to run it again.

The CLI holds one login at a time; say so before logging in while it is logged in elsewhere.

**Check:** `aspen doctor` in the instance directory reports `instance.logged-in` and
`instance.credential-accepted` as `ok`. Before a directory exists, read only the `instance` field
of `~/.config/aspen/credentials.json` (Windows: `%APPDATA%\aspen\credentials.json`).

## 3. Create the instance directory with `aspen init`

It needs the login and creates a folder named after the instance **under** the directory you give
it. Always `aspen init --dir ~/Aspen` (Windows: `$HOME\Aspen`), which creates
`~/Aspen/<domain>_<instance>` (`<dir>` below) unless the user names another parent folder. Never
let it default to the folder this session started in: an instance buried in an unrelated project
is one the next session can't find. A guard hook asks before any other location.

It refuses only when that folder already holds files and no `.aspen/config.toml`, and never
overwrites a file you authored; run again from inside an instance directory, it completes a fresh
clone or refreshes `platform/` and `active/`. The layout is in the *Aspen CLI Developer Guide*
(`aspen-docs`). Stay where you are until step 6.

**Check:** `<dir>/.aspen/config.toml` exists and names the instance you logged in to.

## 4. Install the project's dependencies

`aspen init` installs nothing. Building needs the Rust toolchain the crate pins (with
`wasm32-wasip2`) and its crates, and Node `^24.11.1` / npm `^11.6.2` plus `typescript/`'s
packages. The bundled script, resolved from this skill's directory, installs all of it but Node:

```sh
node "<this skill's dir>/scripts/install-deps.mjs" <dir>                   # the plan; changes nothing
node "<this skill's dir>/scripts/install-deps.mjs" <dir> --run             # the project's dependencies
node "<this skill's dir>/scripts/install-deps.mjs" <dir> --run --machine   # also rustup for this user
```

1. **Show the user the plan.** Its two types of step need separate consent: *project* (pinned
   Rust toolchain, `cargo fetch --locked`, `npm ci`/`npm install` in `typescript/`) and *machine*
   (rustup via rustup.rs or winget). The `node` step is the user's: the plugin's hooks and this
   script run on that Node, so when it is `manual`, hand the user the command its note gives
   and have them start a new session once `node --version` is in range.
2. **Run it** with `--run`, plus `--machine` only if the user agreed to it. Exit 0: all
   installed; 3: stopped at a step it wasn't allowed to do, or one printed `manual` (hand that to
   the user); 1: a step failed, and its line says why.
3. **npm** installs from public `registry.npmjs.org` whatever the user's `.npmrc` says; never edit
   `.npmrc`. If npm fails: a network that reaches only a mirror → `--configured-registry`; a TLS
   certificate error (a TLS-intercepting proxy) → the user sets `NODE_EXTRA_CA_CERTS` (for cargo,
   `CARGO_HTTP_CAINFO`) to the proxy's CA certificate, then re-run; never turn off certificate
   checks; a `package-lock.json` resolved through a mirror → ask, then delete it and
   `typescript/node_modules` and re-run.
4. The first `npm install` writes `typescript/package-lock.json`; suggest committing it.
5. rustup installs with `--no-modify-path`; don't suggest a PATH or shell-profile change. The
   script finds rustup in `~/.cargo/bin` itself. `aspen compile` and `aspen doctor` run `cargo`
   and `rustup` from PATH, so when `cargo` isn't on it, put `PATH="$HOME/.cargo/bin:$PATH"` in
   front of them. On Windows, Rust also needs the Visual Studio C++ Build Tools, which the script
   can't install; say so.

## 5. Check the directory with `aspen doctor`

```sh
aspen doctor --dir <dir>   # one {id, section, status, message, fix?} per finding
```

After step 4 every `toolchain.*`, `rust.*` and `typescript.*` check is `ok` except
`rust.component-built` and `typescript.bundle-built`, which warn until the first build. A failing
dependency check: re-run the script, which does only what is missing. Stop and tell the user on:

- `instance.cli-matches-instance`: CLI and instance on different releases (`diagnose`).
- `configuration.record-matches-login`: logged in to another instance; back to step 2 with this
  directory's URL.

## 6. Move the session into the new directory

The session has to run **in** `<dir>`: that is where the host loads its `AGENTS.md`, and where the
hooks know which instance the session builds.

- **Claude Code:** `cd <dir>`. **Check:** `pwd` in a separate command prints `<dir>`. If not, the
  host kept the session where it started (it does when `<dir>` is outside it).
- **Codex:** a thread stays in the folder it started in, so this one can't move.

When the session can't move, **Required:** stop here and ask the user to start a new session in
`<dir>` (Claude Code: `claude` from that folder; Codex: add `<dir>` as a project and start a new
thread in it), then send the first prompt there. Don't build in this one; until the user switches,
run each `aspen` command as `cd <dir> && …`.

Suggest `git init` and a first commit in `<dir>`.

Then `using-aspen`. Components created while testing can't be deleted yet: on a shared instance,
keep them few and clearly named.
