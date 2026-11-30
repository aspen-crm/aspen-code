/**
 * Surface check that guard-ui.mjs runs: asks once when a write first declares a custom UI surface,
 * so the author confirms a page is the right tier before building on it. A surface is a route or
 * layout section in `typescript/aspen.client.json`, a `custom_route` tab or a `custom_code` layout
 * section. Later edits to a surface pass silently; the decision itself is in `model-first`.
 */

import { readFileSync } from 'node:fs'
                                                           

                                                                  
                                                                                                            
                      
                                         
                                            
                               
               
                  
                     
                     
 

// ---- which files declare a surface --------------------------------------------------

/** The files that can declare a surface, at their paths in an instance directory. */
const UI_DESCRIPTOR = /(^|[/\\])typescript[/\\]aspen\.client\.json$/
const TAB = /(^|[/\\])metadata[/\\]custom[/\\]tab_p[/\\][^/\\]+\.json$/
const LAYOUT = /(^|[/\\])metadata[/\\]custom[/\\]object_p[/\\]layout_p[/\\][^/\\]+\.json$/

export const watched = (path        ) =>
  UI_DESCRIPTOR.test(path) || TAB.test(path) || LAYOUT.test(path)

// ---- what counts as a surface -------------------------------------------------------

/** A retired (`"active": false`) component is not a surface. */
const live = (entry                      ) => entry?.active !== false

/** The surfaces a file declares, as one-line descriptors that compare across versions. */
export function surfacesIn (path        , source        ) {
  let doc                   
  try { doc = JSON.parse(source) } catch { return null }
  if (!doc || typeof doc !== 'object') return null
  const found = new Set        ()

  if (UI_DESCRIPTOR.test(path)) {
    // A route without a `name` is known by its path.
    for (const route of doc.routing?.routes ?? []) {
      if (!route || !live(route)) continue
      if (route.name) found.add(`route \`${route.name}\` (${route.path ?? 'no path'})`)
      else if (route.path) found.add(`route \`${route.path}\``)
    }
    for (const section of doc.layout?.sections ?? []) {
      if (section?.name && live(section)) {
        const on = section['allowed-objects']?.join(', ')
        found.add(`layout section \`${section.name}\`${on ? ` on ${on}` : ''}`)
      }
    }
  }

  if (TAB.test(path) && doc['tab-type'] === 'custom_route' && live(doc)) {
    found.add(`page tab \`${doc.name ?? '?'}\` -> \`${doc['ui-route'] ?? '?'}\``)
  }

  if (LAYOUT.test(path)) {
    for (const section of doc.sections ?? []) {
      if (section?.['section-type'] === 'custom_code' && live(section)) {
        found.add(`\`custom_code\` section \`${section.name ?? '?'}\` on layout \`${doc.name ?? '?'}\``)
      }
    }
  }

  return found
}

// ---- reconstructing what the file will say ------------------------------------------

/**
 * The file as it will read after the write: a Write's content, or an Edit replayed on the file on
 * disk. Null when that can't be worked out, and the guard then stays quiet.
 */
export function afterText (path        , toolInput                       , read           = readOnDisk) {
  if (typeof toolInput?.content === 'string') return toolInput.content

  const edits = Array.isArray(toolInput?.edits)
    ? toolInput.edits
    : (typeof toolInput?.new_string === 'string' ? [toolInput] : [])
  if (!edits.length) return null

  let text = read(path)
  if (text === null) return null

  for (const edit of edits) {
    const from = typeof edit?.old_string === 'string' ? edit.old_string : null
    const to = typeof edit?.new_string === 'string' ? edit.new_string : null
    if (from === null || to === null) return null
    if (from === '') { text = to; continue }
    if (edit.replace_all) {
      if (!text.includes(from)) return null
      text = text.split(from).join(to)
      continue
    }
    const at = text.indexOf(from)
    if (at === -1) return null
    text = text.slice(0, at) + to + text.slice(at + from.length)
  }
  return text
}

function readOnDisk (path        ) {
  try { return readFileSync(path, 'utf8') } catch { return null }
}

// ---- the decision -------------------------------------------------------------------

/** The surfaces this write declares that the file on disk does not. */
export function newSurfaces (
  filePath                    , toolInput                       , read           = readOnDisk
) {
  const path = String(filePath ?? '')
  if (!watched(path)) return []

  const after = afterText(path, toolInput, read)
  if (after === null) return []
  const now = surfacesIn(path, after)
  if (!now || now.size === 0) return []

  // A new file: every surface in it is new.
  const previous = read(path)
  const before = previous === null ? new Set() : (surfacesIn(path, previous) ?? new Set())

  return [...now].filter((surface) => !before.has(surface))
}

/** The one line a person approving the write reads. */
export const surfaceQuestion = (added          ) =>
  `New custom UI surface: ${added.join('; ')}. Allow it if a page, not metadata, is right for it.`

/** What the model is told to do about the new surfaces. */
export const surfaceNote = (added          ) => [
  'This declares a custom UI surface. On Aspen the page is the LAST tier: a surface built ' +
  'over fields the model does not hold has nothing behind it: the values it shows cannot be ' +
  'listed, filtered, sorted, reported on, read by a trigger, or seen by the MCP, and ' +
  'the next surface that needs them reimplements them. Metadata can\'t be deleted yet, so ' +
  'this is the last cheap moment to change tier.',
  'New here:\n' + added.map((surface) => `  - ${surface}`).join('\n'),
  'Before this lands, say which object and fields it reads, and why a `layout_p`, ' +
  '`list_view_p` or `tab_p` cannot carry it. A derived number belongs in a stored field ' +
  'maintained by a trigger on its inputs; a set of states belongs in a `lifecycle_p`; a rule ' +
  'about what may be saved belongs in a before-trigger that rejects the row with a field error, because the page ' +
  'is bypassed by the data API, the MCP and every bulk load.',
  'The `model-first` skill has the placement table to fill in. If the model is already there ' +
  'and this genuinely renders what no layout can (an editable grid, a chart, a timeline, a ' +
  'multi-object workspace), that is a real answer: say so and carry on.'
].join('\n\n')

export function decide (filePath                    , toolInput                       , read           = readOnDisk) {
  const added = newSurfaces(filePath, toolInput, read)
  return added.length ? surfaceNote(added) : null
}
