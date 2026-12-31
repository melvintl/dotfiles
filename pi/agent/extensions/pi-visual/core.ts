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
import { createHash } from "node:crypto";
import { homedir } from "node:os";
import { basename, dirname, extname, isAbsolute, join, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { clock, escapeHtml, jsonForScript, KINDS, pageShell, TOKEN_CSS, BASE_CSS, type Kind, type Theme } from "./shell.ts";

const HERE = dirname(fileURLToPath(import.meta.url));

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
	/** The project's name, for display and search: the repository's folder name. */
	project?: string;
	/** The project itself: the full path of the repository's main checkout (see projectRoot). */
	root?: string;
	session?: string;
}

/**
 * The project a directory belongs to: the repository's main checkout, as a full path. A git
 * worktree resolves to the repository it was made from (its `.git` is a file naming a directory
 * under the main `.git`), so pages made in a worktree stay with their repository when the worktree
 * is removed. Outside any repository it is the directory itself. Two repositories with the same
 * folder name are two projects.
 */
export function projectRoot(cwd: string): string {
	const real = (path: string) => { try { return realpathSync(path); } catch { return path; } };
	const start = resolve(cwd);
	for (let at = start; ; at = dirname(at)) {
		let kind = "";
		try { const stat = statSync(join(at, ".git")); kind = stat.isDirectory() ? "dir" : stat.isFile() ? "file" : ""; } catch {}
		if (kind === "dir") return real(at);
		if (kind === "file") {
			try {
				const named = /^gitdir:\s*(.+)$/m.exec(readFileSync(join(at, ".git"), "utf8"))?.[1]?.trim();
				if (named) {
					const own = resolve(at, named);
					const common = resolve(own, readFileSync(join(own, "commondir"), "utf8").trim());
					if (basename(common) === ".git") return real(dirname(common));
				}
			} catch {}
			return real(at);
		}
		if (dirname(at) === at) return real(start);
	}
}

export interface Visual {
	/** Required for a new page. On a republish, omit it to keep the page's title. */
	title?: string;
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
	/** Names of attached files to drop from this version on. */
	removeFiles?: string[];
	origin?: Origin;
}

export interface VersionInfo {
	n: number;
	at: string;
	bytes: number;
	session?: string;
	/** The files this version carries: name to content hash. Absent for a version without files. */
	files?: Record<string, string>;
}
/** `sha` names the stored copy (_pv/<id>/blobs/<sha>); files attached before versions recorded them have none. */
export interface AttachedFile { as: string; bytes: number; mime: string; sha?: string }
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
	/** Full path of the project (projectRoot). Pages from before this was kept have only the name. */
	root?: string;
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
	/** Set when a pi session was handed the note: which one, and when. Absent while the note waits for a session. */
	delivered?: { at: string; key: string; session?: string };
}

/** Thrown when `baseVersion` is not the live version. The message tells the model what to do next. */
export class StaleBaseError extends Error {
	current: number;
	constructor(id: string, base: number | undefined, meta: PageMeta) {
		const who = meta.versions.at(-1);
		super(
			base === undefined
				? `base_version is required to change page ${id}: it is at version ${meta.version}. Pass base_version: ${meta.version} if your change is based on that version (read_ui shows it).`
				: base > meta.version
					? `base_version ${base} does not exist yet: page ${id} is at version ${meta.version}. Pass base_version: ${meta.version} (read_ui shows the current source).`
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

const alive = (pid: number) => { try { process.kill(pid, 0); return true; } catch (error) { return (error as NodeJS.ErrnoException).code === "EPERM"; } };

/**
 * A directory as a lock: mkdir is atomic on every platform. The holder writes its pid inside, so a
 * lock left by a writer that died is taken over at once instead of blocking the next publish; a lock
 * with no pid (the writer died between the two steps) is taken over after a second.
 */
function withLock<T>(lock: string, fn: () => T): T {
	const until = Date.now() + 10_000;
	for (;;) {
		try {
			mkdirSync(lock);
			break;
		} catch (error) {
			if ((error as NodeJS.ErrnoException).code !== "EEXIST") throw error;
			try {
				const age = Date.now() - statSync(lock).mtimeMs;
				let owner: number | undefined;
				try { owner = Number(readFileSync(join(lock, "pid"), "utf8")) || undefined; } catch {}
				if (owner ? !alive(owner) || age > 30_000 : age > 1000) rmSync(lock, { recursive: true, force: true });
			} catch {}
			if (Date.now() > until) throw new Error(`could not lock ${lock}: another publish has held it for 10s; retry`);
			sleep(8 + Math.random() * 12);
		}
	}
	try {
		try { writeFileSync(join(lock, "pid"), String(process.pid)); } catch {}
		return fn();
	} finally {
		try { rmSync(lock, { recursive: true, force: true }); } catch {}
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
	// A tag name ends at whitespace, "/" or ">": <script-loader> and <style-guide> are custom elements, not raw text.
	// <noscript> (scripts run here), <xmp>, <iframe>, <noembed> and <noframes> hold text too: the browser builds no elements from it.
	const opener = /<!--|<(script|style|textarea|title|noscript|xmp|iframe|noembed|noframes)(?=[\s/>])[^>]*>/gi;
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
	const refresh = /<meta(?=[\s/>])[^>]*http-equiv\s*=\s*["']?refresh/i.exec(markup);
	if (refresh) throw new Error(`line ${lineAt(markup, refresh.index)}: <meta http-equiv="refresh"> would send the reader to another address; remove it and link to the address instead`);
	const base = /<base(?=[\s/>])/i.exec(markup);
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
 * The `path` rules of the permission policy (pi-permission-system/config.json and its per-machine
 * config.local.json, beside this extension), as [pattern, decision] in file order. Empty when the
 * policy is not installed next to this extension.
 */
export function pathPolicy(): [string, string][] {
	const rules: [string, string][] = [];
	for (const name of ["config.json", "config.local.json"]) {
		const config = readJson<{ permission?: { path?: Record<string, string> } }>(join(HERE, "..", "pi-permission-system", name));
		for (const [pattern, decision] of Object.entries(config?.permission?.path ?? {})) if (typeof decision === "string") rules.push([pattern, decision]);
	}
	return rules;
}

/** Glob as the permission policy reads it: "*" matches any run of characters, "~" is the home directory. */
const globMatches = (pattern: string, path: string, home: string) => {
	const full = pattern.startsWith("~/") ? home + pattern.slice(1) : pattern;
	return new RegExp(`^${full.split("*").map((part) => part.replace(/[.+?^${}()|[\]\\]/g, "\\$&")).join(".*")}$`).test(path);
};

/**
 * Files a page must never carry. render_ui and edit_ui read `file` and `files` themselves, outside
 * the permission system, so the same rule is applied here: a path the policy's `path` rules deny
 * (the last matching rule decides, as there) is refused. A short built-in list covers the same
 * ground when the policy is not installed beside this extension, and a few names it does not list.
 */
export function refuseSecretPath(path: string, rules = pathPolicy()): void {
	const given = resolve(path);
	// The spelling on disk: on a disk that ignores case, ~/.SSH/id_x is ~/.ssh/id_x and must be judged as that.
	const onDisk = (at: string): string => {
		try { return realpathSync.native(at); } catch {}
		// Not there (yet): the nearest directory that is, plus the rest as given.
		const up = dirname(at);
		return up === at ? at : join(onDisk(up), basename(at));
	};
	const real = onDisk(given);
	const home = homedir();
	const homeReal = onDisk(home);
	const refuse = () => { throw new Error(`${path} looks like a credential or private file (the permission policy denies reading it), so it cannot go into a page`); };
	for (const candidate of new Set([given, real])) {
		// As the policy sees it: under the home directory whichever way that is spelled.
		const spelled = candidate.startsWith(homeReal + sep) ? home + candidate.slice(homeReal.length) : candidate;
		let decision = "";
		for (const [pattern, verdict] of rules) if (pattern !== "*" && (globMatches(pattern, spelled, home) || globMatches(pattern, basename(spelled), home))) decision = verdict;
		if (decision === "deny") refuse();
		if (decision === "allow") continue;
		const inHome = spelled.startsWith(home + sep) ? spelled.slice(home.length + 1) : undefined;
		const name = basename(spelled).toLowerCase();
		const secret =
			(/(^|\.)env(\..+)?$/.test(name) && !name.endsWith(".env.example")) ||
			/\.(pem|key|p12|pfx)$/.test(name) ||
			name === "auth.json" || name === ".netrc" || name === ".npmrc" ||
			(inHome !== undefined && (
				/^\.(ssh|gnupg|aws)(\/|$)/.test(inHome) ||
				/^\.config\/(gh|gcloud|github-copilot)(\/|$)/.test(inHome) ||
				/^\.pi\/[^/]+\/sessions(\/|$)/.test(inHome) ||
				/^[^/]+\.local$/.test(inHome) ||
				inHome === ".claude.json" || inHome === ".docker/config.json"
			));
		if (secret) refuse();
	}
}

/** sha256 of the content, 16 hex digits: the name of a stored attached file. */
const shaOf = (data: Uint8Array) => createHash("sha256").update(data).digest("hex").slice(0, 16);
const blobFile = (dir: string, id: string, sha: string) => join(pageDir(dir, id), "blobs", sha);
/** The bytes of an attached file: its stored copy, or (attached before copies were named by content) files/<name>. */
const fileBytes = (dir: string, id: string, file: AttachedFile) => readFileSync(file.sha ? blobFile(dir, id, file.sha) : join(pageDir(dir, id), "files", file.as));

/**
 * The file set of the next version: the current one, plus `refs` read from disk (a file with the
 * same name is replaced), minus `remove`. New content is stored under its hash, so nothing a kept
 * version uses is overwritten, and a publish that fails afterwards attaches nothing.
 */
function stageFiles(dir: string, id: string, current: AttachedFile[], refs: FileRef[], remove: string[], cwd: string | undefined): AttachedFile[] {
	const files = new Map(current.map((file) => [file.as, file]));
	for (const name of remove) {
		if (!files.delete(name)) throw new Error(`remove_files: no attached file "${name}"; attached: ${[...files.keys()].join(", ") || "none"}`);
	}
	for (const ref of refs) {
		if (!ref?.path) throw new Error("files: every entry needs a path");
		const source = isAbsolute(ref.path) ? ref.path : resolve(cwd ?? process.cwd(), ref.path);
		refuseSecretPath(source);
		const as = ref.as ?? basename(source);
		if (!/^[\w][\w.-]{0,99}$/.test(as)) throw new Error(`files: "${as}" is not a usable name; use letters, digits, dot, dash and underscore (set "as")`);
		let data: Buffer;
		try {
			const stat = statSync(source);
			if (!stat.isFile()) throw new Error("not a file");
			if (stat.size > MAX_FILE_BYTES) throw Object.assign(new Error("too big"), { size: stat.size });
			data = readFileSync(source);
		} catch (error) {
			const size = (error as { size?: number }).size;
			if (size) throw new Error(`files: ${as} is ${size} bytes, over the ${MAX_FILE_BYTES} limit for one file; reduce or sample it first`);
			throw new Error(`files: cannot read ${source} (${(error as Error).message})`);
		}
		const mime = MIME[extname(as).toLowerCase()];
		if (!mime) throw new Error(`files: ${as} has an extension the page cannot use; supported: ${Object.keys(MIME).join(" ")}`);
		const sha = shaOf(data);
		mkdirSync(join(pageDir(dir, id), "blobs"), { recursive: true });
		if (!existsSync(blobFile(dir, id, sha))) writeAtomic(blobFile(dir, id, sha), data);
		files.set(as, { as, bytes: data.length, mime, sha });
	}
	return [...files.values()].sort((a, b) => a.as.localeCompare(b.as));
}

/** Resolve `pv-file:name` references to data URIs and collect text files for pv.file(). */
function inlineFiles(dir: string, id: string, body: string, files: AttachedFile[]): { body: string; data: Record<string, string> } {
	const byName = new Map(files.map((file) => [file.as, file]));
	const data: Record<string, string> = {};
	for (const file of files) if (isText(file.mime)) data[file.as] = fileBytes(dir, id, file).toString("utf8");
	const out = body.replace(/pv-file:([\w][\w.-]*)/g, (_all, name: string) => {
		// A trailing dot is sentence punctuation, not part of the name.
		const key = byName.has(name) ? name : name.replace(/\.+$/, "");
		const file = byName.get(key);
		if (!file) throw new Error(`the page refers to pv-file:${name}, but no such file is attached (attached: ${[...byName.keys()].join(", ") || "none"}); pass it in files: [{path, as: "${name}"}]`);
		return `data:${file.mime};base64,${fileBytes(dir, id, file).toString("base64")}${name.slice(key.length)}`;
	});
	return { body: out, data };
}

// A superseded version is kept as its rendered file with the attached files' contents taken out
// (each replaced by a short mark naming the stored copy), so ten versions of a page with a 5 MB
// CSV do not hold ten copies of it. readVersion() puts them back.
// Text that only looks like a mark (a page that writes "@@pv-blob:…" itself) is set apart first, and put back on reading.
const BLOB_WORD = "@@pv-blob";
function deflate(dir: string, id: string, html: string, files: AttachedFile[]): string {
	let out = html.split(BLOB_WORD).join(`${BLOB_WORD}@`);
	for (const file of files) {
		if (!file.sha || file.bytes < 512) continue;
		const bytes = fileBytes(dir, id, file);
		if (isText(file.mime)) out = out.split(jsonForScript(bytes.toString("utf8"))).join(`@@pv-blob:${file.sha}:json@@`);
		out = out.split(bytes.toString("base64")).join(`@@pv-blob:${file.sha}:b64@@`);
	}
	return out;
}
function inflate(dir: string, id: string, html: string): string {
	if (!html.includes(BLOB_WORD)) return html;
	// One pass, so text put back from a file is never itself read as a mark.
	return html.replace(/@@pv-blob(?:@|:([0-9a-f]{16}):(json|b64)@@)/g, (mark, sha: string | undefined, form: string) => {
		if (!sha) return BLOB_WORD;
		try {
			const bytes = readFileSync(blobFile(dir, id, sha));
			return form === "json" ? jsonForScript(bytes.toString("utf8")) : bytes.toString("base64");
		} catch { return mark; }
	});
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

/**
 * Pages whose id, title, summary, project or kind contains every word of the query, best match first:
 * the whole query in the title, then every word in the title, then matches elsewhere; newest first within each.
 */
export function findVisuals(dir: string, { query, project, session, limit }: Query = {}): PageMeta[] {
	const phrase = (query ?? "").toLowerCase().replace(/\s+/g, " ").trim();
	const words = phrase.split(" ").filter(Boolean);
	const ranked: [number, PageMeta][] = [];
	for (const page of listVisuals(dir).sort((a, b) => b.updated.localeCompare(a.updated) || b.id.localeCompare(a.id))) {
		if (project && page.project !== project) continue;
		if (session && page.session !== session) continue;
		const title = page.title.toLowerCase();
		const hay = `${page.id} ${title} ${page.summary ?? ""} ${page.project ?? ""} ${page.kind}`.toLowerCase();
		if (!words.every((word) => hay.includes(word))) continue;
		const titleWords = title.split(/[^\p{L}\p{N}]+/u);
		// Exact title; the phrase in the title; every word a whole word of the title ("7" is not in "47");
		// every word somewhere in the title; a match through the summary, project, kind or id.
		const whole = words.every((word) => titleWords.includes(word));
		const rank = !words.length || title === phrase ? 0 : title.includes(phrase) && whole ? 1 : whole ? 2 : title.includes(phrase) ? 3 : words.every((word) => title.includes(word)) ? 4 : 5;
		ranked.push([rank, page]);
	}
	// Pinned pages lead only when nothing was asked for.
	const found = ranked.sort((a, b) => a[0] - b[0] || (words.length ? 0 : Number(Boolean(b[1].pinned)) - Number(Boolean(a[1].pinned)))).map(([, page]) => page);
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

/** Write version `meta.version` of a page with the given files: source, rendered live file, meta. The caller holds the page lock. */
function commit(dir: string, meta: PageMeta, draft: Draft, files: AttachedFile[], origin: Origin | undefined, now: Date): SavedVisual {
	const id = meta.id;
	const { body, data } = inlineFiles(dir, id, draft.body, files);
	const page = pageShell({ id, version: meta.version, title: draft.title, summary: draft.summary, kind: draft.kind, theme: theme(), body, data, now });
	const bytes = Buffer.byteLength(page);
	if (bytes > MAX_PAGE_BYTES) throw new Error(`the page with its attached files is ${bytes} bytes, over the ${MAX_PAGE_BYTES} limit; attach less or reduce the files`);
	const live = liveFile(dir, id);
	const previous = meta.version - 1;
	if (previous >= 1 && existsSync(live)) writeFileSync(join(pageDir(dir, id), `v${previous}.html`), deflate(dir, id, readFileSync(live, "utf8"), meta.files ?? []));
	writeFileSync(join(pageDir(dir, id), `v${meta.version}.body.html`), draft.body);
	writeAtomic(live, page);
	const at = now.toISOString();
	Object.assign(meta, {
		name: `${id}.html`, title: draft.title, summary: draft.summary, kind: draft.kind, updated: at, files,
		cwd: origin?.cwd ?? meta.cwd, project: origin?.project ?? meta.project, session: origin?.session ?? meta.session,
		root: origin ? origin.root ?? (origin.cwd ? projectRoot(origin.cwd) : origin.project ? undefined : meta.root) : meta.root,
	});
	delete meta.check;
	const carried = Object.fromEntries(files.filter((file) => file.sha).map((file) => [file.as, file.sha!]));
	meta.versions.push({ n: meta.version, at, bytes, session: origin?.session, ...(Object.keys(carried).length ? { files: carried } : {}) });
	// Old rendered versions are pruned; their sources stay.
	for (const old of meta.versions.slice(0, -KEPT_RENDERED_VERSIONS - 1)) rmSync(join(pageDir(dir, id), `v${old.n}.html`), { force: true });
	writeMeta(dir, meta);
	// Stored copies of attached files go the same way: kept while one of those versions (or the live one) uses
	// them, so a file replaced thirty times does not stay thirty times.
	try {
		const used = new Set<string>((meta.files ?? []).map((file) => file.sha ?? ""));
		for (const kept of meta.versions.slice(-KEPT_RENDERED_VERSIONS - 1)) for (const sha of Object.values(kept.files ?? {})) used.add(sha);
		for (const name of readdirSync(join(pageDir(dir, id), "blobs"))) if (!used.has(name)) rmSync(join(pageDir(dir, id), "blobs", name), { force: true });
	} catch {}
	return { id, name: `${id}.html`, file: live, version: meta.version, created: meta.version === 1, meta };
}

/** Rebuild the index after a change that is already on disk: a failure here must not fail the change. */
function reindex(dir: string): void {
	try { writeIndex(dir); } catch (error) { console.error(`pi-visual: the index was not rebuilt (${(error as Error).message}); the next change rebuilds it`); }
}

interface Change { draft: Draft; files?: (current: AttachedFile[], meta: PageMeta) => AttachedFile[] }

/** Change an existing page under its lock, after checking the caller's base version. */
function revise(dir: string, ref: string, baseVersion: number | undefined, change: (current: Draft, meta: PageMeta) => Draft, attach: { files?: FileRef[]; remove?: string[]; from?: number }, origin: Origin | undefined, now: Date): SavedVisual {
	const id = resolvePage(dir, ref);
	mkdirSync(pageDir(dir, id), { recursive: true });
	const saved = withLock(join(pageDir(dir, id), ".lock"), () => {
		const meta = adopt(dir, id);
		if (baseVersion !== meta.version) throw new StaleBaseError(id, baseVersion, meta);
		const current: Draft = { title: meta.title, summary: meta.summary, kind: meta.kind, body: readBody(dir, id, meta.version) };
		const next = change(current, meta);
		validate({ title: next.title, summary: next.summary, html: next.body, kind: next.kind });
		const start = attach.from === undefined ? meta.files ?? [] : filesOfVersion(dir, id, meta, attach.from);
		const files = stageFiles(dir, id, start, attach.files ?? [], attach.remove ?? [], origin?.cwd);
		// Work on a copy: if the commit throws (a missing pv-file, a page over the size limit), nothing has changed.
		const draftMeta: PageMeta = JSON.parse(JSON.stringify(meta));
		draftMeta.version += 1;
		return commit(dir, draftMeta, { ...next, title: oneLine(next.title), summary: next.summary ? oneLine(next.summary) || undefined : undefined }, files, origin, now);
	});
	reindex(dir);
	return saved;
}

/** The files a given version carried, as attachments. */
function filesOfVersion(dir: string, id: string, meta: PageMeta, version: number): AttachedFile[] {
	const entry = meta.versions.find((item) => item.n === version);
	if (!entry) throw new Error(`page ${id} has no version ${version}; it has versions ${meta.versions.map((item) => item.n).join(", ")}`);
	if (version === meta.version) return meta.files ?? [];
	return Object.entries(entry.files ?? {}).map(([as, sha]) => {
		let bytes: number;
		try { bytes = statSync(blobFile(dir, id, sha)).size; } catch {
			throw new Error(`version ${version} of page ${id} used the file "${as}", and its stored copy is gone: copies are kept for the newest ${KEPT_RENDERED_VERSIONS + 1} versions. Restore that version's text with read_ui (version: ${version}) and edit_ui, attaching the file again with files`);
		}
		return { as, sha, bytes, mime: MIME[extname(as).toLowerCase()] ?? "application/octet-stream" };
	});
}

/**
 * Publish a page. Without `page` this creates one (a new id and URL). With
 * `page` and `baseVersion` it publishes the next version of that page at the
 * same URL, and refuses when the page has changed since `baseVersion`.
 */
export function saveVisual(dir: string, visual: Visual, now = new Date()): SavedVisual {
	if (visual.page !== undefined) {
		// A republish keeps the title and summary it does not restate.
		return revise(dir, visual.page, visual.baseVersion, (current) => ({ title: visual.title ?? current.title, summary: visual.summary ?? current.summary, kind: visual.kind ?? current.kind, body: visual.html }), { files: visual.files, remove: visual.removeFiles }, visual.origin, now);
	}
	validate(visual);
	const title = visual.title ?? "";
	const draft = (kind: Kind): Draft => ({ title: oneLine(title), summary: visual.summary ? oneLine(visual.summary) || undefined : undefined, kind, body: visual.html });
	mkdirSync(dataDir(dir), { recursive: true });
	const { date, hh, mm } = clock(now);
	const base = `${date}-${hh}${mm}-${slugify(title)}`;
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
		const files = stageFiles(dir, id, [], visual.files ?? [], [], visual.origin?.cwd);
		const at = now.toISOString();
		const meta: PageMeta = { id, name: `${id}.html`, title: "", kind: "explainer", version: 1, created: at, updated: at, versions: [], files: [] };
		saved = commit(dir, meta, draft(visual.kind ?? "explainer"), files, visual.origin, now);
	} catch (error) {
		rmSync(pageDir(dir, id), { recursive: true, force: true });
		rmSync(liveFile(dir, id), { force: true });
		throw error;
	}
	reindex(dir);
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
	/** Names of attached files to drop. */
	removeFiles?: string[];
	origin?: Origin;
}

/** Publish the next version of a page by replacing text in its source, without resending the page. */
export function editVisual(dir: string, request: EditRequest, now = new Date()): SavedVisual {
	if (!request.edits?.length && request.title === undefined && request.summary === undefined && request.kind === undefined && !request.files?.length && !request.removeFiles?.length) {
		throw new Error("nothing to change: pass edits, or a new title, summary, kind or files");
	}
	return revise(dir, request.page, request.baseVersion, (current) => ({
		title: request.title ?? current.title,
		summary: request.summary ?? current.summary,
		kind: request.kind ?? current.kind,
		body: applyEdits(current.body, request.edits ?? []),
	}), { files: request.files, remove: request.removeFiles }, request.origin, now);
}

/**
 * Publish an earlier version again as the page's next version: its source and the files it
 * carried. History is kept; this is "go back to version N", not an undo of the versions between.
 */
export function restoreVisual(dir: string, request: { page: string; baseVersion: number; version: number; origin?: Origin }, now = new Date()): SavedVisual {
	const id = resolvePage(dir, request.page);
	const body = readVisual(dir, id, request.version).body;
	return revise(dir, id, request.baseVersion, (current) => ({ ...current, body }), { from: request.version }, request.origin, now);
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

/** The rendered page of one version, complete: the live file, or a kept older one with its attached files put back. */
export function readVersion(dir: string, id: string, version?: number): string | undefined {
	const file = versionFile(dir, id, version);
	if (!file) return undefined;
	try { return inflate(dir, id, readFileSync(file, "utf8")); } catch { return undefined; }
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
	reindex(dir);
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
	reindex(dir);
	return { id, title: meta?.title ?? id, trash: target };
}

/** Pages in the trash, newest deletion first. */
export function listTrash(dir: string): { id: string; title: string; deleted: string; entry: string }[] {
	const trash = join(dataDir(dir), ".trash");
	let entries: string[] = [];
	try { entries = readdirSync(trash); } catch { return []; }
	return entries.flatMap((entry) => {
		const match = /^(.*)--(\d+)$/.exec(entry);
		if (!match) return [];
		const meta = readJson<PageMeta>(join(trash, entry, "data", "meta.json"));
		return [{ id: match[1], title: meta?.title ?? match[1], deleted: new Date(Number(match[2])).toISOString(), entry }];
	}).sort((a, b) => b.deleted.localeCompare(a.deleted));
}

/** Bring a deleted page back at its old id and URL. `ref` is its id or words from its title. */
export function restoreDeleted(dir: string, ref: string): { id: string; title: string } {
	const needle = String(ref ?? "").trim().toLowerCase().replace(/\.html$/, "");
	if (!needle) throw new Error("say which deleted page: its id or words from its title");
	const all = listTrash(dir);
	const matches = all.filter((item) => item.id.toLowerCase() === needle);
	const found = matches.length ? matches : all.filter((item) => item.id.toLowerCase().includes(needle) || item.title.toLowerCase().includes(needle));
	if (!found.length) throw new Error(`no deleted page matches "${ref}"; in the trash: ${all.slice(0, 8).map((item) => `${item.id} ("${item.title}")`).join(", ") || "nothing"}`);
	const ids = new Set(found.map((item) => item.id));
	if (ids.size > 1) throw new Error(`"${ref}" matches ${ids.size} deleted pages; use an id: ${[...ids].slice(0, 6).join(", ")}`);
	const item = found[0];
	if (existsSync(liveFile(dir, item.id)) || existsSync(pageDir(dir, item.id))) throw new Error(`a page with the id ${item.id} exists again; delete or rename it first`);
	const from = join(dataDir(dir), ".trash", item.entry);
	if (existsSync(join(from, "data"))) renameSync(join(from, "data"), pageDir(dir, item.id));
	renameSync(join(from, `${item.id}.html`), liveFile(dir, item.id));
	rmSync(from, { recursive: true, force: true });
	reindex(dir);
	return { id: item.id, title: item.title };
}

export interface SourceTag { name: string; closing: boolean; attrs: Map<string, string>; start: number; end: number }

/**
 * The tags of a page source, read the way a browser's tokenizer does: a "<" inside a quoted
 * attribute value, or text such as `id = 5` inside one, is not a tag or an attribute. Text in
 * scripts, styles and comments is skipped. Offsets are into `html`.
 */
export function tagsOf(html: string): SourceTag[] {
	let markup = html;
	try { markup = maskRawText(html); } catch {}
	const tags: SourceTag[] = [];
	const open = /<(\/?)([a-zA-Z][^\s/>]*)/g;
	const attr = /\s*(?:\/(?!>)\s*)*([^\s"'<>\/=]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+)))?/y;
	for (let match = open.exec(markup); match; match = open.exec(markup)) {
		const tag: SourceTag = { name: match[2].toLowerCase(), closing: match[1] === "/", attrs: new Map(), start: match.index, end: markup.length };
		let at = open.lastIndex;
		for (;;) {
			const rest = /\s*\/?>/y;
			rest.lastIndex = at;
			const close = rest.exec(markup);
			if (close) { tag.end = at + close[0].length; break; }
			attr.lastIndex = at;
			const found = attr.exec(markup);
			if (!found || found[0].length === 0) { const gt = markup.indexOf(">", at); tag.end = gt < 0 ? markup.length : gt + 1; break; }
			if (!tag.attrs.has(found[1].toLowerCase())) tag.attrs.set(found[1].toLowerCase(), found[2] ?? found[3] ?? found[4] ?? "");
			at += found[0].length;
		}
		tags.push(tag);
		open.lastIndex = tag.end;
	}
	return tags;
}

/**
 * Markup slips the browser forgives and the reader then sees as a broken layout: ids used twice and
 * block elements opened more often than closed. Returned as check issues; the page is still saved.
 */
export function lintBody(html: string): string[] {
	try { maskRawText(html); } catch { return []; }
	const tags = tagsOf(html);
	const out: string[] = [];
	const ids = new Map<string, number>();
	for (const tag of tags) {
		const id = tag.closing ? undefined : tag.attrs.get("id");
		if (id) ids.set(id, (ids.get(id) ?? 0) + 1);
	}
	const twice = [...ids].filter(([, n]) => n > 1).map(([id, n]) => `"${id}" ×${n}`);
	if (twice.length) out.push(`${twice.length === 1 ? "an id is" : "ids are"} used more than once: ${twice.slice(0, 5).join(", ")}${twice.length > 5 ? ", …" : ""}. Fix: make each id unique; getElementById, label for= and #links reach only the first`);
	for (const name of ["div", "section", "figure", "table", "ul", "ol", "details", "article", "aside", "nav", "form", "fieldset"]) {
		const open = tags.filter((tag) => tag.name === name && !tag.closing).length;
		const close = tags.filter((tag) => tag.name === name && tag.closing).length;
		if (open !== close) {
			out.push(open > close
				? `${open - close} <${name}> ${open - close === 1 ? "is" : "are"} never closed (${open} opened, ${close} closed). Fix: add the missing </${name}>; everything after it is being drawn inside it`
				: `${close - open} </${name}> ${close - open === 1 ? "has" : "have"} no opening tag (${open} opened, ${close} closed). Fix: remove the stray </${name}> or add the missing <${name}>`);
		}
	}
	return out;
}

/**
 * The parts of a page source a browser would load something from: the values of src, href and
 * data attributes, and the text of scripts and styles. A URL shown to the reader (in a
 * paragraph or a <code>) is not among them.
 */
export function loadingText(html: string): string {
	const tags = tagsOf(html);
	const parts: string[] = [];
	tags.forEach((tag, i) => {
		if (tag.closing) return;
		for (const name of ["src", "data", "srcset", "poster"]) if (tag.attrs.has(name)) parts.push(tag.attrs.get(name)!);
		// href loads something on <link> (and SVG <image>, <use>); on <a> it is an address for the reader to follow.
		if (tag.attrs.has("href") && tag.name !== "a" && tag.name !== "area" && tag.name !== "base") parts.push(tag.attrs.get("href")!);
		// An inline style can load a url(), and an event handler can import().
		for (const [name, value] of tag.attrs) if (name === "style" || name.startsWith("on")) parts.push(value);
		if (tag.name === "script" || tag.name === "style") {
			const close = tags.slice(i + 1).find((next) => next.closing && next.name === tag.name);
			parts.push(html.slice(tag.end, close ? close.start : html.length));
		}
	});
	return parts.join("\n");
}

/** Record what the browser check found, for the index and for list_ui. */
export function recordCheck(dir: string, id: string, check: CheckSummary, thumb?: Uint8Array): void {
	try {
		mkdirSync(pageDir(dir, id), { recursive: true });
		if (thumb) writeAtomic(join(pageDir(dir, id), "thumb.png"), thumb);
		// Under the page lock: a publish that lands between this read and write must not be undone.
		withLock(join(pageDir(dir, id), ".lock"), () => {
			const meta = readJson<PageMeta>(metaFile(dir, id));
			if (!meta) return;
			meta.check = check;
			const last = meta.versions.at(-1);
			try { if (last) last.bytes = statSync(liveFile(dir, id)).size; } catch {}
			writeMeta(dir, meta);
		});
		reindex(dir);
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
	reindex(dir);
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
	reindex(dir);
	return notes;
}

// ---- which sessions are running, and who gets a note -----------------------

const sessionsDir = (dir: string) => join(dataDir(dir), "sessions");
/** A session touches its file every few seconds; one not touched for this long is gone. */
const SESSION_FRESH_MS = 20_000;

export interface SessionInfo {
	/** Unique per running extension instance; a resumed session has the same `session` and a new key. */
	key: string;
	session?: string;
	project?: string;
	root?: string;
	pid: number;
	at: string;
}

/** Say "this session is running": called at session start and every few seconds after. */
export function touchSession(dir: string, info: { key: string; session?: string; project?: string; root?: string }, now = new Date()): void {
	if (!/^[\w-]{1,80}$/.test(info.key)) throw new Error("session key must be letters, digits, dash or underscore");
	mkdirSync(sessionsDir(dir), { recursive: true });
	writeAtomic(join(sessionsDir(dir), `${info.key}.json`), JSON.stringify({ ...info, pid: process.pid, at: now.toISOString() } satisfies SessionInfo));
}

export function forgetSession(dir: string, key: string): void {
	if (/^[\w-]{1,80}$/.test(key)) rmSync(join(sessionsDir(dir), `${key}.json`), { force: true });
}

function processRuns(pid: unknown): boolean {
	if (typeof pid !== "number" || !Number.isInteger(pid) || pid <= 0) return true;
	try { process.kill(pid, 0); return true; } catch (error) { return (error as NodeJS.ErrnoException).code === "EPERM"; }
}

/** Sessions that touched their file recently. Files left by sessions that ended without saying so are removed. */
export function liveSessions(dir: string, now = Date.now()): SessionInfo[] {
	let names: string[] = [];
	try { names = readdirSync(sessionsDir(dir)); } catch { return []; }
	const live: SessionInfo[] = [];
	for (const name of names) {
		if (!name.endsWith(".json")) continue;
		const file = join(sessionsDir(dir), name);
		const info = readJson<SessionInfo>(file);
		const age = now - (info ? Date.parse(info.at) : 0);
		// A session that was killed leaves its file behind with a recent time: its process says it is gone.
		const running = info ? processRuns(info.pid) : false;
		if (info && typeof info.key === "string" && age < SESSION_FRESH_MS && running) live.push(info);
		else if (!(age < 3_600_000) || !running) rmSync(file, { force: true });
	}
	return live;
}

/**
 * Whether a page belongs to a session's project. Projects are compared by full path: the page's
 * (kept since pages record it, otherwise worked out from the directory it was made in, while that
 * still exists) against the session's. Only when a path is missing on either side does the name
 * decide. A page that records no project at all (made before pages did) belongs to nobody: "open".
 */
export function projectMatch(page: PageMeta, who: { project?: string; root?: string }): "same" | "other" | "open" {
	let root = page.root;
	if (!root && page.cwd && existsSync(page.cwd)) { try { root = projectRoot(page.cwd); } catch {} }
	if (root && who.root) return root === who.root ? "same" : "other";
	if (page.project) return who.project === page.project ? "same" : "other";
	return root ? "other" : "open";
}

/**
 * Who a note on this page would reach right now: the session that made the page ("owner"), another
 * running session in the same project ("project"), any running session for a page that records no
 * project ("any"), or nobody.
 */
export function listener(dir: string, page: PageMeta, live = liveSessions(dir)): { via: "owner" | "project" | "any"; session: SessionInfo } | undefined {
	const owner = page.session ? live.find((item) => item.session === page.session) : undefined;
	if (owner) return { via: "owner", session: owner };
	const peer = live.find((item) => projectMatch(page, item) === "same");
	if (peer) return { via: "project", session: peer };
	const anyone = live.find((item) => projectMatch(page, item) === "open");
	return anyone ? { via: "any", session: anyone } : undefined;
}

export interface ClaimedNote {
	page: PageMeta;
	note: Note;
	via: "owner" | "project" | "any";
	/** Set when the note had been handed to a session before, which ended with the note still open. */
	before?: { at: string; session?: string };
}

/**
 * Take the open notes this session should be told about, and mark them as handed to it.
 *
 * A note goes to the session that made (or last published) the page while that
 * session is running. When it is not, the note goes to a running session in the
 * same project, or waits for the next one that starts there. A page that records
 * no project (made before pages did) has no session of its own to wait for: its
 * notes go to whichever session asks first. A note already handed to a session
 * that has since ended is handed over again, since nobody may have acted on it.
 * Marking happens under the page lock, so two sessions never both take one note.
 */
export function claimNotes(dir: string, me: { key: string; session?: string; project?: string; root?: string; owns?: (page: PageMeta) => boolean }, now = new Date()): ClaimedNote[] {
	const live = liveSessions(dir, now.getTime());
	const claimed: ClaimedNote[] = [];
	for (const page of listVisuals(dir)) {
		if (!page.notes?.open) continue;
		const mine = Boolean(me.owns?.(page)) || Boolean(me.session && page.session === me.session);
		const ownerElsewhere = live.some((item) => item.key !== me.key && page.session && item.session === page.session);
		const match = projectMatch(page, me);
		if (!mine && (ownerElsewhere || match === "other")) continue;
		const wanted = (note: Note) => {
			if (note.status !== "open") return false;
			const to = note.delivered;
			if (!to) return true;
			if (to.key === me.key || (me.session && to.session === me.session)) return false;
			// Handed to another session: leave it there while that session is running.
			return !live.some((item) => item.key === to.key);
		};
		try {
			if (!readNotes(dir, page.id).some(wanted)) continue;
			withLock(join(pageDir(dir, page.id), ".lock"), () => {
				const all = readJson<Note[]>(notesFile(dir, page.id)) ?? [];
				const taken = all.filter(wanted);
				if (!taken.length) return;
				for (const note of taken) {
					const before = note.delivered ? { at: note.delivered.at, session: note.delivered.session } : undefined;
					note.delivered = { at: now.toISOString(), key: me.key, session: me.session };
					claimed.push({ page, note, via: mine ? "owner" : match === "open" ? "any" : "project", ...(before ? { before } : {}) });
				}
				writeAtomic(notesFile(dir, page.id), `${JSON.stringify(all, null, 1)}\n`);
			});
		} catch {}
	}
	return claimed;
}

/** How the agent should read one note: what the reader pointed at, then what they wrote. */
export function describeNote(page: PageMeta, note: Note): string {
	const where = [note.heading && `under "${note.heading}"`, note.tag && `<${note.tag}>`, note.selector && `selector ${note.selector}`].filter(Boolean).join(", ");
	return `[${note.id}] on "${page.title}" (page ${page.id}, v${note.version})${where ? `, ${where}` : ""}${note.quote ? `, on the text "${note.quote}"` : ""}: ${note.text}`;
}

/**
 * What a session is told about notes it has just been handed, and whether that starts a turn.
 * A note the reader has just left, to a running session, does. Notes that waited (left while no
 * session ran, or handed to a session that ended with them open) are not this session's task: it
 * is told what is there, under a sentence that says which they are, and the decision stays with
 * the user.
 */
export function noteMessage(claimed: ClaimedNote[], startOfSession: boolean): { content: string; acts: boolean } {
	const line = (item: ClaimedNote) => `- ${describeNote(item.page, item.note)}`;
	const whose = (items: ClaimedNote[]) => (items.every((item) => item.via === "owner") ? "on a page you published"
		: items.every((item) => item.via === "any") ? "on a page that records no project (made before pages did; read_ui returns its source)"
		: "on a page in this project (some were made by another pi session; read_ui returns their source)");
	const count = (items: ClaimedNote[]) => (items.length === 1 ? "a note" : `${items.length} notes`);
	// Notes that waited (left while no session ran, or handed to a session that ended with them open) are not
	// this session's task: it is told what is there and the decision stays with the user.
	const fresh = claimed.filter((item) => !item.before);
	const again = claimed.filter((item) => item.before);
	const leftOpen = again.length ? `${again.length === 1 ? "A note was" : `${again.length} notes were`} handed to an earlier pi session, which ended and left ${again.length === 1 ? "it" : "them"} open (${whose(again)}):\n${again.map(line).join("\n")}` : "";
	const ask = "Do not act on them unasked: tell the user they are waiting, and address them when the user agrees or their request is about these pages (read_ui for the source, edit_ui, then feedback_ui with page and resolve).";
	const acts = !startOfSession && fresh.length > 0;
	let content: string;
	if (acts) {
		content = `The reader left ${count(fresh)} ${whose(fresh)}. This is the user's feedback, written in the browser:\n${fresh.map(line).join("\n")}\nAddress it on the page (read_ui if you need the source, then edit_ui), then call feedback_ui with page and resolve.${leftOpen ? `\n\nSeparately: ${leftOpen}\nThose are older. ${ask}` : ""}`;
	} else {
		const parts = [fresh.length ? `While no pi session was running, the reader left ${count(fresh)} ${whose(fresh)}:\n${fresh.map(line).join("\n")}` : "", leftOpen].filter(Boolean);
		content = `${parts.join("\n")}\nThese were written in the browser before ${startOfSession ? "this session began" : "now"}. ${ask}`;
	}
	return { content, acts };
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
/* No picture yet (the check did not run): the page's kind and first letter instead of an empty box. */
.thumb.is-blank { display: grid; place-items: center; align-content: center; gap: 2px; text-decoration: none; color: var(--soft); }
.thumb.is-blank b { font-size: 34px; line-height: 1; color: var(--fg); }
.thumb.is-blank span { font-size: 11px; letter-spacing: .08em; text-transform: uppercase; }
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
		// The image's address changes with the version, so a browser never shows an older version's picture.
		const initial = [...page.title.trim()][0]?.toUpperCase() ?? "·";
		const thumb = page.thumb ? `<img loading="lazy" alt="" src="${DATA}/${encodeURIComponent(page.id)}/thumb.png?v=${page.version}">` : `<b>${escapeHtml(initial)}</b><span>${escapeHtml(page.kind)}</span>`;
		return `<li data-id="${escapeHtml(page.id)}" data-project="${escapeHtml(page.project ?? "")}" data-search="${search}"><a class="thumb${page.thumb ? "" : " is-blank"}" tabindex="-1" aria-hidden="true" data-page="${escapeHtml(page.id)}" href="${href}">${thumb}</a><div><a class="title" data-page="${escapeHtml(page.id)}" href="${href}">${escapeHtml(page.title)}</a>${tags}${page.summary ? `<p>${escapeHtml(page.summary)}</p>` : ""}<small>${facts}</small></div><span class="acts"><button data-act="pin" data-pinned="${Boolean(page.pinned)}">${page.pinned ? "Unpin" : "Pin"}</button><button data-act="delete">Delete</button></span></li>`;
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
