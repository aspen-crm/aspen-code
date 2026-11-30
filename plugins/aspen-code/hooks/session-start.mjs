#!/usr/bin/env node
// SessionStart: tell the model, before the first prompt, whether this machine can build on Aspen.
//
// Three facts decide the first thing a session should do, and all three are on disk:
//
//   1. Is the aspen CLI installed?        PATH, then aspenup's own proxy dir (~/.aspen/bin).
//   2. Is anyone logged in, and to what?  The `instance` field of aspen's credentials.json.
//                                         The secret is in the OS keyring (or, only if the
//                                         user chose file storage, here too); we read nothing
//                                         but `instance`.
//   3. Is the session in an instance      `.aspen/config.toml`, which `aspen init` writes,
//      directory, and for which instance? in the working directory or one above it.
//
// A found CLI is not a current CLI: whenever it is found and the note speaks, it asks for
// `aspenup self update` (the launcher, a no-op when already the promoted release) and, in an
// instance directory, `aspenup update` (the toolchain that instance serves). The hook itself
// stays offline, so it cannot tell whether an update exists -- the commands answer that.
//
// In an instance directory the note also compares two releases, both read from disk: the one
// this plugin's skills are verified against (`xplatform.json`, written by
// scripts/pin-xplatform.mjs) and the one the directory's instance last reported serving
// (aspenup's `version-check.json`: instance URL to pversion, no secret). When they differ the
// skills may be wrong for that instance, and the CLI and installed SDK are the authority.
//
// Missing CLI or missing login: say so, and route to `getting-started`, in every session --
// that is the onboarding prompt. Logged in to a different instance than the directory's: say
// so, because every `aspen move` would refuse. In an instance directory: route to `using-aspen`,
// and point at its `LESSONS.md`, which no host loads by itself. In the folder just above one
// (`~/Aspen` after `aspen init`): say the session has to move there, since neither host loads
// that folder's `AGENTS.md` from here. Otherwise: silent, so an unrelated repo never hears
// about Aspen.
//
// Offline and read-only by design. It never runs the CLI (the aspenup proxy can reach the
// network to resolve a toolchain) and never validates the token -- `aspen doctor` does that,
// and the skills run it. Fails quiet: a crash here must be quieter than the value it adds.

import { readFileSync, readdirSync, realpathSync, statSync } from 'node:fs'
import { delimiter, dirname, join } from 'node:path'
import { homedir } from 'node:os'
import { fileURLToPath, pathToFileURL } from 'node:url'

const isWindows = process.platform === 'win32'

// Each environment serves its installer and toolchains from `static-assets.<app domain>`, the app
// domain being the instance host's last two labels. A launcher fetches only from the CDN it was
// installed from, so the installer has to come from the instance's own environment.
export function cdnUrl (instance) {
  try {
    const labels = new URL(instance).hostname.split('.')
    return labels.length >= 2 ? `https://static-assets.${labels.slice(-2).join('.')}` : null
  } catch { return null }
}

// `aspen login` refuses OAuth when an agent drives it unless told a person is there to approve it
// in the browser: `--agent no` overrides the agent detection for this one command and
// ASPEN_INTERACTIVE=1 the terminal detection (the CLI's own overrides, for a harness driving the
// browser hand-off). `--credential-store keyring` keeps it from asking whether to fall back to a
// file, which no agent can answer. The token goes from the browser to the keychain; the model sees
// only the authorize URL and the result.
export const loginCommand = (url) => isWindows
  ? `$env:ASPEN_INTERACTIVE='1'; aspen login -i ${url} --agent no --credential-store keyring; Remove-Item Env:ASPEN_INTERACTIVE`
  : `ASPEN_INTERACTIVE=1 aspen login -i ${url} --agent no --credential-store keyring`

const installCommand = (cdn) => isWindows
  ? `irm ${cdn}/tooling/latest/cli/installer.ps1 | iex`
  : `curl --proto '=https' --tlsv1.2 -LsSf ${cdn}/tooling/latest/cli/installer.sh | sh -s -- -y --no-modify-path`

// Every x-platform release this plugin has shipped for keeps a `release/<x.y.z>` branch (the
// release workflow moves it to each tag pinned to that release), so an instance on another
// release can follow the copy verified for it. Removing the marketplace uninstalls the plugin,
// hence the install after the add.
export const repinCommands = (release) =>
  `Claude Code: \`claude plugin marketplace remove aspen-code\`, then \`claude plugin marketplace add aspen-crm/aspen-code#release/${release}\` ` +
  `(no git: \`https://raw.githubusercontent.com/aspen-crm/aspen-code/release/${release}/setup/marketplace.json\`), then \`claude plugin install aspen-code@aspen-code\`; ` +
  `Codex: \`codex plugin marketplace remove aspen-code\`, then \`codex plugin marketplace add aspen-crm/aspen-code@release/${release}\`, then \`codex plugin add aspen-code@aspen-code\``

const nonBlank = (v) => (v && v.trim() ? v : null)
const isFile = (p) => { try { return statSync(p).isFile() } catch { return false } }
const isDir = (p) => { try { return statSync(p).isDirectory() } catch { return false } }

// Where the CLI is, or null. aspenup puts its `aspen` proxy in $ASPEN_HOME/bin (default
// ~/.aspen/bin). On macOS/Linux the installer leaves PATH alone (--no-modify-path), and a session
// started before the install has the old PATH either way, so the proxy dir is checked directly as well.
export function findCli (env = process.env, home = homedir()) {
  const names = isWindows ? ['aspen.exe', 'aspen.cmd', 'aspen'] : ['aspen']
  const onPath = (env.PATH || env.Path || '').split(delimiter).filter(Boolean)
  const proxies = join(nonBlank(env.ASPEN_HOME) || join(home, '.aspen'), 'bin')
  for (const [i, dir] of [...onPath, proxies].entries()) {
    for (const name of names) {
      const p = join(dir, name)
      if (isFile(p)) return { path: p, onPath: i < onPath.length }
    }
  }
  return null
}

// aspen keeps credentials.json in $ASPEN_CONFIG_DIR, else `aspen` under the platform config dir:
// %APPDATA% on Windows, $XDG_CONFIG_HOME or ~/.config elsewhere (macOS included).
export function credentialsPath (env = process.env, home = homedir()) {
  const configured = nonBlank(env.ASPEN_CONFIG_DIR)
  if (configured) return join(configured, 'credentials.json')
  const base = isWindows
    ? (nonBlank(env.APPDATA) || join(home, 'AppData', 'Roaming'))
    : (nonBlank(env.XDG_CONFIG_HOME) || join(home, '.config'))
  return join(base, 'aspen', 'credentials.json')
}

// The instance the CLI is logged in to, or null. One instance at a time: a new login replaces it.
export function loggedInInstance (path) {
  try {
    const instance = JSON.parse(readFileSync(path, 'utf8')).instance
    return typeof instance === 'string' && instance ? instance : null
  } catch { return null }
}

// The nearest directory at or above `cwd` holding `.aspen/config.toml`, and the instance it names.
export function instanceDir (cwd) {
  let dir = cwd
  for (;;) {
    const config = join(dir, '.aspen', 'config.toml')
    if (isFile(config)) {
      const m = /^\s*instance\s*=\s*"([^"]+)"/m.exec(readFileSync(config, 'utf8'))
      return { dir, instance: m ? m[1] : null }
    }
    const up = dirname(dir)
    if (up === dir) return null
    dir = up
  }
}

// Instance directories directly inside `cwd` — where `aspen init --dir <cwd>` puts one.
export function childInstanceDirs (cwd) {
  let entries = []
  try { entries = readdirSync(cwd, { withFileTypes: true }) } catch { return [] }
  return entries
    .filter((e) => e.isDirectory() && !e.name.startsWith('.') && isFile(join(cwd, e.name, '.aspen', 'config.toml')))
    .map((e) => join(cwd, e.name))
}

// What this instance directory still needs installed before it builds — read from disk only:
// the npm SDK under typescript/node_modules, cargo, the Rust toolchain rust-toolchain.toml pins (in
// RUSTUP_HOME), and Node on PATH. `aspen init` installs none of them.
export function missingDependencies (dir, env = process.env, home = homedir()) {
  const missing = []
  const onPath = (name) => (env.PATH || env.Path || '').split(delimiter).filter(Boolean)
    .some((d) => [name, `${name}.exe`, `${name}.cmd`].some((n) => isFile(join(d, n))))
  const rust = join(dir, 'rust')
  if (isDir(rust)) {
    const cargoHome = nonBlank(env.CARGO_HOME) || join(home, '.cargo')
    if (!onPath('cargo') && !['cargo', 'cargo.exe'].some((n) => isFile(join(cargoHome, 'bin', n)))) {
      missing.push('Rust (rustup)')
    } else {
      let channel = null
      try { channel = /^\s*channel\s*=\s*"([^"]+)"/m.exec(readFileSync(join(rust, 'rust-toolchain.toml'), 'utf8'))?.[1] ?? null } catch {}
      const toolchains = join(nonBlank(env.RUSTUP_HOME) || join(home, '.rustup'), 'toolchains')
      let names = []
      try { names = readdirSync(toolchains) } catch {}
      if (channel && !names.some((n) => n === channel || n.startsWith(`${channel}-`))) missing.push(`Rust ${channel} (pinned by rust/rust-toolchain.toml)`)
    }
  }
  const ts = join(dir, 'typescript')
  if (isFile(join(ts, 'package.json'))) {
    if (!onPath('node')) missing.push('Node')
    if (!isDir(join(ts, 'node_modules', '@aspen-crm', 'sdk'))) missing.push("typescript/'s npm packages")
  }
  return missing
}

// The name the CLI knows an instance by: the
// domain/instance its URL path names, or its host when the path is empty. A vanity host and the
// canonical one are the same instance to it.
const localName = (url) => {
  try { const u = new URL(url); return (u.pathname.replace(/^\/+|\/+$/g, '') || u.hostname).toLowerCase() } catch { return url.replace(/\/+$/, '').toLowerCase() }
}
export const sameInstance = (a, b) => localName(a) === localName(b)

// The x-platform release this plugin is pinned to, or null.
export function pin (path = join(dirname(fileURLToPath(import.meta.url)), '..', 'xplatform.json')) {
  try { return JSON.parse(readFileSync(path, 'utf8')) } catch { return null }
}

// The release (`26.4.1`) the instance last reported serving to aspenup, or null when it never
// has. A local build reports 99.9.9, which names no release.
export function servedRelease (instance, env = process.env, home = homedir()) {
  try {
    const checks = JSON.parse(readFileSync(join(nonBlank(env.ASPEN_HOME) || join(home, '.aspen'), 'version-check.json'), 'utf8'))
    const seen = Object.entries(checks).find(([url]) => sameInstance(url, instance))?.[1]
    const release = /^(\d+\.\d+\.\d+)(?:-|$)/.exec(seen?.pversion ?? '')?.[1]
    return release && release !== '99.9.9' ? release : null
  } catch { return null }
}

export function context ({ cwd = process.cwd(), env = process.env, home = homedir(), pinned = pin() } = {}) {
  const cli = findCli(env, home)
  if (!cli) {
    const cdn = cdnUrl(instanceDir(cwd)?.instance)
    return [
      'The Aspen CLI is not installed on this machine, so no Aspen work can happen yet.',
      'At the first opportunity, tell the user and offer to set it up: invoke the `getting-started` skill.',
      cdn
        ? `The installer for this directory's instance (${isWindows ? 'PowerShell' : 'macOS/Linux'}): \`${installCommand(cdn)}\``
        : `The installer comes from the instance's environment, \`https://static-assets.<app domain>\` (the instance host's last two labels), so ask for the instance URL first (${isWindows ? 'PowerShell' : 'macOS/Linux'}): \`${installCommand('https://static-assets.<app domain>')}\``
    ].join('\n')
  }

  const lines = []
  if (!cli.onPath) {
    lines.push(`The Aspen CLI is installed at \`${cli.path}\` but this session's PATH does not have it yet. Run it by that full path; don't suggest a PATH or shell-profile change.`)
  }

  const aspenup = join(dirname(cli.path), isWindows ? 'aspenup.exe' : 'aspenup')
  const update = (inInstance) => inInstance
    ? `Before the first Aspen command this session, bring the CLI up to date: \`${aspenup} self update\` (the launcher; a no-op when current), then \`${aspenup} update\` here (installs the aspen toolchain this instance serves). Ask first; say what changed.`
    : `Before the first Aspen command this session, bring the CLI up to date: \`${aspenup} self update\` (a no-op when already current). Ask first; say what changed.`

  const instance = loggedInInstance(credentialsPath(env, home))
  const here = instanceDir(cwd)
  if (!instance) {
    lines.push(
      'The Aspen CLI is installed but not signed in to any instance.',
      'At the first opportunity, sign in with OAuth: invoke the `getting-started` skill (step 2).',
      `You run \`${loginCommand('<instance URL>')}\` with a timeout of at least 6 minutes; the user approves in the browser it opens.`
    )
    if (here?.instance) lines.push(`This directory belongs to \`${here.instance}\` — that is the URL to sign in to.`)
    lines.push(update(false))
    return lines.join('\n')
  }

  if (!here) {
    const below = childInstanceDirs(cwd)
    if (below.length) {
      const named = below.map((d) => `\`${d}\``).join(', ')
      lines.push(
        `This session is in \`${cwd}\`, the folder above the Aspen instance folder${below.length > 1 ? 's' : ''} ${named}. That folder's \`AGENTS.md\` and \`LESSONS.md\` are not loaded from here.`,
        `Before any change to an instance, ask the user to start a new session in its folder (Claude Code: \`claude\` from that folder; Codex: a new thread with that folder as its project), and invoke the \`using-aspen\` skill there. Until then, read its \`AGENTS.md\` first and run each \`aspen\` command as \`cd <instance folder> && …\`.`
      )
    }
    return lines.join('\n')
  }

  lines.push(`You are in the Aspen instance directory \`${here.dir}\`. For any change to this instance, invoke the \`using-aspen\` skill first.`)
  if (isFile(join(here.dir, 'LESSONS.md'))) {
    lines.push(`This instance keeps lessons from earlier sessions in \`${join(here.dir, 'LESSONS.md')}\`: read it before building.`)
  }
  lines.push(update(true))
  const served = here.instance && pinned?.release ? servedRelease(here.instance, env, home) : null
  if (served && served !== pinned.release) {
    lines.push(
      `This instance serves x-platform ${served}, but this plugin is pinned to ${pinned.release}: its skills' CLI, SDK, metadata and API facts are verified for ${pinned.release} only. Where a skill disagrees with \`aspen <command> --help\`, \`aspen doctor\` or the installed SDK, those win; tell the user once.`,
      `The copy of this plugin verified for ${served} is on its \`release/${served}\` branch. Offer to switch to it, then start a new session: ${repinCommands(served)}. If that add fails, no copy is verified for ${served} yet: add \`aspen-crm/aspen-code\` back and install again.`
    )
  }
  const deps = missingDependencies(here.dir, env, home)
  if (deps.length) {
    lines.push(`Build dependencies not installed yet: ${deps.join(', ')}. Offer to install them before any compile — \`getting-started\` step 4 (its \`install-deps.mjs\` shows the plan first).`)
  }
  if (here.instance && !sameInstance(here.instance, instance)) {
    lines.push(
      `The CLI is signed in to \`${instance}\`, but this directory belongs to \`${here.instance}\`, so every \`aspen move\` here will refuse.`,
      `Before any deploy, tell the user that signing in again replaces the current login, then sign in to this directory's instance: \`${loginCommand(here.instance)}\` (\`getting-started\` step 2).`
    )
  }
  return lines.join('\n')
}

function main () {
  let text = ''
  try { text = context() } catch { text = '' }
  if (text) {
    process.stdout.write(JSON.stringify({
      hookSpecificOutput: { hookEventName: 'SessionStart', additionalContext: text }
    }))
  }
  process.exit(0)
}

// Compare through realpath: argv[1] is the raw invoked path, import.meta.url is resolved, and a
// plain string compare is false on Windows, on paths with spaces and through symlinks.
function invokedDirectly () {
  const argv = process.argv[1]
  if (!argv) return false
  if (import.meta.url === pathToFileURL(argv).href) return true
  try { return import.meta.url === pathToFileURL(realpathSync(argv)).href } catch { return false }
}

if (invokedDirectly()) main()
