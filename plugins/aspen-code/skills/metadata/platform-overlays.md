# Platform overlays: what a platform component accepts

Read before you overlay a platform (`_p`) component, when `aspen compile --metadata` or a check-in
refuses one, and when a record write fails "Field '<x>_p' is not allowed for object type".

## Read the platform file first

```sh
jq '{extensibility, locks}' metadata/platform/object_p/<object>.json
```

- **`extensibility`** (objects only; absent means `full`): `locked` refuses any overlay of the
  object ("declares extensibility 'locked' and cannot be extended"), so put the field on a custom
  object (`lean-data-model`). `locked` and `limited` both refuse a custom object type on the
  object; `limited` still takes an overlay. `full` says nothing about new fields: `locks` decide
  that. The catalog in [platform-objects.md](../lean-data-model/platform-objects.md) lists each
  object's value.
- **`locks`** (any platform component): `{locator, state}` statements applied in order, a later
  one overriding an earlier one it overlaps. `*` is the whole component, `fields` the list itself
  (whether new fields may be added), `fields[*]` each platform field, `fields[*].label` one
  attribute of each; `items`, `sections` and `tabs` work the same way. An attribute no statement
  names keeps its component type's default: on an object only the `fields` list is open.
- What is locked varies by component and release, so plan the overlay as if it works and let the
  compile decide: it names each refused attribute "is locked and cannot be extended".

## What a refusal means

- "attribute '<x>.fields' is locked and cannot be extended" on a platform object type: list the
  field on a custom object type on that object instead, and give the records that type. Refused
  on the platform object itself: put the field on a custom object (`lean-data-model`).
- Any other "is locked": that attribute can't change. Leave it, and put the change where it is
  accepted: a `_c` entry beside the platform ones, a custom object type, or a custom object.
- "At most one active layout_p is allowed per object" on a `_c` layout for a platform object:
  extend the platform layout instead. A layout for your own object type on a platform object is
  fine.

## Platform picklist items

Relabel or retire a platform item with an overlay of its picklist whose `items` hold
`{"extends": "<item>_p", "label": "…"}` or `{"extends": "<item>_p", "active": false}`; a copy of
the item by `name` fails "does not match the expected namespace of custom". Read the picklist's
`locks` first: `items` and an item's `active` are locked by default, so adding a `_c` item or
retiring one works only where the picklist unlocks them. In a `stated` picklist (the default
`sort-order`), an added `_c` item sorts after every platform item.

## `_p` fields an object type doesn't get

Some attributes add hidden `_p` fields when you compile (a `currency` field adds `ccode_p` and
`ccdate_p`), and the object's types don't always include them, whatever the Field docs say about
system fields. Nothing fails until a record write: "Field '<x>_p' is not allowed for object type
…". After compiling, list what each object type lacks (the standard columns every object has,
`id_p` … `otype_p`, are always allowed; ignore them):

```sh
o=<object>; for t in metadata/compiled/object_type_p/$o.*.json; do
  jq -r --slurpfile obj metadata/compiled/object_p/$o.json '[.fields[].field] as $in
    | "\(.name): \(($obj[0].fields | map(select(.active != false).name)) - $in | join(", "))"' "$t"
done
```

Platform object types leave some out on purpose (`product_p.bundle_p` omits `uom_p`), so add only
the ones your writes set, as `{"name": "<x>_c", "field": "<x>_p"}`. An entry name must be unique
in the object type; if `<x>_c` is taken, use another free `_c` name, or it fails "Component … is
duplicated". Read the field's type before you set it: `ccode_p` takes a `currency_p` record id,
not `"USD"`.
