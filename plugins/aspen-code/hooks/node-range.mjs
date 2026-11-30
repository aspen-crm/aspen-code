// The versions the plugin checks against release.json: the Node range, and installed packages.

// Minimal semver: does `version` satisfy a caret range like ^1.2.3?
export const parseVersion = (v        ) =>
  (String(v).match(/(\d+)\.(\d+)\.(\d+)/) || []).slice(1).map(Number)
export function satisfiesCaret (version        , range        ) {
  const v = parseVersion(version); const r = parseVersion(range)
  if (v.length < 3 || r.length < 3) return false
  if (v[0] !== r[0]) return false
  if (v[1] !== r[1]) return v[1] > r[1]
  return v[2] >= r[2]
}

// Whether version `a` is older than version `b`; false when either does not parse.
export function versionBefore (a        , b        ) {
  const x = parseVersion(a); const y = parseVersion(b)
  if (x.length < 3 || y.length < 3) return false
  for (let i = 0; i < 3; i++) if ((x[i] ?? 0) !== (y[i] ?? 0)) return (x[i] ?? 0) < (y[i] ?? 0)
  return false
}

// What to tell the model when the Node running the hooks misses the pinned UI tooling's range.
export function nodeNote (range                    , version = process.version) {
  if (!range || satisfiesCaret(version, range)) return null
  return `This session runs the plugin's hooks on Node ${version}, but the plugin and the UI ` +
    `tooling need Node ${range}, so its folder and instance checks may not run. At the first ` +
    'opportunity, tell the user and offer to fix it: invoke the `getting-started` skill (step 4).'
}
