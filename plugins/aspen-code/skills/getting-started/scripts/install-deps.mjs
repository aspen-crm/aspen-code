// Install what an `aspen init` directory needs to build: the Rust toolchain its crate pins and the
// crate's dependencies, and the TypeScript project's packages, once the Node the UI tooling needs
// is on PATH. `aspen init` installs none of it; `aspen doctor` only reports it missing.
//
//   node install-deps.mjs [instance-dir]                 print the plan, change nothing
//   node install-deps.mjs [instance-dir] --run           install the project's dependencies
//   node install-deps.mjs [instance-dir] --run --machine also install rustup for this user
//   … --configured-registry  fetch npm packages from npm's configured registry, not registry.npmjs.org
//   … --json              the plan (or the results) as JSON
//
// Two consents. "project" steps write only inside the instance directory and the user's
// package caches (a pinned Rust toolchain, cargo's registry, typescript/node_modules).
// The npm packages come from registry.npmjs.org by default: the Aspen packages are public there,
// and a user-level mirror (a corporate CodeArtifact, say) often needs a login the user lacks.
// "machine" steps install rustup for the user and run only with --machine. Node is reported,
// never installed.
// Every step is idempotent and skipped when already satisfied, so re-running is the way to check.
//
// Exit codes: 0 plan printed, or everything installed; 1 a step failed; 2 bad invocation;
// 3 incomplete: a step needs --machine (the user's go-ahead) or a manual install.

import { spawnSync } from 'node:child_process'
import { existsSync, readFileSync, statSync } from 'node:fs'
import { homedir, platform } from 'node:os'
import { delimiter, dirname, isAbsolute, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { parseVersion, satisfiesCaret } from '../../../hooks/node-range.mjs'
                                                    

const WIN = platform() === 'win32'
const PUBLIC_NPM = 'https://registry.npmjs.org/'
                                                

// What @aspen-crm/ui-tools declares in `engines` at the pinned release. Read from the installed
// package when it is there; this is the range for a directory whose packages are not installed yet.
const RELEASE_JSON = join(dirname(fileURLToPath(import.meta.url)), '..', '..', '..', 'release.json')
const PINNED_UI            = (JSON.parse(readFileSync(RELEASE_JSON, 'utf8'))       ).ui

const FLAGS = ['--run', '--machine', '--configured-registry', '--json']
const args = process.argv.slice(2)
const flag = (f        ) => args.includes(f)
const dirArg = args.find((a) => !a.startsWith('--'))
const unknown = args.filter((a) => a.startsWith('--') && !FLAGS.includes(a))
if (unknown.length) { console.error(`unknown option: ${unknown.join(' ')}`); process.exit(2) }

// The instance directory: the given one, or the nearest with `.aspen/config.toml`.
function instanceRoot (start        ) {
  let d = resolve(start)
  for (;;) {
    if (existsSync(join(d, '.aspen', 'config.toml'))) return d
    const up = resolve(d, '..')
    if (up === d) return null
    d = up
  }
}
const found = instanceRoot(dirArg ?? process.cwd())
if (!found) { console.error(`not in an instance directory (no .aspen/config.toml at or above ${resolve(dirArg ?? '.')}); run \`aspen init\` first`); process.exit(2) }
const root         = found
const rustDir = join(root, 'rust')
const tsDir = join(root, 'typescript')

const isFile = (p        ) => { try { return statSync(p).isFile() } catch { return false } }
const which = (name        ) => {
  const exts = WIN ? ['.exe', '.cmd', '.bat', ''] : ['']
  for (const dir of (process.env.PATH || '').split(delimiter).filter(Boolean)) {
    for (const e of exts) if (isFile(join(dir, name + e))) return join(dir, name + e)
  }
  return null
}
const cargoBin = join(process.env.CARGO_HOME || join(homedir(), '.cargo'), 'bin')
const rustup = () => which('rustup') || (isFile(join(cargoBin, WIN ? 'rustup.exe' : 'rustup')) ? join(cargoBin, WIN ? 'rustup.exe' : 'rustup') : null)
const cargo = () => which('cargo') || (isFile(join(cargoBin, WIN ? 'cargo.exe' : 'cargo')) ? join(cargoBin, WIN ? 'cargo.exe' : 'cargo') : null)
// A full path runs as is; on Windows a bare name goes through the shell so `.cmd` shims resolve.
const useShell = (cmd        ) => WIN && !isAbsolute(cmd)
const capture = (cmd        , argv          , opts                   = {}) => {
  const r = spawnSync(cmd, argv, { encoding: 'utf8', shell: useShell(cmd), ...opts })
  return r.status === 0 ? (r.stdout || '').trim() : null
}

const inRange = (node               , npm               , range           ) =>
  !!node && !!npm && satisfiesCaret(node, range.node) && satisfiesCaret(npm, range.npm)

function toolchainPin () {
  const file = join(rustDir, 'rust-toolchain.toml')
  if (!isFile(file)) return null
  const text = readFileSync(file, 'utf8')
  const channel = /^\s*channel\s*=\s*"([^"]+)"/m.exec(text)?.[1]
  const targets = [...(/^\s*targets\s*=\s*\[([^\]]*)\]/m.exec(text)?.[1] ?? '').matchAll(/"([^"]+)"/g)].map((m) => m[1])
  return channel ? { channel, targets } : null
}

                                                                   

function nodeRange ()            {
  try {
    const engines = (JSON.parse(readFileSync(join(tsDir, 'node_modules', '@aspen-crm', 'ui-tools', 'package.json'), 'utf8'))               ).engines
    if (engines?.node) return { node: engines.node, npm: engines.npm ?? PINNED_UI.npm }
  } catch {}
  return PINNED_UI
}

                                                           

// How the user installs a Node in range, through the first version manager this machine has.
function nodeInstall (range           ) {
  const major = parseVersion(range.node)[0]
  const nvm = !WIN && existsSync(join(process.env.NVM_DIR || join(homedir(), '.nvm'), 'nvm.sh'))
  const how = nvm
    ? `\`nvm install ${major} && nvm alias default ${major}\``
    : which('fnm')
      ? `\`fnm install ${major} && fnm default ${major}\``
      : !WIN && which('brew')
        ? `\`brew install node@${major}\`, then \`$(brew --prefix node@${major})/bin\` first on ` +
          'PATH'
        : `the Node ${major} installer from https://nodejs.org`
  return `the user installs Node ${major} with ${how}, then starts a new session so the hooks ` +
    'and this script run on it'
}

// Hosts other than registry.npmjs.org that package-lock.json resolves tarballs from.
function lockHosts () {
  try {
    const hosts = new Set([...readFileSync(join(tsDir, 'package-lock.json'), 'utf8').matchAll(/"resolved":\s*"https?:\/\/([^/"]+)/g)].map((m) => m[1]))
    hosts.delete('registry.npmjs.org')
    return [...hosts]
  } catch { return [] }
}

const TLS_PROXY = 'which a TLS-intercepting proxy causes'

// Why an npm run failed, when the output says, with what to do about it.
function npmFailure (out        ) {
  if (/E401|ENEEDAUTH|Unable to authenticate|authentication token/i.test(out)) {
    const foreign = lockHosts()
    if (foreign.length) return `npm could not authenticate against ${foreign.join(', ')}, where package-lock.json resolves packages; with the user's go-ahead, delete typescript/package-lock.json and typescript/node_modules and re-run to resolve them from ${PUBLIC_NPM}`
    if (flag('--configured-registry')) {
      return 'npm could not authenticate against its configured registry; ' +
        'the Aspen packages are public; re-run without --configured-registry'
    }
  }
  if (/SELF_SIGNED_CERT|UNABLE_TO_GET_ISSUER_CERT|UNABLE_TO_VERIFY_LEAF_SIGNATURE|CERT_|certificate/i.test(out)) {
    return `npm rejected the TLS certificate it was shown, ${TLS_PROXY}; set NODE_EXTRA_CA_CERTS to the proxy's CA certificate (a PEM file) and re-run, never turn off strict-ssl`
  }
  if (!flag('--configured-registry') && /ENOTFOUND|ETIMEDOUT|ECONNREFUSED|ECONNRESET|EAI_AGAIN|E403/i.test(out)) {
    return `npm could not reach ${PUBLIC_NPM}; if this network only reaches a mirror, re-run with --configured-registry`
  }
  return null
}

function cargoFailure (out        ) {
  return /certificate/i.test(out)
    ? `cargo rejected the TLS certificate it was shown, ${TLS_PROXY}; set CARGO_HTTP_CAINFO to the proxy's CA certificate (a PEM file) and re-run`
    : null
}

                       
            
                              
                 
             
                
           
               
 
const consentFor = (s      ) => s.scope === 'machine' ? '--machine' : null

function plan () {
  const steps         = []
  const pin = toolchainPin()
  if (existsSync(rustDir) && pin) {
    const ru = rustup()
    steps.push(ru
      ? { id: 'rustup', scope: 'machine', needed: false, why: `rustup found at ${ru}` }
      : {
          id: 'rustup', scope: 'machine', needed: true,
          why: 'rustup is not installed; the rust/ crate cannot build without it',
          run: WIN
            ? { cmd: 'winget', argv: ['install', '--id', 'Rustlang.Rustup', '-e', '--accept-source-agreements', '--accept-package-agreements'] }
            : { cmd: 'sh', argv: ['-c', "curl --proto '=https' --tlsv1.2 -sSf https://sh.rustup.rs | sh -s -- -y --no-modify-path --default-toolchain none"] },
          note: WIN
            ? 'Building on Windows also needs the Visual Studio C++ Build Tools for the host-side build scripts.'
            : 'Leaves shell profiles alone, so cargo is not on PATH; put `PATH="$HOME/.cargo/bin:$PATH"` in front of aspen commands.'
        })
    const installed = ru ? capture(ru, ['toolchain', 'list']) ?? '' : ''
    const haveChannel = installed.split('\n').some((l) => l.startsWith(`${pin.channel}-`) || l.split(' ')[0] === pin.channel)
    const haveTargets = haveChannel && ru
      ? (capture(ru, ['target', 'list', '--installed', '--toolchain', pin.channel]) ?? '').split('\n')
      : []
    const missingTargets = pin.targets.filter((t) => !haveTargets.includes(t))
    steps.push({
      id: 'rust-toolchain', scope: 'project', after: 'rustup', needed: !haveChannel || missingTargets.length > 0,
      why: haveChannel && !missingTargets.length
        ? `Rust ${pin.channel} with ${pin.targets.join(', ')} is installed`
        : `rust/rust-toolchain.toml pins Rust ${pin.channel}${pin.targets.length ? ` with ${pin.targets.join(', ')}` : ''}; ${!haveChannel ? 'that toolchain is not installed' : `missing target ${missingTargets.join(', ')}`}`,
      run: { cmd: 'rustup', argv: ['toolchain', 'install', pin.channel, ...(pin.targets.length ? ['--target', pin.targets.join(',')] : [])], cwd: rustDir }
    })
    steps.push({
      id: 'cargo-deps', scope: 'project', after: 'rustup', needed: true,
      why: 'fetch the crate\'s locked dependencies (aspen-crm and friends from crates.io); a no-op when cached',
      run: { cmd: 'cargo', argv: ['fetch', '--locked'], cwd: rustDir }
    })
  }

  if (existsSync(join(tsDir, 'package.json'))) {
    const range = nodeRange()
    const nodeV = capture('node', ['--version'])
    const npmV = capture('npm', ['--version'])
    steps.push(inRange(nodeV, npmV, range)
      ? { id: 'node', scope: 'machine', needed: false, why: `Node ${nodeV} and npm ${npmV} satisfy ${range.node} / ${range.npm}` }
      : {
          id: 'node', scope: 'machine', needed: true,
          why: `the plugin and the UI tooling need Node ${range.node} and npm ${range.npm} ` +
            'on PATH; ' +
            `found ${nodeV ? `Node ${nodeV}, npm ${npmV ?? 'none'}` : 'no Node'}`,
          note: nodeInstall(range)
        })
    const registry = flag('--configured-registry') ? capture('npm', ['config', 'get', 'registry'], { cwd: tsDir }) : PUBLIC_NPM
    const lock = isFile(join(tsDir, 'package-lock.json'))
    const installedDeps = existsSync(join(tsDir, 'node_modules', '@aspen-crm', 'sdk'))
    const foreign = lock ? lockHosts() : []
    const npmArgs = [lock ? 'ci' : 'install', ...(flag('--configured-registry') ? [] : [`--registry=${PUBLIC_NPM}`])]
    steps.push({
      id: 'npm-deps', scope: 'project', after: 'node', needed: !installedDeps,
      why: installedDeps
        ? 'typescript/node_modules has the Aspen SDK'
        : `install typescript/'s packages from ${registry ?? "npm's configured registry"} (${lock ? 'from package-lock.json' : 'no lockfile yet; this writes one; commit it'})${foreign.length ? `; package-lock.json resolves packages through ${foreign.join(', ')}, and npm ci fetches from there whatever the registry` : ''}`,
      run: { cmd: 'npm', argv: npmArgs, cwd: tsDir }
    })
  }
  return steps
}

                             
            
                                                                     
                 
 

function execute (steps        ) {
  const results               = []
  const unmet = new Set        ()
  for (const step of steps) {
    if (!step.needed) { results.push({ id: step.id, status: 'ok', detail: step.why }); continue }
    if (step.after && unmet.has(step.after)) { unmet.add(step.id); results.push({ id: step.id, status: 'waiting', detail: `needs ${step.after} first` }); continue }
    if (!step.run) {
      unmet.add(step.id)
      results.push({ id: step.id, status: 'manual', detail: `${step.why}; ${step.note}` })
      continue
    }
    const consent = consentFor(step)
    if (consent && !flag(consent)) { unmet.add(step.id); results.push({ id: step.id, status: 'skipped', detail: `${step.why}; re-run with ${consent} after the user agrees${step.note ? `; ${step.note}` : ''}` }); continue }
    // A tool installed earlier in this run is not on this process's PATH yet.
    const cmd = step.run.cmd === 'rustup' ? (rustup() ?? 'rustup') : step.run.cmd === 'cargo' ? (cargo() ?? 'cargo') : step.run.cmd
    const argv = step.run.argv
    if (!flag('--json')) console.error(`\n▶ ${step.id}: ${[cmd, ...argv].join(' ')}${step.run.cwd ? `   (in ${step.run.cwd})` : ''}`)
    // npm's and cargo's output is captured (then echoed) so a known failure can be recognized.
    const piped = flag('--json') || step.id === 'npm-deps' || step.id === 'cargo-deps'
    const r = spawnSync(cmd, argv, { cwd: step.run.cwd ?? root, stdio: piped ? 'pipe' : 'inherit', encoding: 'utf8', shell: useShell(cmd) })
    if (piped && !flag('--json')) process.stderr.write(`${r.stdout ?? ''}${r.stderr ?? ''}`)
    const tail = `${r.stdout ?? ''}${r.stderr ?? ''}`
    const failure = r.status === 0
      ? null
      : (step.id === 'npm-deps' && npmFailure(tail)) || (step.id === 'cargo-deps' && cargoFailure(tail)) || `exit ${r.status ?? r.error?.message}`
    results.push({ id: step.id, status: failure ? 'failed' : 'done', detail: failure ?? step.why })
    if (failure) break
  }
  return results
}

const steps = plan()
if (!flag('--run')) {
  if (flag('--json')) console.log(JSON.stringify({ root, steps }, null, 2))
  else {
    console.log(`Dependencies for ${root}:`)
    for (const s of steps) {
      const consent = consentFor(s)
      const mark = !s.needed ? 'ok  ' : !s.run ? 'manual' : consent ? `need (${consent})` : 'need'
      console.log(`  [${mark}] ${s.id}: ${s.why}`)
      if (s.needed && s.run) console.log(`         ${[s.run.cmd, ...s.run.argv].join(' ')}${s.run.cwd ? `   (in ${s.run.cwd})` : ''}`)
      if (s.needed && s.note) console.log(`         note: ${s.note}`)
    }
    console.log('\nNothing was changed. --run installs the project steps; --machine allows the steps marked with it.')
  }
  process.exit(0)
}
const results = execute(steps)
if (flag('--json')) console.log(JSON.stringify({ root, results }, null, 2))
else for (const r of results) console.log(`  [${r.status}] ${r.id}: ${r.detail}`)
process.exit(results.some((r) => r.status === 'failed') ? 1
  : results.some((r) => ['skipped', 'waiting', 'manual'].includes(r.status)) ? 3 : 0)
