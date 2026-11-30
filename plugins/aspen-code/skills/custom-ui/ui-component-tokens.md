# Aspen components and their token families (`--ap-comp-*`)

Which component's tokens to use; `ui-design-tokens.md` has the rules. Each component token aliases
a semantic one, so it follows the same themes and breakpoints.

## Where the names are

One typed module per family in the installed SDK, each export's JSDoc giving its custom property
and its value per theme and breakpoint:

```sh
ls  typescript/node_modules/@aspen-crm/sdk/dist/tokens/comp/            # one file per family
cat typescript/node_modules/@aspen-crm/sdk/dist/tokens/comp/select.d.ts
```

Read only the families you picked; never guess a name. Pattern:
`--ap-comp-<family>-<part>[-<variant>][-<state>]`, the family being the file name. A part family
(`cardheader`, `menubase`) is styled together with its parent.

## Choosing a family

Choose by what the control does, not what it looks like; the field's meaning picks the control
(`ui-design-tokens.md`).

| Family | Use for |
| --- | --- |
| `textinput`, `textarea`, `passwordinput`, `phoneinput` | Single-line, multi-line, masked and phone text, with label, helper and error text. |
| `numberinput` | Numeric and currency values, with numeric input semantics. |
| `select`, `multiselect` | One or several choices from a fixed list, such as a picklist, with the opened menu. |
| `typeahead`, `typeaheadmulti` | One record, or several as chips, found by searching: a lookup, even for a short list. |
| `contacttypeahead` | Contacts as recipients, shown as `contactpill`s. |
| `checkbox`, `checkboxgroup` | Independent yes/no options, and a labeled group of them. |
| `radio`, `radiobase`, `radiogroup` | One choice from a few visible options; `radiobase` is the ring and dot. |
| `switch` | An on/off setting that applies at once; a form value submitted later is a checkbox. |
| `search` | A free-text box filtering a list or page, not a record lookup. |
| `dateinput`, `datepicker`, `daterange`, `datetimepicker`, `timepicker` | Date, range, date-and-time and time fields; a picker's popover is `datemenu`, its month `calendar`, a day `datecell`. |
| `fileupload`, `document` | A drop zone for attaching files, and one attached file. |
| `button`, `overflowmenu`, `link` | Action buttons in every variant, the "…" menu trigger, and text links and record navigation. |
| `segmentedbuttons`, `segmentbase` | A few mutually exclusive views or modes in one strip. |
| `card`, `cardheader`, `cardfooter` | A raised section; `cardheader` holds the title and actions, with its own outer padding. |
| `table`, `cell`, `filtermini` | Tables like Aspen's list views, a cell's content, and the table's filter popover. |
| `listitem`, `metadata`, `metadatagroup`, `accordion` | A non-tabular list row, read-only label/value pairs, and collapsible sections. |
| `timeline`, `timelinebase`, `timelinearrow`, `timelinelabel`, `stepper` | An activity feed, and progress through ordered stages. |
| `badge`, `tag`, `banner`, `tooltip` | A count or dot, a status chip, an inline page or section message, and hover help. |
| `relbar`, `relminicard`, `followbar`, `followminicard` | Relationship strength and follow/own toggles, with their hover cards. |
| `contactpill`, `basenomenu`, `basewithmenu`, `baseclose` | A contact as a pill: plain, with a menu, or removable. |
| `avatar`, `icon` | A user's avatar and account menu; an icon outside another component. |
| `navbar` | The top application bar; custom pages render inside it and don't rebuild it. |
| `sidenav`, `sidenavitem`, `groupbase`, `tabs`, `breadcrumb` | Side navigation, sibling views, and the path back to parent pages. |
| `pagination`, `cursorpagination`, `cursorpaginationbase` | Numbered pages when the total is known; previous/next when it isn't. |
| `modal`, `modalheader`, `modalfooter` | A blocking dialog. |
| `sidepanel`, `sidepanelfooter` | A panel beside the page that keeps context visible. |
| `menu`, `menubase` | A dropdown menu and its items, destructive and disabled ones included. |

Nothing fits? Compose from `--ap-sem-*`. Something fits but you are deliberately not building it?
Use the `aspen-component-exempt:` comment (`ui-design-tokens.md`).
