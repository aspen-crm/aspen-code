/**
 * Styling checks that guard-ui.mjs runs on each write to an instance's `typescript/`. Each new
 * finding is denied with its fix:
 * - a hardcoded color (hex, a color function or a CSS color name), shadow, or a px, rem, em or pt
 *   spacing, radius, border width, font size or line height, or font value, where a token exists;
 * - an `--ap-*` name the installed SDK's token snapshot does not define (no snapshot, no check);
 * - a table, button, select or textarea styled from semantic tokens, not its component tokens;
 * - a native `<select>`, `<datalist>` or date/time `<input>`;
 * - a text glyph, emoji or HTML entity (`&times;`) standing in for an icon.
 * `aspen-token-exempt: <reason>` on a line or the line above exempts that line's value or glyph;
 * `aspen-component-exempt` in a file exempts it from the component and native-control checks.
 */

import { existsSync, readFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
                                                 

                                                          
                                                                                                               
                                                                                                     
                                                                          
                                                   
                                                                                                

const SDK_PACKAGE = join('node_modules', '@aspen-crm', 'sdk')

/** The `--ap-*` custom properties a stylesheet declares. */
export function tokenNamesIn (css        )              {
  return new Set(Array.from(css.matchAll(/(--ap-[\w-]+)\s*:/g), (match) => match[1]))
}

/** The installed `@aspen-crm/sdk` nearest the file, resolved as Node would, or null. */
export function findSdkDirectory (filePath                    ) {
  let dir = dirname(resolve(String(filePath ?? '')))
  for (;;) {
    const candidate = join(dir, SDK_PACKAGE)
    if (existsSync(join(candidate, 'package.json'))) return candidate
    const parent = dirname(dir)
    if (parent === dir) return null
    dir = parent
  }
}

/** The token names in the SDK's snapshot, found as aspen-ui finds it; null without one. */
export function loadSdkTokenNames (sdkDirectory               ) {
  if (!sdkDirectory) return null
  try {
    const manifest = JSON.parse(readFileSync(join(sdkDirectory, 'dist', 'manifest.json'), 'utf8'))               
    if (!manifest.tokenStyleSheetFilePath) return null
    const css = readFileSync(join(sdkDirectory, 'dist', manifest.tokenStyleSheetFilePath), 'utf8')
    const names = tokenNamesIn(css)
    return names.size ? names : null
  } catch {
    return null
  }
}

const cache = new Map                                   ()

export function tokenNamesFor (filePath        ) {
  const sdk = findSdkDirectory(filePath)
  if (!cache.has(sdk)) cache.set(sdk, loadSdkTokenNames(sdk))
  return cache.get(sdk)
}

// ---- what this guard looks at ------------------------------------------------------

/** Source files of an instance's `typescript/` project, outside `node_modules` and `dist`. */
const UI_SOURCE = /(^|[/\\])typescript[/\\](?!(.*[/\\])?(node_modules|dist)[/\\]).*\.(ts|tsx|js|jsx|mjs|css|scss)$/

/** On a line or the line above, exempts that line: `aspen-token-exempt: <reason>`. */
const EXEMPT = /aspen-token-exempt/

// ---- stripping what must not be scanned --------------------------------------------

/** Blanks a span with spaces, so columns and line numbers still match the original. */
const blank = (text        , start        , end        ) =>
  text.slice(0, start) + text.slice(start, end).replace(/[^\n]/g, ' ') + text.slice(end)

/** Blanks block comments only: in a CSS template literal, `//` is not a comment. */
export function stripBlockComments (source        ) {
  let out = source
  for (const match of source.matchAll(/\/\*[\s\S]*?\*\//g)) {
    out = blank(out, match.index, match.index + match[0].length)
  }
  return out
}

/** Blanks `var()` calls, nested fallbacks included: the token, not its fallback, applies. */
export const stripVarCalls = (source        ) => stripCalls(source, 'var(')

// Blanks every `name(...)` call, nested parens included.
function stripCalls (source        , name        ) {
  let out = source
  for (let i = 0; i < out.length; i++) {
    if (!out.startsWith(name, i)) continue
    let depth = 0
    let end = i
    for (let j = i + name.length - 1; j < out.length; j++) {
      if (out[j] === '(') depth++
      else if (out[j] === ')') {
        depth--
        if (depth === 0) { end = j + 1; break }
      }
    }
    if (end > i) {
      out = blank(out, i, end)
      i = end - 1
    }
  }
  return out
}

// ---- the rules ---------------------------------------------------------------------

/**
 * The CSS named colors. `transparent`, `currentColor`, `inherit` and the other keywords are not
 * here: they carry no value of their own. A name only counts as a whole word, so `theme.red` and
 * `--red` are not one.
 */
const NAMED_COLORS = 'aliceblue|antiquewhite|aqua|aquamarine|azure|beige|bisque|black|blanchedalmond|' +
  'blue|blueviolet|brown|burlywood|cadetblue|chartreuse|chocolate|coral|cornflowerblue|cornsilk|' +
  'crimson|cyan|darkblue|darkcyan|darkgoldenrod|darkgr[ae]y|darkgreen|darkkhaki|darkmagenta|' +
  'darkolivegreen|darkorange|darkorchid|darkred|darksalmon|darkseagreen|darkslateblue|' +
  'darkslategr[ae]y|darkturquoise|darkviolet|deeppink|deepskyblue|dimgr[ae]y|dodgerblue|firebrick|' +
  'floralwhite|forestgreen|fuchsia|gainsboro|ghostwhite|gold|goldenrod|gr[ae]y|green|greenyellow|' +
  'honeydew|hotpink|indianred|indigo|ivory|khaki|lavender|lavenderblush|lawngreen|lemonchiffon|' +
  'lightblue|lightcoral|lightcyan|lightgoldenrodyellow|lightgr[ae]y|lightgreen|lightpink|' +
  'lightsalmon|lightseagreen|lightskyblue|lightslategr[ae]y|lightsteelblue|lightyellow|lime|' +
  'limegreen|linen|magenta|maroon|mediumaquamarine|mediumblue|mediumorchid|mediumpurple|' +
  'mediumseagreen|mediumslateblue|mediumspringgreen|mediumturquoise|mediumvioletred|midnightblue|' +
  'mintcream|mistyrose|moccasin|navajowhite|navy|oldlace|olive|olivedrab|orange|orangered|orchid|' +
  'palegoldenrod|palegreen|paleturquoise|palevioletred|papayawhip|peachpuff|peru|pink|plum|' +
  'powderblue|purple|rebeccapurple|red|rosybrown|royalblue|saddlebrown|salmon|sandybrown|seagreen|' +
  'seashell|sienna|silver|skyblue|slateblue|slategr[ae]y|snow|springgreen|steelblue|tan|teal|' +
  'thistle|tomato|turquoise|violet|wheat|white|whitesmoke|yellow|yellowgreen'
const COLOR_LITERAL = new RegExp(String.raw`#[0-9a-fA-F]{3,8}\b|\brgba?\(|\bhsla?\(|\b(?:hwb|lab|lch|oklab|oklch)\(|` +
  String.raw`(?<![\w.$#-])(?:${NAMED_COLORS})(?![\w.$(-])`, 'i')
/** A length in px, rem, em or pt; zero is no hardcode, and a unitless number is left to each rule. */
const PX_LITERAL = /(?<![\w.-])-?(?!0*\.?0+(?:px|r?em|pt)\b)(\d+(\.\d+)?|\.\d+)(px|rem|em|pt)\b/

/** Keyed by CSS property: `240px` is a hardcode as `padding` but not as `min-width`. */
const RULES = [
  {
    properties: /^(color|background-color|background|border(-(top|right|bottom|left))?-color|outline-color|text-decoration-color|caret-color|fill|stroke|border(-(top|right|bottom|left))?|outline)$/,
    literal: COLOR_LITERAL,
    family: '--ap-sem-color-*',
    note: 'light and dark both come free from a color token; a literal is only ever correct in one of them'
  },
  {
    properties: /^box-shadow$/,
    literal: COLOR_LITERAL,
    family: '--ap-sem-elevation-*',
    note: 'shadows are deliberately heavier in dark mode'
  },
  {
    properties: /^(padding|margin)(-(top|right|bottom|left|inline|block)(-(start|end))?)?$|^(row-|column-)?gap$/,
    literal: PX_LITERAL,
    family: '--ap-sem-spacing-inner-* (inside a component) or --ap-sem-spacing-layout-* (between blocks)',
    note: 'spacing tokens tighten on their own at tablet and phone widths',
    length: true
  },
  {
    properties: /^border(-(top|bottom)-(left|right))?-radius$/,
    literal: PX_LITERAL,
    family: '--ap-sem-radius-*',
    note: null,
    length: true
  },
  {
    properties: /^border(-(top|right|bottom|left))?-width$/,
    literal: PX_LITERAL,
    family: '--ap-sem-border-width-*',
    note: null,
    length: true
  },
  {
    properties: /^font-size$/,
    literal: PX_LITERAL,
    family: '--ap-sem-font-size-*',
    note: 'display and heading sizes shrink on phones on their own',
    length: true
  },
  {
    properties: /^line-height$/,
    literal: PX_LITERAL,
    family: '--ap-sem-line-height-*',
    note: 'pair it with the font-size token of the same role'
  },
  {
    properties: /^font-weight$/,
    literal: /^\s*(\d{3}|bold|bolder)\s*$/,
    family: '--ap-sem-font-weight-*',
    note: null
  },
  {
    // A monospace stack is left alone: the system has no mono token.
    properties: /^(font-family|font)$/,
    literal: /system-ui|-apple-system|sans-serif|(?<!ui-)\bserif|Helvetica|Arial|Geist/i,
    skip: /\bmonospace\b/i,
    family: '--ap-sem-font-family-body',
    note: 'one family token covers every role'
  }
]

// A declaration in CSS (`padding: 16px`), a style object (`fontSize: 14`, `'font-size': '14px'`)
// or a style assignment (`el.style.padding = '8px'`). A JS value ends where its object entry does.
const ENTRY_END = String.raw`(?=\s*(?:[})\]]|$|,\s*(?:$|[}\]]|\.\.\.|['"]?[\w-]+['"]?\s*:)))`
const DECLARATION = new RegExp(String.raw`(^|[;{,(\s'"\x60])(['"]?)(-{0,2}[a-zA-Z][\w-]*)\2\s*:\s*` +
  String.raw`(?:(['"])([^'"\n]*)\4${ENTRY_END}|([\w.$-]+)${ENTRY_END}|([^;{}\n]*))`, 'g')
const STYLE_ASSIGNMENT = /\.style\.([a-zA-Z]+)\s*=\s*([^;\n]*)/g
const BARE_NUMBER = /^-?(\d+\.?\d*|\.\d+)$/
const kebab = (key        ) =>
  key.startsWith('--') ? key : key.replace(/([a-z\d])([A-Z])/g, '$1-$2').toLowerCase()
const unquoted = (value        ) => value.replace(/^(['"`])(.*)\1$/, '$2')

                                                                                     

function declarationsIn (line        ) {
  const found                = []
  const add = (key        , value        , match                 ) =>
    found.push({ property: kebab(key), value, start: match.index, end: match.index + match[0].length })
  for (const match of line.matchAll(DECLARATION)) add(match[3], match[5] ?? match[6] ?? match[7] ?? '', match)
  for (const match of line.matchAll(STYLE_ASSIGNMENT)) add(match[1], unquoted(match[2].trim()), match)
  return found
}

export function findHardcodedValues (source        ) {
  const scannable = stripCalls(stripVarCalls(stripBlockComments(source)), 'url(')
  const lines = scannable.split('\n')
  const originalLines = source.split('\n')
  const findings                   = []

  lines.forEach((line, index) => {
    const exempt = EXEMPT.test(originalLines[index] ?? '') ||
      EXEMPT.test(originalLines[index - 1] ?? '')
    if (exempt) return

    for (const { property, value, start, end } of declarationsIn(line)) {
      // A custom property is the author's own variable, not a styled declaration.
      if (property.startsWith('--')) continue

      // A value that reads any variable composes on it (`calc(var(--x) - 1px)`), so it passes.
      if ((originalLines[index] ?? '').slice(start, end).includes('var(')) continue

      for (const rule of RULES) {
        if (!rule.properties.test(property)) continue
        if (rule.skip?.test(value)) continue
        // A bare number on a length is px, as a style object renders it.
        const bare = value.trim()
        const px = rule.length && BARE_NUMBER.test(bare) && Number(bare) !== 0
        const literal = px ? `${bare}px` : value
        if (!rule.literal.test(literal)) continue
        findings.push({
          line: index + 1,
          property,
          value: value.trim(),
          family: rule.family,
          note: rule.note
        })
        break
      }
    }
  })

  return findings
}

// ---- rebuilding a component Aspen already publishes ---------------------------------

/**
 * Components with their own tokens, matched by the HTML element a CSS rule styles. A rule that
 * styles one from `--ap-sem-*` while the file uses none of its `--ap-comp-*` tokens is a finding.
 */
const COMPONENT_RULES = [
  { component: 'table', prefixes: ['--ap-comp-table-', '--ap-comp-cell-'], elements: ['table', 'thead', 'tbody', 'tr', 'td', 'th'] },
  { component: 'button', prefixes: ['--ap-comp-button-'], elements: ['button'] },
  { component: 'select', prefixes: ['--ap-comp-select-'], elements: ['select'] },
  { component: 'textarea', prefixes: ['--ap-comp-textarea-'], elements: ['textarea'] }
]

/** Anywhere in a file, exempts it from the component and native-control checks. */
const COMPONENT_EXEMPT = /aspen-component-exempt/

/** `selector { declarations }`; a nested at-rule's inner rules read as their own blocks. */
const CSS_RULE = /([^{}@;]+)\{([^{}]*)\}/g

/** Whether a selector names the bare element: `.t th` names `th`; `.ec-table` no `table`. */
const stylesElement = (selector        , element        ) =>
  new RegExp(`(^|[\\s>+~,])${element}([\\s>+~,:\\[.]|$)`, 'i').test(selector)

export function findComponentMismatches (source        ) {
  if (COMPONENT_EXEMPT.test(source)) return []
  const scannable = stripBlockComments(source)
  const findings                      = []

  // A finding needs a CSS rule styling the element and none of the component's tokens in the file.
  for (const rule of COMPONENT_RULES) {
    if (rule.prefixes.some((prefix) => scannable.includes(prefix))) continue

    for (const match of scannable.matchAll(CSS_RULE)) {
      const [, selector, declarations] = match
      // A rule with no `--ap-sem-` token is layout plumbing, with no token to prefer.
      if (!declarations.includes('--ap-sem-')) continue
      if (!rule.elements.some((element) => stylesElement(selector, element))) continue

      findings.push({
        component: rule.component,
        prefixes: rule.prefixes,
        line: scannable.slice(0, match.index).split('\n').length,
        selector: selector.trim().replace(/\s+/g, ' ').slice(0, 60)
      })
      break
    }
  }

  return findings
}

// ---- native controls the browser draws ---------------------------------------------

/**
 * Controls whose menu or calendar the browser paints, out of any stylesheet's reach, each with the
 * `controls.md` build to use. Matched only where a page creates one, not in prose or field data.
 */
const DATE_TYPES = '(date|time|datetime-local|month|week)'
const CREATES = String.raw`(?:createElement|\bh|\bel|\bjsxs?)\(\s*`
const NATIVE_CONTROLS = [
  {
    control: '<select>',
    instead: 'the Select in `controls.md`',
    patterns: [/<select\b/, new RegExp(`${CREATES}['"]select['"]`)]
  },
  {
    control: '<datalist>',
    instead: 'the Lookup in `controls.md`',
    patterns: [/<datalist\b/, new RegExp(`${CREATES}['"]datalist['"]`)]
  },
  {
    control: 'a date or time `<input>`',
    instead: 'the Date picker in `controls.md`',
    patterns: [
      new RegExp(`<input\\b[^>]*\\btype\\s*=\\s*\\{?\\s*['"]${DATE_TYPES}['"]`),
      new RegExp(`\\.type\\s*=\\s*['"]${DATE_TYPES}['"]`),
      new RegExp(`setAttribute\\(\\s*['"]type['"]\\s*,\\s*['"]${DATE_TYPES}['"]`),
      new RegExp(`${CREATES}['"]input['"]\\s*,\\s*\\{[^}]*\\btype\\s*:\\s*['"]${DATE_TYPES}['"]`)
    ]
  }
]

/** Blanks `//` comments that follow whitespace, leaving `https://` in a string alone. */
const stripLineComments = (source        ) =>
  source.split('\n').map((line) => line.replace(/(^|\s)\/\/\s.*$/, '$1')).join('\n')

export function findNativeControls (source        ) {
  if (COMPONENT_EXEMPT.test(source)) return []
  const scannable = stripLineComments(stripBlockComments(source))
  const findings                  = []
  for (const rule of NATIVE_CONTROLS) {
    for (const pattern of rule.patterns) {
      const match = new RegExp(pattern.source, 'g').exec(scannable)
      if (!match) continue
      findings.push({
        control: rule.control,
        instead: rule.instead,
        line: scannable.slice(0, match.index).split('\n').length
      })
      break
    }
  }
  return findings
}

// ---- a text glyph or emoji standing in for an icon -----------------------------------

/**
 * A string literal or JSX text that is only arrow, chevron, cross or emoji glyphs; Aspen draws
 * icons as SVG (`aspen-icons.ts`). Prose such as "2 × 3" and marks such as © are text.
 */
const GLYPH = /^[\u25B2-\u25C3\u2039\u203A\u00AB\u00BB\u27E8\u27E9\u00D7\u2715-\u2717\u2713\u2714\u2630\u22EE\u22EF\u2304\u2303\u2315\u2190-\u2193\u21E0-\u21E3]$/u
const PICTOGRAPH = /^\p{Extended_Pictographic}$/u
const TEXT_MARK = /^[\u00A9\u00AE\u2122\u203C\u2049\u3030\u303D]$/u
const isGlyph = (ch        ) => GLYPH.test(ch) || (PICTOGRAPH.test(ch) && !TEXT_MARK.test(ch))
/** HTML entities for the glyphs above, so `&times;` reads as the `×` it renders. */
const ENTITIES                         = {
  times: '\u00D7', larr: '\u2190', uarr: '\u2191', rarr: '\u2192', darr: '\u2193',
  lsaquo: '\u2039', rsaquo: '\u203A', laquo: '\u00AB', raquo: '\u00BB', check: '\u2713',
  cross: '\u2717', vellip: '\u22EE', langle: '\u27E8', rangle: '\u27E9'
}
const codePoint = (n        ) => (n <= 0x10FFFF ? String.fromCodePoint(n) : '')
const unescape = (text        ) => text
  .replace(/\\u\{([0-9a-fA-F]{1,6})\}/g, (_        , hex        ) => codePoint(parseInt(hex, 16)))
  .replace(/\\u([0-9a-fA-F]{4})/g, (_        , hex        ) => String.fromCharCode(parseInt(hex, 16)))
  .replace(/&#x([0-9a-fA-F]{1,6});/g, (_        , hex        ) => codePoint(parseInt(hex, 16)))
  .replace(/&#(\d{1,7});/g, (_        , dec        ) => codePoint(Number(dec)))
  .replace(/&([a-zA-Z]+);/g, (entity        , name        ) => Object.hasOwn(ENTITIES, name) ? ENTITIES[name] : entity)
const onlyGlyphs = (raw        ) => {
  const text = unescape(raw)
  if (/^\s[\s\S]*\s$/.test(text)) return false
  const chars = [...text.replace(/[\s\uFE0F\u200D]/g, '')]
  return chars.length > 0 && chars.length <= 3 && chars.every(isGlyph)
}

export function findGlyphIcons (source        ) {
  const scannable = stripLineComments(stripBlockComments(source))
  const original = source.split('\n')
  const findings              = []
  const seen = new Set        ()
  const report = (index        , glyph        ) => {
    const line = scannable.slice(0, index).split('\n').length
    if (EXEMPT.test(original[line - 1] ?? '') || EXEMPT.test(original[line - 2] ?? '')) return
    if (seen.has(`${line}:${glyph}`)) return
    seen.add(`${line}:${glyph}`)
    findings.push({ line, glyph: unescape(glyph).trim() })
  }
  for (const match of scannable.matchAll(/(['"`])([^'"`\n]{1,24})\1/g)) {
    if (onlyGlyphs(match[2])) report(match.index, match[2])
  }
  for (const match of scannable.matchAll(/>([^<>{}\n]{1,8})</g)) {
    if (onlyGlyphs(match[1])) report(match.index, match[1])
  }
  return findings
}

/**
 * The build's two name rules: under `--ap-` only `--ap-sem-*` and `--ap-comp-*` are usable, and
 * only the names the snapshot defines. With no snapshot (`known` null) nothing is reported.
 */
const RESERVED_NAME = /var\(\s*(--ap-[\w-]*)|(?:^|[;{'"`\s])(--ap-[\w-]*)['"]?\s*:/g
const PUBLIC_NAME = /^--ap-(sem|comp)-/

export function findUnknownTokens (source        , known                                ) {
  if (!known) return []
  const findings                 = []
  source.split('\n').forEach((line, index) => {
    for (const match of line.matchAll(RESERVED_NAME)) {
      const name = match[1] ?? match[2]
      if (known.has(name)) continue
      if (!PUBLIC_NAME.test(name)) {
        findings.push({ line: index + 1, name, reserved: true, nearest: null })
        continue
      }
      findings.push({ line: index + 1, name, reserved: false, nearest: nearestName(name, known) })
    }
  })
  return findings
}

/** The known name closest to a typo, by edit distance. */
export function nearestName (name        , known             ) {
  let best = null
  let bestScore = Infinity
  for (const candidate of known) {
    if (Math.abs(candidate.length - name.length) > 3) continue
    const score = distance(name, candidate, bestScore)
    if (score < bestScore) { bestScore = score; best = candidate }
  }
  return bestScore <= 3 ? best : null
}

function distance (a        , b        , ceiling        ) {
  let previous = Array.from({ length: b.length + 1 }, (_, i) => i)
  for (let i = 1; i <= a.length; i++) {
    const current = [i]
    let rowMin = i
    for (let j = 1; j <= b.length; j++) {
      current[j] = Math.min(
        previous[j] + 1,
        current[j - 1] + 1,
        previous[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1)
      )
      rowMin = Math.min(rowMin, current[j])
    }
    if (rowMin > ceiling) return Infinity
    previous = current
  }
  return previous[b.length]
}

// ---- the decision -------------------------------------------------------------------

/** Findings listed per type; the rest are counted, which keeps a denial short. */
const MAX_LISTED = 10
const listed =    (items     , line                     ) =>
  items.slice(0, MAX_LISTED).map(line).join('\n') +
  (items.length > MAX_LISTED ? `\n  and ${items.length - MAX_LISTED} more like these` : '')

                    
                         
                             
                                 
                         
                     
 

function findingsIn (source        , known                                , whole         ) {
  return {
    unknown: findUnknownTokens(source, known),
    hardcoded: findHardcodedValues(source),
    mismatched: whole ? findComponentMismatches(source) : [],
    native: findNativeControls(source),
    glyphs: findGlyphIcons(source)
  }
}

/** The items of `after` beyond those `before` had, matched by what they say, not by line. */
function added    (after     , before     , key                     ) {
  const left = new Map                ()
  for (const item of before) left.set(key(item), (left.get(key(item)) ?? 0) + 1)
  return after.filter((item) => {
    const count = left.get(key(item)) ?? 0
    if (count) left.set(key(item), count - 1)
    return count === 0
  })
}

/**
 * The denial for a write's new findings, or null. `whole` says `content` is the entire file (the
 * component check needs one); only findings `before`, the file as it was, lacked are reported.
 */
export function decide (
  filePath                    , content                    , known                     ,
  whole = true, before                = null
) {
  const path = String(filePath ?? '')
  if (!UI_SOURCE.test(path)) return null
  const source = String(content ?? '')
  if (!source) return null
  if (known === undefined) known = tokenNamesFor(path)

  const now = findingsIn(source, known, whole)
  const was           = before
    ? findingsIn(before, known, whole)
    : { unknown: [], hardcoded: [], mismatched: [], native: [], glyphs: [] }
  const unknown = added(now.unknown, was.unknown, (f) => f.name)
  const hardcoded = added(now.hardcoded, was.hardcoded, (f) => `${f.property}\0${f.value}`)
  const mismatched = added(now.mismatched, was.mismatched, (f) => f.component)
  const native = added(now.native, was.native, (f) => f.control)
  const glyphs = added(now.glyphs, was.glyphs, (f) => f.glyph)
  if (!unknown.length && !hardcoded.length && !mismatched.length && !native.length && !glyphs.length) return null

  // With no snapshot there are no token modules to point at, so each pointer names the source.
  const snapshot = known != null
  const parts = []

  if (unknown.length) {
    parts.push(
      'These `--ap-*` names are not Public tokens in the installed `@aspen-crm/sdk`. In a ' +
      'stylesheet the build (`aspen compile --typescript`) fails on them; in JS or an inline ' +
      'style nothing does, and the declaration is silently dropped:\n' +
      listed(unknown, ({ line, name, reserved, nearest }) =>
        `  line ${line}: \`${name}\`` +
        (reserved
          ? ': the `--ap-` prefix is reserved for Aspen; only `--ap-sem-*` and `--ap-comp-*` ' +
            'are public. Name your own properties without it.'
          : nearest ? `. Did you mean \`${nearest}\`?` : '')
      )
    )
  }

  if (hardcoded.length) {
    parts.push(
      'These are hardcoded where the design system publishes a token. ' +
      (snapshot
        ? 'Custom UI renders in a shadow root the platform fills with the installed SDK\'s ' +
          'token snapshot, so every Public `--ap-*` token resolves, including its dark value ' +
          'and its responsive steps, which a literal cannot follow:\n'
        : 'A token carries a dark value and responsive steps a literal cannot follow. Write ' +
          'the token without a fallback value; no installed SDK here ships a token snapshot ' +
          'to check its name against, so install it first (below):\n') +
      listed(hardcoded, ({ line, property, value, family, note }) =>
        `  line ${line}: \`${property}: ${value}\` → use \`${family}\`` + (note ? ` (${note})` : '')
      )
    )
  }

  if (mismatched.length) {
    parts.push(
      'This file rebuilds a component Aspen already publishes, out of the semantic layer, ' +
      'and never touches that component\'s own tokens. It renders beside Aspen\'s real ones, ' +
      'where a near-miss reads as a bug. The component tokens already carry the padding, ' +
      'hover, border and frame values being re-derived here:\n' +
      mismatched.map(({ component, prefixes }) =>
        `  renders a \`${component}\` but references no ${prefixes.map((p) => `\`${p}*\``).join(' or ')} token` +
        (snapshot
          ? '; see ' + prefixes.map((p) =>
            `\`dist/tokens/comp/${p.slice('--ap-comp-'.length, -1)}.d.ts\``
          ).join(' and ') + ' in the installed SDK'
          : '; no installed SDK ships a token snapshot to name them: `npm install` ' +
            'in `typescript/`, or read them off a native element')
      ).join('\n') +
      '\n\nStart from the component\'s tokens for the parts it publishes, and compose from ' +
      '`--ap-sem-*` only for what it does not (a magnitude bar in a cell, say). If this is ' +
      'deliberately a different component (a layout table, a control that has to look ' +
      'different), put `aspen-component-exempt: <reason>` in a comment anywhere in the file.'
    )
  }

  if (native.length) {
    parts.push(
      'These are native controls whose menu or calendar the browser draws. No stylesheet reaches ' +
      'it, so the opened control is the operating system\'s, not Aspen\'s, however the closed ' +
      'one is styled:\n' +
      listed(native, ({ line, control, instead }) => `  line ${line}: ${control} → build ${instead}`) +
      '\n\nBuild it from the custom-ui skill\'s `controls.md` (states, popovers, keyboard), ' +
      'with its icons from `aspen-icons.ts`. Do not use a text glyph or emoji. ' +
      'If a native control is deliberate (a hidden form field, say), ' +
      'put `aspen-component-exempt: <reason>` in a comment ' +
      'anywhere in the file.'
    )
  }

  if (glyphs.length) {
    parts.push(
      'These are text glyphs or emoji standing in for icons. They render in whatever font the ' +
      'browser picks, at a size and color no token reaches; Aspen draws every one as an SVG:\n' +
      listed(glyphs, ({ line, glyph }) => `  line ${line}: \`${glyph}\``) +
      '\n\nUse the platform glyph from the custom-ui skill\'s `aspen-icons.ts` (ChevronDown, Check, ' +
      'Close, Search, CalendarToday, ArrowLeft, ArrowRight, Spinner), sized by the part\'s icon-size ' +
      'token. If the character is genuinely text, put `aspen-token-exempt: <reason>` in a comment ' +
      'on that line or the line above.'
    )
  }

  parts.push(
    (snapshot
      ? 'Token names come from the installed SDK: its typed modules under ' +
        '`typescript/node_modules/@aspen-crm/sdk/dist/tokens/` (`comp/<family>.d.ts` per component), ' +
        'with the `custom-ui` skill\'s `ui-design-tokens.md` and `ui-component-tokens.md` for which ' +
        'token or component family fits. In JS and ' +
        'inline styles, import them from `@aspen-crm/sdk/tokens/sem` or `/comp` instead of ' +
        'writing the string. '
      : 'No installed `@aspen-crm/sdk` here ships a token snapshot, so there are no typed token ' +
        'modules and nothing checks a name. Run `npm install` in `typescript/` (it installs the ' +
        'SDK `aspen init` pinned) and tell the human you did, then take names from its typed ' +
        'modules. Do not write a `var()` fallback value in its place. ') +
    'If a value genuinely has no token, keep it and put ' +
    '`aspen-token-exempt: <reason>` in a comment on that line or the line above.'
  )

  return parts.join('\n\n')
}

/** Write carries the whole file; Edit carries only the replacement. */
export function contentOf (toolInput                       ) {
  if (!toolInput) return ''
  if (typeof toolInput.content === 'string') return toolInput.content
  if (typeof toolInput.new_string === 'string') return toolInput.new_string
  if (Array.isArray(toolInput.edits)) {
    return toolInput.edits.map((edit) => edit?.new_string ?? '').join('\n')
  }
  return ''
}
