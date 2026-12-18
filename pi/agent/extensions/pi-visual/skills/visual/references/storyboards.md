# Match each section to its information

A storyboard is a private visual outline, not another section the reader must wade through.
Use it before building a multi-section page. For broad requests, first establish the
coverage and evidence using `depth.md`; do not assume an overview is enough. Keep one
overall subject and design system; choose the representation separately for each claim. Implementing every figure in inline
SVG is fine. Drawing every kind of information as the same pipeline is not.

## Worked example: inside an agent collaboration repository

The question is “How does this repository connect browser feedback to coding agents?”
This outline illustrates choices, not a mandatory chapter list. The opening map is only
the entry point; subsequent views must explain the mechanisms behind it. Check the real
code before using any paths, routes, state names or guarantees in the finished page.

| Section's claim | Information shape | Representation | What the picture must expose |
|---|---|---|---|
| Browser, server and agent share file-backed artifacts | Components and communication boundaries | One connected architecture overview | Actual participants, storage and optional handoff bridge |
| Installation links one source into agent-specific destinations | Ownership, nesting and mapping | Directory tree with source-to-destination links | What stays in the repo, what each agent sees, and exceptions |
| A UI pin becomes actionable source context | Evidence carried by an artifact | Annotated UI element beside a feedback record | Pin, selector, source location and capture metadata connected by callouts |
| Delivery chooses a recipient or falls back | Conditional branching | Decision tree with explicit failure exits | Preconditions, recipient selection and what survives a failed send |
| Approval belongs to a specific plan version | State plus revision history | State diagram with a small version timeline | Review loop, revision boundary and which version is approved |
| A report joins a change to claims and evidence | Transformation plus traceability | Before/after specimen with an evidence strip | One changed edge or code fragment, its finding and supporting source |
| Files remain authoritative while views refresh | Nesting plus read/write ownership | Filesystem tree with a small polling sequence if needed | Artifact locations, versions and which participant reads or writes them |
| Local pages have different capabilities | Trust and permission boundaries | Trust-zone diagram or capability matrix | Allowed crossings, denied actions and the actual limits of protection |

This is not “eight sections, eight different charts”. Related sections may share a form;
a chapter may need two views when it makes two distinct claims. Conversely, omit a figure
when it would only repeat the prose. Never fabricate a screenshot, JSON schema, state,
metric or code citation to make a proposed form possible. If an illustrative specimen is
needed, label it and distinguish it from an observed artifact.

## Failure example: a process narrated in cards

An ordinary prompt asks, “What does this dotfiles repository do?” One central reader
question is: “What happens to my existing Neovim config when I run setup?” Both sketches
below start from the same facts. The first looks organised but leaves the reasoning in prose:

```text
┌─────────────────────┐  ┌─────────────────────┐  ┌─────────────────────┐
│ 01  Inspect         │  │ 02  Back up         │  │ 03  Link            │
│ Paragraph explains  │  │ Paragraph explains  │  │ Paragraph explains  │
│ what setup checks.  │  │ which paths move.   │  │ when links are made.│
└─────────────────────┘  └─────────────────────┘  └─────────────────────┘
```

Without the paragraphs, every path seems to go through backup, and there's no way to
tell which file stays or moves. Colouring the panels or adding arrows between the three
headings wouldn't fix that. Show the destination's starting state, the selected branch,
and what each action does:

```text
      make setup checks ~/.config/nvim
          ├─ Already links to checkout/nvim ──► keep the existing link
          ├─ Missing ─────────────────────────► create the link
          └─ Other file, directory or link ───► move it to timestamped backup
                                                          │
                                                          ▼
                                                   create the link

      Result: ~/.config/nvim ── points to ──► checkout/nvim
```

The second sketch lets the reader predict what happens to a pre-existing directory
and why a second run leaves the link alone. The final edge shows why the checkout—not the
backup—is what Neovim reads. Prose can cite `link_file` and `backup_path` in
`bin/quick_setup.sh` and explain exceptions rather than restating the tree. An accessible
SVG or structured HTML tree could both work: the visible branch and destination are what
matter, not the format.

## Choosing the concept, not just the renderer

- **Architecture:** placement means component grouping; edges mean communication.
- **Directory tree:** indentation means ownership or containment, not elapsed time.
- **Sequence:** lanes mean participants; vertical position means order or time.
- **Trace waterfall:** every lane shares an elapsed-time axis. Bar position shows when
  a span starts and bar width shows how long it lasts. Use it instead of a sequence
  diagram when overlap or latency is the point. Use trace timestamps on a common clock
  (or normalised offsets); label illustrative timings as such. Draw dependencies only
  when supported by trace evidence or known control flow: overlap is not proof of
  waiting, and parallel durations do not add to wall-clock time. See
  [`waterfall.html`](../templates/waterfall.html).
- **Decision tree:** branching means mutually distinguished outcomes; label conditions.
- **State diagram:** nodes are valid states; edges are events or transitions, not work tasks.
- **Timeline:** position means chronology; version or approval markers stay attached to
  the event they qualify.
- **Annotated specimen:** callouts explain actual fields or visible features of one object.
- **Trust zones:** enclosing regions mean boundaries; arrows mean permitted crossings.
- **Small multiples:** repeated geometry makes the differences between cases visible.
- **Table:** rows share criteria that are worth scanning and comparing.

SVG, HTML and Mermaid can express several of these concepts. Selecting a different
library does not guarantee a different or better explanation.

## Repetition audit

Read the visual outline, then skim the full rendered page or section captures.

1. Identify runs of the same composition, especially “horizontal boxes, then wide table”.
2. Ask why each run repeats. Repetition is useful for before/after, comparable scenarios,
   or following one mechanism through several states.
3. If the claims have different information shapes, redraw them in the appropriate form,
   combine redundant sections, or replace low-value pictures with concise text.
4. Recheck factual meaning: a prettier picture with an invented edge or implied guarantee
   is a regression. Keep evidence visible and simplifications explicit.

The audit is semantic, not a mechanical SVG count or visual-type quota. A browser check
can report clipping but cannot tell whether a file hierarchy should have been a tree.

## Regression prompt: repository walkthrough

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
