/** Shared visual primitives. Opt-in classes only; old page markup keeps its layout. */
export const COMPONENT_CSS = `
:root {
	--pv-accent: var(--cyan);
	--pv-space-1: 8px; --pv-space-2: 16px; --pv-space-3: 24px; --pv-space-4: 40px;
}
:focus-visible { outline: 2px solid var(--pv-accent); outline-offset: 4px; }
.split > *, .pv-columns > * { min-width: 0; }
.pv-lead { color: var(--soft); font-size: 1.15rem; line-height: 1.6; margin: 20px 0 24px; max-width: 75ch; }
.pv-lead strong { color: var(--strong); }
.pv-section { margin-top: var(--pv-space-4); }
.pv-section h2 { font-size: 1.45rem; line-height: 1.25; margin: 0 0 20px; }
.pv-eyebrow { color: var(--pv-accent); font: 0.78rem/1.5 var(--mono); letter-spacing: .08em; text-transform: uppercase; margin: 0 0 8px; }
.pv-figure { margin: 0; min-width: 0; }
.pv-figure figcaption { color: var(--soft); font-size: .9rem; line-height: 1.5; margin-top: 12px; max-width: 80ch; }
.pv-scroll { overflow-x: auto; padding: 12px 0; }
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
.pv-graph { display: block; height: auto; }
.pv-graph .is-dim { opacity: .2; }
.pv-graph .is-selectable { cursor: pointer; }
.pv-graph .is-selectable:focus-visible { outline: none; }
.pv-graph .is-selectable:focus-visible rect.pv-node, .pv-graph [aria-pressed="true"] rect.pv-node { stroke: var(--pv-accent); stroke-width: 2.5; }
.pv-legend { display: flex; flex-wrap: wrap; gap: 6px 20px; list-style: none; padding: 0; margin: 8px 0 0; color: var(--soft); font-size: .9rem; }
.pv-legend svg { vertical-align: middle; }
.pv-graph-error { color: var(--red); }
pre.mermaid { background: transparent; padding: 0; margin: 0; border-radius: 0; overflow: visible; }
.pv-boundary { fill: none; stroke: var(--soft); stroke-width: 1; stroke-dasharray: 5 5; }
.pv-columns { display: grid; gap: 24px; }
@media (min-width: 1000px) { .pv-columns { grid-template-columns: repeat(2, minmax(0, 1fr)); } }
.pv-columns .pv-diagram { --pv-min-width: 440px; }
.pv-kpis { display: grid; gap: 24px; }
@media (min-width: 1000px) { .pv-kpis { grid-template-columns: repeat(3, minmax(0, 1fr)); } }
.pv-kpi { border-top: 1px solid var(--line); padding-top: 16px; min-width: 0; }
.pv-kpi .value { display: block; color: var(--strong); font-size: 2.4rem; font-variant-numeric: tabular-nums; line-height: 1.2; margin: 8px 0 16px; }
.pv-kpi .value small { font-size: 1rem; color: var(--soft); }
.pv-kpi p { color: var(--soft); margin: 0; }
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
.pv-controls input[type="range"] { min-width: 120px; flex: 1; accent-color: var(--pv-accent); }
.pv-sources { margin-top: 32px; padding-top: 16px; border-top: 1px solid var(--line); color: var(--soft); font-size: .85rem; overflow-wrap: anywhere; }
.pv-sources p { margin: 6px 0; }
.pv-table { min-width: 640px; }
.pv-table th { color: var(--strong); }
.pv-table th, .pv-table td { padding: 12px 16px; vertical-align: top; }
.pv-table .num { text-align: right; font-variant-numeric: tabular-nums; }
@media (prefers-reduced-motion: reduce) {
	.pv-figure *, .pv-controls * { animation: none !important; transition: none !important; }
}
@media print {
	.pv-controls, header.pv span { display: none; }
	.pv-scroll { overflow: visible; }
	.pv-diagram { min-width: 0; }
}
`;
