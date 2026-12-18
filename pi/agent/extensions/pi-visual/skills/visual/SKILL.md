---
name: visual
description: "Build visual-first explanations with render_ui: explain mechanisms with evidence, choose meaningful pictures, reuse One Dark layouts, and inspect browser feedback. Use for repositories, systems, processes, comparisons, charts and interactive explainers."
---

# Visual answers with render_ui

Make the answer easier to understand, not merely prettier to read. **Overview first, not
overview only.** The first viewport should orient the reader with a picture and a takeaway;
it is the entry point, not a limit on the document. The shell already supplies the H1.

For a broad request such as “explain this repo” or “how does this system work”, default to
a developer-level explanation of the important implementation mechanisms, with evidence.
Do not silently turn it into an “at a glance” poster or wait for the user to ask for detail.
A brief/overview-only request or a genuinely narrow question should still get a short answer.
Use concise wording without shallow coverage; neither word count nor diagram count defines
sufficient depth.

**Put the explanatory work in the visual.** For each central mechanism, let the picture
show how an input becomes an output, what changes, or why an outcome follows. Prose should
interpret it, supply evidence or state a limitation—not contain the mechanism missing
from the picture. This is not a diagram-per-section rule: use text when the claim is
clearer in words, and preserve necessary causal detail.

Melvin reads on a 1280–1600px desktop. Use the width; on a phone, wide figures may scroll
inside labelled regions. Never shrink their labels to fit.

## Workflow

1. **Establish scope, investigate, then name the claims.** Read `references/depth.md` for
   broad explanations. Inspect implementation paths and relevant tests, not just a README
   and directory listing. Decide what the reader must be able to reason about; map the
   important mechanisms to their evidence before drawing. For each figure ask: “After
   seeing this, the reader understands ___.” Do not diagram headings in place of mechanisms.
2. **Storyboard before writing body prose.** For each relationship central to the answer,
   record privately: the reader question → the concrete example and evidence → what in the
   picture shows the answer (a labelled edge, branch, alignment, before/after change, etc.).
   A compact page may need only one sketch. Read `references/design.md` and
   `references/storyboards.md`; choose the form that reveals the relationship, not a template
   for its own sake. If the sketch needs paragraphs to explain what moves or changes, redraw it.
3. **Build the picture first.** Put each main visual in `<figure class="pv-figure">` with a
   `<figcaption>` stating its claim. Give SVGs an accessible name and readable labels.
   Before calling `render_ui`, apply the figures-only check below to the proposed figures.
4. **Render with render_ui.** All data is inline. The tool adds the shared components,
   runs a best-effort browser check, and returns warnings, the first screen, and the whole
   page with its prose hidden ("figures only"). A returned URL is a draft until it passes review.
5. **Inspect, fix, repeat.** Apply the figures-only check to the returned figures-only
   images, which cover below-fold figures; a red "Text-only figure hidden" marker is a
   figure that draws nothing. Fix layout issues and redraw any figure that fails the check, then
   republish. Test meaningful controls separately. Hand over only the final URL. Earlier pages
   stay in the index; publishing does not update them.
6. **Be honest.** A skipped check is not browser verification. State a skipped check or
   remaining limitation in the handoff. Automated checks do not establish factual accuracy,
   full accessibility, or correct behaviour in every interaction state.

## Pick the form

Choose by the local question. SVG, Mermaid and HTML are implementation tools, not visual
concepts: one tool can draw a hierarchy, a timeline and a state machine. Several libraries
can still produce the same monotonous boxes. Do not add libraries or chart types for variety.

| What must become clear? | Form | Starting point |
|---|---|---|
| Components and their connections | Layered diagram with explicit edges | `pv.graph` (`templates/graph.html`) |
| What an option adds or removes | Same-scale before/after or small multiples | `templates/comparison.html` |
| Measurements or category differences | Bars, lines, small charts beside key values | `templates/metrics.html` |
| Ordered work | Flow or a step-through of one picture | `templates/stepper.html` |
| Who calls whom, and in what order | Sequence diagram or swimlanes | Inline SVG or Mermaid sequence |
| Which spans overlap, and what holds up completion? | Trace waterfall with a shared elapsed-time axis | `templates/waterfall.html` |
| Which branch is taken, and why | Decision tree with labelled exits | `pv.graph`, `direction: "down"` |
| Valid states and transitions | State diagram; optional event replay | `pv.graph` with `shape: "pill"` |
| Revisions, time windows or milestones | Timeline with version/event markers | HTML/CSS or inline SVG |
| Options against many criteria | Real HTML table, with words as well as status colour | Shared `.pv-table` |
| File ownership, nesting or destinations | Directory tree or source-to-destination map | Semantic HTML lists or inline SVG |
| A hierarchy, family or lineage | Node-link tree, generations as rows | `pv.graph` with `rank` |
| How an artifact carries information | Annotated specimen: UI, code, record or message | HTML or inline SVG with callouts |
| What may cross a boundary | Trust zones and permitted crossings, or a permission matrix | `pv.graph` with `groups`, or HTML |
| Exploring a network's cross-links | Layered map with selection; force graph for peer networks | `pv.graph` with `explore`, or `references/networks.md` |
| A mechanism understood by adjusting input | Sliders feeding one model and its drawing | Plain JS + SVG/canvas |
| Algorithm behaviour | Step-through with visible state changes | Plain JS + SVG |
| Spatial relationships where depth matters | Orbitable scene with a reset and text fallback | Three.js |

Prefer the lightest useful rendering technology, not the lightest explanation. For any
node-link picture, start with `pv.graph` (`references/graph.md`): you supply nodes, edges and
zones and it does the layout, so drawing a relationship costs no more than writing it.
Use the SVG templates for bounded diagrams where position carries meaning (scales,
timelines, annotated specimens). Mermaid is fine for automatically laid-out hierarchies,
flows or sequences; use the tested configuration in `references/libraries.md`. A force
graph is not a substitute for an organised architecture diagram. A chart is not needed
when a small HTML table explains the comparison better.

## Compose the document

- Keep typography, colours, labels and interaction conventions consistent. Vary the
  representation when the information changes, not the theme of each chapter.
- When explaining a process, carry one concrete example through the relevant views so
  the reader can connect input, decisions and result. Introduce a different example only
  when it exposes a useful contrast; do not force a process trace onto every subject.
- Audit text-heavy sections using `references/design.md`: visualise the relationship,
  shorten repetition, or keep prose for a stated explanatory reason. Moving paragraphs
  into boxes does not make them visual; shrinking text or hiding detail does not fix them.
- Ask what new understanding each section adds. Merge or cut a second explanation of
  an already-visible relationship unless it reveals a distinct mechanism, consequence or
  necessary implementation detail. Preserve causal coverage, not repeated headings.
- For comparisons, show what drives the difference, not only paired lists of attributes.
  Read the comparison guidance in `references/design.md`; use a table as the main visual
  only when aligned criteria actually answer the central question.
- Do not default to “pipeline + wide table” for every section. Use a pipeline only when
  order is the claim, and a table only when aligned criteria help the reader compare.
- Review consecutive figures in the outline and the rendered full page. If three use
  the same composition, ask whether their information really has the same structure.
  If not, change the representation, merge repetition, or use concise prose instead.
- This is a review trigger, not a diversity quota. Repeat the same geometry for comparable
  cases, before/after, or successive views of one mechanism. Never invent data, interactions
  or decorative charts to reach a target number of visual types.
- A different box count, orientation or accent colour is not a different visual concept.
  Each change of form should make the section's claim easier to grasp.

## Draw meaning

- One claim per figure, not one claim per document. Draw the request through a cache,
  not just a box named “Cache”. Explain important branches and consequences, not just labels.
- Name the relationship each main figure makes visible: inputs combining, a condition
  changing an outcome, state surviving a transition, or alternatives differing on a shared
  basis. If it only names participants, improve it or remove it; an orientation map may
  name components, but must show meaningful connections. Do not print this private review
  as another explanation section.
- Give important arrows short action labels: `reads`, `retries`, `writes key`.
- Encode state through shape, line style, position or words as well as colour.
- Compare the same geometry at the same scale; highlight only the changed parts.
- Put measurements where they belong: latency on a time span, a share in a stack,
  a before/after value beside bars. Do not invent numbers to fill a layout.
- Use a connected overview before details. For a large system, group the meaningful
  layers; don't flatten every detail into an unreadable web.
- Use prose, code excerpts and annotated records where diagrams alone cannot explain the
  mechanism. Short labels must not become the entire explanation. Put essential detail in
  the main reading path; optional raw listings can go in expandable sections.
- Every sentence should contribute a claim, evidence, a caveat or reading guidance.
  Cut repetition, not the causal steps or evidence the reader needs. A table transcribed
  from a skill file is not automatically a visual explanation.

## Shared components

New pages already include the styles in `references/design.md`. Do not copy the base
CSS or add another page-wide max-width wrapper. Keep page-specific CSS scoped.

- Intro: `.pv-lead`; optional category label: `.pv-eyebrow`.
- Figure: `.pv-figure` and caption; scroll region: `.pv-scroll` with `tabindex="0"`,
  `role="region"` and an `aria-label` that explains horizontal scrolling.
- SVG: `.pv-diagram`, `.pv-node`, `.pv-edge`, `.pv-label`, `.pv-note`,
  `.pv-edge-label`, `.pv-boundary`; `.is-key` for the focal node/path, `.is-async`
  for a dashed path. Put `data-pv-node` on a group containing one box and its labels
  so the browser check can flag text outside that box.
- Two equal columns: `.pv-columns`; visual plus 320px details: `.split`.
- Metrics: `.pv-kpis`, `.pv-kpi`, `.pv-bar-row`; flags: `.pv-chip.ok|warn|risk`.
- Controls: `.pv-controls`; sources and operational caveats: `.pv-sources`.
- Node-link diagrams from data: `pv.graph(target, spec)`, see `references/graph.md`.

Use the existing tokens: `--bg`, `--panel`, `--fg`, `--strong`, `--soft`, `--line`,
`--muted`, `--blue`, `--green`, `--yellow`, `--red`, `--purple`, `--cyan`, `--orange`.
`--pv-accent` defaults to cyan and may use another existing colour token.
Use `--soft` for secondary text and meaningful diagram edges. `--muted` is decoration,
not readable text; `--line` is for subtle borders, not essential connectors.

## Code and interaction contract

- Body markup only: no `<html>`, `<head>` or `<body>`. Inline all data; the page cannot
  fetch external application data. Script libraries may load only from jsDelivr,
  cdnjs or unpkg. See `references/libraries.md` for exact imports.
- Write readable, indented scripts, never minified. Do not add themes, font pickers,
  decorative animation, or external fonts just to make the page seem designed.
- Native controls provide the keyboard path. Visible focus indicators are built in.
  Anything shown on hover must also be available through click or keyboard.
- An interaction earns its place by changing what the reader understands. A stepper
  changes the picture and caption together, opens on the overview, and never autoplays.
- One pure model should feed a live diagram and its numbers; disclose simplifications.
  Under reduced motion, keep the final state readable. Without JS, retain a useful picture.
- SVG labels should be at least 14 drawing units and render at least 12px. Wrap with
  `<tspan>` when needed, not clipping or ellipsis. Set `--pv-min-width` on wide SVGs
  to preserve that size; the outer region owns overflow. IDs must be unique per page.
- Tables use readable column widths and a `.pv-scroll` region on narrow screens.
  Never reduce body text to squeeze in more columns.
- Link authoritative sources for technical claims and caveats. Mark made-up examples
  and simplified diagrams clearly; do not present them as observed execution traces.

## Before delivery

**Required figures-only check.** Ignore surrounding prose, keeping labels, legends,
figure captions and annotated examples. For each central relationship in the storyboard,
answer the reader question and point to the visible evidence for the answer. A caption can
state the takeaway; a caption that supplies the entire missing mechanism is not a pass.
If the answer depends on prose cards, numbered narration, or a box-and-arrow diagram that
only labels participants, redraw the figure before handing over the page. HTML, SVG and
other formats all qualify when their visual structure shows the relationship. Passing
browser checks or adding more figures does not satisfy this gate.

- Does the first screen orient the reader, with the important mechanisms explained after it?
- For a broad request, can the reader trace a concrete end-to-end path, locate its owners
  and state, and explain an important branch or failure? A four-box overview plus setup
  commands does not pass this check. Use the coverage checks in `references/depth.md`.
- Did you audit text-heavy stretches and repeated explanations across the full page,
  not only the first viewport? Can you name the distinct understanding each section adds?
  See `references/design.md` for visualise/shorten/keep and comparison checks.
- Are labels complete, paths visible, and the one important element obvious?
- Did you inspect returned screenshots and resolve check warnings, or disclose a skip?
  Do the figures-only images alone answer the question, with no text-only markers?
- Did you inspect lower figures and exercise the controls that carry the explanation?
- Does the full-page sequence fit each section's information shape, rather than repeating
  one template? Is repetition justified by comparison or continuity?
- Are the facts and implied flows supported? Are uncertainties labelled?

After render_ui, return the final URL and at most two short lines. This limits only the chat
handoff, not the HTML explanation. Do not repeat the page in prose. Answer a follow-up question on a new page rather than editing an earlier answer.

## Regression prompts

When changing this skill or its shared components, reuse the bundled templates as
rendering fixtures and try the same questions before/after: explain a cache miss, compare
a direct call with a queue, show measured before/after results, step through a state
change, and identify the span that gates a response despite parallel work. Also use the
multi-section repository walkthrough in `references/storyboards.md` to review document-level
composition. Browser checks catch rendering defects, not whether
the agent chose the right visual concept. Keep facts fixed; correctness must not regress
for visual polish. Also test the underspecified broad requests and explicit brief controls
and cross-topic composition regressions in `references/depth.md`; the detailed storyboard
prompt alone does not test default depth or whether the approach generalises.
Browser/loader checks cannot establish that an ordinary request receives a useful explanation.
