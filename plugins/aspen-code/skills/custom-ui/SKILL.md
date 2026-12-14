---
name: custom-ui
description: Use when writing or restyling a TypeScript page or layout section in an Aspen instance directory's typescript/, including a definePage or defineLayoutSection, a route or section in aspen.client.json, or any control, table, form, panel or style in one. Run model-first before the first file.
---

# Custom UI in `typescript/`

A page or layout section is the last tier, built over fields the model already holds;
`model-first` decides whether one should exist. A hook asks the first time a write declares a new
surface (a route, a layout section, a page tab); a shell command that writes those files gets no
question, so the placement table's yes stands for it.

## 1. Where it goes

- An entry module under `typescript/src/` exports `definePage(render, { label, path,
  routeOverrides? })` or `defineLayoutSection(render, { label, objectName, renderFrame,
  supportedRecordModes, fields? })` from `@aspen-crm/sdk`; `render` gets `{ element, … }` and
  returns `{ unmount }`. `label` is the display name of the `ui_route_p` or `layout_section_p`
  record; `description` is optional. A missing or blank `label` fails the build. The build reads
  the declarations as literals: a page's `path` (`'plan'`, no leading or trailing `/`), a
  section's object and record modes (`create`, `edit`, `view`). `element` takes plain DOM or a
  framework root you mount (`createRoot(element)`).
- Name it in `typescript/aspen.client.json`: a page under `routing.routes`, a layout section under
  `layout.sections`, each `{"module", "export", "name"}`; aspen-ui refuses any other key there,
  `path` included. A configuration needs `routing` or `layout`: a layout-only one is valid, but a
  `routing` must list at least one route. Keep the scaffolded home route, with a `name` and
  `{ label: 'Home', path: '' }` in its `definePage`.
- **A route renders only with its record.** The build writes each route's `ui_route_p`,
  `ui_main_c.<name>`, into `typescript/dist/metadata/ui_code_p/`, and `save-package` ships it; the
  platform answers Page not found for a route without one. An `@aspen-crm/ui-tools` older than
  the pinned release's writes no records: update `typescript/`'s `@aspen-crm/sdk` and
  `@aspen-crm/ui-tools` to the pinned versions first, and if they can't be installed, tell the
  human no page can render on this release yet.
- Styles go in a stylesheet the entry imports (`import './plan.css'`), which the platform links
  inside the page's shadow root.
- A page tab is a `custom_route` `tab_p` whose `ui-route` names `ui_main_c.<route name>`. A
  layout section goes in a `layout_p`'s `sections` as `{"name", "label", "section-type":
  "custom_code", "layout-section": "ui_main_c.<section name>"}`; check-in fails when no
  `layout_section_p` has that name.
  A custom (`_c`) codefile serves at `/ui/c/<base-url-path-part>/<route path>`; `/ui/a/` is app
  scope, not yours.
- **A native list or action that opens your page** (a related list's +, opening a record): keep
  the native `related_list` section (`metadata`) and redirect the action with `routeOverrides` in
  the page's `definePage` declarations: `{ name, objectName, overrideType: 'object', action:
  'create' | 'edit' | 'view', recordIdParam }`, where `recordIdParam` names a required param of
  the page's `path` for `edit` and `view` and is absent for `create`. It redirects that action
  for the object everywhere. The public `create` route carries no parent record in the
  pinned release: when the + must carry its parent, say that part is unmet rather than adding a
  picker silently. Say whether what you delivered is native metadata or custom rendering.

## 2. What the page can reach

- Its JavaScript runs in a hidden guest iframe (its own `window`, not a security boundary) and
  renders into a shadow root on the platform document.
- **Size from the platform window.** The guest frame is hidden and zero-sized, so its
  `window.innerHeight` and `innerWidth` are 0. Read `element.ownerDocument.defaultView`, and
  contain wide content (`contain: inline-size`, `overflow: clip` on the root, a scroller inside)
  so it scrolls within the page instead of scrolling the platform page sideways.
- **No inline `style` attributes.** The platform CSP allows only nonce'd styles, so `style="…"`
  in markup or `setAttribute('style', …)` is refused. Use the imported stylesheet's classes, or
  set `element.style` properties (a React `style` prop does this).
- The SDK exports `definePage`, `defineLayoutSection`, `@aspen-crm/sdk/navigation`,
  `@aspen-crm/sdk/request` and `@aspen-crm/sdk/tokens/*`, and no component library (`exports` in
  its `package.json`).
- Navigate with `@aspen-crm/sdk/navigation`: `navigation.createHref(descriptor)` for an `href`,
  and on click `if (shouldInterceptLinkClick(event)) { event.preventDefault();
  navigation.navigate(descriptor) }`, so a modified or middle click still opens a new tab. Write
  the descriptor `as const`: the type check refuses a `to` typed as any string. Never hand-build
  platform URLs. An object's list, `/objects/:objectName`, needs `config.tabName` (a
  `tab_p` name), or its page errors "No active tab found"; a record,
  `/objects/:objectName/:recordId`, takes no `config`.
- **Call the API only through `@aspen-crm/sdk/request`,** with a path below the API base
  (`/data/query`, never `/api/v24.3/…`). The platform adds the session's CSRF token; a raw `fetch`
  has none and fails `INVALID_CSRF_TOKEN`.
- Records come from `POST /data/query` (`{ query }`), which answers `{ columns, rows, has_more }`:
  read `rows`, and page with `LIMIT`/`OFFSET` while `has_more` is true. The AQL rules in
  `server-code`'s `query-notes.md` apply (`LIMIT` required, at most 1000; `OFFSET` at most 10000;
  `ORDER BY` on indexed or unique fields only; `LONGTEXT()` for long text).
- **Picklist values stay technical; visible text is the item's metadata label.** Keep names such
  as `usd_p` in writes, predicates, comparisons and option values; options, cells, badges and
  read-only text show the item's `label`, read from `POST /describe/picklist_p` (there is no
  `/metadata/<ctype>` route). Never derive a label from the name or keep a parallel label table.
  Keep labels for retired items still on records; if one can't be resolved, show the value and
  say the label is unavailable.
- **A date field is a calendar day**, `YYYY-MM-DD`: format it as a date, never through
  `new Date(value)`, which reads it as UTC midnight and shows the day before west of UTC.
- **An action that writes several records** (a header and its lines) is several requests, and a
  failure leaves the earlier ones written. Check limits before the first write, give the records a
  stable key so a retry resumes, and show partial work as partial. Writes that must land together
  are one server call (`server-code`).
- **Currency:** `ccode_p.currency_code_p` returns a picklist name (`usd_p`), which
  `Intl.NumberFormat` rejects. Its label is the ISO code (`USD`): resolve and validate that for
  the formatter. Never rewrite the stored value or format an unresolved currency as USD.

## 3. Style it to the design system

Read [ui-design-tokens.md](ui-design-tokens.md) before creating or restyling a page or section: the
control each field needs, the token rules and typography.
[ui-component-tokens.md](ui-component-tokens.md) picks a control's `--ap-comp-*` family, and
[controls.md](controls.md) has the behavior of a select, lookup or date control, with the icons in
[aspen-icons.ts](aspen-icons.ts) copied into `typescript/src/`.

A hook checks each file write in an instance's `typescript/` against these rules, judging the
whole resulting file and denying only findings the change adds; its denial names the rule and the
exemption comment, if one applies. A file a shell command writes is not checked when it is
written, so run `scripts/lint-ui-tokens.mjs` on `typescript/src` before calling UI work done.

**No descriptive copy unless asked.** A surface shows its title or label and its data: no
subtitle, intro, section description, counter caption, "Showing …" or "Last updated …" line,
field help text, or text restating a heading. Add one only where the user asked for it. Still
write labels, column headers, button text, empty, loading and error states, and validation
messages.

## 4. Build and check

```sh
aspen compile --typescript                                   # aspen-ui: type check, bundle, dist/metadata/
node <this skill>/scripts/lint-ui-tokens.mjs typescript/src   # the hook's checks over the whole tree, incl. JS and inline styles
```

The pinned ui-tools type-checks as it builds; an older one only bundles, so also run
`npx -p typescript tsc --noEmit -p typescript`. Check that `typescript/dist/metadata/ui_code_p/`
holds a `ui_route_p` for each route. The lint exits 1 on any finding; suggest wiring it into CI.
Custom UI is done only when the build, the records and the lint all pass. Then deploy with
`build-and-deploy`.

## 5. Check the rendered UI

- The serving URL embeds the codefile's record id, which rotates every check-in, under a one-year
  immutable cache: an old URL serves the old bundle forever. Reload before concluding the page
  didn't ship. Page not found on a fresh load means the package carried no `ui_route_p` for the
  route (§1).
- Check the page's data in the browser: no `aspen` command reads records, and an Aspen MCP server
  in the session may be signed in to another instance (`GET /describe/me` names it).
- Build and token checks are not visual checks. With a browser tool, compare against native
  controls ([ui-design-tokens.md](ui-design-tokens.md#check-the-rendered-ui)); without one, put
  the visual checks in the user's hand-off (`build-and-deploy` step 5). Never say "matches Aspen"
  on lint or a deploy alone.
