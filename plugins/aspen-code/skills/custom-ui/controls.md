# Select, lookup and date controls: behavior beyond the tokens

A control's look is in its family's tokens (`ui-component-tokens.md`). This file is how it
behaves: which state shows which signal, how popovers position and close, and the keyboard.

## Every control

- Icons come from [aspen-icons.ts](aspen-icons.ts), copied into `typescript/src/`. Never a text
  glyph or emoji for an icon (a triangle, chevron, cross, check mark or calendar character); a
  hook denies those.
- Where this file is silent, follow the React Aria component's behavior.
- `brand` colors are for accents; interactive elements take `interactive` colors.
- A field is the height of a text input, with its label above and help or error text below. Its
  focus ring shows only on keyboard focus, never as the browser outline.
- A button inside a field (calendar, Clear, a chevron) is a small square icon button with its own
  hover and focus that never shrinks out of the surface.

## Every popover

- **Portal and position.** Render it inside the page's shadow root, `position: fixed` from the
  trigger's `getBoundingClientRect()`: below it, aligned to its start edge, flipped above when
  there is no room below, shifted to stay in the viewport, re-measured on scroll and resize. A
  date menu never flips (users click its arrows rapidly); it may run past the page bottom.
- **Close it** on a selection, on Escape, and on a press outside. Listen for `pointerdown` on
  `element.ownerDocument` (the global `document` is the guest iframe's and never sees the page's
  events) and test `event.composedPath()`, since `event.target` is retargeted to the shadow host.
- **Focus returns to the trigger** after a selection or Escape. A press outside closes without
  moving focus; Tab closes and carries on from the trigger.
- **Choose on click**, not `mousedown`.

### Option states in a menu

Each state has its own signal, and a row in several states shows each:

- **Hover:** the row's hover background, nothing else.
- **Keyboard focus:** the row's focus ring, shown only after the user presses an arrow key.
  Opening the menu with the pointer, Enter or Space shows no ring, and pointer movement does not
  move keyboard focus.
- **Selected:** a `Check` icon at the row's end, no background.

## Select for a picklist or fixed choice

Families `select` (the field and menu) and `menubase` (the rows).

- A `<button aria-haspopup="listbox" aria-expanded aria-controls>` showing the chosen label or a
  placeholder, with a trailing `ChevronDown`.
- A popover the trigger's width, holding `<ul role="listbox">` of `<li role="option"
aria-selected>` rows.
- Keyboard: on the trigger, Enter, Space, ArrowDown or ArrowUp opens. In the list, ArrowUp and
  ArrowDown move, Home and End jump, typing jumps to the next matching label, Enter or Space
  selects and closes, Escape closes.

## Lookup for a record reference

Family `typeahead`; the selected-row check is `menubase`'s.

- A field surface (`role="group"`) holding a leading `Search` icon, an
  `<input role="combobox" aria-autocomplete="list" aria-expanded aria-controls
aria-activedescendant>` with no border or background of its own, and a Clear button (`Close`
  icon) only while a record is chosen.
- A popover the surface's width with option rows, a "Loading" row with a spinner while a query
  runs, and a "No results" row.
- Focus stays in the input. ArrowUp and ArrowDown move the highlight through
  `aria-activedescendant`, Enter commits it, Escape closes. Typing narrows a local list or sends a
  debounced query.
- Clear the record id and the display text together. Leaving the field puts the chosen record's
  name back.

## Date for a date field

Families `datepicker` (the field), `datemenu` (the popover), `calendar` (the month) and
`datecell` (a day).

- A field surface (`role="group"`, labeled by the label) holding month, day and year segments in
  the locale's order, each a `role="spinbutton"` with a placeholder (`mm`, `dd`, `yyyy`) until
  filled, separated by a literal `/`, and a trailing calendar button (`CalendarToday`).
- A focused segment shows as a filled chip. Typing digits fills it and moves to the next; ArrowUp
  and ArrowDown step it; Backspace clears it.
- The popover holds a header (previous and next month buttons around the month and year) and a
  `role="grid"` month with narrow weekday names and one button per day. Days outside the month
  keep their cell with the content hidden.
- Day buttons take the menu's hover and focus signals; the selected day takes the day cell's
  selected fill.
- Opening focuses the selected day, else today. Arrows move by day and week, PageUp and PageDown
  by month, Home and End to the week's ends, Enter or Space selects and closes. Store ISO
  `yyyy-mm-dd`; display in the locale's order.

Buttons beside these controls take the `button` family's primary, secondary, flat and danger
variants.
