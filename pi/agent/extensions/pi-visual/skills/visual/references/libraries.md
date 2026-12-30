# Library recipes

Most pages need none: `pv.graph` draws box-and-arrow diagrams and `pv.chart` draws line
and bar charts, both without the network. Reach for a library only for what they do not
cover (sequence diagrams, force layouts, chart types beyond line and bar, 3D).

Rules for any library:

- Load only from cdn.jsdelivr.net, cdnjs.cloudflare.com or unpkg.com, with an **exact
  version** in the URL (`chart.js@4.4.7`, never `chart.js@4`): a floating version can
  change under a page that already passed its check.
- A classic `<script src="…">` is copied into the page at publish, so it works offline.
  A module `import` is not copied; the check reports the page as needing the network.
  Mermaid is the exception: its rendered drawing is saved and shown when the CDN
  cannot be reached.
- All data stays inline or in `files`.

## Mermaid 11.4.1 (sequence diagrams, quick flowcharts)

Use SVG text labels, not HTML labels. Keep labels short; never put a bare semicolon or
hash in label text.

```html
<figure class="pv-figure">
  <div class="pv-scroll" aria-label="Read path">
    <pre class="mermaid">
flowchart LR
  API["API"] -->|looks up| Cache["Cache"]
  API -->|miss reads| DB["Database"]
    </pre>
  </div>
  <figcaption>A cache miss reads the database. Illustrative simplified path.</figcaption>
</figure>
<script type="module">
import mermaid from "https://cdn.jsdelivr.net/npm/mermaid@11.4.1/dist/mermaid.esm.min.mjs";
const css = (name) => getComputedStyle(document.documentElement).getPropertyValue(name).trim();
mermaid.initialize({
  startOnLoad: false,
  deterministicIds: true,
  theme: "base",
  fontFamily: css("--sans"),
  flowchart: { htmlLabels: false, useMaxWidth: false },
  themeVariables: {
    background: css("--bg"),
    primaryColor: css("--panel"),
    primaryBorderColor: css("--soft"),
    primaryTextColor: css("--strong"),
    secondaryColor: css("--panel"),
    tertiaryColor: css("--bg"),
    lineColor: css("--soft"),
    textColor: css("--fg"),
    clusterBkg: css("--bg"),
    clusterBorder: css("--soft"),
    edgeLabelBackground: css("--bg"),
    actorBkg: css("--panel"),
    actorBorder: css("--soft"),
    actorTextColor: css("--fg"),
    actorLineColor: css("--soft"),
    signalColor: css("--fg"),
    signalTextColor: css("--fg"),
    labelBoxBkgColor: css("--panel"),
    labelBoxBorderColor: css("--soft"),
    labelTextColor: css("--fg"),
    loopTextColor: css("--fg"),
    noteBkgColor: css("--panel"),
    noteBorderColor: css("--soft"),
    noteTextColor: css("--fg"),
    activationBkgColor: css("--panel"),
    activationBorderColor: css("--soft")
  }
});
try {
  await mermaid.run();
  for (const svg of document.querySelectorAll(".mermaid svg")) {
    svg.setAttribute("role", "img");
    svg.setAttribute("aria-label", svg.closest(".pv-scroll").getAttribute("aria-label"));
    svg.closest(".mermaid").style.overflow = "visible";
    svg.style.width = `${svg.viewBox.baseVal.width}px`;
    svg.style.maxWidth = "none";
    svg.style.height = "auto";
  }
} catch (error) {
  console.error("Diagram rendering failed", error);
  for (const block of document.querySelectorAll(".mermaid")) {
    if (!block.querySelector("svg")) block.textContent = "Diagram unavailable. The caption describes the intended flow.";
  }
}
</script>
```

Keep the outer `.pv-scroll`. Use `LR` with subgraphs for systems, `TD` for deep
hierarchies. The colours are resolved when the diagram renders.

## Chart.js 4.4.7 (chart types pv.chart lacks: scatter, stacked, doughnut)

```html
<figure class="pv-figure">
  <div style="position:relative;height:320px"><canvas id="scatter" role="img" aria-label="Latency against payload size: larger payloads are slower"></canvas></div>
  <figcaption>Each point is one request. Latency rises with payload size.</figcaption>
</figure>
<script src="https://cdn.jsdelivr.net/npm/chart.js@4.4.7/dist/chart.umd.min.js"></script>
<script>
const token = (name) => getComputedStyle(document.documentElement).getPropertyValue(name).trim();
Chart.defaults.color = token("--soft");
Chart.defaults.borderColor = token("--line");
Chart.defaults.font.family = token("--sans");
Chart.defaults.font.size = 14;
new Chart(document.getElementById("scatter"), {
  type: "scatter",
  data: { datasets: [{ label: "requests", data: [{ x: 1, y: 40 }, { x: 8, y: 95 }, { x: 20, y: 210 }], backgroundColor: token("--blue") }] },
  options: {
    maintainAspectRatio: false,              // the sized parent sets the height
    animation: matchMedia("(prefers-reduced-motion: reduce)").matches ? false : { duration: 300 },
    plugins: { legend: { display: false } },
    scales: { x: { title: { display: true, text: "payload, KB" } }, y: { title: { display: true, text: "latency, ms" }, beginAtZero: true } },
  },
});
</script>
```

The canvas needs a sized parent, an accessible name and a caption that states the
finding. Canvas colours are fixed when drawn, so a canvas keeps a dark plate in print.

## D3 7.9.0 (force layouts, custom scales)

`<script src="https://cdn.jsdelivr.net/npm/d3@7.9.0/dist/d3.min.js"></script>`

`networks.md` has the force-graph template and its keyboard controls. Use a layered
`pv.graph` instead when exploring neighbours is not the question.

## Three.js 0.170.0 (depth that carries information)

```html
<script type="importmap">
{"imports":{"three":"https://cdn.jsdelivr.net/npm/three@0.170.0/build/three.module.js","three/addons/":"https://cdn.jsdelivr.net/npm/three@0.170.0/examples/jsm/"}}
</script>
```

Loaded as a module, so the page needs the network when viewed; say so in the handoff.
Include OrbitControls with zoom limits, a Reset view button and a text fallback. Size
from the container and resize with it; cap pixel ratio at 2. No rotation under reduced motion.
