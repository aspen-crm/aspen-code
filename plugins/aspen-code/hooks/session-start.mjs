// SessionStart: tell the model, before the first prompt, whether this machine can build on Aspen.
//
// It speaks only in an Aspen instance folder or the folder directly above one, so an unrelated
// repo never hears about Aspen. There, three facts decide the first thing a session should do:
//
//   1. Is the aspen CLI installed?        PATH, then aspenup's own proxy dir (~/.aspen/bin).
//   2. Is anyone logged in, and to what?  The `instance` string of aspen's credentials.json,
//                                         read only when a note needs it. The file can also
//                                         hold the token (file storage); nothing else is taken.
//   3. Is the session in an instance      `.aspen/config.toml`, which `aspen init` writes, found
//      directory, and for which instance? the way the CLI finds it: up through the layout tiers.
//
// In an instance directory the note also compares two releases, both read from disk: the one
// this plugin's skills are verified against (`release.json`) and the one the directory's
// instance last reported serving (aspenup's `version-check.json`: instance URL to pversion, no
// secret). When they differ the skills may be wrong for that instance, so the note has the model
// update the plugin to the instance's release; until then the CLI and installed SDK are the
// authority.
//
// Missing CLI or missing login: say so, and route to `getting-started`. Logged in to a different
// instance than the directory's: say so, because every `aspen move` would refuse. In an instance
// directory: route to `using-aspen`, and point at its `LESSONS.md`, which no host loads by itself.
// In the folder just above one (`~/Aspen` after `aspen init`): say the session has to move there,
// since neither host loads that folder's `AGENTS.md` from here.
//
// Offline and read-only by design. It never runs the CLI (the aspenup proxy can reach the
// network to resolve a toolchain) and never validates the token -- `aspen doctor` does that,
// and the skills run it. Fails quiet: a crash here must be quieter than the value it adds.

import { readFileSync, readdirSync, realpathSync, statSync } from 'node:fs'
import { basename, delimiter, dirname, join, resolve } from 'node:path'
import { homedir } from 'node:os'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { finish } from './hook-io.mjs'
import { nodeNote, versionBefore } from './node-range.mjs'
                                       

const isWindows = process.platform === 'win32'

// Where the instance serves the CLI installers, which redirect to its own environment, and the
// plugin marketplace for its release.
export const downloadsUrl = (instance        , api        ) =>
  `${instance.replace(/\/+$/, '')}/api/v${api}/downloads`

// An instance from before the installer route serves it only from its environment's CDN:
// `static-assets.` on the last two labels of its host.
export function legacyCdnUrl (instance        ) {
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
export const loginCommand = (url        ) => isWindows
  ? `$env:ASPEN_INTERACTIVE='1'; aspen login -i ${url} --agent no --credential-store keyring; Remove-Item Env:ASPEN_INTERACTIVE`
  : `ASPEN_INTERACTIVE=1 aspen login -i ${url} --agent no --credential-store keyring`

// The Windows installer takes its switches only as a script block; `irm | iex` cannot pass them.
const installer = (shell        , powershell        , windows         ) => windows
  ? `& ([scriptblock]::Create((irm ${powershell}))) -Yes -NoModifyPath`
  : `curl --proto '=https' --tlsv1.2 -LsSf ${shell} | sh -s -- -y --no-modify-path`

export const installCommand = (instance        , api        , windows = isWindows) => {
  const downloads = downloadsUrl(instance, api)
  return installer(`${downloads}/cli/installer/shell`, `${downloads}/cli/installer/powershell`, windows)
}

export const legacyInstallCommand = (cdn        , windows = isWindows) =>
  installer(`${cdn}/tooling/latest/cli/installer.sh`, `${cdn}/tooling/latest/cli/installer.ps1`, windows)

const nonBlank = (v                    ) => (v && v.trim() ? v : null)
const isFile = (p        ) => { try { return statSync(p).isFile() } catch { return false } }
const isDir = (p        ) => { try { return statSync(p).isDirectory() } catch { return false } }

// The file names the CLI goes by on Windows, in lookup order.
export const CLI_NAMES = ['aspen.exe', 'aspen.cmd', 'aspen']

// Where the CLI is, or null. aspenup puts its `aspen` proxy in $ASPEN_HOME/bin (default
// ~/.aspen/bin). On macOS/Linux the installer leaves PATH alone (--no-modify-path), and a session
// started before the install has the old PATH either way, so the proxy dir is checked directly as well.
export function findCli (env = process.env, home = homedir(), windows = isWindows) {
  const names = windows ? CLI_NAMES : ['aspen']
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
// Only the `instance` string is parsed, never the rest of the file, which can hold the token.
export function loggedInInstance (path        ) {
  try {
    const text = readFileSync(path, 'utf8')
    const field = /(?<!\\)"instance"\s*:\s*("(?:[^"\\]|\\.)*")/.exec(text)?.[1]
    const instance          = field ? JSON.parse(field) : null
    return typeof instance === 'string' && instance ? instance : null
  } catch { return null }
}

                                                              

// The instance URL as the CLI would accept it (https, or http on loopback), or null. It is put in
// a command the model runs, so a URL carrying anything a shell treats specially is refused.
export function safeInstance (raw        )                {
  try {
    const url = new URL(raw)
    const loopback = url.hostname === 'localhost' || url.hostname === '[::1]' || /^127\./.test(url.hostname)
    if (!(url.protocol === 'https:' || (url.protocol === 'http:' && loopback))) return null
    if (url.username || url.password || url.search || url.hash || !/^[\w.~/-]*$/.test(url.pathname)) return null
    if (!/^(\[::1\]|[A-Za-z0-9.-]+)$/.test(url.hostname)) return null
    return url.origin + url.pathname
  } catch { return null }
}

// The tiers of an instance directory's layout, the only folders the CLI walks up through.
const LAYOUT_DIRS = new Set(['data', 'metadata', 'rust', 'typescript', '.aspen'])

// The instance directory `cwd` is, or sits in through a layout tier, as the CLI finds it from
// the physical working directory; and the instance it names.
export function instanceDir (cwd        )                     {
  let dir        
  try { dir = realpathSync.native(cwd) } catch { dir = resolve(cwd) }
  let through                = null
  for (;;) {
    const config = join(dir, '.aspen', 'config.toml')
    if ((through === null || LAYOUT_DIRS.has(basename(through))) && isFile(config)) {
      const m = /^\s*instance\s*=\s*"([^"]+)"/m.exec(readFileSync(config, 'utf8'))
      return { dir, instance: m?.[1] ? safeInstance(m[1]) : null }
    }
    const up = dirname(dir)
    if (up === dir) return null
    through = dir
    dir = up
  }
}

// Instance directories directly inside `cwd`, where `aspen init --dir <cwd>` puts one.
export function childInstanceDirs (cwd        ) {
  let entries = []
  try { entries = readdirSync(cwd, { withFileTypes: true }) } catch { return [] }
  return entries
    .filter((e) => e.isDirectory() && !e.name.startsWith('.') && isFile(join(cwd, e.name, '.aspen', 'config.toml')))
    .map((e) => join(cwd, e.name))
}

// The version of the package installed at `dir`, or null.
const installedVersion = (dir        ) => {
  try {
    const text = readFileSync(join(dir, 'package.json'), 'utf8')
    return (JSON.parse(text)                        ).version ?? null
  } catch { return null }
}

// The aspen-crm version pinned in `dir/Cargo.toml`, or null.
export function installedRustSdk (dir        ) {
  try {
    const text = readFileSync(join(dir, 'Cargo.toml'), 'utf8')
    const match = /^\s*aspen-crm\s*=\s*(?:"=?([^"]+)"|\{[^}\n]*\bversion\s*=\s*"=?([^"]+)")/m.exec(text)
    return match?.[1] ?? match?.[2] ?? null
  } catch { return null }
}

// Check the instance's build dependencies using only local files and the environment.
export function missingDependencies (dir        , env = process.env, home = homedir()) {
  const missing = []
  const onPath = (name        ) => (env.PATH || env.Path || '').split(delimiter).filter(Boolean)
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
      let names           = []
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

// The name the CLI knows an instance by, compared as it compares it: the domain/instance its URL
// path names, or its host when the path is empty. A vanity host and the canonical one are the same.
const localName = (url        ) => {
  try {
    const u = new URL(url)
    return u.pathname.replace(/^\/+|\/+$/g, '') || u.hostname
  } catch { return url.replace(/\/+$/, '') }
}
export const sameInstance = (a        , b        ) => localName(a) === localName(b)

                                                   
                           
                                                               
 

// The release this plugin is pinned to, or null.
export function pin (path = join(dirname(fileURLToPath(import.meta.url)), '..', 'release.json'))             {
  try { return JSON.parse(readFileSync(path, 'utf8'))        } catch { return null }
}

// How to move the plugin to the build for `release`, checking the build and its marketplace exist
// before removing anything, since a marketplace add refuses a second source under one name.
export function updateFor (instance        , release        , api        ) {
  const marketplace = `${downloadsUrl(instance, api)}/aspen-code/marketplace`
  return [
    `First check that build is published: \`git ls-remote --heads https://github.com/aspen-crm/aspen-code release/${release}\` prints a line. If it prints nothing, leave the plugin as it is and tell the user that release isn't published yet.`,
    `Claude Code: \`claude plugin marketplace update aspen-code\`, then \`claude plugin update aspen-code@aspen-code\` (and any other installed \`@aspen-code\` plugin in \`claude plugin list\`). If \`claude plugin list\` still shows a version not starting with ${release}, note every installed \`@aspen-code\` plugin, check that \`curl -fsS ${marketplace}\` prints JSON, and only then run \`claude plugin marketplace remove aspen-code\`, \`claude plugin marketplace add ${marketplace}\` and \`claude plugin install aspen-code@aspen-code\` (plus any other \`@aspen-code\` plugin that was installed). When the check fails with a 404, the instance predates that route: add \`aspen-crm/aspen-code@release/${release}\` in place of the URL.`,
    `Codex: \`codex plugin marketplace remove aspen-code\`, \`codex plugin marketplace add aspen-crm/aspen-code --ref release/${release}\`, then \`codex plugin add aspen-code@aspen-code\` (and any other installed \`@aspen-code\` plugin).`
  ].join(' ')
}

                                                          

// The release (`<x.y.z>`) the instance last reported serving to aspenup, or null when it never
// has. A local build reports 99.9.9, which names no release.
export function servedRelease (instance        , env = process.env, home = homedir()) {
  try {
    const checks = JSON.parse(readFileSync(join(nonBlank(env.ASPEN_HOME) || join(home, '.aspen'), 'version-check.json'), 'utf8'))                 
    const seen = Object.entries(checks).find(([url]) => sameInstance(url, instance))?.[1]
    const release = /^(\d+\.\d+\.\d+)(?:-|$)/.exec(seen?.pversion ?? '')?.[1]
    return release && release !== '99.9.9' ? release : null
  } catch { return null }
}

                          
                                                                                   
 

export function context ({ cwd = process.cwd(), env = process.env, home = homedir(), pinned = pin() }                 = {}) {
  const here = instanceDir(cwd)
  const below = here ? [] : childInstanceDirs(cwd)
  if (!here && !below.length) return ''

  const node = nodeNote(pinned?.ui?.node)
  const cli = findCli(env, home)
  if (!cli) {
    const instances = here ? [here.instance] : below.map((d) => instanceDir(d)?.instance)
    const known = instances.find(Boolean)
    const os = isWindows ? 'PowerShell' : 'macOS/Linux'
    const api = pinned?.api
    return [
      ...(node ? [node] : []),
      'The Aspen CLI is not installed on this machine, so no Aspen work can happen yet.',
      'At the first opportunity, tell the user and offer to set it up: invoke the `getting-started` skill.',
      ...(!api ? [] : known
        ? [`The installer for this directory's instance (${os}): \`${installCommand(known, api)}\`. If it fails with a 404, the instance predates that route: \`${legacyInstallCommand(legacyCdnUrl(known) ?? '<CDN>')}\`.`]
        : [`The installer comes from the instance itself, so ask for the instance URL first (${os}): \`${installCommand('<instance URL>', api)}\`. If it fails with a 404, the instance predates that route: use its CDN, \`static-assets.\` on the last two labels of its host: \`${legacyInstallCommand('https://static-assets.<app domain>')}\`.`])
    ].join('\n')
  }

  const lines = node ? [node] : []
  if (!cli.onPath) {
    lines.push(`The Aspen CLI is installed at \`${cli.path}\` but this session's PATH does not have it yet. Run it by that full path; don't suggest a PATH or shell-profile change.`)
  }

  const instance = loggedInInstance(credentialsPath(env, home))
  if (!instance) {
    lines.push(
      'The Aspen CLI is installed but not logged in to any instance.',
      'At the first opportunity, log in with OAuth: invoke the `getting-started` skill (step 2).',
      `You run \`${loginCommand('<instance URL>')}\` with a timeout of at least 6 minutes; the user approves in the browser it opens.`
    )
    if (here?.instance) lines.push(`This directory belongs to \`${here.instance}\`, the instance to log in to.`)
    return lines.join('\n')
  }

  if (!here) {
    const named = below.map((d) => `\`${d}\``).join(', ')
    lines.push(
      `This session is in \`${cwd}\`, the folder above the Aspen instance folder${below.length > 1 ? 's' : ''} ${named}. That folder's \`AGENTS.md\` and \`LESSONS.md\` are not loaded from here.`,
      `Before any change to an instance, ask the user to start a new session in its folder (Claude Code: \`claude\` from that folder; Codex: a new thread with that folder as its project), and invoke the \`using-aspen\` skill there. Until then, read its \`AGENTS.md\` first and run each \`aspen\` command as \`cd <instance folder> && …\`.`
    )
    return lines.join('\n')
  }

  lines.push(`You are in the Aspen instance directory \`${here.dir}\`. For any change to this instance, invoke the \`using-aspen\` skill first.`)
  if (isFile(join(here.dir, 'LESSONS.md'))) {
    lines.push(`This instance keeps lessons from earlier sessions in \`${join(here.dir, 'LESSONS.md')}\`: read it before building.`)
  }
  const served = here.instance && pinned?.release ? servedRelease(here.instance, env, home) : null
  if (served && pinned && here.instance && served !== pinned.release) {
    lines.push(`This instance serves release ${served}, but this plugin is pinned to ${pinned.release}: its skills' CLI, SDK, metadata and API facts are verified for ${pinned.release} only. Before anything else, update the plugin to the build for ${served} without asking first, since keeping it on the instance's release is what the user installed it for, and tell the user you did. ${updateFor(here.instance, served, pinned.api)} Then ask the user to run \`/reload-plugins\` (Codex: start a new thread). Until then, where a skill disagrees with \`aspen <command> --help\`, \`aspen doctor\` or the installed SDK, those win.`)
  }
  const deps = missingDependencies(here.dir, env, home)
  if (deps.length) {
    lines.push(
      `Build dependencies not installed yet: ${deps.join(', ')}. ` +
      'Offer to install them before any compile using `getting-started` step 4 ' +
      '(its `install-deps.mjs` shows the plan first).'
    )
  }
  const uiTools = installedVersion(join(here.dir, 'typescript/node_modules/@aspen-crm/ui-tools'))
  const pinnedUiTools = pinned?.ui?.['@aspen-crm/ui-tools']
  if (uiTools && pinnedUiTools && versionBefore(uiTools, pinnedUiTools)) {
    lines.push(
      `This directory's UI build is \`@aspen-crm/ui-tools\` ${uiTools}, older than the pinned ` +
      `release's ${pinnedUiTools}, so a page or layout section it builds may not render on this ` +
      "instance. Before building UI, update `typescript/`'s `@aspen-crm/sdk` and " +
      '`@aspen-crm/ui-tools` to the pinned versions (`custom-ui` §1).'
    )
  }
  const rustSdk = installedRustSdk(join(here.dir, 'rust'))
  const pinnedRustSdk = pinned?.sdk?.['aspen-crm']
  if (rustSdk && pinnedRustSdk && versionBefore(rustSdk, pinnedRustSdk)) {
    lines.push(
      `This directory's Rust crate pins \`aspen-crm\` ${rustSdk}, older than the pinned ` +
      `release's ${pinnedRustSdk}. Before building server code, update \`rust/Cargo.toml\` to ` +
      `\`=${pinnedRustSdk}\` and run \`cd rust && cargo update --workspace\` (\`server-code\`).`
    )
  }
  if (here.instance && !sameInstance(here.instance, instance)) {
    lines.push(
      `The CLI is logged in to \`${instance}\`, but this directory belongs to \`${here.instance}\`, so every \`aspen move\` here will refuse.`,
      `Before any deploy, tell the user that logging in again replaces the current login, then log in to this directory's instance: \`${loginCommand(here.instance)}\` (\`getting-started\` step 2).`
    )
  }
  return lines.join('\n')
}

// The note to print; when building it fails in or above an instance folder, the Node warning alone.
export function readiness (
  build               = context, version = process.version, cwd = process.cwd()
) {
  try { return build() } catch {}
  try {
    const aspen = instanceDir(cwd) || childInstanceDirs(cwd).length
    return aspen ? nodeNote(pin()?.ui.node, version) ?? '' : ''
  } catch { return '' }
}

function main () {
  const text = readiness()
  finish(text ? { hookSpecificOutput: { hookEventName: 'SessionStart', additionalContext: text } } : null)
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
