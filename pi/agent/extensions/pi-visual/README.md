# pi-visual

Lets pi answer with a page and keep working on it: diagrams and visual
explanations, reports, dashboards, slide decks, design mocks and small tools.
A page has a stable id and URL; every publish is a numbered version; the reader
can leave notes on it in the browser and the agent receives them.

## Tools

| Tool | What it does |
|---|---|
| `render_ui` | Publish a new page from a body (`html`, or `file` on disk), or the next version of an existing one (`page` + `base_version`). Takes `kind`, `summary`, `files`, `remove_files`, `captures`; `restore_version` publishes an earlier version again. `title` is needed only for a new page |
| `edit_ui` | Publish the next version by exact-string replacements in the body source. All edits apply or none do. Returns one image (the first screen) unless `captures: "all"` |
| `read_ui` | Return a page's state (version, history, files, last check, open notes) and its body source, at most 60,000 characters a call (`offset`, `limit`, and `column` inside one long line) |
| `list_ui` | Find pages by words, project or session; title matches come first |
| `delete_ui` | Move a page to the trash (`_pv/.trash`, kept 30 days; `/visuals restore` brings it back). Needs the exact id. Permission: ask |
| `feedback_ui` | List the reader's open notes on this session's and this project's pages; mark them resolved with a reply |

A change must name the version it was based on (`base_version`). If the page has
moved on, the call is refused and names the live version, so two sessions cannot
overwrite each other. `render_ui` and `edit_ui` return the URL, the id and version,
the browser-check report and images.

Commands: `/visuals` (this session's pages and the index URL), `/visuals open
[words]`, `/visuals rm <words>`, `/visuals restore [words]` (list the trash, or
bring a deleted page back at its old address), `/visuals stop` (stop the page
server).

## Files

| File | Role |
|---|---|
| `core.ts` | Validation, storage, versions, edits, attached files, notes, the index. No pi imports |
| `shell.ts` | Tokens (One Dark and its light counterpart), base and per-kind CSS, the page shell |
| `components.ts` | Opt-in `.pv-*` component styles |
| `runtime.js` | Inlined into every page: `pv.file/json/csv`, `pv.store`, contents list, scroll regions, deck keys, the Mermaid stand-in, the bridge to the viewer |
| `graph.js` | `pv.graph(target, spec)`: node-link diagrams laid out with ELK |
| `chart.js` | `pv.chart(target, spec)`: line and bar charts as inline SVG, no library |
| `check.ts`, `inspect.ts` | The browser check (Chrome over a debugging pipe) and the functions it runs inside the page |
| `server.ts`, `server-main.ts`, `viewer.ts` | The local server, its detached entry point, and the viewer page |
| `index.ts` | pi wrapper: the tools, `/visuals`, note delivery, the skill path |
| `skills/visual/` | `SKILL.md` (short core), one guide per kind and the other references, body templates |
| `smoke.ts`, `tests/` | Tests; see [MAINTAINING.md](MAINTAINING.md) |

## Where pages live

```
~/.pi/agent/visuals/
  index.html, index.json            one row per page
  <id>.html                         the live version: one self-contained file
  _pv/<id>/meta.json                title, kind, versions, origin (cwd, project name and root, session), last check
  _pv/<id>/vN.body.html             the body source of every version (what read_ui and edit_ui use)
  _pv/<id>/vN.html                  rendered files of superseded versions (the last 20), with attached
                                    files replaced by references to blobs/ and put back when served
  _pv/<id>/blobs/<hash>             attached files, stored once by content; meta.json records which
                                    version carried which (so an old version reads with its own data).
                                    Kept while the live version or one of the 20 before it uses them
  _pv/<id>/notes.json, thumb.png, captures/
  _pv/sessions/<key>.json           one per running pi session (project, session id), refreshed every few seconds
  _pv/notes.log                     one line per note, watched by sessions
  _pv/.trash/, _pv/.cache/, _pv/server.log
```

`<id>` is `YYYY-MM-DD-HHMM-slug`. Pages saved before versions existed (a bare
`<id>.html`) are listed, served and adopted on their first change.

The live file stands alone: data and images attached with `files` are inlined;
`pv.graph` drawings and Mermaid drawings are saved into the file after the check
has rendered them; classic CDN `<script src>` files are copied in. A page that
imports an ES module from a CDN (Three.js) still needs the network, and the
check says so.

## Server and viewer

The server binds `127.0.0.1` and normally runs as a small detached process
(`server-main.ts`), so links keep working after the pi session exits. Sessions
share it; a session with newer code replaces it (a session still running older
code leaves a newer server alone and is told to `/reload`). It runs until
`/visuals stop` or a restart of the machine; the next pi session starts it
again. Set `PI_VISUAL_IDLE_HOURS` to make it exit after that many idle hours.
It gets only the `PI_VISUAL_*` variables and `PATH`, not the session's
environment. If it cannot start, or `PI_VISUAL_DAEMON=0`, the session serves
in-process and the tool result says the links stop with the session.

| Path | Serves |
|---|---|
| `/` | The index: thumbnails, filter box, project filter, pin and delete, grouped by day |
| `/<id>` | The viewer: the page in a frame, with notes, version picker, print, and reload on new versions. Printing it (the button, Cmd/Ctrl+P or the browser's menu) prints the page, every sheet (a deck on landscape sheets, one slide each). A reload or a new version keeps `pv.store` data and the reader's place; so does a page that navigates itself inside the frame (a link to `?tab=2`). A save replaces the stored state only when it comes from a document that was given that state, so a page that opened without it never overwrites it. Keys go to the page, so a deck's arrows work at once; on a deck or mock the bar starts tucked into the corner, and Present (or F) shows the page full screen |
| `/<id>.html`, `?v=N` | The page file, or a kept older version |
| `/api/health`, `/api/pages`, `/api/page`, `/api/events` | Read API for the index and viewer (server-sent events for live reload) |
| `/api/notes`, `/api/pin`, `/api/delete` | Write API |

Isolation and access:

- Page files are served with `Content-Security-Policy: sandbox` (scripts allowed,
  no same-origin), so each page runs in an origin of its own: it cannot read
  another page, call the API, or share `localStorage`. Pages keep state with
  `pv.store`, which the viewer holds for them.
- Requests whose `Host` is not localhost, 127.0.0.1 or the `PI_VISUAL_URL` host get
  421 (DNS rebinding). The API refuses requests from other origins; writes need
  an `Origin` naming this server and a JSON body, so neither another site nor a
  published page can write a note.
- The `x-pi-visual` header is a hash of the directory and the code version, not the path.
- A port held by something else is an error within about two seconds, including
  a listener that accepts and never answers.

**Notes.** In the viewer, "Add note" and a click on any part of the page opens a
note box; the note is stored with what was pointed at (selector, quoted text,
nearest heading) and the version. A note goes to the pi session that made the
page if it is running, as a message that starts a turn; otherwise to a session
running in the same project; otherwise it waits, and the next session that
starts in that project is shown it (nothing runs until the user prompts, and
the message asks the agent to tell the user rather than act unasked; the same
goes for notes an earlier session was handed and left open). A project is the
repository, by its full path: a worktree belongs to the repository it was made
from, and two repositories with the same folder name are two projects. A page
that records no project (made before pages did) has no session to wait for, so
its notes go to any running session. A session that starts in another project
gets one line saying how many notes wait elsewhere. The
viewer says which of these happened ("handed to a pi session", "on its way",
"waiting: no pi session is running for this project", or that the session it
was handed to has ended). Open notes are also
repeated in the next tool result for that page, and `feedback_ui()` lists them. The agent
answers by changing the page and calling `feedback_ui` with `resolve`; the
reply shows next to the note.

## Settings

| Var | Default | Meaning |
|---|---|---|
| `PI_VISUAL_DIR` | `~/.pi/agent/visuals` | Where pages go |
| `PI_VISUAL_PORT` | `4178` | Server port |
| `PI_VISUAL_URL` | `http://localhost:<port>` | Base URL in returned links; its host is also accepted in `Host` |
| `PI_VISUAL_THEME` | `auto` | `dark` or `light` pins the palette at publish. `auto`: One Dark, light when the system asks for light. Print is always light |
| `PI_VISUAL_OPEN` | off | `new` opens each new page in the browser when published |
| `PI_VISUAL_OPEN_CMD` | `open` (macOS), `xdg-open` | Program that opens a URL, for `/visuals open` and `PI_VISUAL_OPEN` |
| `PI_VISUAL_BROWSER` | Auto-detected Chrome/Chromium | Browser for the check |
| `PI_VISUAL_CHECK` | on | `0` skips the browser check |
| `PI_VISUAL_DAEMON` | on | `0` serves from the pi session instead of a detached process |
| `PI_VISUAL_IDLE_HOURS` | `0` | Idle hours after which the detached server exits; `0` (default) never |

To read pages from another machine, front the port with `tailscale serve --bg
4178` and set `PI_VISUAL_URL` to the address it prints. Do not bind to `0.0.0.0`.

## Kinds

`kind` picks the layout and the content rules the check applies.

| Kind | Layout | Content rules |
|---|---|---|
| `explainer` (default) | Full width, title bar | Must have a drawing; figures must draw; at most 150 words of prose per section outside figures |
| `document` | Reading column, large title, contents list | None |
| `dashboard` | Dense, up to 1680px, tiles as panels | None |
| `deck` | One `.pv-slide` per screen, arrow keys, no title bar | None |
| `app` | Narrow, roomy controls | None |
| `mock` | Nothing from the shell: no header, padding or background | None; may have its own `<h1>` |

Every kind gets the rendering checks: script errors, hung scripts, dialogs and
navigation on load, CDN failures, page overflow, contrast (HTML and SVG text),
text cut off by its box, overlapping text, labels under 12px, text on lines,
lines through boxes, Mermaid failures, `pv.graph` layout problems, missing
accessible names and captions.

## The browser check

After saving, the tool starts headless Chrome with a fresh temporary profile
over a debugging pipe (no debugging port, never the user's profile) and:

1. Loads the page at 1280px in the dark palette with the network available,
   inspects it, and writes the finished drawings and CDN scripts into the file.
2. Reloads the finished file with the network cut at 1024px in the light
   palette (also what prints): findings there are "Lower priority" notes.
3. Reloads it with the network cut at 1280px, dark: this is the report. If the
   page cannot draw offline, it is judged online and the report says what it needs.

The report lists issues most serious first, folds repeats into one line with a
count, names the element, and gives the fix. Everything the check found is in
the text the model reads. Images: the first screen as the reader sees it, the
whole page in slices, "figures only" slices for explainers (prose hidden), and
the 1024px light view; `captures: "first"` (the default for `edit_ui`) or
`"none"` returns fewer. They are kept in `_pv/<id>/captures/` (replaced on the
next check). The index thumbnail is taken on every check, whatever `captures`
says.

Whenever a browser ran there is a report: a page that loops forever, opens a
dialog, navigates away or uses `localStorage` gets an issue saying so, not a
skip. Without Chrome, after cancellation, or with `PI_VISUAL_CHECK=0`, the
result says **Visual check skipped** and why; the page is saved either way.

The check is heuristic. It does not operate controls, read text drawn into a
canvas, or judge whether the content is right.
