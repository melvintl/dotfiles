# Composition, not decoration

Choose scope and evidence before composition. For broad explanations, use `depth.md`:
the overview introduces the mechanisms, not replaces them. Keep the existing One Dark
shell, fonts and width. Clear visual hierarchy is not a reason to omit implementation detail.

| Question | Composition | Focal element |
|---|---|---|
| How does this system work? | Wide diagram, short caption, details beside or below | The important path |
| What changes? | Two same-scale diagrams, then the trade-offs | Added/removed nodes and edges |
| What do the numbers mean? | Aligned values and small charts, then caveats | One meaningful change |
| Why does this happen? | One annotated mechanism, optionally stepped | The cause and its effect |

## Document composition

For a multi-section page, plan the whole reading experience before drawing the first
section. First map the necessary coverage using `depth.md`; do not start with an arbitrary
short page shape. Then sketch a private outline with four fields per section:

- **Claim:** what the reader should understand, not just the section title.
- **Information shape:** relationships, nesting, time, branching, state, evidence,
  measurement, comparison, or permissions.
- **Representation:** the visual form that exposes that shape with the least effort.
- **Evidence:** the implementation, worked example or authoritative source behind the claim.

A repository walkthrough may need an architecture map, a directory tree, an annotated
record, a decision tree and a version timeline. It does not become coherent by drawing
all five as four boxes in a row. Read `storyboards.md` for a worked outline and a
regression prompt. Use only the sections and forms that the actual evidence supports.

Maintain one visual identity across the page: shared type, spacing, accent and symbols.
Change the visual grammar when the local question changes. Alternate overview and
close-up, wide and compact, picture and short explanation as the content warrants.
Do not force a figure into every section if prose, annotated code or a record is clearer.
Concise labels are not a replacement for explaining decisions, causal steps and limits.

Before delivery, skim the whole rendered page, not only its first viewport. A full-page
capture or a sequence of section captures can reveal repetition the browser check misses.
Three consecutive figures with the same composition trigger a question: is the same
structure being compared, or is the template choosing the explanation? Keep useful
repetition; replace accidental repetition. No fixed number of visual types is required.
Changing libraries, colours or box orientation alone does not solve this problem.

## Turn prose into visual reasoning

Before drawing another component box, identify the relationship the prose is explaining:

| If the prose explains… | Expose it with… | What must be visible |
|---|---|---|
| Ordered work across participants | Sequence or swimlanes | Who acts, what is passed, and what returns |
| Conditions that change the result | Labelled branches | The condition and each consequential outcome |
| Information being transformed | Before/after artifact or visible state changes | The input, changed parts and resulting output |
| Ownership or persistence | Containment and read/write map | Where state lives and who reads or changes it |
| Overlapping work or waiting | Timeline or aligned lanes | What overlaps, what waits and what can proceed |
| Meaning carried by fields | Directly annotated specimen | Each important field beside its interpretation |

These are transformations, not mandatory sections or a menu to exhaust. Use a timeline
only when time or overlap matters; a comparison may need aligned alternatives rather than
an end-to-end trace. Keep illustrative timings and data clearly distinct from measurements.

### Make comparisons explain the difference

Start with the reader's choice or question: what differs, what causes that difference,
and under which assumptions could the conclusion change? Compare alternatives on the
same basis, with matching units, scope and time horizon where relevant. Draw the decisive
relationship rather than giving each alternative a column of sentences.

Useful approaches include money or resource flows split by destination, before/after
artifacts with changed parts aligned, or small multiples showing how one condition changes
the result. For example, distinguish recurring costs from one-off costs and retained value,
or show what stays fixed versus changes across a short and long horizon. These are examples,
not required financial diagrams or a template for every comparison.

Use quantitative charts only when their inputs and model are defensible. Disclose a
hypothetical scenario's assumptions; do not invent market figures, effect sizes, a break-even
point or relative arrow widths to make a comparison look visual. Without suitable numbers,
qualitative flows, labelled conditions or aligned artifacts can expose the relationship
without implying measured magnitudes.

A table is useful for supporting criteria, or as the main visual when row/column alignment
is itself the answer. It is not sufficient merely because paragraphs have been split into
cells. Ask whether the reader can see the decisive trade-off without reading every sentence.

### Audit each section's contribution

In the private outline and full-page review, name what the reader learns here that was
not already explained. An overview can orient before a close-up; repeated geometry can
make a comparison easier. Keep those uses. But a diagram, a numbered paraphrase, an acronym
tour and a final recipe can all repeat the same mechanism without adding understanding.

Merge duplicate claims into the strongest representation. Keep code beside the affected
state when it explains how that state changes; attach terminology to the part it names.
Retain a separate section when it exposes a different guarantee, failure, assumption or
implementation detail. Keep essential caveats and evidence in the main reading path.
This is not a blanket shortening rule or permission to hide depth in collapsed panels.

For each main figure, privately complete: “The visible relationship is ___.” Look for
inputs converging into an output, a condition selecting an outcome, a state difference,
or a shared basis for comparison. If the answer is only “these components exist”, improve
the figure or remove it unless it is a useful connected orientation map. A new box count,
title or colour does not establish a new relationship.

### Audit text-heavy sections

Inspect the full page, including below-fold sections. For each stretch where paragraphs
carry the explanation, choose one of these actions:

- **Visualise:** when understanding depends on order, change, branching, containment or
  comparison, put that relationship into the picture. Keep necessary interpretation nearby.
- **Shorten:** remove prose that repeats labels or captions without adding reasoning.
- **Keep:** retain text when qualifications, definitions, evidence or an argument are
  clearer in words. A complex caveat need not become a diagram.

Apply the skill's **figures-only check** before rendering and again on the rendered draft.
Ignore surrounding prose; keep labels, captions, legends and annotated specimens. For each
central claim, name the visible evidence: a labelled split that selects the outcome, a field
that changes between states, an alignment that exposes a difference, and so on. If you can
only cite a sentence that narrates the relationship, draw the missing relationship instead
of adding a summary box. This check is not an accessibility test or a requirement to
eliminate prose; retain text alternatives and essential detail.

Do not satisfy this review with a diagram quota, a text-to-image ratio, smaller type,
paragraphs inside cards, or mandatory animation. A picture earns space by reducing the
reasoning the reader must reconstruct, not by occupying more of the page.

## Hierarchy

- One dominant element, one or two supporting ones. If everything has a bright border,
  nothing is important.
- Keep most of the page neutral. Use one accent for the current focus; reserve red,
  yellow and green for meaningful status. A second category colour needs a reason.
- Use empty space before dividers, and dividers before frames. No card inside a card.
- Related labels sit close to their figures. Separate sections with more space than
  their internal elements. Use the shell's 8 / 16 / 24 / 40px spacing steps.
- Headings communicate the result: “Cache hits skip storage”, not “Architecture”.
- Use the full figure width. Keep paragraphs to a readable measure; the page itself
  must not be squeezed into another narrow wrapper.
- Use the domain's conventions when they help: timelines for time, swimlanes for
  participants, dashed frames for trust boundaries. Avoid decorative icons.

## SVG recipe

Reuse a template only when its visual concept matches the section. Otherwise compose the
right form from the shared primitives; do not force a tree, specimen or timeline into the
system template. For box-and-arrow diagrams, use short labels and a grid, with at least
40 drawing units between boxes. Draw edges first, nodes second,
labels last. Keep lines out of text; move the route rather than hiding the connector.

- Each SVG has a viewBox, role="img" and aria-label or title.
- Each node group uses data-pv-node and contains one shape plus its labels.
- Use explicit arrowheads with a stroke/fill token. Give marker IDs a page-specific prefix.
- Two label levels: .pv-label for the name, .pv-note for a short qualifier.
- .pv-edge-label has a background halo, but route it clear of other labels.
- A wide diagram sets --pv-min-width high enough to keep labels readable. For example,
  a 1000-unit viewBox with 14-unit labels needs about 860px minimum width.
- Do not rely on the browser to wrap SVG text. Add tspan lines and leave enough height.
- .pv-columns preserves equal scales for before/after; it stacks below 1000px.
- If ordinary boxes require many hand-tuned routes, use Mermaid with htmlLabels:false
  and inspect the result. Do not turn a large graph into a fragile pile of coordinates.

## Numbers and tables

Bars start at zero. Before/after pairs share a scale. State units and time windows.
Use tabular numbers and right-align numeric table cells with .num. Native meter elements
work for small, nonnegative comparisons; use Chart.js for axes, trends or multiple series.

Keep tables for genuine row/column comparisons. Replace a wall of explanatory sentences
with a diagram when the relationships are the point. Status chips include words, not
colour alone.

## Interaction

Start with the complete picture. Add a stepper only if a sequence or state change becomes
clearer by controlling time. Keep controls adjacent to their figure, with a live caption.
Use one to three meaningful controls, not an interface for its own sake.

Test every meaningful state, including first/last step and reset. Browser-check screenshots
show only the initial viewport; they do not prove that all controls work or lower figures fit.
The automatic check is deliberately conservative and may need human judgement on warnings.
