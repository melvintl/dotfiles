/**
 * Rules for paper. Emitted twice: under @media print, and under html[data-pv-print], which the
 * runtime sets for an instant to measure how tall the page will print (the viewer needs that
 * height to print the framed page in full; see runtime.js and viewer.ts).
 */
export function printCss(rules: string): string {
	// Both copies carry the same weight (one attribute on <html>), so a rule wins or loses against the
	// screen rules on paper exactly as it does when the page measures itself.
	const scoped = (root: string) => rules.replace(/([^{}]+)\{([^{}]*)\}/g, (_all, selectors: string, body: string) => {
		const parts: string[] = [];
		let depth = 0;
		let start = 0;
		for (let i = 0; i <= selectors.length; i++) {
			const c = selectors[i];
			if (c === "(") depth++;
			else if (c === ")") depth--;
			else if ((c === "," && depth === 0) || i === selectors.length) { parts.push(selectors.slice(start, i).trim()); start = i + 1; }
		}
		const out = parts.filter(Boolean).map((selector) => {
			if (selector.startsWith("/*")) selector = selector.replace(/^\/\*[\s\S]*?\*\/\s*/, "");
			if (selector.startsWith(":root")) return `${root}${selector.slice(5)}`;
			if (selector.startsWith("html")) return `${root}${selector.slice(4)}`;
			if (selector.startsWith("[data-pv-")) return `${root}${selector}`;
			return `${root} ${selector}`;
		});
		return `${out.join(", ")} {${body}}`;
	});
	return `@media print {${scoped("html:not([data-pv-screen])")}}\n${scoped("html[data-pv-print]")}\n`;
}

/** Shared visual primitives. Opt-in classes only; they read the shell tokens, so they follow the light and print palettes. */
export const COMPONENT_CSS = `
:root {
	--pv-accent: var(--cyan);
	--pv-space-1: 8px; --pv-space-2: 16px; --pv-space-3: 24px; --pv-space-4: 40px;
}
:focus-visible { outline: 2px solid var(--pv-accent); outline-offset: 4px; }
.split > *, .pv-columns > * { min-width: 0; }
.pv-lead { color: var(--soft); font-size: 1.15rem; line-height: 1.6; margin: 20px 0 24px; max-width: var(--pv-measure); }
.pv-lead strong { color: var(--strong); }
.pv-section { margin-top: var(--pv-space-4); }
.pv-section h2 { font-size: 1.45rem; line-height: 1.25; margin: 0 0 20px; }
.pv-eyebrow { color: var(--pv-accent); font: 0.78rem/1.5 var(--mono); letter-spacing: .08em; text-transform: uppercase; margin: 0 0 8px; }
.pv-figure { margin: 0; min-width: 0; }
.pv-figure figcaption { color: var(--soft); font-size: .9rem; line-height: 1.5; margin-top: 12px; max-width: 56ch; }
.pv-scroll { overflow-x: auto; padding: 12px 0; }
/* Set by the shell only while the region really scrolls: a faded edge says there is more. */
.pv-scroll[data-pv-scrolls="more"] { -webkit-mask-image: linear-gradient(to right, #000 calc(100% - 40px), transparent); mask-image: linear-gradient(to right, #000 calc(100% - 40px), transparent); }
.pv-diagram { display: block; width: 100%; height: auto; min-width: var(--pv-min-width, 640px); }
.pv-node { fill: var(--panel); stroke: var(--soft); stroke-width: 1.5; }
.pv-node.is-key { stroke: var(--pv-accent); stroke-width: 2; }
.pv-edge { fill: none; stroke: var(--soft); stroke-width: 1.5; }
.pv-edge.is-key { stroke: var(--pv-accent); stroke-width: 2.5; }
.pv-edge.is-async { stroke-dasharray: 5 4; }
.pv-label { fill: var(--strong); font: 16px var(--sans); }
.pv-note { fill: var(--soft); font: 14px var(--sans); }
.pv-edge-label { fill: var(--soft); font: 14px var(--sans); paint-order: stroke; stroke: var(--bg); stroke-width: 5; stroke-linejoin: round; }
.pv-group-label { fill: var(--soft); font: 700 13px var(--sans); letter-spacing: .08em; text-transform: uppercase; paint-order: stroke; stroke: var(--bg); stroke-width: 6; stroke-linejoin: round; }
.pv-dot { fill: var(--soft); }
.pv-node-detail { fill: none; stroke: var(--soft); stroke-width: 1.5; }
.pv-graph { display: block; height: auto; margin-inline: auto; }
.pv-graph .is-dim { opacity: .2; }
.pv-graph .is-selectable { cursor: pointer; }
.pv-graph .is-selectable:focus-visible { outline: none; }
.pv-graph .is-selectable:focus-visible rect.pv-node { stroke: var(--pv-accent); stroke-width: 2.5; }
/* Selected is not the same mark as key: a filled, double-weight outline in the strong colour. */
.pv-graph [aria-pressed="true"] rect.pv-node { stroke: var(--strong); stroke-width: 3; fill: color-mix(in srgb, var(--pv-accent) 22%, var(--panel)); }
.pv-graph-hint { display: flex; flex-wrap: wrap; align-items: center; gap: 12px; color: var(--soft); font-size: .9rem; margin: 0 0 4px; }
.pv-graph-hint button { font-size: .85rem; padding: 3px 10px; }
.pv-legend { display: flex; flex-wrap: wrap; gap: 6px 20px; list-style: none; padding: 0; margin: 8px 0 0; color: var(--soft); font-size: .9rem; }
.pv-legend li { max-width: none; }
.pv-legend svg { vertical-align: middle; }
.pv-graph-error { color: var(--red); }
pre.mermaid { background: transparent; padding: 0; margin: 0; border-radius: 0; overflow: visible; }
.pv-boundary { fill: none; stroke: var(--soft); stroke-width: 1; stroke-dasharray: 5 5; }
.pv-columns { display: grid; gap: 24px; }
@media (min-width: 1000px) { .pv-columns { grid-template-columns: repeat(2, minmax(0, 1fr)); } }
.pv-columns .pv-diagram { --pv-min-width: 440px; }
.pv-kpis { display: grid; gap: 24px; }
@media (min-width: 1000px) { .pv-kpis { grid-template-columns: repeat(3, minmax(0, 1fr)); } }
.pv-kpi { border-top: 2px solid var(--line); padding-top: 16px; min-width: 0; }
/* State is a word and an arrow in .pv-delta as well as this edge colour. */
.pv-kpi[data-state="good"] { border-color: var(--green); }
.pv-kpi[data-state="bad"] { border-color: var(--red); }
.pv-kpi[data-state="warn"] { border-color: var(--yellow); }
.pv-kpi .value { display: block; color: var(--strong); font-size: 2.4rem; font-variant-numeric: tabular-nums; line-height: 1.2; margin: 8px 0 12px; }
.pv-kpi .value small { font-size: 1rem; color: var(--soft); }
.pv-kpi p { color: var(--soft); margin: 0; }
.pv-delta { display: inline-flex; align-items: baseline; gap: 6px; font-size: .9rem; font-variant-numeric: tabular-nums; border: 1px solid currentColor; border-radius: 4px; padding: 1px 8px; margin-bottom: 12px; color: var(--soft); }
.pv-delta::before { content: "→"; }
.pv-delta.up::before { content: "↑"; }
.pv-delta.down::before { content: "↓"; }
.pv-delta.good { color: var(--green); }
.pv-delta.bad { color: var(--red); }
.pv-delta.warn { color: var(--yellow); }
.pv-bar-row { display: grid; grid-template-columns: 6ch minmax(0, 1fr) 7ch; gap: 12px; align-items: center; margin: 8px 0; color: var(--soft); font-size: .9rem; }
.pv-bar-row meter { width: 100%; height: 14px; accent-color: var(--pv-accent); }
.pv-bar-row meter::-webkit-meter-bar { background: var(--panel); border: 1px solid var(--line); }
.pv-bar-row meter::-webkit-meter-optimum-value { background: var(--pv-accent); }
.pv-bar-row meter::-moz-meter-bar { background: var(--pv-accent); }
.pv-bar-row .num { text-align: right; font-variant-numeric: tabular-nums; }
.pv-chip { display: inline-block; border: 1px solid currentColor; border-radius: 4px; padding: 2px 7px; font-size: .8rem; }
.pv-chip.ok { color: var(--green); }
.pv-chip.risk { color: var(--red); }
.pv-chip.warn { color: var(--yellow); }
.pv-controls { display: flex; flex-wrap: wrap; align-items: center; gap: 12px; margin: 16px 0; }
.pv-controls button[aria-pressed="true"] { border-color: var(--pv-accent); color: var(--pv-accent); }
.pv-controls input[type="range"] { min-width: 120px; flex: 0 1 320px; accent-color: var(--pv-accent); padding: 0; }
.pv-panel { background: var(--panel); border: 1px solid var(--line); border-radius: 8px; padding: 16px 20px; }
.pv-grid { display: grid; gap: 12px; grid-template-columns: repeat(12, minmax(0, 1fr)); }
.pv-grid > * { grid-column: span 12; min-width: 0; }
@media (min-width: 1000px) { .pv-grid > .span-3 { grid-column: span 3; } .pv-grid > .span-4 { grid-column: span 4; } .pv-grid > .span-6 { grid-column: span 6; } .pv-grid > .span-8 { grid-column: span 8; } }
.pv-callout { border-left: 3px solid var(--pv-accent); background: var(--panel); border-radius: 0 6px 6px 0; padding: 12px 16px; margin: 16px 0; }
.pv-callout > :first-child { margin-top: 0; } .pv-callout > :last-child { margin-bottom: 0; }
.pv-sources { margin-top: 32px; padding-top: 16px; border-top: 1px solid var(--line); color: var(--soft); font-size: .85rem; overflow-wrap: anywhere; max-width: none; }
.pv-sources p { margin: 6px 0; }
/* As wide as its content needs, so a number stays near its row label; add .is-wide to fill the line. */
.pv-table { width: auto; max-width: 100%; }
.pv-table.is-wide { width: 100%; }
.pv-table th { color: var(--strong); }
.pv-table th, .pv-table td { padding: 12px 20px 12px 0; vertical-align: top; }
.pv-table th:last-child, .pv-table td:last-child { padding-right: 0; }
.pv-table .num { text-align: right; font-variant-numeric: tabular-nums; }
/* pv.chart */
.pv-chart { display: block; height: auto; max-width: 100%; }
.pv-chart-grid { stroke: var(--line); stroke-width: 1; }
.pv-chart-axis { stroke: var(--soft); stroke-width: 1.5; fill: none; }
.pv-chart-tick { fill: var(--soft); font: 14px var(--sans); font-variant-numeric: tabular-nums; }
.pv-chart-label { fill: var(--strong); font: 600 14px var(--sans); paint-order: stroke; stroke: var(--bg); stroke-width: 4; stroke-linejoin: round; }
.pv-chart-value { fill: var(--fg); font: 14px var(--sans); font-variant-numeric: tabular-nums; }
.pv-chart-line { fill: none; stroke-width: 2.5; stroke-linejoin: round; stroke-linecap: round; }
.pv-chart-line.is-dashed { stroke-dasharray: 6 5; }
.pv-chart-mark { stroke: var(--soft); stroke-width: 1.5; stroke-dasharray: 4 4; fill: none; }
.pv-chart-point { stroke: var(--bg); stroke-width: 2; }
.pv-sr { position: absolute; width: 1px; height: 1px; overflow: hidden; clip-path: inset(50%); white-space: nowrap; }
@media (prefers-reduced-motion: reduce) {
	.pv-figure *, .pv-controls * { animation: none !important; transition: none !important; }
}
${printCss(`
	.pv-controls, .pv-graph-hint { display: none; }
	.pv-scroll { overflow: visible; -webkit-mask-image: none !important; mask-image: none !important; }
	.pv-diagram { min-width: 0; }
	.pv-graph { max-width: 100% !important; width: auto !important; }
	.pv-figure > svg, .pv-scroll > svg, .pv-graph-host svg { max-height: 6.5in; }
	.pv-eyebrow { break-after: avoid; }
	/* Paper is narrower than the widths at which these go side by side. Said here so that the page is laid
	   out the same way when it measures itself for paper in a wide window (runtime.js, chart.js). */
	.pv-columns, .split, :root:not([data-pv-kind="dashboard"]) .pv-kpis { grid-template-columns: none; }
	.pv-grid > .span-3, .pv-grid > .span-4, .pv-grid > .span-6, .pv-grid > .span-8 { grid-column: span 12; }
`)}`;
