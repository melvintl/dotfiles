# pv.graph: diagrams from data

Every page can call `pv.graph(target, spec)`. You give nodes, edges and groups; ELK lays
them out (layered, orthogonal edges, nested zones) and the shared `.pv-*` classes draw them.
You never place coordinates, so labels do not land on lines, edges do not run through
boxes, and a drawn relationship costs no more than a typed one. Use it for any
node-link picture: components and calls, zones and trust boundaries, pipelines,
decision trees, state machines, family trees, influence and dependency maps.

Use Mermaid for sequence diagrams (who calls whom, in order), Chart.js or SVG for data,
and hand-written SVG only when position itself carries meaning (a timeline, a scale, a
specimen with callouts).

## Minimal call

```html
<figure class="pv-figure" id="read-path">
  <figcaption>A cache miss reads the database and refills the cache.</figcaption>
</figure>
<script>
pv.graph("#read-path", {
  label: "API looks up the cache; a miss reads the database and refills the cache.",
  nodes: [
    { id: "api", label: "API", note: "receives GET /item/7" },
    { id: "cache", label: "Cache", note: "key item:7", key: true },
    { id: "db", label: "Database", shape: "store" }
  ],
  edges: [
    { from: "api", to: "cache", label: "1. looks up key", key: true },
    { from: "cache", to: "api", label: "2a. hit: returns" },
    { from: "api", to: "db", label: "2b. miss: reads row" },
    { from: "api", to: "cache", label: "3. refills", async: true }
  ]
});
</script>
```

The diagram goes into the figure before its caption, inside a labelled scroll region,
drawn at 1:1 so labels keep their size. It fails loudly: an unknown node id, a missing
label or an unloadable library shows a red message in the figure and logs an error
that render_ui's check reports.

## Spec

| Field | Meaning |
|---|---|
| `label` | Required. One sentence saying what the diagram shows, for screen readers |
| `nodes` | `{ id, label, note?, group?, key?, shape?, tone?, rank? }` |
| `edges` | `{ from, to, label?, key?, async?, both?, kind?, arrow? }` |
| `groups` | `{ id, label, parent? }`: zones drawn as dashed boundaries; nest with `parent` |
| `kinds` | `{ name: { label, color?, dashed?, undirected? } }`: edge types, shown in a legend |
| `direction` | `"right"` or `"down"` (also `"left"`, `"up"`). Omit it: left-to-right is tried first and top-down is used when that is too wide to read without scrolling |
| `explore` | `true`: clicking or pressing Enter on a node keeps it, its neighbours and their edges; the rest dims. Use for maps with more than about 12 nodes |
| `align` | `"center"` centres node text (good for short names in trees) |
| `nodeWidth`, `edgeLabelWidth`, `layerGap`, `nodeGap` | Rarely needed size tweaks |

Node fields:

- `note`: a second, smaller line (what the node does or holds). Wraps automatically.
- `key: true`: the focal node or path (accent colour). One or two per diagram.
- `shape`: `"pill"` for states and events, `"store"` for data at rest, `"dot"` for a
  junction with no label (see family trees).
- `tone`: one of blue, green, yellow, red, purple, cyan, orange, soft. Encode a real
  category, and say it in words too.
- `rank`: an integer row (or column). Nodes with the same rank line up. Use it for
  generations, eras, versions or pipeline stages, so the layout shows order.

Edge fields: `async: true` dashes the line (optional or later delivery); `both: true`
puts arrowheads at both ends; `arrow: false` draws no head; `kind` picks a type from
`kinds`, which sets colour, dash and legend entry. An edge label is an action
(`reads`, `retries`, `writes key`), not a restatement of the nodes.

## Zones: where things run

Put each process in the group for the machine or trust zone the code runs it in,
not where its output is seen: a Vite dev server runs on the dev box even though its
page shows in the laptop's browser.

```js
pv.graph("#zones", {
  label: "The laptop browser reaches the dev-box Inbox over SSH; the Inbox stores pins and notifies the agent.",
  groups: [{ id: "laptop", label: "Laptop" }, { id: "box", label: "Remote dev box" }],
  nodes: [
    { id: "page", label: "App page in browser", note: "overlay draws pins", group: "laptop" },
    { id: "vite", label: "Vite dev server", note: "injects the overlay", group: "box" },
    { id: "inbox", label: "Screenshot Inbox", note: "HTTP server + CLI", group: "box", key: true },
    { id: "files", label: "feedback/F3/", note: "batch.json, status.json", group: "box", shape: "store" },
    { id: "agent", label: "Pi or Claude Code", group: "box" }
  ],
  edges: [
    { from: "vite", to: "page", label: "serves page + overlay" },
    { from: "page", to: "inbox", label: "POST pin over SSH", key: true },
    { from: "inbox", to: "files", label: "writes batch" },
    { from: "inbox", to: "agent", label: "workmux send", async: true },
    { from: "agent", to: "files", label: "CLI writes reply" }
  ]
});
```

## Family trees and other relationship maps

Draw every relationship the question asks about as an edge; never type "Zeus + Leto"
into a card. For couples, link both partners to a `shape: "dot"` junction on the row
between generations, then the junction to each child. An edge between two nodes of the
same rank pushes one of them onto its own row (the browser console warns).

```js
const couple = (id, a, b, rank, kids) => [
  { node: { id, shape: "dot", rank } },
  { from: a, to: id, kind: "union" }, { from: b, to: id, kind: "union" },
  ...kids.map((k) => ({ from: id, to: k, kind: "child" }))
];
const unions = [
  couple("cr", "cronus", "rhea", 1, ["zeus", "hera", "hades"]),
  couple("zl", "zeus", "leto", 3, ["apollo", "artemis"])
];
pv.graph("#gods", {
  label: "Cronus and Rhea parent the Olympians; Zeus and Leto parent Apollo and Artemis.",
  direction: "down", align: "center", explore: true,
  kinds: {
    union: { label: "partners", color: "purple", dashed: true, undirected: true },
    child: { label: "child of the pair" }
  },
  nodes: [
    { id: "cronus", label: "Cronus", rank: 0 }, { id: "rhea", label: "Rhea", rank: 0 },
    { id: "zeus", label: "Zeus", rank: 2, key: true }, { id: "hera", label: "Hera", rank: 2 },
    { id: "hades", label: "Hades", rank: 2 }, { id: "leto", label: "Leto", note: "Titaness", rank: 2 },
    { id: "apollo", label: "Apollo", rank: 4 }, { id: "artemis", label: "Artemis", rank: 4 },
    ...unions.flat().filter((x) => x.node).map((x) => x.node)
  ],
  edges: unions.flat().filter((x) => !x.node)
});
```

The same pattern fits influence maps (languages, papers, ideas): `rank` by era, `kinds`
for the type of influence, `explore: true` past a dozen nodes. Above about 25 nodes,
draw a focused subgraph (one house, one era, one subsystem) and say what is left out,
rather than one map of everything.

## Limits

- Needs JavaScript and cdn.jsdelivr.net; without them the caption must still state the claim.
- Layout is automatic. If the result hides the point, change the data (a `rank`, a
  `group`, a split into two diagrams), not the coordinates.
- Edges are orthogonal. For curves, a time axis or a true scale, draw SVG by hand.
