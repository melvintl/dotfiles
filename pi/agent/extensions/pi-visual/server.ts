/**
 * Local server for the visuals directory. No pi imports.
 *
 *   /                       the index
 *   /<page id>              the viewer: the page in a frame, with notes, versions and live reload
 *   /<page id>.html[?v=N]   the page file itself (or a kept older version), served sandboxed
 *   /_pv/<page id>/thumb.png
 *   /api/health|pages|page|events   read
 *   /api/notes|pin|delete           write (JSON POST from the server's own pages only)
 *
 * Isolation: a published page is model-written and may carry third-party
 * script, so its response carries `Content-Security-Policy: sandbox` without
 * allow-same-origin. It runs in an origin of its own: it cannot read another
 * page, call the API, or share localStorage with other pages. Pages keep state
 * with pv.store, which the viewer holds for them.
 *
 * Binds to 127.0.0.1 only and answers only for the host names it expects, so a
 * web page that rebinds its own domain to 127.0.0.1 gets 421, not the visuals.
 *
 * The server normally runs as a small detached process (server-main.ts) so links
 * keep working after the pi session that started it has exited. Sessions share it.
 */

import { spawn } from "node:child_process";
import { createHash, randomBytes } from "node:crypto";
import { closeSync, existsSync, mkdirSync, openSync, readFileSync, realpathSync, statSync } from "node:fs";
import { readFile } from "node:fs/promises";
import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import { basename, dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { addNote, deleteVisual, listener, listVisuals, liveSessions, pinVisual, projectMatch, readNotes, readVersion, resolveRequest, updateNotes, versionFile } from "./core.ts";
import { viewerCsp, viewerHtml } from "./viewer.ts";

const HOST = "127.0.0.1";
const HERE = dirname(fileURLToPath(import.meta.url));
/** Sent on every response: a hash of the served directory (never its path) and the server's code version. */
const MARKER = "x-pi-visual";
const PROBE_MS = 1500;
const PAGE_ID = /^\d{4}-\d{2}-\d{2}-\d{4}-[^/\\]+$/;
/** What a published page may do. No allow-same-origin: each page is its own opaque origin. */
const PAGE_SANDBOX = "sandbox allow-scripts allow-popups allow-modals allow-downloads allow-forms allow-top-navigation-by-user-activation";

/** Changes whenever the served code changes, so a session with newer code replaces an older daemon. */
const CODE_FILES = ["server.ts", "viewer.ts", "core.ts", "shell.ts", "components.ts", "runtime.js", "graph.js", "chart.js"];
export const SERVER_VERSION = (() => {
	const hash = createHash("sha256");
	for (const name of CODE_FILES) {
		try { hash.update(readFileSync(join(HERE, name))); } catch {}
	}
	return hash.digest("hex").slice(0, 12);
})();
/** When this code was last changed on disk: of two servers with different code, the one built later is the newer. */
export const SERVER_BUILT = Math.max(0, ...CODE_FILES.map((name) => { try { return Math.round(statSync(join(HERE, name)).mtimeMs); } catch { return 0; } }));

export function dirTag(dir: string): string {
	let real = resolve(dir);
	try { real = realpathSync(real); } catch {}
	return createHash("sha256").update(real).digest("hex").slice(0, 16);
}

export interface ServeOptions {
	/** Extra host names to answer for, e.g. the host of PI_VISUAL_URL when a tunnel fronts the server. */
	hosts?: string[];
	/** True in the detached process: reported by /api/health so a newer session knows it may replace it. */
	daemon?: boolean;
	/** When the code was built, to compare servers; tests override it. */
	built?: number;
}

function allowedHosts(port: number, extra: string[] = []): Set<string> {
	const hosts = new Set<string>();
	for (const name of ["localhost", "127.0.0.1", "[::1]"]) {
		hosts.add(name);
		hosts.add(`${name}:${port}`);
	}
	for (const item of extra) {
		const host = item.toLowerCase().replace(/^[a-z]+:\/\//, "").replace(/\/.*$/, "");
		if (host) hosts.add(host);
	}
	return hosts;
}

function send(res: ServerResponse, status: number, body: string | Uint8Array, headers: Record<string, string> = {}): void {
	res.writeHead(status, {
		"content-type": "text/plain; charset=utf-8",
		"cache-control": "no-store",
		"x-content-type-options": "nosniff",
		"referrer-policy": "no-referrer",
		"cross-origin-resource-policy": "same-origin",
		...headers,
	});
	res.end(body);
}
const json = (res: ServerResponse, status: number, value: unknown) => send(res, status, `${JSON.stringify(value)}\n`, { "content-type": "application/json; charset=utf-8" });

async function readJsonBody(req: IncomingMessage): Promise<Record<string, unknown>> {
	const chunks: Buffer[] = [];
	let size = 0;
	for await (const chunk of req) {
		size += chunk.length;
		if (size > 64 * 1024) throw new Error("request body is too large");
		chunks.push(chunk as Buffer);
	}
	const value = JSON.parse(Buffer.concat(chunks).toString("utf8") || "{}");
	if (!value || typeof value !== "object" || Array.isArray(value)) throw new Error("request body must be a JSON object");
	return value;
}

const mtime = (file: string) => { try { return statSync(file).mtimeMs; } catch { return 0; } };

/** The request handler, separate from listening so tests can drive it on any port. */
export function createApp(dir: string, port: number, options: ServeOptions = {}) {
	const tag = `${dirTag(dir)};${SERVER_VERSION}`;
	let hosts = allowedHosts(port, options.hosts);
	const streams = new Set<ServerResponse>();
	let lastRequest = Date.now();

	const pageFor = (id: string) => (PAGE_ID.test(id) && resolveRequest(dir, `/${encodeURIComponent(id)}.html`) ? listVisuals(dir).find((page) => page.id === id) : undefined);
	const pageView = (id: string) => {
		const meta = pageFor(id);
		if (!meta) return undefined;
		const live = liveSessions(dir);
		return {
			id: meta.id, name: meta.name, title: meta.title, version: meta.version, kind: meta.kind,
			versions: meta.versions.map((entry) => ({ n: entry.n, at: entry.at, kept: Boolean(versionFile(dir, id, entry.n)) })),
			// `held` says whether the session a note was handed to is still running: if not, the note is waiting again.
			notes: meta.legacy ? [] : readNotes(dir, id).map((note) => (note.delivered ? { ...note, delivered: { ...note.delivered, held: live.some((item) => item.key === note.delivered?.key) } } : note)),
			listening: listener(dir, meta, live)?.via ?? null,
			// Whether the page records a project: without one, any session takes its notes.
			homeless: projectMatch(meta, {}) === "open",
		};
	};

	function events(req: IncomingMessage, res: ServerResponse, id: string | undefined): void {
		res.writeHead(200, { "content-type": "text/event-stream", "cache-control": "no-store", "x-content-type-options": "nosniff", connection: "keep-alive", [MARKER]: tag });
		res.write("retry: 2000\n\n");
		streams.add(res);
		const emit = (event: string, data: unknown) => res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
		const indexFile = join(dir, "index.json");
		const metaFile = id ? join(dir, "_pv", id, "meta.json") : "";
		const notesFile = id ? join(dir, "_pv", id, "notes.json") : "";
		const hears = () => { const meta = id ? pageFor(id) : undefined; return meta ? listener(dir, meta)?.via ?? "" : ""; };
		let seen = { index: mtime(indexFile), version: id ? pageFor(id)?.version : undefined, notes: id ? mtime(notesFile) : 0, hears: id ? hears() : "" };
		let beats = 0;
		const timer = setInterval(() => {
			lastRequest = Date.now();
			if (!id) {
				const now = mtime(indexFile);
				if (now !== seen.index) { seen.index = now; emit("index", {}); }
			} else {
				if (!existsSync(join(dir, `${id}.html`))) { emit("deleted", {}); return; }
				let version = seen.version;
				try { version = JSON.parse(readFileSync(metaFile, "utf8")).version; } catch {}
				if (version !== seen.version) { seen.version = version; emit("version", { version }); }
				const notes = mtime(notesFile);
				// Also when a session starts or ends: the viewer says whether a note would reach one.
				const now = beats % 6 === 0 ? hears() : seen.hears;
				if (notes !== seen.notes || now !== seen.hears) { seen.notes = notes; seen.hears = now; emit("notes", {}); }
			}
			if (++beats % 30 === 0) res.write(": keep-alive\n\n");
		}, 500);
		req.on("close", () => { clearInterval(timer); streams.delete(res); });
	}

	async function handle(req: IncomingMessage, res: ServerResponse): Promise<void> {
		lastRequest = Date.now();
		res.setHeader(MARKER, tag);
		const host = String(req.headers.host ?? "").toLowerCase();
		if (!hosts.has(host)) return send(res, 421, `pi-visual does not serve the host "${host}"; open http://localhost:${port}/ or set PI_VISUAL_URL\n`);
		const url = new URL(req.url ?? "/", `http://${host}`);
		let path: string;
		try { path = decodeURIComponent(url.pathname); } catch { return send(res, 400, "bad path\n"); }
		const method = req.method ?? "GET";

		if (path.startsWith("/api/")) {
			// A published page is sandboxed (origin "null") and another site is cross-site: neither may use the API.
			const origin = req.headers.origin;
			const site = req.headers["sec-fetch-site"];
			// An origin without a port is port 80 or 443: a page of another program on this machine, not this server.
			const bare = (host: string) => port !== 80 && port !== 443 && /^(localhost|127\.0\.0\.1|\[::1\])$/.test(host);
			const ownOrigin = origin === undefined ? undefined : (() => { try { const host = new URL(origin).host.toLowerCase(); return hosts.has(host) && !bare(host); } catch { return false; } })();
			if (ownOrigin === false || (site !== undefined && site !== "same-origin" && site !== "none")) return json(res, 403, { error: "the API answers only the pi-visual pages themselves" });

			if (method === "GET") {
				if (path === "/api/health") return json(res, 200, { ok: true, app: "pi-visual", version: SERVER_VERSION, built: options.built ?? SERVER_BUILT, dir: dirTag(dir), pid: process.pid, daemon: Boolean(options.daemon) });
				if (path === "/api/pages") return json(res, 200, { pages: listVisuals(dir) });
				if (path === "/api/page") {
					const view = pageView(url.searchParams.get("page") ?? "");
					return view ? json(res, 200, view) : json(res, 404, { error: "no such page" });
				}
				if (path === "/api/events") {
					const id = url.searchParams.get("page") ?? undefined;
					if (id && !pageFor(id)) return json(res, 404, { error: "no such page" });
					return events(req, res, id);
				}
				return json(res, 404, { error: "not found" });
			}
			if (method !== "POST") return json(res, 405, { error: "GET or POST" });
			// Writes need an Origin that is this server and a JSON body: a form on another site can send neither.
			if (ownOrigin !== true) return json(res, 403, { error: "writes need an Origin header naming this server" });
			if (!/^application\/json\b/i.test(String(req.headers["content-type"] ?? ""))) return json(res, 415, { error: "send application/json" });
			try {
				const body = await readJsonBody(req);
				const id = String(body.page ?? "");
				if (!pageFor(id)) return json(res, 404, { error: "no such page" });
				if (path === "/api/notes") {
					if (typeof body.remove === "string") return json(res, 200, { notes: updateNotes(dir, id, [{ id: body.remove, remove: true }]) });
					const note = addNote(dir, id, body as never);
					return json(res, 200, { note, notes: readNotes(dir, id) });
				}
				if (path === "/api/pin") return json(res, 200, { page: pinVisual(dir, id, Boolean(body.pinned)) });
				if (path === "/api/delete") return json(res, 200, { deleted: deleteVisual(dir, id).id });
				return json(res, 404, { error: "not found" });
			} catch (error) {
				return json(res, 400, { error: (error as Error).message });
			}
		}

		if (method !== "GET" && method !== "HEAD") return send(res, 405, "GET only\n", { allow: "GET, HEAD" });
		const head = method === "HEAD";

		if (path === "/favicon.ico") return send(res, 204, "");

		// Thumbnails for the index.
		const thumb = /^\/_pv\/([^/]+)\/thumb\.png$/.exec(path);
		if (thumb) {
			if (!pageFor(thumb[1])) return send(res, 404, "not found\n");
			try { return send(res, 200, head ? "" : await readFile(join(dir, "_pv", thumb[1], "thumb.png")), { "content-type": "image/png" }); } catch { return send(res, 404, "not found\n"); }
		}

		// The viewer.
		const id = path.slice(1);
		if (PAGE_ID.test(id) && !id.endsWith(".html")) {
			const view = pageView(id);
			if (!view) return send(res, 404, "not found\n");
			const nonce = randomBytes(16).toString("base64");
			return send(res, 200, head ? "" : viewerHtml(view, nonce), { "content-type": "text/html; charset=utf-8", "content-security-policy": viewerCsp(nonce), "x-frame-options": "DENY" });
		}

		// The index and page files.
		let file = resolveRequest(dir, url.pathname);
		if (!file) return send(res, 404, "not found\n");
		const isIndex = basename(file) === "index.html";
		const version = Number(url.searchParams.get("v"));
		try {
			let body: string | Buffer;
			if (!isIndex && version > 0) {
				// A kept older version, with its attached files put back in.
				const old = readVersion(dir, basename(file).slice(0, -5), version);
				if (old === undefined) return send(res, 404, `version ${version} of this page is not kept\n`);
				body = old;
			} else body = await readFile(file);
			return send(res, 200, head ? "" : body, {
				"content-type": "text/html; charset=utf-8",
				...(isIndex ? { "x-frame-options": "DENY" } : { "content-security-policy": PAGE_SANDBOX, "cross-origin-resource-policy": "same-site" }),
			});
		} catch {
			return send(res, 500, "read failed\n");
		}
	}

	return {
		tag,
		/** The port actually bound, when the caller asked for any free port. */
		listening: (bound: number) => { port = bound; hosts = allowedHosts(bound, options.hosts); },
		handler: (req: IncomingMessage, res: ServerResponse) => { handle(req, res).catch(() => { try { send(res, 500, "server error\n"); } catch {} }); },
		idleMs: () => (streams.size ? 0 : Date.now() - lastRequest),
		close: () => { for (const stream of streams) stream.end(); },
	};
}

export type Probe =
	| { state: "free" }
	| { state: "ours"; version: string; pid?: number; daemon?: boolean; built?: number }
	| { state: "other-dir" }
	| { state: "old" }
	| { state: "foreign"; why: string };

/** Who holds the port? Bounded: a listener that accepts and never answers counts as foreign after 1.5 s. */
export async function probe(dir: string, port: number): Promise<Probe> {
	let res: Response;
	try {
		res = await fetch(`http://${HOST}:${port}/api/health`, { signal: AbortSignal.timeout(PROBE_MS), headers: { host: `localhost:${port}` } });
	} catch (error) {
		const cause = (error as { cause?: { code?: string } }).cause?.code;
		if (cause === "ECONNREFUSED") return { state: "free" };
		return { state: "foreign", why: (error as Error).name === "TimeoutError" ? `it accepted the connection and did not answer within ${PROBE_MS} ms` : `it did not answer as HTTP (${cause ?? (error as Error).message})` };
	}
	const marker = res.headers.get(MARKER);
	if (!marker) return { state: "foreign", why: "it is not a pi-visual server" };
	// Before pages had identities the marker was the directory path and the server lived inside a pi session.
	if (!marker.includes(";")) return { state: "old" };
	const [tag, version] = marker.split(";");
	if (tag !== dirTag(dir)) return { state: "other-dir" };
	let health: { pid?: number; daemon?: boolean; built?: number } = {};
	try { health = (await res.json()) as typeof health; } catch {}
	return { state: "ours", version, pid: health.pid, daemon: health.daemon, built: health.built };
}

function portError(port: number, found: Probe): Error {
	if (found.state === "other-dir") return new Error(`port ${port} serves another visuals directory; set PI_VISUAL_PORT or PI_VISUAL_DIR`);
	if (found.state === "old") return new Error(`port ${port} is held by an older pi-visual running inside another pi session; restart or /reload that session, or set PI_VISUAL_PORT`);
	if (found.state === "foreign") return new Error(`port ${port} is used by another program (${found.why}); set PI_VISUAL_PORT`);
	return new Error(`port ${port} is busy`);
}

/**
 * Serve `dir` from this process, or resolve "shared" when a pi-visual server for
 * the same directory already holds the port. Rejects, within about two seconds,
 * when anything else holds it.
 */
export function serve(dir: string, port: number, options: ServeOptions = {}): Promise<Server | "shared"> {
	const app = createApp(dir, port, options);
	const server = createServer(app.handler);
	return new Promise((resolvePromise, reject) => {
		server.once("error", (err: NodeJS.ErrnoException) => {
			if (err.code !== "EADDRINUSE") return reject(err);
			probe(dir, port).then((found) => {
				if (found.state === "ours") resolvePromise("shared");
				else if (found.state === "free") reject(new Error(`port ${port} was busy and is now free; try again`));
				else reject(portError(port, found));
			}, reject);
		});
		server.on("close", app.close);
		server.listen(port, HOST, () => {
			app.listening((server.address() as { port: number }).port);
			// A session never stays alive just to serve pages; the detached process does not unref.
			if (!options.daemon) server.unref();
			(server as Server & { idleMs?: () => number }).idleMs = app.idleMs;
			resolvePromise(server);
		});
	});
}

const wait = (ms: number) => new Promise((done) => setTimeout(done, ms));

/**
 * Make sure a server for `dir` answers on `port`, preferring the detached
 * process so pages outlive the session. Returns how it is being served.
 *   "daemon"  a detached server (started now or already running)
 *   "session" this process serves (the detached start failed); it stops with the session
 */
export async function ensureServer(dir: string, port: number, options: { hosts?: string[]; log?: string; built?: number; version?: string } = {}): Promise<{ mode: "daemon" | "session"; server?: Server; note?: string }> {
	mkdirSync(dir, { recursive: true });
	let found = await probe(dir, port);
	if (found.state === "ours" && found.version === (options.version ?? SERVER_VERSION)) return { mode: found.daemon ? "daemon" : "session" };
	if (found.state === "ours") {
		// Same directory, different code. Replace the server only when this session's code is the newer:
		// a session still running older code (the extension was edited while it was open) must not keep
		// restarting the server a newer session started, which would cut every open tab's live updates.
		if (found.built !== undefined && found.built >= (options.built ?? SERVER_BUILT)) {
			return { mode: found.daemon ? "daemon" : "session", note: "the page server runs newer pi-visual code than this pi session; /reload this session to match it" };
		}
		// A detached server is ours to replace; one inside another session is not.
		if (!found.daemon || !found.pid) return { mode: "session", note: `an older pi-visual inside another pi session serves port ${port}; new features (viewer, notes) need that session restarted` };
		try { process.kill(found.pid, "SIGTERM"); } catch {}
		for (let i = 0; i < 30 && found.state !== "free"; i++) { await wait(100); found = await probe(dir, port); }
	}
	if (found.state !== "free") throw portError(port, found);

	// Only a real node can run the server script; anything else (a bundled binary) serves in-process.
	const off = process.env.PI_VISUAL_DAEMON === "0";
	const node = /^node(\.exe)?$/i.test(basename(process.execPath));
	if (node && !off) {
		const logFile = options.log ?? join(dir, "_pv", "server.log");
		mkdirSync(dirname(logFile), { recursive: true });
		const log = openSync(logFile, "a");
		try {
			const child = spawn(process.execPath, [join(HERE, "server-main.ts")], {
				detached: true,
				stdio: ["ignore", log, log],
				// Its own small environment: the server outlives the session and has no use for the session's variables (tokens, keys).
				env: {
					...Object.fromEntries(Object.entries(process.env).filter(([name]) => name === "PATH" || name.startsWith("PI_VISUAL_"))),
					PI_VISUAL_DIR: resolve(dir), PI_VISUAL_PORT: String(port), PI_VISUAL_HOSTS: (options.hosts ?? []).join(","),
				},
			});
			child.on("error", () => {});
			child.unref();
		} finally {
			closeSync(log);
		}
		for (let i = 0; i < 40; i++) {
			await wait(100);
			const now = await probe(dir, port);
			if (now.state === "ours") return { mode: "daemon" };
			if (now.state !== "free") throw portError(port, now);
		}
	}
	const result = await serve(dir, port, { hosts: options.hosts });
	return result === "shared" ? { mode: "daemon" } : { mode: "session", server: result, note: `${off ? "PI_VISUAL_DAEMON=0" : node ? "the detached server did not start (see _pv/server.log)" : "pi is not running under node here"}, so this pi session serves the pages and links stop working when it exits` };
}

/** Stop the detached server for `dir` on `port`, if that is what holds the port. */
export async function stopServer(dir: string, port: number): Promise<boolean> {
	const found = await probe(dir, port);
	if (found.state !== "ours" || !found.daemon || !found.pid) return false;
	try { process.kill(found.pid, "SIGTERM"); } catch { return false; }
	return true;
}
