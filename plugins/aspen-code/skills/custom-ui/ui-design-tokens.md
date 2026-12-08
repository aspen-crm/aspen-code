# Custom UI: design tokens and components

Read before creating or restyling a TypeScript page or layout section. The loop around it (author,
`aspen compile --typescript`, deploy, check) is in this skill's `SKILL.md`.

## The control each field needs

Tokens alone don't make a control correct: match the native control's structure, type scale,
spacing, states and interaction, on edits as well as new pages. Before markup, find the project's
shared control for each counterpart below, then read its family's `.d.ts`
([ui-component-tokens.md](ui-component-tokens.md)).

| Meaning | Control and token families |
| --- | --- |
| Record reference | Lookup (`--ap-comp-typeahead-*`), the record id kept apart from the display text; never a `<select>`, `<datalist>` or free-text id ([controls.md](controls.md#lookup-for-a-record-reference)). |
| Picklist or fixed choice | Select (`--ap-comp-select-*`, options `--ap-comp-menubase-*`); never a native `<select>`, whose menu no stylesheet reaches ([controls.md](controls.md#select-for-a-picklist-or-fixed-choice)). |
| Date | Date picker (`--ap-comp-datepicker-*` with `--ap-comp-datemenu-*`, `--ap-comp-calendar-*`, `--ap-comp-datecell-*`); never `<input type="date">` ([controls.md](controls.md#date-for-a-date-field)). |
| Date range, date and time, time | `--ap-comp-daterange-*`, `--ap-comp-datetimepicker-*`, `--ap-comp-timepicker-*`, built the same way; never a native date or time input. |
| Text / numeric value | `--ap-comp-textinput-*` / `--ap-comp-numberinput-*`, with numeric input semantics for numbers. |
| Record navigation | Link (`--ap-comp-link-*`) and the SDK navigation helper. |
| Table with actions above it | Table and cell tokens, with `--ap-comp-cardheader-*` for the card header. |
| Side panel / modal | The surface's header, body and footer tokens; never a modal for a requested side panel. |

Keep one shared implementation per repeated control, checked against the native one. It is local
markup over the tokens: call it local, and never import platform internals.

## Typography and composition requirements

- The page's host is `all: initial`, so nothing inherits from the platform: not the font, size,
  line height, color, or its body's `-webkit-font-smoothing: antialiased` and
  `-moz-osx-font-smoothing: grayscale`. Set these and `box-sizing` once, in one base stylesheet
  every entry point imports, from `--ap-sem-font-family-body`, `--ap-sem-font-size-body`,
  `--ap-sem-line-height-body` and `--ap-sem-color-text-primary`. Browser controls do not
  reliably inherit the surrounding typography; apply each control's typography to the actual
  input/button/menu text as well as its wrapper. Use component typography tokens with `font`,
  not `font-size`, and check later shorthand or global rules do not reset the family or size.
- Keep label, value, table-cell and heading typography distinct; no blanket `font: inherit` or
  one font-size override.
- Keep the component's field height, inner padding and surrounding spacing. A card header uses
  `--ap-comp-cardheader-padding` on all sides; zeroing its bottom padding makes the action buttons
  touch the table. Use a published compact variant rather than inventing smaller type or spacing.
- Follow the native surface's action placement: a table card keeps its title and actions in one
  header, with the actions on the right.
- A user's requested deviation wins; record it narrowly. An exemption comment or a clean lint does
  not establish visual parity.

## Check the rendered UI

With a browser tool, after deploying and reloading, compare the changed controls with native ones
in the same instance, using screenshots and computed styles:

- Computed family, size, weight and line height, field heights, label gaps, table cells and the
  card header's spacing match, on the rendered control, not its container.
- No text renders that the user did not ask for.
- Menus and lookup results open; keyboard selection, focus, dismissal, clearing and
  loading/empty/error states work. A screenshot of a closed menu is not enough.
- Record links go to the right record; panels open, take focus and return it. Write only with
  fixtures the user authorized.
- Light and dark themes and a narrow viewport, on each type of surface a shared change reaches.

Report build, visual and interaction checks separately. Without a browser tool or a native
reference, name what is unchecked in the user's hand-off.

## Token rules

- **One family token.** House convention: set `font-family` from `--ap-sem-font-family-body`,
  and take weight from the role's `--ap-sem-font-weight-*`, rather than the per-role
  `--ap-sem-font-family-*` tokens (`-body-bold`, `-heading-1` and the rest).
- **There is no monospace token.** A code block or an id column takes its own
  `ui-monospace, SFMono-Regular, Menlo, monospace` stack, the one font-family hardcode the guard
  does not flag.

Aspen's design system reaches custom UI as CSS custom properties, referenced with `var(...)`:

```css
.my-card {
  background-color: var(--ap-sem-color-surface-raised);
  color: var(--ap-sem-color-text-primary);
  border: var(--ap-sem-border-width-default) solid
    var(--ap-sem-color-border-default);
  border-radius: var(--ap-sem-radius-md);
  padding: var(--ap-sem-spacing-inner-md);
  box-shadow: var(--ap-sem-elevation-low);
}

.my-card__title {
  font-size: var(--ap-sem-font-size-heading-3);
  line-height: var(--ap-sem-line-height-heading-3);
  font-weight: var(--ap-sem-font-weight-heading-3);
  font-family: var(--ap-sem-font-family-body);
}
```

- **The installed SDK supplies them.** `@aspen-crm/sdk` carries a token snapshot
  (`dist/tokens.css`) and typed modules generated from it; the platform injects the snapshot into
  the page's shadow root, and no other platform CSS reaches it, utility classes and resets
  included. A name is real when the installed SDK defines it.
- **Never hardcode a color, size or shadow** on a property the system publishes a token for:
  color, spacing, radius, border width, the type scale, elevation. The checks flag a hex, a color
  function or a CSS color name (`red`, `white`) on a color property, and a px, rem, em or pt
  length (not zero) on spacing, radius, border width, font size and line height; `transparent`,
  `currentColor`, percentages and unitless line heights pass. Page dimensions, grid tracks,
  `background-size`, positional offsets and `calc()` over a variable need no token. For a governed
  value with no right token, keep it and write `aspen-token-exempt: <reason>` in a comment on that
  line or the line above.
- **Themes and breakpoints are automatic:** color tokens carry light and dark values, and spacing
  and type tokens tighten at tablet and phone widths.
- **No fallback values** (`var(--ap-sem-color-text-primary, #11171d)`): the build and the typed
  modules catch a wrong name. With no SDK installed, run `npm install` in `typescript/` rather
  than writing fallbacks.
- **Rebuilding an Aspen component? Take its component tokens. Building something new? Compose
  from the semantic layer.** A table beside Aspen's list views takes
  `--ap-comp-cell-content-padding-x/y`, `--ap-comp-cell-border-bottom-color`,
  `--ap-comp-cell-bg-hover` and the `--ap-comp-table-*` tokens; re-deriving them from
  `--ap-sem-spacing-inner-*` lands near them, not on them. A guard denies a stylesheet that styles
  a `table`, `button`, `select` or `textarea` from the semantic layer alone; mixing is fine. When
  you are deliberately not building that component, put `aspen-component-exempt: <reason>` in a
  comment anywhere in the file.

### Build check

`aspen compile --typescript` fails, naming the file and line, when an imported stylesheet names a
`--ap-sem-*` or `--ap-comp-*` token the snapshot lacks (it suggests the closest one) or any other
`--ap-*` name (the prefix is Aspen's; name your own properties without it). It doesn't check
JavaScript or inline styles; the hook and `scripts/lint-ui-tokens.mjs` do.

### Typed token modules

`@aspen-crm/sdk/tokens/sem` and `@aspen-crm/sdk/tokens/comp` export one namespace per token group.
Each token is its `var(...)` string, typed as that literal, so an undefined or removed name is a
TypeScript error.

```tsx
import * as sem from "@aspen-crm/sdk/tokens/sem";
import * as button from "@aspen-crm/sdk/tokens/comp/button";

el.style.color = sem.color.textPrimary; // 'var(--ap-sem-color-text-primary)'
<div style={{ gap: button.gap, borderRadius: button.radius }} />;
```

- Drop `--ap-`, the layer and the group, and camel-case the rest: `--ap-comp-cell-bg-hover` is
  `comp.cell.bgHover`.
- Prefer group imports (`@aspen-crm/sdk/tokens/sem/color`): a layer import bundles every token of
  each group it touches.

## Semantic tokens (`--ap-sem-*`)

Names and values are in the installed SDK, one file per group, each token's JSDoc giving its
value per theme and breakpoint:

```sh
ls  typescript/node_modules/@aspen-crm/sdk/dist/tokens/sem/
cat typescript/node_modules/@aspen-crm/sdk/dist/tokens/sem/color.d.ts
```

The groups are `color`, `font`, `line` (line height), `spacing`, `radius`, `border`, `icon` and
`elevation` (shadows and the focus ring); the group is the first word after `--ap-sem-`.

- **Color by role.** `background-*` is the page canvas, `surface-*` what a card or panel sits on.
  `danger` is a destructive action about to happen; `feedback-error` is something that already
  went wrong. Each feedback state (error, info, success, warning) has a main color, a `-subtle`
  background and a `-text` color for text on it.
- **Typography:** set size, line height and weight of one role together (`font-size-label`,
  `line-height-label`, `font-weight-label`).
- **Spacing:** `inner-*` inside a component, `layout-*` between larger blocks.
- **Elevation:** `low` for resting cards, `medium` for raised surfaces and dropdowns, `high` for
  popovers and menus, `overlay` for modals; `focus` is the focus ring, on `:focus-visible`.
