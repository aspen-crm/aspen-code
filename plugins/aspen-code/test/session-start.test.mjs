import { test } from 'node:test'
import assert from 'node:assert/strict'
import { chmodSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { spawnSync } from 'node:child_process'
import { cdnUrl, context, pin } from '../hooks/session-start.mjs'

const hook = join(dirname(fileURLToPath(import.meta.url)), '..', 'hooks', 'session-start.mjs')

// A home directory with whichever of the three facts the test wants.
function machine (t, { cli = false, onPath = false, login = null, instanceDir = null } = {}) {
  const home = mkdtempSync(join(tmpdir(), 'aspen home '))
  t.after(() => rmSync(home, { recursive: true, force: true }))
  const put = (path, text) => { mkdirSync(dirname(path), { recursive: true }); writeFileSync(path, text) }
  const bin = join(home, '.aspen', 'bin')
  if (cli) { put(join(bin, 'aspen'), '#!/bin/sh\n'); chmodSync(join(bin, 'aspen'), 0o755) }
  if (login) {
    put(join(home, '.config', 'aspen', 'credentials.json'),
      JSON.stringify({ instance: login, token_storage: 'keyring', method: 'o_auth' }))
  }
  let cwd = home
  if (instanceDir) {
    cwd = join(home, 'Aspen', 'acme_dev')
    put(join(cwd, '.aspen', 'config.toml'), `instance = "${instanceDir}"\n`)
    mkdirSync(join(cwd, 'metadata', 'custom'), { recursive: true })
    cwd = join(cwd, 'metadata', 'custom')
  }
  const env = { PATH: onPath ? `/usr/bin:${bin}` : '/usr/bin' }
  return { home, cwd, env }
}

const URL_A = 'https://host.example/acme/dev/'
const URL_B = 'https://host.example/acme/prod/'

test('no CLI: routes to getting-started with the installer', t => {
  const out = context(machine(t))
  assert.match(out, /not installed/)
  assert.match(out, /getting-started/)
  assert.match(out, /installer\.(sh|ps1)/)
  assert.match(out, /--no-modify-path|installer\.ps1 \| iex/) // macOS/Linux: the user edits their own profile
})

test('no CLI: the installer comes from the instance\'s environment', t => {
  assert.match(context(machine(t)), /static-assets\.<app domain>/)
  const out = context(machine(t, { instanceDir: 'https://0000-01-0101-ip.aspen-crm2.com/acme.com/dev' }))
  assert.ok(out.includes('https://static-assets.aspen-crm2.com/tooling/latest/cli/installer.'))
  assert.doesNotMatch(out, /veevaxdev/)
})

test('cdnUrl: static-assets on the instance host\'s app domain', () => {
  assert.equal(cdnUrl('https://0000-01-0101-ip.veevaxdev.com/acme.com/dev'), 'https://static-assets.veevaxdev.com')
  assert.equal(cdnUrl('https://login.veeva2030.com/acme.com/prod/'), 'https://static-assets.veeva2030.com')
  assert.equal(cdnUrl('not a url'), null)
  assert.equal(cdnUrl(undefined), null)
})

test('CLI in ~/.aspen/bin but not on PATH: says to use the full path', t => {
  const m = machine(t, { cli: true, login: URL_A })
  const out = context(m)
  assert.match(out, /PATH does not have it/)
  assert.match(out, /don't suggest a PATH or shell-profile change/)
  assert.doesNotMatch(out, /\.aspen\/env/)
  assert.ok(out.includes(join(m.home, '.aspen', 'bin', 'aspen')))
})

test('CLI on PATH, not signed in: runs the OAuth login in the agent shape, never with an API key', t => {
  const out = context(machine(t, { cli: true, onPath: true }))
  assert.match(out, /not signed in/)
  assert.match(out, /ASPEN_INTERACTIVE=1 aspen login -i <instance URL> --agent no --credential-store keyring/)
  assert.match(out, /approves in the browser/)
  assert.doesNotMatch(out, /api-key/)
})

test('not signed in, inside an instance directory: names the URL to sign in to', t => {
  const out = context(machine(t, { cli: true, onPath: true, instanceDir: URL_A }))
  assert.match(out, /not signed in/)
  assert.ok(out.includes(URL_A))
})

test('a found CLI is always asked to update: launcher, and in an instance the served toolchain', t => {
  const notSignedIn = context(machine(t, { cli: true, onPath: true }))
  assert.match(notSignedIn, /aspenup self update/)
  assert.doesNotMatch(notSignedIn, /aspenup update/)
  const inInstance = context(machine(t, { cli: true, onPath: true, login: URL_A, instanceDir: URL_A }))
  assert.match(inInstance, /aspenup self update/)
  assert.match(inInstance, /aspenup update. here/)
})

test('no CLI: no update line, the installer instead', t => {
  assert.doesNotMatch(context(machine(t)), /self update/)
})

test('signed in, outside any instance directory: silent', t => {
  assert.equal(context(machine(t, { cli: true, onPath: true, login: URL_A })), '')
})

test('signed in, in a subdirectory of the matching instance directory: routes to using-aspen', t => {
  const out = context(machine(t, { cli: true, onPath: true, login: URL_A.replace(/\/$/, ''), instanceDir: URL_A }))
  assert.match(out, /using-aspen/)
  assert.doesNotMatch(out, /refuse/)
})

test('signed in, in the folder above an instance directory: says to move the session there', t => {
  const m = machine(t, { cli: true, onPath: true, login: URL_A, instanceDir: URL_A })
  const above = join(m.home, 'Aspen')
  const out = context({ ...m, cwd: above })
  assert.ok(out.includes(join(above, 'acme_dev')))
  assert.match(out, /new session in its folder/)
  assert.match(out, /Codex: a new thread with that folder as its project/)
  assert.match(out, /cd <instance folder> && …/)
})

test('an instance directory with a LESSONS.md points at it', t => {
  const m = machine(t, { cli: true, onPath: true, login: URL_A, instanceDir: URL_A })
  assert.doesNotMatch(context(m), /LESSONS\.md/)
  writeFileSync(join(m.home, 'Aspen', 'acme_dev', 'LESSONS.md'), '# Lessons\n')
  assert.match(context(m), /LESSONS\.md`: read it before building/)
})

test('signed in to a different instance than the directory: warns before any deploy', t => {
  const out = context(machine(t, { cli: true, onPath: true, login: URL_B, instanceDir: URL_A }))
  assert.match(out, /using-aspen/)
  assert.match(out, /will refuse/)
  assert.ok(out.includes(`aspen login -i ${URL_A}`))
})

test('an instance directory with no build dependencies says what is missing', t => {
  const m = machine(t, { cli: true, onPath: true, login: URL_A, instanceDir: URL_A })
  const dir = join(m.home, 'Aspen', 'acme_dev')
  mkdirSync(join(dir, 'rust'), { recursive: true })
  writeFileSync(join(dir, 'rust', 'rust-toolchain.toml'), '[toolchain]\nchannel = "1.98.1"\n')
  mkdirSync(join(dir, 'typescript'), { recursive: true })
  writeFileSync(join(dir, 'typescript', 'package.json'), '{}')
  let out = context(m)
  assert.match(out, /Build dependencies not installed yet: Rust \(rustup\), Node, typescript\/'s npm packages/)
  assert.match(out, /install-deps\.mjs/)
  // cargo present, pinned toolchain absent; then everything present: silent about dependencies.
  mkdirSync(join(m.home, '.cargo', 'bin'), { recursive: true }); writeFileSync(join(m.home, '.cargo', 'bin', 'cargo'), '')
  assert.match(context(m), /Rust 1\.98\.1 \(pinned/)
  mkdirSync(join(m.home, '.rustup', 'toolchains', '1.98.1-aarch64-apple-darwin'), { recursive: true })
  mkdirSync(join(dir, 'typescript', 'node_modules', '@aspen-crm', 'sdk'), { recursive: true })
  const bin = join(m.home, 'nodebin'); mkdirSync(bin); writeFileSync(join(bin, 'node'), '')
  out = context({ ...m, env: { ...m.env, PATH: `${m.env.PATH}:${bin}` } })
  assert.doesNotMatch(out, /Build dependencies/)
})

// aspenup's record of what each instance last served, as `aspen` writes it.
function served (m, url, pversion) {
  mkdirSync(join(m.home, '.aspen'), { recursive: true })
  writeFileSync(join(m.home, '.aspen', 'version-check.json'),
    JSON.stringify({ [url]: { pversion, checked_at: '2026-10-12T13:29:53.059Z' } }))
}

test('the plugin ships a pin that names a release', () => {
  assert.match(pin()?.release ?? '', /^\d+\.\d+\.\d+$/)
})

test('an instance serving a different release than the pin: says the skills may not hold', t => {
  const m = machine(t, { cli: true, onPath: true, login: URL_A, instanceDir: URL_A })
  served(m, URL_A.replace(/\/$/, ''), '26.4.2-build10801')
  const out = context({ ...m, pinned: { release: '26.4.1' } })
  assert.match(out, /serves x-platform 26\.4\.2, but this plugin is pinned to 26\.4\.1/)
  assert.match(out, /aspen doctor/)
  // It names the branch verified for the served release, for both hosts.
  assert.match(out, /claude plugin marketplace add aspen-crm\/aspen-code#release\/26\.4\.2/)
  assert.match(out, /codex plugin marketplace add aspen-crm\/aspen-code@release\/26\.4\.2/)
  assert.match(out, /release\/26\.4\.2\/setup\/marketplace\.json/)
})

test('an instance serving the pinned release, a local build, or never checked: no pin note', t => {
  const m = machine(t, { cli: true, onPath: true, login: URL_A, instanceDir: URL_A })
  const quiet = (pversion) => {
    if (pversion) served(m, URL_A, pversion)
    assert.doesNotMatch(context({ ...m, pinned: { release: '26.4.1' } }), /pinned to/)
  }
  quiet(null)
  quiet('26.4.1-build10715')
  quiet('99.9.9-build99999')
})

test('ASPEN_CONFIG_DIR overrides where credentials are read', t => {
  const m = machine(t, { cli: true, onPath: true })
  const dir = join(m.home, 'elsewhere')
  mkdirSync(dir)
  writeFileSync(join(dir, 'credentials.json'), JSON.stringify({ instance: URL_A }))
  assert.equal(context({ ...m, env: { ...m.env, ASPEN_CONFIG_DIR: dir } }), '')
})

test('an unreadable credentials file reads as not signed in, not a crash', t => {
  const m = machine(t, { cli: true, onPath: true })
  mkdirSync(join(m.home, '.config', 'aspen'), { recursive: true })
  writeFileSync(join(m.home, '.config', 'aspen', 'credentials.json'), '{not json')
  assert.match(context(m), /not signed in/)
})

test('the hook process emits SessionStart JSON and exits 0', t => {
  const m = machine(t)
  const r = spawnSync(process.execPath, [hook], {
    cwd: m.cwd, env: { ...m.env, HOME: m.home, USERPROFILE: m.home }, encoding: 'utf8'
  })
  assert.equal(r.status, 0, r.stderr)
  const out = JSON.parse(r.stdout).hookSpecificOutput
  assert.equal(out.hookEventName, 'SessionStart')
  assert.match(out.additionalContext, /getting-started/)
})
