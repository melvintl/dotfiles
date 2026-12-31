/**
 * The browser check, on real pages through the real pipeline (saveVisual + checkVisual).
 * Needs Chrome. Without one the section is skipped, unless PI_VISUAL_CHECK=1 (CI) demands it.
 */
import { existsSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { lintBody, saveVisual, type Kind } from "../core.ts";
import { checkMessage, checkVisual, foldFindings, type VisualCheck } from "../check.ts";
import { check, section, state, tempDir } from "./harness.ts";

const HERE = dirname(fileURLToPath(import.meta.url));
const ROOT = dirname(HERE);

function body(file: string): { title: string; summary?: string; html: string } {
	const raw = readFileSync(file, "utf8");
	const head = /^<!--\s*title:\s*(.*?)(?:\s*\|\s*summary:\s*(.*?))?\s*-->\n/.exec(raw);
	return { title: head?.[1] ?? basename(file, ".html"), summary: head?.[2], html: head ? raw.slice(head[0].length) : raw };
}

export async function run(): Promise<void> {
	section("check: when no browser check can run");
	const dir = tempDir("check");
	const plain = saveVisual(dir, { title: "Plain", html: "<p>x</p>" });
	const env = { check: process.env.PI_VISUAL_CHECK, browser: process.env.PI_VISUAL_BROWSER };
	const restore = () => {
		if (env.check === undefined) delete process.env.PI_VISUAL_CHECK; else process.env.PI_VISUAL_CHECK = env.check;
		if (env.browser === undefined) delete process.env.PI_VISUAL_BROWSER; else process.env.PI_VISUAL_BROWSER = env.browser;
	};
	try {
		process.env.PI_VISUAL_CHECK = "0";
		const off = await checkVisual(plain.file);
		check(off.status === "skipped" && off.skipKind === "disabled" && /Do not claim browser verification/.test(checkMessage(off)), "PI_VISUAL_CHECK=0 skips, and the message says not to claim verification");
		process.env.PI_VISUAL_CHECK = "1";
		process.env.PI_VISUAL_BROWSER = join(dir, "missing-chrome");
		const missing = await checkVisual(plain.file);
		check(missing.status === "skipped" && missing.skipKind === "unavailable" && missing.screenshots.length === 0 && existsSync(plain.file), "a missing browser is a skip that keeps the page");
		process.env.PI_VISUAL_BROWSER = process.execPath;
		const broken = await checkVisual(plain.file);
		check(broken.status === "skipped" && broken.skipKind === "failed", "a program that is not a browser is a failed check, not a missing browser", broken);
	} finally {
		restore();
	}
	const aborted = new AbortController();
	aborted.abort();
	const cancelled = await checkVisual(plain.file, aborted.signal);
	check(cancelled.status === "skipped" && cancelled.skipKind === "cancelled", "a cancelled check reports a skip");
	check(foldFindings([[2, "g", "a"], [2, "g", "b"], [0, "first", "x", "do y"], [2, "g", "c"], [2, "g", "d"], [2, "g", "e"]]).join("|") === "first: x. Fix: do y|5× g: a; b; c; d (+1 more)", "findings are ordered by severity and repeats fold into one line", foldFindings([[2, "g", "a"], [2, "g", "b"], [0, "first", "x", "do y"], [2, "g", "c"], [2, "g", "d"], [2, "g", "e"]]));

	const probe = await checkVisual(plain.file, undefined, { captures: "none" });
	if (probe.status === "skipped") {
		const required = process.env.PI_VISUAL_CHECK === "1" || Boolean(process.env.PI_VISUAL_BROWSER);
		check(!required, `a browser is required here and the check was skipped: ${probe.reason}`);
		state.skipped.push(`browser checks (${probe.reason})`);
		return;
	}

	const run1 = async (input: { title: string; summary?: string; html: string }, kind?: Kind, captures: "all" | "first" | "none" = "none"): Promise<{ result: VisualCheck; file: string; message: string }> => {
		const saved = saveVisual(dir, { ...input, kind });
		const result = await checkVisual(saved.file, undefined, { outDir: join(dir, "_pv", saved.id, "captures"), captures });
		return { result, file: saved.file, message: checkMessage(result) };
	};
	const page = (html: string, kind?: Kind) => run1({ title: "Probe page", html }, kind);
	const clean = (label: string, got: { result: VisualCheck }) => check(got.result.status === "checked" && got.result.issues.length === 0, label, got.result.issues.length ? got.result.issues : got.result.reason);
	const reports = (label: string, got: { result: VisualCheck; message: string }, ...patterns: RegExp[]) => {
		const missing = patterns.filter((pattern) => !got.result.issues.some((issue) => pattern.test(issue)));
		check(got.result.status === "checked" && missing.length === 0, label, missing.length ? `missing ${missing.join(" , ")} in ${JSON.stringify(got.result.issues)}` : got.result.reason);
		check(got.result.issues.every((issue) => got.message.includes(issue)), `${label}: every issue is in the text the model reads`);
	};

	section("check: the skill's own templates and good pages are clean");
	const KIND_OF: Record<string, Kind> = { metrics: "dashboard", report: "document", deck: "deck", tool: "app", mock: "mock" };
	for (const name of readdirSync(join(ROOT, "skills", "visual", "templates")).filter((file) => file.endsWith(".html")).sort()) {
		const got = await run1(body(join(ROOT, "skills", "visual", "templates", name)), KIND_OF[name.slice(0, -5)]);
		clean(`template ${name}: no issues`, got);
		check(got.result.selfContained === true, `template ${name}: draws with the network cut`, got.result.notes);
	}
	for (const name of ["output/01-system", "output/02-comparison", "output/04-stepper", "output/05-graph", "output/07-interactive", "output/11-good-chart", "output/12-good-sequence", "agent/p1-system", "agent/p2-compare", "agent/p3-metrics", "agent/p4-flow", "agent/p5-tool", "agent/e1-prose-details", "agent/e4-escaped-tags", "agent/e5-tag-in-script", "agent/e6-header-thead"]) {
		clean(`fixture ${name}: no issues`, await run1(body(join(HERE, "fixtures", `${name}.html`))));
	}
	let rejected = "";
	try { saveVisual(dir, body(join(HERE, "fixtures", "agent", "p1-system-rejected.html"))); } catch (error) { rejected = (error as Error).message; }
	check(!rejected, "a body with tag names inside a script string (once refused) is accepted", rejected);

	section("check: what it must catch");
	const blind = await run1(body(join(HERE, "fixtures", "output", "10-blind-contrast-clip.html")), undefined, "all");
	reports("contrast, clipping and overlap", blind, /low contrast text: .*Muted label 2\.5:1/, /low contrast text: .*Invisible on panel/, /text is cut off by its box: .*Clipped card.*Clipped line/, /text overlaps text: .*Overlapping HTML label/, /page overflows horizontally/);
	check(blind.result.notes.some((note) => /light\/print palette/.test(note)), "the light palette is checked too", blind.result.notes);
	check(blind.result.captions.some((caption) => /1024px.*light/.test(caption)) && blind.result.captions[0].includes("as the reader sees it") && blind.result.screenshots.every((file) => existsSync(file)), "images show the page as the reader sees it, and a small-laptop light view", blind.result.captions);
	const many = await run1(body(join(HERE, "fixtures", "agent", "e2-many-issues.html")));
	reports("many issues", many, /^JavaScript: ReferenceError/, /label below 12px/, /accessible name/);
	check(/^JavaScript/.test(many.result.issues[0]) && many.result.issues.length <= 8, "errors come first and 40 repeats are a handful of lines", many.result.issues.map((issue) => issue.slice(0, 40)));
	reports("an <h1> in the body", await run1(body(join(HERE, "fixtures", "agent", "e3-own-h1.html"))), /own <h1>/);
	reports("long prose in an explainer", await run1(body(join(HERE, "fixtures", "agent", "e1-prose-open.html"))), /more than 150 words/);
	reports("pv.graph spec mistakes", await run1(body(join(HERE, "fixtures", "agent", "e7-graph-errors.html"))), /unknown node "b"/, /spec\.label is required/, /no element matches #g3-missing/);
	const report = await run1(body(join(HERE, "fixtures", "output", "06-report.html")));
	reports("a line through a box, a label on a line", report, /line passes through a box/, /text sits on a line/);
	check(!report.result.issues.some((issue) => /pv\.graph layout/.test(issue)), "pv.graph's own layout of that page is not an issue", report.result.issues);
	// The flow starts at checkVisual(file): it must sit above or left of everything it leads to.
	const baked = JSON.parse(/<script type="application\/json" id="pv-baked">(.*?)<\/script>/s.exec(readFileSync(report.file, "utf8"))?.[1] ?? "{}");
	const drawing: string = (Object.values(baked.graphs ?? {})[0] as { html: string }[] | undefined)?.[0]?.html ?? "";
	const at = (id: string) => { const m = new RegExp(`data-id="${id}"><rect[^>]* x="([\\d.]+)" y="([\\d.]+)"`).exec(drawing); return m ? { x: Number(m[1]), y: Number(m[2]) } : undefined; };
	const start = at("cv");
	const rest = ["p390", "p1280", "ins", "hide"].map(at);
	check(start && rest.every((node) => node && (node.y > start.y || node.x > start.x)), "pv.graph puts the first node above or left of the steps it leads to", { start, rest });
	const drawnWidth = Number(/viewBox="0 0 ([\d.]+)/.exec(drawing)?.[1] ?? 0);
	check(drawnWidth >= 606, `and the drawing fills at least half of the 1212px figure (${drawnWidth}px)`);

	// A2-1, A2-10, O2-7: two edges between one pair, cycles, a state machine. Labels go beside their line.
	const pairs = await run1(body(join(HERE, "fixtures", "graph", "pairs-and-cycles.html")));
	clean("pv.graph with a two-way pair, a returning cycle, a tree, a state machine and a pipeline: no issues", pairs);
	const pairsBaked = JSON.parse(/<script type="application\/json" id="pv-baked">(.*?)<\/script>/s.exec(readFileSync(pairs.file, "utf8"))?.[1] ?? "{}");
	const struck: string[] = [];
	let labelCount = 0;
	for (const variants of Object.values(pairsBaked.graphs ?? {}) as { html: string }[][]) {
		for (const { html } of variants) {
			const segments: number[][] = [];
			for (const path of html.matchAll(/<path class="pv-edge[^"]*" d="M([^"]+)"/g)) {
				const points = path[1].split("L").map((pair) => pair.trim().split(" ").map(Number));
				for (let i = 1; i < points.length; i++) segments.push([...points[i - 1], ...points[i]]);
			}
			for (const label of html.matchAll(/<text class="pv-edge-label" x="([\d.]+)" y="([\d.]+)"[^>]*>(.*?)<\/text>/g)) {
				labelCount++;
				const lines = [...label[3].matchAll(/<tspan[^>]*>([^<]*)<\/tspan>/g)].map((match) => match[1]);
				// A cautious box for the words: 6px per character is narrower than any 14px label draws.
				const half = Math.max(...lines.map((line) => line.length)) * 6 / 2;
				const box = { left: Number(label[1]) - half, right: Number(label[1]) + half, top: Number(label[2]) - 10, bottom: Number(label[2]) + (lines.length - 1) * 18 + 3 };
				if (segments.some(([x1, y1, x2, y2]) => Math.max(x1, x2) > box.left && Math.min(x1, x2) < box.right && Math.max(y1, y2) > box.top && Math.min(y1, y2) < box.bottom)) struck.push(lines.join(" "));
			}
		}
	}
	check(labelCount >= 20 && struck.length === 0, `no edge runs through any of the ${labelCount} edge labels pv.graph placed`, struck);
	// A3-1: a class of ordinary graphs, most with replies (the reviewer's eight and eight more), each as written
	// and with the other direction. None may report an issue: where a label finds no clear place beside its
	// line, pv.graph lays the graph out again with the labels as part of the layout.
	const ordinary = JSON.parse(readFileSync(join(HERE, "fixtures", "graph", "ordinary.json"), "utf8")) as { name: string; spec: { direction?: string } }[];
	const ordinaryBad: string[] = [];
	for (const { name, spec } of ordinary) {
		for (const direction of [spec.direction, spec.direction === "down" ? "right" : "down"]) {
			const drawn = { ...spec, direction, label: `${name}.` };
			const got = await page(`<p class="pv-lead"><strong>${name}.</strong> Each arrow is one message.</p><figure class="pv-figure"><div id="g"></div><figcaption>Each arrow is one message or transition named on it.</figcaption></figure><script>pv.graph("#g", ${JSON.stringify(drawn)});</script>`);
			if (got.result.status !== "checked" || got.result.issues.length) ordinaryBad.push(`${name} (${direction ?? "direction not set"}): ${got.result.issues.join(" | ").slice(0, 260) || got.result.reason}`);
		}
	}
	check(ordinaryBad.length === 0, `${ordinary.length} ordinary graphs with replies, each in two directions, pass the check`, ordinaryBad);
	// O3-1: small values get ticks that differ; a format that rounds them to one text is reported.
	const fig = (spec: string) => `<p class="pv-lead"><strong>Error rate stayed under half a percent.</strong> Daily share of failed requests.</p><figure class="pv-figure" id="c"><figcaption>Share of requests that failed, by day.</figcaption></figure><script>pv.chart("#c", ${spec});</script>`;
	const smallValues = `label: "Error rate", x: ["Mon", "Tue", "Wed", "Thu"], series: [{ name: "errors", values: [0.001, 0.002, 0.004, 0.003] }]`;
	clean("a chart of values from 0.001 to 0.004 with the default format: no issues", await page(fig(`{ ${smallValues} }`)));
	reports("a y.format that prints every tick as the same text", await page(fig(`{ ${smallValues}, y: { format: (v) => String(Math.round(v)) } }`)), /axis ticks repeat/, /"0", "0"/, /y\.format/);
	// O3-6: more series than colours is said, not drawn silently.
	reports("nine series on seven colours", await page(fig(`{ label: "Requests by region", x: ["Mon", "Tue", "Wed"], series: Array.from({ length: 9 }, (_, i) => ({ name: "region " + (i + 1), values: [10 + i * 7, 14 + i * 7, 12 + i * 7] })) }`)), /9 series and 7 colours/, /Other/);
	// A3-2: a CDN address shown to the reader is not a dependency; the same address in a script is.
	const shownSource = `<p class="pv-lead"><strong>Pin library versions.</strong> An address such as <code>https://cdn.jsdelivr.net/npm/chart.js</code> follows every new release.</p><p title="the id = 5 rule" aria-label="A <div> and a <table>">One.</p><p title="the id = 5 rule">Two.</p>`;
	const shownSaved = saveVisual(dir, { title: "Shown URL", kind: "document", html: shownSource });
	const shown = await checkVisual(shownSaved.file, undefined, { captures: "none", source: shownSource, lint: lintBody(shownSource) });
	check(shown.status === "checked" && shown.issues.length === 0, "a CDN address inside <code>, and tag names and \"id =\" inside attribute values, are not reported", shown.issues);
	// O3-2: a hidden table that widens the page is reported (pv.chart's own no longer does: it is clipped in a block).
	reports("a table hidden with .pv-sr that still widens the page", await page(`<p class="pv-lead"><strong>Hidden table.</strong> It is off screen and still as wide as its text.</p><figure class="pv-figure"><svg viewBox="0 0 200 60" role="img" aria-label="Two boxes"><rect x="10" y="10" width="60" height="40" fill="none" stroke="currentColor"/><text x="20" y="35" fill="currentColor">A</text></svg><figcaption>Two boxes.</figcaption></figure><table class="pv-sr" style="left: 900px"><tr><td>${"a very long cell that cannot wrap ".repeat(12)}</td></tr></table>`), /page overflows horizontally/);
	// A4-1: with direction left out, the drawing with nothing to report is chosen over the one with something.
	const trust = JSON.parse(readFileSync(join(HERE, "fixtures", "graph", "zones-reply.json"), "utf8")) as { name: string; spec: Record<string, unknown> };
	const trustPage = (spec: Record<string, unknown>) => page(`<p class="pv-lead"><strong>${trust.name}.</strong> Each arrow is one message.</p><figure class="pv-figure"><div id="g"></div><figcaption>Each arrow is one message named on it.</figcaption></figure><script>pv.graph("#g", ${JSON.stringify({ ...spec, label: `${trust.name}.` })});</script>`);
	clean("two zones and a third-party reply, direction left out: no issues", await trustPage(trust.spec));
	// A2-7, A2-8: what the browser blocks is reported in plain words with the fix, and source-level slips are issues.
	const blocked = await page('<p>x</p><img src="shot.png" alt="a"><img src="https://example.invalid/a.png" alt="b"><link rel="stylesheet" href="https://example.invalid/a.css"><script src="https://example.invalid/a.js"></script><script>fetch("https://example.invalid/data.json").catch(() => {});</script>');
	reports("blocked resources", blocked, /an image file is referenced but not attached.*shot\.png.*files: \[\{path/s, /a remote image is blocked.*pv-file:/s, /a stylesheet from outside the page.*<style>/s, /a script from a host that is not allowed.*libraries\.md/s, /the page tries to fetch from the network.*pv\.json/s);
	check(!blocked.result.issues.some((issue) => /Content Security Policy/.test(issue)), "and none of them is the browser's raw policy text", blocked.result.issues);
	const thrown = await page('<p>one</p>\n<p>two</p>\n<script>\nconst a = 1;\nundefinedThing.call();\n</script>');
	reports("a script error", thrown, /undefinedThing is not defined.*line 5 of the body source/s);
	const noSlides = await page("<h2>Agenda</h2><p>No slide here.</p>", "deck");
	reports("a deck without a .pv-slide", noSlides, /a deck has no slides/);
	const sloppySource = '<div id="a"><p id="a">twice</p>\n<script src="https://cdn.jsdelivr.net/npm/chart.js@4"></script>';
	const sloppySaved = saveVisual(dir, { title: "Sloppy source", html: sloppySource });
	const sloppy = await checkVisual(sloppySaved.file, undefined, { captures: "none", source: sloppySource, lint: lintBody(sloppySource) });
	check(sloppy.issues.some((issue) => /an id is used more than once: "a" ×2/.test(issue)) && sloppy.issues.some((issue) => /1 <div> is never closed/.test(issue)) && sloppy.issues.some((issue) => /a library version is not exact: \S*chart\.js@4 /.test(issue)), "a repeated id, an unclosed <div> and a library URL without an exact version are issues", sloppy.issues);
	// O2-14: the layout report itself. A drawing that cannot fit is an issue with advice the caller can follow.
	const tooWide = await run1(body(join(HERE, "fixtures", "graph", "too-wide.html")));
	reports("a pv.graph drawing wider than its figure", tooWide, /pv\.graph layout: the drawing is \d+px wide and the figure has \d+px.*Fix: set direction: "down"/);
	const bakedOf = (file: string) => JSON.parse(/<script type="application\/json" id="pv-baked">(.*?)<\/script>/s.exec(readFileSync(file, "utf8"))?.[1] ?? "{}") as { graphs?: Record<string, { room: number; html: string }[]> };
	const map = await run1(body(join(HERE, "fixtures", "output", "05-graph.html")));
	const mapDrawing = Object.values(bakedOf(map.file).graphs ?? {})[0]?.find((variant) => variant.room > 1100)?.html ?? "";
	const mapWidth = Number(/viewBox="0 0 ([\d.]+)/.exec(mapDrawing)?.[1] ?? 9999);
	check(mapWidth <= 1212 && !map.result.notes.some((note) => /scrolls sideways at 1280px/.test(note)), `the 15-node map (fixture 05-graph) is laid out to fit its 1212px figure (${mapWidth}px)`, map.result.notes);

	const zones = await page(`<figure class="pv-figure" id="z"><figcaption>One box in a zone with a long name.</figcaption></figure><script>pv.graph("#z", { label: "A zone whose title is wider than its content", groups: [{ id: "g", label: "Headless Chrome, throwaway profile, one per check" }, { id: "h", label: "pi" }], nodes: [{ id: "a", label: "Tool", group: "h" }, { id: "b", label: "Page", group: "g" }], edges: [{ from: "a", to: "b", label: "loads" }] });</script>`);
	clean("a pv.graph zone title wider than its content stays inside the zone", zones);

	section("check: pages that misbehave still get a report");
	reports("alert() on load", await page(`<p>x</p><script>alert("hello"); confirm("sure?");</script>`, "document"), /opens a dialog on load: alert\("hello"\)/);
	const started = Date.now();
	const loop = await page(`<p>before</p><script>while (true) {}</script><p>after</p>`, "document");
	reports("an endless loop", loop, /a script did not finish/);
	check(Date.now() - started < 30_000, `and it is reported within 30 s (${Date.now() - started} ms)`);
	reports("navigating away on load", await page(`<p>x</p><script>location.href = "https://example.com/";</script>`, "document"), /navigat/i);
	reports("localStorage, which the served page does not have", await page(`<p>x</p><script>localStorage.setItem("k", "v");</script>`, "document"), /localStorage.*pv\.store/s);
	clean("pv.store instead", await page(`<p id="o">x</p><script>pv.store.set("k", 1); document.getElementById("o").textContent = String(pv.store.get("k"));</script>`, "document"));
	reports("Mermaid that cannot parse", await page(`<figure class="pv-figure"><pre class="mermaid">flowchart LR\n  A[one --> B</pre><figcaption>Broken.</figcaption></figure><script type="module">import mermaid from "https://cdn.jsdelivr.net/npm/mermaid@11.4.1/dist/mermaid.esm.min.mjs"; mermaid.initialize({ startOnLoad: true });</script>`), /Mermaid/);
	const never = await run1({ title: "Never renders", html: `<figure class="pv-figure"><pre class="mermaid">flowchart LR\n  A --> B</pre><figcaption>No script ever draws this.</figcaption></figure>` }, undefined, "first");
	reports("a Mermaid block that nothing renders", never, /Mermaid did not render/);
	check(never.result.status === "checked" && never.result.screenshots.length >= 1, "and it is a report with an image, not a skip");
	const rawSvg = `<figure class="pv-figure"><svg viewBox="0 0 400 80" role="img" aria-label="Two labels"><rect x="10" y="10" width="160" height="50" fill="none" stroke="currentColor"/><text x="24" y="42" font-size="16">Plain label</text><text x="220" y="42" font-size="16" fill="#30343c">Dark on dark</text></svg><figcaption>Unstyled SVG text takes the page colour.</figcaption></figure>`;
	const svgText = await page(rawSvg);
	reports("SVG text filled with a background colour", svgText, /low contrast text: .*Dark on dark/);
	check(!svgText.result.issues.some((issue) => /Plain label/.test(issue)), "SVG text with no fill is drawn in the page's text colour, not black", svgText.result.issues);
	reports("a CDN file that does not exist", await page(`<p>x</p><script src="https://cdn.jsdelivr.net/npm/this-package-does-not-exist-pv@9.9.9/x.js"></script>`, "document"), /CDN file could not be loaded/);
	reports("a fetch the page is not allowed to make", await page(`<p>x</p><script>fetch("https://example.com/data.json").catch((e) => console.error("fetch failed", e.message));</script>`, "document"), /example\.com|Content Security Policy|fetch failed/);

	section("check: kinds");
	const prose = `<p class="pv-lead"><strong>A report.</strong> It is mostly words.</p><h2>Findings</h2>${"<p>" + "The cache reduced read latency because fewer requests reach the database. ".repeat(14) + "</p>"}<h2>Method</h2><p>Measured over one week.</p><h2>Limits</h2><p>One region only.</p>`;
	clean("a document may be prose", await page(prose, "document"));
	reports("the same prose as an explainer", await page(prose), /150 words|no drawing/);
	clean("an app needs no drawing", await page(`<label>Bytes <input id="n" type="number" value="1024"></label><output id="o">1 KiB</output><script>n.oninput = () => { o.textContent = (n.value / 1024) + " KiB"; };</script>`, "app"));
	clean("a deck", await page(`<section class="pv-slide"><h2>One point</h2><p>Said once.</p></section><section class="pv-slide"><h2>Next point</h2><p>Also once.</p></section>`, "deck"));
	const mock = await page(`<div style="padding:40px;background:#f6f3ee;color:#1d1b18;font-family:Georgia,serif"><h1>Sign in</h1><button style="background:#1d1b18;color:#f6f3ee;border:0;padding:10px 18px">Continue</button></div>`, "mock");
	clean("a mock may have its own h1 and its own light palette", mock);
	check(/dashboard|document|mock/.test(mock.message) && mock.message.includes("mock page"), "the report names the kind it judged by");

	section("check: the saved file stands alone");
	const graph = await run1(body(join(HERE, "fixtures", "output", "05-graph.html")));
	const graphHtml = readFileSync(graph.file, "utf8");
	check(graph.result.selfContained === true && graphHtml.includes('id="pv-baked"') && /"graphs":\{"[0-9a-f]{8}"/.test(graphHtml), "a pv.graph page carries its laid-out drawing and draws with the network cut");
	const graphBaked = JSON.parse(/<script type="application\/json" id="pv-baked">(.*?)<\/script>/s.exec(graphHtml)?.[1] ?? "{}");
	const graphDrawing: string = (Object.values(graphBaked.graphs ?? {})[0] as { html: string }[] | undefined)?.[0]?.html ?? "";
	check(/<svg[^>]*role="group"/.test(graphDrawing) && graphDrawing.includes("data-pv-hint") && /Show all<\/button>/.test(graphDrawing) && /<g[^>]*role="button"[^>]*aria-label="/.test(graphDrawing), "an explorable graph is a group of named buttons with a visible hint and a reset button, not a single image", graphDrawing.slice(0, 300));
	const chartjs = await run1(body(join(HERE, "fixtures", "output", "03-metrics.html")));
	const chartHtml = readFileSync(chartjs.file, "utf8");
	check(chartjs.result.selfContained === true && !/<script[^>]*\ssrc="https:\/\/cdn\.jsdelivr\.net\/npm\/chart\.js/.test(chartHtml) && chartHtml.includes('<script data-pv-src="https://cdn.jsdelivr.net/npm/chart.js@4"'), "a classic CDN script is copied into the file at publish, so the chart draws offline", chartjs.result.notes);
	clean("and that page has no issues", chartjs);
	const sequence = await run1(body(join(HERE, "fixtures", "agent", "p4-flow.html")));
	check(sequence.result.selfContained === true && sequence.result.notes.some((note) => /Mermaid loads from the CDN.*saved at publish/.test(note)) && readFileSync(sequence.file, "utf8").includes('"mermaid":{"'), "a Mermaid page keeps a saved drawing for when the CDN cannot be reached, and the report says so", sequence.result.notes);
	// O3-7: a note over two lifelines and an activation bar are Mermaid's own furniture, not a line through a box.
	clean("a Mermaid sequence diagram with a note and an activation: no issues", await run1(body(join(HERE, "fixtures", "output", "sequence-note.html"))));
	// A4-3, A5-3: a CDN file that arrives after the page's time is up is the check's problem, not the page's: it waits and loads once more.
	// The drawing depends on the late file, so without the second load the page is reported with its diagram undrawn.
	const lateHtml = `<p class="pv-lead"><strong>Login.</strong> Who talks to whom.</p><figure class="pv-figure"><div class="pv-scroll" aria-label="Login"><pre class="mermaid">flowchart LR\n A[Client] --> B[Server]</pre></div><figcaption>Client calls server. Illustrative.</figcaption></figure><script type="module">import mermaid from "https://cdn.jsdelivr.net/npm/mermaid@11.4.1/dist/mermaid.esm.min.mjs"; mermaid.initialize({startOnLoad:false, flowchart:{htmlLabels:false}}); await mermaid.run();</script>`;
	const lateOnce = await checkVisual(saveVisual(dir, { title: "Late once", kind: "explainer", html: lateHtml }).file, undefined, { source: lateHtml, captures: "none", cdnDelay: { ms: 9500, times: 1, match: "mermaid.esm" } });
	check(lateOnce.status === "checked" && lateOnce.issues.length === 0, "a library that arrives after the page's eight seconds is not reported as a page issue: the check waits and loads again", { issues: lateOnce.issues });
	// A5-2: and when that second load went well, nothing asks for a republish.
	check(!lateOnce.notes.some((note) => /could not wait/.test(note)), "after a second load that drew everything, no note says the check could not wait", lateOnce.notes);
	// Late on the second load too (the check gives up waiting after a second here, 25 s in use), so the browser drops the first request: the check says it could not finish, and the file it gave up on is not called a broken address.
	const lateTwice = await checkVisual(saveVisual(dir, { title: "Late twice", kind: "explainer", html: lateHtml }).file, undefined, { source: lateHtml, captures: "none", cdnDelay: { ms: 12000, times: 2, match: "mermaid.esm", giveUpMs: 1000 } });
	check(lateTwice.notes.some((note) => /could not wait/.test(note)) && ![...lateTwice.issues, ...lateTwice.notes].some((line) => /could not be loaded/.test(line)), "a file late on both loads gets the note that the check could not wait, and is not reported as a file that could not be loaded", { issues: lateTwice.issues, notes: lateTwice.notes });
	const three = await page(`<canvas id="c" width="300" height="150" aria-label="cube" role="img"></canvas><script type="module">import * as THREE from "https://cdn.jsdelivr.net/npm/three@0.170.0/build/three.module.min.js"; document.getElementById("c").dataset.ok = String(Boolean(THREE.Scene));</script>`, "app");
	check(three.result.selfContained === false && three.result.notes.some((note) => /needs the network when viewed.*three/.test(note)), "a page that imports a module from the CDN is reported as needing the network", three.result.notes);

	section("check: images and cleanup");
	const tmpBefore = readdirSync(tmpdir()).filter((name) => name.startsWith("pi-visual-chrome-") || name.startsWith("pi-visual-check-")).length;
	const first = await run1({ title: "Captures", html: "<p class=\"pv-lead\">x</p>" }, "document", "first");
	check(first.result.screenshots.length === 1 && dirname(first.result.screenshots[0]).endsWith("captures") && first.result.thumb && existsSync(first.result.thumb), "captures: first returns one image, in the page's own captures folder, plus a thumbnail");
	const none = await run1({ title: "Captures", html: "<p class=\"pv-lead\">x</p>" }, "document", "none");
	check(none.result.screenshots.length === 0 && none.result.status === "checked", "captures: none still checks");
	const tmpAfter = readdirSync(tmpdir()).filter((name) => name.startsWith("pi-visual-chrome-") || name.startsWith("pi-visual-check-")).length;
	check(tmpAfter <= tmpBefore, `no browser profile or image directory is left in the temp dir (${tmpBefore} before, ${tmpAfter} after)`);
	for (let i = 0; i < 5; i++) mkdirSync(join(tmpdir(), `pi-visual-check-old${i}`), { recursive: true });
	const loose = await checkVisual(first.file);
	const left = readdirSync(tmpdir()).filter((name) => name.startsWith("pi-visual-check-"));
	check(loose.screenshots.length > 0 && left.length <= 4, `without an output folder, old image directories are pruned (${left.length} left)`);
	for (const name of left) rmSync(join(tmpdir(), name), { recursive: true, force: true });
	const stop = new AbortController();
	const pending = checkVisual(first.file, stop.signal);
	setTimeout(() => stop.abort(), 300);
	const stopped = await pending;
	check(stopped.status === "skipped" && stopped.skipKind === "cancelled", "cancelling a running check stops Chrome and reports a skip", stopped.reason);
	writeFileSync(join(dir, "not-a-page.txt"), "x");
	const noFile = await checkVisual(join(dir, "2026-01-01-0000-missing.html"));
	check(noFile.status === "skipped" || noFile.issues.length > 0, "a missing file cannot crash the check");
}
