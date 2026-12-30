# Dashboards (kind: "dashboard")

Numbers and their state at a glance. The shell is dense and full width (up to 1680px),
with a compact title; `.pv-kpi` tiles and `.pv-figure` render as panels.

- First row: `.pv-kpis` with three to six `.pv-kpi` tiles. Each has a label, the
  `.value` (unit in `<small>`), and a `.pv-delta` saying how it moved.
- State is never colour alone. Set `data-state="good|bad|warn"` on the tile (edge colour)
  and say it in the delta: `class="pv-delta down good"` prints an arrow, and the text
  carries the words ("60% faster than 100 ms"). `up`/`down` is direction, `good`/`bad`/
  `warn` is judgement; lower latency is `down good`.
- Trends and comparisons: `pv.chart` in a `<figure class="pv-figure">` with a caption
  that names the time window. Lines are labelled at their end, bars carry values; do
  not add a legend for a single series. Mark a target or threshold with `marks`.
- Layout: `.pv-grid` is a 12-column grid; children take `.span-3`, `.span-4`, `.span-6`
  or `.span-8` (full width below 1000px). Group with `<h2>` section labels.
- Tables: `.pv-table`, numeric cells `class="num"`, most important column first.
- Say when the data is from: a time window and "as of" in the lead or a caption. A
  dashboard page is a snapshot; it does not refresh itself.
- Data comes from `files` (`pv.csv`, `pv.json`), so the numbers on the page are the
  numbers in the file, not retyped.

`pv.chart` in brief (all options in `components.md`):

```html
<figure class="pv-figure" id="latency"><figcaption>p95 by day, last 7 days.</figcaption></figure>
<script>
pv.chart("#latency", {
  type: "line",                       // "line" | "bar" | "hbar"
  label: "p95 latency fell after Wednesday",
  x: ["Mon", "Tue", "Wed", "Thu"],
  series: [{ name: "p95", values: [101, 98, 96, 52] }],
  y: { label: "milliseconds", min: 0, unit: " ms" },
  marks: [{ y: 60, label: "budget 60 ms" }],
});
</script>
```

Start from `templates/metrics.html`.
