# Maintaining pi-visual

For whoever changes the extension or the skill. The page-writing model is never told to
read this file.

## Tests

`node pi/agent/extensions/pi-visual/smoke.ts [core] [server] [check] [index]` runs
everything in throwaway directories on free ports. `check` needs Chrome (set
`PI_VISUAL_BROWSER` if it is not found); CI runs all four with `PI_VISUAL_CHECK=1`.

- `tests/core.test.ts`: storage, versions, edits, files, notes, index, concurrent publishers, token contrast.
- `tests/server.test.ts`: routes, sandbox and Host/Origin rules, events, port sharing, the detached server.
- `tests/check.test.ts`: every template and fixture through the real pipeline; what the check must catch and must not report.
- `tests/index.test.ts`: the six tools and `/visuals` through a stub pi API.
- `tests/fixtures/`: page bodies from the first review. `agent/e*` are checker cases, `agent/p*` and `output/*` are whole pages.

When a template or shared component changes, look at the result, not only at the test:
render it and read the images (`_pv/<id>/captures/` beside the page).

## Changing the skill: what the tests cannot tell you

Browser checks catch rendering defects, not whether the agent chose the right visual
concept or explained enough. When changing the skill's guidance, try the same questions
before and after, keeping the facts fixed: explain a cache miss, compare a direct call
with a queue, show measured before/after results, step through a state change, and
identify the span that gates a response despite parallel work. Correctness must not
regress for polish.

## Default depth: test the default, not only a detailed prompt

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

## Generalise beyond one topic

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

## Repository walkthrough prompt

Use this fixed, self-contained prompt when evaluating changes to composition guidance:

> Explain a small collaboration repository to a developer. A repo contains skills under
> skills/<name>/SKILL.md. Installation links eligible skill directories into Claude and Pi
> skill folders; one skill is Pi-only. A browser overlay records a pin with a selector,
> source file and line, note, and an optional screenshot. A local server stores the batch
> under feedback/F1/ with batch.json and separate status.json. Storage happens before
> delivery. Delivery checks whether it is enabled and a checkout and recipient are known;
> otherwise the batch remains on disk and the user can copy its reference. An agent reads
> the batch and records a per-pin reply. Plans live under plans/P1/ with versioned markdown
> and decisions: changes requested leads to a revision, and approval applies only to the
> reviewed version. Browser pages refresh their views by polling. Feedback creation is
> permitted from allowed local app origins; plan decisions are reserved for the Inbox's
> own pages. Show how the parts fit, how a pin carries evidence, how delivery branches,
> how plan approval follows versions, and where artifacts live. Treat these as supplied
> example facts, not claims about a checked-out implementation.

Judge the output against the supplied facts and the reader's effort:

- The overview orients the reader before the implementation detail; it is not the whole answer.
- The reader can trace a concrete operation, understand its state and significant branches,
  and find the responsible code when source access is available.
- Each section uses a form appropriate to its local claim.
- Pipelines represent order, not files, permissions or arbitrary headings.
- Repeated compositions have a clear comparative or continuity purpose.
- Colours, terminology and symbols remain consistent across different forms.
- No facts, metrics or interactions were invented to make the page more varied.
- The result is easier to understand, not merely more visually diverse.

The bundled HTML templates remain rendering fixtures. They do not by themselves test
whether an agent can compose a varied, accurate long document. The prompt above needs a
fresh generation and human or model judgement; passing browser checks is not that evidence.
Also use the bare broad prompts and explicit brief/narrow controls in `depth.md`. This
prompt supplies a detailed coverage list, so success here alone does not show that an
ordinary “explain this repo” request gets enough depth.
