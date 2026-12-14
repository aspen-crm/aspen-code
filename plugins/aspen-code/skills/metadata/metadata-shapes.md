# Metadata behavior the docs do not cover

The attribute reference for list views and tabs is in the Aspen docs (`aspen-docs` MCP →
`current/platform/component-types/list-view`, `…/tab`). This file holds only what is not in them,
checked against the pinned release. Read it when a `list_view_p` or `tab_p` behaves unlike its JSON
suggests.

## Tabs

- A page tab is `"tab-type": "custom_route"` with `"ui-route": "ui_main_c.<route name>"`, naming the
  `ui_route_p` record the TypeScript build writes for a route's `name` in
  `typescript/aspen.client.json` (the CLI always deploys `typescript/` as `ui_main_c`). Build
  TypeScript first: `aspen compile --metadata` rejects a `ui-route` with no record in
  `typescript/dist/metadata/` as an unresolved reference.
- A page tab fills its route's path params from `params`, each child `{"name": "region_c",
  "param": "region", "value": "emea"}`: `param` as written in the route's `path`, a fixed non-empty
  string, `name` namespaced. Check-in refuses a missing required param, one the route's
  `required-params`/`optional-params` don't declare, a repeat or an empty value; an optional param
  with no child is left out. Nothing computes a value at runtime (no current user), and a
  catch-all (`/files/*`) can't be filled.
- A page tab names only a route of its own namespace's UI code: a customer tab can't open a
  platform route.
- A page tab's own name takes no dot (`budget_page_c`); an object tab's does
  (`<object>.<segment>`).
- An object tab lists its list views in `list-views` ("missing field `list-views`" without it);
  a list view names no tab ("unknown fields: tab").
- A tab opens on its `default-list-view`, which must be one of its `list-views`. The tab's other
  active `list-views` appear, in order, only in the Saved Views panel (and at
  `?view=<list view name>`), so make the default the view people need daily.

## List views

- A list view renders its object's `display-field` as the record-linking column. On a join object
  that field can be a system key (`contact_rel_p`'s is a team-and-contact uniqueness key), and the
  link shows it whatever the other columns say.
- `query-filter` takes `CURRENT_USER()` and dot-walked predicates (on `team_role_p`:
  `team_p.user_p = CURRENT_USER()`); the AQL rules in `../server-code/query-notes.md` apply.
- A `field` column names one field of the list view's object; a dotted `"field":
  "product_p.sku_p"` is an unresolved reference. Dot-walking is a `relationship` column that
  carries **only** `expression` (the path):
  `{"name": "acct_name_c", "column-type": "relationship", "expression": "acct_c.name_p"}`.
  `field` and `relationships` are derived from it at check-in, and authoring either fails "must
  not be specified; it is derived from 'expression'". This is the same for a layout section's
  columns.
- A hop through a polyid names the target object with `->`:
  `customer_p->account_p.industry_c`.
- A list view's `sort` names a **column** by its `name`, not the field the column shows. That
  field must be `indexed` or `unique`, or the compile fails "is not sortable because it is neither
  indexed nor unique".

## Reading the instance before you author

- `aspen init` fetches `metadata/platform/` and `metadata/active/`, and `aspen compile --metadata`
  validates against them. If they are stale because someone else deployed since, run `aspen init`
  again
  from **inside** the instance directory: it re-fetches both and never overwrites your files.
  Verify a platform overlay in `active/` after a deploy, not in `platform/`, which keeps the stock
  values.
- **Undocumented enum values:** compile a bogus value with `aspen compile --metadata` and read the
  error, which usually lists the accepted ones. That proves what the validator accepts, not that
  the server honors it at runtime.
