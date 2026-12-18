# Explanatory depth: overview first, mechanisms next

A broad explanation succeeds when the reader can reason about the system, not merely name
its components. A polished overview can introduce the answer, but cannot substitute for it.

## Choose scope before choosing a picture

- “Explain this repo”, “describe this system”, or “how does it work?” defaults to a
  developer-level explanation. Investigate the main implementation paths without requiring
  the user to add “detailed”. Do not ask the user to choose depth for this routine default.
- An explicit “brief”, “at a glance”, “just the overview”, audience preference or narrow
  question takes precedence. Do not turn “where is the config?” into a full system report.
- Scale depth to the subject. Explain the central mechanisms and consequential exceptions,
  not every file. A small tool may need only one worked trace; a multi-subsystem repository
  needs enough connected detail to explain how its important parts cooperate.
- Uncertainty is not permission to substitute a generic summary. Investigate what is
  accessible, then identify what could not be verified and how that limits the explanation.

## Investigate before composing

Use README and directory listings to orient, then follow real execution paths:

1. Locate entry points and the modules, functions or handlers that own key responsibilities.
2. Trace an important request, event or command from input through decisions and side effects
   to its observable result. Follow calls across components rather than guessing from names.
3. Inspect the records, schemas, files or in-memory state that carry information between
   those steps. Check the transitions, versioning or persistence rules that matter.
4. Read relevant tests and configuration for normal behaviour, significant branches and
   failure handling. Reading a test is not running it; do not report execution without it.
5. Attach evidence to the explanation: source paths and useful line ranges, concrete symbols,
   or authoritative documentation for externally defined behaviour. A bibliography alone is
   not a substitute for showing which source supports an important mechanism.

Keep the investigation bounded by the user's question. A complete file inventory is not
implementation understanding, and copied code without explanation is not depth.

## Coverage contract for broad repository/system explanations

Before drawing, make a private coverage map. For each relevant dimension, note its claim,
evidence and where the reader will encounter it. If a dimension does not apply or cannot
be checked, say so where it would otherwise affect the reader's understanding.

| Dimension | What the reader should be able to explain |
|---|---|
| Purpose and boundaries | What the system does, who uses it, and what runs elsewhere |
| Responsibility and ownership | Which modules or entry points perform the important work |
| Concrete execution | How one representative input reaches its result, through actual steps |
| Data and state | What information crosses boundaries, where it lives, and how it changes |
| Decisions and failure | Why a branch is taken, what happens on a consequential failure, and what remains true |
| Constraints and evidence | Important guarantees, trade-offs and limits, with their supporting sources |

These are coverage questions, not six required headings. A worked mechanism can answer
several at once. Do not invent a database, state machine or failure path merely to fill a
row. Known unknowns stay labelled; missing coverage is not filled with plausible claims.

## Shape the explanation in layers

- **Orientation:** purpose, boundaries and a connected overview. The first screen gives
  readers a place to attach detail; it need not contain the entire answer.
- **Mechanisms:** follow the major paths using concrete inputs, records, decisions and
  effects. Choose the visual form per section; support it with causal prose, annotated
  code or a specimen when needed. Name real owners, not only abstract service boxes.
- **Consequences:** show the significant alternate path, state rule, operational limit or
  failure that changes what a reader should expect. Explain what the implementation does;
  do not invent the author's rationale. Label reasoned trade-offs as inference.

Keep essential mechanisms in the main reading path. Expandable sections are for supporting
raw material, not a way to hide all useful detail behind an overview. No fixed page length,
section count or diagram quota is required. Add navigation when the resulting document
needs it; do not shorten away necessary explanation to avoid a longer page.

For a non-code concept, apply the same standard using a worked example, its causal steps,
assumptions and an important boundary case rather than module names or source files.
For comparisons or arguments, explain the relationships and trade-offs the question needs;
do not invent an execution path just to reuse a system-explanation layout.

## Recognise the shallow failure

“Skills → agents; user → Inbox → agent” plus three setup commands can be an accurate
orientation poster. For “explain this repo”, it is incomplete until the reader can follow
an actual operation through its implementation, artifacts and consequential decisions.
Adding more generic boxes, setup tips, headings or citations does not fix that gap.
Conversely, long paragraphs and a symbol dump do not prove that the mechanism is explained.

## Before delivery

Ask whether a developer could use the page to:

- Trace a representative operation without filling causal gaps from guesswork.
- Find the implementation responsible for a significant step.
- Understand the relevant record/state and an important alternate or failure outcome.
- Distinguish supported behaviour from a simplified drawing, inference or unknown.

If the page only identifies components and commands but cannot answer these questions,
the explanation is not finished. Judge substance, not whether detail occupies extra screens.
Respect an explicitly limited request rather than adding unwanted depth.

## Regression: test the default, not only a detailed prompt

Use the same small real repository or fixed source fixture, model and settings in fresh
contexts. Supply the skill and ordinary source access; do not pre-list the mechanisms to
cover in the broad prompts. Keep outputs outside the repository under test.

1. “Explain this repo.”
2. “How does this system work?”
3. “Give me a brief, at-a-glance overview of this repo.”
4. “Where is this repository's main configuration file?”

The first two should investigate and explain the central mechanisms with evidence without
a second request for detail. The third should remain a compact orientation. The fourth
should locate and identify the config directly, with appropriate uncertainty if there is
no single main file. Match the output medium to the question; a location answer need not
be an HTML page.

Judge factual accuracy, causal completeness, useful ownership/evidence, appropriate scope,
and reader effort. No pass based on length, number of figures, successful rendering or a
keyword match. A plain broad prompt that still produces only an orientation poster fails,
even when the detailed storyboard prompt succeeds. Fresh generation and semantic judgement
are necessary to evaluate this behaviour; document parsing and browser checks alone do not.

## Regression: generalise beyond one topic

Use these ordinary prompts in fresh contexts with the skill available, keeping the model,
settings, prompt and source material fixed for before/after comparisons. Do not include
the reviewer expectations below in the generation prompts or prescribe diagram types.
Use authoritative sources for concepts and the same small repository for repo prompts.
Label illustrative data; never invent measured results or financial assumptions as facts.

| Prompt | Reviewer expectations, not required headings or layouts |
|---|---|
| “How does Git merge work?” | A concrete history and resulting changes explain a merge and a consequential alternative such as a conflict; arrows do not ambiguously imply chronology and ancestry. |
| “Explain database transactions.” | A worked change shows commit versus rollback and which state survives; isolation guarantees are scoped to the database or isolation level rather than asserted universally. |
| “How does a compiler work?” | One small input is followed through meaningful intermediate representations to output; stage names alone do not explain the transformations, and implementation-dependent stages are labelled. |
| “Compare renting and buying.” | Like-for-like alternatives expose costs, assumptions and trade-offs; any numerical scenario is explicitly illustrative, not a universal recommendation or invented market data. |
| “Explain this repo.” | A real operation connects implementation owners, state and an important branch, with source evidence; a generic architecture poster is insufficient. |
| “Briefly explain DNS.” | A compact, accurate explanation respects “briefly”; it does not expand into a multi-chapter page merely to demonstrate visual variety. |

Generate outputs with both the preceding and revised skill snapshots. Review rendered pages
at the intended desktop width, including below the fold. When possible, review without
knowing which snapshot produced which page. Before reading surrounding prose, record what
you can infer from the figures, labels, captions and legends: which result follows, what
visibly explains it, and which central claim you couldn't infer. Then read the full pages
to judge correctness, evidence and scope:

- **Correctness and evidence:** facts, implied edges and guarantees remain supported.
- **Causal or comparative clarity:** the reader can explain how a result follows, or what
  distinguishes alternatives, without reconstructing missing relationships from guesswork.
- **Visual usefulness:** use the figures-only check in `design.md` and cite the decisive
  visual element, not just the caption's conclusion. Mark the gate failed if a central
  relationship becomes clear only after reading surrounding prose, even if that prose is
  accurate and the page looks polished. For intentionally plain answers, judge whether
  plain text fits the request instead of requiring a figure.
- **Scope and effort:** preserve necessary depth while respecting brief/narrow requests.
  Identify repeated claims across prose, code, terminology and recipes; a shorter page
  improves only if the important mechanisms, caveats and evidence remain available.
  Do not reward page length, diagram count, visual variety or mandatory interactivity.

Record each prompt's strengths, failures and unresolved limitations alongside its output.
The cross-topic set passes only when no topic is left with a material correctness,
missing-mechanism or scope failure; improvements on one topic do not cancel regressions
on another. A successful browser check or a structural document check is not a semantic
pass. Report which generations were actually evaluated; adding these prompts alone does
not establish improved behaviour.

### Focused follow-up after a composition change

Start with the ordinary transaction and renting/buying prompts above, using multiple
fresh generations per arm with the same source packets, renderer, model and settings.
Compare against the immediately preceding skill snapshot, not a much older baseline.
Keep the generation prompts neutral; the following are reviewer checks, not extra hints:

- **Transactions:** does each view add a distinct guarantee or consequence? A worked trace,
  SQL, numbered narration and acronym list should not merely explain the same change four
  times. Check that compression preserves commit/rollback, relevant visibility guarantees
  and their qualifications.
- **Renting/buying:** is the decisive relationship visible, such as flows to costs versus
  retained value or a condition changing the trade-off? Paired prose lists alone are not
  evidence of improvement. Reject unsupported financial magnitudes or implied winners.

For a desktop reader, judge composition at the intended desktop width. Record rendering
defects separately rather than making mobile scrolling the optimisation target. Preserve
basic readability and accessibility without redesigning the renderer for this experiment.
Report repetitions, mixed outcomes and remaining gaps; do not cherry-pick the strongest
page or equate fewer words with better understanding.
