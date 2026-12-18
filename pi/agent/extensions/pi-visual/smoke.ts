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
	for (const template of ["system", "comparison", "metrics", "stepper"]) {
		const body = readFileSync(new URL(`./skills/visual/templates/${template}.html`, import.meta.url), "utf8");
		const fixture = saveVisual(dir, { title: template, html: body }, now);
		const result = await checkVisual(fixture.file);
		if (result.status === "skipped") {
			console.log(`SKIP browser fixtures: ${result.reason}`);
			check(result.skipKind === "disabled" || (result.skipKind === "unavailable" && !process.env.PI_VISUAL_BROWSER), "only disabled checks or a missing autodetected browser may skip fixtures");
			break;
		}
		browserAvailable = true;
		check(result.screenshots.length === 2, `${template}: desktop and phone captures`);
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
	}
} finally {
	rmSync(dir, { recursive: true, force: true });
}

console.log(failures ? `\n${failures} failed` : "\nall ok");
process.exit(failures ? 1 : 0);
