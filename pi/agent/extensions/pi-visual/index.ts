/**
 * pi-visual - let the model answer with a page instead of prose, and keep
 * working on that page.
 *
 * Tools (all thin wrappers over core.ts, check.ts and server.ts, which have no pi imports):
 *   render_ui    publish a new page, or the next version of an existing one
 *   edit_ui      publish the next version by exact-string replacements
 *   read_ui      read a page's current source and state back
 *   list_ui      find pages
 *   delete_ui    move a page to the trash
 *   feedback_ui  read the notes the reader left on a page, and mark them resolved
 *
 * A page has a stable id and URL; every publish is a numbered version, and a
 * change must name the version it was based on. The reader opens pages in the
 * viewer (http://localhost:<port>/<id>), which reloads when a new version
 * lands and lets them pin notes to parts of the page; those notes are
 * delivered to the session that made the page.
 *
 * Environment:
 *   PI_VISUAL_DIR     where pages go            (~/.pi/agent/visuals)
 *   PI_VISUAL_PORT    server port               (4178)
 *   PI_VISUAL_URL     base URL shown in links   (http://localhost:<port>)
 *   PI_VISUAL_THEME   dark | light | auto       (auto: One Dark, light when the OS asks for light)
 *   PI_VISUAL_OPEN    "new" opens each new page in the browser when it is published
 *   PI_VISUAL_OPEN_CMD  program that opens a URL (default: open on macOS, xdg-open elsewhere)
 *   PI_VISUAL_CHECK   "0" turns the browser check off
 *   PI_VISUAL_DAEMON  "0" serves from the pi session instead of a detached process
 *
 * Commands: /visuals, /visuals open [words], /visuals rm <words>, /visuals stop.
 */

import { spawn } from "node:child_process";
import { existsSync, readFileSync, rmSync, statSync } from "node:fs";
import { homedir } from "node:os";
import { basename, dirname, isAbsolute, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { Type } from "@earendil-works/pi-ai";
import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import {
	KINDS, deleteVisual, describeNote, editVisual, ensureIndex, findVisuals, listVisuals, readNotes, readVisual, recordCheck, refuseSecretPath, resolvePage, saveVisual, updateNotes,
	type Kind, type Origin, type PageMeta, type SavedVisual,
} from "./core.ts";
import { checkMessage, checkVisual, type VisualCheck } from "./check.ts";
import { ensureServer, stopServer } from "./server.ts";

const HERE = dirname(fileURLToPath(import.meta.url));
const DIR = process.env.PI_VISUAL_DIR ?? join(process.env.PI_CODING_AGENT_DIR ?? join(homedir(), ".pi", "agent"), "visuals");
const PORT = Number(process.env.PI_VISUAL_PORT ?? 4178);
const BASE_URL = (process.env.PI_VISUAL_URL ?? `http://localhost:${PORT}`).replace(/\/+$/, "");
const HOSTS = process.env.PI_VISUAL_URL ? [process.env.PI_VISUAL_URL] : [];
const MAX_READ_CHARS = 60_000;

// One server start per process, shared by every session in it (subagents included).
let serving: Promise<{ mode: string; note?: string }> | undefined;
function server(): Promise<{ mode: string; note?: string }> {
	serving ??= ensureServer(DIR, PORT, { hosts: HOSTS }).then(
		(result) => {
			// The detached server can be stopped at any time, so look again on a later call.
			setTimeout(() => { serving = undefined; }, 5000).unref();
			return result;
		},
		(error) => {
			serving = undefined;
			throw error;
		},
	);
	return serving;
}

const viewerUrl = (id: string) => `${BASE_URL}/${encodeURIComponent(id)}`;

function openInBrowser(url: string): void {
	const cmd = process.env.PI_VISUAL_OPEN_CMD || (process.platform === "darwin" ? "open" : "xdg-open");
	spawn(cmd, [url], { detached: true, stdio: "ignore" }).on("error", () => {}).unref();
}

/** The repository (or directory) a page was made in, for grouping in the index and list_ui. */
function projectOf(cwd: string): string {
	for (let at = resolve(cwd); ; at = dirname(at)) {
		if (existsSync(join(at, ".git"))) return basename(at);
		if (dirname(at) === at) return basename(resolve(cwd));
	}
}

function ago(iso: string): string {
	const minutes = Math.max(0, Math.round((Date.now() - Date.parse(iso)) / 60_000));
	if (minutes < 1) return "just now";
	if (minutes < 60) return `${minutes} min ago`;
	if (minutes < 48 * 60) return `${Math.round(minutes / 60)} h ago`;
	return `${Math.round(minutes / 1440)} days ago`;
}

function pageLine(page: PageMeta): string {
	const facts = [
		`v${page.version}`, page.kind, ago(page.updated), page.project,
		page.pinned ? "pinned" : "",
		page.notes?.open ? `${page.notes.open} open note${page.notes.open === 1 ? "" : "s"}` : "",
		page.check ? (page.check.status !== "checked" ? "not browser-checked" : page.check.issues ? `${page.check.issues} check issue${page.check.issues === 1 ? "" : "s"}` : "") : "",
	].filter(Boolean).join(" · ");
	return `${page.id}  "${page.title}"  ${facts}${page.summary ? `\n    ${page.summary}` : ""}`;
}

function openNotes(id: string, meta: PageMeta): string {
	let open: ReturnType<typeof readNotes> = [];
	try { open = readNotes(DIR, id).filter((note) => note.status === "open"); } catch {}
	if (!open.length) return "";
	return `\nThe reader left ${open.length} open note${open.length === 1 ? "" : "s"} on this page. Address each, then mark it with feedback_ui (resolve):\n${open.map((note) => `- ${describeNote(meta, note)}`).join("\n")}`;
}

const text = (value: string) => ({ type: "text" as const, text: value });

export default function (pi: ExtensionAPI) {
	/** Pages this session published, so their notes come back here even when the session id is unknown. */
	const published = new Set<string>();
	let sessionId: string | undefined;
	let watcher: ReturnType<typeof setInterval> | undefined;

	const originOf = (ctx: { cwd?: string; sessionManager?: { getSessionId?: () => string } } | undefined): Origin => {
		const cwd = ctx?.cwd ?? process.cwd();
		let session = sessionId;
		try { session = ctx?.sessionManager?.getSessionId?.() ?? session; } catch {}
		return { cwd, project: projectOf(cwd), session };
	};

	/** Check the saved page in the browser, record the result, and build what the model reads. */
	async function finish(saved: SavedVisual, captures: "all" | "first" | "none" | undefined, signal: AbortSignal | undefined, onUpdate: ((update: { content: { type: "text"; text: string }[] }) => void) | undefined) {
		published.add(saved.id);
		let serverNote = "";
		try {
			const how = await server();
			if (how.note) serverNote = `\nServer: ${how.note}.`;
		} catch (error) {
			serverNote = `\nThe server is not running (${(error as Error).message}), so the URL will not open; the file can be opened directly.`;
		}
		const url = viewerUrl(saved.id);
		const what = saved.created ? `Published "${saved.meta.title}" as a new page` : `Published version ${saved.version} of "${saved.meta.title}"`;
		onUpdate?.({ content: [text(`${what}: ${url}\nChecking it in the browser…`)] });
		const outDir = join(DIR, "_pv", saved.id, "captures");
		rmSync(outDir, { recursive: true, force: true });
		const check: VisualCheck = await checkVisual(saved.file, signal, { outDir, captures });
		let thumb: Uint8Array | undefined;
		try { if (check.thumb) thumb = readFileSync(check.thumb); } catch {}
		recordCheck(DIR, saved.id, { status: check.status, issues: check.issues.length, selfContained: check.selfContained, network: check.network }, thumb);
		if (saved.created && process.env.PI_VISUAL_OPEN === "new" && !serverNote.includes("not running")) openInBrowser(url);
		const lines = [
			`${what}.`,
			`URL: ${url} (stays the same for every version; an open tab reloads by itself)`,
			`Page id: ${saved.id} · version ${saved.version}. To change it: edit_ui or render_ui with page: "${saved.id}", base_version: ${saved.version}.`,
			`File: ${saved.file}${serverNote}`,
			checkMessage(check),
		];
		const images = check.screenshots.flatMap((file) => {
			try { return [{ type: "image" as const, data: readFileSync(file).toString("base64"), mimeType: "image/png" }]; } catch { return []; }
		});
		return {
			content: [text(lines.join("\n") + openNotes(saved.id, saved.meta)), ...images],
			details: { url, id: saved.id, version: saved.version, file: saved.file, visualCheck: check },
		};
	}

	const kindParam = Type.Optional(Type.Union(KINDS.map((kind) => Type.Literal(kind)), {
		description: "What sort of page: explainer (default: a diagram-led answer), document (report or write-up, prose allowed), dashboard (numbers and charts, dense), deck (slides), app (a small tool the reader operates), mock (a design mock: no page header, full bleed). Sets the layout and which check rules apply.",
	}));
	const capturesParam = Type.Optional(Type.Union([Type.Literal("all"), Type.Literal("first"), Type.Literal("none")], {
		description: "Which check images to return: all (default), first (first screen only: enough for a small follow-up edit) or none.",
	}));
	const filesParam = Type.Optional(Type.Array(Type.Object({
		path: Type.String({ description: "File on disk, absolute or relative to the working directory." }),
		as: Type.Optional(Type.String({ description: "Name the page uses for it. Defaults to the file name." })),
	}), {
		description: "Files to carry inside the page, read from disk so you do not type their contents: data (csv, json, txt, md) read in a script with pv.csv(name), pv.json(name) or pv.file(name); images, fonts and media referenced as src=\"pv-file:<name>\". They stay attached to later versions.",
	}));

	pi.registerTool({
		name: "render_ui",
		label: "Render UI",
		description:
			"Publish an HTML page the user opens in a browser, and get back its URL, page id, version, a browser-check report and screenshots. " +
			"Use it for a diagram, chart, dashboard, report, slide deck, design mock or small interactive tool. " +
			"Send the body only (elements plus inline <style>/<script>; no <html>, <head> or <body>): the page shell supplies the title, theme tokens, layout and helpers (pv.graph for box-and-arrow diagrams, pv.chart for line and bar charts, pv.store for state, pv.file for attached data). " +
			"Without `page` it creates a new page. With `page` and `base_version` it replaces that page's content as its next version at the same URL (use edit_ui instead for a small change). " +
			"Scripts may load only from cdn.jsdelivr.net, cdnjs.cloudflare.com or unpkg.com and the page cannot fetch anything else, so data goes inline or in `files`. " +
			"Read the `visual` skill before the first page of a session; it has the page contract and one short guide per kind.",
		promptSnippet: "render_ui / edit_ui / read_ui / list_ui / feedback_ui: publish an HTML page (diagram, chart, dashboard, report, deck, mock, small tool), change it in place, read it back, find old ones, read the user's notes on it",
		promptGuidelines: [
			"Make a page with render_ui when the answer is a structure, flow, comparison, timeline, dataset, design or something the user will operate or keep; when they ask for a page, diagram, chart, dashboard, report, deck or mock; or when the answer would otherwise be a long table or more than a screen of description of something spatial. Answer in plain text when a few sentences or a short list do the job, for commands and code the user will copy, and for yes/no and factual questions. Do not make a page to restate what you already said in chat.",
			"To change a page, do not publish a new one: use edit_ui (small changes) or render_ui with page and base_version (rewrite). If you no longer have the source, read_ui returns it. list_ui finds earlier pages.",
			"After render_ui or edit_ui, read the check report and look at the returned images; fix every listed issue and republish before telling the user. If the check was skipped, say so. Then reply with the URL and at most two lines, not the page contents.",
			"When a message says the reader left notes on a page, address them on that page (edit_ui), then call feedback_ui with resolve so the reader sees they were handled.",
		],
		parameters: Type.Object({
			title: Type.String({ description: "Short page title, 2-6 words." }),
			html: Type.Optional(Type.String({ description: "Body markup: elements plus inline <style>/<script>. No <html>, <head> or <body>. Give this or `file`." })),
			file: Type.Optional(Type.String({ description: "Path of a file holding the body markup, instead of `html`: for a body you wrote to disk or generated with a script." })),
			summary: Type.Optional(Type.String({ maxLength: 240, description: "One plain-text sentence saying what the page shows, for the index and list_ui. At most 240 characters." })),
			kind: kindParam,
			page: Type.Optional(Type.String({ description: "Republish to this existing page (its id) instead of creating a new one. Needs base_version." })),
			base_version: Type.Optional(Type.Integer({ description: "With `page`: the version your new content is based on. The publish is refused if the page has moved on." })),
			files: filesParam,
			captures: capturesParam,
		}),
		async execute(_toolCallId, params, signal, onUpdate, ctx) {
			const origin = originOf(ctx);
			let html = params.html;
			if (params.file !== undefined) {
				if (html !== undefined) throw new Error("give html or file, not both");
				const path = isAbsolute(params.file) ? params.file : resolve(origin.cwd ?? process.cwd(), params.file);
				refuseSecretPath(path);
				try {
					if (statSync(path).size > 4_000_000) throw new Error("it is over 4 MB");
					html = readFileSync(path, "utf8");
				} catch (error) {
					throw new Error(`cannot read the body from ${path}: ${(error as Error).message}`);
				}
			}
			if (html === undefined) throw new Error("give the page body in html, or the path of a file that holds it in file");
			const saved = saveVisual(DIR, { title: params.title, summary: params.summary, html, kind: params.kind as Kind | undefined, page: params.page, baseVersion: params.base_version, files: params.files, origin });
			return finish(saved, params.captures, signal, onUpdate as never);
		},
	});

	pi.registerTool({
		name: "edit_ui",
		label: "Edit UI",
		description:
			"Change a published page in place by replacing exact strings in its body source, and publish the result as the page's next version at the same URL. " +
			"Use this instead of render_ui for any change smaller than a rewrite: you send only the changed text. " +
			"Each old_text must occur exactly once in the source as it stands when that edit is applied; if any edit cannot be applied, nothing is published. " +
			"base_version must be the page's current version (from your last render_ui/edit_ui result or read_ui); if someone else has published since, the call is refused and names the live version. " +
			"Returns the same browser-check report and images as render_ui.",
		parameters: Type.Object({
			page: Type.String({ description: "Page id (from a render_ui result or list_ui)." }),
			base_version: Type.Integer({ description: "The version these edits apply to: the page's current version." }),
			edits: Type.Optional(Type.Array(Type.Object({
				old_text: Type.String({ description: "Exact text to replace, with enough surrounding text to occur once." }),
				new_text: Type.String({ description: "Replacement text; empty deletes old_text." }),
			}), { description: "Replacements, applied in order." })),
			title: Type.Optional(Type.String({ description: "New title. The URL does not change." })),
			summary: Type.Optional(Type.String({ maxLength: 240, description: "New one-sentence summary." })),
			kind: kindParam,
			files: filesParam,
			captures: capturesParam,
		}),
		async execute(_toolCallId, params, signal, onUpdate, ctx) {
			const saved = editVisual(DIR, { page: params.page, baseVersion: params.base_version, edits: params.edits, title: params.title, summary: params.summary, kind: params.kind as Kind | undefined, files: params.files, origin: originOf(ctx) });
			return finish(saved, params.captures, signal, onUpdate as never);
		},
	});

	pi.registerTool({
		name: "read_ui",
		label: "Read UI",
		description:
			"Read a published page back: its title, kind, current version, version history, attached files, last check result, open reader notes, and the body source exactly as edit_ui will match it. " +
			"Use it before changing a page whose source is no longer in your context, or one made in another session. `version` reads an older version's source.",
		parameters: Type.Object({
			page: Type.String({ description: "Page id, URL, file name, or a distinctive part of the title." }),
			version: Type.Optional(Type.Integer({ description: "Version to read. Defaults to the current one." })),
			offset: Type.Optional(Type.Integer({ description: "First line of the source to return, from 1. For sources too long for one result." })),
			limit: Type.Optional(Type.Integer({ description: "Most lines to return." })),
		}),
		async execute(_toolCallId, params) {
			const { meta, version, body } = readVisual(DIR, params.page, params.version);
			const lines = body.split("\n");
			const from = Math.max(1, params.offset ?? 1);
			let part = lines.slice(from - 1, params.limit ? from - 1 + params.limit : undefined);
			let shown = part.join("\n");
			let more = "";
			if (shown.length > MAX_READ_CHARS) {
				let size = 0;
				const fit = part.findIndex((line) => (size += line.length + 1) > MAX_READ_CHARS);
				part = part.slice(0, Math.max(1, fit));
				shown = part.join("\n");
			}
			const last = from - 1 + part.length;
			if (from > 1 || last < lines.length) more = `\nSource lines ${from}-${last} of ${lines.length}${last < lines.length ? `; continue with offset: ${last + 1}` : ""}.`;
			const head = [
				`Page ${meta.id}: "${meta.title}" · ${meta.kind} · current version ${meta.version}${version !== meta.version ? ` (showing version ${version})` : ""}`,
				`URL: ${viewerUrl(meta.id)}`,
				meta.summary ? `Summary: ${meta.summary}` : "",
				`Versions: ${meta.versions.map((entry) => `v${entry.n} ${ago(entry.at)}`).join(", ")}`,
				meta.files.length ? `Attached files: ${meta.files.map((file) => `${file.as} (${file.bytes} bytes)`).join(", ")}` : "",
				meta.check ? `Last check: ${meta.check.status}${meta.check.status === "checked" ? `, ${meta.check.issues} issue${meta.check.issues === 1 ? "" : "s"}${meta.check.selfContained ? ", self-contained" : ""}` : ""}` : "",
				meta.legacy ? "Saved before pages had versions: the source below was recovered from the file." : "",
			].filter(Boolean).join("\n");
			return {
				content: [text(`${head}${openNotes(meta.id, meta)}${more}\nBody source (version ${version}); to change it use edit_ui with base_version: ${meta.version}:\n${shown}`)],
				details: { id: meta.id, version, current: meta.version },
			};
		},
	});

	pi.registerTool({
		name: "list_ui",
		label: "List UI",
		description:
			"Find published pages, newest first: id, title, version, kind, age, project, open reader notes and check state. " +
			"Use it to find a page to update instead of publishing a duplicate, or when the user refers to an earlier page. `query` matches words in the title, summary, project, kind or id.",
		parameters: Type.Object({
			query: Type.Optional(Type.String({ description: "Words that must all appear in the title, summary, project, kind or id." })),
			project: Type.Optional(Type.String({ description: "Only pages made in this project (repository directory name)." })),
			mine: Type.Optional(Type.Boolean({ description: "Only pages this session made." })),
			limit: Type.Optional(Type.Integer({ description: "Most pages to return. Default 20." })),
		}),
		async execute(_toolCallId, params, _signal, _onUpdate, ctx) {
			const all = findVisuals(DIR, { query: params.query, project: params.project });
			const session = originOf(ctx).session;
			const found = params.mine ? all.filter((page) => published.has(page.id) || (session && page.session === session)) : all;
			const limit = Math.max(1, params.limit ?? 20);
			if (!found.length) return { content: [text(`No pages match${params.query ? ` "${params.query}"` : ""}. ${listVisuals(DIR).length} page(s) exist in total.`)], details: { count: 0 } };
			return {
				content: [text(`${found.length} page${found.length === 1 ? "" : "s"}${found.length > limit ? `, showing the ${limit} most recent` : ""} (index: ${BASE_URL}/):\n${found.slice(0, limit).map(pageLine).join("\n")}`)],
				details: { count: found.length },
			};
		},
	});

	pi.registerTool({
		name: "delete_ui",
		label: "Delete UI",
		description: "Delete a published page: it leaves the index and its URL stops working. The page and its versions move to a trash folder kept for 30 days. Only when the user asks for a page to be removed.",
		parameters: Type.Object({ page: Type.String({ description: "Page id." }) }),
		async execute(_toolCallId, params) {
			const gone = deleteVisual(DIR, params.page);
			published.delete(gone.id);
			return { content: [text(`Deleted "${gone.title}" (${gone.id}). Recoverable for 30 days from ${gone.trash}`)], details: gone };
		},
	});

	pi.registerTool({
		name: "feedback_ui",
		label: "Feedback UI",
		description:
			"Read the notes the reader left on a page in the browser (each says what they pointed at and what they want), and mark notes resolved once handled. " +
			"Without `page` it lists open notes on every page this session made. With `resolve`, each listed note is marked resolved and your short reply is shown to the reader next to it.",
		parameters: Type.Object({
			page: Type.Optional(Type.String({ description: "Page id. Omit to see open notes across this session's pages." })),
			resolve: Type.Optional(Type.Array(Type.Object({
				id: Type.String({ description: "Note id, like n1." }),
				reply: Type.Optional(Type.String({ description: "One line for the reader: what you changed, or why not." })),
			}), { description: "Notes to mark resolved. Needs `page`." })),
		}),
		async execute(_toolCallId, params, _signal, _onUpdate, ctx) {
			if (params.resolve?.length) {
				if (!params.page) throw new Error("resolve needs the page the notes are on");
				const id = resolvePage(DIR, params.page);
				const notes = updateNotes(DIR, id, params.resolve);
				const open = notes.filter((note) => note.status === "open");
				return { content: [text(`Resolved ${params.resolve.map((item) => item.id).join(", ")} on ${id}. ${open.length} note${open.length === 1 ? "" : "s"} still open${open.length ? `: ${open.map((note) => note.id).join(", ")}` : ""}.`)], details: { id, open: open.length } };
			}
			const session = originOf(ctx).session;
			const pages = params.page
				? listVisuals(DIR).filter((page) => page.id === resolvePage(DIR, params.page!))
				: listVisuals(DIR).filter((page) => page.notes?.open && (published.has(page.id) || (session && page.session === session)));
			const out: string[] = [];
			for (const page of pages) {
				const notes = readNotes(DIR, page.id);
				const shown = params.page ? notes : notes.filter((note) => note.status === "open");
				for (const note of shown) out.push(`${note.status === "open" ? "open" : "resolved"} ${describeNote(page, note)}${note.reply ? `\n    your reply: ${note.reply}` : ""}`);
			}
			return {
				content: [text(out.length ? `${out.join("\n")}\nAddress open notes on their page with edit_ui, then call feedback_ui with page and resolve.` : params.page ? "No notes on this page." : "No open notes on this session's pages.")],
				details: { count: out.length },
			};
		},
	});

	pi.on("resources_discover", async () => ({ skillPaths: [join(HERE, "skills")] }));

	// Notes the reader leaves in the viewer are appended to _pv/notes.log by the server. Each session watches
	// the log and takes the notes for pages it made, so feedback arrives without the user copying anything.
	pi.on("session_start", async (_event, ctx) => {
		try { sessionId = ctx.sessionManager.getSessionId(); } catch {}
		server().catch(() => {});
		const log = join(DIR, "_pv", "notes.log");
		const sizeOf = () => { try { return statSync(log).size; } catch { return 0; } };
		let offset = sizeOf();
		clearInterval(watcher);
		watcher = setInterval(() => {
			const size = sizeOf();
			if (size < offset) offset = 0;
			if (size === offset) return;
			let added = "";
			try { added = readFileSync(log, "utf8").slice(offset); } catch { return; }
			// Only whole lines: a line still being written is picked up on the next tick.
			const whole = added.slice(0, added.lastIndexOf("\n") + 1);
			offset += Buffer.byteLength(whole);
			const mine: string[] = [];
			for (const line of whole.split("\n").filter(Boolean)) {
				try {
					const entry = JSON.parse(line) as { page: string; id: string };
					const page = listVisuals(DIR).find((item) => item.id === entry.page);
					if (!page || !(published.has(page.id) || (sessionId && page.session === sessionId))) continue;
					const note = readNotes(DIR, page.id).find((item) => item.id === entry.id && item.status === "open");
					if (note) mine.push(describeNote(page, note));
				} catch {}
			}
			if (!mine.length) return;
			pi.sendMessage({
				customType: "pi-visual-note",
				content: `The reader left ${mine.length === 1 ? "a note" : `${mine.length} notes`} on a page you published. This is the user's feedback, written in the browser:\n${mine.map((item) => `- ${item}`).join("\n")}\nAddress it on the page (read_ui if you need the source, then edit_ui), then call feedback_ui with page and resolve.`,
				display: true,
			}, { triggerTurn: true, deliverAs: "followUp" });
		}, 1500);
		watcher.unref();
	});
	pi.on("session_shutdown", async () => { clearInterval(watcher); });

	pi.registerCommand("visuals", {
		description: "List this session's pages and the index URL. 'open [words]' opens a page in the browser, 'rm <words>' deletes one, 'stop' stops the page server.",
		handler: async (args, ctx) => {
			const [verb = "", ...rest] = String(args ?? "").trim().split(/\s+/);
			const words = rest.join(" ");
			if (verb === "stop") {
				ctx.ui.notify((await stopServer(DIR, PORT)) ? "pi-visual server stopped; it starts again with the next page or /visuals" : "No detached pi-visual server is running for this directory", "info");
				serving = undefined;
				return;
			}
			ensureIndex(DIR);
			try {
				await server();
			} catch (error) {
				ctx.ui.notify(`pi-visual server failed: ${(error as Error).message}`, "error");
				return;
			}
			const session = originOf(ctx).session;
			const mine = listVisuals(DIR).filter((page) => published.has(page.id) || (session && page.session === session));
			try {
				if (verb === "open") {
					const id = words ? resolvePage(DIR, words) : (mine[0] ?? listVisuals(DIR)[0])?.id;
					if (!id) return ctx.ui.notify("No visuals yet", "info");
					openInBrowser(viewerUrl(id));
					return ctx.ui.notify(`Opened ${viewerUrl(id)}`, "info");
				}
				if (verb === "rm") {
					if (!words) return ctx.ui.notify("Usage: /visuals rm <page id or words from its title>", "error");
					const gone = deleteVisual(DIR, words);
					return ctx.ui.notify(`Deleted "${gone.title}". Recoverable for 30 days from ${gone.trash}`, "info");
				}
			} catch (error) {
				return ctx.ui.notify((error as Error).message, "error");
			}
			const rows = mine.slice(0, 8).map((page) => `  ${page.title} (v${page.version}${page.notes?.open ? `, ${page.notes.open} open note${page.notes.open === 1 ? "" : "s"}` : ""}) ${viewerUrl(page.id)}`);
			ctx.ui.notify([`All pages: ${BASE_URL}/ · files in ${DIR}`, mine.length ? `This session's pages${mine.length > 8 ? ` (8 of ${mine.length})` : ""}:` : "This session has not published a page yet.", ...rows, "/visuals open [words] · /visuals rm <words> · /visuals stop"].join("\n"), "info");
		},
	});
}
