/**
 * index.ts end to end, without pi: a stub ExtensionAPI records what the extension registers, and the
 * tests call the tools the way pi does. The only pi runtime import (Type from pi-ai, a schema builder)
 * is replaced by a stand-in through a module hook.
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { request } from "node:http";
import { registerHooks } from "node:module";
import { join } from "node:path";
import { check, freePort, rejects, section, tempDir, until } from "./harness.ts";

const TYPE_STUB = `
const make = (type) => (...args) => ({ type, args });
export const Type = { Object: (properties, options) => ({ type: "object", properties, ...options }), String: make("string"), Integer: make("integer"), Boolean: make("boolean"),
	Array: (items, options) => ({ type: "array", items, ...options }), Optional: (schema) => ({ ...schema, optional: true }), Union: (anyOf, options) => ({ anyOf, ...options }), Literal: (value) => ({ const: value }) };
`;

interface Tool { name: string; description: string; promptGuidelines?: string[]; parameters: { properties: Record<string, unknown> }; execute: (...args: any[]) => Promise<{ content: { type: string; text?: string; data?: string }[]; details: any }> }

export async function run(): Promise<void> {
	section("index: the tools as pi calls them");
	const dir = tempDir("index");
	const cwd = tempDir("project");
	const port = await freePort();
	const saved = { dir: process.env.PI_VISUAL_DIR, port: process.env.PI_VISUAL_PORT, daemon: process.env.PI_VISUAL_DAEMON, url: process.env.PI_VISUAL_URL, open: process.env.PI_VISUAL_OPEN };
	Object.assign(process.env, { PI_VISUAL_DIR: dir, PI_VISUAL_PORT: String(port), PI_VISUAL_DAEMON: "0", PI_VISUAL_OPEN_CMD: "true" }); // "true": /visuals open must not open a real browser
	delete process.env.PI_VISUAL_URL;
	delete process.env.PI_VISUAL_OPEN;
	registerHooks({
		resolve(specifier, context, next) {
			if (specifier === "@earendil-works/pi-ai") return { url: `data:text/javascript,${encodeURIComponent(TYPE_STUB)}`, shortCircuit: true };
			return next(specifier, context);
		},
	});
	const tools = new Map<string, Tool>();
	const handlers = new Map<string, (event: unknown, ctx: unknown) => Promise<unknown>>();
	const commands = new Map<string, { handler: (args: string, ctx: unknown) => Promise<unknown> }>();
	const sent: { message: { customType: string; content: string }; options: unknown }[] = [];
	const notices: string[] = [];
	const ctx = { cwd, sessionManager: { getSessionId: () => "session-A" }, ui: { notify: (text: string) => { notices.push(text); } } };
	const pi = {
		registerTool: (tool: Tool) => tools.set(tool.name, tool),
		registerCommand: (name: string, command: { handler: (args: string, ctx: unknown) => Promise<unknown> }) => commands.set(name, command),
		on: (event: string, handler: (event: unknown, ctx: unknown) => Promise<unknown>) => handlers.set(event, handler),
		sendMessage: (message: { customType: string; content: string }, options: unknown) => { sent.push({ message, options }); },
	};
	try {
		const extension = (await import("../index.ts")).default as (api: unknown) => void;
		extension(pi);
		check(["render_ui", "edit_ui", "read_ui", "list_ui", "delete_ui", "feedback_ui"].every((name) => tools.has(name)) && commands.has("visuals"), "registers six tools and /visuals", [...tools.keys()]);
		check([...tools.values()].every((tool) => tool.description.length > 120 && !/\bskill\b/.test(tool.description.replace(/Read the `visual` skill[^.]*\./, ""))), "every tool description stands on its own");
		check(/when a few sentences|plain text/i.test((tools.get("render_ui")!.promptGuidelines ?? []).join(" ")) && /edit_ui/.test((tools.get("render_ui")!.promptGuidelines ?? []).join(" ")), "the guidelines say when not to make a page and to edit instead of republishing");
		check(((await handlers.get("resources_discover")!({}, ctx)) as { skillPaths: string[] }).skillPaths.some((path) => existsSync(join(path, "visual", "SKILL.md"))), "the skill directory it announces exists");
		const call = (name: string, params: Record<string, unknown>) => tools.get(name)!.execute("call-1", params, undefined, undefined, ctx);
		const textOf = (result: { content: { type: string; text?: string }[] }) => result.content.filter((part) => part.type === "text").map((part) => part.text).join("\n");
		// list_ui hands out URLs, so it answers only once the server is up: here before anything else has started it.
		const downBefore = await fetch(`http://localhost:${port}/api/health`).then((res) => res.ok, () => false);
		await call("list_ui", {});
		check(!downBefore && await fetch(`http://localhost:${port}/api/health`).then((res) => res.ok, () => false), "the server was not up, and answers as soon as list_ui has returned", { downBefore });
		await handlers.get("session_start")!({}, ctx);


		const made = await call("render_ui", { title: "Tool page", kind: "document", summary: "A page from the test.", html: '<p class="pv-lead"><strong>First.</strong> Draft one.</p>' });
		const id: string = made.details.id;
		const browser = made.details.visualCheck.status === "checked";
		check(made.details.version === 1 && textOf(made).includes(`URL: http://localhost:${port}/${id}`) && textOf(made).includes(`page: "${id}", base_version: 1`) && textOf(made).includes(made.details.file), "render_ui returns the stable URL, the id and version to edit with, and the file path", textOf(made).slice(0, 600));
		check(textOf(made).includes(browser ? "Browser check (document page" : "Visual check skipped"), "and the check report is in the text the model reads");
		if (browser) check(made.content.some((part) => part.type === "image") && existsSync(join(dir, "_pv", id, "captures", "1280-first-screen.png")) && existsSync(join(dir, "_pv", id, "thumb.png")), "check images come back and are kept with the page, with a thumbnail for the index");
		const fetched = await fetch(`http://localhost:${port}/${id}`);
		check(fetched.status === 200 && (await fetched.text()).includes("<iframe"), "the URL it returned opens the viewer");

		const edited = await call("edit_ui", { page: id, base_version: 1, edits: [{ old_text: "Draft one.", new_text: "Draft two." }], captures: "first" });
		check(edited.details.version === 2 && textOf(edited).includes('Published version 2 of "Tool page"') && edited.content.filter((part) => part.type === "image").length <= 1, "edit_ui publishes version 2 from a small replacement", textOf(edited).slice(0, 300));
		await rejects(() => call("edit_ui", { page: id, base_version: 1, edits: [{ old_text: "Draft two.", new_text: "x" }] }), /at version 2/, "a stale base_version is an error the model can act on");
		await rejects(() => call("render_ui", { title: "Tool page", html: "<p>x</p>", page: id }), /base_version is required/, "render_ui to an existing page needs base_version");
		await rejects(() => call("render_ui", { title: "No body" }), /html.*file/s, "render_ui without a body says what to pass");

		const read = await call("read_ui", { page: "tool page" });
		check(textOf(read).includes("current version 2") && textOf(read).endsWith('<p class="pv-lead"><strong>First.</strong> Draft two.</p>') && textOf(read).includes("base_version: 2"), "read_ui returns the state and the exact source", textOf(read));
		check(textOf(await call("read_ui", { page: id, version: 1 })).includes("Draft one."), "read_ui can read an older version");

		writeFileSync(join(cwd, "body.html"), '<figure class="pv-figure" id="chart"><figcaption>Latency by day.</figcaption></figure>\n<script>const rows = pv.csv("latency.csv"); pv.chart("#chart", { type: "bar", label: "Latency by day", x: rows.map((r) => r.day), series: [{ name: "p95", values: rows.map((r) => Number(r.p95)) }] });</script>');
		writeFileSync(join(cwd, "latency.csv"), "day,p95\nMon,101\nTue,96\nWed,52\n");
		const fromDisk = await call("render_ui", { title: "From disk", kind: "dashboard", file: "body.html", files: [{ path: "latency.csv" }] });
		const diskHtml = readFileSync(fromDisk.details.file, "utf8");
		check(diskHtml.includes("Mon,101") && diskHtml.includes("pv.chart("), "render_ui takes the body and its data from files, relative to the session's directory");
		if (browser) check(fromDisk.details.visualCheck.issues.length === 0 && fromDisk.details.visualCheck.selfContained, "and that page (pv.csv + pv.chart) checks clean and self-contained", fromDisk.details.visualCheck.issues);
		await rejects(() => call("render_ui", { title: "Secret", file: (() => { const key = join(cwd, "made-up-key.pem"); writeFileSync(key, "not a real key\n"); return key; })() }), /credential or private/, "render_ui will not read a credential as a page body");

		const listed = await call("list_ui", {});
		check(textOf(listed).startsWith("2 pages") && textOf(listed).includes(`${id}  "Tool page"  v2 · document`) && textOf(listed).includes("A page from the test."), "list_ui lists pages with id, version and summary", textOf(listed));
		check(textOf(await call("list_ui", { query: "disk" })).startsWith("1 page") && textOf(await call("list_ui", { query: "zebra" })).startsWith("No pages match") && textOf(await call("list_ui", { mine: true })).startsWith("2 pages"), "list_ui filters by words and by session");
		const meta = JSON.parse(readFileSync(join(dir, "_pv", id, "meta.json"), "utf8"));
		check(meta.session === "session-A" && meta.cwd === cwd && typeof meta.project === "string", "pages record the session, directory and project they came from");

		section("index: the reader's notes reach the agent");
		const posted = await new Promise<number>((resolvePromise, reject) => {
			const req = request({ host: "127.0.0.1", port, path: "/api/notes", method: "POST", headers: { host: `localhost:${port}`, origin: `http://localhost:${port}`, "content-type": "application/json" } }, (res) => { res.resume(); res.on("end", () => resolvePromise(res.statusCode ?? 0)); });
			req.on("error", reject);
			req.end(JSON.stringify({ page: id, text: "say what changed", quote: "Draft two.", tag: "p", heading: "" }));
		});
		check(posted === 200, "the viewer posts a note");
		const delivered = await until(() => sent.find((item) => item.message.content.includes("say what changed")), 6000);
		check(delivered && delivered.message.customType === "pi-visual-note" && delivered.message.content.includes(id) && delivered.message.content.includes('on the text "Draft two."') && (delivered.options as { triggerTurn?: boolean }).triggerTurn === true, "the session that made the page receives it as a message that starts a turn", delivered?.message.content);
		check(textOf(await call("read_ui", { page: id })).includes("[n1]") && textOf(await call("edit_ui", { page: id, base_version: 2, summary: "Now with a note.", captures: "none" })).includes("The reader left 1 open note"), "open notes are repeated in read_ui and in the next publish result");
		check(textOf(await call("feedback_ui", {})).includes("open [n1]"), "feedback_ui lists open notes on this session's pages");
		const resolved = await call("feedback_ui", { page: id, resolve: [{ id: "n1", reply: "Named the change in the lead." }] });
		check(textOf(resolved).includes("Resolved n1") && JSON.parse(readFileSync(join(dir, "_pv", id, "notes.json"), "utf8"))[0].reply === "Named the change in the lead.", "feedback_ui resolve stores the agent's reply for the reader");
		check(textOf(await call("feedback_ui", {})).includes("No open notes"), "and the note is no longer open");

		section("index: notes reach a session whoever is running");
		// A second extension instance stands for a second pi session; `where` is the project it runs in.
		const second = async (session: string, where: string) => {
			const got: typeof sent = [];
			const on = new Map<string, (event: unknown, ctx: unknown) => Promise<unknown>>();
			const itsTools = new Map<string, Tool>();
			const itsCtx = { cwd: where, sessionManager: { getSessionId: () => session }, ui: { notify: () => {} } };
			((await import(`../index.ts?session=${session}`)).default as (api: unknown) => void)({ registerTool: (tool: Tool) => itsTools.set(tool.name, tool), registerCommand: () => {}, on: (event: string, handler: (event: unknown, ctx: unknown) => Promise<unknown>) => on.set(event, handler), sendMessage: (message: { customType: string; content: string }, options: unknown) => { got.push({ message, options }); } });
			return { got, start: () => on.get("session_start")!({}, itsCtx), stop: () => on.get("session_shutdown")!({}, itsCtx), call: (name: string, params: Record<string, unknown>) => itsTools.get(name)!.execute("c", params, undefined, undefined, itsCtx) };
		};
		const postNote = async (page: string, text: string) => (await fetch(`http://localhost:${port}/api/notes`, { method: "POST", headers: { origin: `http://localhost:${port}`, "content-type": "application/json" }, body: JSON.stringify({ page, text }) })).status;
		const got = (list: typeof sent, text: string) => list.filter((item) => item.message.content.includes(text));

		// E2-1: a page id that is not ASCII must not cost later notes (the log was read by byte offset as characters).
		const kanji = await call("render_ui", { title: "日本語のタイトル", kind: "document", html: "<p class='pv-lead'>本文。</p>", captures: "none" });
		for (const text of ["note-one", "note-two", "note-three", "note-four"]) {
			await postNote(text === "note-one" ? kanji.details.id : id, text);
			await until(() => got(sent, text).length > 0, 6000);
		}
		check(["note-one", "note-two", "note-three", "note-four"].every((text) => got(sent, text).length === 1), "four notes, the first on a page with a non-ASCII id, are each delivered once", sent.map((item) => item.message.content.slice(0, 60)));

		// P2-1: another session in the same project does not take a note meant for the live session that made the page.
		const other = await second("session-B", cwd);
		await other.start();
		await postNote(id, "for-the-owner");
		await until(() => got(sent, "for-the-owner").length > 0, 6000);
		await new Promise((done) => setTimeout(done, 2500));
		check(got(sent, "for-the-owner").length === 1 && got(other.got, "for-the-owner").length === 0, "with two sessions in the project, only the one that made the page gets its note");
		check(textOf(await other.call("feedback_ui", {})).includes("for-the-owner"), "the other session still sees it when it asks (feedback_ui lists the project's open notes)");

		// A2-3/P3: once the session that made the page has ended, a note goes to a session running in the same project.
		await handlers.get("session_shutdown")!({}, ctx);
		await postNote(id, "owner-has-gone");
		const handed = await until(() => got(other.got, "owner-has-gone")[0], 8000);
		const [handedNew, handedOld = ""] = (handed?.message.content ?? "").split("Separately:");
		check(Boolean(handed) && (handed!.options as { triggerTurn?: boolean }).triggerTurn === true && /The reader left a note on a page in this project \(some were made by another pi session/.test(handedNew) && handedNew.includes("owner-has-gone") && !handedNew.includes("for-the-owner"), "after the authoring session ends, a new note starts a turn in a session running in the same project, and says the page is not its own", handed?.message.content);
		// A3-3: notes the ended session had been given and left open are named as that, apart from the new one, and are not to be acted on unasked.
		check(/handed to an earlier pi session, which ended and left them open/.test(handedOld) && handedOld.includes("for-the-owner") && !handedOld.includes("owner-has-gone") && /Do not act on them unasked: tell the user/.test(handedOld), "notes the ended session left open are listed apart from the new one, as older and not to be acted on unasked", handedOld.slice(0, 400));
		check(got(sent, "owner-has-gone").length === 0, "and the ended session is not sent it");

		// E2-7: a note left while no session runs waits, and the next session that starts in the project is told.
		await other.stop();
		await postNote(id, "nobody-is-here");
		const view = await (await fetch(`http://localhost:${port}/api/page?page=${encodeURIComponent(id)}`, { headers: { "sec-fetch-site": "same-origin" } })).json() as { listening: string | null; notes: { text: string; delivered?: unknown }[] };
		check(view.listening === null && view.notes.find((note) => note.text === "nobody-is-here")?.delivered === undefined, "with no session running the note is not marked as handed over", view.listening);
		const otherProject = tempDir("another-project");
		mkdirSync(join(otherProject, ".git"));
		const elsewhere = await second("session-D", otherProject);
		await elsewhere.start();
		await new Promise((done) => setTimeout(done, 2500));
		check(got(elsewhere.got, "nobody-is-here").length === 0, "a session in another project is not given it");
		// P3-2: it is told in one line, without a turn, that notes wait elsewhere.
		const elsewhereLine = elsewhere.got.find((item) => /reader notes? waits? on .* of other projects/.test(item.message.content));
		check(Boolean(elsewhereLine) && (elsewhereLine!.options as { triggerTurn?: boolean }).triggerTurn === false && /feedback_ui with all: true/.test(elsewhereLine!.message.content), "but is told in one line at start, with no turn, that notes wait in another project", elsewhere.got.map((item) => item.message.content.slice(0, 160)));
		await elsewhere.stop();
		const later = await second("session-C", cwd);
		await later.start();
		const waiting = await until(() => got(later.got, "nobody-is-here")[0], 6000);
		check(Boolean(waiting) && (waiting!.options as { triggerTurn?: boolean }).triggerTurn !== true, "the next session to start in the project receives the waiting note, without a turn being started for it", waiting?.options);
		// A3-3: the start message tells new notes from ones an earlier session was handed and left open, and asks for neither to be acted on unasked.
		const [startNew = "", startOld = ""] = (waiting?.message.content ?? "").split(/\n(?=\d+ notes were handed|A note was handed)/);
		check(/While no pi session was running, the reader left a note/.test(startNew) && startNew.includes("nobody-is-here") && !startNew.includes("owner-has-gone") && /handed to an earlier pi session, which ended and left/.test(startOld) && startOld.includes("owner-has-gone") && /Do not act on them unasked: tell the user they are waiting/.test(startOld) && !/Address it on the page/.test(waiting?.message.content ?? ""), "the start message separates the note left while nothing ran from those an earlier session left open, and asks the model to tell the user", waiting?.message.content.slice(0, 700));
		// A3-3: the viewer no longer says "handed to a pi session" once that session has gone.
		await later.stop();
		const stale = await (await fetch(`http://localhost:${port}/api/page?page=${encodeURIComponent(id)}`, { headers: { "sec-fetch-site": "same-origin" } })).json() as { listening: string | null; notes: { text: string; delivered?: { held?: boolean } }[] };
		check(stale.listening === null && stale.notes.find((note) => note.text === "nobody-is-here")?.delivered?.held === false, "once the session a note was handed to has ended, the page API says nobody holds it", stale.notes.map((note) => note.delivered));

		// P3-1: a page made before pages recorded a project (a bare .html file) has no session to wait for: a running session is given its note.
		const oldId = "2025-01-02-0900-old-page";
		writeFileSync(join(dir, `${oldId}.html`), "<!doctype html><html><head><title>Old page</title></head><body><main><h1>Old page</h1><p>Made before the upgrade.</p></main></body></html>");
		const anyone = await second("session-E", otherProject);
		await anyone.start();
		check(await postNote(oldId, "on-an-old-page") === 200, "a note on a page made before the upgrade is accepted");
		const oldNote = await until(() => got(anyone.got, "on-an-old-page")[0], 8000);
		check(Boolean(oldNote) && /records no project/.test(oldNote!.message.content), "and a running session is told, whatever its project, and that the page records no project", anyone.got.map((item) => item.message.content.slice(0, 200)));
		check(/On pages that record no project/.test(textOf(await anyone.call("feedback_ui", {}))), "feedback_ui lists it without all: true");
		await anyone.call("feedback_ui", { page: oldId, resolve: [{ id: "n1" }] });
		await anyone.stop();
		await call("delete_ui", { page: oldId });
		await handlers.get("session_start")!({}, ctx);
		for (const note of ["n2", "n3", "n4", "n5", "n6", "n7"]) await call("feedback_ui", { page: id, resolve: [{ id: note }] }).catch(() => {});
		await call("delete_ui", { page: kanji.details.id });

		section("index: reading, restoring and files");
		const row = JSON.stringify(Array.from({ length: 9000 }, (_, i) => ({ i, label: `row number ${i}` })));
		const big = await call("render_ui", { title: "One long line", kind: "document", html: `<p class="pv-lead">Before.</p>\n<script>const rows = ${row};</script>\n<p>After.</p>`, captures: "none" });
		const first = textOf(await call("read_ui", { page: big.details.id }));
		const piece = textOf(await call("read_ui", { page: big.details.id, offset: 2 }));
		const next = /offset: 2, column: (\d+)/.exec(piece);
		check(first.length < 60_000 && piece.length <= 60_000 && Boolean(next), "read_ui never returns more than 60,000 characters, even for one line longer than that, and says how to continue", { first: first.length, piece: piece.length });
		let rebuilt = "";
		for (let column = 1, guard = 0; guard < 20; guard++) {
			const text = textOf(await call("read_ui", { page: big.details.id, offset: 2, column }));
			const start = text.indexOf(column === 1 ? "<script>const rows" : row.slice(column - 1 - "<script>const rows = ".length, column + 40 - "<script>const rows = ".length));
			const more = /offset: 2, column: (\d+)/.exec(text);
			const body = text.slice(start);
			rebuilt += more ? body.slice(0, Number(more[1]) - column) : body.slice(0, body.indexOf("</script>") + 9);
			if (!more) break;
			column = Number(more[1]);
		}
		check(rebuilt === `<script>const rows = ${row};</script>`, "following column: returns the long line whole, piece by piece", rebuilt.length);
		// A2-6, P2-5: the index picture is taken whenever the check runs, and follows the page.
		if (big.details.visualCheck.status === "checked") {
			const thumbFile = join(dir, "_pv", big.details.id, "thumb.png");
			const first = existsSync(thumbFile) ? readFileSync(thumbFile) : undefined;
			await call("edit_ui", { page: big.details.id, base_version: 1, edits: [{ old_text: '<p class="pv-lead">Before.</p>', new_text: '<h2>A different first screen</h2><p class="pv-lead">Changed.</p>' }], captures: "none" });
			check(first !== undefined && !readFileSync(thumbFile).equals(first), "a page published with captures: \"none\" has an index thumbnail, and an edit with captures: \"none\" renews it");
			const edited = await call("edit_ui", { page: big.details.id, base_version: 2, edits: [{ old_text: "Changed.", new_text: "Changed again." }] });
			check(edited.content.filter((part) => part.type === "image").length === 1 && !/figures-only images/.test(textOf(edited)), "edit_ui returns one image by default and does not point at images it did not send", textOf(edited).slice(-300));
		}
		await call("delete_ui", { page: big.details.id });

		const csv1 = join(cwd, "numbers.csv");
		writeFileSync(csv1, "month,value\nJan,1\n");
		const filed = await call("render_ui", { title: "Files by version", kind: "document", html: '<p class="pv-lead">Data.</p><script>pv.csv("numbers.csv");</script>', files: [{ path: csv1 }], captures: "none" });
		writeFileSync(csv1, "month,value\nJan,1\nFeb,2\n");
		await call("edit_ui", { page: filed.details.id, base_version: 1, edits: [{ old_text: "Data.", new_text: "More data." }], files: [{ path: csv1 }], captures: "none" });
		const v1 = await (await fetch(`http://localhost:${port}/${filed.details.id}.html?v=1`)).text();
		check(v1.includes("Jan,1") && !v1.includes("Feb,2") && v1.includes("Data."), "an older version is served with the file it was published with");
		const back = await call("render_ui", { page: filed.details.id, base_version: 2, restore_version: 1, captures: "none" });
		const live = readFileSync(back.details.file, "utf8");
		check(back.details.version === 3 && live.includes("Data.") && !live.includes("Feb,2") && live.includes("Jan,1"), "restore_version publishes an old version again as the next one, with its own data", back.details.version);
		await call("edit_ui", { page: filed.details.id, base_version: 3, edits: [{ old_text: '<script>pv.csv("numbers.csv");</script>', new_text: "" }], remove_files: ["numbers.csv"], captures: "none" });
		check(!readFileSync(back.details.file, "utf8").includes("Jan,1") && !textOf(await call("read_ui", { page: filed.details.id })).includes("numbers.csv"), "remove_files drops an attached file from the page");
		const retitled = await call("render_ui", { page: filed.details.id, base_version: 4, html: '<p class="pv-lead">New body.</p>', captures: "none" });
		check(textOf(await call("list_ui", {})).includes('"Files by version"') && retitled.details.version === 5, "a republish without a title keeps the page's title");
		await rejects(() => call("render_ui", { html: "<p>x</p>" }), /needs a title/, "a new page without a title is refused");
		await rejects(() => call("delete_ui", { page: "files" }), /exact page id/, "delete_ui refuses words that merely match a page");
		await call("delete_ui", { page: filed.details.id });
		await commands.get("visuals")!.handler(`restore files by version`, ctx);
		check(notices.at(-1)!.startsWith('Restored "Files by version"') && existsSync(back.details.file) && (await fetch(`http://localhost:${port}/${filed.details.id}.html`)).status === 200, "/visuals restore brings a deleted page back at its old address", notices.at(-1));
		await call("delete_ui", { page: filed.details.id });

		section("index: /visuals and delete");
		await commands.get("visuals")!.handler("", ctx);
		check(notices.at(-1)!.includes(`http://localhost:${port}/`) && notices.at(-1)!.includes("Tool page (v3)") && notices.at(-1)!.includes(`http://localhost:${port}/${id}`), "/visuals lists this session's pages with their URLs", notices.at(-1));
		await commands.get("visuals")!.handler("open tool", ctx);
		check(notices.at(-1) === `Opened http://localhost:${port}/${id}`, "/visuals open <words> opens the matching page's viewer", notices.at(-1));
		await commands.get("visuals")!.handler("open", ctx);
		check(/^Opened http:\/\/localhost:\d+\/\d{4}-/.test(notices.at(-1)!), "/visuals open opens this session's latest page", notices.at(-1));
		await commands.get("visuals")!.handler("rm zebra", ctx);
		check(/no page matches/.test(notices.at(-1)!), "/visuals rm with no match says so");
		const scratch = await call("render_ui", { title: "Scratch zebra", kind: "document", html: "<p class='pv-lead'>Throwaway.</p>", captures: "none" });
		await commands.get("visuals")!.handler("rm zebra", ctx);
		check(notices.at(-1)!.startsWith('Deleted "Scratch zebra"') && !textOf(await call("list_ui", {})).includes(scratch.details.id), "/visuals rm <words> moves the matching page to the trash", notices.at(-1));
		const gone = await call("delete_ui", { page: fromDisk.details.id });
		check(textOf(gone).includes('Deleted "From disk"') && textOf(await call("list_ui", {})).startsWith("1 page") && (await fetch(`http://localhost:${port}/${fromDisk.details.id}`)).status === 404, "delete_ui removes the page from the list and the server");
		await handlers.get("session_shutdown")!({}, ctx);
	} finally {
		for (const [key, value] of [["PI_VISUAL_DIR", saved.dir], ["PI_VISUAL_PORT", saved.port], ["PI_VISUAL_DAEMON", saved.daemon], ["PI_VISUAL_URL", saved.url], ["PI_VISUAL_OPEN", saved.open], ["PI_VISUAL_OPEN_CMD", undefined]] as const) {
			if (value === undefined) delete process.env[key]; else process.env[key] = value;
		}
	}
}
