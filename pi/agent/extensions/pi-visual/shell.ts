/**
 * The page shell: tokens, base and per-kind CSS, the Content-Security-Policy and
 * the document wrapped around a model-written body. No pi imports, no disk writes.
 *
 * One Dark is the default look. The same tokens have a light set that applies when
 * the reader's system asks for light and always when printing, so a page drawn with
 * tokens is legible on paper without any print-specific markup.
 */

import { readFileSync } from "node:fs";
import { COMPONENT_CSS, printCss } from "./components.ts";

const inline = (name: string) => {
	const source = readFileSync(new URL(`./${name}`, import.meta.url), "utf8");
	if (/<\/script/i.test(source)) throw new Error(`${name} must not contain a closing script tag`);
	return source;
};
/** In-page runtime (pv.file, pv.store, contents list, scroll regions, viewer bridge), then pv.graph and pv.chart. */
const RUNTIME_JS = inline("runtime.js");
const GRAPH_JS = inline("graph.js");
const CHART_JS = inline("chart.js");

/** Page kinds: each selects shell chrome, layout and which content rules the check applies. */
export const KINDS = ["explainer", "document", "dashboard", "deck", "app", "mock"] as const;
export type Kind = (typeof KINDS)[number];
export type Theme = "auto" | "dark" | "light";

/** Script origins a page may load from. */
export const CDN_ORIGINS = ["https://cdn.jsdelivr.net", "https://cdnjs.cloudflare.com", "https://unpkg.com"];

export const CSP = [
	"default-src 'none'",
	`script-src 'unsafe-inline' ${CDN_ORIGINS.join(" ")}`,
	`style-src 'unsafe-inline' ${CDN_ORIGINS.join(" ")} https://fonts.googleapis.com`,
	`font-src data: https://fonts.gstatic.com ${CDN_ORIGINS.join(" ")}`,
	`img-src data: blob: ${CDN_ORIGINS.join(" ")}`,
	"media-src data: blob:",
	`connect-src ${CDN_ORIGINS.join(" ")}`,
	"worker-src blob:",
	"base-uri 'none'",
	"form-action 'none'",
].join("; ");

/** One Dark, matching themes/one-dark-tmux.json. Every colour used for text is at least 4.5:1 on --bg and --panel. */
export const DARK_TOKENS = {
	bg: "#282c34", panel: "#30343c", line: "#3e4451", fg: "#abb2bf", strong: "#dcdfe4",
	soft: "#9aa2af", muted: "#5c6370", red: "#e48188", green: "#98c379", yellow: "#e5c07b",
	blue: "#61afef", purple: "#cb83e0", cyan: "#56b6c2", orange: "#d19a66",
};
/** One Light, darkened where needed so the same roles hold 4.5:1 on a light page and on paper. */
export const LIGHT_TOKENS = {
	bg: "#fafafa", panel: "#eeeef0", line: "#d3d4d9", fg: "#383a42", strong: "#1b1d23",
	soft: "#5a5f6a", muted: "#a0a1a7", red: "#b6453a", green: "#3b773a", yellow: "#806200",
	blue: "#3665cb", purple: "#a626a4", cyan: "#0172a2", orange: "#a4500e",
};
/** Tokens that may colour text. --muted and --line are decoration only. */
export const TEXT_TOKENS = ["fg", "strong", "soft", "red", "green", "yellow", "blue", "purple", "cyan", "orange"] as const;

const vars = (tokens: Record<string, string>) => Object.entries(tokens).map(([name, value]) => `--${name}: ${value};`).join(" ");

const TOKEN_CSS = `
:root {
	color-scheme: dark;
	${vars(DARK_TOKENS)}
	--sans: -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif;
	--mono: "JetBrainsMono Nerd Font", "JetBrains Mono", ui-monospace, monospace;
	--pv-measure: 56ch;
}
@media (prefers-color-scheme: light) { :root:not([data-pv-theme="dark"]) { color-scheme: light; ${vars(LIGHT_TOKENS)} } }
:root[data-pv-theme="light"] { color-scheme: light; ${vars(LIGHT_TOKENS)} }
${printCss(`:root, :root[data-pv-theme] { color-scheme: light; ${vars(LIGHT_TOKENS)} }`)}
`;

/** Element defaults for every kind but mock. Low specificity (:where) wherever a page is likely to override. */
const BASE_CSS = `
* { box-sizing: border-box; }
html, body { margin: 0; background: var(--bg); color: var(--fg); }
html { scroll-padding-top: 16px; }
body { font: 16px/1.55 var(--sans); padding: 16px; max-width: 1400px; margin: 0 auto; overflow-x: hidden; }
@media (min-width: 1000px) { body { padding: 24px 32px 48px; } }
main { display: block; }
/* Visual beside a side panel (controls, legend, details) when there is room for both; stacked below 1200px. */
.split { display: grid; gap: 16px; }
@media (min-width: 1200px) { .split { grid-template-columns: minmax(0, 1fr) 320px; align-items: start; } }
header.pv { display: flex; flex-wrap: wrap; justify-content: space-between; align-items: baseline; gap: 4px 24px;
	border-bottom: 1px solid var(--line); margin-bottom: 20px; padding-bottom: 12px; }
header.pv h1 { font-size: 1.9rem; line-height: 1.15; letter-spacing: -0.015em; font-weight: 650; margin: 0; color: var(--strong); text-wrap: balance; max-width: 30ch; }
header.pv .pv-meta { color: var(--soft); font-size: 0.85rem; white-space: nowrap; margin: 0; }
header.pv .pv-meta a { color: var(--soft); }
a { color: var(--blue); }
h2, h3, h4 { color: var(--strong); text-wrap: balance; }
h2 { font-size: 1.45rem; line-height: 1.25; margin: 40px 0 16px; }
h3 { font-size: 1.1rem; line-height: 1.3; margin: 28px 0 8px; }
:where(main) :where(p, li, dd, blockquote) { max-width: var(--pv-measure); text-wrap: pretty; }
:where(table, figure, .pv-kpi, .pv-panel, .pv-columns, .pv-slide) :where(p, li, dd) { max-width: none; }
:where(figure .split, figure .pv-columns) :where(p, li, dd) { max-width: var(--pv-measure); }
code, pre, kbd { font-family: var(--mono); font-size: 0.9em; }
pre { background: var(--panel); padding: 12px; border-radius: 6px; overflow-x: auto; }
canvas, img, video { max-width: 100%; height: auto; }
svg { max-width: 100%; }
/* Unstyled SVG text takes the page colour instead of black; a fill attribute, a class or a style still wins. */
:where(svg text:not([fill]):not([fill] *)) { fill: var(--fg); }
table { border-collapse: collapse; }
th, td { border-bottom: 1px solid var(--line); padding: 6px 8px; text-align: left; }
button, select, input, textarea { font: inherit; color: var(--strong); background: var(--panel);
	border: 1px solid var(--line); border-radius: 6px; padding: 6px 10px; }
select, input, textarea { max-width: 100%; }
button { cursor: pointer; }
blockquote { margin: 20px 0; padding: 4px 0 4px 18px; border-left: 3px solid var(--pv-accent); color: var(--strong); font-size: 1.05em; }
blockquote > :first-child { margin-top: 0; }
blockquote > :last-child { margin-bottom: 0; }
blockquote cite, blockquote footer { display: block; margin-top: 8px; color: var(--soft); font-size: .9em; font-style: normal; }
fieldset { border: 1px solid var(--line); border-radius: 8px; padding: 12px 16px 16px; margin: 16px 0; min-width: 0; }
legend { padding: 0 6px; color: var(--soft); font-size: .9rem; }
button:hover { border-color: var(--soft); }
details > summary { cursor: pointer; color: var(--strong); }
hr { border: 0; border-top: 1px solid var(--line); margin: 32px 0; }
.pv-toc { margin: 0 0 24px; font-size: .9rem; color: var(--soft); }
.pv-toc ol { list-style: none; display: flex; flex-wrap: wrap; gap: 4px 20px; padding: 0; margin: 0; counter-reset: toc; }
.pv-toc li { max-width: none; counter-increment: toc; }
.pv-toc li::before { content: counter(toc) " "; color: var(--muted); font-variant-numeric: tabular-nums; }
.pv-toc a { color: var(--soft); text-decoration: none; }
.pv-toc a:hover, .pv-toc a:focus-visible { color: var(--strong); text-decoration: underline; }
.pv-top { display: inline-block; margin-top: 40px; color: var(--soft); font-size: .85rem; }
${printCss(`
	body { max-width: none; padding: 0; overflow: visible; font-size: 11pt; }
	header.pv .pv-nav, header.pv .pv-nav a, .pv-toc, .pv-top { display: none; }
	a { color: inherit; }
	h2, h3, h4 { break-after: avoid; }
	table, pre, .pv-kpi, .pv-callout, blockquote, li { break-inside: avoid; }
	figure { break-inside: avoid; }
	figcaption { break-before: avoid; }
	/* Canvas pixels and Mermaid colours were resolved for the screen theme: keep their backdrop so they stay legible. */
	[data-pv-rendered="dark"] :is(canvas, .mermaid svg, .pv-keep-dark) { background: #282c34 !important; print-color-adjust: exact; -webkit-print-color-adjust: exact; border-radius: 6px; }
`)}
`;

/** Layout and chrome that differ by kind. */
const KIND_CSS = `
/* document: a reading column with figures and tables wider than the text. */
[data-pv-kind="document"] body { max-width: 1120px; font-size: 17px; line-height: 1.65; }
[data-pv-kind="document"] header.pv { display: block; border-bottom: 0; margin: 24px auto 8px; max-width: 46rem; padding: 0; }
[data-pv-kind="document"] header.pv h1 { font-size: 2.5rem; max-width: 22ch; }
[data-pv-kind="document"] header.pv .pv-meta { margin-top: 10px; }
[data-pv-kind="document"] main > :where(*), [data-pv-kind="document"] main > section > :where(*) { max-width: 46rem; margin-left: auto; margin-right: auto; }
[data-pv-kind="document"] main > :where(section), [data-pv-kind="document"] main > :where(figure, .pv-scroll, table, .split, .pv-columns, .pv-kpis, .pv-wide),
[data-pv-kind="document"] main > section > :where(figure, .pv-scroll, table, .split, .pv-columns, .pv-kpis, .pv-wide) { max-width: none; }
/* A wide figure spans the page; its caption stays with the text column it belongs to. */
[data-pv-kind="document"] main :where(figure) > figcaption { max-width: var(--pv-measure); margin-inline: auto; }
[data-pv-kind="document"] main > :where(table), [data-pv-kind="document"] main > section > :where(table) { max-width: 100%; }
[data-pv-kind="document"] .pv-lead { font-size: 1.3rem; }
[data-pv-kind="document"] .pv-toc { border-left: 2px solid var(--line); padding-left: 16px; }
[data-pv-kind="document"] .pv-toc ol { display: block; }
[data-pv-kind="document"] .pv-toc li { margin: 4px 0; }
[data-pv-kind="document"] h2 { font-size: 1.6rem; margin-top: 48px; }
/* dashboard: dense, full width, tiles as panels. */
[data-pv-kind="dashboard"] body { max-width: 1680px; padding-top: 16px; line-height: 1.4; }
[data-pv-kind="dashboard"] header.pv { margin-bottom: 16px; padding-bottom: 8px; }
[data-pv-kind="dashboard"] header.pv h1 { font-size: 1.35rem; max-width: none; letter-spacing: 0; }
[data-pv-kind="dashboard"] h2 { font-size: 1rem; text-transform: uppercase; letter-spacing: .06em; color: var(--soft); margin: 24px 0 10px; }
[data-pv-kind="dashboard"] .pv-kpis { grid-template-columns: repeat(auto-fit, minmax(220px, 1fr)); gap: 12px; }
[data-pv-kind="dashboard"] .pv-kpi { background: var(--panel); border: 1px solid var(--line); border-radius: 8px; padding: 14px 16px; }
[data-pv-kind="dashboard"] .pv-kpi .value { font-size: 2rem; margin: 4px 0 8px; }
[data-pv-kind="dashboard"] .pv-figure { background: var(--panel); border: 1px solid var(--line); border-radius: 8px; padding: 14px 16px; }
[data-pv-kind="dashboard"] :where(.pv-figure, .pv-kpis, .pv-columns, .pv-scroll, table) + :where(.pv-figure, .pv-kpis, .pv-columns, .pv-scroll, table) { margin-top: 12px; }
[data-pv-kind="dashboard"] .pv-columns { gap: 12px; }
[data-pv-kind="dashboard"] .pv-figure .pv-edge-label, [data-pv-kind="dashboard"] .pv-figure .pv-group-label, [data-pv-kind="dashboard"] .pv-figure .pv-chart-label { stroke: var(--panel); }
/* app: a small tool. Compact header, centred panel, roomier controls. */
[data-pv-kind="app"] body { max-width: 980px; }
[data-pv-kind="app"] header.pv h1 { font-size: 1.5rem; }
[data-pv-kind="app"] :where(button, select, input, textarea) { padding: 8px 12px; }
[data-pv-kind="app"] :where(label) { color: var(--soft); }
/* deck: one slide per screen. The shell prints no header; the first slide carries the title. */
[data-pv-kind="deck"] body { max-width: none; padding: 0; overflow: hidden; height: 100vh; }
[data-pv-kind="deck"] main { height: 100vh; overflow-y: auto; scroll-snap-type: y mandatory; }
[data-pv-kind="deck"] .pv-slide { min-height: 100vh; scroll-snap-align: start; display: flex; flex-direction: column; justify-content: center; gap: 20px;
	padding: 6vh 8vw; border-bottom: 1px solid var(--line); }
[data-pv-kind="deck"] .pv-slide > * { margin: 0; }
[data-pv-kind="deck"] .pv-slide h1 { font-size: clamp(2.6rem, 5.2vw, 4.4rem); line-height: 1.05; letter-spacing: -0.02em; color: var(--strong); text-wrap: balance; max-width: 18ch; }
[data-pv-kind="deck"] .pv-slide h2 { font-size: clamp(2rem, 3.6vw, 3rem); line-height: 1.1; letter-spacing: -0.015em; max-width: 24ch; }
[data-pv-kind="deck"] .pv-slide :where(p, li) { font-size: clamp(1.15rem, 1.7vw, 1.6rem); line-height: 1.45; max-width: 52ch; }
[data-pv-kind="deck"] .pv-slide .pv-figure figcaption { font-size: 1rem; }
[data-pv-kind="deck"] .pv-deck-count { position: fixed; left: 20px; bottom: 14px; color: var(--soft); font: .8rem var(--mono); }
/* In the check's images the slides are stacked, so every one of them is in the picture. */
[data-pv-kind="deck"][data-pv-check] body, [data-pv-kind="deck"][data-pv-check] main { height: auto; overflow: visible; }
[data-pv-kind="deck"][data-pv-check] .pv-deck-count { display: none; }
/* Paper: one slide per landscape sheet. The page box is 10in by 7.5in, so a 4:3 slide fills it exactly. */
@page deck { size: 11in 8.5in; margin: 0.5in; }
${printCss(`
	[data-pv-kind="deck"] body, [data-pv-kind="deck"] main { height: auto; overflow: visible; page: deck; }
	[data-pv-kind="deck"] .pv-slide { min-height: 0; height: auto; aspect-ratio: 4 / 3; overflow: hidden; break-after: page; break-inside: avoid; border: 0; padding: 4% 6%; }
	[data-pv-kind="deck"] .pv-deck-count { display: none; }
`)}
`;

/** A mock is the author's canvas: tokens and opt-in classes are available, nothing is painted or padded by the shell. */
const MOCK_CSS = `
* { box-sizing: border-box; }
:root { color-scheme: light; }
html, body { margin: 0; }
body { font: 16px/1.5 var(--sans); }
`;

function escapeHtml(text: string): string {
	return text.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
}

/** Local date and time pieces for file names (2026-10-17-1432) and headers (2026-10-17 14:32). */
export function clock(now: Date): { date: string; hh: string; mm: string } {
	const pad = (n: number) => String(n).padStart(2, "0");
	return {
		date: `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`,
		hh: pad(now.getHours()),
		mm: pad(now.getMinutes()),
	};
}

export interface ShellInput {
	id: string;
	version: number;
	title: string;
	summary?: string;
	kind: Kind;
	theme?: Theme;
	/** Body markup with file references already resolved. */
	body: string;
	/** Text files a page reads with pv.file(name): name to contents. */
	data?: Record<string, string>;
	now: Date;
}

/** JSON for a <script type="application/json"> block: no "<" survives, so no tag can end the block early. */
export function jsonForScript(value: unknown): string {
	return JSON.stringify(value).replace(/</g, "\\u003c").replace(/\u2028/g, "\\u2028").replace(/\u2029/g, "\\u2029");
}

export function pageShell(input: ShellInput): string {
	const title = escapeHtml(input.title);
	const { date, hh, mm } = clock(input.now);
	const kind = input.kind;
	const css = kind === "mock" ? `${TOKEN_CSS}${MOCK_CSS}${COMPONENT_CSS}` : `${TOKEN_CSS}${BASE_CSS}${KIND_CSS}${COMPONENT_CSS}`;
	const theme = input.theme && input.theme !== "auto" ? ` data-pv-theme="${input.theme}"` : "";
	const header = kind === "mock" || kind === "deck"
		? ""
		: `<header class="pv"><h1>${title}</h1><p class="pv-meta"><time datetime="${input.now.toISOString()}">${date} ${hh}:${mm}</time> · v${input.version}<span class="pv-nav"> · <a href="index.html" target="_top">all pages</a></span></p></header>\n`;
	const data = Object.entries(input.data ?? {})
		.map(([name, text]) => `<script type="application/json" data-pv-file="${escapeHtml(name)}">${jsonForScript(text)}</script>`)
		.join("\n");
	return `<!doctype html>
<html lang="en" data-pv-kind="${kind}"${theme}>
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta http-equiv="Content-Security-Policy" content="${CSP}">
<title>${title}</title>
${input.summary ? `<meta name="description" content="${escapeHtml(input.summary)}">\n` : ""}<meta name="pv-page" content="${escapeHtml(input.id)}">
<meta name="pv-version" content="${input.version}">
<meta name="pv-kind" content="${kind}">
<style>${css}</style>
<script>${RUNTIME_JS}</script>
<script>${GRAPH_JS}</script>
<script>${CHART_JS}</script>
</head>
<body id="top">
${header}${data ? `${data}\n` : ""}${BAKED_MARK}
<main>
${input.body}
</main>
<script>pv.__ready()</script>
</body>
</html>
`;
}

/**
 * Where the check writes what it rendered (laid-out graphs, Mermaid SVG), so the
 * saved page draws them without a network. Replaced in place; see check.ts.
 */
export const BAKED_MARK = "<!--pv-baked-->";

export { escapeHtml, TOKEN_CSS, BASE_CSS };
