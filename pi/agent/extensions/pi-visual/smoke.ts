/**
 * Smoke test for the pi-free half of pi-visual (core.ts, server.ts).
 * Run: node pi/agent/extensions/pi-visual/smoke.ts   (Node 23.6+ strips types)
 * pi only loads index.ts from this directory, so this file is never an extension.
 */

import { mkdtempSync, readFileSync, rmdirSync, rmSync, utimesSync, writeFileSync } from "node:fs";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { createServer } from "node:http";
import { ensureIndex, listPages, resolveRequest, saveVisual, slugify, validate } from "./core.ts";
import { serve } from "./server.ts";
import { checkMessage, checkVisual } from "./check.ts";

const dir = mkdtempSync(join(tmpdir(), "pi-visual-"));
let failures = 0;
const check = (ok: unknown, label: string) => {
	console.log(`${ok ? "ok  " : "FAIL"} ${label}`);
	if (!ok) failures++;
};

try {
	const html = `<p>AG-UI streams agent events to a UI; MCP connects agents to tools.</p>
<pre class="mermaid">flowchart TD
  A[Agent] -->|AG-UI events| U[UI]
  A -->|MCP calls| T[Tools]</pre>
<script type="module">import mermaid from "https://cdn.jsdelivr.net/npm/mermaid@11/dist/mermaid.esm.min.mjs"; mermaid.initialize({ startOnLoad: true, theme: "dark" });</script>`;
	ensureIndex(join(dir, "fresh"));
	check(resolveRequest(join(dir, "fresh"), "/") !== undefined, "ensureIndex: index exists before the first page");
	const now = new Date(2026, 9, 17, 14, 32);
	const a = saveVisual(dir, { title: "AG-UI vs MCP <test>", html }, now);
	const b = saveVisual(dir, { title: "AG-UI vs MCP <test>", html }, now);

	check(a.name === "2026-10-17-1432-ag-ui-vs-mcp-test.html", "file name is date-time-slug");
	check(b.name.endsWith("-2.html"), "same title in the same minute gets a suffix");
	check(slugify("!!!") === "visual", "empty slug falls back to 'visual'");
	for (const bad of ["<!doctype html><p>x</p>", "<html><p>x</p></html>", "<body>x</body>", "  "]) {
		let threw = false;
		try {
			validate({ title: "t", html: bad });
		} catch {
			threw = true;
		}
		check(threw, `rejects ${JSON.stringify(bad)}`);
	}
	check(resolveRequest(dir, "/../../etc/passwd") === undefined, "blocks path traversal");
	check(resolveRequest(dir, "/%2e%2e/%2e%2e/etc/hosts") === undefined, "blocks encoded traversal");
	check(resolveRequest(dir, "/x.ts") === undefined, "serves .html only");
	check(resolveRequest(dir, "/")?.endsWith("index.html"), "/ serves the index");

	const first = await serve(dir, 0);
	if (first === "shared") throw new Error("port 0 cannot be shared");
	const port = (first.address() as AddressInfo).port;
	check((await serve(dir, port)) === "shared", "second server on a taken port reports shared");
	check(await serve(join(dir, "fresh"), port).then(() => false, () => true), "a server for another directory is an error");
	const other = createServer((_req, res) => res.end()).listen(0, "127.0.0.1");
	await new Promise((r) => other.once("listening", r));
	const otherPort = (other.address() as AddressInfo).port;
	check(await serve(dir, otherPort).then(() => false, () => true), "a port held by another program is an error");
	other.close();
	writeFileSync(join(dir, "compare-20261017-143200.html"), "<p>x</p>");
	const later = saveVisual(dir, { title: "Aardvark", html: "<p>x</p>" }, now);
	utimesSync(join(dir, later.name), new Date(), new Date(Date.now() + 60_000));
	check(listPages(dir)[0] === later.name, "listPages: newest by time, not by name, within a minute");
	rmSync(join(dir, later.name));
	check(listPages(dir)[0] === b.name && !listPages(dir).includes("index.html"), "listPages: dated pages only, newest first");

	const summary = `Read "actors" & <notes> 'safely'`;
	const described = saveVisual(dir, { title: "With summary", summary: `  ${summary}  `, html: "<p>Summary</p>" }, now);
	const describedPage = readFileSync(described.file, "utf8");
	const escapedSummary = "Read &#34;actors&#34; &#38; &#60;notes&#62; &#39;safely&#39;";
	check(describedPage.includes(`<meta name="description" content="${escapedSummary}">`), "summary is trimmed and escaped in metadata");
	const blankSummary = saveVisual(dir, { title: "Blank summary", summary: "  ", html: "<p>x</p>" }, now);
	check(!readFileSync(blankSummary.file, "utf8").includes('name="description"'), "blank summary omits metadata");
	check(!readFileSync(a.file, "utf8").includes('name="description"'), "summary remains optional");
	let summaryThrew = false;
	try {
		validate({ title: "t", summary: "x".repeat(241), html: "<p>x</p>" });
	} catch {
		summaryThrew = true;
	}
	check(summaryThrew, "rejects summaries over 240 characters");
	validate({ title: "t", summary: "x".repeat(240), html: "<p>x</p>" });

	const res = await fetch(`http://127.0.0.1:${port}/${a.name}`);
	const page = await res.text();
	check(res.status === 200, "serves a page");
	check(page.includes("Content-Security-Policy"), "page carries the CSP meta tag");
	check(page.includes("&#60;test&#62;"), "title is escaped");
	check(page.includes('href="index.html"'), "'all' links to index.html, which also works from disk");
	const index = await (await fetch(`http://127.0.0.1:${port}/`)).text();
	check(index.includes(encodeURIComponent(b.name)), "index lists pages without summaries");
	check(index.includes(`<p>${escapedSummary}</p>`), "index displays escaped summary without double escaping");
	check(!index.includes("<notes>"), "summary cannot inject markup into index");
	const luminance = (hex: string) => {
		const rgb = hex.match(/../g)!.map((v) => Number.parseInt(v, 16) / 255)
			.map((v) => v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4);
		return rgb[0] * 0.2126 + rgb[1] * 0.7152 + rgb[2] * 0.0722;
	};
	const token = (name: string) => luminance(new RegExp(`--${name}: #([a-f0-9]{6})`).exec(page)![1]);
	for (const background of ["bg", "panel"]) {
		check((token("soft") + 0.05) / (token(background) + 0.05) >= 4.5, `secondary text meets AA on --${background}`);
	}
	check((await fetch(`http://127.0.0.1:${port}/missing.html`)).status === 404, "missing page is 404");
	first.close();

	check(page.includes(".pv-node") && page.includes(".pv-columns"), "new pages include opt-in visual components");
	check(page.includes("prefers-reduced-motion"), "shared figures respect reduced motion");
	check(page.includes("pre.mermaid { background: transparent"), "Mermaid is not styled as a code block");
	const originalMode = process.env.PI_VISUAL_CHECK;
	process.env.PI_VISUAL_CHECK = "0";
	const disabled = await checkVisual(a.file);
	check(disabled.status === "skipped" && checkMessage(disabled).includes("Do not claim browser verification"), "disabled browser check is explicitly unverified");
	if (originalMode === undefined) delete process.env.PI_VISUAL_CHECK;
	else process.env.PI_VISUAL_CHECK = originalMode;
	const originalBrowser = process.env.PI_VISUAL_BROWSER;
	try {
		process.env.PI_VISUAL_CHECK = "1";
		process.env.PI_VISUAL_BROWSER = join(dir, "missing-chrome");
		const missing = await checkVisual(a.file);
		check(missing.status === "skipped" && missing.skipKind === "unavailable" && missing.screenshots.length === 0, "missing browser reports a skip without losing the page");
		process.env.PI_VISUAL_BROWSER = process.execPath;
		const failedBrowser = await checkVisual(a.file);
		check(failedBrowser.status === "skipped" && failedBrowser.skipKind === "failed", "browser launch/protocol failures are not treated as missing browser");
		const controller = new AbortController();
		controller.abort();
		const cancelled = await checkVisual(a.file, controller.signal);
		check(cancelled.status === "skipped" && cancelled.skipKind === "cancelled", "cancelled check reports a skip");
		const tempName = process.platform === "win32" ? "TEMP" : "TMPDIR";
		const originalTmp = process.env[tempName];
		try {
			process.env[tempName] = join(dir, "missing-temp-parent");
			const failed = await checkVisual(a.file);
			check(failed.status === "skipped" && failed.skipKind === "failed", "temporary-directory failure cannot reject publishing");
		} finally {
			if (originalTmp === undefined) delete process.env[tempName];
			else process.env[tempName] = originalTmp;
		}
	} finally {
		if (originalBrowser === undefined) delete process.env.PI_VISUAL_BROWSER;
		else process.env.PI_VISUAL_BROWSER = originalBrowser;
		if (originalMode === undefined) delete process.env.PI_VISUAL_CHECK;
		else process.env.PI_VISUAL_CHECK = originalMode;
	}

	let browserAvailable = false;
	for (const template of ["system", "graph", "comparison", "metrics", "stepper", "waterfall"]) {
		const body = readFileSync(new URL(`./skills/visual/templates/${template}.html`, import.meta.url), "utf8");
		const fixture = saveVisual(dir, { title: template, html: body }, now);
		const result = await checkVisual(fixture.file);
		if (result.status === "skipped") {
			console.log(`SKIP browser fixtures: ${result.reason}`);
			check(result.skipKind === "disabled" || (result.skipKind === "unavailable" && !process.env.PI_VISUAL_BROWSER), "only disabled checks or a missing autodetected browser may skip fixtures");
			break;
		}
		browserAvailable = true;
		check(result.screenshots.length >= 2 && result.screenshots.some((file) => file.includes("figures-only")), `${template}: first-screen and figures-only captures`);
		check(result.issues.length === 0, `${template}: no detected layout/runtime issues`);
		if (result.issues.length) console.log(result.issues.join("\n"));
		for (const file of result.screenshots) rmSync(file);
		rmdirSync(dirname(result.screenshots[0]));
	}
	if (browserAvailable) {
		const controller = new AbortController();
		const timer = setTimeout(() => controller.abort(), 100);
		try {
			const cancelled = await checkVisual(a.file, controller.signal);
			check(cancelled.status === "skipped" && cancelled.skipKind === "cancelled", "active browser check cancels and closes Chrome");
		} finally {
			clearTimeout(timer);
		}
		const hidden = saveVisual(dir, { title: "Hidden overlays", html: `<figure class="pv-figure"><svg viewBox="0 0 300 120" width="300" height="120" role="img" aria-label="Visible state with hidden overlays"><text x="20" y="50">visible</text><g opacity="0"><text x="20" y="50" style="font-size:8px">hidden overlap</text><text x="290" y="50">hidden overflow</text></g></svg><figcaption>Hidden states do not affect the visible picture.</figcaption></figure>` }, now);
		const hiddenResult = await checkVisual(hidden.file);
		check(hiddenResult.status === "checked" && hiddenResult.issues.length === 0, "invisible ancestor overlays do not create layout warnings");
		for (const file of hiddenResult.screenshots) rmSync(file);
		if (hiddenResult.screenshots.length) rmdirSync(dirname(hiddenResult.screenshots[0]));
		const broken = saveVisual(dir, { title: "Broken fixture", html: `<figure class="pv-figure"><svg viewBox="0 0 300 120" width="300" height="120"><g data-pv-node><rect x="0" y="0" width="15" height="20"/><text x="5" y="15" style="font-size:8px">outside node</text></g><text x="290" y="60">outside drawing</text><text x="100" y="90">overlap one</text><text x="100" y="90">overlap two</text></svg></figure><script>throw new Error("fixture failure")</script>` }, now);
		const result = await checkVisual(broken.file);
		check(result.status === "checked", "broken fixture was checked, not silently skipped");
		for (const expected of ["JavaScript:", "below 12px", "outside node", "outside diagram", "labels overlap", "accessible name", "figure needs"]) {
			check(result.issues.some((issue) => issue.includes(expected)), `browser check detects ${expected}`);
		}
		for (const file of result.screenshots) rmSync(file);
		if (result.screenshots.length) rmdirSync(dirname(result.screenshots[0]));

		// Content and drawing checks: each fixture must raise its issue, and the clean graph must raise none.
		const run = async (title: string, html: string) => {
			const checked = await checkVisual(saveVisual(dir, { title, html }, now).file);
			for (const file of checked.screenshots) rmSync(file);
			if (checked.screenshots.length) rmdirSync(dirname(checked.screenshots[0]));
			return checked;
		};
		const prose = Array.from({ length: 4 }, (_, i) => `<p>Paragraph ${i} explains in words what a picture should have shown: the request goes to the server, the server reads the session, then it renders the page and sends it back with headers that tell the browser how to cache it, all described here at length instead of drawn.</p>`).join("");
		const cases: [string, string, string][] = [
			["Text cards", `<h2>How it flows</h2><figure class="pv-figure"><div><strong>Browser</strong><p>Sends the request to the server with its cookie.</p></div><div><strong>Server</strong><p>Reads the session and renders the account page.</p></div><figcaption>The server renders the page.</figcaption></figure>`, "figure has no drawing"],
			["No drawing", `<h2>Only words</h2>${prose}`, "page has no drawing"],
			["Prose heavy", `<h2>Only words</h2>${prose}<figure class="pv-figure"><svg viewBox="0 0 300 100" width="300" height="100" role="img" aria-label="Box"><rect x="10" y="10" width="120" height="60" fill="#30343c" stroke="#9aa2af"/><text x="20" y="45">Server</text></svg><figcaption>One box.</figcaption></figure>`, "words of prose"],
			["Text on line", `<figure class="pv-figure"><svg viewBox="0 0 400 120" width="400" height="120" role="img" aria-label="A line through a label"><path d="M10 60H390" stroke="#9aa2af" stroke-width="2" fill="none"/><text x="150" y="66" style="font-size:16px">crossed label</text></svg><figcaption>The line runs through the label.</figcaption></figure>`, "text sits on"],
			["Line through node", `<figure class="pv-figure"><svg viewBox="0 0 500 140" width="500" height="140" role="img" aria-label="An edge from A to C passing through B"><path d="M60 70H440" stroke="#9aa2af" stroke-width="2" fill="none"/><g data-pv-node><rect x="10" y="45" width="50" height="50" fill="#30343c" stroke="#9aa2af"/><text x="22" y="75">A</text></g><g data-pv-node><rect x="200" y="40" width="100" height="60" fill="#30343c" stroke="#9aa2af"/><text x="230" y="30">B</text></g><g data-pv-node><rect x="440" y="45" width="50" height="50" fill="#30343c" stroke="#9aa2af"/><text x="455" y="75">C</text></g></svg><figcaption>A connects to C.</figcaption></figure>`, "passes through a box"],
			["Blank canvas", `<figure class="pv-figure"><canvas width="400" height="200" aria-label="Chart"></canvas><figcaption>The chart script never ran.</figcaption></figure>`, "canvas is blank"],
			["Empty area", `<h2>Report</h2><p>The walkthrough appears below.</p><div id="main" style="height:240px"></div>`, "area is empty"],
			["Bad graph", `<figure class="pv-figure" id="g"><figcaption>Broken spec.</figcaption></figure><script>pv.graph("#g", { label: "x", nodes: [{ id: "a" }], edges: [{ from: "a", to: "missing" }] });</script>`, "unknown node"],
		];
		for (const [title, html, expected] of cases) {
			const checked = await run(title, html);
			check(checked.issues.some((issue) => issue.includes(expected)), `browser check detects ${expected}`);
		}
		const graph = await run("Clean graph", `<figure class="pv-figure" id="g"><figcaption>A pin reaches the agent through the Inbox.</figcaption></figure>
<script>pv.graph("#g", {
	label: "The overlay posts a pin to the Inbox, which stores it and notifies the agent.",
	groups: [{ id: "laptop", label: "Laptop" }, { id: "box", label: "Dev box" }],
	nodes: [
		{ id: "overlay", label: "Overlay", note: "in the app page", group: "laptop" },
		{ id: "inbox", label: "Screenshot Inbox", group: "box", key: true },
		{ id: "files", label: "feedback/F3/", shape: "store", group: "box" },
		{ id: "agent", label: "Agent", group: "box" }
	],
	edges: [
		{ from: "overlay", to: "inbox", label: "POST pin", key: true },
		{ from: "inbox", to: "files", label: "writes" },
		{ from: "inbox", to: "agent", label: "notifies", async: true },
		{ from: "agent", to: "files", label: "replies" }
	]
});</script>`);
		check(graph.status === "checked" && graph.issues.length === 0, "pv.graph draws a clean diagram");
		if (graph.issues.length) console.log(graph.issues.join("\n"));
	}
} finally {
	rmSync(dir, { recursive: true, force: true });
}

console.log(failures ? `\n${failures} failed` : "\nall ok");
process.exit(failures ? 1 : 0);
