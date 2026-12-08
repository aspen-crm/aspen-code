import { after, test } from 'node:test'
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { createHash, randomUUID } from 'node:crypto'
import { createServer } from 'node:http'
import { chmodSync, copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { delimiter, dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { keepFresh, pageAll } from '../skills/instance-migration/scripts/migrate.mjs'
import { session, signIn, signOut, socketFor } from '../skills/instance-migration/scripts/signin.mjs'

const plugin = join(dirname(fileURLToPath(import.meta.url)), '..')
const script = join(plugin, 'skills', 'instance-migration', 'scripts', 'migrate.mjs')
const PINNED_API = JSON.parse(readFileSync(join(plugin, 'xplatform.json'), 'utf8')).api
const DATETIME = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/

// Kept sign-ins listen on sockets under the temp dir: a short one here, so the paths fit, and
// every test signs out of the instances it made.
const TMP = mkdtempSync('/tmp/am-')
process.env.TMPDIR = TMP
after(() => rmSync(TMP, { recursive: true, force: true }))

// ---- a fake Aspen instance: sign-in, describe, query and record writes, with the rules the real
// one enforces. Sign-in follows the dev pod: the resource is the origin, PKCE S256 is required,
// a refresh rotates both tokens and retires the old access token, and revoke takes a refresh token.

const text = (name, o = {}) => ({ name, type: 'text', subtype: o.long ? 'long' : 'text', required: !!o.required, unique: !!o.unique })
const lookup = (name, to) => ({ name, type: 'id', subtype: 'lookup', relationship: to })
const picklist = (name, list = name) => ({ name, type: 'picklist', subtype: 'picklist', picklist: list })
const objectType = (name) => ({ name, type: 'picklist', subtype: 'object_type_ref' }) // a reference picklist: no list of its own
const number = (name) => ({ name, type: 'number', subtype: 'number' })
const date = (name) => ({ name, type: 'date', subtype: 'date' })
const datetime = (name) => ({ name, type: 'datetime', subtype: 'datetime' })
const email = (name, o = {}) => ({ ...text(name, o), subtype: 'email' })
const checkbox = (name) => ({ name, type: 'checkbox', subtype: 'checkbox' })
const SYSTEM = [{ name: 'id_p', type: 'id', subtype: 'id' }, datetime('ct_p'), datetime('mt_p'), lookup('cb_p', 'user_p'), lookup('mb_p', 'user_p')]

async function mockInstance ({ base, objects, picklists, records, failCreate = () => false, warnCreate = () => false, expireAfter = Infinity, api = PINNED_API, rules = () => null, stored = () => {} }) {
  const calls = []
  const issued = [] // every code and token handed out, to prove none leaks
  const codes = new Map()
  const access = new Map() // access token → requests served
  const live = new Set() // refresh tokens neither rotated nor revoked
  const grants = { code: 0, refresh: 0 }
  const mint = (kind) => { const v = `secret-${kind}:aspen${base.replace(/\W/g, '_')}_${randomUUID()}`; issued.push(v); return v }
  const pair = () => { const a = mint('access'); const r = mint('refresh'); access.set(a, 0); live.add(r); return { access_token: a, token_type: 'Bearer', expires_in: 3600, refresh_token: r } }
  let clock = Date.parse('2026-05-01T00:00:00.000Z')
  const fieldsOf = (obj) => [...SYSTEM, ...objects[obj]]
  const server = createServer(async (req, res) => {
    let raw = ''
    for await (const c of req) raw += c
    const form = /x-www-form-urlencoded/.test(req.headers['content-type'] ?? '')
    const body = !raw ? null : form ? Object.fromEntries(new URLSearchParams(raw)) : JSON.parse(raw)
    const url = new URL(req.url, 'http://x')
    const path = url.pathname
    const origin = `http://${req.headers.host}`
    const send = (status, obj) => { res.writeHead(status, { 'content-type': 'application/json' }); res.end(JSON.stringify(obj)) }
    // A refused request: 4xx or 5xx with `failures`, and nothing else.
    const fail = (detail, status = 422) => send(status, { failures: [{ error_type: 'INVALID_DATA', detail, display_detail: detail }] })
    // A request body with a key its endpoint does not declare is refused, as the real one does.
    const unknownKey = (obj, allowed) => obj && typeof obj === 'object' ? Object.keys(obj).find(k => !allowed.includes(k)) : null
    // A batch answers 200 when every item succeeded, 207 otherwise.
    const batch = (data, extra = {}) => {
      const status = data.some(d => d.status === 'FAILURE') ? 'FAILURE' : data.some(d => d.status === 'WARNING') ? 'WARNING' : 'SUCCESS'
      return send(status === 'SUCCESS' ? 200 : 207, { status, data, ...extra })
    }

    if (path === '/.well-known/oauth-protected-resource') return send(200, { resource: origin, authorization_servers: [origin] })
    if (path === '/.well-known/oauth-authorization-server') {
      return send(200, { issuer: origin, authorization_endpoint: `${origin}/oauth/authorize`, token_endpoint: `${origin}/oauth/token`, revocation_endpoint: `${origin}/oauth/revoke`, code_challenge_methods_supported: ['S256'] })
    }
    if (path === '/oauth/authorize') {
      const q = Object.fromEntries(url.searchParams)
      const redirect = /^http:\/\/127\.0\.0\.1:\d+\/oauth\/callback$/.test(q.redirect_uri ?? '')
      if (q.response_type !== 'code' || q.client_id !== 'aspen-cli' || q.code_challenge_method !== 'S256' || !q.code_challenge || !q.state || q.resource !== origin || !redirect) return send(400, { error: 'invalid_request' })
      const code = mint('code')
      codes.set(code, { challenge: q.code_challenge, redirect: q.redirect_uri })
      res.writeHead(303, { location: `${q.redirect_uri}?${new URLSearchParams({ code, state: q.state, iss: origin })}` })
      return res.end()
    }
    if (path === '/oauth/token') {
      if (body?.client_id !== 'aspen-cli' || body?.resource !== origin) return send(400, { error: 'invalid_request' })
      if (body.grant_type === 'authorization_code') {
        const c = codes.get(body.code)
        codes.delete(body.code)
        if (!c || c.redirect !== body.redirect_uri || createHash('sha256').update(body.code_verifier ?? '').digest('base64url') !== c.challenge) return send(400, { error: 'invalid_grant' })
        grants.code++
        return send(200, pair())
      }
      if (body.grant_type === 'refresh_token') {
        if (!live.delete(body.refresh_token)) return send(400, { error: 'invalid_grant' })
        access.clear() // the previous access token is refused once refreshed
        grants.refresh++
        return send(200, pair())
      }
      return send(400, { error: 'unsupported_grant_type' })
    }
    if (path === '/oauth/revoke') {
      if (!live.delete(body?.token)) return send(400, { error: 'unsupported_token_type' })
      return send(200, {})
    }

    if (!path.startsWith(`${base}/api/v${api}/`)) return send(404, { failures: [{ error_type: 'NOT_FOUND' }] })
    const route = path.slice(`${base}/api/v${api}`.length)
    calls.push({ method: req.method, route, body })
    const token = /^Bearer (.+)$/.exec(req.headers.authorization ?? '')?.[1]
    const uses = access.get(token)
    if (uses === undefined || uses >= expireAfter) { access.delete(token); return send(401, { failures: [{ error_type: 'INVALID_SESSION_ID', detail: 'Invalid session' }] }) }
    access.set(token, uses + 1)

    if (route === '/describe/identifiers/object_p') {
      const bad = unknownKey(body, ['filter', 'max_results']) ?? unknownKey(body.filter, ['name'])
      if (bad) return fail(`unknown field \`${bad}\``)
      const max = body.max_results ?? 5000
      if (!Number.isInteger(max) || max < 1 || max > 5000) return fail('max_results is from 1 to 5000')
      const names = Object.keys(objects).filter(n => !body.filter?.name || body.filter.name.includes(n))
      return send(200, { data: names.slice(0, max).map(name => ({ name, label: name })), has_more: names.length > max })
    }
    if (route === '/describe/object_p' || route === '/describe/picklist_p') {
      const bad = unknownKey(body, route === '/describe/object_p' ? ['data'] : ['data', 'filter_inactive'])
      if (bad) return fail(`unknown field \`${bad}\``)
      if (!body.data?.length || body.data.length > 500) return fail('data holds 1 to 500 entries')
      const variants = []
      const data = body.data.map(({ name }) => {
        const known = route === '/describe/object_p' ? objects[name] : picklists[name]
        if (!known) return { status: 'FAILURE', name, failures: [{ error_type: 'NOT_FOUND' }] }
        variants.push(route === '/describe/object_p'
          ? { name, label: name, fields: fieldsOf(name).map(f => ({ label: f.name, required: false, unique: false, 'read-only': false, ...f })) }
          : { name, label: name, items: known.map(v => typeof v === 'string' ? { name: v, label: v, active: true } : { active: true, ...v }).filter(i => !body.filter_inactive || i.active) })
        return { status: 'SUCCESS', name, 'object-type': null, 'object-type-label': null, 'variant-index': variants.length - 1 }
      })
      return batch(data, variants.length ? { supplemental: { variants } } : {})
    }
    if (route === '/data/query') {
      const bad = unknownKey(body, ['query'])
      if (bad) return fail(`unknown field \`${bad}\``)
      const m = /^SELECT (.+?) FROM (\w+)(?: WHERE (.+?))?(?: ORDER BY (.+?))? LIMIT (\d+)(?: OFFSET (\d+))?$/.exec(body.query)
      if (!m) return fail(`cannot parse ${body.query}`)
      const [, list, obj, where, order, limit, offset = '0'] = m
      if (!objects[obj]) return fail(`unknown object ${obj}`)
      if (+limit > 1000) return fail('LIMIT over 1000')
      if (+offset > 10000) return fail('OFFSET over 10000')
      const tests = []
      for (const part of (where ?? '').split(' AND ').filter(Boolean)) {
        const cond = part.replace(/^\((.*)\)$/, '$1')
        let c
        if ((c = /^(\w+) (>=|>|<=|<) '(.*)'$/.exec(cond))) {
          if (c[1] !== 'ct_p' && c[1] !== 'mt_p') return fail(`operator ${c[2]} not allowed on ${c[1]}`)
          const [, f, op, v] = c
          tests.push(r => op === '>=' ? r[f] >= v : op === '>' ? r[f] > v : op === '<=' ? r[f] <= v : r[f] < v)
        } else if ((c = /^(\w+) = '(.*)'$/.exec(cond))) {
          const [, f, v] = c; tests.push(r => r[f] === v)
        } else if ((c = /^(\w+) IN \((.*)\)$/.exec(cond))) {
          const vals = [...c[2].matchAll(/'([^']*)'/g)].map(x => x[1]); const f = c[1]; tests.push(r => vals.includes(r[f]))
        } else return fail(`cannot parse condition ${cond}`)
      }
      let rows = (records[obj] ?? []).filter(r => tests.every(t => t(r)))
      if (order) {
        const keys = order.split(',').map(s => s.trim())
        rows = [...rows].sort((a, b) => { for (const k of keys) { if (a[k] < b[k]) return -1; if (a[k] > b[k]) return 1 } return 0 })
      }
      const more = rows.length > +offset + +limit
      rows = rows.slice(+offset, +offset + +limit)
      const cols = list.split(',').map(s => s.trim()).map(s => { const l = /^longtext\((\w+)\) (\w+)$/.exec(s); return l ? { from: l[1], as: l[2], full: true } : { from: s, as: s } })
      const def = Object.fromEntries(fieldsOf(obj).map(f => [f.name, f]))
      for (const c of cols) if (!def[c.from]) return fail(`unknown field ${c.from}`)
      const out = rows.map(r => Object.fromEntries(cols.map(c => {
        const v = r[c.from] ?? null
        return [c.as, v != null && def[c.from].subtype === 'long' && !c.full ? v.slice(0, 255) : v]
      })))
      return send(200, { columns: cols.map(c => ({ name: c.as })), rows: out, has_more: more })
    }
    const w = /^\/data\/(\w+)$/.exec(route)
    if (w && unknownKey(body, ['data'])) return fail(`unknown field \`${unknownKey(body, ['data'])}\``)
    if (w && req.method === 'DELETE') {
      const list = records[w[1]] ?? []
      const data = body.data.map(({ id_p: id }) => {
        const at = list.findIndex(r => r.id_p === id)
        if (at < 0) return { status: 'FAILURE', failures: [{ error_type: 'INVALID_DATA', detail: 'no such record', display_detail: 'no such record' }] }
        list.splice(at, 1)
        return { status: 'SUCCESS', id }
      })
      return batch(data)
    }
    if (w && (req.method === 'POST' || req.method === 'PATCH')) {
      const obj = w[1]
      if (!objects[obj]) return fail(`unknown object ${obj}`, 404)
      if (body.data.length > 500) return send(422, { failures: [{ error_type: 'BATCH_ERROR', subtype: 'TOO_MANY_RECORDS' }] })
      // A value is a string or null; a boolean only for a checkbox.
      if (body.data.some(r => Object.values(r).some(v => v !== null && typeof v !== 'string' && typeof v !== 'boolean'))) return send(422, { failures: [{ error_type: 'UNPROCESSABLE' }] })
      if (req.method === 'POST' && failCreate(obj)) return send(500, { failures: [{ error_type: 'INTERNAL_ERROR', detail: 'boom' }] })
      const def = Object.fromEntries(fieldsOf(obj).map(f => [f.name, f]))
      const rowFail = (detail) => ({ status: 'FAILURE', failures: [{ error_type: 'INVALID_DATA', detail, display_detail: detail }] })
      const data = body.data.map(row => {
        const existing = req.method === 'PATCH' ? (records[obj] ?? []).find(r => r.id_p === row.id_p) : null
        if (req.method === 'PATCH' && !existing) return rowFail('no such record')
        for (const [k, v] of Object.entries(row)) {
          if (k === 'id_p' && req.method === 'PATCH') continue
          const f = def[k]
          if (!f) return rowFail(`unknown field ${k}`)
          if (SYSTEM.some(s => s.name === k)) return rowFail(`${k} is a system field`)
          if (f.type === 'checkbox' ? typeof v !== 'boolean' : typeof v === 'boolean') return rowFail(`${k}: ${f.type === 'checkbox' ? 'a checkbox takes true or false' : 'not a checkbox'}`)
          if (v === null) continue
          if (f.type === 'datetime' && !DATETIME.test(v)) return rowFail(`${k}: not a valid Datetime`)
          if (f.type === 'date' && !/^\d{4}-\d{2}-\d{2}$/.test(v)) return rowFail(`${k}: not a valid Date`)
          if (f.type === 'picklist' && f.picklist && !picklists[f.picklist].some(i => (i.name ?? i) === v)) return rowFail(`${k}: not a picklist value`)
          if (f.type === 'id' && f.relationship && !(records[f.relationship] ?? []).some(r => r.id_p === v)) return rowFail(`${k}: no such ${f.relationship}`)
        }
        const merged = { ...(existing ?? {}), ...row }
        // Rules the describe does not declare: a failure scoped to a field (context.field_name) or not.
        const undeclared = req.method === 'POST' ? rules(obj, merged) : null
        if (undeclared) return { status: 'FAILURE', failures: [{ error_type: 'INVALID_DATA', detail: undeclared.detail, display_detail: undeclared.detail, ...(undeclared.field ? { context: { field_name: undeclared.field } } : {}) }] }
        for (const f of objects[obj]) if (f.required && merged[f.name] == null) return rowFail(`${f.name} is required`)
        for (const f of objects[obj]) if (f.unique && merged[f.name] != null && (records[obj] ?? []).some(r => r !== existing && r[f.name] === merged[f.name])) return rowFail(`${f.name} must be unique`)
        if (existing) { Object.assign(existing, row); return { status: 'SUCCESS', id: existing.id_p } }
        const rec = { ...row, id_p: randomUUID(), ct_p: new Date(clock += 1000).toISOString() }
        stored(obj, rec);
        (records[obj] ??= []).push(rec)
        // A row applied with a warning: written, and reported as WARNING rather than SUCCESS.
        if (warnCreate(obj)) return { status: 'WARNING', id: rec.id_p, warnings: [{ error_type: 'INVALID_DATA', detail: 'applied with a warning', display_detail: '' }] }
        return { status: 'SUCCESS', id: rec.id_p }
      })
      return batch(data)
    }
    send(404, { failures: [{ error_type: 'NOT_FOUND' }] })
  })
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve))
  return { url: `http://127.0.0.1:${server.address().port}${base}/`, calls, records, issued, live, grants, close: () => server.close() }
}

// ---- the two instances: legacy company_c/person_c → account_p/contact_p

const SOURCE_OBJECTS = {
  user_p: [text('email_p', { unique: true })],
  company_c: [text('name_c', { required: true }), picklist('sector_c'), lookup('parent_c', 'company_c'), lookup('owner_p', 'user_p'), text('note_c', { long: true }), number('score_c'), objectType('otype_c')],
  person_c: [text('first_c'), text('last_c'), text('email_c'), lookup('company_c', 'company_c'), date('born_c'), datetime('met_c')],
  project_c: [text('name_c'), picklist('stage_c'), lookup('company_c', 'company_c'), number('budget_c'), text('extra_c'), text('code_c')],
  role_c: [lookup('person_c', 'person_c'), lookup('company_c', 'company_c')],
  visit_c: [text('subject_c'), text('about_c')] // about_c holds a company or a person id
}
const TARGET_OBJECTS = {
  user_p: [email('email_p', { unique: true })],
  account_p: [text('name_p', { required: true, unique: true }), picklist('industry_p'), lookup('parent_account_p', 'account_p'), lookup('owner_p', 'user_p'), text('description_p', { long: true }), objectType('otype_p'),
    { name: 'share_p', type: 'number', subtype: 'percentage', 'min-value': '0.00', 'max-value': '1.00' },
    { name: 'revenue_p', type: 'currency', subtype: 'currency' }, lookup('ccode_p', 'currency_p')],
  currency_p: [{ ...picklist('currency_code_p'), unique: true }],
  contact_p: [text('first_name_p'), text('last_name_p', { required: true }), email('email_p', { unique: true }), checkbox('do_not_call_p'), lookup('account_p', 'account_p'), date('birthdate_p'), datetime('last_met_c'),
    { name: 'phone_p', type: 'text', subtype: 'phone' }, { name: 'site_p', type: 'text', subtype: 'url', 'max-length': 20 },
    { name: 'mobile_phone_p', type: 'text', subtype: 'phone' }, { name: 'office_phone_p', type: 'text', subtype: 'phone' },
    { name: 'linkedin_profile_p', type: 'text', subtype: 'url', 'max-length': 120 }, { name: 'bio_p', type: 'text', subtype: 'long', 'max-length': 5 }],
  project_c: [text('name_c', { unique: true }), picklist('stage_c'), lookup('company_c', 'account_p'), number('budget_c'), text('owner_c', { required: true }), { ...text('code_c'), 'read-only': true }],
  // A contact linked to any record; a trigger derives some, and contact_role_chk_p keeps each pair once.
  contact_role_p: [lookup('contact_p', 'contact_p'), { name: 'what_p', type: 'polyid', subtype: 'parent' }, { name: 'whaton_p', type: 'picklist', subtype: 'object_ref', required: true }, text('contact_role_chk_p', { unique: true }),
    { ...picklist('role_p'), dependency: 'object', 'parent-object': 'whaton_p' }],
  task_p: [text('subject_p'), { name: 'what_p', type: 'polyid', subtype: 'parent' }, { name: 'whaton_p', type: 'picklist', subtype: 'object_ref' }]
}
const LONG_NOTE = 'n'.repeat(300)
const sourceRecords = () => ({
  user_p: [{ id_p: 'u1', ct_p: '2020-01-01T00:00:00.000Z', email_p: 'a@x.com' }, { id_p: 'u2', ct_p: '2020-01-01T00:00:01.000Z', email_p: 'b@x.com' }],
  company_c: [
    { id_p: 'c2', ct_p: '2021-01-01T00:00:00.000Z', name_c: 'Beta', sector_c: 'bank_c', parent_c: 'c1', owner_p: 'u2', note_c: null, score_c: '7' },
    { id_p: 'c1', ct_p: '2021-01-02T00:00:00.000Z', name_c: 'Acme', sector_c: 'tech_c', parent_c: null, owner_p: 'u1', note_c: LONG_NOTE, score_c: '9', otype_c: 'account_p.customer_c' },
    { id_p: 'c3', ct_p: '2021-01-03T00:00:00.000Z', name_c: 'Gamma', sector_c: 'farm_c', parent_c: 'c2', owner_p: null, note_c: 'short', score_c: null }
  ],
  person_c: [
    { id_p: 'p1', ct_p: '2022-01-01T00:00:00.000Z', first_c: 'Ada', last_c: 'Lee', email_c: 'ada@x.com', company_c: 'c1', born_c: '1990-01-02', met_c: '2024-05-06T07:08:09.100Z' },
    { id_p: 'p2', ct_p: '2022-01-01T00:00:00.000Z', first_c: 'Bo', last_c: 'Kim', email_c: 'bo@x.com', company_c: 'c3', born_c: null, met_c: null },
    { id_p: 'p3', ct_p: '2022-01-02T00:00:00.000Z', first_c: 'Cy', last_c: null, email_c: 'cy@x.com', company_c: null, born_c: null, met_c: null }
  ],
  project_c: [],
  role_c: [
    { id_p: 'r1', ct_p: '2023-01-01T00:00:00.000Z', person_c: 'p1', company_c: 'c1' },
    { id_p: 'r2', ct_p: '2023-01-01T00:00:01.000Z', person_c: 'p2', company_c: 'c3' }
  ],
  visit_c: [
    { id_p: 'v1', ct_p: '2023-02-01T00:00:00.000Z', subject_c: 'Kickoff', about_c: 'c1' },
    { id_p: 'v2', ct_p: '2023-02-01T00:00:01.000Z', subject_c: 'Call', about_c: 'p2' },
    { id_p: 'v3', ct_p: '2023-02-01T00:00:02.000Z', subject_c: 'Lost', about_c: 'gone' }
  ]
})
const targetRecords = () => ({ user_p: [{ id_p: 't1', ct_p: '2025-01-01T00:00:00.000Z', email_p: 'a@x.com' }], currency_p: [{ id_p: 'usd', ct_p: '2025-01-01T00:00:00.000Z', currency_code_p: 'usd_p' }] })

// The mapping the model writes after settling every todo with the user. person_c comes first on
// purpose: the load order comes from the lookups, not from the file.
const SETTLED = [
  { source: 'person_c', target: 'contact_p', key: 'email_p', onMatch: 'skip', fields: [
    { target: 'first_name_p', from: 'first_c' },
    { target: 'last_name_p', expr: "r.last_c || 'Unknown'", note: 'user: Unknown when blank' },
    { target: 'email_p', from: 'email_c' },
    { target: 'account_p', from: 'company_c', lookup: 'company_c' },
    { target: 'birthdate_p', from: 'born_c' },
    { target: 'last_met_c', from: 'met_c' }
  ] },
  { source: 'company_c', target: 'account_p', key: 'name_p', onMatch: 'skip', fields: [
    { target: 'name_p', from: 'name_c' },
    { target: 'industry_p', from: 'sector_c', map: { tech_c: 'technology_p', bank_c: 'financial_services_p' }, default: 'other_p' },
    { target: 'parent_account_p', from: 'parent_c', lookup: 'company_c' },
    { target: 'owner_p', from: 'owner_p', lookup: { object: 'user_p', match: 'email_p' }, missing: 'null' },
    { target: 'description_p', from: 'note_c' },
    { from: 'score_c', drop: true }
  ] }
]

// The browser: `open` (macOS) and `xdg-open` (Linux) on PATH that follow the authorize redirect
// back to the script's callback, the way a signed-in user's browser does.
function browser (home) {
  const bin = join(home, 'bin')
  mkdirSync(bin)
  const js = join(bin, 'browser.mjs')
  writeFileSync(js, "const r = await fetch(process.argv[2], { redirect: 'manual' }); const to = r.headers.get('location'); if (to) await fetch(to)\n")
  for (const name of ['open', 'xdg-open']) {
    writeFileSync(join(bin, name), `#!/bin/sh\nexec "${process.execPath}" "${js}" "$@"\n`)
    chmodSync(join(bin, name), 0o755)
  }
  return bin
}

async function setup (t, { target = targetRecords(), failCreate, warnCreate, expireAfter, api, migrate = script, rules, stored } = {}) {
  const home = mkdtempSync(join(tmpdir(), 'aspen migrate '))
  const src = await mockInstance({ base: '/acme/legacy', objects: SOURCE_OBJECTS, picklists: { sector_c: ['tech_c', 'bank_c', 'farm_c'], stage_c: ['a_c', 'b_c', 'x_c'] }, records: sourceRecords(), api })
  const tgt = await mockInstance({ base: '/acme/prod', objects: TARGET_OBJECTS, picklists: { industry_p: ['technology_p', 'financial_services_p', 'other_p'], stage_c: ['a_c', 'b_c'], currency_code_p: ['usd_p', 'eur_p'], role_p: [{ name: 'champion_p', label: 'Champion', 'parent-objects': ['account_p'] }, { name: 'sponsor_p', label: 'Sponsor', 'parent-objects': ['task_p'] }] }, records: target, failCreate: (o) => failCreate?.(o) ?? false, warnCreate: (o) => warnCreate?.(o) ?? false, expireAfter, api, rules, stored })
  t.after(async () => { await Promise.all([signOut(src.url), signOut(tgt.url)]); src.close(); tgt.close(); rmSync(home, { recursive: true, force: true }) })
  const dir = join(home, 'acme_prod')
  mkdirSync(join(dir, '.aspen'), { recursive: true })
  writeFileSync(join(dir, '.aspen', 'config.toml'), `instance = "${tgt.url}"\n`)
  const PATH = browser(home) + delimiter + process.env.PATH
  const ws = join(dir, 'data', 'migrations', 'legacy')
  // Every run is checked: no code or token in anything the script prints.
  const run = (...args) => new Promise((resolve) => {
    const p = spawn(process.execPath, [migrate, ...args], { cwd: dir, env: { ...process.env, HOME: home, USERPROFILE: home, PATH } })
    let stdout = ''; let stderr = ''
    p.stdout.on('data', d => { stdout += d }); p.stderr.on('data', d => { stderr += d })
    p.on('close', (status) => {
      for (const tok of [...src.issued, ...tgt.issued]) assert.ok(!(stdout + stderr).includes(tok), 'a code or token was printed')
      resolve({ status, stdout, stderr })
    })
  })
  const init = () => run('init', ws, '--source', src.url, '--target', tgt.url)
  const mapping = () => JSON.parse(readFileSync(join(ws, 'mapping.json'), 'utf8'))
  const settle = (objects = SETTLED) => writeFileSync(join(ws, 'mapping.json'), JSON.stringify({ ...mapping(), objects }, null, 2))
  const ready = async (objects) => {
    for (const step of [init, () => run('describe', ws)]) { const r = await step(); assert.equal(r.status, 0, r.stderr) }
    settle(objects)
    const r = await run('extract', ws); assert.equal(r.status, 0, r.stderr)
  }
  return { home, dir, ws, src, tgt, run, init, mapping, settle, ready }
}

// Calls that change records: anything but a query or a describe.
const writes = (inst) => inst.calls.filter(c => !(c.method === 'POST' && (c.route === '/data/query' || c.route.startsWith('/describe/'))))
const byName = (inst, obj, field, value) => inst.records[obj].find(r => r[field] === value)
const lines = (file) => existsSync(file) ? readFileSync(file, 'utf8').split('\n').filter(Boolean).map(l => JSON.parse(l)) : []

// ---- init and sign-in

test('init writes the connections and a .gitignore for record data', async t => {
  const s = await setup(t)
  const r = await s.init()
  assert.equal(r.status, 0, r.stderr)
  const m = s.mapping()
  assert.deepEqual(m.source, { url: s.src.url })
  assert.deepEqual(m.target, { url: s.tgt.url })
  assert.deepEqual(m.objects, [])
  const ignore = readFileSync(join(s.ws, '.gitignore'), 'utf8')
  for (const d of ['extract/', 'idmap/', 'errors/', 'schema/']) assert.ok(ignore.includes(d), d)
})

test('a target that is not this directory\'s instance is refused', async t => {
  const s = await setup(t)
  const r = await s.run('init', s.ws, '--source', s.src.url, '--target', s.src.url)
  assert.equal(r.status, 2)
  assert.match(r.stderr, /config\.toml/)
})

test('a callback that does not carry this sign-in\'s state is refused', async t => {
  const inst = await mockInstance({ base: '/acme/prod', objects: TARGET_OBJECTS, picklists: {}, records: {} })
  t.after(() => inst.close())
  const forge = async (url) => {
    const back = new URL(new URL(url).searchParams.get('redirect_uri'))
    back.search = new URLSearchParams({ code: 'forged', state: 'not-this-one' }).toString()
    await fetch(back).catch(() => {})
  }
  await assert.rejects(signIn(inst.url, { side: 'target', openBrowser: forge, log: () => {}, timeoutMs: 5000 }), /wrong state/)
  assert.equal(inst.grants.code, 0, 'no token was issued')
})

// The browser of a user who is signed in: it follows the authorize redirect to the callback.
const follow = (count) => async (url) => {
  count.n = (count.n ?? 0) + 1
  const r = await fetch(url, { redirect: 'manual' })
  await fetch(r.headers.get('location'))
}

test('one sign-in per instance serves every later command; signout revokes it', async t => {
  const s = await setup(t)
  await s.ready() // describe signs in to both; extract reuses the source's
  assert.deepEqual([s.src.grants.code, s.tgt.grants.code], [1, 1])
  for (const args of [['load', s.ws], ['load', s.ws, '--run', '--limit', '1'], ['verify', s.ws]]) {
    const r = await s.run(...args)
    assert.ok(r.status <= 1, r.stderr)
    assert.match(r.stdout, /target: using the sign-in kept from an earlier command/)
  }
  assert.equal(s.tgt.grants.code, 1, 'no command after the first opened the browser')
  const out = await s.run('signout', s.ws)
  assert.equal(out.status, 0, out.stderr)
  assert.match(out.stdout, /source: signed out\ntarget: signed out/)
  assert.equal(s.src.live.size + s.tgt.live.size, 0, 'signout revokes both refresh tokens')
  assert.match((await s.run('signout', s.ws, '--side', 'target')).stdout, /target: no sign-in was kept/)
  assert.equal((await s.run('load', s.ws)).status, 0)
  assert.equal(s.tgt.grants.code, 2, 'after signout the next command signs in again')
})

test('a kept sign-in ends on its own after its idle time, revoked', async t => {
  const inst = await mockInstance({ base: '/acme/prod', objects: TARGET_OBJECTS, picklists: {}, records: {} })
  t.after(async () => { await signOut(inst.url); inst.close() })
  const opened = {}
  const quiet = { side: 'target', log: () => {}, openBrowser: follow(opened), idleMs: 300 }
  const first = await session(inst.url, quiet)
  assert.ok(await first.bearer())
  assert.equal(inst.live.size, 1)
  const reused = await session(inst.url, quiet)
  assert.equal(await reused.bearer(), await first.bearer())
  assert.equal(opened.n, 1, 'the second session opened no browser')
  await new Promise((resolve) => setTimeout(resolve, 1000))
  assert.equal(inst.live.size, 0, 'the idle holder revoked its refresh token')
  await assert.rejects(first.bearer(), /sign-in ended/)
  await session(inst.url, quiet)
  assert.equal(opened.n, 2, 'once it ended, the next session signs in again')
})

test('a socket left by a holder that died is taken over', async t => {
  const inst = await mockInstance({ base: '/acme/prod', objects: TARGET_OBJECTS, picklists: {}, records: {} })
  t.after(async () => { await signOut(inst.url); inst.close() })
  writeFileSync(socketFor(inst.url), '')
  const opened = {}
  const quiet = { side: 'target', log: () => {}, openBrowser: follow(opened) }
  await (await session(inst.url, quiet)).bearer()
  await (await session(inst.url, quiet)).bearer()
  assert.equal(opened.n, 1, 'the new holder serves the second session')
})

test('an access token refused mid-load is refreshed, and the load finishes', async t => {
  const s = await setup(t, { expireAfter: 3 })
  await s.ready()
  const r = await s.run('load', s.ws, '--run')
  assert.equal(r.status, 0, r.stdout + r.stderr)
  assert.ok(s.tgt.grants.refresh > 0, 'the target token was refreshed')
  assert.equal(s.tgt.records.account_p.length, 3)
  assert.equal(s.tgt.records.contact_p.length, 3)
})

// ---- describe and draft

test('describe writes both schemas, with lookups and picklist values', async t => {
  const s = await setup(t)
  await s.init()
  const r = await s.run('describe', s.ws)
  assert.equal(r.status, 0, r.stderr)
  const src = JSON.parse(readFileSync(join(s.ws, 'schema', 'source.json'), 'utf8'))
  assert.equal(src.objects.company_c.fields.parent_c.lookup, 'company_c')
  assert.equal(src.objects.company_c.fields.name_c.required, true)
  assert.deepEqual(src.picklists.sector_c, ['tech_c', 'bank_c', 'farm_c'])
  const tgt = JSON.parse(readFileSync(join(s.ws, 'schema', 'target.json'), 'utf8'))
  assert.equal(tgt.objects.account_p.fields.name_p.unique, true)
  assert.deepEqual(tgt.currencies, ['usd_p'], 'the codes that have a currency_p record')
  // What the instance enforces on write, kept for the dry run.
  assert.equal(tgt.objects.contact_p.fields.site_p.maxLength, 20)
  assert.equal(tgt.objects.account_p.fields.share_p.maxValue, '1.00')
  assert.equal(tgt.objects.contact_role_p.fields.role_p.dependsOn, 'whaton_p')
  assert.deepEqual(tgt.picklistItems.role_p[0], { name: 'champion_p', label: 'Champion', parentObjects: ['account_p'] })
})

test('draft matches by name and type and marks every gap as a todo', async t => {
  const s = await setup(t)
  await s.init(); await s.run('describe', s.ws)
  const r = await s.run('draft', s.ws, '--objects', 'company_c,project_c')
  assert.equal(r.status, 0, r.stderr)
  const [company, project] = s.mapping().objects
  assert.equal(company.target, null)
  assert.match(company.todo, /no object named company_c/)
  const f = Object.fromEntries(project.fields.map(e => [e.target ?? e.from, e]))
  assert.deepEqual(f.name_c, { target: 'name_c', from: 'name_c' })
  assert.deepEqual(f.budget_c, { target: 'budget_c', from: 'budget_c' })
  assert.deepEqual(f.company_c, { target: 'company_c', from: 'company_c', lookup: 'company_c' })
  assert.deepEqual(f.stage_c.map, { a_c: 'a_c', b_c: 'b_c' })
  assert.match(f.stage_c.todo, /x_c/)
  assert.match(f.extra_c.todo, /no field extra_c/)
  assert.match(f.owner_c.todo, /required/)
  assert.match(f.code_c.todo, /read-only/)
  assert.equal(project.key, 'name_c')
  assert.ok(!project.fields.some(e => ['id_p', 'ct_p', 'cb_p'].includes(e.from)), 'system fields left out')
  // Running draft again adds only new objects.
  await s.run('draft', s.ws, '--objects', 'project_c,person_c')
  assert.deepEqual(s.mapping().objects.map(o => o.source), ['company_c', 'project_c', 'person_c'])
})

// ---- extract

test('extract reads every source record, full long text included', async t => {
  const s = await setup(t)
  await s.ready()
  const companies = lines(join(s.ws, 'extract', 'company_c.jsonl'))
  assert.deepEqual(companies.map(c => c.id_p).sort(), ['c1', 'c2', 'c3'])
  assert.equal(companies.find(c => c.id_p === 'c1').note_c, LONG_NOTE)
  assert.equal(lines(join(s.ws, 'extract', 'person_c.jsonl')).length, 3)
  assert.deepEqual(writes(s.src), [], 'nothing is written to the source')
})

// A fake query over rows sorted by (ct_p, id_p), holding the real OFFSET cap at `maxOffset`.
function fakeQuery (stamps, maxOffset) {
  const rows = stamps.map((s, i) => ({ id_p: `r${String(i).padStart(2, '0')}`, ct_p: `2020-01-01T00:00:0${s}.000Z` }))
  const queries = []
  const query = async (aql) => {
    queries.push(aql)
    const m = /FROM t(?: WHERE ct_p >= '([^']+)')? ORDER BY ct_p, id_p LIMIT (\d+)(?: OFFSET (\d+))?$/.exec(aql)
    assert.ok(m, aql)
    const offset = +(m[3] ?? 0)
    assert.ok(offset <= maxOffset, `offset ${offset} over the cap`)
    return rows.filter(r => !m[1] || r.ct_p >= m[1]).slice(offset, offset + +m[2])
  }
  return { rows, queries, query }
}

test('paging moves the created-time window past the OFFSET cap, ties included', async () => {
  // Runs of equal ct_p that straddle page and window edges.
  const { rows, queries, query } = fakeQuery([0, 0, 0, 1, 1, 2, 3, 3, 3, 3, 4, 5, 5, 6, 7, 7, 7, 7, 8, 9, 9, 9], 4)
  const got = []
  for await (const r of pageAll(query, { object: 't', select: 'id_p, ct_p', pageSize: 2, maxOffset: 4 })) got.push(r.id_p)
  assert.deepEqual(got, rows.map(r => r.id_p))
  assert.ok(queries.some(q => q.includes('ct_p >=')), 'the window moved')
})

test('more records at one created time than OFFSET can skip is an error, not a silent gap', async () => {
  const { query } = fakeQuery([1, 1, 1, 1, 1, 1, 1, 2], 4)
  await assert.rejects(async () => { for await (const r of pageAll(query, { object: 't', select: 'id_p, ct_p', pageSize: 2, maxOffset: 4 })) void r }, /created time/)
})

// ---- load: dry run

test('load refuses to run while a todo is left', async t => {
  const s = await setup(t)
  await s.init(); await s.run('describe', s.ws); await s.run('draft', s.ws, '--objects', 'project_c')
  const r = await s.run('load', s.ws)
  assert.equal(r.status, 2)
  assert.match(r.stderr, /todo/)
})

test('the dry run reports every error and writes nothing to the target', async t => {
  const s = await setup(t)
  const objects = structuredClone(SETTLED)
  delete objects[1].fields[1].default // farm_c now has no mapping
  await s.ready(objects)
  const before = writes(s.tgt).length
  const r = await s.run('load', s.ws)
  assert.equal(r.status, 1)
  assert.equal(writes(s.tgt).length, before, 'the dry run wrote to the target')
  const plan = readFileSync(join(s.ws, 'reports', 'plan.md'), 'utf8')
  assert.match(plan, /company_c → account_p/)
  assert.match(plan, /industry_p/)
  assert.ok(plan.indexOf('company_c') < plan.indexOf('person_c'), 'companies load before people')
  assert.ok(!plan.includes('Gamma'), 'record values stay out of the report')
  assert.equal(lines(join(s.ws, 'errors', 'company_c.jsonl')).length, 1)
})

test('the dry run fails what the target would reject: format, length, range, object-dependent values, a currency without ccode_p', async t => {
  const s = await setup(t)
  const objects = structuredClone(SETTLED)
  objects[0].fields.push(
    { target: 'phone_p', expr: "r.id_p === 'p1' ? '+15551234567' : '555-1234'" },
    { target: 'site_p', expr: "({ p2: 'https://example.com/a/long/path', p3: 'example.com' })[r.id_p] ?? null" })
  objects[1].fields.push({ target: 'share_p', expr: "r.id_p === 'c3' ? 50 : 0.5" },
    { target: 'revenue_p', expr: '1000' },
    { target: 'ccode_p', expr: "({ c1: 'usd_p', c2: null, c3: 'cny_p' })[r.id_p]", lookup: { object: 'currency_p', match: 'currency_code_p', by: 'value' } })
  objects.push({ source: 'role_c', target: 'contact_role_p', fields: [
    { target: 'contact_p', from: 'person_c', lookup: 'person_c' }, { target: 'what_p', from: 'company_c', lookup: 'company_c' },
    { target: 'whaton_p', objectOf: 'what_p' }, { target: 'role_p', expr: "r.id_p === 'r1' ? 'sponsor_p' : 'champion_p'" }] })
  await s.ready(objects)
  const r = await s.run('load', s.ws)
  assert.equal(r.status, 1)
  const errs = (source) => lines(join(s.ws, 'errors', `${source}.jsonl`)).flatMap(l => l.errors.map(e => `${l.id} ${e.field}: ${e.kind}`)).sort()
  // c2 sends revenue_p without its currency; c1 sends both. c3's currency has no currency_p: one
  // error for it, not a second for the amount it carries.
  assert.deepEqual(errs('company_c'), ['c2 ccode_p: required with a currency value', 'c3 ccode_p: no match on the target', 'c3 share_p: above the maximum'])
  assert.deepEqual(errs('person_c'), ['p2 phone_p: not an E.164 phone number', 'p2 site_p: too long', 'p3 phone_p: not an E.164 phone number', 'p3 site_p: not an http or https URL'])
  // r2 points at c3, which failed: it waits for it, and its required whaton_p is not blank yet.
  assert.deepEqual(errs('role_c'), ['r1 role_p: not allowed on that object'])
})

test('normalize, truncate and distinctFrom fix values on the way in, and the plan says what changed', async t => {
  const s = await setup(t)
  const objects = structuredClone(SETTLED)
  objects[0].fields.push(
    { target: 'phone_p', expr: "({ p1: '(415) 555-0100 x12', p2: '+44 20 7946 0958', p3: '11 98765 4321' })[r.id_p]", normalize: 'phone' },
    { target: 'site_p', expr: "({ p1: 'acme.com', p2: 'ftp://x.org', p3: 'https://acme.com/?q=1234567890' })[r.id_p]", normalize: 'url' },
    { target: 'linkedin_profile_p', expr: "({ p1: 'http://linkedin.com/in/ada/?trk=x', p2: 'https://twitter.com/bo' })[r.id_p] ?? null", normalize: 'linkedin' },
    { target: 'bio_p', expr: "'abcdefgh'", truncate: true },
    { target: 'mobile_phone_p', value: '+14155550100' },
    { target: 'office_phone_p', value: '+14155550100', distinctFrom: 'mobile_phone_p' })
  await s.ready(objects)
  const r = await s.run('load', s.ws, '--run')
  assert.equal(r.status, 0, r.stdout + r.stderr)
  const ada = byName(s.tgt, 'contact_p', 'email_p', 'ada@x.com'); const bo = byName(s.tgt, 'contact_p', 'email_p', 'bo@x.com'); const cy = byName(s.tgt, 'contact_p', 'email_p', 'cy@x.com')
  assert.deepEqual([ada.phone_p, bo.phone_p, cy.phone_p ?? null], ['+14155550100', '+442079460958', null], 'a national number with no country is left blank')
  assert.deepEqual([ada.site_p, bo.site_p ?? null, cy.site_p], ['https://acme.com', null, 'https://acme.com/'])
  assert.deepEqual([ada.linkedin_profile_p, bo.linkedin_profile_p ?? null], ['https://www.linkedin.com/in/ada', null])
  assert.equal(ada.bio_p, 'abcde')
  assert.equal(ada.office_phone_p ?? null, null, 'office equal to mobile is left blank')
  const plan = readFileSync(join(s.ws, 'reports', 'load.md'), 'utf8')
  assert.match(plan, /## Changed on the way in/)
  assert.match(plan, /\| person_c \| office_phone_p \| blank: same as mobile_phone_p \| 3 \|/)
  assert.match(plan, /\| person_c \| bio_p \| truncated to 5 \| 3 \|/)
})

test('the dry run checks the rules the CRM triggers enforce, such as phones that must differ', async t => {
  const s = await setup(t)
  const objects = structuredClone(SETTLED)
  objects[0].fields.push({ target: 'mobile_phone_p', value: '+14155550100' }, { target: 'office_phone_p', value: '+14155550100' })
  await s.ready(objects)
  const r = await s.run('load', s.ws)
  assert.equal(r.status, 1)
  const kinds = lines(join(s.ws, 'errors', 'person_c.jsonl')).flatMap(l => l.errors.map(e => `${e.field}: ${e.kind}`))
  assert.deepEqual([...new Set(kinds)], ['office_phone_p: must differ from mobile_phone_p'])
})

test('a pilot that loads cleanly chains into the full load and verify', async t => {
  const s = await setup(t)
  await s.ready()
  const r = await s.run('load', s.ws, '--run', '--limit', '1', '--then', 'load', '--run', '--then', 'verify')
  assert.equal(r.status, 0, r.stdout + r.stderr)
  assert.match(r.stdout, /== verify/)
  assert.equal(s.tgt.records.contact_p.length, 3)
})

test('a match lookup finds records the same run loaded, and can match on the value itself', async t => {
  const s = await setup(t)
  const objects = structuredClone(SETTLED)
  objects.push({ source: 'user_p', target: 'user_p', key: 'email_p', onMatch: 'skip', fields: [{ target: 'email_p', from: 'email_p' }] })
  objects[0].fields[3] = { target: 'account_p', expr: "r.company_c ? 'Acme' : null", lookup: { object: 'account_p', match: 'name_p', by: 'value' } }
  await s.ready(objects)
  const dry = await s.run('load', s.ws)
  assert.equal(dry.status, 0, dry.stdout + dry.stderr)
  const r = await s.run('load', s.ws, '--run')
  assert.equal(r.status, 0, r.stdout + r.stderr)
  // b@x.com was not on the target before this run: the user loads first, then the owner matches it.
  assert.equal(byName(s.tgt, 'account_p', 'name_p', 'Beta').owner_p, byName(s.tgt, 'user_p', 'email_p', 'b@x.com').id_p)
  assert.equal(byName(s.tgt, 'contact_p', 'email_p', 'bo@x.com').account_p, byName(s.tgt, 'account_p', 'name_p', 'Acme').id_p)
  assert.ok(!existsSync(join(s.ws, 'extract', 'match', 'account_p.name_p.json')), 'a value match needs no source map')
})

test('an email two target users share matches neither: the owner is left blank and counted', async t => {
  const target = targetRecords()
  target.user_p.push({ id_p: 't2', ct_p: '2025-01-01T00:00:01.000Z', email_p: 'a@x.com' })
  const s = await setup(t, { target })
  await s.ready()
  const r = await s.run('load', s.ws, '--run')
  assert.equal(r.status, 0, r.stdout + r.stderr)
  assert.equal(byName(s.tgt, 'account_p', 'name_p', 'Acme').owner_p ?? null, null, 'never whichever user the query returned first')
  assert.match(readFileSync(join(s.ws, 'reports', 'load.md'), 'utf8'), /\| company_c \| owner_p \| blank: more than one user_p has that email_p \| 1 \|/)
})

test('--then runs the next steps on the same sign-in, and stops at the first that fails', async t => {
  const s = await setup(t)
  // A failing dry run stops the chain: verify does not run.
  const broken = structuredClone(SETTLED)
  delete broken[1].fields[1].default
  await s.ready(broken)
  const stopped = await s.run('load', s.ws, '--then', 'verify')
  assert.equal(stopped.status, 1)
  assert.match(stopped.stdout, /stopped: load exited 1; verify did not run/)
  assert.ok(!existsSync(join(s.ws, 'reports', 'verify.md')))

  s.settle()
  const before = s.tgt.grants.code
  const r = await s.run('describe', s.ws, '--side', 'target', '--then', 'load', '--run', '--then', 'verify')
  assert.equal(r.status, 0, r.stdout + r.stderr)
  assert.equal(s.tgt.grants.code - before, 0, 'describe, load and verify reuse the kept sign-in')
  assert.ok(existsSync(join(s.ws, 'reports', 'verify.md')))
})

test('a dry run cannot chain into load --run', async t => {
  const s = await setup(t)
  await s.ready()
  const before = writes(s.tgt).length
  const r = await s.run('load', s.ws, '--then', 'load', '--run')
  assert.equal(r.status, 2)
  assert.match(r.stderr, /the user reads the dry run and says yes first/)
  assert.equal(writes(s.tgt).length, before)
})

test('a reference picklist, which names no list, is left for the instance to check', async t => {
  const s = await setup(t)
  const objects = structuredClone(SETTLED)
  objects[1].fields.push({ target: 'otype_p', from: 'otype_c' })
  await s.ready(objects)
  const r = await s.run('load', s.ws)
  assert.equal(r.status, 0, r.stdout + r.stderr)
  assert.equal(lines(join(s.ws, 'errors', 'company_c.jsonl')).length, 0)
})

// ---- load --run

test('load --run inserts parents first, remaps every lookup, and converts values', async t => {
  const s = await setup(t)
  await s.ready()
  const r = await s.run('load', s.ws, '--run')
  assert.equal(r.status, 0, r.stdout + r.stderr)
  const acme = byName(s.tgt, 'account_p', 'name_p', 'Acme')
  const beta = byName(s.tgt, 'account_p', 'name_p', 'Beta')
  const gamma = byName(s.tgt, 'account_p', 'name_p', 'Gamma')
  assert.equal(s.tgt.records.account_p.length, 3)
  assert.equal(beta.parent_account_p, acme.id_p, 'self lookup filled by the second pass')
  assert.equal(gamma.parent_account_p, beta.id_p)
  assert.equal(acme.parent_account_p ?? null, null)
  assert.equal(acme.owner_p, 't1', 'owner matched by email')
  assert.equal(beta.owner_p ?? null, null, 'no user with that email: blank, as the mapping says')
  assert.deepEqual([acme.industry_p, beta.industry_p, gamma.industry_p], ['technology_p', 'financial_services_p', 'other_p'])
  assert.equal(acme.description_p, LONG_NOTE)
  const ada = byName(s.tgt, 'contact_p', 'email_p', 'ada@x.com')
  assert.equal(ada.account_p, acme.id_p)
  assert.equal(ada.birthdate_p, '1990-01-02')
  assert.equal(ada.last_met_c, '2024-05-06T07:08:09.100Z')
  assert.equal(byName(s.tgt, 'contact_p', 'email_p', 'cy@x.com').last_name_p, 'Unknown')
  const inserts = s.tgt.calls.filter(c => c.method === 'POST' && /^\/data\/(account|contact)_p$/.test(c.route)).map(c => c.route)
  assert.deepEqual(inserts, ['/data/account_p', '/data/contact_p'])
  assert.deepEqual(writes(s.src), [], 'nothing is written to the source')
  assert.equal(lines(join(s.ws, 'idmap', 'company_c.jsonl')).length, 3)
  assert.ok(existsSync(join(s.ws, 'reports', 'load.md')))
})

test('running load again inserts nothing', async t => {
  const s = await setup(t)
  await s.ready()
  assert.equal((await s.run('load', s.ws, '--run')).status, 0)
  const before = s.tgt.calls.length
  const r = await s.run('load', s.ws, '--run')
  assert.equal(r.status, 0, r.stderr)
  assert.ok(!s.tgt.calls.slice(before).some(c => c.method !== 'POST' || /^\/data\/(account|contact)_p$/.test(c.route)), 'a second run wrote to the target')
  assert.equal(s.tgt.records.account_p.length, 3)
})

test('a record already on the target is matched by key, not inserted twice', async t => {
  const target = targetRecords()
  target.account_p = [{ id_p: 'a-existing', ct_p: '2025-01-01T00:00:00.000Z', name_p: 'Acme', industry_p: 'other_p' }]
  const s = await setup(t, { target })
  await s.ready()
  assert.equal((await s.run('load', s.ws, '--run')).status, 0)
  assert.equal(s.tgt.records.account_p.length, 3)
  assert.equal(byName(s.tgt, 'contact_p', 'email_p', 'ada@x.com').account_p, 'a-existing')
  assert.equal(byName(s.tgt, 'account_p', 'name_p', 'Acme').industry_p, 'other_p', 'onMatch skip leaves it alone')
})

test('a composite key matches the record a trigger already derived, and inserts the rest', async t => {
  const target = targetRecords()
  target.account_p = [{ id_p: 'a-existing', ct_p: '2025-01-01T00:00:00.000Z', name_p: 'Acme' }]
  target.contact_p = [{ id_p: 'c-existing', ct_p: '2025-01-01T00:00:00.000Z', last_name_p: 'Lee', email_p: 'ada@x.com' }]
  target.contact_role_p = [{ id_p: 'r-existing', ct_p: '2025-01-01T00:00:00.000Z', contact_p: 'c-existing', what_p: 'a-existing', whaton_p: 'account_p', contact_role_chk_p: 'c-existing|a-existing' }]
  const s = await setup(t, { target })
  await s.ready([...SETTLED, { source: 'role_c', target: 'contact_role_p', key: { field: 'contact_role_chk_p', of: ['contact_p', 'what_p'] }, onMatch: 'skip', fields: [
    { target: 'contact_p', from: 'person_c', lookup: 'person_c' },
    { target: 'what_p', from: 'company_c', lookup: 'company_c' },
    { target: 'whaton_p', objectOf: 'what_p' }
  ] }])
  const dry = await s.run('load', s.ws)
  assert.equal(dry.status, 0, dry.stdout + dry.stderr)
  assert.doesNotMatch(dry.stdout, /duplicate key/, 'unresolved parts in a dry run are not a key')
  const r = await s.run('load', s.ws, '--run')
  assert.equal(r.status, 0, r.stdout + r.stderr)
  const roles = s.tgt.records.contact_role_p
  assert.equal(roles.length, 2, 'the derived pair is matched, not inserted again')
  const bo = byName(s.tgt, 'contact_p', 'email_p', 'bo@x.com')
  const gamma = byName(s.tgt, 'account_p', 'name_p', 'Gamma')
  assert.ok(roles.some(x => x.contact_p === bo.id_p && x.what_p === gamma.id_p && x.whaton_p === 'account_p'))
  assert.deepEqual(lines(join(s.ws, 'idmap', 'role_c.jsonl')).find(l => l.s === 'r1'), { s: 'r1', t: 'r-existing', m: 1 })
})

test('a polyid over two objects carries the object its id resolved to, and blank with it', async t => {
  const s = await setup(t)
  await s.ready([...SETTLED, { source: 'visit_c', target: 'task_p', onMatch: 'skip', fields: [
    { target: 'subject_p', from: 'subject_c' },
    { target: 'what_p', from: 'about_c', lookup: ['company_c', 'person_c'], missing: 'null' },
    { target: 'whaton_p', objectOf: 'what_p' }
  ] }])
  const r = await s.run('load', s.ws, '--run')
  assert.equal(r.status, 0, r.stdout + r.stderr)
  const task = (subject) => byName(s.tgt, 'task_p', 'subject_p', subject)
  assert.equal(task('Kickoff').what_p, byName(s.tgt, 'account_p', 'name_p', 'Acme').id_p)
  assert.equal(task('Kickoff').whaton_p, 'account_p')
  assert.equal(task('Call').what_p, byName(s.tgt, 'contact_p', 'email_p', 'bo@x.com').id_p)
  assert.equal(task('Call').whaton_p, 'contact_p')
  assert.equal(task('Lost').what_p ?? null, null, 'points at nothing migrated: blank')
  assert.equal(task('Lost').whaton_p ?? null, null, 'and its object blank with it')
})

test('objectOf must name a lookup the object writes', async t => {
  const s = await setup(t)
  await s.ready([...SETTLED, { source: 'visit_c', target: 'task_p', fields: [{ target: 'subject_p', from: 'subject_c' }, { target: 'whaton_p', objectOf: 'what_p' }] }])
  const r = await s.run('load', s.ws)
  assert.notEqual(r.status, 0)
  assert.match(r.stderr, /objectOf what_p is not a lookup/)
})

test('onMatch update writes the mapped fields onto the matched record', async t => {
  const target = targetRecords()
  target.account_p = [{ id_p: 'a-existing', ct_p: '2025-01-01T00:00:00.000Z', name_p: 'Acme', industry_p: 'other_p' }]
  const s = await setup(t, { target })
  const objects = structuredClone(SETTLED); objects[1].onMatch = 'update'
  await s.ready(objects)
  assert.equal((await s.run('load', s.ws, '--run')).status, 0)
  assert.equal(byName(s.tgt, 'account_p', 'name_p', 'Acme').industry_p, 'technology_p')
})

test('a batch the server rejects whole counts as failed, and a later run loads it', async t => {
  let broken = true
  const s = await setup(t, { failCreate: (o) => broken && o === 'contact_p' })
  await s.ready()
  const r = await s.run('load', s.ws, '--run')
  assert.equal(r.status, 1)
  assert.equal(lines(join(s.ws, 'errors', 'person_c.jsonl')).length, 3)
  assert.match(readFileSync(join(s.ws, 'reports', 'load.md'), 'utf8'), /boom|INTERNAL_ERROR/)
  broken = false
  const again = await s.run('load', s.ws, '--run')
  assert.equal(again.status, 0, again.stdout + again.stderr)
  assert.equal(s.tgt.records.contact_p.length, 3)
  assert.equal(lines(join(s.ws, 'errors', 'person_c.jsonl')).length, 0)
})

test('--limit loads a pilot, holds children whose parent is not loaded, and the full run finishes it', async t => {
  const s = await setup(t)
  await s.ready()
  const pilot = await s.run('load', s.ws, '--run', '--limit', '1')
  assert.equal(pilot.status, 0, pilot.stdout + pilot.stderr)
  assert.equal(s.tgt.records.account_p.length, 1)
  const ids = new Set(s.tgt.records.account_p.map(a => a.id_p))
  for (const c of s.tgt.records.contact_p ?? []) assert.ok(c.account_p == null || ids.has(c.account_p), 'a contact points at an account that is not loaded')
  assert.ok((s.tgt.records.contact_p ?? []).length <= 1)
  const full = await s.run('load', s.ws, '--run')
  assert.equal(full.status, 0, full.stdout + full.stderr)
  assert.equal(s.tgt.records.account_p.length, 3)
  assert.equal(s.tgt.records.contact_p.length, 3)
  assert.equal(byName(s.tgt, 'account_p', 'name_p', 'Beta').parent_account_p, byName(s.tgt, 'account_p', 'name_p', 'Acme').id_p)
})

test('a row the target applies with a WARNING counts as loaded, and a re-run does not insert it again', async t => {
  const s = await setup(t, { warnCreate: (o) => o === 'account_p' })
  await s.ready()
  const r = await s.run('load', s.ws, '--run')
  assert.equal(r.status, 0, r.stdout + r.stderr)
  assert.equal(lines(join(s.ws, 'idmap', 'company_c.jsonl')).length, 3)
  assert.equal(lines(join(s.ws, 'errors', 'company_c.jsonl')).length, 0)
  assert.equal(byName(s.tgt, 'contact_p', 'email_p', 'ada@x.com').account_p, byName(s.tgt, 'account_p', 'name_p', 'Acme').id_p)
  assert.equal((await s.run('load', s.ws, '--run')).status, 0)
  assert.equal(s.tgt.records.account_p.length, 3)
})

// ---- the App API version

// migrate.mjs and signin.mjs beside a copy of the pin, laid out as in the plugin.
function pinnedCopy (t, pin) {
  const root = mkdtempSync(join(tmpdir(), 'aspen pin '))
  t.after(() => rmSync(root, { recursive: true, force: true }))
  const dir = join(root, 'skills', 'instance-migration', 'scripts')
  mkdirSync(dir, { recursive: true })
  for (const f of ['migrate.mjs', 'signin.mjs']) copyFileSync(join(dirname(script), f), join(dir, f))
  if (pin) writeFileSync(join(root, 'xplatform.json'), JSON.stringify(pin))
  return join(dir, 'migrate.mjs')
}

test('the App API version comes from the pin, and is 24.3 when the pin cannot be read', async t => {
  for (const [pin, api] of [[{ api: '25.1' }, '25.1'], [null, '24.3'], [{ api: 'latest' }, '24.3']]) {
    const s = await setup(t, { api, migrate: pinnedCopy(t, pin) })
    assert.equal((await s.init()).status, 0)
    const r = await s.run('describe', s.ws)
    assert.equal(r.status, 0, `pin ${JSON.stringify(pin)}: ${r.stderr}`)
    assert.ok(s.tgt.calls.some(c => c.route === '/describe/object_p'), `pin ${JSON.stringify(pin)}: describe never reached /api/v${api}`)
  }
})

// ---- verify

test('verify passes after a load and catches a changed record', async t => {
  const s = await setup(t)
  await s.ready()
  assert.equal((await s.run('load', s.ws, '--run')).status, 0)
  const ok = await s.run('verify', s.ws)
  assert.equal(ok.status, 0, ok.stdout + ok.stderr)
  assert.ok(existsSync(join(s.ws, 'reports', 'verify.md')))
  byName(s.tgt, 'contact_p', 'email_p', 'ada@x.com').first_name_p = 'Changed'
  const bad = await s.run('verify', s.ws)
  assert.equal(bad.status, 1)
  assert.match(readFileSync(join(s.ws, 'reports', 'verify.md'), 'utf8'), /first_name_p/)
})

test('no token is written into the workspace, and every refresh token is revoked', async t => {
  const s = await setup(t)
  await s.ready()
  await s.run('load', s.ws, '--run'); await s.run('verify', s.ws)
  const walk = (d) => readdirSync(d).flatMap(n => statSync(join(d, n)).isDirectory() ? walk(join(d, n)) : [join(d, n)])
  const issued = [...s.src.issued, ...s.tgt.issued]
  assert.ok(issued.length > 0)
  for (const file of walk(s.ws)) {
    const body = readFileSync(file, 'utf8')
    assert.ok(!issued.some(tok => body.includes(tok)), `${file} holds a token`)
  }
  const kept = dirname(socketFor(s.tgt.url))
  assert.equal(statSync(kept).mode & 0o777, 0o700, 'the holders\' directory is this user\'s alone')
  for (const file of walk(kept)) assert.ok(statSync(file).isSocket(), `${file} is not a socket`)
  assert.equal((await s.run('signout', s.ws)).status, 0)
  assert.equal(s.src.live.size + s.tgt.live.size, 0, 'a refresh token was left unrevoked')
})

// ---- accept, the pilot, triggers and per-parent maps

// person_c p3 has no last name: with last_name_p mapped straight, that row fails as "required".
const STRICT = () => { const o = structuredClone(SETTLED); o[0].fields[1] = { target: 'last_name_p', from: 'last_c' }; return o }

test('a pilot whose every failure the mapping accepts exits 0, and the chain runs through verify', async t => {
  const s = await setup(t)
  await s.ready(STRICT())
  const strict = await s.run('load', s.ws, '--run', '--limit', '1')
  assert.equal(strict.status, 1, 'a failure nobody accepted stops the chain')
  writeFileSync(join(s.ws, 'mapping.json'), JSON.stringify({ ...s.mapping(), accept: [{ object: 'person_c', field: 'last_name_p', problem: 'requ*', note: 'user: contacts without a last name stay behind' }] }))
  const r = await s.run('load', s.ws, '--run', '--limit', '1', '--then', 'load', '--run', '--then', 'verify')
  assert.equal(r.status, 0, r.stdout + r.stderr)
  assert.match(r.stdout, /1 failed \(1 as mapping\.json accepts\)/)
  assert.match(r.stdout, /0 not loaded, 1 left out as mapping\.json accepts/)
  const report = readFileSync(join(s.ws, 'reports', 'load.md'), 'utf8')
  assert.match(report, /## Accepted failures[\s\S]*\| person_c \| last_name_p \| required \| 1 \|/)
  assert.doesNotMatch(report, /## Errors/)
  assert.equal(s.tgt.records.contact_p.length, 2)
})

test('an accept entry past its max accepts nothing, and the run fails', async t => {
  const s = await setup(t)
  await s.ready(STRICT())
  writeFileSync(join(s.ws, 'mapping.json'), JSON.stringify({ ...s.mapping(), accept: [{ object: 'person_c', field: 'last_name_p', problem: 'required', max: 0 }] }))
  const r = await s.run('load', s.ws)
  assert.equal(r.status, 1)
  assert.match(readFileSync(join(s.ws, 'reports', 'plan.md'), 'utf8'), /past their max[\s\S]*1 rows, max 0/)
  writeFileSync(join(s.ws, 'mapping.json'), JSON.stringify({ ...s.mapping(), accept: [{ object: 'nobody_c', field: 'x', problem: 'y' }] }))
  const bad = await s.run('load', s.ws)
  assert.equal(bad.status, 2)
  assert.match(bad.stderr, /accept names nobody_c/)
})

test('a pilot loads whole an object other entries match by a field, so their rows find it', async t => {
  const s = await setup(t)
  const objects = structuredClone(SETTLED)
  objects.push({ source: 'user_p', target: 'user_p', key: 'email_p', onMatch: 'skip', fields: [{ target: 'email_p', from: 'email_p' }] })
  await s.ready(objects)
  const r = await s.run('load', s.ws, '--run', '--limit', '0')
  assert.equal(r.status, 0, r.stdout + r.stderr)
  assert.ok(byName(s.tgt, 'user_p', 'email_p', 'b@x.com'), 'the user held back by --limit 0 loaded anyway')
  assert.equal((s.tgt.records.account_p ?? []).length, 0, 'every other object kept the limit')
  assert.match(readFileSync(join(s.ws, 'reports', 'load.md'), 'utf8'), /Loaded whole in this pilot.*user_p → user_p/)
})

test('byParent maps an object-dependent picklist by the object the row points at', async t => {
  const s = await setup(t)
  s.src.records.role_c.push({ id_p: 'r3', ct_p: '2023-01-01T00:00:02.000Z', person_c: 'p3', company_c: null })
  const roles = (byParent) => [...SETTLED, { source: 'role_c', target: 'contact_role_p', fields: [
    { target: 'contact_p', from: 'person_c', lookup: 'person_c' },
    { target: 'what_p', expr: 'r.company_c ?? r.person_c', lookup: ['company_c', 'person_c'] },
    { target: 'whaton_p', objectOf: 'what_p' },
    { target: 'role_p', expr: "'Champion'", byParent }
  ] }]
  await s.ready(roles({ account_p: { map: {}, todo: 'Champion is not among those role_p allows on account_p' } }))
  const held = await s.run('load', s.ws)
  assert.equal(held.status, 2)
  assert.match(held.stderr, /role_c\.role_p on account_p: Champion is not among/)
  s.settle(roles({ account_p: { map: { Champion: 'champion_p' } } }))
  const dry = await s.run('load', s.ws)
  assert.equal(dry.status, 1)
  const plan = readFileSync(join(s.ws, 'reports', 'plan.md'), 'utf8')
  assert.match(plan, /\| role_c \| role_p \| no map for that parent object \| 1 \|/, 'r3 points at a contact, which byParent has no map for')
  const r = await s.run('load', s.ws, '--run')
  assert.equal(r.status, 1)
  const acme = byName(s.tgt, 'account_p', 'name_p', 'Acme')
  assert.equal(s.tgt.records.contact_role_p.find(x => x.what_p === acme.id_p).role_p, 'champion_p')
})

test('a long command touches its kept sign-in on a timer and renews the token before the next request', async () => {
  const calls = { bearer: 0, refreshed: 0 }
  const fake = { bearer: async () => { calls.bearer++; return 't' }, refreshed: async () => { calls.refreshed++; return 't' } }
  const fresh = keepFresh(fake, 40)
  await fresh.due()
  assert.equal(calls.refreshed, 0, 'not due yet')
  await new Promise(resolve => setTimeout(resolve, 130))
  assert.ok(calls.bearer >= 2, 'the timer touched the sign-in')
  await fresh.due()
  await fresh.due()
  assert.equal(calls.refreshed, 1, 'renewed once, then not again until the next interval')
  fresh.stop()
})

// ---- preflight

test('preflight writes one test row per object, finds what the describe does not declare, and deletes every row', async t => {
  const s = await setup(t, {
    rules: (obj, row) => {
      if (obj === 'user_p') return { detail: 'No free user licenses are left on this instance.' }
      if (obj === 'contact_p' && row.phone_p == null) return { field: 'phone_p', detail: 'A contact needs a phone number.' }
      if (obj === 'account_p' && row.description_p != null) return { detail: 'You do not have permissions to create record with system fields.' }
      return null
    },
    stored: (obj, rec) => {
      if (obj === 'contact_p') { if (rec.last_met_c) rec.last_met_c = rec.last_met_c.replace(/\.\d{3}Z$/, '.000Z'); rec.bio_p ??= 'auto' }
    }
  })
  const objects = structuredClone(SETTLED)
  objects.push({ source: 'user_p', target: 'user_p', key: 'email_p', fields: [{ target: 'email_p', from: 'email_p' }] })
  await s.ready(objects)
  const before = writes(s.tgt).length
  const dry = await s.run('preflight', s.ws)
  assert.equal(dry.status, 0, dry.stdout + dry.stderr)
  assert.match(dry.stdout, /person_c → contact_p: a test row of \d+ fields/)
  assert.match(dry.stdout, /nothing written/)
  assert.equal(writes(s.tgt).length, before, 'without --run nothing is written')
  assert.equal((await s.run('preflight', s.ws, '--run', '--then', 'load')).status, 2, 'preflight is never chained')

  const r = await s.run('preflight', s.ws, '--run')
  assert.equal(r.status, 0, r.stdout + r.stderr)
  const pf = JSON.parse(readFileSync(join(s.ws, 'schema', 'preflight.json'), 'utf8'))
  const person = pf.objects.person_c
  assert.equal(person.requiredUndeclared.phone_p, 'A contact needs a phone number.')
  assert.ok(person.coercions.last_met_c, 'stored to the second, not the millisecond')
  assert.equal(person.serverSet.bio_p, 'auto')
  assert.equal(person.row.first_name_p, 'Ada', 'the test row carries a real value from the extract')
  assert.match(person.row.email_p, /^preflight\.\w+\.ada@x\.com$/, 'a unique email is made unique and keeps its domain')
  assert.equal(pf.objects.company_c.rejected.description_p.finding, 'set by the server', 'a refusal for no field is narrowed to the field')
  assert.match(pf.objects.user_p.objectRejected.message, /No free user licenses/)
  for (const o of Object.values(pf.objects)) assert.equal(o.written, o.deleted, `${o.target}: every test row written was deleted`)
  assert.deepEqual(s.tgt.records.contact_p ?? [], [])
  assert.deepEqual(s.tgt.records.account_p ?? [], [])
  const report = readFileSync(join(s.ws, 'reports', 'preflight.md'), 'utf8')
  assert.match(report, /\| phone_p \| required, not declared \| A contact needs a phone number\. \|/)
  assert.match(report, /\| description_p \| set by the server \|.*drop it from the mapping/)
  assert.match(report, /\| \(object\) \| refused whatever the row holds \| No free user licenses/)
  assert.match(report, /\| last_met_c \| stored differently than sent \| sent `2024-05-06T07:08:09\.100Z`, stored `2024-05-06T07:08:09\.000Z`/)
  assert.doesNotMatch(report, /ada@x\.com/, 'source values stay out of the committed report')
})

// ---- 26.4.2 write rules: lone contacts, keys, emails and checkboxes

const posts = (inst, obj) => inst.calls.filter(c => c.method === 'POST' && c.route === `/data/${obj}`)

test('a contact is never inserted in a batch of one while others load with it, and a lone one is noted', async t => {
  const s = await setup(t)
  s.src.records.person_c.push({ id_p: 'p4', ct_p: '2022-01-03T00:00:00.000Z', first_c: 'Di', last_c: 'Ng', email_c: 'di@x.com', company_c: null, born_c: null, met_c: null })
  await s.ready()
  const r = await s.run('load', s.ws, '--run', '--batch', '3')
  assert.equal(r.status, 0, r.stdout + r.stderr)
  assert.deepEqual(posts(s.tgt, 'contact_p').map(c => c.body.data.length), [2, 2], '3 + 1 is sent as 2 + 2')
  assert.equal(s.tgt.records.contact_p.length, 4)

  const one = await setup(t)
  await one.ready([{ ...SETTLED[0], where: "email_c = 'ada@x.com'" }, SETTLED[1]])
  const d = await one.run('load', one.ws)
  assert.equal(d.status, 0, d.stdout + d.stderr)
  assert.match(d.stdout, /note: person_c → contact_p: one record to insert, so it is written alone: .*owner/)
  assert.match(readFileSync(join(one.ws, 'reports', 'plan.md'), 'utf8'), /## Notes\n\n- person_c → contact_p: one record to insert/)
})

test('a key two target records share is a failure, never an id', async t => {
  const target = targetRecords()
  target.contact_p = [
    { id_p: 'k1', ct_p: '2025-01-01T00:00:00.000Z', last_name_p: 'Lee', email_p: 'ada@x.com' },
    { id_p: 'k2', ct_p: '2025-01-01T00:00:01.000Z', last_name_p: 'Lee', email_p: 'ADA@x.com' }
  ]
  const s = await setup(t, { target })
  await s.ready()
  const r = await s.run('load', s.ws, '--run')
  assert.equal(r.status, 1, r.stdout + r.stderr)
  assert.ok(!lines(join(s.ws, 'idmap', 'person_c.jsonl')).some(l => l.s === 'p1'), 'p1 is mapped to no target record')
  assert.equal(s.tgt.records.contact_p.length, 4, 'Bo and Cy inserted, Ada neither inserted nor matched')
  assert.match(readFileSync(join(s.ws, 'reports', 'load.md'), 'utf8'), /\| person_c \| email_p \| more than one target record with this key \| 1 \|/)
})

test('emails match without case: the owner, the key, and a duplicate in the source', async t => {
  const target = targetRecords()
  target.user_p[0].email_p = 'A@X.com'
  target.contact_p = [{ id_p: 'k1', ct_p: '2025-01-01T00:00:00.000Z', last_name_p: 'Lee', email_p: 'Ada@X.com' }]
  const s = await setup(t, { target })
  s.src.records.person_c.push({ id_p: 'p4', ct_p: '2022-01-03T00:00:00.000Z', first_c: 'Bo', last_c: 'Kim', email_c: 'BO@x.com', company_c: null, born_c: null, met_c: null })
  await s.ready()
  const r = await s.run('load', s.ws, '--run')
  assert.equal(r.status, 1, r.stdout + r.stderr)
  assert.equal(byName(s.tgt, 'account_p', 'name_p', 'Acme').owner_p, 't1', 'a@x.com matches A@X.com')
  assert.deepEqual(lines(join(s.ws, 'idmap', 'person_c.jsonl')).find(l => l.s === 'p1'), { s: 'p1', t: 'k1', m: 1 })
  assert.equal(s.tgt.records.contact_p.filter(c => /^ada@x\.com$/i.test(c.email_p)).length, 1, 'Ada matched, not inserted again')
  assert.deepEqual(lines(join(s.ws, 'errors', 'person_c.jsonl')).map(e => [e.id, e.errors[0].kind]), [['p4', 'duplicate key in the source']])
})

test('a checkbox is sent as a JSON boolean, and left out when blank', async t => {
  const s = await setup(t)
  await s.ready([{ ...SETTLED[0], fields: [...SETTLED[0].fields, { target: 'do_not_call_p', expr: "r.first_c === 'Ada' ? true : r.first_c === 'Bo' ? 'FALSE' : null" }] }, SETTLED[1]])
  const r = await s.run('load', s.ws, '--run')
  assert.equal(r.status, 0, r.stdout + r.stderr)
  const sent = Object.fromEntries(posts(s.tgt, 'contact_p').flatMap(c => c.body.data).map(d => [d.email_p, d]))
  assert.equal(sent['ada@x.com'].do_not_call_p, true)
  assert.equal(sent['bo@x.com'].do_not_call_p, false)
  assert.ok(!('do_not_call_p' in sent['cy@x.com']), 'a checkbox refuses null: a blank one is not sent')
  assert.equal(byName(s.tgt, 'contact_p', 'email_p', 'ada@x.com').do_not_call_p, true)
})
