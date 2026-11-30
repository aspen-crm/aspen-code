/**
 * PreToolUse hook on Claude Code `Bash` and Codex `exec_command`: checks the folder and instance
 * of each `aspen` command before it runs.
 *
 * Denies:
 * - `aspen move` outside an instance folder, where it reaches whatever instance is logged in;
 * - `aspen move`, `status` or `init` in a folder of another instance than the login;
 * - `aspen login` with an API key, or without `--agent no` and `ASPEN_INTERACTIVE=1`.
 * Asks first (Codex hooks cannot prompt, so there it denies and says to confirm with the user):
 * - `aspen move`, `status` or `init` aimed at another instance folder than the session's;
 * - `aspen init` outside `~/Aspen`;
 * - `aspen logout`.
 *
 * Reads only `.aspen/config.toml` files and the login's instance, and follows `cd`, subshells,
 * `bash -c`, command prefixes and `--dir`. A guardrail, not a sandbox; any error fails open.
 */

import { realpathSync } from 'node:fs'
import { homedir } from 'node:os'
import { basename, dirname, isAbsolute, join, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { finish } from './hook-io.mjs'
import {
  CLI_NAMES, credentialsPath, instanceDir, loggedInInstance, loginCommand, sameInstance as same
} from './session-start.mjs'

const real = (p        )         => {
  try { return realpathSync.native(p) } catch {}
  const parent = dirname(p)
  return parent === p ? p : join(real(parent), basename(p))
}
const HELP = new Set(['--help', '-h', 'help', '--version', '-V'])
// Flags whose next word is their value, not a subcommand.
const VALUED = new Set(['--dir', '--agent', '--import-mode', '--config-vars-file', '--file', '--platform-dir',
  '--custom-dir', '-i', '--instance', '-k', '--api-key', '--credential-store'])

                                                                                             

/**
 * Splits a shell command into the words of each simple command, in order, with `open`/`close`
 * around a POSIX subshell. Quotes, escapes, redirections, comments and heredocs read as in a shell.
 */
export function tokens (command        , powershell = false)          {
  const text = String(command ?? '')
  const out          = []
  const escape = powershell ? '`' : '\\'
  let words           = []; let word = ''; let has = false; let quote                = null
  let target = false
  const heredocs                                    = []
  const endWord = () => {
    if (has && !target) words.push(word)
    if (has) target = false
    word = ''; has = false
  }
  const endCommand = () => {
    endWord(); target = false
    if (words.length) out.push({ kind: 'words', words })
    words = []
  }
  const fd = (k        ) => text[k] === '&' && /[\d-]/.test(text[k + 1] ?? '')
  for (let i = 0; i < text.length; i++) {
    const c = text[i]
    if (quote === "'") {
      if (c !== "'") word += c
      else if (powershell && text[i + 1] === "'") { word += c; i++ } else quote = null
      continue
    }
    if (c === escape && (quote === null || powershell || '"\\$`\n'.includes(text[i + 1] ?? ''))) {
      if (text[i + 1] !== '\n') { word += text[i + 1] ?? ''; has = true }
      i++
      continue
    }
    if (quote === '"') { if (c === '"') quote = null; else word += c; continue }
    if (c === '"' || c === "'") { quote = c; has = true; continue }
    if (c === '#' && !has) { while (i + 1 < text.length && text[i + 1] !== '\n') i++; continue }
    if (c === '\n') {
      endCommand()
      for (const { tag, strip } of heredocs.splice(0)) {
        let end = text.indexOf('\n', i + 1)
        for (;;) {
          const line = text.slice(i + 1, end < 0 ? text.length : end)
          i = end < 0 ? text.length : end
          if ((strip ? line.replace(/^\t+/, '') : line) === tag || end < 0) break
          end = text.indexOf('\n', i + 1)
        }
      }
      continue
    }
    if (/\s/.test(c)) { endWord(); continue }
    if (c === '<' && text[i + 1] === '<' && text[i + 2] !== '<' && !powershell) {
      endWord()
      i += 2
      const strip = text[i] === '-'
      if (strip) i++
      while (text[i] === ' ' || text[i] === '\t') i++
      let tag = ''
      for (; i < text.length && !/[\s;&|<>()]/.test(text[i]); i++) {
        const q = text[i]
        if (q === '"' || q === "'") {
          const close = text.indexOf(q, i + 1)
          tag += text.slice(i + 1, close < 0 ? text.length : close)
          i = close < 0 ? text.length : close
        } else if (q === '\\') tag += text[++i] ?? ''
        else tag += q
      }
      i--
      heredocs.push({ tag, strip })
      continue
    }
    if (c === '<' || c === '>' || (c === '&' && text[i + 1] === '>')) {
      if (/^\d+$/.test(word)) { word = ''; has = false }
      endWord()
      while (/[<>&|]/.test(text[i + 1] ?? '') && !fd(i + 1)) i++
      if (fd(i + 1)) { i += 2; while (/\d/.test(text[i + 1] ?? '')) i++ } else target = true
      continue
    }
    if (c === '&' && powershell && text[i + 1] !== '&') { endWord(); continue }
    if (c === ';' || c === '|' || c === '&') { endCommand(); continue }
    if (c === '(' || c === ')') {
      if (c === '(' && /[$@]$/.test(word)) { word = word.slice(0, -1); has = word.length > 0 }
      endCommand()
      if (!powershell) out.push({ kind: c === '(' ? 'open' : 'close' })
      continue
    }
    word += c; has = true
  }
  endCommand()
  return out
}

/** `~`, `$HOME` and `${HOME}` as the shell would expand them at the start of a word. */
const expand = (p        , home        ) => {
  const x = p.replace(/^\$(HOME\b|\{HOME\})/, '~')
  return x === '~' ? home : /^~[\\/]/.test(x) ? join(home, x.slice(2)) : x
}
const at = (base        , p        , home        ) => { const x = expand(p, home); return isAbsolute(x) ? x : resolve(base, x) }

                      
                
                 
             
             
                    
                
 

const ASSIGNMENT = /^[A-Za-z_][A-Za-z0-9_]*=/
// Words that run the command after them, each with the options that take a value.
const PREFIXES = new Map([
  ['env', new Set(['-u', '--unset', '-C', '--chdir', '-S', '--split-string'])],
  ['command', new Set        ()],
  ['exec', new Set(['-a'])],
  ['time', new Set(['-f', '--format', '-o', '--output'])],
  ['nohup', new Set        ()],
  ['sudo', new Set(['-u', '--user', '-g', '--group', '-C', '--close-from', '-D', '--chdir', '-h',
    '--host', '-p', '--prompt', '-r', '--role', '-t', '--type', '-U', '--other-user', '-T',
    '--command-timeout'])]
])
const KEYWORDS = new Set(['{', '}', '!', 'if', 'then', 'else', 'elif', 'do', 'while', 'until'])
const SHELLS = new Set(['bash', 'sh', 'zsh', 'dash', 'ksh'])
const CD = new Set(['cd', 'pushd', 'chdir', 'set-location', 'sl', 'push-location'])
const program = (word        ) => (word.split(/[\\/]/).pop() ?? '').toLowerCase()

/**
 * The command a list of words runs once prefixes and assignments are read off, or null for
 * `command -v`, which only looks a name up.
 */
function unwrap (words          ) {
  let i = 0; let confirmed = false
  for (;;) {
    const w = words[i]
    if (w === undefined) break
    if (ASSIGNMENT.test(w)) { if (w === 'ASPEN_CODE_CONFIRMED=1') confirmed = true; i++; continue }
    if (KEYWORDS.has(w)) { i++; continue }
    const valued = PREFIXES.get(program(w))
    if (!valued) break
    if (program(w) === 'command' && /^-[a-zA-Z]*[vV]/.test(words[i + 1] ?? '')) return null
    i++
    while (i < words.length && words[i].startsWith('-') && words[i] !== '-') {
      const option = words[i++]
      if (option === '--') break
      if (valued.has(option)) i++
    }
  }
  return { words: words.slice(i), confirmed }
}

/** The folder a `cd`, `pushd` or PowerShell `Set-Location`/`Push-Location` moves to. */
function destination (args          , here        , previous        , home        ) {
  for (let k = 0; k < args.length; k++) {
    const w = args[k]
    if (/^-(path|literalpath|lp)$/i.test(w) || w === '--') {
      return args[k + 1] === undefined ? home : at(here, args[k + 1], home)
    }
    if (w === '-') return previous
    if (w.startsWith('-')) continue
    return at(here, w, home)
  }
  return home
}

/**
 * Each `aspen` invocation in a shell command or one argv: its binary, subcommand, and folder
 * (the running `cd`, `--dir`, or the path of `aspen move PATH --rust|--typescript --dev`).
 */
export function invocations (
  command                   , cwd        , home = homedir(), powershell = false
)               {
  const found               = []
  const outer           = []
  let here = cwd
  let previous = cwd
  const list          = typeof command === 'string'
    ? tokens(command, powershell)
    : [{ kind: 'words', words: command }]
  for (const token of list) {
    if (token.kind === 'open') { outer.push(here); continue }
    if (token.kind === 'close') { here = outer.pop() ?? here; continue }
    const unwrapped = unwrap(token.words)
    if (!unwrapped) continue
    const { words, confirmed } = unwrapped
    const head = words[0]
    if (!head) continue
    const name = program(head)
    if (CD.has(name)) {
      const next = destination(words.slice(1), here, previous, home)
      previous = here; here = next
      continue
    }
    if (SHELLS.has(name)) {
      for (let k = 1; k < words.length && words[k].startsWith('-') && words[k] !== '--'; k++) {
        if (words[k] === '-o' || words[k] === '+o') { k++; continue }
        if (!/^-[a-zA-Z]*c[a-zA-Z]*$/.test(words[k])) continue
        const inner = invocations(words[k + 1] ?? '', here, home)
        found.push(...inner.map((inv) => ({ ...inv, confirmed: inv.confirmed || confirmed })))
        break
      }
      continue
    }
    if (!CLI_NAMES.includes(name)) continue
    const args = words.slice(1)
    if (args.some((a) => HELP.has(a))) continue
    const positional = []
    for (let k = 0; k < args.length; k++) {
      if (VALUED.has(args[k])) { k++; continue }
      if (!args[k].startsWith('-')) positional.push(args[k])
    }
    let dir = here
    let sub = positional[1] ?? ''
    const d = args.findIndex((a) => a === '--dir' || a.startsWith('--dir='))
    if (d >= 0) {
      const value = args[d].includes('=') ? args[d].split('=').slice(1).join('=') : args[d + 1]
      if (value) dir = at(here, value, home)
    } else if (positional[0] === 'move' && args.some((a) => a === '--rust' || a === '--typescript')) {
      if (positional[1]) dir = at(here, positional[1], home)
      sub = ''
    }
    found.push({ binary: head, command: positional[0] ?? '', sub, dir, confirmed, args })
  }
  return found
}

/**
 * Whether `aspen login` has the shape the CLI runs OAuth in under an agent: `--agent no`, and
 * ASPEN_INTERACTIVE set to 1/true on the command, by `export` or `$env:`, or in the environment.
 */
const agentLogin = (args          , command        , env                   ) =>
  args.some((a, k) => a === '--agent=no' || (a === '--agent' && args[k + 1] === 'no')) &&
  (/ASPEN_INTERACTIVE\s*=\s*['"]?(1|true)\b/i.test(command) || /^(1|true)$/i.test(String(env.ASPEN_INTERACTIVE ?? '').trim()))

                       
                            
             
                         
               
                      
 
// A question for the user: `user` is the one line they read, `model` what the model is told.
                                             

export function decide (
  { command, cwd, env = process.env, home = homedir(), powershell = false }             
) {
  const session = instanceDir(cwd)
  const login = loggedInInstance(credentialsPath(env, home))
  const hard           = []; const confirm        = []
  const text = typeof command === 'string' ? command : command.join(' ')

  for (const inv of invocations(command, cwd, home, powershell)) {
    const target = instanceDir(inv.dir)
    const verb = [inv.command, inv.command === 'move' ? inv.sub : ''].filter(Boolean).join(' ')

    if (inv.command === 'login') {
      const flag = (name        ) => inv.args.some((a) => a === name || a.startsWith(`${name}=`))
      if (flag('-k') || flag('--api-key')) {
        hard.push(
          'This plugin never signs in with an API key. ' +
          'Log in with OAuth in the browser using `getting-started` step 2.'
        )
      } else if (!agentLogin(inv.args, text, env)) {
        hard.push(
          'Under an agent, `aspen login` refuses OAuth unless told the user is there to approve ' +
          `it in the browser. Run it as \`${loginCommand('<instance URL>')}\`, ` +
          'with a timeout of at least 6 minutes; see `getting-started` step 2.'
        )
      }
      continue
    }
    if (inv.command === 'logout' && !inv.confirmed) {
      const user = `\`aspen logout\` removes the stored login for \`${login ?? 'the current instance'}\`.`
      confirm.push({ user, model: `${user} The user has to log in again afterwards. Only with their go-ahead.` })
      continue
    }

    // A new instance folder outside ~/Aspen; a re-run inside an instance folder refreshes it.
    if (inv.command === 'init' && !target && !inv.confirmed) {
      const aspenRoot = join(home, 'Aspen')
      const fold = (p        ) => (process.platform === 'win32' || process.platform === 'darwin' ? real(p).toLowerCase() : real(p))
      if (fold(inv.dir) !== fold(aspenRoot)) {
        const user = `\`aspen init\` would create this instance's folder under \`${inv.dir}\`, not \`${aspenRoot}\`.`
        confirm.push({ user, model: `${user} Instance folders live in \`${aspenRoot}\` unless the user chose another place: run \`aspen init --dir ${aspenRoot}\`, or run this only if the user picked \`${inv.dir}\`.` })
      }
      continue
    }

    const deploys = inv.command === 'move'
    const bound = deploys || inv.command === 'status' || inv.command === 'init'

    // A deploy outside every instance folder.
    if (deploys && !target) {
      hard.push(
        `\`aspen ${verb}\` is not running in an instance folder (\`${inv.dir}\`), ` +
        'so nothing checks which instance it reaches: it would act on whatever is logged in' +
        `${login ? ` (\`${login}\`)` : ''}. Run it from the instance folder` +
        `${session ? ` with \`cd ${session.dir} && …\`` : ''}.`
      )
      continue
    }

    // A folder of another instance than the login.
    if (bound && target?.instance && login && !same(target.instance, login)) {
      hard.push(`\`${target.dir}\` belongs to \`${target.instance}\`, but the CLI is logged in to \`${login}\`, so \`aspen ${verb}\` would be refused or reach the wrong instance. Tell the user that logging in again replaces the current login, then log in to this folder's instance: \`${loginCommand(target.instance)}\` (\`getting-started\` step 2).`)
      continue
    }

    // Another instance folder than the session's.
    if (bound && !inv.confirmed && session && target && real(target.dir) !== real(session.dir)) {
      const user = `\`aspen ${verb}\` targets \`${target.dir}\` (\`${target.instance}\`), not this session's instance folder \`${session.dir}\`.`
      confirm.push({ user, model: `This session works in \`${session.dir}\` (\`${session.instance}\`), but \`aspen ${verb}\` targets \`${target.dir}\` (\`${target.instance}\`), a different instance folder. Run it only if the user asked for that folder.` })
    }
  }
  const asks = new Map(confirm.map((ask) => [ask.model, ask]))
  return { hard: [...new Set(hard)], confirm: [...asks.values()] }
}

                           
                    
                                                                              
              
                  
 
                      
                                    
                                  
                            
 
                                                                                               

/**
 * The hook's decision for one tool call: Claude Code's `Bash` `command`, or Codex's `exec_command`
 * `cmd`, a string or an argv checked both as a command and as a shell running its last element.
 */
export function evaluate (payload                        , env = process.env) {
  const input = payload?.tool_input ?? {}
  if (payload?.tool_name !== 'Bash' && payload?.tool_name !== 'exec_command') return null
  const raw = input.command ?? input.cmd
  const codex = Boolean(env.PLUGIN_ROOT || payload.turn_id || payload.tool_name === 'exec_command')
  // Codex runs a string `cmd` in the user's shell, which is PowerShell on Windows.
  const powershell = Array.isArray(raw)
    ? raw.length > 1 && /^(pwsh|powershell)(\.exe)?$/.test(program(String(raw[0])))
    : codex && process.platform === 'win32'
  const commands                        = Array.isArray(raw)
    ? [raw.map(String), String(raw[raw.length - 1] ?? '')]
    : raw ? [raw] : []
  if (!commands.some((c) => /aspen/i.test(String(c)))) return null
  const cwd = input.workdir || payload.cwd || process.cwd()
  const home = env.HOME || env.USERPROFILE || homedir()
  const results = commands.map((command) =>
    decide({ command, cwd, env, home, powershell: typeof command === 'string' && powershell }))
  const hard = [...new Set(results.flatMap((r) => r.hard))]
  const asks = results.flatMap((r) => r.confirm)
  const confirm = [...new Map(asks.map((ask) => [ask.model, ask])).values()]
  const out = (fields            )                   => ({ hookSpecificOutput: { hookEventName: 'PreToolUse', ...fields } })
  if (hard.length) return out({ permissionDecision: 'deny', permissionDecisionReason: hard.join('\n\n') })
  if (!confirm.length) return null
  const reason = confirm.map((ask) => ask.model).join('\n\n')
  // Codex cannot prompt from a hook, so its "ask" is a deny that tells the model to ask the user.
  return codex
    ? out({ permissionDecision: 'deny', permissionDecisionReason: `${reason}\n\nAsk the user first; if they confirm, say so and re-run the same command with ASPEN_CODE_CONFIRMED=1 in front of it.` })
    : out({
      permissionDecision: 'ask',
      permissionDecisionReason: confirm.map((ask) => ask.user).join(' '),
      additionalContext: reason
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
    const payload = JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}')                          
    output = evaluate(payload)
  } catch { /* fail open: a guard that crashes must not take the session with it */ }
  finish(output)
}
