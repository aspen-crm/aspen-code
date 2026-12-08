# Set up Aspen Code

This page is written for **Claude Code or Codex** to follow. It installs the `aspen-code` plugin
and the Aspen CLI, and gets the user logged in. A person can follow it too.

**Give your agent this prompt** (start `claude` or `codex` in the folder where your Aspen project
should live, e.g. `~/Aspen`). The **Customize with AI** task on your instance's home page copies it
with your instance URL filled in:

```text
Download `<instance URL>/api/v24.3/downloads/aspen-code/setup` and its SHA-256 checksum from `<instance URL>/api/v24.3/downloads/aspen-code/setup/sha256` with `curl -fsSL` (use curl.exe on Windows). If the guide's SHA-256 does not match the checksum, stop and tell me. Otherwise read the whole guide and follow its setup steps. My Aspen instance URL is <instance URL>.
```

Your instance serves the copy of this guide for its own release, from the same place as the CLI.

---

## For the agent

Follow the steps in order. Each step ends with a check; run it. Ask before anything that installs
software or changes the user's configuration, and say what it will do. Never ask for, type, or
print a password, token or API key.

First work out two things:
- **The host:** Claude Code (`CLAUDECODE` is set) or Codex (`CODEX_THREAD_ID` or `CODEX_SANDBOX`
  is set). If unsure, ask.
- **The OS:** macOS/Linux, or Windows (PowerShell).
- **Node.js:** the plugin's hooks and scripts need Node.js `^24.11.1` on PATH, the version the UI
  tooling needs. If `node --version` fails or misses it, have the user install it first (with nvm,
  fnm, Homebrew or the installer from https://nodejs.org) and start a new session.

**Ask for the instance URL** unless the user already gave it: `https://<host>/<domain>/<instance>`,
the instance's address in the browser up to the instance name. Ask once, early; the plugin
(step 1), the CLI download (step 2) and the login all need it.

### 1. Install the plugin

**Claude Code** installs it from the marketplace your instance serves, which names the plugin built
for the instance's release and moves with the instance when it upgrades:

```sh
claude plugin marketplace add <instance URL>/api/v24.3/downloads/aspen-code/marketplace
claude plugin install aspen-code@aspen-code
```

Then turn auto-update on for it, so each new build arrives without anyone asking: in
`~/.claude/settings.json` (or `$CLAUDE_CONFIG_DIR/settings.json` when that is set), add
`"autoUpdate": true` beside the `source` that `marketplace add` just wrote under
`extraKnownMarketplaces.aspen-code`. Tell the user what you changed.

- **`marketplace add` refuses because `aspen-code` is already there from another source:** it was
  added from GitHub. Remove it with `claude plugin marketplace remove aspen-code` (this
  uninstalls the plugin), then run the two commands above.
- **The install fails because the branch `release/26.4.2` does not exist:** that
  release isn't published yet. Remove the marketplace, install from GitHub `main` with
  `claude plugin marketplace add aspen-crm/aspen-code` and the install command, and tell the user.

**Codex** has no URL marketplaces or auto-update, so it installs from the release's GitHub branch,
`release/26.4.2`:

```sh
codex plugin marketplace add aspen-crm/aspen-code --ref release/26.4.2
codex plugin add aspen-code@aspen-code
```

If `marketplace add` says the branch does not exist, that release isn't published yet: run it
without `--ref release/26.4.2`, which installs from GitHub `main`, and tell the user.

**If `marketplace add` fails because git is missing:** download the plugin (it fetches only from
`github.com`), then run the commands with `~/.aspen-code` in place of the marketplace (Codex: in
place of `aspen-crm/aspen-code`, with no `--ref`). A plugin installed this way does not update
itself.

macOS / Linux:

```sh
rm -rf ~/.aspen-code && mkdir -p ~/.aspen-code && curl -fsSL https://github.com/aspen-crm/aspen-code/archive/refs/heads/release/26.4.2.tar.gz | tar -xz -C ~/.aspen-code --strip-components=1
```

Windows (PowerShell):

```powershell
Remove-Item -Recurse -Force "$HOME\.aspen-code" -ErrorAction SilentlyContinue; New-Item -ItemType Directory "$HOME\.aspen-code" | Out-Null; curl.exe -fsSL -o "$env:TEMP\aspen-code.tar.gz" https://github.com/aspen-crm/aspen-code/archive/refs/heads/release/26.4.2.tar.gz; tar -xzf "$env:TEMP\aspen-code.tar.gz" -C "$HOME\.aspen-code" --strip-components=1
```

If the download fails with a 404, that release isn't published yet: download again with
`refs/heads/main` in place of `refs/heads/release/26.4.2`, and tell the user. Any other
failure is network or proxy trouble. Say so and stop.

**Check:** `claude plugin list` (or `codex plugin list`) shows `aspen-code@aspen-code`, enabled, at
a version that starts with `26.4.2`, or any version when it came from `main`.
If the list also shows `aspen-code@aspen`, an older copy with the same skill names,
ask to remove it: `claude plugin uninstall aspen-code@aspen` (Codex: `codex plugin remove
aspen-code@aspen`). Remove only that plugin; removing the `aspen` marketplace uninstalls everything
from it.

Already installed? Move it to this instance's marketplace and release.

| Host | Commands |
|---|---|
| Claude Code | When `claude plugin marketplace list` shows `aspen-code` from this instance's marketplace URL: `claude plugin marketplace update aspen-code`, then `claude plugin update aspen-code@aspen-code`. Otherwise remove it and install as above, then turn auto-update on |
| Codex | `codex plugin marketplace remove aspen-code`, `codex plugin marketplace add aspen-crm/aspen-code --ref release/26.4.2`, then `codex plugin add aspen-code@aspen-code` |

If an update reports "already at the latest version" but the version is older than the latest
release, reinstall: `claude plugin uninstall aspen-code@aspen-code`, then `claude plugin install
aspen-code@aspen-code` (Codex: `codex plugin remove`, then `codex plugin add`).

Codex installed from the download? Re-run the download first, in place of the upgrade.
Restart Claude Code or Codex afterwards.

### 2. Install or update the Aspen CLI

**The CLI comes from the instance's environment**, whose download host is `<cdn>`.
The CLI only fetches toolchains from the host it was installed from, so a copy installed from
another environment can't serve this instance. A copy of this guide that shows `<cdn>` there,
like the one on GitHub, did not come from the instance: fetch the instance's own with
`curl -fsSL <instance URL>/api/v24.3/downloads/aspen-code/setup` and follow that one instead.

Is it installed? Check with `aspen --version`, or by its full path `~/.aspen/bin/aspen --version`
(Windows: `& "$HOME\.aspen\bin\aspen.exe" --version`).

**Installed:** check where it came from: `~/.aspen/bin/aspenup show` prints a `cdn:` line.
- It is `<cdn>`: update it. It prints "already the promoted release" when there's nothing to do.

  ```sh
  ~/.aspen/bin/aspenup self update
  ```
- It names another host: it was installed from a different environment. Tell the user, and with
  their go-ahead re-run the installer below, which re-points it.

**Not installed:** tell the user it downloads from the instance's environment and installs to
`~/.aspen`, leaving their shell profile and PATH alone. Then, with their go-ahead, run it. The
instance redirects to its own environment's installer:

macOS / Linux:

```sh
curl --proto '=https' --tlsv1.2 -LsSf <instance URL>/api/v24.3/downloads/cli/installer/shell | sh -s -- -y --no-modify-path
```

Windows (PowerShell):

```powershell
& ([scriptblock]::Create((irm <instance URL>/api/v24.3/downloads/cli/installer/powershell))) -Yes -NoModifyPath
```

If the host refuses to run the installer, hand the user the command for their OS and ask them to
run it in their own terminal. Then wait.

**Check:** `~/.aspen/bin/aspen --version` prints a version. This session's PATH predates the
install, so use the full path for the rest of this session. Don't suggest a PATH or shell-profile
change, even when the installer prints one.

### 3. Run the login for the user to approve

`aspen login` signs in with OAuth in a browser. Under an agent the CLI refuses it unless told the
user is there to approve: `--agent no` and `ASPEN_INTERACTIVE=1` say so, for this one command.
**Never use an API key.** Tell the user a browser will open for them to log in and approve, then
run this, filled in, with a timeout of at least 6 minutes (the CLI waits up to 5):

macOS / Linux:

```sh
ASPEN_INTERACTIVE=1 ~/.aspen/bin/aspen login -i https://<host>/<domain>/<instance> --agent no --credential-store keyring
```

Windows (PowerShell):

```powershell
$env:ASPEN_INTERACTIVE='1'; & "$HOME\.aspen\bin\aspen.exe" login -i https://<host>/<domain>/<instance> --agent no --credential-store keyring; Remove-Item Env:ASPEN_INTERACTIVE
```

If the browser doesn't open, give the user the URL the CLI prints. It ends with "Login
succeeded". If it fails because the machine has no keychain (headless Linux), give the user
`aspen login -i <url>` to run in their own terminal (VS Code: **Terminal → New Terminal**) and
wait.

**Check:** the `instance` field of `~/.config/aspen/credentials.json` (Windows:
`%APPDATA%\aspen\credentials.json`) names that instance. Read only that field; the secret is in
the OS keychain, or in this file only if the user chose file storage.

### 4. Load the plugin, then the first prompt

No restart is needed. Tell the user:

1. **Load the plugin** with `/reload-plugins`.
   - **Codex:** type `/new` instead, to start a new thread, which picks up the plugin. When asked,
     review and **trust** the Aspen Code hooks. They run the setup checks and make sure every
     `aspen` command uses the right CLI, folder and instance.
2. **After reloading plugins**, send this as your next prompt:

   ```text
   Set me up to build on my Aspen instance at https://<host>/<domain>/<instance>.
   ```

The plugin takes it from there:
- **Creates the instance folder** with `aspen init`, in `~/Aspen` unless you name another place.
- **Installs the build dependencies:** the Rust toolchain and crates, Node, and the npm packages,
  showing the plan and asking first.
- **Checks everything** with `aspen doctor`.

- **Moves the session** into the new instance folder (`~/Aspen/<domain>_<instance>`). When the
  session can't move, it asks you to open a new one there: in Claude Code, run `claude` from that
  folder; in Codex, whose threads stay in the folder they started in, add the folder as a project
  and start a new thread in it. Build only in that session.

Then describe the change you want, e.g. *"Add
a renewal date and an auto-renew flag to accounts, and show them on the account layout."*

---

## Troubleshooting

| Symptom | Fix |
|---|---|
| `marketplace add` fails | Another source under the same name: remove it first (step 1). Without git: use the download in step 1. A missing branch: install from `main` (step 1). Otherwise GitHub is unreachable from this network |
| Two copies of each Aspen skill | The older `aspen-code@aspen` is still installed: remove it (step 1's check) |
| `aspen: command not found` right after installing | Use the full path, `~/.aspen/bin/aspen` |
| `aspen login` says "Interactive login is not supported" | It ran under an agent without `--agent no` and `ASPEN_INTERACTIVE=1`: use the step 3 command |
| npm fails with `E401` / "Unable to authenticate" | `typescript/package-lock.json` was resolved through a private mirror. When the plugin asks, let it delete the lockfile and `node_modules` and re-install from public npm |
