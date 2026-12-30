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
