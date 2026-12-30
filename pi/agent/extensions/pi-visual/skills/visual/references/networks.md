# Exploring networks

Use only when exploring topology is the point. Keep a keyboard selector, visible details, drag/zoom, and a show-all-edges control. Do not use a force graph to explain an ordinary pipeline.

## D3 force graph template

Replace `nodes`, `links` and the intro line; keep the interaction and sizing behaviour. Don't shrink nodes or labels and don't
add zoom-to-fit (a reset may go back to `d3.zoomIdentity`, no smaller). Labels at most ~20
characters, with longer names and detail in a `note` field shown in `#info`. At most 7 groups,
one per colour.

Enable `clusterByGroup` only when group membership is meaningful: it pulls groups toward separate
anchors, not discovered communities.
For dense graphs (roughly 40+ links is a starting heuristic), default to selected-node edges and
keep the “Show all connections” control. If the result still needs extensive exploration just to
understand the categories, choose a layered diagram instead.

```html
<p>Click a node or use the selector to inspect its neighbours; drag to move, pinch or scroll to zoom.</p>
<label>Inspect a node <select id="node-picker"><option value="">All nodes</option></select></label>
<label><input id="all-links" type="checkbox"> Show all connections</label>
<div class="split">
  <div id="graph" style="border:1px solid var(--line);border-radius:8px;background:var(--panel);touch-action:none"></div>
  <aside>
    <div id="legend" style="display:flex;flex-wrap:wrap;gap:8px 12px;font-size:.85rem"></div>
    <div id="info" aria-live="polite" style="margin-top:12px;color:var(--soft)">Click a node to see its connections.</div>
  </aside>
</div>
<script src="https://cdn.jsdelivr.net/npm/d3@7.9.0/dist/d3.min.js"></script>
<script>
const nodes = [
  { id: "C", group: "systems", note: "Bell Labs, 1972" }, { id: "Lisp", group: "functional" },
  { id: "Python", group: "scripting" }, { id: "Rust", group: "systems" }, { id: "Haskell", group: "functional" },
];
const links = [
  ["C", "Python"], ["Lisp", "Python"], ["Haskell", "Python"], ["C", "Rust"], ["Haskell", "Rust"],
].map(([source, target]) => ({ source, target }));

const css = (v) => getComputedStyle(document.documentElement).getPropertyValue(v).trim();
const groups = [...new Set(nodes.map((d) => d.group))];
const clusterByGroup = false;
const picker = document.getElementById("node-picker");
for (const d of nodes) picker.add(new Option(d.id, d.id));
const allLinks = document.getElementById("all-links");
allLinks.checked = links.length <= 40;
const colour = d3.scaleOrdinal(groups, ["--blue", "--green", "--purple", "--yellow", "--cyan", "--red", "--orange"].map(css));
const box = document.getElementById("graph");
const svg = d3.select(box).append("svg")
  .attr("role", "img")
  .attr("aria-label", "Language influence network, select a node to inspect its connections")
  .style("display", "block");
const view = svg.append("g");
svg.call(d3.zoom().scaleExtent([0.4, 4]).on("zoom", (e) => view.attr("transform", e.transform)));

const link = view.append("g").attr("stroke", css("--soft")).attr("stroke-width", 1.5)
  .selectAll("line").data(links).join("line");
const node = view.append("g").selectAll("g").data(nodes).join("g").style("cursor", "pointer");
node.append("circle").attr("r", 12).attr("fill", (d) => colour(d.group)); // r 12 + label ≈ 40px tap target
node.append("text").text((d) => d.id).attr("x", 16).attr("y", 4)
  .attr("fill", css("--strong")).attr("font-size", 14).attr("paint-order", "stroke")
  .attr("stroke", css("--panel")).attr("stroke-width", 3);

const sim = d3.forceSimulation(nodes)
  .force("link", d3.forceLink(links).id((d) => d.id))
  .force("charge", d3.forceManyBody().strength(nodes.length > 15 ? -480 : -320))
  .force("collide", d3.forceCollide(34))
  .on("tick", () => {
    // Keep every node and its label inside the box (label ≈ 8px per character at 14px).
    for (const d of nodes) {
      d.x = Math.max(14, Math.min(w - 20 - 8 * d.id.length, d.x));
      d.y = Math.max(14, Math.min(h - 14, d.y));
    }
    link.attr("x1", (d) => d.source.x).attr("y1", (d) => d.source.y).attr("x2", (d) => d.target.x).attr("y2", (d) => d.target.y);
    node.attr("transform", (d) => `translate(${d.x},${d.y})`);
  });

// Size from the box width and the window height: tall on a phone, wide on a laptop.
let w, h;
function size() {
  w = box.clientWidth;
  h = Math.round(w < 600 ? Math.min(w * 1.3, 640) : Math.max(480, Math.min(innerHeight * 0.75, 900)));
  svg.attr("viewBox", [0, 0, w, h]).attr("width", w).attr("height", h);
  sim.force("link").distance(Math.max(60, Math.min(w, h) / 5));
  const angle = (d) => 2 * Math.PI * groups.indexOf(d.group) / groups.length;
  const clustered = clusterByGroup && groups.length > 1;
  sim.force("center", d3.forceCenter(w / 2, h / 2))
    .force("x", d3.forceX((d) => w / 2 + (clustered ? w * 0.28 * Math.cos(angle(d)) : 0)).strength(clustered ? 0.2 : 0.06))
    .force("y", d3.forceY((d) => h / 2 + (clustered ? h * 0.28 * Math.sin(angle(d)) : 0)).strength(clustered ? 0.2 : 0.06));
  sim.alpha(0.5).restart();
}
size();
let resizing;
addEventListener("resize", () => { clearTimeout(resizing); resizing = setTimeout(size, 150); });

node.call(d3.drag()
  .on("start", (e, d) => { if (!e.active) sim.alphaTarget(0.3).restart(); d.fx = d.x; d.fy = d.y; })
  .on("drag", (e, d) => { d.fx = e.x; d.fy = e.y; })
  .on("end", (e, d) => { if (!e.active) sim.alphaTarget(0); d.fx = d.fy = null; }));

// Tap to highlight a node and its neighbours; tap it again or the background to clear.
let picked = null;
const info = document.getElementById("info");
const neighbours = (d) => links.filter((l) => l.source === d || l.target === d).map((l) => (l.source === d ? l.target : l.source));
function highlight(d) {
  picked = d;
  picker.value = picked ? picked.id : "";
  const near = picked ? new Set([picked, ...neighbours(picked)]) : null;
  node.attr("opacity", (n) => (!near || near.has(n) ? 1 : 0.15));
  link.attr("opacity", (l) => {
    const connected = picked && (l.source === picked || l.target === picked);
    return allLinks.checked ? (!picked || connected ? 1 : 0.08) : (connected ? 1 : 0);
  });
  info.innerHTML = picked
    ? `<strong style="color:var(--strong)">${picked.id}</strong>${picked.note ? `<p>${picked.note}</p>` : ""}<ul>${neighbours(picked).map((n) => `<li>${n.id}</li>`).join("")}</ul>`
    : "Click a node to see its connections.";
}
node.on("click", (e, d) => { e.stopPropagation(); highlight(picked === d ? null : d); });
svg.on("click", () => highlight(null));
picker.addEventListener("change", () => highlight(nodes.find((d) => d.id === picker.value) ?? null));
allLinks.addEventListener("change", () => highlight(picked));
highlight(null);

document.getElementById("legend").innerHTML = groups
  .map((g) => `<span><span style="display:inline-block;width:10px;height:10px;border-radius:50%;background:${colour(g)}"></span> ${g}</span>`)
  .join("");
</script>
```

