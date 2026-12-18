# Library recipes

Use inline SVG or HTML when that is enough. All page data stays inline.

## Mermaid

Use SVG text labels rather than HTML foreignObject labels: this avoids code-block and
HTML-label styling interfering with measurements. Keep labels short and never put a
bare semicolon or hash in Mermaid text. Use a comma, or Mermaid entities for literals.

```html
<figure class="pv-figure">
  <div class="pv-scroll" tabindex="0" role="region" aria-label="Read path, scroll horizontally">
    <pre class="mermaid">
flowchart LR
  API["API"] -->|looks up| Cache["Cache"]
  API -->|miss reads| DB["Database"]
    </pre>
  </div>
  <figcaption>A cache miss reads the database. Illustrative simplified path.</figcaption>
</figure>
<script type="module">
import mermaid from "https://cdn.jsdelivr.net/npm/mermaid@11/dist/mermaid.esm.min.mjs";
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
  document.querySelector(".mermaid").textContent = "Diagram unavailable. The caption describes the intended flow.";
}
</script>
```

Keep the outer scroll region. Never shrink a large SVG until the labels disappear.
Use LR with subgraphs for systems and pipelines; TD for deep hierarchies. Inspect every
diagram when a page has several. Treat a failed library load as a limitation, not a pass.

## D3

`<script src="https://cdn.jsdelivr.net/npm/d3@7"></script>`

Read networks.md for the existing force-graph template and keyboard controls.
Use a layered diagram instead when exploring neighbours is not the question.

## Chart.js

`<script src="https://cdn.jsdelivr.net/npm/chart.js@4"></script>`

Give the canvas a sized parent, an accessible name and a plain-text summary. Read colours
from computed CSS tokens. Resize with its container. Do not bake theme colours as raw hex.

## Three.js

```html
<script type="importmap">
{"imports":{"three":"https://cdn.jsdelivr.net/npm/three@0.170.0/build/three.module.js","three/addons/":"https://cdn.jsdelivr.net/npm/three@0.170.0/examples/jsm/"}}
</script>
```

Use depth only when it carries information. Include OrbitControls with zoom limits, a
Reset view button and a text fallback. Size from the container and resize on change;
cap pixel ratio at 2. No autoplay rotation under reduced motion.
