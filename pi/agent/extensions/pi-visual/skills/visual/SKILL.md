---
name: visual
description: "Publish and maintain HTML pages with render_ui: diagrams and visual explanations, reports, dashboards and charts, slide decks, design mocks and small interactive tools. Use when an answer is clearer seen than read, when the user asks for a page, or when changing a page made earlier. Not for short factual answers, commands or code the user will copy."
---

# Pages with render_ui

## Page or text?

Make a page when the answer is a structure, flow, comparison, timeline, dataset or
design; when the user will operate it or keep it; or when they ask for a page, diagram,
chart, dashboard, report, deck or mock.

Answer in text when a few sentences or a short list do the job: a fact, where
something lives, a yes/no, a command, a code change. Never make a page that restates
what you already said in chat.

## Choose the kind, then read its guide

`kind` sets the layout and which check rules apply. Read the one guide for the kind
you are making; nothing else is required reading.

| kind | For | Guide | Start from |
|---|---|---|---|
| `explainer` (default) | An answer carried by pictures: how something works, how options differ | `references/explainer.md` | `templates/graph.html`, `comparison.html`, `stepper.html`, `waterfall.html`, `system.html` |
| `document` | A report, plan or write-up meant to be read; prose is fine | `references/document.md` | `templates/report.html` |
| `dashboard` | Numbers and their state at a glance | `references/dashboard.md` | `templates/metrics.html` |
| `deck` | Slides, one point each | `references/deck.md` | `templates/deck.html` |
| `app` | A small tool the reader operates | `references/app.md` | `templates/tool.html` |
| `mock` | A design mock of a screen | `references/mock.md` | `templates/mock.html` |

Read when needed: `references/components.md` (every class, token and helper),
`references/graph.md` (before a `pv.graph` call with zones, ranks or `explore`),
`references/libraries.md` (before loading Mermaid, D3, Chart.js or Three.js),
`references/depth.md` (a broad "explain this repo/system" request),
`references/storyboards.md` (a page with several sections).

## The contract

- Send the body only: elements plus inline `<style>` and `<script>`. No `<html>`,
  `<head>`, `<body>` or `<h1>`. The shell prints the title as the page's `<h1>`, wraps
  the body in `<main>`, and adds a contents list when there are three or more `<h2>`.
- The body may be up to 1,000,000 bytes. Bigger data and all images go in `files`
  (read from disk, up to 16 MB each): `files: [{path: "out/latency.csv"}]`, then
  `pv.csv("latency.csv")`, `pv.json(name)` or `pv.file(name)` in a script, and
  `src="pv-file:shot.png"` for images. A body you generated can be passed as `file`.
- The page cannot fetch. Scripts may load from cdn.jsdelivr.net, cdnjs.cloudflare.com
  or unpkg.com only, with an exact version in the URL. Classic `<script src>` files are
  copied into the page at publish, so they work offline; module imports are not.
- Use the tokens for every colour (`var(--fg)`, `--strong`, `--soft` for text;
  `--panel`, `--line` for surfaces; `--blue --green --yellow --red --purple --cyan
  --orange` for meaning). The page is One Dark by default, light when the reader's
  system asks for light, and always light in print; a hard-coded hex breaks two of those.
- State that must survive a reload uses `pv.store.get(key, fallback)` /
  `pv.store.set(key, value)`. `localStorage` is not available to a served page.
- No `alert()`, no navigation on load, no autoplay. Write readable, indented scripts.

Built in, so a page seldom needs a library: `pv.graph(target, spec)` lays out
box-and-arrow diagrams from nodes and edges; `pv.chart(target, spec)` draws line and bar
charts. Both are saved into the file and need no network.

## The loop

1. **Publish.** `render_ui({title, kind, summary, html | file, files})`. The result has
   the URL (stable for the life of the page), the page id and version, a browser-check
   report and images.
2. **Read the report and look at the images.** Issues are listed most serious first;
   each names the element and the fix. Fix all of them. The images show the page as the
   reader sees it at 1280px, then at 1024px in the light palette. "Lower priority" lines
   are worth a look, not a blocker.
3. **Change it in place.** `edit_ui({page, base_version, edits: [{old_text, new_text}]})`
   for anything smaller than a rewrite; `render_ui` with `page` and `base_version` to
   replace the body. Never publish a second page to fix the first. If a call is refused
   as stale, someone published in between: `read_ui`, then redo the change on that
   version. `edit_ui` returns one image of the first screen; pass `captures: "all"`
   when the change is below the first screen or touches a figure. `render_ui` with
   `page` needs no `title` (omit it to keep the page's). `remove_files: [name]` drops
   an attached file; `render_ui({page, base_version, restore_version: N})` publishes
   version N again (its attached files come back with it for the newest 21 versions;
   older ones keep their text only).
4. **Hand over** the URL and at most two lines. Say so if the check was skipped; a
   skipped check is not browser verification. The check does not operate controls or
   judge whether the facts are right.

Later: `read_ui` returns a page's source and state (use it before editing a page that is
no longer in context); `list_ui` finds earlier pages, so update one rather than publish
a near-duplicate; `delete_ui` only when the user asks (it needs the exact id; the
user can undo it with `/visuals restore`). `read_ui` returns at most 60,000 characters
and says how to continue (`offset`, and `column` inside one very long line).

**Reader notes.** The user can pin a note to any part of a page in the browser. Notes
arrive as a message and are repeated in the next `render_ui`/`edit_ui`/`read_ui`
result. A note the reader has just written is the user's instruction about that page:
change the page (`read_ui` first if another session made it), then call
`feedback_ui({page, resolve: [{id, reply}]})` with one line per note saying what you
did. Notes that were already waiting when the session started, or that an earlier
session was handed and left open, arrive marked as such: tell the user they are
there and act on them when the user agrees or asks about that page, not unasked.
`feedback_ui()` lists every open note on this session's pages, this project's pages
(the repository; a worktree counts as its repository) and pages that record no
project.

## Before delivery, any kind

- Does the first screen say what this is and show the main thing?
- Is every number, label and claim supported by what you read or measured? Mark
  made-up examples as illustrative.
- Did you fix every issue in the report, and look at each image rather than assume?
- Does state show in words or shape as well as colour?
