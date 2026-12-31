/** Storage, identity, versions, edits, files, notes, index. No browser. */
import { spawn } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, readdirSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import {
	StaleBaseError, addNote, applyEdits, claimNotes, listener, loadingText, noteMessage, projectRoot, deleteVisual, lintBody, listTrash, liveSessions, touchSession, readVersion, recordCheck, restoreDeleted, restoreVisual, describeNote, editVisual, ensureIndex, findVisuals, listPages, listVisuals, pinVisual, readNotes, readVisual,
	refuseSecretPath, resolvePage, resolveRequest, saveVisual, slugify, updateNotes, validate, versionFile,
} from "../core.ts";
import { DARK_TOKENS, LIGHT_TOKENS, TEXT_TOKENS } from "../shell.ts";
import { check, rejects, section, tempDir } from "./harness.ts";

const HERE = dirname(fileURLToPath(import.meta.url));

function luminance(hex: string): number {
	const [r, g, b] = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255).map((s) => (s <= 0.04045 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4));
	return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}
const contrast = (a: string, b: string) => { const [x, y] = [luminance(a), luminance(b)].sort((p, q) => q - p); return (x + 0.05) / (y + 0.05); };

export async function run(): Promise<void> {
	section("core: names and validation");
	const dir = tempDir("core");
	const now = new Date(2026, 9, 17, 14, 32);
	ensureIndex(join(dir, "fresh"));
	check(resolveRequest(join(dir, "fresh"), "/") !== undefined, "ensureIndex: the index exists before the first page");
	const a = saveVisual(dir, { title: "AG-UI vs MCP <test>", html: "<p>one</p>" }, now);
	const b = saveVisual(dir, { title: "AG-UI vs MCP <test>", html: "<p>two</p>" }, now);
	check(a.name === "2026-10-17-1432-ag-ui-vs-mcp-test.html", "file name is date-time-slug", a.name);
	check(b.name === "2026-10-17-1432-ag-ui-vs-mcp-test-2.html", "same title in the same minute gets a suffix", b.name);
	check(a.version === 1 && a.created && a.id === a.name.slice(0, -5), "a new page starts at version 1 with an id");
	check(slugify("!!!") === "visual", "empty slug falls back to 'visual'");
	check(slugify("Café déjà vu") === "cafe-deja-vu", "accents fold to ASCII in the slug", slugify("Café déjà vu"));

	for (const bad of ["<!doctype html><p>x</p>", "<html><p>x</p></html>", "<body>x</body>", "  ", "<p>x</p></body></html>", "<script>let a = 1;", '<meta http-equiv="refresh" content="0;url=https://example.com">', '<base href="https://example.com/">']) {
		await rejects(() => validate({ title: "t", html: bad }), /./, `rejects ${JSON.stringify(bad).slice(0, 60)}`);
	}
	await rejects(() => validate({ title: "t", html: "<p>fine</p>\n<p>fine</p>\n<body class='x'>" }), /line 3/, "a rejected tag is located by line");
	await rejects(() => validate({ title: "x".repeat(5000), html: "<p>x</p>" }), /title/, "a 5000-character title is rejected");
	await rejects(() => validate({ title: "t", html: `<p>${"x".repeat(1_000_001)}</p>` }), /files/, "a body over 1 MB is rejected and points at files");
	await rejects(() => validate({ title: "t", html: "<p>x</p>", kind: "poster" as never }), /kind/, "an unknown kind is rejected");
	for (const [label, good] of [
		["<body> inside a script string", `<p>x</p><script>const s = "<body><html>"; const t = '</body>';</script>`],
		["escaped tags in text", "<p>Write &lt;html&gt; and &lt;body&gt; yourself.</p>"],
		["<header> and <thead>", "<header>h</header><table><thead><tr><th>a</th></tr></thead></table>"],
		["tags inside a comment and a textarea", "<!-- <html> --><textarea><body></textarea>"],
	] as const) {
		let error = "";
		try { validate({ title: "t", html: good }); } catch (e) { error = (e as Error).message; }
		check(!error, `accepts ${label}`, error);
	}
	check(resolveRequest(dir, "/../../etc/passwd") === undefined, "blocks path traversal");
	check(resolveRequest(dir, "/%2e%2e/%2e%2e/etc/hosts") === undefined, "blocks encoded traversal");
	check(resolveRequest(dir, "/x.ts") === undefined, "serves .html only");
	check(resolveRequest(dir, "/")?.endsWith("index.html"), "/ serves the index");

	section("core: one page, many versions");
	const page = saveVisual(dir, { title: "Cache plan", summary: "Why the cache helps.", html: "<p class=\"pv-lead\">First draft.</p>\n<p>Cost: 4 GB.</p>", origin: { cwd: "/work/shop", project: "shop", session: "s1" } }, new Date(2026, 9, 18, 9, 0));
	const v2 = saveVisual(dir, { title: "Cache plan", html: "<p class=\"pv-lead\">Second draft.</p>\n<p>Cost: 4 GB.</p>", page: page.id, baseVersion: 1, origin: { session: "s1" } }, new Date(2026, 9, 18, 9, 5));
	check(v2.version === 2 && v2.name === page.name && !v2.created, "republishing with page and base_version makes version 2 at the same file name");
	check(readFileSync(v2.file, "utf8").includes("Second draft.") && readFileSync(v2.file, "utf8").includes('name="pv-version" content="2"'), "the live file is the new version and says so");
	check(v2.meta.summary === undefined || v2.meta.summary === "Why the cache helps." , "summary carries over or is replaced, never garbage");
	let stale: unknown;
	try { saveVisual(dir, { title: "Cache plan", html: "<p>late</p>", page: page.id, baseVersion: 1 }); } catch (error) { stale = error; }
	check(stale instanceof StaleBaseError && stale.current === 2 && /version 2/.test(stale.message), "a stale base_version is refused and names the live version", (stale as Error)?.message);
	check(readFileSync(v2.file, "utf8").includes("Second draft."), "a refused publish changes nothing");
	await rejects(() => saveVisual(dir, { title: "Cache plan", html: "<p>x</p>", page: page.id }), /base_version is required.*version 2/s, "republishing without base_version is refused and says which to pass");
	await rejects(() => saveVisual(dir, { title: "x", html: "<p>x</p>", page: "no-such-page", baseVersion: 1 }), /no page matches/, "republishing to an unknown page is an error, not a new page");

	const v3 = editVisual(dir, { page: page.id, baseVersion: 2, edits: [{ old_text: "Second draft.", new_text: "Third draft." }, { old_text: "4 GB", new_text: "3 GB" }] }, new Date(2026, 9, 18, 9, 10));
	check(v3.version === 3 && readFileSync(v3.file, "utf8").includes("Third draft.") && readFileSync(v3.file, "utf8").includes("3 GB"), "edit_ui applies exact-string edits in order as version 3");
	await rejects(() => editVisual(dir, { page: page.id, baseVersion: 3, edits: [{ old_text: "Third draft.", new_text: "Fourth." }, { old_text: "not there", new_text: "x" }] }), /edit 2.*not in the page source.*nothing was changed/s, "an edit that does not match names the edit and changes nothing");
	check(readVisual(dir, page.id).version === 3 && readVisual(dir, page.id).body.includes("Third draft."), "a failed edit batch publishes nothing");
	await rejects(() => applyEdits("a b a", [{ old_text: "a", new_text: "c" }]), /occurs 2 times.*lines 1, 1/s, "an ambiguous old_text is refused with where it occurs");
	await rejects(() => editVisual(dir, { page: page.id, baseVersion: 2, edits: [{ old_text: "Third", new_text: "x" }] }), /version 3/, "edit_ui with a stale base is refused");
	await rejects(() => editVisual(dir, { page: page.id, baseVersion: 3 }), /nothing to change/, "an edit with nothing in it is refused");
	const renamed = editVisual(dir, { page: page.id, baseVersion: 3, title: "Cache plan, costed" });
	check(renamed.version === 4 && renamed.name === page.name && readFileSync(renamed.file, "utf8").includes("<title>Cache plan, costed</title>"), "renaming keeps the URL and updates <title>");

	const read = readVisual(dir, page.id);
	check(read.body === "<p class=\"pv-lead\">Third draft.</p>\n<p>Cost: 3 GB.</p>" && read.meta.version === 4, "read_ui returns the body source exactly as it was sent", read.body);
	check(readVisual(dir, page.id, 1).body.includes("First draft."), "an older version's source can be read");
	await rejects(() => readVisual(dir, page.id, 9), /no version 9.*1, 2, 3, 4/s, "reading a version that does not exist lists the ones that do");
	const old = versionFile(dir, page.id, 2);
	check(old && readFileSync(old, "utf8").includes("Second draft."), "the rendered file of a superseded version is kept");
	check(read.meta.versions.length === 4 && read.meta.project === "shop" && read.meta.session === "s1" && read.meta.cwd === "/work/shop", "meta records versions and where the page came from");

	section("core: finding, index, delete");
	const indexHtml = readFileSync(join(dir, "index.html"), "utf8");
	check((indexHtml.match(/<li /g) ?? []).length === 3, "the index has one row per page, not one per version", (indexHtml.match(/<li /g) ?? []).length);
	check(indexHtml.includes("version 4") && indexHtml.includes("Cache plan, costed") && indexHtml.includes('id="q"') && indexHtml.includes("Content-Security-Policy"), "the index row shows the title and version; the index has a filter and a CSP");
	check(indexHtml.indexOf("Cache plan, costed") < indexHtml.indexOf("AG-UI vs MCP"), "most recently updated first");
	check(JSON.parse(readFileSync(join(dir, "index.json"), "utf8")).pages.length === 3, "index.json lists the same pages for tools");
	check(findVisuals(dir, { query: "cache costed" }).length === 1 && findVisuals(dir, { query: "mcp" }).length === 2 && findVisuals(dir, { project: "shop" }).length === 1 && findVisuals(dir, { session: "s1" }).length === 1, "find by words, project and session");
	check(resolvePage(dir, `http://localhost:4178/${page.id}`) === page.id && resolvePage(dir, page.name) === page.id && resolvePage(dir, "cache plan") === page.id, "a page is found by URL, file name or part of its title");
	await rejects(() => resolvePage(dir, "mcp"), /matches 2 pages; use an id/, "an ambiguous reference lists the candidates");
	check(listPages(dir)[0] === page.name, "listPages is newest first");
	check(pinVisual(dir, a.id, true).pinned === true && listVisuals(dir)[0].id === a.id && readFileSync(join(dir, "index.html"), "utf8").includes("<h2>Pinned</h2>"), "a pinned page leads the list and the index");
	const gone = deleteVisual(dir, b.id);
	check(!existsSync(b.file) && listVisuals(dir).length === 2 && existsSync(join(gone.trash, b.name)) && !readFileSync(join(dir, "index.html"), "utf8").includes(b.name), "delete moves the page to the trash and out of the index");
	await rejects(() => readVisual(dir, b.id), /no page matches/, "a deleted page can no longer be read");

	section("core: bad entries do not break the directory");
	mkdirSync(join(dir, "2026-01-01-0000-a-directory.html"));
	writeFileSync(join(dir, "_pv", page.id, "meta.json.tmp"), "{");
	mkdirSync(join(dir, "_pv", "2026-01-01-0000-broken"), { recursive: true });
	writeFileSync(join(dir, "2026-01-01-0000-broken.html"), "<!doctype html><title>Broken &amp; kept</title><p>x</p>");
	writeFileSync(join(dir, "_pv", "2026-01-01-0000-broken", "meta.json"), "{ not json");
	writeFileSync(join(dir, "2026-01-02-0000-legacy.html"), `<!doctype html><html><head><title>Old page</title></head><body><header class="pv"><h1>Old page</h1></header>\n<p>legacy body</p>\n</body></html>`);
	writeFileSync(join(dir, "outside.txt"), "secret");
	symlinkSync(join(dir, "outside.txt"), join(dir, "2026-01-03-0000-link.html"));
	symlinkSync(homedir(), join(dir, "2026-01-04-0000-home.html"));
	let listed: ReturnType<typeof listVisuals> = [];
	let listError = "";
	try { listed = listVisuals(dir); } catch (error) { listError = (error as Error).message; }
	check(!listError && listed.some((item) => item.id === page.id) && listed.some((item) => item.title === "Old page"), "listing survives a directory, a broken meta file and symlinks", listError);
	check(resolveRequest(dir, "/2026-01-01-0000-a-directory.html") === undefined, "a directory named like a page is not served");
	check(resolveRequest(dir, "/2026-01-04-0000-home.html") === undefined && resolveRequest(dir, "/2026-01-03-0000-link.html") === undefined, "symlinks named like pages are not served, in or out of the directory");
	const legacy = editVisual(dir, { page: "2026-01-02-0000-legacy", baseVersion: 1, edits: [{ old_text: "legacy body", new_text: "adopted body" }] });
	check(legacy.version === 2 && readVisual(dir, legacy.id, 1).body.includes("legacy body") && readFileSync(legacy.file, "utf8").includes("adopted body"), "a page saved before versions existed can be read and edited");

	section("core: files from disk");
	const data = join(dir, "src");
	mkdirSync(data);
	writeFileSync(join(data, "latency.csv"), "day,p95\nMon,101\nTue,\"9,8\"\n");
	writeFileSync(join(data, "dot.png"), Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==", "base64"));
	const withFiles = saveVisual(dir, { title: "Latency data", html: `<figure class="pv-figure" id="c"></figure><img alt="dot" src="pv-file:dot.png"><script>pv.csv("latency.csv")</script>`, files: [{ path: "latency.csv" }, { path: join(data, "dot.png") }], origin: { cwd: data } });
	const fileHtml = readFileSync(withFiles.file, "utf8");
	check(fileHtml.includes('data-pv-file="latency.csv"') && fileHtml.includes("Mon,101") && fileHtml.includes('src="data:image/png;base64,iVBOR'), "attached data and images are inside the page; the model typed neither");
	check(withFiles.meta.files.map((file) => file.as).join() === "dot.png,latency.csv", "meta lists the attached files");
	const kept = editVisual(dir, { page: withFiles.id, baseVersion: 1, edits: [{ old_text: 'alt="dot"', new_text: 'alt="a dot"' }] });
	check(readFileSync(kept.file, "utf8").includes("Mon,101") && readVisual(dir, kept.id).body.includes("pv-file:dot.png"), "files stay attached across versions and the source keeps the short reference");
	writeFileSync(join(data, "big.csv"), `id,value\n${Array.from({ length: 480_000 }, (_, i) => `${i},${(i * 7919) % 1000}`).join("\n")}\n`);
	const big = saveVisual(dir, { title: "Big data", html: `<img alt="a" src="pv-file:dot.png"><img alt="b" src="pv-file:shot2.png"><script>document.title = String(pv.csv("big.csv").length)</script>`, files: [{ path: "big.csv" }, { path: "dot.png" }, { path: "dot.png", as: "shot2.png" }], origin: { cwd: data } });
	check(big.meta.files.find((file) => file.as === "big.csv")!.bytes > 4_500_000 && readFileSync(big.file).length > 4_500_000 && readVisual(dir, big.id).body.length < 5000, "a page built from a 5 MB CSV and two images publishes from under 5 KB of model-written HTML");
	await rejects(() => saveVisual(dir, { title: "x", html: '<img src="pv-file:missing.png">' }), /pv-file:missing\.png.*no such file is attached/s, "a reference to a file that was not attached is an error");
	await rejects(() => saveVisual(dir, { title: "x", html: "<p>x</p>", files: [{ path: join(data, "nope.csv") }] }), /cannot read/, "a missing file is an error and no page is left behind");
	check(!listVisuals(dir).some((item) => item.title === "x"), "a failed publish leaves no page");
	for (const secret of [join(homedir(), ".ssh", "pi-visual-test-no-such-key"), join(homedir(), ".zshrc.local"), "/work/.env", "/work/server.pem", join(homedir(), ".pi", "agent", "pi-visual-test", "auth.json"), join(homedir(), ".config", "gh", "hosts.yml")]) {
		await rejects(() => refuseSecretPath(secret), /credential or private/, `refuses to attach ${secret.replace(homedir(), "~")}`);
	}
	let fine = "";
	try { refuseSecretPath("/work/.env.example"); refuseSecretPath(join(data, "latency.csv")); } catch (error) { fine = (error as Error).message; }
	check(!fine, "ordinary files and .env.example are allowed", fine);

	section("core: notes");
	const note = addNote(dir, page.id, { text: "  make the cost a chart  ", selector: "main > p:nth-of-type(2)", tag: "p", quote: "Cost: 3 GB.", heading: "Costs" });
	check(note.id === "n1" && note.status === "open" && note.version === 4 && note.text === "make the cost a chart", "a note is stored against the version it was left on");
	check(readFileSync(join(dir, "_pv", "notes.log"), "utf8").trim().split("\n").some((line) => JSON.parse(line).page === page.id), "every note is appended to notes.log for sessions to pick up");
	check(/\[n1\] on "Cache plan, costed" \(page .*, v4\), under "Costs", <p>, selector main > p:nth-of-type\(2\), on the text "Cost: 3 GB\.": make the cost a chart/.test(describeNote(readVisual(dir, page.id).meta, note)), "a note reads as what was pointed at, then what was said", describeNote(readVisual(dir, page.id).meta, note));
	check(listVisuals(dir).find((item) => item.id === page.id)?.notes?.open === 1 && readFileSync(join(dir, "index.html"), "utf8").includes("1 open note"), "open notes show in list and index");
	const after = updateNotes(dir, page.id, [{ id: "n1", reply: "Done in v5." }]);
	check(after[0].status === "resolved" && after[0].reply === "Done in v5." && readNotes(dir, page.id)[0].resolvedAt, "resolving a note stores the reply for the reader");
	await rejects(() => updateNotes(dir, page.id, [{ id: "n9" }]), /no note n9; it has n1/, "resolving an unknown note names the ones that exist");
	await rejects(() => addNote(dir, page.id, { text: "   " }), /empty/, "an empty note is refused");

	section("core: concurrent publishers");
	const race = tempDir("race");
	const stamp = String(new Date(2026, 9, 19, 10, 0).getTime());
	const ids = await Promise.all(Array.from({ length: 12 }, () => new Promise<string>((resolvePromise) => {
		const child = spawn(process.execPath, [join(HERE, "save-one.ts"), race, "Same title", stamp], { stdio: ["ignore", "pipe", "pipe"] });
		let out = "";
		child.stdout.on("data", (chunk) => { out += chunk; });
		child.stderr.on("data", (chunk) => { out += chunk; });
		child.on("close", () => resolvePromise(out.trim()));
	})));
	check(new Set(ids).size === 12 && ids.every((id) => /^2026-10-19-1000-same-title(-\d+)?$/.test(id)), "12 processes publishing the same title in the same minute get 12 ids", ids);
	const raceIndex = readFileSync(join(race, "index.html"), "utf8");
	check((raceIndex.match(/<li /g) ?? []).length === 12 && JSON.parse(readFileSync(join(race, "index.json"), "utf8")).pages.length === 12, "and the index lists all 12", (raceIndex.match(/<li /g) ?? []).length);
	check(readdirSync(race).filter((name) => name.includes(".tmp") || name.endsWith(".lock")).length === 0, "no temp or lock files are left in the directory");

	section("core: round 2");
	const r2 = tempDir("round2");
	// E2-4: a lock left by a writer that died does not hold up or fail the r2Next publish.
	mkdirSync(join(r2, "_pv", ".index.lock"), { recursive: true });
	writeFileSync(join(r2, "_pv", ".index.lock", "pid"), "999999");
	const r2Began = Date.now();
	const afterLock = saveVisual(r2, { title: "After a dead lock", html: "<p>x</p>" });
	check(Date.now() - r2Began < 1500 && readFileSync(join(r2, "index.html"), "utf8").includes(afterLock.id), "a lock whose owner is dead is taken over at once and the page is indexed", Date.now() - r2Began);
	mkdirSync(join(r2, "_pv", ".index.lock"));
	const began2 = Date.now();
	const afterBare = saveVisual(r2, { title: "After an ownerless lock", html: "<p>x</p>" });
	check(Date.now() - began2 < 4000 && existsSync(afterBare.file) && readFileSync(join(r2, "index.html"), "utf8").includes(afterBare.id), "a lock with no owner is taken over within seconds, and the publish succeeds", Date.now() - began2);

	// E2-6: custom elements whose names start like a raw-text tag.
	for (const html of ['<script-loader src="x"></script-loader><p>ok</p>', "<style-guide>ok</style-guide>", "<base-layout><p>ok</p></base-layout>", "<title-card>ok</title-card>"]) {
		let error = "";
		try { validate({ title: "t", html }); } catch (e) { error = (e as Error).message; }
		check(error === "", `custom element accepted: ${html.slice(0, 16)}`, error);
	}
	await rejects(() => validate({ title: "t", html: "<p>x</p><script>let a = 1;" }), /never closed/, "a real unclosed <script> is still refused");

	// E2-3: the credential filter follows the permission config's deny rules.
	const r2Refused = (path: string, rules?: [string, string][]) => { try { refuseSecretPath(path, rules); return false; } catch { return true; } };
	check(["/x/prod.env", "/x/app.env.production", "/x/.env", "/x/.env.local", "/x/server.pem", "/x/server.key"].every(r2Refused) && !r2Refused("/x/r2Data.csv") && !r2Refused("/x/.env.example") && !r2Refused("/x/environment.md"), "files matching the permission config's deny rules (*.env, *.env.*, *.pem, *.key) are refused; ordinary files are not");
	check(r2Refused("/x/y.csv", [["*.csv", "deny"]] as never) && !r2Refused("/x/prod.env", [["*.env", "deny"], ["*prod.env", "allow"]] as never), "the rules are read from the config, not copied: a rule passed in decides, and the last match wins");

	// E2-5: a file belongs to the versions published with it.
	const r2Data = join(tempDir("data"), "series.csv");
	writeFileSync(r2Data, "m,v\nJan,1\n");
	const withFile = saveVisual(r2, { title: "Per version files", html: '<p>one</p><script>pv.csv("series.csv")</script>', files: [{ path: r2Data }], origin: { cwd: dirname(r2Data) } });
	const r2Extra = join(dirname(r2Data), "extra.csv");
	writeFileSync(r2Extra, "a\n1\n");
	await rejects(() => editVisual(r2, { page: withFile.id, baseVersion: 1, files: [{ path: r2Extra }], edits: [{ old_text: "<p>one</p>", new_text: '<img src="pv-file:missing.png" alt="">' }], origin: { cwd: dirname(r2Data) } }), /missing\.png/, "an edit that fails");
	const r2Next = editVisual(r2, { page: withFile.id, baseVersion: 1, edits: [{ old_text: "one", new_text: "two" }] });
	check(!readFileSync(r2Next.file, "utf8").includes("extra.csv") && readFileSync(r2Next.file, "utf8").includes("Jan,1"), "leaves no file behind: the following edit carries only what was attached before");
	writeFileSync(r2Data, "m,v\nJan,1\nFeb,2\n");
	editVisual(r2, { page: withFile.id, baseVersion: 2, edits: [{ old_text: "two", new_text: "three" }], files: [{ path: r2Data }], origin: { cwd: dirname(r2Data) } });
	const r2Old = readVersion(r2, withFile.id, 1) ?? "";
	check(r2Old.includes("Jan,1") && !r2Old.includes("Feb,2") && r2Old.includes("<p>one</p>") && !r2Old.includes("@@pv-blob"), "version 1 still reads with version 1's data after the file was replaced");
	const r2Restored = restoreVisual(r2, { page: withFile.id, baseVersion: 3, version: 1 });
	const restoredPage = readFileSync(r2Restored.file, "utf8");
	check(r2Restored.version === 4 && restoredPage.includes("<p>one</p>") && restoredPage.includes("Jan,1") && !restoredPage.includes("Feb,2"), "restoring version 1 brings back its markup and its data as version 4");
	const r2Dropped = editVisual(r2, { page: withFile.id, baseVersion: 4, edits: [{ old_text: '<script>pv.csv("series.csv")</script>', new_text: "" }], removeFiles: ["series.csv"] });
	check(!readFileSync(r2Dropped.file, "utf8").includes("Jan,1") && (readVersion(r2, withFile.id, 4) ?? "").includes("Jan,1"), "a file can be removed from a version on, and earlier versions keep it");
	await rejects(() => editVisual(r2, { page: withFile.id, baseVersion: 5, edits: [{ old_text: "<p>one</p>", new_text: "<p>1</p>" }], removeFiles: ["nope.csv"] }), /nope\.csv/, "removing a file that is not attached says so");

	// recordCheck and a publish at the same moment: the check must not write an older meta over a newer one.
	const r2Raced = saveVisual(r2, { title: "Check race", html: "<p>v1</p>" });
	const r2Recorder = spawn(process.execPath, ["--input-type=module", "-e", `const c = await import(${JSON.stringify(join(HERE, "..", "core.ts"))}); const until = Date.now() + 2500; while (Date.now() < until) c.recordCheck(${JSON.stringify(r2)}, ${JSON.stringify(r2Raced.id)}, { status: "checked", issues: 0 });`], { stdio: "ignore" });
	let r2Version = 1;
	const r2Stop = Date.now() + 2000;
	while (Date.now() < r2Stop && r2Version < 120) { editVisual(r2, { page: r2Raced.id, baseVersion: r2Version, edits: [{ old_text: `v${r2Version}`, new_text: `v${r2Version + 1}` }] }); r2Version++; await new Promise((done) => setTimeout(done, 3)); }
	await new Promise((done) => r2Recorder.on("close", done));
	const racedMeta = JSON.parse(readFileSync(join(r2, "_pv", r2Raced.id, "meta.json"), "utf8"));
	check(racedMeta.version === r2Version && racedMeta.versions.length === r2Version && readFileSync(r2Raced.file, "utf8").includes(`v${r2Version}</p>`), "recording a check while another process publishes loses no version", { meta: racedMeta.version, r2Version });
	// The same, without relying on timing: while another live process holds the page's lock, recordCheck waits.
	const r2Held = saveVisual(r2, { title: "Check waits", html: "<p>v1</p>" });
	const r2HeldLock = join(r2, "_pv", r2Held.id, ".lock");
	const r2HeldMeta = () => JSON.parse(readFileSync(join(r2, "_pv", r2Held.id, "meta.json"), "utf8"));
	mkdirSync(r2HeldLock);
	writeFileSync(join(r2HeldLock, "pid"), String(process.pid));
	const r2Waiter = spawn(process.execPath, ["--input-type=module", "-e", `const c = await import(${JSON.stringify(join(HERE, "..", "core.ts"))}); c.recordCheck(${JSON.stringify(r2)}, ${JSON.stringify(r2Held.id)}, { status: "checked", issues: 0 });`], { stdio: "ignore" });
	await new Promise((done) => setTimeout(done, 700));
	const r2Early = r2HeldMeta().check;
	rmSync(r2HeldLock, { recursive: true, force: true });
	await new Promise((done) => r2Waiter.on("close", done));
	check(r2Early === undefined && r2HeldMeta().check?.status === "checked", "recordCheck waits for the page lock: nothing is recorded while a publish holds it, and it is afterwards", { early: r2Early, after: r2HeldMeta().check });
	// A session that was killed (no shutdown, so its file stays, with a recent time) is not a listener.
	const r2Sessions = tempDir("sessions");
	touchSession(r2Sessions, { key: "running", session: "s1", project: "p" });
	const r2Gone = spawn(process.execPath, ["-e", ""], { stdio: "ignore" });
	await new Promise((done) => r2Gone.on("close", done));
	mkdirSync(join(r2Sessions, "_pv", "sessions"), { recursive: true });
	writeFileSync(join(r2Sessions, "_pv", "sessions", "killed.json"), JSON.stringify({ key: "killed", session: "s2", project: "p", pid: r2Gone.pid, at: new Date().toISOString() }));
	check(liveSessions(r2Sessions).map((item) => item.key).join() === "running" && !existsSync(join(r2Sessions, "_pv", "sessions", "killed.json")), "a session whose process is gone is not live, however recent its last sign of life", liveSessions(r2Sessions));
	void recordCheck;

	// P2-6: a title match ranks before a mention elsewhere.
	const r2Rank = tempDir("rank");
	saveVisual(r2Rank, { title: "Cache design", html: "<p>x</p>" }, new Date("2026-01-01T10:00:00"));
	saveVisual(r2Rank, { title: "Queue notes", summary: "Mentions the cache design in passing.", html: "<p>x</p>" }, new Date("2026-02-01T10:00:00"));
	saveVisual(r2Rank, { title: "Cache design review of Q3", html: "<p>x</p>" }, new Date("2026-03-01T10:00:00"));
	check(findVisuals(r2Rank, { query: "cache design" }).map((page) => page.title).join(" | ") === "Cache design | Cache design review of Q3 | Queue notes", "search puts the exact title first, then titles containing the words, then other matches", findVisuals(r2Rank, { query: "cache design" }).map((page) => page.title));
	check(findVisuals(r2Rank, {})[0].title === "Cache design review of Q3", "without a query the newest is first");
	saveVisual(r2Rank, { title: "Cache miss path 7", html: "<p>x</p>" }, new Date("2026-01-05T10:00:00"));
	saveVisual(r2Rank, { title: "Cache miss path 47", html: "<p>x</p>" }, new Date("2026-04-05T10:00:00"));
	check(findVisuals(r2Rank, { query: "cache miss 7" })[0].title === "Cache miss path 7", "a whole-word title match (\"7\") ranks before a part-word one (\"47\"), however old");
	const rankIndex = readFileSync(join(r2Rank, "index.html"), "utf8");
	check(/class="thumb is-blank"[^>]*><b>C<\/b><span>explainer<\/span>/.test(rankIndex), "a page with no thumbnail shows its first letter and kind in the index, not an empty box");

	// E3-2, A3-4, P3-2: a project is a repository, by full path; a worktree belongs to its repository.
	const r3Repo = join(tempDir("repo-a"), "shop");
	const r3Twin = join(tempDir("repo-b"), "shop");
	const r3Tree = join(tempDir("trees"), "shop-fix");
	for (const made of [join(r3Repo, ".git", "worktrees", "shop-fix"), join(r3Twin, ".git"), join(r3Tree, "src")]) mkdirSync(made, { recursive: true });
	writeFileSync(join(r3Repo, ".git", "worktrees", "shop-fix", "commondir"), "../..\n");
	writeFileSync(join(r3Tree, ".git"), `gitdir: ${join(r3Repo, ".git", "worktrees", "shop-fix")}\n`);
	const r3Root = projectRoot(r3Repo);
	check(projectRoot(join(r3Tree, "src")) === r3Root && projectRoot(r3Twin) !== r3Root && projectRoot(join(r3Twin)).endsWith("shop"), "a worktree resolves to its repository, and two repositories with one folder name are two projects", { tree: projectRoot(join(r3Tree, "src")), repo: r3Root, twin: projectRoot(r3Twin) });
	const r3Notes = tempDir("notes-projects");
	const r3InTree = saveVisual(r3Notes, { title: "Made in a worktree", html: "<p>x</p>", origin: { cwd: r3Tree, project: "shop", session: "gone-1" } });
	addNote(r3Notes, r3InTree.id, { text: "from the worktree page" });
	check(claimNotes(r3Notes, { key: "twin", session: "t", project: "shop", root: projectRoot(r3Twin) }).length === 0, "a session in another repository with the same folder name is not given the note");
	rmSync(r3Tree, { recursive: true, force: true });
	const r3Main = claimNotes(r3Notes, { key: "main", session: "m", project: "shop", root: r3Root });
	check(r3Main.length === 1 && r3Main[0].via === "project" && r3Main[0].before === undefined, "a session in the main checkout is given a note on a page made in a worktree, after the worktree is removed", r3Main.map((item) => item.via));
	// E4-3: a page from before pages kept their project's path (it has the name and the directory) is matched by the repository of that directory.
	const r4Old = saveVisual(r3Notes, { title: "Before roots", html: "<p>x</p>", origin: { cwd: r3Twin, project: "shop", session: "gone-2" } });
	const r4MetaFile = join(r3Notes, "_pv", r4Old.id, "meta.json");
	const r4Meta = JSON.parse(readFileSync(r4MetaFile, "utf8"));
	delete r4Meta.root;
	writeFileSync(r4MetaFile, JSON.stringify(r4Meta));
	addNote(r3Notes, r4Old.id, { text: "on a page that has only a name and a directory" });
	const r4Wrong = claimNotes(r3Notes, { key: "main-2", session: "m2", project: "shop", root: r3Root });
	const r4Right = claimNotes(r3Notes, { key: "twin-2", session: "t2", project: "shop", root: projectRoot(r3Twin) });
	check(r4Wrong.every((item) => item.page.id !== r4Old.id) && r4Right.some((item) => item.page.id === r4Old.id), "an older page that records only its project's name and directory goes to the repository of that directory, not to another of the same name", { wrong: r4Wrong.map((item) => item.page.id), right: r4Right.map((item) => item.page.id) });
	// P3-4a (mutation N8): a peer that asks first does not take a note while the page's own session is running.
	const r3Owned = saveVisual(r3Notes, { title: "Owner is running", html: "<p>x</p>", origin: { cwd: r3Repo, project: "shop", session: "owner-1" } });
	touchSession(r3Notes, { key: "owner-key", session: "owner-1", project: "shop", root: r3Root });
	touchSession(r3Notes, { key: "peer-key", session: "peer-1", project: "shop", root: r3Root });
	addNote(r3Notes, r3Owned.id, { text: "for the owner" });
	const r3Peer = claimNotes(r3Notes, { key: "peer-key", session: "peer-1", project: "shop", root: r3Root });
	check(r3Peer.every((item) => item.page.id !== r3Owned.id), "a project peer asking first does not take a note while the session that made the page is running", r3Peer.map((item) => item.page.id));
	const r3Taken = claimNotes(r3Notes, { key: "owner-key", session: "owner-1", project: "shop", root: r3Root });
	check(r3Taken.length === 1 && r3Taken[0].via === "owner", "the session that made the page takes it");
	// P3-4b: handed to a session that then ended, the note is handed on, marked as handed over before.
	check(claimNotes(r3Notes, { key: "peer-key", session: "peer-1", project: "shop", root: r3Root }).length === 0, "while that session runs, nobody else is handed the note again");
	rmSync(join(r3Notes, "_pv", "sessions", "owner-key.json"));
	const r3Again = claimNotes(r3Notes, { key: "peer-key", session: "peer-1", project: "shop", root: r3Root });
	check(r3Again.length === 1 && r3Again[0].before?.session === "owner-1" && r3Again[0].via === "project", "once it has ended with the note open, the note is handed on and says it was handed over before", r3Again.map((item) => item.before));
	// A3-3: what the session is told, and whether a turn starts, for each mix of new and older notes.
	const r3Now = noteMessage(r3Taken, false);
	const r3Older = noteMessage(r3Again, false);
	const r3Both = noteMessage([...r3Taken, ...r3Again], false);
	const r3Start = noteMessage([...r3Taken, ...r3Again], true);
	check(r3Now.acts && /^The reader left a note on a page you published\./.test(r3Now.content) && /Address it on the page/.test(r3Now.content) && !/unasked/.test(r3Now.content), "a note just left for a running session starts a turn and asks for the change", r3Now.content);
	check(!r3Older.acts && /^A note was handed to an earlier pi session, which ended and left it open/.test(r3Older.content) && /Do not act on them unasked: tell the user they are waiting/.test(r3Older.content) && !/Address it on the page/.test(r3Older.content), "a note an ended session left open starts no turn in a running session, and is to be raised with the user", r3Older.content);
	check(r3Both.acts && r3Both.content.split("Separately:").length === 2 && /handed to an earlier pi session/.test(r3Both.content.split("Separately:")[1]) && !/handed to an earlier/.test(r3Both.content.split("Separately:")[0]), "a new note and an older one in one message: the turn is for the new one, the older one is listed apart", r3Both.content);
	check(!r3Start.acts && /^While no pi session was running, the reader left a note/.test(r3Start.content) && /\nA note was handed to an earlier pi session/.test(r3Start.content) && /before this session began\. Do not act on them unasked/.test(r3Start.content), "at session start nothing starts a turn, and the two kinds are named apart", r3Start.content);

	// P3-1: a page that records no project is nobody's: any session takes its note.
	const r3Bare = "2025-01-02-0900-bare";
	writeFileSync(join(r3Notes, `${r3Bare}.html`), "<!doctype html><html><head><title>Bare</title></head><body><main><p>old</p></main></body></html>");
	addNote(r3Notes, r3Bare, { text: "on a bare page" });
	const r3Any = claimNotes(r3Notes, { key: "peer-key", session: "peer-1", project: "shop", root: r3Root });
	check(r3Any.length === 1 && r3Any[0].via === "any" && listener(r3Notes, listVisuals(r3Notes).find((page) => page.id === r3Bare)!) !== undefined, "a note on a page with no project goes to any running session", r3Any.map((item) => item.via));

	// E3-3: on a disk that ignores case, a credential path spelled in another case is the same file and is refused.
	const r3Home = tempDir("home");
	const r3HomeWas = process.env.HOME;
	process.env.HOME = r3Home;
	try {
		mkdirSync(join(r3Home, ".ssh"));
		writeFileSync(join(r3Home, ".ssh", "id_probe"), "not a key");
		check(r2Refused(join(r3Home, ".ssh", "id_probe")), "a file under ~/.ssh is refused (home is a scratch directory here)");
		if (existsSync(join(r3Home, ".SSH", "id_probe"))) check(r2Refused(join(r3Home, ".SSH", "id_probe")) && r2Refused(join(r3Home, ".Ssh", "ID_PROBE")), "and so is the same file spelled ~/.SSH/id_probe on a disk that ignores case");
	} finally { process.env.HOME = r3HomeWas; }

	// E3-5: stored copies of a replaced file are kept only while a kept version uses them.
	const r3Blobs = tempDir("blobs");
	const r3Csv = join(r3Blobs, "rows.csv");
	writeFileSync(r3Csv, `n,v\n${"0,zero\n".repeat(200)}`);
	const r3Grow = saveVisual(r3Blobs, { title: "Replaced often", html: `<p>The mark @@pv-blob:0123456789abcdef:b64@@ is text here.</p><script>window.rows = pv.file("rows.csv");</script>`, files: [{ path: r3Csv }] });
	for (let n = 1; n <= 30; n++) {
		writeFileSync(r3Csv, `n,v\n${`${n},row-of-version-${n + 1}\n`.repeat(200)}`);
		editVisual(r3Blobs, { page: r3Grow.id, baseVersion: n, edits: [], files: [{ path: r3Csv }] });
	}
	const r3Stored = readdirSync(join(r3Blobs, "_pv", r3Grow.id, "blobs")).length;
	check(r3Stored === 21, "after 30 replacements a page holds 21 copies of the file: one for each version that can still be opened", r3Stored);
	// N5b: an old version is served with the file it had then, put back from the stored copy.
	const r3Old = readVersion(r3Blobs, r3Grow.id, 25) ?? "";
	check(r3Old.includes("row-of-version-25") && !r3Old.includes("row-of-version-26") && !/@@pv-blob:[0-9a-f]{16}:json@@/.test(r3Old), "an older version is served with the file contents it had then", r3Old.length);
	const r3Mark = /@@pv-blob[^<]*/.exec(r3Old)?.[0];
	check(r3Mark === "@@pv-blob:0123456789abcdef:b64@@ is text here.", "and text in the page that looks like a stored-file mark stays as written", r3Mark);
	// The hard case: the text names a copy that is really stored for this page.
	const r3Lit = saveVisual(r3Blobs, { title: "Shows a mark", html: `<p>one</p><script>window.rows = pv.file("rows.csv");</script>`, files: [{ path: r3Csv }] });
	const r3Sha = r3Lit.meta.files?.[0]?.sha ?? "";
	editVisual(r3Blobs, { page: r3Lit.id, baseVersion: 1, edits: [{ old_text: "<p>one</p>", new_text: `<p>Stored as @@pv-blob:${r3Sha}:b64@@ and @@pv-blob@ too.</p>` }] });
	editVisual(r3Blobs, { page: r3Lit.id, baseVersion: 2, edits: [{ old_text: "Stored as", new_text: "Kept as" }] });
	const r3LitOld = readVersion(r3Blobs, r3Lit.id, 2) ?? "";
	check(/^[0-9a-f]{16}$/.test(r3Sha) && r3LitOld.includes(`<p>Stored as @@pv-blob:${r3Sha}:b64@@ and @@pv-blob@ too.</p>`) && r3LitOld.includes("row-of-version-31"), "text that names a stored copy of this very page is still text when the old version is read, and the file is still put back", /<p>Stored as[^<]{0,120}/.exec(r3LitOld)?.[0]);
	await rejects(() => restoreVisual(r3Blobs, { page: r3Grow.id, baseVersion: 31, version: 2 }), /stored copy is gone: copies are kept for the newest 21 versions/, "restoring a version whose file copy was dropped says so and how to get there");
	check(restoreVisual(r3Blobs, { page: r3Grow.id, baseVersion: 31, version: 20 }).version === 32 && readFileSync(join(r3Blobs, `${r3Grow.id}.html`), "utf8").includes("row-of-version-20"), "restoring a kept version brings its file back");

	// P2-4: the trash can be listed and a page brought r2Back.
	const binned = deleteVisual(r2Rank, "Queue notes");
	check(listTrash(r2Rank).some((item) => item.id === binned.id) && !existsSync(join(r2Rank, `${binned.id}.html`)), "a deleted page is listed in the trash");
	const r2Back = restoreDeleted(r2Rank, "queue");
	check(r2Back.id === binned.id && existsSync(join(r2Rank, `${binned.id}.html`)) && listVisuals(r2Rank).some((page) => page.id === binned.id && page.version === 1) && listTrash(r2Rank).length === 0, "and restoreDeleted puts it back with its history");
	await rejects(() => restoreDeleted(r2Rank, "queue"), /no deleted page matches/, "restoring something that is not in the trash says what is");
	const r3Hist = tempDir("trash-history");
	writeFileSync(join(r3Hist, "rows.csv"), `a,b\n${"1,2\n".repeat(400)}`);
	const r3Page = saveVisual(r3Hist, { title: "Has history", html: "<p>one</p>", files: [{ path: join(r3Hist, "rows.csv") }] });
	editVisual(r3Hist, { page: r3Page.id, baseVersion: 1, edits: [{ old_text: "one", new_text: "two" }] });
	addNote(r3Hist, r3Page.id, { text: "keep me" });
	deleteVisual(r3Hist, r3Page.id);
	restoreDeleted(r3Hist, "history");
	const r3After = listVisuals(r3Hist).find((page) => page.id === r3Page.id);
	check(r3After?.version === 2 && r3After.versions.length === 2 && (readVersion(r3Hist, r3Page.id, 1) ?? "").includes("one") && readNotes(r3Hist, r3Page.id)[0]?.text === "keep me" && Object.keys(r3After.versions[1].files ?? {}).join() === "rows.csv", "a restored page comes back with its versions, its notes and its files", { version: r3After?.version, notes: readNotes(r3Hist, r3Page.id).length, files: r3After?.versions[1].files });

	// A2-8: source slips the browser forgives.
	const r2Lint = lintBody('<figure id="f"></figure><div id="f"><p>dup<div><script>const s = "<div>";</script>');
	check(r2Lint.length === 2 && /"f" ×2/.test(r2Lint[0]) && /2 <div> are never closed/.test(r2Lint[1]) && lintBody('<div id="a"><p id="b">fine</p></div><ul><li>x</ul>').length === 0, "lintBody reports duplicate ids and unclosed blocks, and ignores tags inside scripts", r2Lint);
	// A3-2, E3-4: tag names and "id =" inside an attribute value or shown as text are not markup.
	check(lintBody('<p aria-label="A <div> and a <table>" title="the id = 5 rule">x</p><p title="the id = 5 rule">y</p><p>Write <code>&lt;div id="a"&gt;</code> twice: <code>&lt;div id="a"&gt;</code></p><div data-note=\'<ul id="z">\' id="z"></div>').length === 0, "lintBody does not count tags or ids that are inside attribute values or escaped text", lintBody('<p aria-label="A <div> and a <table>" title="the id = 5 rule">x</p><p title="the id = 5 rule">y</p>'));
	check(lintBody('<div id="a" title="x > y <div>"><div id="a"></div>').length === 2, "and still reports a repeated id and an unclosed block when attribute values hold > or tag names");
	// E4-3, A4-2: text in <noscript>/<xmp> is not markup; a link for the reader is not a load; inline styles and handlers are.
	check(lintBody('<noscript><div></noscript><xmp><section id="a"></xmp><p id="a">x</p>').length === 0, "text inside <noscript> and <xmp> is not counted as tags or ids", lintBody('<noscript><div></noscript><xmp><section id="a"></xmp><p id="a">x</p>'));
	const r4Loads = loadingText('<a href="https://cdn.jsdelivr.net/npm/d3">d3 on the CDN</a><link rel="stylesheet" href="https://cdn.jsdelivr.net/npm/katex@0/dist/katex.min.css"><div style="background: url(https://cdn.jsdelivr.net/npm/pkg-a/x.png)"></div><button onclick="import(\'https://cdn.jsdelivr.net/npm/pkg-b\')">go</button>');
	check(!r4Loads.includes("npm/d3") && r4Loads.includes("katex@0") && r4Loads.includes("npm/pkg-a/x.png") && r4Loads.includes("npm/pkg-b"), "a link the reader follows is not something the page loads; a <link>, an inline style url() and a handler's import() are", r4Loads);
	const r3Loads = loadingText('<p>See <code>https://cdn.jsdelivr.net/npm/d3</code>.</p><script type="module">import x from "https://cdn.jsdelivr.net/npm/chart.js@4";</script><link href="https://unpkg.com/a.css">');
	check(r3Loads.includes("npm/chart.js@4") && r3Loads.includes("unpkg.com/a.css") && !r3Loads.includes("npm/d3"), "loadingText keeps script text and src/href values, and leaves out URLs shown to the reader", r3Loads);

	section("core: tokens");
	for (const [name, palette] of [["dark", DARK_TOKENS], ["light", LIGHT_TOKENS]] as const) {
		const tokens = palette as Record<string, string>;
		const weak = TEXT_TOKENS.flatMap((token) => [["bg", tokens.bg], ["panel", tokens.panel]].map(([on, colour]) => [token, on, contrast(tokens[token], colour)] as const)).filter(([, , ratio]) => ratio < 4.5);
		check(weak.length === 0, `${name} palette: every text token is at least 4.5:1 on --bg and --panel`, weak.map(([token, on, ratio]) => `${token} on ${on} ${ratio.toFixed(2)}`).join(", "));
	}
	const original = process.env.PI_VISUAL_THEME;
	process.env.PI_VISUAL_THEME = "light";
	const light = saveVisual(dir, { title: "Pinned light", html: "<p>x</p>" });
	process.env.PI_VISUAL_THEME = "dark";
	const dark = saveVisual(dir, { title: "Pinned dark", html: "<p>x</p>" });
	if (original === undefined) delete process.env.PI_VISUAL_THEME; else process.env.PI_VISUAL_THEME = original;
	check(/<html[^>]*data-pv-theme="light"/.test(readFileSync(light.file, "utf8")) && /<html[^>]*data-pv-theme="dark"/.test(readFileSync(dark.file, "utf8")), "PI_VISUAL_THEME pins the palette at publish");
	const shell = readFileSync(a.file, "utf8");
	check(shell.includes("prefers-color-scheme: light") && shell.includes("@media print") && /<header class="pv"><h1>/.test(shell) && shell.includes("<main>"), "every page carries the light and print palettes, the title as h1, and <main>");
	const mock = saveVisual(dir, { title: "A mock", html: "<p>x</p>", kind: "mock" });
	check(!readFileSync(mock.file, "utf8").includes('<header class="pv">') && readFileSync(mock.file, "utf8").includes('data-pv-kind="mock"'), "a mock gets no page header");
}
