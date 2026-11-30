#!/usr/bin/env node
// Offline checks for the plugin, run in CI and before every release:
//
//   node scripts/validate.mjs [plugin-dir]
//
// Manifests agree and are well formed; every plugin ships one version and one pin; every skill
// has frontmatter and is routed from aspen-code's using-aspen; every relative link in a skill
// resolves; the files plugins share are in sync; hook commands point at real files; the
// read-only agents hold no write tools.
import assert from 'node:assert/strict'
import { existsSync, readFileSync, readdirSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { drifted } from './sync-shared.mjs'

const repo = join(dirname(fileURLToPath(import.meta.url)), '..')
const json = (p) => JSON.parse(readFileSync(p, 'utf8'))

// The router every skill in every plugin is reached from.
const routerOf = (root) => readFileSync(join(root, '..', 'aspen-code', 'skills/using-aspen/SKILL.md'), 'utf8')

export function validatePlugin (root, router = routerOf(root)) {
  const claude = json(join(root, '.claude-plugin/plugin.json'))
  const codex = json(join(root, '.codex-plugin/plugin.json'))
  for (const m of [claude, codex]) {
    assert.match(m.name, /^[a-z][a-z0-9-]*$/)
    assert.match(m.version, /^\d+\.\d+\.\d+(?:[+-][\w.-]+)?$/)
    assert.ok(m.description && m.author?.name, 'description and author required')
  }
  assert.equal(claude.name, codex.name, 'plugin names differ between hosts')
  assert.equal(claude.version, codex.version, 'bump both manifests together')
  assert.equal(codex.skills, './skills/')
  assert.ok(codex.interface?.displayName)

  const skills = readdirSync(join(root, 'skills'), { withFileTypes: true }).filter(e => e.isDirectory()).map(e => e.name)
  for (const skill of skills) {
    const dir = join(root, 'skills', skill)
    const text = readFileSync(join(dir, 'SKILL.md'), 'utf8')
    const fm = /^---\r?\nname: ([\w-]+)\r?\ndescription: (.+)\r?\n---/.exec(text)
    assert.ok(fm, `${skill}: frontmatter must be name then description`)
    assert.equal(fm[1], skill, `${skill}: name must match its directory`)
    assert.ok(fm[2].length <= 1024, `${skill}: description over 1024 characters`)
    assert.ok(!text.includes('${CLAUDE_PLUGIN_ROOT}'), `${skill}: resolve files relative to the skill`)
    if (skill !== 'using-aspen') assert.ok(router.includes(`\`${skill}\``), `${skill}: not routed from using-aspen`)
    for (const file of readdirSync(dir)) {
      if (!/\.(md|rs)$/.test(file)) continue
      const body = readFileSync(join(dir, file), 'utf8')
      for (const [, target] of body.matchAll(/\]\(([^)#\s]+)(?:#[^)]*)?\)/g)) {
        if (/^[a-z]+:/.test(target)) continue
        assert.ok(existsSync(join(dir, target)), `${skill}/${file}: broken link ${target}`)
      }
    }
  }

  // A trigger's failure behavior is the developer's decision; the step that asks for it stays.
  if (skills.includes('server-code')) {
    const serverCode = readFileSync(join(root, 'skills/server-code/SKILL.md'), 'utf8')
    assert.match(serverCode, /Ask the developer how it fails/, 'server-code: the ask-before-writing error step is missing')
    assert.ok(serverCode.includes('error-handling.md'), 'server-code: must route to error-handling.md')
  }

  // Codex reads these skills too: a Claude Code tool name carries its Codex counterpart beside it.
  for (const skill of skills) {
    for (const file of readdirSync(join(root, 'skills', skill)).filter((f) => f.endsWith('.md'))) {
      const body = readFileSync(join(root, 'skills', skill, file), 'utf8')
      if (body.includes('AskUserQuestion')) assert.ok(body.includes('request_user_input'), `${skill}/${file}: names AskUserQuestion without Codex's request_user_input`)
    }
  }
  if (skills.includes('using-aspen')) assert.match(router, /^## In Codex$/m, 'using-aspen: the "In Codex" section is missing')
  // An add-on plugin leans on aspen-code's skills and hooks; Claude Code installs it alongside.
  if (claude.name !== 'aspen-code') assert.deepEqual(claude.dependencies, ['aspen-code'], `${claude.name}: must depend on aspen-code`)

  const hooks = join(root, 'hooks/hooks.json')
  if (existsSync(hooks)) {
    for (const groups of Object.values(json(hooks).hooks)) for (const group of groups) for (const hook of group.hooks) {
      assert.equal(hook.type, 'command')
      const path = /\$\{CLAUDE_PLUGIN_ROOT\}\/([^"\s]+)/.exec(hook.command)?.[1]
      assert.ok(path && existsSync(join(root, path)), `missing hook: ${hook.command}`)
    }
  }

  // Both hosts reach the same MCP servers: .mcp.json for Claude Code, the manifest for Codex.
  const mcp = existsSync(join(root, '.mcp.json')) ? json(join(root, '.mcp.json')).mcpServers : {}
  const codexMcp = codex.mcpServers ?? {}
  assert.deepEqual(Object.keys(codexMcp).sort(), Object.keys(mcp).sort(), 'MCP servers differ between hosts')
  for (const [name, server] of Object.entries(mcp)) {
    assert.equal(codexMcp[name].url, server.url, `${name}: URL differs between hosts`)
  }

  // One x-platform release, pinned in xplatform.json (scripts/pin-xplatform.mjs): every release,
  // App API version and SDK version the shipped text states must be the pinned one.
  const pin = json(join(root, 'xplatform.json'))
  assert.match(pin.release, /^\d+\.\d+\.\d+$/, 'xplatform.json: release')
  assert.match(pin.commit, /^[0-9a-f]{40}$/, 'xplatform.json: commit')
  assert.equal(pin.cli, pin.release, 'xplatform.json: the CLI ships with the release')
  assert.equal(pin.metadata, pin.release, 'xplatform.json: metadata ships with the release')
  assert.match(pin.api, /^\d+\.\d+$/, 'xplatform.json: api')
  const sdkVersions = { 'aspen-crm': [pin.init.sdk, pin.sdk['aspen-crm']], '@aspen-crm/sdk': [pin.init.sdk, pin.ui['@aspen-crm/sdk']], '@aspen-crm/x-cli': [pin.init.sdk, pin.ui['@aspen-crm/x-cli']] }
  const shipped = (dir) => readdirSync(dir, { withFileTypes: true, recursive: true })
    .filter((e) => e.isFile() && /\.(md|rs|ts|mjs)$/.test(e.name)).map((e) => join(e.parentPath, e.name))
  for (const file of ['skills', 'agents', 'hooks'].filter((d) => existsSync(join(root, d))).flatMap((d) => shipped(join(root, d)))) {
    const text = readFileSync(file, 'utf8')
    const where = file.slice(root.length + 1)
    for (const [, release] of text.matchAll(/(?<![\^\w.@])(\d{2}\.[1-4]\.\d+)\b/g)) {
      if (release !== '99.9.9') assert.equal(release, pin.release, `${where}: names x-platform ${release}, pinned to ${pin.release}`)
    }
    for (const [, api] of text.matchAll(/\/api\/v(\d+\.\d+)\b/g)) assert.equal(api, pin.api, `${where}: App API v${api}, pinned to v${pin.api}`)
    for (const [, name, version] of text.matchAll(/(aspen-crm|@aspen-crm\/(?:sdk|x-cli))\b[\s@="`]+v?(\d+\.\d+\.\d+)\b/g)) {
      assert.ok(sdkVersions[name].includes(version), `${where}: ${name} ${version}, pinned to ${[...new Set(sdkVersions[name])].join(' or ')}`)
    }
  }

  const agentsDir = join(root, 'agents')
  const agents = existsSync(agentsDir) ? readdirSync(agentsDir).filter(f => f.endsWith('.md')) : []
  for (const file of agents) {
    const text = readFileSync(join(agentsDir, file), 'utf8')
    const tools = /^tools: (.+)$/m.exec(text)?.[1] ?? ''
    assert.ok(!/\b(Write|Edit|NotebookEdit)\b/.test(tools), `${file}: read-only agents hold no write tools`)
    assert.ok(router.includes(`\`${file.replace(/\.md$/, '')}\``), `${file}: not routed from using-aspen`)
  }
  return { name: claude.name, version: claude.version, skills: skills.length, agents: agents.length }
}

export function validateMarketplace (repoRoot) {
  const market = json(join(repoRoot, '.claude-plugin/marketplace.json'))
  assert.ok(market.name && market.owner?.name && market.plugins?.length)
  const results = market.plugins.map((p) => {
    const root = resolve(repoRoot, p.source)
    const result = validatePlugin(root)
    assert.equal(p.name, result.name, `marketplace entry ${p.name} does not match its plugin`)
    return result
  })
  // One tag releases every plugin, all verified against one x-platform release.
  for (const r of results) assert.equal(r.version, results[0].version, `${r.name} ${r.version}: every plugin ships one version, ${results[0].name} is ${results[0].version}`)
  const out = drifted(repoRoot)
  assert.deepEqual(out, [], `shared files out of sync; run node scripts/sync-shared.mjs:\n  ${out.join('\n  ')}`)
  // The no-git marketplace (added by URL) lists the same plugins, each from the zip of this
  // commit's own release, never `latest`: a `release/<x.y.z>` branch's copy must install that
  // branch's release, not main's.
  const zipMarket = json(join(repoRoot, 'setup/marketplace.json'))
  assert.equal(zipMarket.name, market.name, 'setup/marketplace.json: name differs from the git marketplace')
  assert.deepEqual(zipMarket.plugins.map(p => p.name), market.plugins.map(p => p.name), 'setup/marketplace.json: plugins differ')
  for (const p of zipMarket.plugins) {
    const { version } = results.find(r => r.name === p.name)
    assert.equal(p.source?.source, 'archive', `setup/marketplace.json: ${p.name} must use an archive source`)
    assert.equal(p.source.url, `https://github.com/aspen-crm/aspen-code/releases/download/v${version}/${p.name}.zip`,
      `setup/marketplace.json: ${p.name} must install the v${version} release's ${p.name}.zip`)
  }
  return results
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  const targets = process.argv.slice(2)
  const results = targets.length ? targets.map(t => validatePlugin(resolve(t))) : validateMarketplace(repo)
  for (const r of results) console.log(JSON.stringify(r))
}
