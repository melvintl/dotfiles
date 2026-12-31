# Explainer pages (kind: "explainer")

An explainer answers "how does this work?" or "how do these differ?" with pictures. The
check holds it to that: a page with no drawing, a figure that is only text in boxes, or
a section with more than 150 words of prose outside its figures is reported. If the
answer is really a report to be read, publish it as `kind: "document"` instead.

**Overview first, not overview only.** The first screen orients with one picture and a
takeaway; the mechanisms follow below it. For a broad request ("explain this repo") read
`depth.md` first: the default is a developer-level explanation with evidence, not a poster.

**Put the explanatory work in the picture.** For each central mechanism the figure shows
how an input becomes an output, what changes, or why an outcome follows. Prose interprets
it, gives evidence or states a limit. This is not a diagram-per-section rule: use text
where a claim is clearer in words.

## Steps

1. **Investigate, then name the claims.** Read implementation and tests, not only a
   README. For each figure finish the sentence "after seeing this, the reader understands ___".
2. **Sketch before prose.** Reader question → concrete example and evidence → what in the
   picture shows the answer (a labelled edge, a branch, an alignment, a before/after).
   If the sketch needs paragraphs to say what moves, redraw it. `storyboards.md` has
   worked examples for multi-section pages.
3. **Build the picture first.** Each main visual is a `<figure class="pv-figure">` with a
   `<figcaption>` that states its claim. SVGs need an accessible name and labels of at
   least 12px on screen.
4. **Publish, then apply the figures-only check** to the images that come back.

## Pick the form

Choose by what must become clear, not by tool. Do not add chart types for variety.

| What must become clear? | Form | Start from |
|---|---|---|
| Components and their connections | Layered diagram with labelled edges | `pv.graph` (`templates/graph.html`) |
| What an option adds or removes | Same-scale before/after, small multiples | `templates/comparison.html` |
| Measurements, trends, category differences | Line or bar chart beside the key values | `pv.chart` (`templates/chart.html`, `metrics.html`) |
| Ordered work | Flow, or a step-through of one picture | `templates/stepper.html` |
| Who calls whom, in what order | Sequence diagram or swimlanes | Mermaid sequence (`libraries.md`) or inline SVG |
| Which spans overlap, what gates completion | Waterfall on a shared time axis | `templates/waterfall.html` |
| Which branch is taken and why | Decision tree with labelled exits | `pv.graph`, `direction: "down"` |
| Valid states and transitions | State diagram | `pv.graph` with `shape: "pill"` |
| Options against many criteria | A real table, words as well as colour | `.pv-table` |
| A hierarchy or lineage | Node-link tree | `pv.graph` with `rank` |
| How an artifact carries information | Annotated specimen: UI, code, record, message | HTML or inline SVG with callouts |
| What may cross a boundary | Zones and permitted crossings | `pv.graph` with `groups` |
| Cross-links in a network | Layered map with selection | `pv.graph` with `explore`; peers: `networks.md` |
| A mechanism understood by adjusting input | Controls feeding one model and its drawing | Plain JS + SVG (`templates/tool.html` for the controls and state, with your own drawing) |

For any node-link picture start with `pv.graph`: you give nodes, edges and zones, it does
the layout. Hand-placed SVG is for pictures where position carries meaning (scales,
timelines, specimens). A chart is not needed when a small table explains the comparison.

## Compose

- Carry one concrete example through the views of a process, so input, decisions and
  result connect.
- One claim per figure. Draw the request going through the cache, not a box named "Cache".
- Label important arrows with the action: `reads`, `retries`, `writes key`.
- Compare the same geometry at the same scale and highlight only what changed. For a
  comparison, show what drives the difference, not two lists of attributes.
- Put measurements where they belong: latency on a span, a share in a stack. Never invent
  numbers to fill a layout; mark illustrative values.
- If three consecutive figures share one composition, ask whether their information has
  the same shape. Repeat a geometry for comparable cases; never vary it for variety.
- Moving paragraphs into boxes does not make them visual. Cut repetition, not causal steps.
- Headings state the result ("Cache hits skip storage"), not the topic ("Architecture").
- Link sources for technical claims. `design.md` has more on hierarchy and text-heavy sections.

## The figures-only check

The result includes "figures only" images: the page with every paragraph, list and card
outside the figures hidden. Looking only at those, for each central relationship answer
the reader's question and point to what shows the answer. A caption may state the
takeaway; a caption that carries the whole mechanism is a fail. A red "Text-only figure
hidden" marker is a figure that draws nothing. If the answer depends on prose cards or a
diagram that only names participants, redraw before handing over. Passing the automatic
checks does not pass this one.

Also before delivery: can the reader trace one concrete path end to end, find who owns
each step and its state, and explain one important branch or failure?
