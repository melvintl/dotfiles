# Components, tokens and helpers

Every page (except `kind: "mock"`, which gets tokens and classes but no element
styling) already includes these. Do not copy the base CSS or add a page-wide wrapper.
Keep page-specific CSS scoped to your own classes.

## Tokens

| Token | Use |
|---|---|
| `--bg`, `--panel` | Page background; raised surface |
| `--fg`, `--strong`, `--soft` | Body text; headings and emphasis; secondary text and meaningful lines |
| `--line`, `--muted` | Borders and decoration only. Too faint for text or essential connectors |
| `--blue --green --yellow --red --purple --cyan --orange` | Meaning: links, good, warning, bad, categories. Each is at least 4.5:1 on `--bg` and `--panel` in both palettes |
| `--pv-accent` | The one focus colour (cyan by default); set it on a container to change it |
| `--pv-space-1` … `--pv-space-4` | 8, 16, 24, 40px |
| `--sans`, `--mono` | Font stacks |
| `--pv-measure` | Reading width of paragraphs (48ch, about 70 characters a line) |

Tokens change with the palette: dark by default, light when the reader's system asks,
light in print. Use `var(--token)` in CSS and in SVG `fill`/`stroke`; a hex value stays
the same in all three and usually fails contrast in one of them. In a `<canvas>` read
the token at draw time: `getComputedStyle(document.documentElement).getPropertyValue("--fg")`.

## Text and layout

- `.pv-lead`: the opening statement. `.pv-eyebrow`: a small category label above a heading.
- `.pv-section`: a section with standard spacing. `.pv-sources`: sources and caveats at the end.
- `.pv-callout`: the one thing that must not be missed.
- `.split`: main area plus a 320px side panel (stacks below 1200px).
- `.pv-columns`: two equal columns for before/after (stacks below 1000px).
- `.pv-grid` with children `.span-3 .span-4 .span-6 .span-8`: 12-column grid.
- `.pv-panel`: a bordered surface.
- `.pv-wide`: in a document, lets a block use the full width.

## Figures

- `<figure class="pv-figure">` with a `<figcaption>` that states the claim.
- `.pv-scroll`: wraps something that may be wider than the page (a big table or
  diagram). The shell makes it focusable and marks its cut edge only when it actually
  scrolls; you add nothing.
- `.pv-legend`: a row of key items under a figure.
- `.pv-table`: a table sized to its content (`.is-wide` for full width); numeric cells
  take `class="num"`. `.pv-chip.ok|warn|risk`: a status word (always with text).
- `.pv-kpis` > `.pv-kpi[data-state="good|bad|warn"]` with `.value` and
  `.pv-delta.up|down` + `.good|bad|warn`. `.pv-bar-row`: label, `<meter>`, value.
- `.pv-controls`: a row of buttons and inputs next to the figure they drive.

## Hand-drawn SVG

`<svg class="pv-diagram" viewBox="…" role="img" aria-label="…">`. Classes: `.pv-node`
(box), `.pv-edge` (line), `.pv-label` (name), `.pv-note` (qualifier), `.pv-edge-label`
(has a halo so it may sit on its own line), `.pv-boundary` (dashed zone), `.pv-dot`;
`.is-key` marks the focal node or path, `.is-async` a dashed path. Wrap one box and its
labels in `<g data-pv-node>` so the check can tell when text leaves its box. Labels are
at least 14 units and must render at 12px or more: set `--pv-min-width` on a wide SVG
and let `.pv-scroll` own the overflow rather than shrinking. Wrap with `<tspan>`; SVG
text does not wrap itself. Ids are unique per page.

## Helpers

- `pv.graph(target, spec)`: box-and-arrow diagrams from data. See `graph.md`.
- `pv.chart(target, spec)`: `type` "line", "bar" or "hbar"; `x` labels; `series:
  [{name, values, color?, dashed?}]` (values are numbers, `null` for a gap; `color` is a
  token name such as "orange"); `y: {label, min, max, unit, format}`; `marks: [{y,
  label}]` for a threshold and `[{x, label}]` for an event at one of the `x` labels;
  `label` (what the chart shows, for screen readers); `height`. Every series is drawn
  in all three types: lines are named at their right end, grouped bars (`bar` or
  `hbar` with several series) get a legend. A series without `color` takes one no
  other series named; there are seven colours, so past seven series they repeat
  (dashed on a line chart) and the check says so: show the few that matter and sum
  the rest. Axis ticks take as many decimals as their step needs; a `y.format` that
  rounds two ticks to the same text is reported. Event marks close together stack
  their names in rows. Grouped bars print a value on every bar or on none. Use `hbar` for named categories; under a `bar` chart only
  short or sequential labels fit, and names that do not fit are reported. Draws at
  the figure's real width, so text stays 14px on screen and on paper; also writes
  the numbers as a hidden table.
- `pv.file(name)`, `pv.json(name)`, `pv.csv(name)`: text files attached with `files`.
  `pv.csv` returns an array of objects keyed by the header row; values are strings.
- `pv.store.get(key, fallback)`, `.set(key, value)`, `.remove(key)`, `.clear()`:
  per-page state that survives reloads and new versions of the page. In the viewer
  up to about 2 MB of it is kept; past that the reader is told and the last state
  that fitted stays. Keep it to settings and inputs, not data.
- `pv.page`: `{id, version, kind}`.

## Interaction rules

Native controls give the keyboard path; focus rings are built in. Anything shown on
hover is also reachable by click or keyboard. A stepper changes picture and caption
together, opens on the overview and never autoplays. Under reduced motion the final
state is still readable.
