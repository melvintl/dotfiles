# Documents (kind: "document")

A report, plan, review or write-up that is meant to be read. Prose is the medium here:
the check applies no "must be a picture" rules, only rendering, contrast, clipping and
runtime errors.

The shell gives a reading column (about 46rem) with the title large above it, a contents
list when there are three or more `<h2>`, and a print stylesheet in the light palette.
Figures, tables, `.split`, `.pv-columns`, `.pv-kpis` and anything with class `.pv-wide`
break out to the full width.

- Open with `.pv-lead`: the conclusion in one or two sentences, with the single most
  important number or decision in `<strong>`. A reader who stops there has the answer.
- Structure with `<h2>` (they become the contents list) and `<h3>`. Headings state
  findings, not topics.
- Put a figure or table where the text needs it, not in an appendix. Charts: `pv.chart`.
  Diagrams: `pv.graph`. Each `<figure class="pv-figure">` has a `<figcaption>` saying
  what to see in it.
- `.pv-callout` for the one thing that must not be missed (a risk, a decision needed);
  more than one or two per page and none stands out.
- `.pv-table` for genuine row/column data; add `class="num"` to numeric cells. Wrap a
  table that may be wide in `.pv-scroll`.
- `<details>` for raw listings and long evidence that most readers skip.
- End with `.pv-sources`: where the facts came from, with links, and what was not checked.
- Long data and images go in `files`, not in the body.

Start from `templates/report.html`.
