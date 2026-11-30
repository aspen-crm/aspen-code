/**
 * PreToolUse hook on Claude Code `Write`/`Edit`/`MultiEdit` and Codex `apply_patch`. It judges
 * each file in an instance directory as it will read after the write, counting only new findings:
 * - guard-ui-tokens.mjs denies styling in `typescript/` that bypasses the design system;
 * - guard-custom-ui-surface.mjs asks once when a write first declares a page, layout section or
 *   page tab. Codex hooks cannot prompt, so there the question goes in as context.
 * Offline and read-only; any error fails open.
 */

import { realpathSync } from 'node:fs'
import { dirname, relative, sep } from 'node:path'
import { pathToFileURL } from 'node:url'
import { afterText, newSurfaces, surfaceNote, surfaceQuestion } from './guard-custom-ui-surface.mjs'
import { contentOf, decide as styling } from './guard-ui-tokens.mjs'
import { filePath, patchFiles, readText } from './patch-input.mjs'
import { instanceDir } from './session-start.mjs'
import { finish } from './hook-io.mjs'
                                                                        

                    
                                     
                                   
                            
 
// `after` is null when an Edit cannot be replayed against the file on disk.
                  
              
                       
                      
                  
                
 

const out = (fields          ) => ({ hookSpecificOutput: { hookEventName: 'PreToolUse', ...fields } })
const TOOLS = new Set                    (['Write', 'Edit', 'MultiEdit', 'apply_patch'])

// The top-level folder of the instance directory a path sits in, or null outside one.
const instanceFolder = (path        ) => {
  const here = instanceDir(dirname(path))
  return here == null ? null : relative(here.dir, path).split(sep)[0]
}

function changesOf (payload             , cwd        )           {
  const input = payload.tool_input ?? {}
  if (payload.tool_name === 'apply_patch') {
    // A patch's "before" is the file as the patch found it, which may be an earlier hunk's output.
    return patchFiles(input.command, cwd).filter((c) => !c.deleted).map((c) => ({
      path: c.path,
      before: c.original,
      after: c.content,
      input: { content: c.content },
      read: (path        ) => (path === c.path ? c.before : readText(path))
    }))
  }
  if (!input.file_path) return []
  const path = filePath(input.file_path, cwd)
  const before = readText(path)
  return [{ path, before, after: afterText(path, input, () => before), input, read: readText }]
}

export function evaluate (payload             , env = process.env) {
  if (!TOOLS.has(payload?.tool_name)) return null
  const codex = Boolean(env.PLUGIN_ROOT || payload.turn_id || payload.tool_name === 'apply_patch')
  const cwd = payload.cwd || process.cwd()

  const hard = []
  const surfaces = []
  for (const change of changesOf(payload, cwd)) {
    const folder = instanceFolder(change.path)
    if (folder == null) continue
    surfaces.push(...newSurfaces(change.path, change.input, change.read))
    if (folder !== 'typescript') continue
    const reason = change.after === null
      ? styling(change.path, contentOf(change.input), undefined, false)
      : styling(change.path, change.after, undefined, true, change.before)
    if (reason) hard.push(reason)
  }
  if (hard.length) {
    return out({ permissionDecision: 'deny', permissionDecisionReason: [...new Set(hard)].join('\n\n') })
  }
  if (!surfaces.length) return null
  const added = [...new Set(surfaces)]
  if (codex) return out({ additionalContext: surfaceNote(added) })
  return out({
    permissionDecision: 'ask',
    permissionDecisionReason: surfaceQuestion(added),
    additionalContext: surfaceNote(added)
  })
}

function invokedDirectly () {
  const argv = process.argv[1]
  if (!argv) return false
  if (import.meta.url === pathToFileURL(argv).href) return true
  try { return import.meta.url === pathToFileURL(realpathSync(argv)).href } catch { return false }
}

if (invokedDirectly()) {
  let output = null
  try {
    const chunks           = []
    for await (const chunk of process.stdin) chunks.push(chunk)
    output = evaluate(JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}')               )
  } catch { /* fail open: a guard that crashes must not take the session with it */ }
  finish(output)
}
