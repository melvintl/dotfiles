# pi-visual

Lets pi answer with a page instead of prose: concept maps, flows, charts, force
graphs, interactive explainers, 3D scenes. The model calls
`render_ui(title, html, summary?)` and gets back a URL. The optional plain-text
summary (at most 240 characters) appears below the title in the index and in the
page's description metadata. Pages without summaries remain supported.

| File | Role |
|---|---|
| `core.ts` | Validates the body, wraps it in the One Dark page shell with a CSP and shared components, saves it, rebuilds `index.html`. No pi imports |
| `components.ts` | Opt-in diagram, comparison, metric, caption and control styles using the existing tokens |
| `graph.js` | `pv.graph(target, spec)`, inlined into every page: lays out node-link diagrams from data with ELK (loaded from jsDelivr on first use) and draws them with the shared classes |
| `check.ts` | Dependency-free Chrome CDP check: runtime errors, layout, drawing defects, whether the page is visual at all, and first-screen plus figures-only captures |
| `server.ts` | Static `.html`-only server on `127.0.0.1`. A second pi session reuses the running server. No pi imports |
| `index.ts` | pi wrapper: the `render_ui` tool, the `/visuals` command, and the skill path |
| `skills/visual/SKILL.md` | Visual-first workflow; matching design/library/graph references and reusable body templates |
| `smoke.ts` | Core/server checks plus clean and intentionally broken browser fixtures: `node pi/agent/extensions/pi-visual/smoke.ts` |

Pages go to `~/.pi/agent/visuals/`; `http://localhost:4178/` lists them newest
first. `/visuals` shows the URL and `/visuals open` opens the newest page.
`render_ui` is allowed in `pi-permission-system/config.json`.

## Settings

| Var | Default | Meaning |
|---|---|---|
| `PI_VISUAL_DIR` | `~/.pi/agent/visuals` | Where pages go |
| `PI_VISUAL_PORT` | `4178` | Server port |
| `PI_VISUAL_URL` | `http://localhost:<port>` | Base URL in returned links |
| `PI_VISUAL_BROWSER` | Auto-detected Chrome/Chromium | Browser executable for visual checks; no package install needed |
| `PI_VISUAL_CHECK` | Enabled | Set to `0` to skip browser checks explicitly |

For the phone, run `tailscale serve --bg 4178` and set `PI_VISUAL_URL` to the
`https://<host>.<tailnet>.ts.net` address it prints. Don't bind to `0.0.0.0`.

## Visual quality loop

New pages include opt-in `.pv-*` components. The skill supplies system, before/after,
metrics, step-through and [trace waterfall](skills/visual/templates/waterfall.html)
templates, with a focused design guide and library recipes.
The shell retains One Dark, existing fonts, CSP, output directory and publishing API.
For broad repository/system explanations, the skill defaults to overview **then**
implementation mechanisms, concrete paths, state, branches and evidence. Explicit brief
or narrow requests remain short. [Depth guidance](skills/visual/references/depth.md)
defines coverage and ordinary-prompt regression checks; rendering tests do not measure
explanatory completeness.

After saving, `render_ui` starts headless Chrome with a fresh temporary profile and
uses its debugging pipe (no network debugging port or browser package). It checks the
page at 1280px (the reading width) with reduced motion and reports, as issues to fix:

- layout: page overflow, small, overlapping or out-of-bounds SVG text, text outside
  its `data-pv-node` box, missing SVG names and captions, clipped Mermaid labels;
- drawing: text sitting on a line or box border, and lines passing through a box they
  do not connect to (they read as relationships that do not exist);
- content: figures that hold only text in boxes, pages with no drawing, sections with
  more than 150 words of prose outside pictures, prose-heavy pages, Mermaid parse
  errors, blank canvases, empty diagrams and large empty areas a failed script leaves;
- runtime and console errors.

It also loads the page at 390px; findings there come back as lower-priority notes.
It returns two kinds of image: the first screen at 1280px, and the whole page with
every paragraph, list and card outside the figures hidden ("figures only", up to four
1400px slices). That is the skill's figures-only check as a picture: if those images
do not answer the question, the page is not yet a visual explanation. Screenshots
live in a temporary directory, not in the public HTML index. It never uses the
user's browser profile.

The agent must inspect the images, fix issues and republish, then test meaningful
controls separately. These are heuristic checks, not proof of correctness or a
complete accessibility audit. They do not inspect every animation state, text drawn
into a canvas, or arbitrary CSS clipping, and an HTML/CSS picture counts as a drawing
only when it has eight or more painted marks of three words or fewer.

Without Chrome/Chromium, after cancellation, or after a bounded timeout, publishing
still returns the URL with an explicit **Visual check skipped** reason. A saved
page is not necessarily a verified page. Installing a browser is optional; on
Windows or a nonstandard installation set `PI_VISUAL_BROWSER` to its executable.

Run `node pi/agent/extensions/pi-visual/smoke.ts` from the repository root. Browser
fixtures skip explicitly when no browser is available; an explicitly configured
browser must work. No new dependencies or test runner are required.

After editing the extension, run `/reload` to use the new code in an active Pi
session. Already published pages are not rewritten; new pages get the components.

## Page security

The CSP lets scripts, styles and images load only from cdn.jsdelivr.net,
cdnjs.cloudflare.com and unpkg.com (plus Google Fonts for styles), and blocks
fetch to anywhere else. That stops background requests, but CSP can't stop a
page navigating away (`location.href`, `window.open`, a link you tap), so a
malicious page could still carry its content out in a URL. Those CDNs serve
any npm package or GitHub repo, so the allowlist is not a trust boundary for
the code itself.

## Known limits

- The server lives in a pi process. When that pi exits, the next `render_ui`
  or `/visuals` call from another pi takes the port over, but links are dead
  while no pi is running. A launchd agent would keep it up.
- Old pages are never pruned or rewritten. Shell and skill changes affect newly
  published pages only.
- Browser checks are best-effort and may be skipped. A successful publish alone
  does not guarantee Mermaid, JavaScript, controls or factual claims are correct.
- Later: live reload over SSE; under pi-durable, `index.ts` becomes a browser
  facet and pages become documents, while `core.ts`, `server.ts` and the skill
  carry over.
