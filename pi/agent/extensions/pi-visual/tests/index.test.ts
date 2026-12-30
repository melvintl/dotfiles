/**
 * index.ts end to end, without pi: a stub ExtensionAPI records what the extension registers, and the
 * tests call the tools the way pi does. The only pi runtime import (Type from pi-ai, a schema builder)
 * is replaced by a stand-in through a module hook.
 */
import { existsSync, readFileSync, writeFileSync } from "node:fs";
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
		await handlers.get("session_start")!({}, ctx);

		const call = (name: string, params: Record<string, unknown>) => tools.get(name)!.execute("call-1", params, undefined, undefined, ctx);
		const textOf = (result: { content: { type: string; text?: string }[] }) => result.content.filter((part) => part.type === "text").map((part) => part.text).join("\n");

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
		await rejects(() => call("render_ui", { title: "Secret", file: join(process.env.HOME ?? "/root", ".ssh", "id_ed25519") }), /credential or private/, "render_ui will not read a credential as a page body");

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
