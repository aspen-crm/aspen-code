#!/usr/bin/env node
// Files more than one plugin ships. An installed plugin reads only its own folder (the host copies
// it, nothing outside it), so each plugin carries its own copy. This is the one list of them: the
// first path is the source, edited by hand; the others are copies, never edited.
//
//   node scripts/sync-shared.mjs           copy each source over its copies
//   node scripts/sync-shared.mjs --check   exit 1 if a copy differs (scripts/validate.mjs checks it too)
import { copyFileSync, existsSync, mkdirSync, readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

const repo = join(dirname(fileURLToPath(import.meta.url)), '..')
const IM = 'plugins/aspen-instance-migration'
const SF = 'plugins/aspen-salesforce-migration'

export const SHARED = [
  // One x-platform pin for every plugin (scripts/pin-xplatform.mjs writes the source).
  ['plugins/aspen-code/xplatform.json', [`${IM}/xplatform.json`, `${SF}/xplatform.json`]],
  // The Aspen half of a Salesforce migration is the instance-migration loader, unchanged.
  [`${IM}/skills/instance-migration/scripts/migrate.mjs`, [`${SF}/skills/salesforce-migration/scripts/migrate.mjs`]],
  [`${IM}/skills/instance-migration/scripts/signin.mjs`, [`${SF}/skills/salesforce-migration/scripts/signin.mjs`]],
  [`${IM}/skills/instance-migration/mapping-format.md`, [`${SF}/skills/salesforce-migration/aspen-mapping-format.md`]]
]

// The copies that are missing or differ from their source, as "copy (from source)".
export function drifted (root = repo) {
  const out = []
  for (const [from, copies] of SHARED) {
    const want = readFileSync(join(root, from))
    for (const to of copies) {
      if (!existsSync(join(root, to)) || !readFileSync(join(root, to)).equals(want)) out.push(`${to} (from ${from})`)
    }
  }
  return out
}

export function sync (root = repo) {
  const changed = drifted(root)
  for (const [from, copies] of SHARED) {
    for (const to of copies) {
      mkdirSync(dirname(join(root, to)), { recursive: true })
      copyFileSync(join(root, from), join(root, to))
    }
  }
  return changed
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  if (process.argv.includes('--check')) {
    const out = drifted()
    if (out.length) { console.error(`out of sync; run node scripts/sync-shared.mjs:\n  ${out.join('\n  ')}`); process.exit(1) }
    console.log('shared files in sync')
  } else {
    const changed = sync()
    console.log(changed.length ? `copied:\n  ${changed.join('\n  ')}` : 'shared files in sync')
  }
}
