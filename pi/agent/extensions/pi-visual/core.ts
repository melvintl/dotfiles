/**
 * pi-visual core - pages with a stable identity and versions, on disk.
 *
 * No pi imports on purpose: the pi wrapper (index.ts), the server and the tests
 * all call these functions.
 *
 * Layout of the visuals directory:
 *
 *   <id>.html              the live version of a page: one self-contained file
 *   index.html, index.json every page, one row each (rebuilt on every change)
 *   _pv/<id>/meta.json     title, kind, version history, origin (cwd, project, session)
 *   _pv/<id>/vN.body.html  the body source of version N, as the model wrote it
 *   _pv/<id>/vN.html       the rendered page of a superseded version
 *   _pv/<id>/files/        files attached from disk, inlined into the page at publish
 *   _pv/<id>/notes.json    notes the reader left in the browser
 *   _pv/<id>/thumb.png     first-screen thumbnail from the last check
 *   _pv/.trash/            deleted pages, kept for 30 days
 *
 * A page id looks like 2026-10-17-1432-cache-miss-path. Publishing again to the
 * same id keeps the URL; the caller must name the version it started from, and a
 * stale one is refused.
 */

import {
	appendFileSync, closeSync, copyFileSync, existsSync, mkdirSync, openSync, readdirSync, readFileSync, readSync,
	realpathSync, renameSync, rmSync, rmdirSync, statSync, writeFileSync,
} from "node:fs";
import { homedir } from "node:os";
import { basename, extname, isAbsolute, join, resolve, sep } from "node:path";
import { clock, escapeHtml, KINDS, pageShell, TOKEN_CSS, BASE_CSS, type Kind, type Theme } from "./shell.ts";

export { KINDS, type Kind } from "./shell.ts";

/** Body markup the model sends in a tool call. Files attached from disk have their own, larger limit. */
const MAX_BODY_BYTES = 1_000_000;
const MAX_FILE_BYTES = 16 * 1024 * 1024;
const MAX_PAGE_BYTES = 40 * 1024 * 1024;
const MAX_TITLE_LENGTH = 120;
const MAX_SUMMARY_LENGTH = 240;
const KEPT_RENDERED_VERSIONS = 20;
const INDEX_FILE = "index.html";
const DATA = "_pv";

export interface FileRef {
	/** Path on disk. Relative paths resolve against `origin.cwd`. */
	path: string;
	/** Name the page uses: `pv-file:<as>` in an attribute, or pv.file("<as>") in a script. Defaults to the file name. */
	as?: string;
}

export interface Origin {
	cwd?: string;
	project?: string;
	session?: string;
}

export interface Visual {
	title: string;
	/** Optional plain-text description for the page and index, at most 240 characters. */
	summary?: string;
	/** Body markup: elements, <style> and <script> tags. Not a full document. */
	html: string;
	kind?: Kind;
	/** Republish to this existing page (id, file name, URL or unique part of a title) instead of creating one. */
	page?: string;
	/** Required with `page`: the version this body was based on. Refused when the page has moved on. */
	baseVersion?: number;
	files?: FileRef[];
	origin?: Origin;
}

export interface VersionInfo { n: number; at: string; bytes: number; session?: string }
export interface AttachedFile { as: string; bytes: number; mime: string }
export interface CheckSummary { status: string; issues: number; selfContained?: boolean; network?: string[] }

export interface PageMeta {
	id: string;
	/** File name of the live page inside the visuals directory, also its raw URL path. */
	name: string;
	title: string;
	summary?: string;
	kind: Kind;
	version: number;
	created: string;
	updated: string;
	cwd?: string;
	project?: string;
	session?: string;
	pinned?: boolean;
	/** A page saved before pages had identities: one file, no stored source. Adopted on first change. */
	legacy?: boolean;
	versions: VersionInfo[];
	files: AttachedFile[];
	notes?: { open: number; resolved: number };
	check?: CheckSummary;
	thumb?: boolean;
}

export interface SavedVisual {
	id: string;
	/** File name inside the visuals directory, also its raw URL path. */
	name: string;
	/** Absolute path on disk. */
	file: string;
	version: number;
	created: boolean;
	meta: PageMeta;
}

export interface Note {
	id: string;
	at: string;
	version: number;
	text: string;
	selector?: string;
	tag?: string;
	quote?: string;
	heading?: string;
	status: "open" | "resolved";
	reply?: string;
	resolvedAt?: string;
}

/** Thrown when `baseVersion` is not the live version. The message tells the model what to do next. */
export class StaleBaseError extends Error {
	current: number;
	constructor(id: string, base: number | undefined, meta: PageMeta) {
		const who = meta.versions.at(-1);
		super(
			base === undefined
				? `base_version is required to change page ${id}: it is at version ${meta.version}. Pass base_version: ${meta.version} if your change is based on that version (read_ui shows it).`
				: `stale base_version ${base}: page ${id} is now at version ${meta.version} (published ${who?.at ?? meta.updated}${who?.session ? ` by session ${who.session}` : ""}). Read it again with read_ui, redo your change on version ${meta.version}, and retry with base_version: ${meta.version}.`,
		);
		this.name = "StaleBaseError";
		this.current = meta.version;
	}
}

// ---- small file helpers -------------------------------------------------

const sleepCell = new Int32Array(new SharedArrayBuffer(4));
const sleep = (ms: number) => { Atomics.wait(sleepCell, 0, 0, ms); };

/** Write through a temporary file and a rename, so a reader never sees half a file. */
function writeAtomic(file: string, data: string | Uint8Array): void {
	const temp = `${file}.${process.pid}.${Math.random().toString(36).slice(2, 8)}.tmp`;
	writeFileSync(temp, data);
	renameSync(temp, file);
}

/** A directory as a lock: mkdir is atomic on every platform. Stale locks (a crashed writer) are broken after 30s. */
function withLock<T>(lock: string, fn: () => T): T {
	const until = Date.now() + 10_000;
	for (;;) {
		try {
			mkdirSync(lock);
			break;
		} catch (error) {
			if ((error as NodeJS.ErrnoException).code !== "EEXIST") throw error;
			try {
				if (Date.now() - statSync(lock).mtimeMs > 30_000) rmdirSync(lock);
			} catch {}
			if (Date.now() > until) throw new Error(`could not lock ${lock}: another publish has held it for 10s; retry`);
			sleep(8 + Math.random() * 12);
		}
	}
	try {
		return fn();
	} finally {
		try { rmdirSync(lock); } catch {}
	}
}

const readJson = <T>(file: string): T | undefined => {
	try { return JSON.parse(readFileSync(file, "utf8")) as T; } catch { return undefined; }
};

/** The first bytes of a file, without reading the rest: enough for a page's <title> and description. */
function readHead(file: string, bytes: number): string {
	const fd = openSync(file, "r");
	try {
		const buffer = Buffer.alloc(bytes);
		return buffer.toString("utf8", 0, readSync(fd, buffer, 0, bytes, 0));
	} finally {
		closeSync(fd);
	}
}

const dataDir = (dir: string) => join(dir, DATA);
const pageDir = (dir: string, id: string) => join(dir, DATA, id);
const metaFile = (dir: string, id: string) => join(pageDir(dir, id), "meta.json");
const liveFile = (dir: string, id: string) => join(dir, `${id}.html`);

// ---- names --------------------------------------------------------------

export function slugify(title: string): string {
	const slug = title
		.normalize("NFD")
		// Drop accents on Latin letters only, so "déjà" becomes "deja" and other scripts keep their marks.
		.replace(/([a-z])\p{M}+/giu, "$1")
		.normalize("NFC")
		.toLowerCase()
		.replace(/[^\p{L}\p{N}]+/gu, "-")
		.replace(/^-+|-+$/g, "")
		.slice(0, 60)
		.replace(/-+$/, "");
	return slug || "visual";
}

/** Matches page file names (2026-10-17-1432-slug.html), so other .html files in the directory stay out of the index. */
const PAGE_NAME = /^\d{4}-\d{2}-\d{2}-\d{4}-[^/\\]+\.html$/;
const PAGE_ID = /^\d{4}-\d{2}-\d{2}-\d{4}-[^/\\]+$/;

const oneLine = (text: string) => text.replace(/\s+/g, " ").trim();

// ---- validation ---------------------------------------------------------

/** 1-based line of an offset, for error messages. */
const lineAt = (text: string, offset: number) => text.slice(0, offset).split("\n").length;
const excerpt = (text: string, offset: number) => oneLine(text.slice(Math.max(0, offset - 30), offset + 50));

/**
 * Blank out what the HTML parser treats as raw text (scripts, styles, comments,
 * textareas), keeping offsets, so a tag name inside a string or a comment is
 * not mistaken for markup. Throws when one of them is never closed.
 */
function maskRawText(html: string): string {
	let out = "";
	let at = 0;
	const opener = /<!--|<(script|style|textarea|title)\b[^>]*>/gi;
	for (let match = opener.exec(html); match; match = opener.exec(html)) {
		const start = match.index + match[0].length;
		const tag = match[1]?.toLowerCase();
		const closer = tag ? new RegExp(`</${tag}\\s*>`, "i") : /-->/;
		const end = closer.exec(html.slice(start));
		if (!end) {
			const what = tag ? `<${tag}>` : "HTML comment (<!--)";
			throw new Error(`line ${lineAt(html, match.index)}: a ${what} is never closed, so the rest of the page would be swallowed; add ${tag ? `</${tag}>` : "-->"} (near: ${excerpt(html, match.index)})`);
		}
		out += html.slice(at, start) + html.slice(start, start + end.index).replace(/[^\n]/g, " ");
		at = start + end.index;
		opener.lastIndex = at;
	}
	return out + html.slice(at);
}

/** Throws with a message the model can act on when the page breaks the contract. */
export function validate(visual: Visual): void {
	const title = oneLine(visual.title ?? "");
	if (!title) throw new Error("title is empty");
	if (title.length > MAX_TITLE_LENGTH) throw new Error(`title is ${title.length} characters; keep it under ${MAX_TITLE_LENGTH} (2-6 words reads best)`);
	if (!visual.html?.trim()) throw new Error("html is empty");
	if (visual.summary && oneLine(visual.summary).length > MAX_SUMMARY_LENGTH) {
		throw new Error(`summary is over ${MAX_SUMMARY_LENGTH} characters; shorten it to one sentence`);
	}
	if (visual.kind !== undefined && !KINDS.includes(visual.kind)) throw new Error(`kind must be one of ${KINDS.join(", ")} (got "${visual.kind}")`);
	const bytes = Buffer.byteLength(visual.html);
	if (bytes > MAX_BODY_BYTES) {
		throw new Error(`html is ${bytes} bytes, over the ${MAX_BODY_BYTES} limit for markup sent in a call; move data and images to files on disk and attach them with files: [{path, as}] (read them with pv.file("name") or src="pv-file:name")`);
	}
	const markup = maskRawText(visual.html);
	const wrapper = /<!doctype\b|<\/?(?:html|head|body)(?=[\s>/])/i.exec(markup);
	if (wrapper) {
		throw new Error(
			`line ${lineAt(markup, wrapper.index)}: "${wrapper[0]}…" is document markup (near: ${excerpt(visual.html, wrapper.index)}). ` +
				"Send body markup only: the page shell adds <!doctype>, <html>, <head> and <body>. To show such a tag as text, write it escaped (&lt;body&gt;); inside a <script> string it is already fine.",
		);
	}
	const refresh = /<meta\b[^>]*http-equiv\s*=\s*["']?refresh/i.exec(markup);
	if (refresh) throw new Error(`line ${lineAt(markup, refresh.index)}: <meta http-equiv="refresh"> would send the reader to another address; remove it and link to the address instead`);
	const base = /<base\b/i.exec(markup);
	if (base) throw new Error(`line ${lineAt(markup, base.index)}: <base> is not allowed (the page's Content-Security-Policy ignores it); use full URLs in links`);
}

// ---- attached files -----------------------------------------------------

const MIME: Record<string, string> = {
	".png": "image/png", ".jpg": "image/jpeg", ".jpeg": "image/jpeg", ".gif": "image/gif", ".webp": "image/webp", ".avif": "image/avif",
	".svg": "image/svg+xml", ".ico": "image/x-icon", ".woff2": "font/woff2", ".woff": "font/woff", ".ttf": "font/ttf",
	".mp4": "video/mp4", ".webm": "video/webm", ".mp3": "audio/mpeg", ".wav": "audio/wav", ".pdf": "application/pdf",
	".json": "application/json", ".csv": "text/csv", ".tsv": "text/tab-separated-values", ".txt": "text/plain", ".md": "text/markdown",
	".log": "text/plain", ".xml": "application/xml", ".yaml": "text/yaml", ".yml": "text/yaml", ".html": "text/html", ".css": "text/css", ".js": "text/javascript",
};
const isText = (mime: string) => mime.startsWith("text/") || /json|xml|svg/.test(mime);

/**
 * Files a page must never carry: the same credentials the permission policy keeps from the read tool.
 * render_ui reads `files` itself, outside that policy, so it applies the rule here.
 */
export function refuseSecretPath(path: string): void {
	let real = resolve(path);
	try { real = realpathSync(real); } catch {}
	const home = homedir();
	const inHome = real.startsWith(home + sep) ? real.slice(home.length + 1) : undefined;
	const name = basename(real).toLowerCase();
	const secret =
		(/^\.env(\..+)?$/.test(name) && name !== ".env.example") ||
		/\.(pem|key|p12|pfx)$/.test(name) ||
		name === "auth.json" || name === ".netrc" || name === ".npmrc" ||
		(inHome !== undefined && (
			/^\.(ssh|gnupg|aws)(\/|$)/.test(inHome) ||
			/^\.config\/(gh|gcloud|github-copilot)(\/|$)/.test(inHome) ||
			/^\.pi\/[^/]+\/sessions(\/|$)/.test(inHome) ||
			/^[^/]+\.local$/.test(inHome) ||
			inHome === ".claude.json" || inHome === ".docker/config.json"
		));
	if (secret) throw new Error(`${path} looks like a credential or private file, so it cannot go into a page`);
}

/** Copy the referenced files into the page's own directory, so later versions do not depend on the originals. */
function attachFiles(dir: string, id: string, refs: FileRef[], cwd: string | undefined): void {
	if (!refs.length) return;
	const target = join(pageDir(dir, id), "files");
	mkdirSync(target, { recursive: true });
	for (const ref of refs) {
		if (!ref?.path) throw new Error("files: every entry needs a path");
		const source = isAbsolute(ref.path) ? ref.path : resolve(cwd ?? process.cwd(), ref.path);
		refuseSecretPath(source);
		const as = ref.as ?? basename(source);
		if (!/^[\w][\w.-]{0,99}$/.test(as)) throw new Error(`files: "${as}" is not a usable name; use letters, digits, dot, dash and underscore (set "as")`);
		let size: number;
		try {
			const stat = statSync(source);
			if (!stat.isFile()) throw new Error("not a file");
			size = stat.size;
		} catch (error) {
			throw new Error(`files: cannot read ${source} (${(error as Error).message})`);
		}
		if (size > MAX_FILE_BYTES) throw new Error(`files: ${as} is ${size} bytes, over the ${MAX_FILE_BYTES} limit for one file; reduce or sample it first`);
		if (!MIME[extname(as).toLowerCase()]) throw new Error(`files: ${as} has an extension the page cannot use; supported: ${Object.keys(MIME).join(" ")}`);
		copyFileSync(source, join(target, as));
	}
}

function attached(dir: string, id: string): (AttachedFile & { file: string })[] {
	const target = join(pageDir(dir, id), "files");
	if (!existsSync(target)) return [];
	return readdirSync(target).sort().map((as) => {
		const file = join(target, as);
		return { as, file, bytes: statSync(file).size, mime: MIME[extname(as).toLowerCase()] ?? "application/octet-stream" };
	});
}

/** Resolve `pv-file:name` references to data URIs and collect text files for pv.file(). */
function inlineFiles(body: string, files: (AttachedFile & { file: string })[]): { body: string; data: Record<string, string> } {
	const byName = new Map(files.map((file) => [file.as, file]));
	const data: Record<string, string> = {};
	for (const file of files) if (isText(file.mime)) data[file.as] = readFileSync(file.file, "utf8");
	const out = body.replace(/pv-file:([\w][\w.-]*)/g, (_all, name: string) => {
		// A trailing dot is sentence punctuation, not part of the name.
		const key = byName.has(name) ? name : name.replace(/\.+$/, "");
		const file = byName.get(key);
		if (!file) throw new Error(`the page refers to pv-file:${name}, but no such file is attached (attached: ${[...byName.keys()].join(", ") || "none"}); pass it in files: [{path, as: "${name}"}]`);
		return `data:${file.mime};base64,${readFileSync(file.file).toString("base64")}${name.slice(key.length)}`;
	});
	return { body: out, data };
}

// ---- meta ---------------------------------------------------------------

function readMeta(dir: string, id: string): PageMeta | undefined {
	const meta = readJson<PageMeta>(metaFile(dir, id));
	if (meta && typeof meta.id === "string" && typeof meta.version === "number" && Array.isArray(meta.versions)) return meta;
	return legacyMeta(dir, `${id}.html`);
}

/** Describe a page file that has no meta.json: title and description from its head, time from its name. */
function legacyMeta(dir: string, name: string): PageMeta | undefined {
	try {
		const file = join(dir, name);
		if (!PAGE_NAME.test(name) || !statSync(file).isFile()) return undefined;
		const head = readHead(file, 16_384);
		const unescape = (text: string) => text.replace(/&#(\d+);/g, (_all, code) => String.fromCharCode(Number(code)));
		const title = /<title>([^<]*)<\/title>/.exec(head)?.[1];
		const summary = /<meta name="description" content="([^"<]*)">/.exec(head)?.[1];
		const kind = /<meta name="pv-kind" content="([a-z]+)">/.exec(head)?.[1] as Kind | undefined;
		const [y, mo, d, hm] = [name.slice(0, 4), name.slice(5, 7), name.slice(8, 10), name.slice(11, 15)];
		const named = new Date(Number(y), Number(mo) - 1, Number(d), Number(hm.slice(0, 2)), Number(hm.slice(2)));
		const at = (Number.isNaN(named.getTime()) ? statSync(file).mtime : named).toISOString();
		const id = name.slice(0, -5);
		return {
			id, name, title: title ? unescape(title) : id, summary: summary ? unescape(summary) : undefined,
			kind: kind && KINDS.includes(kind) ? kind : "explainer", version: 1, created: at, updated: at, legacy: true,
			versions: [{ n: 1, at, bytes: statSync(file).size }], files: [],
		};
	} catch {
		return undefined;
	}
}

function writeMeta(dir: string, meta: PageMeta): void {
	mkdirSync(pageDir(dir, meta.id), { recursive: true });
	writeAtomic(metaFile(dir, meta.id), `${JSON.stringify(meta, null, 1)}\n`);
}

/** The body markup of a page written before sources were stored: everything between the shell header and </body>. */
function legacyBody(page: string): string {
	const start = /<\/header>\n?/.exec(page);
	const from = start ? start.index + start[0].length : (/<body[^>]*>\n?/.exec(page)?.index ?? 0);
	const end = page.lastIndexOf("</body>");
	return page.slice(from, end < 0 ? undefined : end).trim();
}

/** Give a legacy page a data directory, so it can take versions, notes and edits like any other. */
function adopt(dir: string, id: string): PageMeta {
	const stored = readJson<PageMeta>(metaFile(dir, id));
	if (stored) return stored;
	const meta = legacyMeta(dir, `${id}.html`);
	if (!meta) throw new Error(`no page ${id}`);
	mkdirSync(pageDir(dir, id), { recursive: true });
	writeFileSync(join(pageDir(dir, id), "v1.body.html"), legacyBody(readFileSync(liveFile(dir, id), "utf8")));
	delete meta.legacy;
	writeMeta(dir, meta);
	return meta;
}

// ---- finding pages ------------------------------------------------------

/** Every page, pinned first, then most recently updated. Unreadable entries are skipped, never fatal. */
export function listVisuals(dir: string): PageMeta[] {
	const pages = new Map<string, PageMeta>();
	let entries: string[] = [];
	try { entries = readdirSync(dir); } catch { return []; }
	for (const name of entries) {
		if (!PAGE_NAME.test(name)) continue;
		const id = name.slice(0, -5);
		try {
			if (!statSync(join(dir, name)).isFile()) continue;
			const meta = readJson<PageMeta>(metaFile(dir, id)) ?? legacyMeta(dir, name);
			if (!meta || typeof meta.title !== "string") continue;
			const notes = readJson<Note[]>(join(pageDir(dir, id), "notes.json"));
			if (Array.isArray(notes) && notes.length) meta.notes = { open: notes.filter((note) => note.status === "open").length, resolved: notes.filter((note) => note.status !== "open").length };
			meta.thumb = existsSync(join(pageDir(dir, id), "thumb.png"));
			pages.set(id, { ...meta, id, name });
		} catch {}
	}
	return [...pages.values()].sort((a, b) => Number(Boolean(b.pinned)) - Number(Boolean(a.pinned)) || b.updated.localeCompare(a.updated) || b.id.localeCompare(a.id));
}

/** Page file names, most recently updated first (pins do not reorder this list). */
export function listPages(dir: string): string[] {
	return listVisuals(dir).sort((a, b) => b.updated.localeCompare(a.updated) || b.id.localeCompare(a.id)).map((page) => page.name);
}

export interface Query { query?: string; project?: string; session?: string; limit?: number }

/** Pages whose id, title, summary or project contains every word of the query. */
export function findVisuals(dir: string, { query, project, session, limit }: Query = {}): PageMeta[] {
	const words = (query ?? "").toLowerCase().split(/\s+/).filter(Boolean);
	const found = listVisuals(dir).filter((page) => {
		if (project && page.project !== project) return false;
		if (session && page.session !== session) return false;
		const hay = `${page.id} ${page.title} ${page.summary ?? ""} ${page.project ?? ""} ${page.kind}`.toLowerCase();
		return words.every((word) => hay.includes(word));
	});
	return limit ? found.slice(0, limit) : found;
}

/**
 * Turn what a caller has (an id, a file name, a URL, or part of a title) into a
 * page id. Ambiguous or unknown references throw with the candidates.
 */
export function resolvePage(dir: string, ref: string): string {
	let text = String(ref ?? "").trim();
	if (!text) throw new Error("page is empty; pass a page id (list_ui shows them)");
	if (/^https?:\/\//i.test(text) || text.includes("/")) {
		const path = text.replace(/[?#].*$/, "").replace(/\/+$/, "");
		try { text = decodeURIComponent(path.slice(path.lastIndexOf("/") + 1)); } catch { text = path.slice(path.lastIndexOf("/") + 1); }
	}
	text = text.replace(/\.html$/i, "");
	if (PAGE_ID.test(text) && existsSync(liveFile(dir, text))) return text;
	const needle = text.toLowerCase();
	const matches = listVisuals(dir).filter((page) => page.id.toLowerCase().includes(needle) || page.title.toLowerCase().includes(needle));
	if (matches.length === 1) return matches[0].id;
	if (!matches.length) throw new Error(`no page matches "${ref}"; list_ui shows the pages that exist`);
	const exact = matches.filter((page) => page.title.toLowerCase() === needle);
	if (exact.length === 1) return exact[0].id;
	throw new Error(`"${ref}" matches ${matches.length} pages; use an id: ${matches.slice(0, 6).map((page) => `${page.id} ("${page.title}")`).join(", ")}${matches.length > 6 ? ", …" : ""}`);
}

// ---- publishing ---------------------------------------------------------

const theme = (): Theme => {
	const value = process.env.PI_VISUAL_THEME;
	return value === "dark" || value === "light" ? value : "auto";
};

interface Draft { title: string; summary?: string; kind: Kind; body: string }

/** Write version `meta.version` of a page: source, rendered live file, meta. The caller holds the page lock. */
function commit(dir: string, meta: PageMeta, draft: Draft, origin: Origin | undefined, now: Date): SavedVisual {
	const id = meta.id;
	const files = attached(dir, id);
	const { body, data } = inlineFiles(draft.body, files);
	const page = pageShell({ id, version: meta.version, title: draft.title, summary: draft.summary, kind: draft.kind, theme: theme(), body, data, now });
	const bytes = Buffer.byteLength(page);
	if (bytes > MAX_PAGE_BYTES) throw new Error(`the page with its attached files is ${bytes} bytes, over the ${MAX_PAGE_BYTES} limit; attach less or reduce the files`);
	const live = liveFile(dir, id);
	const previous = meta.version - 1;
	if (previous >= 1 && existsSync(live)) copyFileSync(live, join(pageDir(dir, id), `v${previous}.html`));
	writeFileSync(join(pageDir(dir, id), `v${meta.version}.body.html`), draft.body);
	writeAtomic(live, page);
	const at = now.toISOString();
	Object.assign(meta, {
		name: `${id}.html`, title: draft.title, summary: draft.summary, kind: draft.kind, updated: at,
		files: files.map(({ as, bytes: size, mime }) => ({ as, bytes: size, mime })),
		cwd: origin?.cwd ?? meta.cwd, project: origin?.project ?? meta.project, session: origin?.session ?? meta.session,
	});
	delete meta.check;
	meta.versions.push({ n: meta.version, at, bytes, session: origin?.session });
	// Old rendered versions are pruned; their sources stay.
	for (const old of meta.versions.slice(0, -KEPT_RENDERED_VERSIONS - 1)) rmSync(join(pageDir(dir, id), `v${old.n}.html`), { force: true });
	writeMeta(dir, meta);
	return { id, name: `${id}.html`, file: live, version: meta.version, created: meta.version === 1, meta };
}

/** Change an existing page under its lock, after checking the caller's base version. */
function revise(dir: string, ref: string, baseVersion: number | undefined, change: (current: Draft, meta: PageMeta) => Draft, files: FileRef[] | undefined, origin: Origin | undefined, now: Date): SavedVisual {
	const id = resolvePage(dir, ref);
	mkdirSync(pageDir(dir, id), { recursive: true });
	const saved = withLock(join(pageDir(dir, id), ".lock"), () => {
		const meta = adopt(dir, id);
		if (baseVersion !== meta.version) throw new StaleBaseError(id, baseVersion, meta);
		const current: Draft = { title: meta.title, summary: meta.summary, kind: meta.kind, body: readBody(dir, id, meta.version) };
		const next = change(current, meta);
		validate({ title: next.title, summary: next.summary, html: next.body, kind: next.kind });
		attachFiles(dir, id, files ?? [], origin?.cwd);
		meta.version += 1;
		return commit(dir, meta, { ...next, title: oneLine(next.title), summary: next.summary ? oneLine(next.summary) || undefined : undefined }, origin, now);
	});
	writeIndex(dir);
	return saved;
}

/**
 * Publish a page. Without `page` this creates one (a new id and URL). With
 * `page` and `baseVersion` it publishes the next version of that page at the
 * same URL, and refuses when the page has changed since `baseVersion`.
 */
export function saveVisual(dir: string, visual: Visual, now = new Date()): SavedVisual {
	validate(visual);
	const draft = (kind: Kind): Draft => ({ title: oneLine(visual.title), summary: visual.summary ? oneLine(visual.summary) || undefined : undefined, kind, body: visual.html });
	if (visual.page !== undefined) {
		return revise(dir, visual.page, visual.baseVersion, (current) => draft(visual.kind ?? current.kind), visual.files, visual.origin, now);
	}
	mkdirSync(dataDir(dir), { recursive: true });
	const { date, hh, mm } = clock(now);
	const base = `${date}-${hh}${mm}-${slugify(visual.title)}`;
	// mkdir is the reservation: two sessions publishing the same title in the same minute get different ids.
	let id = base;
	for (let n = 2; ; n++) {
		try {
			if (existsSync(liveFile(dir, id))) throw Object.assign(new Error("taken"), { code: "EEXIST" });
			mkdirSync(pageDir(dir, id));
			break;
		} catch (error) {
			if ((error as NodeJS.ErrnoException).code !== "EEXIST") throw error;
			id = `${base}-${n}`;
		}
	}
	let saved: SavedVisual;
	try {
		attachFiles(dir, id, visual.files ?? [], visual.origin?.cwd);
		const at = now.toISOString();
		const meta: PageMeta = { id, name: `${id}.html`, title: "", kind: "explainer", version: 1, created: at, updated: at, versions: [], files: [] };
		saved = commit(dir, meta, draft(visual.kind ?? "explainer"), visual.origin, now);
	} catch (error) {
		rmSync(pageDir(dir, id), { recursive: true, force: true });
		rmSync(liveFile(dir, id), { force: true });
		throw error;
	}
	writeIndex(dir);
	return saved;
}

export interface Edit { old_text: string; new_text: string }

/** Apply exact-string replacements. Each old_text must occur exactly once in the text as it stands; all or nothing. */
export function applyEdits(source: string, edits: Edit[]): string {
	let text = source;
	edits.forEach((edit, i) => {
		const label = `edit ${i + 1}`;
		if (typeof edit?.old_text !== "string" || typeof edit?.new_text !== "string") throw new Error(`${label}: needs old_text and new_text strings`);
		if (!edit.old_text) throw new Error(`${label}: old_text is empty`);
		const first = text.indexOf(edit.old_text);
		const shown = JSON.stringify(edit.old_text.length > 80 ? `${edit.old_text.slice(0, 80)}…` : edit.old_text);
		if (first < 0) throw new Error(`${label}: old_text ${shown} is not in the page source${i ? " (after the earlier edits in this call)" : ""}; nothing was changed. Copy the text exactly from read_ui, including whitespace.`);
		const lines: number[] = [];
		for (let at = first; at >= 0 && lines.length < 6; at = text.indexOf(edit.old_text, at + 1)) lines.push(lineAt(text, at));
		if (lines.length > 1) throw new Error(`${label}: old_text ${shown} occurs ${lines.length === 6 ? "6 or more" : lines.length} times (lines ${lines.join(", ")}); nothing was changed. Include more of the surrounding text so it matches once.`);
		text = text.slice(0, first) + edit.new_text + text.slice(first + edit.old_text.length);
	});
	return text;
}

export interface EditRequest {
	page: string;
	baseVersion: number;
	edits?: Edit[];
	title?: string;
	summary?: string;
	kind?: Kind;
	files?: FileRef[];
	origin?: Origin;
}

/** Publish the next version of a page by replacing text in its source, without resending the page. */
export function editVisual(dir: string, request: EditRequest, now = new Date()): SavedVisual {
	if (!request.edits?.length && request.title === undefined && request.summary === undefined && request.kind === undefined && !request.files?.length) {
		throw new Error("nothing to change: pass edits, or a new title, summary, kind or files");
	}
	return revise(dir, request.page, request.baseVersion, (current) => ({
		title: request.title ?? current.title,
		summary: request.summary ?? current.summary,
		kind: request.kind ?? current.kind,
		body: applyEdits(current.body, request.edits ?? []),
	}), request.files, request.origin, now);
}

function readBody(dir: string, id: string, version: number): string {
	try {
		return readFileSync(join(pageDir(dir, id), `v${version}.body.html`), "utf8");
	} catch {
		throw new Error(`the source of version ${version} of page ${id} is not on disk`);
	}
}

/** The body source of a page (the live version unless one is named), with its meta. */
export function readVisual(dir: string, ref: string, version?: number): { meta: PageMeta; version: number; body: string } {
	const id = resolvePage(dir, ref);
	const meta = readMeta(dir, id);
	if (!meta) throw new Error(`no page ${id}`);
	const wanted = version ?? meta.version;
	if (!meta.versions.some((entry) => entry.n === wanted)) throw new Error(`page ${id} has no version ${wanted}; it has versions ${meta.versions.map((entry) => entry.n).join(", ")}`);
	const body = meta.legacy ? legacyBody(readFileSync(liveFile(dir, id), "utf8")) : readBody(dir, id, wanted);
	return { meta, version: wanted, body };
}

/** The rendered file of one version: the live file, or a superseded one kept beside the page data. */
export function versionFile(dir: string, id: string, version?: number): string | undefined {
	const meta = readMeta(dir, id);
	if (!meta) return undefined;
	const file = version === undefined || version === meta.version ? liveFile(dir, id) : join(pageDir(dir, id), `v${version}.html`);
	return existsSync(file) ? file : undefined;
}

export function pinVisual(dir: string, ref: string, pinned: boolean): PageMeta {
	const id = resolvePage(dir, ref);
	mkdirSync(pageDir(dir, id), { recursive: true });
	const meta = withLock(join(pageDir(dir, id), ".lock"), () => {
		const current = adopt(dir, id);
		current.pinned = pinned || undefined;
		writeMeta(dir, current);
		return current;
	});
	writeIndex(dir);
	return meta;
}

/** Move a page and its data to the trash. Trash older than 30 days is removed on the way. */
export function deleteVisual(dir: string, ref: string): { id: string; title: string; trash: string } {
	const id = resolvePage(dir, ref);
	const meta = readMeta(dir, id);
	const trash = join(dataDir(dir), ".trash");
	mkdirSync(trash, { recursive: true });
	for (const old of readdirSync(trash)) {
		try { if (Date.now() - statSync(join(trash, old)).mtimeMs > 30 * 86_400_000) rmSync(join(trash, old), { recursive: true, force: true }); } catch {}
	}
	const target = join(trash, `${id}--${Date.now()}`);
	mkdirSync(target, { recursive: true });
	renameSync(liveFile(dir, id), join(target, `${id}.html`));
	if (existsSync(pageDir(dir, id))) renameSync(pageDir(dir, id), join(target, "data"));
	writeIndex(dir);
	return { id, title: meta?.title ?? id, trash: target };
}

/** Record what the browser check found, for the index and for list_ui. */
export function recordCheck(dir: string, id: string, check: CheckSummary, thumb?: Uint8Array): void {
	try {
		mkdirSync(pageDir(dir, id), { recursive: true });
		if (thumb) writeAtomic(join(pageDir(dir, id), "thumb.png"), thumb);
		const meta = readJson<PageMeta>(metaFile(dir, id));
		if (meta) {
			meta.check = check;
			const last = meta.versions.at(-1);
			try { if (last) last.bytes = statSync(liveFile(dir, id)).size; } catch {}
			writeMeta(dir, meta);
		}
		writeIndex(dir);
	} catch {}
}

// ---- notes --------------------------------------------------------------

const notesFile = (dir: string, id: string) => join(pageDir(dir, id), "notes.json");

export function readNotes(dir: string, ref: string): Note[] {
	const id = resolvePage(dir, ref);
	const notes = readJson<Note[]>(notesFile(dir, id));
	return Array.isArray(notes) ? notes : [];
}

/** Store a note the reader left on a page. Appends a line to _pv/notes.log so sessions can notice it cheaply. */
export function addNote(dir: string, ref: string, input: { text: string; version?: number; selector?: string; tag?: string; quote?: string; heading?: string }, now = new Date()): Note {
	const id = resolvePage(dir, ref);
	const text = String(input.text ?? "").trim().slice(0, 4000);
	if (!text) throw new Error("note text is empty");
	mkdirSync(pageDir(dir, id), { recursive: true });
	const clip = (value: unknown, max: number) => (typeof value === "string" && value.trim() ? value.trim().slice(0, max) : undefined);
	const note = withLock(join(pageDir(dir, id), ".lock"), () => {
		const meta = adopt(dir, id);
		const notes = readJson<Note[]>(notesFile(dir, id)) ?? [];
		const next = 1 + notes.reduce((max, item) => Math.max(max, Number(item.id.slice(1)) || 0), 0);
		const created: Note = {
			id: `n${next}`, at: now.toISOString(), version: Number(input.version) || meta.version, text,
			selector: clip(input.selector, 300), tag: clip(input.tag, 40), quote: clip(input.quote, 300), heading: clip(input.heading, 160), status: "open",
		};
		notes.push(created);
		writeAtomic(notesFile(dir, id), `${JSON.stringify(notes, null, 1)}\n`);
		return created;
	});
	appendFileSync(join(dataDir(dir), "notes.log"), `${JSON.stringify({ page: id, id: note.id, at: note.at })}\n`);
	writeIndex(dir);
	return note;
}

/** Mark notes resolved (with an optional reply shown to the reader), or remove one the reader withdrew. */
export function updateNotes(dir: string, ref: string, changes: { id: string; reply?: string; remove?: boolean }[], now = new Date()): Note[] {
	const id = resolvePage(dir, ref);
	const notes = withLock(join(pageDir(dir, id), ".lock"), () => {
		let all = readJson<Note[]>(notesFile(dir, id)) ?? [];
		for (const change of changes) {
			const note = all.find((item) => item.id === change.id);
			if (!note) throw new Error(`page ${id} has no note ${change.id}; it has ${all.map((item) => item.id).join(", ") || "none"}`);
			if (change.remove) all = all.filter((item) => item !== note);
			else Object.assign(note, { status: "resolved", resolvedAt: now.toISOString(), reply: change.reply?.trim().slice(0, 2000) || note.reply });
		}
		writeAtomic(notesFile(dir, id), `${JSON.stringify(all, null, 1)}\n`);
		return all;
	});
	writeIndex(dir);
	return notes;
}

/** How the agent should read one note: what the reader pointed at, then what they wrote. */
export function describeNote(page: PageMeta, note: Note): string {
	const where = [note.heading && `under "${note.heading}"`, note.tag && `<${note.tag}>`, note.selector && `selector ${note.selector}`].filter(Boolean).join(", ");
	return `[${note.id}] on "${page.title}" (page ${page.id}, v${note.version})${where ? `, ${where}` : ""}${note.quote ? `, on the text "${note.quote}"` : ""}: ${note.text}`;
}

// ---- index --------------------------------------------------------------

/** Write index.html if it is missing, so the index URL works before the first page. */
export function ensureIndex(dir: string): void {
	if (existsSync(join(dir, INDEX_FILE))) return;
	mkdirSync(dir, { recursive: true });
	writeIndex(dir);
}

const INDEX_CSP = "default-src 'none'; style-src 'unsafe-inline'; script-src 'unsafe-inline'; img-src 'self' data: file:; connect-src 'self'; base-uri 'none'; form-action 'none'";

const INDEX_CSS = `
body { max-width: 1100px; }
.bar { display: flex; flex-wrap: wrap; gap: 12px; align-items: center; margin-bottom: 8px; }
.bar input[type="search"] { flex: 1 1 320px; min-width: 0; padding: 8px 12px; }
.bar output { color: var(--soft); font-size: .85rem; }
h2 { font-size: .85rem; text-transform: uppercase; letter-spacing: .08em; color: var(--soft); margin: 28px 0 4px; }
ul { list-style: none; padding: 0; margin: 0; }
li { display: grid; grid-template-columns: 168px minmax(0, 1fr) auto; gap: 16px; align-items: start; padding: 12px 0; border-bottom: 1px solid var(--line); max-width: none; }
li[hidden], section[hidden] { display: none; }
.thumb { display: block; width: 168px; aspect-ratio: 16 / 10; border: 1px solid var(--line); border-radius: 6px; overflow: hidden; background: var(--panel); }
.thumb img { display: block; width: 100%; height: 100%; object-fit: cover; object-position: top left; }
.title { font-size: 1.05rem; color: var(--strong); text-decoration: none; font-weight: 600; }
.title:hover { text-decoration: underline; }
li p { color: var(--soft); margin: 4px 0; max-width: 80ch; }
small { color: var(--soft); display: block; margin-top: 4px; }
.tag { display: inline-block; border: 1px solid var(--line); border-radius: 4px; padding: 0 6px; font-size: .75rem; color: var(--soft); margin-left: 6px; vertical-align: 2px; }
.tag.note { color: var(--yellow); border-color: currentColor; }
.tag.warn { color: var(--red); border-color: currentColor; }
.acts { display: flex; gap: 6px; }
.acts button { font-size: .8rem; padding: 3px 8px; color: var(--soft); }
html:not(.served) .acts { display: none; }
@media (max-width: 700px) { li { grid-template-columns: minmax(0, 1fr); } .thumb { display: none; } }
`;

const INDEX_JS = `
(() => {
	const served = location.protocol.startsWith("http");
	const q = document.getElementById("q");
	const project = document.getElementById("project");
	const count = document.getElementById("count");
	const rows = [...document.querySelectorAll("li[data-id]")];
	if (served) {
		document.documentElement.classList.add("served");
		// Served pages open in the viewer (notes, versions, live reload); from disk they open as files.
		for (const link of document.querySelectorAll("a[data-page]")) link.href = encodeURIComponent(link.dataset.page);
	}
	const day = (date) => date.getFullYear() + "-" + String(date.getMonth() + 1).padStart(2, "0") + "-" + String(date.getDate()).padStart(2, "0");
	const today = day(new Date());
	const yesterday = day(new Date(Date.now() - 86400000));
	for (const heading of document.querySelectorAll("h2[data-day]")) {
		if (heading.dataset.day === today) heading.textContent = "Today";
		else if (heading.dataset.day === yesterday) heading.textContent = "Yesterday";
	}
	const apply = () => {
		const words = q.value.toLowerCase().split(/\\s+/).filter(Boolean);
		let shown = 0;
		for (const row of rows) {
			const hit = words.every((word) => row.dataset.search.includes(word)) && (!project || !project.value || row.dataset.project === project.value);
			row.hidden = !hit;
			if (hit) shown++;
		}
		for (const group of document.querySelectorAll("section[data-group]")) group.hidden = !group.querySelector("li:not([hidden])");
		count.textContent = shown === rows.length ? rows.length + (rows.length === 1 ? " page" : " pages") : shown + " of " + rows.length;
		try { history.replaceState(null, "", q.value ? "#q=" + encodeURIComponent(q.value) : location.pathname); } catch {}
	};
	const initial = /^#q=(.*)$/.exec(location.hash);
	if (initial) { try { q.value = decodeURIComponent(initial[1]); } catch {} }
	q.addEventListener("input", apply);
	project?.addEventListener("change", apply);
	addEventListener("keydown", (event) => { if (event.key === "/" && document.activeElement !== q) { event.preventDefault(); q.focus(); } });
	apply();
	if (!served) return;
	const post = (path, body) => fetch(path, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
	document.addEventListener("click", async (event) => {
		const button = event.target.closest("button[data-act]");
		if (!button) return;
		const row = button.closest("li");
		const id = row.dataset.id;
		if (button.dataset.act === "delete") {
			if (!confirm('Delete "' + row.querySelector(".title").textContent + '"? It moves to the trash folder for 30 days.')) return;
			await post("/api/delete", { page: id });
		} else await post("/api/pin", { page: id, pinned: button.dataset.pinned !== "true" });
		location.reload();
	});
	try {
		const events = new EventSource("/api/events");
		events.addEventListener("index", () => location.reload());
	} catch {}
})();
`;

function indexHtml(pages: PageMeta[]): string {
	const dayOf = (iso: string) => clock(new Date(iso)).date;
	const timeOf = (iso: string) => { const { hh, mm } = clock(new Date(iso)); return `${hh}:${mm}`; };
	const label = (day: string) => new Date(`${day}T12:00:00`).toLocaleDateString("en-GB", { weekday: "short", day: "numeric", month: "short", year: "numeric" });
	const row = (page: PageMeta) => {
		const href = encodeURIComponent(page.name);
		const search = escapeHtml(`${page.title} ${page.summary ?? ""} ${page.project ?? ""} ${page.kind} ${page.id}`.toLowerCase());
		const tags = [
			page.kind !== "explainer" ? `<span class="tag">${page.kind}</span>` : "",
			page.notes?.open ? `<span class="tag note">${page.notes.open} open note${page.notes.open === 1 ? "" : "s"}</span>` : "",
			page.check && page.check.issues > 0 ? `<span class="tag warn">${page.check.issues} check issue${page.check.issues === 1 ? "" : "s"}</span>` : "",
		].join("");
		const facts = [
			page.version > 1 ? `version ${page.version}` : "",
			page.project ? escapeHtml(page.project) : "",
			`${page.pinned ? `${dayOf(page.updated)} ` : ""}${timeOf(page.updated)}`,
		].filter(Boolean).join(" · ");
		const thumb = page.thumb ? `<img loading="lazy" alt="" src="${DATA}/${encodeURIComponent(page.id)}/thumb.png">` : "";
		return `<li data-id="${escapeHtml(page.id)}" data-project="${escapeHtml(page.project ?? "")}" data-search="${search}"><a class="thumb" tabindex="-1" aria-hidden="true" data-page="${escapeHtml(page.id)}" href="${href}">${thumb}</a><div><a class="title" data-page="${escapeHtml(page.id)}" href="${href}">${escapeHtml(page.title)}</a>${tags}${page.summary ? `<p>${escapeHtml(page.summary)}</p>` : ""}<small>${facts}</small></div><span class="acts"><button data-act="pin" data-pinned="${Boolean(page.pinned)}">${page.pinned ? "Unpin" : "Pin"}</button><button data-act="delete">Delete</button></span></li>`;
	};
	const groups: { key: string; heading: string; pages: PageMeta[] }[] = [];
	const pinned = pages.filter((page) => page.pinned);
	if (pinned.length) groups.push({ key: "pinned", heading: "<h2>Pinned</h2>", pages: pinned });
	for (const page of pages.filter((item) => !item.pinned)) {
		const day = dayOf(page.updated);
		if (groups.at(-1)?.key !== day) groups.push({ key: day, heading: `<h2 data-day="${day}">${escapeHtml(label(day))}</h2>`, pages: [] });
		groups.at(-1)!.pages.push(page);
	}
	const projects = [...new Set(pages.map((page) => page.project).filter(Boolean))].sort() as string[];
	const select = projects.length > 1 ? `<select id="project" aria-label="Project"><option value="">All projects</option>${projects.map((name) => `<option>${escapeHtml(name)}</option>`).join("")}</select>` : "";
	const sections = groups.map((group) => `<section data-group="${group.key}">${group.heading}\n<ul>\n${group.pages.map(row).join("\n")}\n</ul></section>`).join("\n");
	return `<!doctype html>
<html lang="en" data-pv-kind="index">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta http-equiv="Content-Security-Policy" content="${INDEX_CSP}">
<meta name="pv-kind" content="index">
<title>pi visuals</title>
<style>${TOKEN_CSS}${BASE_CSS}${INDEX_CSS}</style>
</head>
<body>
<header class="pv"><h1>pi visuals</h1></header>
<main>
<div class="bar"><input type="search" id="q" placeholder="Filter by title, summary, project or kind (press /)" aria-label="Filter pages" autocomplete="off">${select}<output id="count" for="q">${pages.length} page${pages.length === 1 ? "" : "s"}</output></div>
${sections || "<p>Nothing yet.</p>"}
</main>
<script>${INDEX_JS}</script>
</body>
</html>
`;
}

/** Regenerate index.html and index.json: one row per page. Serialised, so concurrent publishers cannot lose a row. */
export function writeIndex(dir: string): void {
	mkdirSync(dataDir(dir), { recursive: true });
	withLock(join(dataDir(dir), ".index.lock"), () => {
		const pages = listVisuals(dir);
		writeAtomic(join(dir, "index.json"), `${JSON.stringify({ updated: new Date().toISOString(), pages }, null, 1)}\n`);
		writeAtomic(join(dir, INDEX_FILE), indexHtml(pages));
	});
}

// ---- requests -----------------------------------------------------------

/**
 * Map a request path to a page file inside `dir`: "/" and "/index.html" are
 * the index, "/<page>.html" a live page. Anything else, anything that is not a
 * regular file, and anything that resolves outside the directory is undefined.
 */
export function resolveRequest(dir: string, urlPath: string): string | undefined {
	let path: string;
	try {
		path = decodeURIComponent(urlPath.split("?")[0] ?? "/");
	} catch {
		return undefined;
	}
	if (path === "/" || path === "") path = `/${INDEX_FILE}`;
	const name = path.slice(1);
	if (name !== INDEX_FILE && !PAGE_NAME.test(name)) return undefined;
	try {
		const root = realpathSync(resolve(dir));
		const file = realpathSync(join(root, name));
		// The file itself, not a link to something else: a symlink named like a page serves nothing.
		if (file !== join(root, name) || !statSync(file).isFile()) return undefined;
		return file;
	} catch {
		return undefined;
	}
}
