# Accessibility audit – baseline (9 December 2026)

Produced by `npm run test:a11y` (Playwright driving the real side-panel build in
headless Chromium; axe-core restricted to WCAG 2.0/2.1/2.2 A+AA tags, plus
custom keyboard / focus / target-size / reflow / live-region / naming checks).
Themes audited: **light, dark, high-contrast**, plus emulated forced colours
(Windows High Contrast) for focus visibility and the equation field's frame.

Latest run (9 December 2026): 0 violations, 0 known issues, 0 stale known
issues, 27 warnings (axe-incomplete, 9 per theme). Every check in sections
B–G passed.

Scan inventory: each theme is axe-scanned in ten states – `symbols`, `finder`
(the `\` finder open), `drawing`, `library`, `settings`,
`keyboard-shortcuts`, and the four custom-shortcuts states
`custom-shortcuts-empty`, `custom-shortcuts-list`, `custom-shortcuts-form`
and `custom-shortcuts-import` – so 30 scans in all. The other checks are the
tab-order walk, focus visibility, target size, reflow (320 px, seven modes
across five font sizes), live regions (including the Library and Shortcuts
tabs keeping keyboard focus through their flows, the latter ending in an
escape step) and names and headings.

> Methodology note: an earlier version of the harness reported roughly 150
> findings that proved to be tooling artefacts (outline styles read on
> *unfocused* elements, and hidden tab-panel contents measured at 0×0). The
> checks now drive focus with real Tab keypresses and measure targets only
> while their UI state is visible (each palette tab opened, matrix picker
> popover opened, each workspace mode opened). The results below come from
> those corrected checks.

## Passing

| Check | Result |
| --- | --- |
| axe WCAG A/AA | **0 violations** in all three themes, MathLive's DOM included |
| Keyboard tab order | The walk from Settings is Settings, the equation field, the actions toolbar (one stop, on the main copy button; arrow keys reach the other copy button and Read aloud), "Skip symbols", the tab bar (one stop; arrow keys choose a tab), the symbol search and the first category tab; then the source disclosure's "Show as" select and textarea, with "Back to equation" as the last stop – 13 stops in one cycle, one of them the headless walk's stop on `<body>`. "Skip symbols" lands on the source and "Back to equation" on the field. Drawing reaches "Search instead" in one Tab, and the surface's description names Ctrl+/. No traps, no positive tabindex |
| Focus visibility (SC 2.4.7) | Every Tab stop shows an indicator that differs from its resting style in light, dark, high-contrast and forced colours. In forced colours the equation field is framed by a 1px CanvasText outline at rest, and focus draws a 3px Highlight outline with the radical sign in Highlight |
| Target size (SC 2.5.8 and PRODUCT.md) | Every target meets its tier: main buttons, symbol keys and text fields 44 px; tabs, slim buttons, summaries and compact selects 36 px; everything else at least 24 px. Measured with each palette tab, the matrix picker and every mode open in turn |
| Reflow (SC 1.4.10) | No horizontal scroll at 320 px, with the `\` finder open as well as closed, and in seven modes across five font sizes |
| Live regions (SC 4.1.3) | `#sr-status` and `#sr-alert` present at boot; palette insertion announced ("Inserted Fraction"); the Copy button and Alt+C both show "Copied as MathML" on screen; the Library filter announces its match count ("1 of 20 formulae"); the Library and Shortcuts tabs keep keyboard focus through every step of their flows |
| Names & headings | Every interactive element has an accessible name; the field is exposed as math "Equation" holding textbox "Equation"; heading order h1 → h2 |

## The equation field's role

The field carries `role="math"`. axe-core 4.12.1 still marks `math` as
having presentational children, so without correction it reports
`nested-interactive` on `#equation-editor` in every scan, because the field
holds MathLive's focusable textbox. WAI-ARIA removed that property from
`math` (w3c/aria#425); ARIA 1.2 lists "Children Presentational: False".
Check A therefore calls `axe.configure` once per page to set
`childrenPresentational: false` for `math`, the panel's only element with
that role, and `known-issues.json` is empty. Check G fails if Chrome stops
exposing the textbox inside the field, which is the condition the override
relies on.

The role is the panel's own attribute, not MathLive's: MathLive 0.110 also
gives the field `math` through ElementInternals, which axe does not read,
and 0.111.0 switched that default to `group`. Whether `math` or `group`
reads better is for a screen-reader listen to decide, not axe.

An entry added to `known-issues.json` names the scan it was seen in
(`axe-mathlive:<theme>:<scan>:<rule>:<selector>`), so the same rule reported
in a new mode is a new finding; an entry the run no longer reports is listed
as stale and fails the run until it is removed.

## Manual-review notes (warnings, not violations)

The 27 warnings are all axe `color-contrast` results it could not decide,
9 per theme. axe reports the first node of each, so the targets vary a
little between runs:

| Target | Scans (all themes) | Why axe could not decide |
| --- | --- | --- |
| `.source > summary` ("Equation source") | 6 | Background partly covered by another element |
| `label[for="set-command-delay"]` (Settings) | 3 | Background partly covered by another element |
| `.shortcut-list__desc` (keyboard shortcut list) | 3 | Background partly covered by another element |
| Atoms in `#equation-editor` | 3 | Background set by a pseudo-element (the radical sign) |
| Symbol, Draw and finder glyphs (`.symbol-list__glyph`, `.draw-find__glyph`, MathLive `.ML__delim-size1` and `.ML__cmr`) | 12 | Content is only non-text characters; these glyphs are `aria-hidden` beside their names |

Real screen-reader behaviour (NVDA, JAWS and VoiceOver reading the maths
itself) cannot be automated here; the checks above cover the programmatic
surface (names, roles, live regions) that screen readers consume.
