/**
 * Browser check and finishing step, using Chrome's CDP pipe. No npm dependency,
 * no debugging port, never the user's profile.
 *
 * One run does four things:
 *   1. loads the page online at 1280px, inspects it and collects what it drew
 *      (pv.graph layouts, Mermaid SVG, the CDN scripts it loaded);
 *   2. writes those back into the saved file, so it draws without a network;
 *   3. loads the finished file with the network cut, at 1024px in the light
 *      palette (notes) and at 1280px in the dark one (issues and images);
 *   4. returns grouped issues, runtime errors first, and images of the page as
 *      the reader sees it.
 *
 * Whenever a browser ran there is a report. A page that hangs, opens a dialog,
 * navigates away or never renders a diagram gets an issue naming the cause.
 * "skipped" means no browser ran at all.
 */
import { spawn } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, renameSync, rmSync, statSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { pathToFileURL } from "node:url";
import type { Readable, Writable } from "node:stream";
import { collectBaked, guardPage, hideProse, inspectContent, inspectGeometry, inspectLegibility, inspectPage, type Finding } from "./inspect.ts";
import { loadingText } from "./core.ts";
import { BAKED_MARK, CDN_ORIGINS, jsonForScript } from "./shell.ts";

export interface VisualCheck {
	status: "checked" | "skipped";
	/** Problems at 1280px, most serious first, repeats folded into one line each: fix these before delivery. */
	issues: string[];
	/** Lower priority: findings at 1024px and in the light/print palette, and what the page needs from the network. */
	notes: string[];
	/** Image files, in the order of `captions`. */
	screenshots: string[];
	/** What each image shows. */
	captions: string[];
	reason?: string;
	skipKind?: "disabled" | "unavailable" | "cancelled" | "failed";
	/** Page kind the content rules were chosen by. */
	kind?: string;
	/** True when the saved file drew everything with the network cut. */
	selfContained?: boolean;
	/** Addresses the page still asks for when viewed. */
	network?: string[];
	/** Small first-screen image for the index, when one was made. */
	thumb?: string;
	/** Time the check took. */
	ms?: number;
}

export interface CheckOptions {
	/** Directory for the images. Without it a temporary directory is used, and old ones are pruned. */
	outDir?: string;
	/** "all" (default), "first" (first screen only) or "none". */
	captures?: "all" | "first" | "none";
	/** For tests: hold back the first `times` CDN files (those whose address contains `match`, when given) by `ms`, as a slow network or a busy machine would. */
	cdnDelay?: { ms: number; times: number; match?: string; giveUpMs?: number };
	/** Write baked drawings and inlined CDN scripts back into the file. Default true. */
	finalize?: boolean;
	/** The body source as the author wrote it, to check library URLs. */
	source?: string;
	/** Findings from reading the source (core.lintBody), reported with the browser's. */
	lint?: string[];
}

type Reply = { id?: number; result?: any; error?: { message: string }; method?: string; params?: any; sessionId?: string };

const PAGE_BUDGET_MS = 8000;
const MAX_IMAGE_BYTES = 1_600_000;

// ---- CDN cache ----------------------------------------------------------

interface Cached { status: number; type: string; body: Buffer }

/** A pinned URL (an exact x.y.z version) never changes, so it is cached for good; anything else for a day. */
const pinned = (url: string) => /@\d+\.\d+\.\d+|\/\d+\.\d+\.\d+\//.test(url);

async function cdnFetch(url: string, cacheDir: string): Promise<Cached> {
	const key = createHash("sha1").update(url).digest("hex");
	const bodyFile = join(cacheDir, `${key}.bin`);
	const metaFile = join(cacheDir, `${key}.json`);
	try {
		const meta = JSON.parse(readFileSync(metaFile, "utf8"));
		if (pinned(url) || Date.now() - meta.at < 86_400_000) {
			const body = readFileSync(bodyFile);
			// Mark it used, so the size limit drops what no page has needed for longest.
			try { const now = new Date(); utimesSync(bodyFile, now, now); } catch {}
			return { status: meta.status, type: meta.type, body };
		}
	} catch {}
	const response = await fetch(url, { redirect: "follow", signal: AbortSignal.timeout(20_000) });
	const cached: Cached = { status: response.status, type: response.headers.get("content-type") ?? "application/octet-stream", body: Buffer.from(await response.arrayBuffer()) };
	if (response.ok) {
		try {
			mkdirSync(cacheDir, { recursive: true });
			writeFileSync(bodyFile, cached.body);
			writeFileSync(metaFile, JSON.stringify({ url, status: cached.status, type: cached.type, at: Date.now() }));
			pruneCache(cacheDir);
		} catch {}
	}
	return cached;
}

const CACHE_MAX_BYTES = 64 * 1024 * 1024;
const CACHE_MAX_AGE_MS = 90 * 86_400_000;
/** Keep the CDN cache bounded: drop files unused for 90 days, then the least recently used over 64 MB. */
export function pruneCache(cacheDir: string, maxBytes = CACHE_MAX_BYTES, now = Date.now()): void {
	try {
		const files = readdirSync(cacheDir).filter((name) => name.endsWith(".bin")).map((name) => {
			const stat = statSync(join(cacheDir, name));
			return { name, at: stat.mtimeMs, bytes: stat.size };
		}).sort((a, b) => b.at - a.at);
		let total = 0;
		for (const file of files) {
			total += file.bytes;
			if (total <= maxBytes && now - file.at <= CACHE_MAX_AGE_MS) continue;
			rmSync(join(cacheDir, file.name), { force: true });
			rmSync(join(cacheDir, file.name.replace(/\.bin$/, ".json")), { force: true });
		}
	} catch {}
}

/** Remove what earlier checks left in the temp directory: profiles of killed runs and old image directories. */
function sweepTemp(): void {
	try {
		const root = tmpdir();
		const mine = readdirSync(root).filter((name) => /^pi-visual-(chrome|check)-/.test(name)).map((name) => {
			try { return { name, at: statSync(join(root, name)).mtimeMs }; } catch { return undefined; }
		}).filter(Boolean) as { name: string; at: number }[];
		const images = mine.filter((entry) => entry.name.startsWith("pi-visual-check-")).sort((a, b) => b.at - a.at);
		const stale = [
			...mine.filter((entry) => entry.name.startsWith("pi-visual-chrome-") && Date.now() - entry.at > 10 * 60_000),
			...images.filter((entry, i) => i >= 3 || Date.now() - entry.at > 60 * 60_000),
		];
		for (const entry of stale) rmSync(join(root, entry.name), { recursive: true, force: true });
	} catch {}
}

// ---- report -------------------------------------------------------------

/** Fold findings into ordered lines: one line per group, with a count and the first few items. */
export function foldFindings(findings: Finding[]): string[] {
	const groups = new Map<string, { rank: number; items: string[]; advice?: string }>();
	for (const [rank, group, item, advice] of findings) {
		const entry = groups.get(group) ?? { rank, items: [], advice };
		if (item && !entry.items.includes(item)) entry.items.push(item);
		entry.rank = Math.min(entry.rank, rank);
		groups.set(group, entry);
	}
	return [...groups.entries()].sort((a, b) => a[1].rank - b[1].rank).map(([group, { items, advice }]) => {
		const shown = items.slice(0, 4).join("; ");
		const more = items.length > 4 ? ` (+${items.length - 4} more)` : "";
		const head = items.length > 1 ? `${items.length}× ${group}` : group;
		return `${head}${shown ? `: ${shown}${more}` : ""}${advice ? `. Fix: ${advice}` : ""}`;
	});
}

const short = (url: string) => (url.length > 90 ? `${url.slice(0, 70)}…${url.slice(-16)}` : url);
const CDN_NAMES = "cdn.jsdelivr.net, cdnjs.cloudflare.com or unpkg.com";

/** What the browser says when the page's Content-Security-Policy refuses something, as one line with a fix. */
function blockedFinding(text: string): Finding | undefined {
	const load = /(?:Loading the|Refused to load the) (image|script|stylesheet|font|media|frame|worker)[^']*'([^']+)'/i.exec(text) ?? /(?:Framing|Refused to frame) '([^']+)'/i.exec(text);
	const connect = /(?:Connecting to|Refused to connect to|Fetching content from) '([^']+)'/i.exec(text) ?? /Fetch API cannot load ([^\s]+?)\.? /i.exec(text);
	if (!/Content Security Policy|violates/i.test(text) && !connect) return undefined;
	if (connect) return [0, "the page tries to fetch from the network", short(connect[1]), "a page cannot fetch anything; put the data inline, or attach the file with files: [{path}] and read it with pv.json(name), pv.csv(name) or pv.file(name)"];
	if (!load) return undefined;
	const what = load.length === 3 ? load[1].toLowerCase() : "frame";
	const url = load.length === 3 ? load[2] : load[1];
	const remote = /^https?:/i.test(url);
	if (what === "script") return [0, "a script from a host that is not allowed", short(url), `scripts load only from ${CDN_NAMES}; use the library's URL on one of those (references/libraries.md) or write the code inline`];
	if (what === "stylesheet") return [0, "a stylesheet from outside the page", short(url), "write the CSS in a <style> block; pages load no external stylesheets"];
	if (what === "frame") return [0, "an embedded frame is blocked", short(url), "pages cannot embed other pages; link to it instead"];
	if (remote) return [0, `a remote ${what} is blocked`, short(url), `pages load nothing from other sites; download it, attach it with files: [{path}] and use src="pv-file:<name>"`];
	return [0, `${what === "image" ? "an image" : `a ${what}`} file is referenced but not attached`, short(url.replace(/^file:\/\/.*\//, "")), `the page cannot read files beside it; attach it with files: [{path, as}] and use src="pv-file:<name>"`];
}

/**
 * Where an error is in the body source the author wrote (what read_ui shows), given its line in the
 * saved file: the shell comes before the body, and a CDN script copied into the file adds lines.
 */
function sourceLines(text: string, page: string): string {
	if (!/\.html:\d+/.test(text)) return text;
	const lines = page.split("\n");
	const main = lines.indexOf("<main>");
	if (main < 0) return text;
	const where = (line: number): string => {
		if (line <= main + 1) return "";
		let extra = 0;
		for (let i = main + 1; i < line - 1 && i < lines.length; i++) {
			if (!lines[i].includes("<script data-pv-src=")) continue;
			let end = i;
			while (end < lines.length && !lines[end].includes("</script>")) end++;
			if (end >= line - 1) return `inside the library ${/data-pv-src="([^"]+)"/.exec(lines[i])?.[1] ?? ""}`.trim();
			extra += end - i;
			i = end;
		}
		return `at line ${line - main - 1 - extra} of the body source`;
	};
	// A stack trace: keep the message and say where the page's own code was, not the frames inside the shell.
	const [message, ...rest] = text.split("\n");
	const frames = rest.filter((line) => /^\s+at /.test(line));
	if (frames.length) {
		const spots = frames.map((frame) => /\.html:(\d+):\d+/.exec(frame)).map((match) => (match ? where(Number(match[1])) : "")).filter(Boolean);
		return spots.length ? `${message} (${spots[0]})` : message;
	}
	return text.replace(/\(?file:\/\/[^\s)]*\.html:(\d+):\d+\)?/g, (_all, at: string) => where(Number(at)) || "in the page shell");
}

/** Runtime errors as findings. Console lines the check's own guard wrote become specific findings. */
function runtimeFindings(errors: string[], page = ""): Finding[] {
	const found: Finding[] = [];
	const explained = new Set<string>();
	for (const error of errors) {
		const guard = /^console: pv-check:(\w+):([\s\S]*)$/.exec(error);
		if (!guard) {
			const blocked = blockedFinding(error);
			if (blocked) { explained.add(blocked[2]); found.push(blocked); continue; }
			const split = /^(JavaScript|console|browser): ([\s\S]*)$/.exec(error);
			found.push([0, split?.[1] ?? "error", sourceLines(split?.[2] ?? error, page).slice(0, 400)]);
			continue;
		}
		const [, what, detail] = guard;
		if (what === "dialog") found.push([0, "page opens a dialog on load", detail, "alert(), confirm() and prompt() stop the page until answered; show the message in the page instead"]);
		else if (what === "navigate") found.push([0, "page navigates away on load", `to ${detail}`, "a page must stay where it is; link to the address instead of setting location"]);
		else if (what === "open") found.push([0, "page opens a window on load", detail || "window.open()", "open links only when the reader clicks them"]);
		else if (what === "storage") found.push([0, `page uses ${detail}`, "it throws when the page is served, because served pages are sandboxed", "use pv.store.get(key, fallback) and pv.store.set(key, value), which are kept per page"]);
	}
	// The browser also logs a bare "failed to load" or "Failed to fetch" for what was just explained: drop those echoes.
	return explained.size ? found.filter(([, group, item]) => !((group === "browser" || group === "console" || group === "JavaScript") && /Failed to load resource|ERR_BLOCKED_BY_CLIENT|ERR_FILE_NOT_FOUND|Failed to fetch|net::ERR_FAILED/i.test(item))) : found;
}

/** Library URLs in the source that do not name an exact version: the page would change when the library does. */
function floatingVersions(source: string): Finding[] {
	const found: Finding[] = [];
	// Only what the page loads: a URL written out for the reader is not a dependency.
	for (const match of loadingText(source).matchAll(/https:\/\/(?:cdn\.jsdelivr\.net\/(?:npm|gh)\/|unpkg\.com\/)((?:@[\w.-]+\/)?[\w.-]+)(?:@([^/"'`\s)]+))?/g)) {
		const [url, name, version] = match;
		if (version && /^\d+\.\d+\.\d+/.test(version)) continue;
		found.push([3, "a library version is not exact", `${url} (${version ? `"${version}" follows new releases` : "no version"})`, `name the full version, like ${name}@1.2.3, so the page does not change or break when the library does; references/libraries.md lists tested ones`]);
	}
	return found;
}

// ---- finishing the file -------------------------------------------------

interface Baked { graphs: Record<string, { room: number; html: string }[]>; mermaid: Record<string, string> }

/**
 * Write what the browser produced back into the saved page: baked drawings as a
 * JSON block (pv.graph and the Mermaid fallback read it), and classic CDN
 * scripts inline. Returns the URLs that were inlined.
 */
function finalizeFile(file: string, baked: Baked, scripts: Map<string, Buffer>): string[] {
	let page = readFileSync(file, "utf8");
	const before = page;
	const inlined: string[] = [];
	page = page.replace(/<script\b([^>]*?)\bsrc\s*=\s*(["'])(https:\/\/[^"']+)\2([^>]*)>\s*<\/script>/gi, (tag, pre: string, _q, url: string, post: string) => {
		const attrs = `${pre} ${post}`;
		const body = scripts.get(url);
		if (!body || /\b(?:type\s*=\s*["']?module|defer|async)\b/i.test(attrs)) return tag;
		inlined.push(url);
		const kept = attrs.replace(/\b(?:integrity|crossorigin|referrerpolicy)\s*=\s*(["'])[^"']*\1/gi, "").replace(/\s+/g, " ").trim();
		return `<script data-pv-src="${url}"${kept ? ` ${kept}` : ""}>\n${body.toString("utf8").replace(/<\/script/gi, "<\\/script").replace(/<!--/g, "<\\!--")}\n</script>`;
	});
	if (Object.keys(baked.graphs).length || Object.keys(baked.mermaid).length) {
		const block = `<script type="application/json" id="pv-baked">${jsonForScript(baked)}</script>`;
		if (page.includes(BAKED_MARK)) page = page.replace(BAKED_MARK, () => block);
		else page = page.replace(/<script type="application\/json" id="pv-baked">[\s\S]*?<\/script>/, () => block);
	}
	if (page !== before) {
		const temp = `${file}.${process.pid}.bake.tmp`;
		writeFileSync(temp, page);
		// Rename, so the server never hands out half a page.
		renameSyncSafe(temp, file);
	}
	return inlined;
}

function renameSyncSafe(from: string, to: string): void {
	try { renameSync(from, to); } catch { try { rmSync(from, { force: true }); } catch {} }
}

// ---- the check ----------------------------------------------------------

/** Does not certify correctness or exercise arbitrary controls. Callers must look at the images and try the controls. */
export async function checkVisual(file: string, signal?: AbortSignal, options: CheckOptions = {}): Promise<VisualCheck> {
	const blank = { issues: [], notes: [], screenshots: [], captions: [] };
	if (process.env.PI_VISUAL_CHECK === "0") return { status: "skipped", ...blank, reason: "PI_VISUAL_CHECK=0", skipKind: "disabled" };
	const started = Date.now();
	let profile: string | undefined;
	let artifacts: string | undefined;
	let skipKind: VisualCheck["skipKind"] = "failed";
	let child: ReturnType<typeof spawn> | undefined;
	let closed: Promise<void> | undefined;
	let session: string | undefined;
	let sequence = 0;
	let buffer = "";
	let ran = false;
	const pending = new Map<number, { resolve: (value: any) => void; reject: (error: Error) => void; timer: ReturnType<typeof setTimeout> }>();
	const errors = new Set<string>();
	const screenshots: string[] = [];
	const captions: string[] = [];
	const findings: Finding[] = [];
	const noteFindings: Finding[] = [];
	const notes: string[] = [];
	const result: Partial<VisualCheck> = {};
	// Mode of the request filter: "online" serves the CDN allowlist (through a disk cache); "offline" fails every request.
	let mode: "online" | "offline" = "online";
	const blocked = new Set<string>();
	const scripts = new Map<string, Buffer>();
	const cdnFailed = new Set<string>();
	// CDN files still on their way, and ones that arrived after the browser had given up the request (the page
	// had been left for the next pass by then). Neither is the page's fault: load() waits and loads once more.
	const inflight = new Set<Promise<unknown>>();
	const late = new Set<string>();
	let delays = options.cdnDelay?.times ?? 0;
	const pageUrl = pathToFileURL(file).href;
	const cacheDir = existsSync(join(dirname(file), "_pv")) ? join(dirname(file), "_pv", ".cache") : join(tmpdir(), "pi-visual-cdn-cache");
	const failPending = (error: Error) => {
		for (const item of pending.values()) {
			clearTimeout(item.timer);
			item.reject(error);
		}
		pending.clear();
	};
	const abort = () => {
		failPending(new Error("browser check cancelled or timed out"));
		child?.kill("SIGKILL");
	};
	const deadline = setTimeout(abort, 75_000);
	signal?.addEventListener("abort", abort, { once: true });
	try {
		if (signal?.aborted) throw new Error("browser check cancelled");
		sweepTemp();
		profile = mkdtempSync(join(tmpdir(), "pi-visual-chrome-"));
		if (options.outDir) {
			artifacts = options.outDir;
			mkdirSync(artifacts, { recursive: true });
			for (const old of readdirSync(artifacts)) if (old.endsWith(".png")) rmSync(join(artifacts, old), { force: true });
		} else artifacts = mkdtempSync(join(tmpdir(), "pi-visual-check-"));
		const candidates = process.env.PI_VISUAL_BROWSER ? [process.env.PI_VISUAL_BROWSER] : process.platform === "darwin"
			? ["/Applications/Google Chrome.app/Contents/MacOS/Google Chrome", "/Applications/Chromium.app/Contents/MacOS/Chromium"]
			: ["google-chrome", "chromium", "chromium-browser", "chrome"];
		let lastError = "Chrome/Chromium not found; set PI_VISUAL_BROWSER to its executable";
		for (const executable of candidates) {
			const attempt = spawn(executable, ["--headless=new", "--remote-debugging-pipe", `--user-data-dir=${profile}`, "--no-first-run", "--no-default-browser-check", "--disable-background-networking", "about:blank"], { stdio: ["ignore", "ignore", "pipe", "pipe", "pipe"] });
			const ok = await new Promise<boolean>((resolve) => {
				attempt.once("spawn", () => resolve(true));
				attempt.once("error", (error) => { lastError = error.message; resolve(false); });
			});
			if (ok) { child = attempt; break; }
		}
		if (!child) {
			skipKind = "unavailable";
			throw new Error(`${lastError}; set PI_VISUAL_BROWSER to a Chrome/Chromium executable`);
		}
		const input = child.stdio[3] as Writable;
		const output = child.stdio[4] as Readable;
		closed = new Promise<void>((resolve) => child!.once("close", () => resolve()));
		child.once("exit", () => failPending(new Error("Chrome exited before the check completed")));
		input.on("error", (error) => failPending(error));
		// Drain stderr so Chrome cannot stall on a full pipe.
		child.stderr?.resume();
		const send = (method: string, params: object = {}, sessionId = session, timeoutMs = 8000): Promise<any> => new Promise((resolve, reject) => {
			if (child?.exitCode !== null || child?.signalCode || signal?.aborted) return reject(new Error("browser is no longer running"));
			const id = ++sequence;
			const timer = setTimeout(() => { pending.delete(id); reject(new Error(`${method} timed out`)); }, timeoutMs);
			pending.set(id, { resolve, reject, timer });
			input.write(`${JSON.stringify({ id, method, params, ...(sessionId ? { sessionId } : {}) })}\0`);
		});
		/** Decide what happens to one request the page made. Nothing leaves for a host outside the CDN allowlist. */
		const onRequest = async (params: any) => {
			const url: string = params.request.url;
			const requestId = params.requestId;
			const fail = (errorReason: string) => send("Fetch.failRequest", { requestId, errorReason }).catch(() => {});
			try {
				if (url.split("#")[0].split("?")[0] === pageUrl) return void (await send("Fetch.continueRequest", { requestId }).catch(() => {}));
				if (params.resourceType === "Document") {
					// The guard script cancels navigations before they start; this is the backstop.
					errors.add(`console: pv-check:navigate:${url.slice(0, 300)}`);
					return void (await fail("Aborted"));
				}
				if (!/^https?:/i.test(url)) return void (await fail("BlockedByClient"));
				if (mode === "offline") {
					blocked.add(url);
					return void (await fail("InternetDisconnected"));
				}
				if (!CDN_ORIGINS.some((origin) => url.startsWith(`${origin}/`))) {
					// The page's CSP refuses these too; they are listed so the model sees what it asked for.
					blocked.add(url);
					return void (await fail("BlockedByClient"));
				}
				const job = (async () => {
					if (delays > 0 && url.includes(options.cdnDelay!.match ?? "")) { delays--; await new Promise((resolve) => setTimeout(resolve, options.cdnDelay!.ms)); }
					return cdnFetch(url, cacheDir);
				})();
				inflight.add(job);
				const cached = await job.finally(() => inflight.delete(job));
				if (cached.status >= 400) cdnFailed.add(`${url} (HTTP ${cached.status})`);
				else if (params.resourceType === "Script") scripts.set(url, cached.body);
				try {
					await send("Fetch.fulfillRequest", {
						requestId,
						responseCode: cached.status,
						responseHeaders: [{ name: "content-type", value: cached.type }, { name: "access-control-allow-origin", value: "*" }],
						body: cached.body.toString("base64"),
					}, session, 20_000);
				} catch (error) {
					// The file is here and the request is not: the page was left while the file was on its way.
					if (cached.status < 400 && /Invalid InterceptionId|Invalid state|No such|not found/i.test((error as Error).message)) late.add(url);
					else throw error;
				}
			} catch (error) {
				cdnFailed.add(`${url} (${(error as Error).message})`);
				await fail("Failed");
			}
		};
		output.setEncoding("utf8");
		output.on("data", (chunk: string) => {
			buffer += chunk;
			let end: number;
			while ((end = buffer.indexOf("\0")) >= 0) {
				const message = buffer.slice(0, end);
				buffer = buffer.slice(end + 1);
				let reply: Reply;
				try { reply = JSON.parse(message); } catch { continue; }
				if (reply.id !== undefined) {
					const item = pending.get(reply.id);
					if (!item) continue;
					pending.delete(reply.id);
					clearTimeout(item.timer);
					if (reply.error) item.reject(new Error(reply.error.message));
					else item.resolve(reply.result);
				} else if (reply.method === "Runtime.exceptionThrown") {
					const detail = reply.params.exceptionDetails;
					errors.add(`JavaScript: ${String(detail.exception?.description ?? detail.text).slice(0, 2000)}`);
				} else if (reply.method === "Runtime.consoleAPICalled" && reply.params.type === "error") {
					errors.add(`console: ${reply.params.args.map((arg: any) => arg.value ?? arg.description ?? "error").join(" ").slice(0, 400)}`);
				} else if (reply.method === "Log.entryAdded" && reply.params.entry.level === "error") {
					errors.add(`browser: ${String(reply.params.entry.text).slice(0, 300)}${reply.params.entry.url && !String(reply.params.entry.url).startsWith("file:") ? ` (${String(reply.params.entry.url).slice(0, 160)})` : ""}`);
				} else if (reply.method === "Fetch.requestPaused") {
					void onRequest(reply.params);
				} else if (reply.method === "Page.javascriptDialogOpening") {
					// beforeunload and anything the guard did not replace: never leave the page waiting.
					send("Page.handleJavaScriptDialog", { accept: true }).catch(() => {});
				}
			}
		});
		// The first command also waits for Chrome to start, which can take well over 8s on a cold CI runner.
		const target = await send("Target.createTarget", { url: "about:blank" }, undefined, 30_000);
		session = (await send("Target.attachToTarget", { targetId: target.targetId, flatten: true })).sessionId;
		await send("Page.enable");
		await send("Runtime.enable");
		await send("Log.enable");
		await send("Fetch.enable", { patterns: [{ urlPattern: "*" }] });
		await send("Page.addScriptToEvaluateOnNewDocument", { source: `(${guardPage.toString()})()` });
		ran = true;

		const evaluate = async (fn: Function, timeoutMs = 8000) => {
			const out = await send("Runtime.evaluate", { expression: `(${fn.toString()})()`, returnByValue: true }, session, timeoutMs);
			if (out.exceptionDetails) throw new Error(out.exceptionDetails.exception?.description ?? out.exceptionDetails.text);
			return out.result.value;
		};
		/** One inspector, never fatal: a failure becomes a finding and the rest of the report still arrives. */
		const inspect = async (fn: Function, into: Finding[]) => {
			try {
				into.push(...((await evaluate(fn)) as Finding[]));
			} catch (error) {
				into.push([0, "the check could not inspect the page", `${fn.name}: ${(error as Error).message.slice(0, 160)}`]);
			}
		};
		let hung = false;
		let waited = false;
		let unfinished = false;
		/** Load the file and wait for it to settle. Returns what kind of page it is. */
		const load = async (width: number, scheme: "dark" | "light", network: "online" | "offline", budget = PAGE_BUDGET_MS) => {
			let got = await loadOnce(width, scheme, network, budget);
			// A CDN file that had not arrived when the page's time was up (or arrived after the page was left) is
			// in the cache once it lands: wait for it and load the page once more, so the report is about the
			// page and not about how fast the file came.
			if (inflight.size || late.size) {
				await Promise.race([Promise.allSettled([...inflight]), new Promise((resolve) => setTimeout(resolve, options.cdnDelay?.giveUpMs ?? 25_000))]);
				late.clear();
				waited = false;
				got = await loadOnce(width, scheme, network, budget);
				// Only a second load that did not settle either leaves the report in doubt. Files still on their
				// way to a page that has drawn everything (chunks fetched ahead) take nothing from it.
				if (!got.settled && (inflight.size || late.size)) unfinished = true;
			}
			return got;
		};
		const loadOnce = async (width: number, scheme: "dark" | "light", network: "online" | "offline", budget = PAGE_BUDGET_MS) => {
			mode = network;
			errors.clear();
			await send("Emulation.setDeviceMetricsOverride", { width, height: 900, deviceScaleFactor: 1, mobile: false });
			await send("Emulation.setEmulatedMedia", { features: [{ name: "prefers-reduced-motion", value: "reduce" }, { name: "prefers-color-scheme", value: scheme }] });
			const navigation = await send("Page.navigate", { url: pageUrl }, session, 15_000);
			if (navigation.errorText) throw new Error(navigation.errorText);
			// Libraries and fonts get a bounded wait inside the page; the call that awaits it gets longer, so the page's own budget decides.
			const settle = `(async () => {
				const until = Date.now() + ${budget};
				let settled = false;
				while (Date.now() < until) {
					const pendingDrawing = document.querySelector('[data-pv-graph="pending"], [data-pv-chart="pending"]');
					const mermaid = [...document.querySelectorAll('.mermaid')].every(el => el.querySelector('svg') || el.dataset.pvBaked);
					if (document.readyState === 'complete' && !pendingDrawing && mermaid) { settled = true; break; }
					await new Promise(resolve => setTimeout(resolve, 100));
				}
				await Promise.race([document.fonts.ready, new Promise(resolve => setTimeout(resolve, 1000))]);
				await new Promise(resolve => setTimeout(resolve, 250));
				return { settled, kind: document.querySelector('meta[name="pv-kind"]')?.content ?? 'explainer', height: document.documentElement.scrollHeight };
			})()`;
			try {
				const ready = await send("Runtime.evaluate", { expression: settle, awaitPromise: true, returnByValue: true }, session, budget + 4000);
				if (ready.exceptionDetails) throw new Error(ready.exceptionDetails.text);
				if (!ready.result.value.settled) waited = true;
				return ready.result.value as { settled: boolean; kind: string; height: number };
			} catch (error) {
				if (!/timed out/.test((error as Error).message)) throw error;
				// The page's own script never yielded. Stop it, say so, and report on what is there.
				hung = true;
				await send("Runtime.terminateExecution", {}, session, 3000).catch(() => {});
				await new Promise((resolve) => setTimeout(resolve, 300));
				const state = await send("Runtime.evaluate", { expression: `({ settled: false, kind: document.querySelector('meta[name="pv-kind"]')?.content ?? 'explainer', height: document.documentElement.scrollHeight })`, returnByValue: true }, session, 3000).catch(() => undefined);
				return (state?.result?.value ?? { settled: false, kind: "explainer", height: 900 }) as { settled: boolean; kind: string; height: number };
			}
		};
		const capture = async (name: string, caption: string, clip?: { x: number; y: number; width: number; height: number; scale: number }) => {
			try {
				const shot = await send("Page.captureScreenshot", { format: "png", captureBeyondViewport: Boolean(clip), ...(clip ? { clip } : {}) }, session, 10_000);
				const path = join(artifacts!, `${name}.png`);
				writeFileSync(path, Buffer.from(shot.data, "base64"));
				screenshots.push(path);
				captions.push(caption);
				return path;
			} catch {
				return undefined;
			}
		};
		const inspectAll = async (into: Finding[]) => {
			await inspect(inspectPage, into);
			await inspect(inspectLegibility, into);
			await inspect(inspectGeometry, into);
			await inspect(inspectContent, into);
		};
		const pageText = () => { try { return readFileSync(file, "utf8"); } catch { return ""; } };
		const hangFinding = (): Finding => [0, "a script did not finish", `it was still running after ${PAGE_BUDGET_MS / 1000}s and was stopped (an endless loop or a blocking call)`, "the page below is what had rendered before it; remove the loop or yield with a timer"];

		// 1. Online at 1280px: what does the page draw, and with what?
		const first = await load(1280, "dark", "online");
		result.kind = first.kind;
		const online: Finding[] = [...runtimeFindings([...errors], pageText())];
		if (hung) online.unshift(hangFinding());
		await inspectAll(online);
		const baked: Baked = { graphs: {}, mermaid: {} };
		const keep = async () => {
			try {
				const got = (await evaluate(collectBaked)) as { graphs: Record<string, { room: number; html: string }>; mermaid: Record<string, string> };
				for (const [key, variant] of Object.entries(got.graphs)) {
					const list = (baked.graphs[key] ??= []);
					if (!list.some((item) => item.html === variant.html)) list.push(variant);
				}
				Object.assign(baked.mermaid, got.mermaid);
			} catch {}
		};
		const finalize = options.finalize !== false && !hung;
		if (finalize) {
			await keep();
			if (Object.keys(baked.graphs).length) {
				// A graph chooses its direction by the room it has: keep the small-laptop layout as well.
				await load(1024, "dark", "online");
				await keep();
			}
			try {
				finalizeFile(file, baked, scripts);
			} catch (error) {
				notes.push(`could not write baked drawings into the file: ${(error as Error).message}`);
			}
		}
		const quick = hung || waited ? 2500 : PAGE_BUDGET_MS;

		// 2. The finished file with the network cut, small laptop, light palette.
		blocked.clear();
		hung = false;
		await load(1024, "light", "offline", quick);
		const small: Finding[] = [];
		await inspect(inspectPage, small);
		await inspect(inspectLegibility, small);
		const wantImages = options.captures ?? "all";
		let smallShot: (() => Promise<unknown>) | undefined;
		if (wantImages === "all") {
			// Taken now, listed last.
			const data = await send("Page.captureScreenshot", { format: "png", captureBeyondViewport: true, clip: { x: 0, y: 0, width: 1024, height: 1400, scale: 0.625 } }, session, 10_000).catch(() => undefined);
			if (data) smallShot = async () => {
				const path = join(artifacts!, "1024-light.png");
				writeFileSync(path, Buffer.from(data.data, "base64"));
				screenshots.push(path);
				captions.push("the top of the page at 1024px (a small laptop) in the light palette, which is also what prints");
			};
		}

		// 3. The finished file with the network cut, 1280px, dark: this is the report.
		const last = await load(1280, "dark", "offline", quick);
		let final: Finding[] = [...runtimeFindings([...errors].filter((error) => !/ERR_INTERNET_DISCONNECTED|Failed to load resource|Failed to fetch dynamically imported module|Importing a module script failed/i.test(error)), pageText())];
		if (hung) final.unshift(hangFinding());
		await inspectAll(final);
		const offlineOnly = blocked.size > 0 && foldFindings(final).some((line) => !foldFindings(online).includes(line));
		result.network = [...blocked].filter((url) => /^https?:/.test(url)).slice(0, 12);
		// Mermaid is the one library with a stand-in: its drawings were saved into the file, and runtime.js shows them when the module cannot load.
		const standIn = blocked.size > 0 && !offlineOnly && [...blocked].every((url) => /mermaid/i.test(url)) && !final.some(([, group]) => /Mermaid/.test(group));
		result.selfContained = blocked.size === 0 || standIn;
		let height = last.height;
		if (offlineOnly) {
			// The page cannot draw without the network. Report on it as it looks online, and say what it needs.
			const again = await load(1280, "dark", "online", quick);
			height = again.height;
			final = [...runtimeFindings([...errors], pageText())];
			if (hung) final.unshift(hangFinding());
			await inspectAll(final);
		}
		// A figure that scrolls sideways inside its region is by design, but the reader pays for it: a note, not an issue.
		findings.push(...final.filter(([rank]) => rank < 5));
		noteFindings.push(...final.filter(([rank]) => rank >= 5).map(([rank, group, item, advice]): Finding => [rank, `${group} at 1280px`, item, advice]));
		if (unfinished) noteFindings.push([6, "the check could not wait for every CDN file", "one was still on its way after a second load, so findings about a missing library or an empty drawing may be the check's, not the page's", "publish the same source again: the file is cached once it has arrived"]);
		for (const failure of cdnFailed) findings.push([0, "a CDN file could not be loaded", failure, "check the package name, version and path against references/libraries.md"]);
		for (const line of options.lint ?? []) findings.push([2, line, ""]);
		findings.push(...floatingVersions(options.source ?? ""));

		// Small-laptop and light-palette findings the 1280px report does not already have.
		const have = new Set(final.map(([, group, item]) => `${group}|${item}`));
		for (const finding of small) {
			const [rank, group, item, advice] = finding;
			if (have.has(`${group}|${item}`) || (group === "scrolls sideways" && final.some((other) => other[1] === group && other[2].split(" needs ")[0] === item.split(" needs ")[0]))) continue;
			noteFindings.push(group === "low contrast text" ? [rank, "low contrast in the light/print palette", item, "this colour was chosen for the dark page; use the tokens (var(--fg), var(--soft), …), which change with the palette"] : [rank, group === "scrolls sideways" ? "scrolls sideways at 1024px" : `at 1024px: ${group}`, item, advice]);
		}

		// 4. Images. The thumbnail for the index is taken whatever images were asked for.
		const thumb = await send("Page.captureScreenshot", { format: "png", clip: { x: 0, y: 0, width: 1280, height: 800, scale: 0.3 } }, session, 10_000).catch(() => undefined);
		if (thumb) {
			result.thumb = join(artifacts!, "thumb.png");
			writeFileSync(result.thumb, Buffer.from(thumb.data, "base64"));
		}
		if (wantImages !== "none") {
			await capture("1280-first-screen", "the first screen at 1280px, as the reader sees it on opening");
			if (wantImages === "all") {
				const SLICE = 1700;
				// Where the content ends, not the page's bottom padding: the last slice is never an empty strip,
				// and a short remainder joins the slice before it.
				let bottom = height;
				try { bottom = Math.min(height, Math.max(900, Number(await evaluate(`(() => { let b = 0; for (const el of document.querySelectorAll("main *, header.pv")) { const r = el.getBoundingClientRect(); if (r.width && r.height) b = Math.max(b, r.bottom + scrollY); } return Math.ceil(b) + 24; })()`)) || height)); } catch {}
				const covered = Math.min(bottom, 4 * SLICE);
				const pageSlices = bottom > 950 ? Math.max(1, Math.ceil((covered - 320) / SLICE)) : 0;
				for (let part = 0; part < pageSlices; part++) {
					const top = part * SLICE;
					await capture(`1280-page-${part + 1}`, `the whole page as the reader sees it, part ${part + 1} of ${pageSlices} (60% scale)`, { x: 0, y: top, width: 1280, height: part === pageSlices - 1 ? covered - top : SLICE, scale: 0.6 });
				}
				if (height > 4 * SLICE) notes.push(`the page is ${height}px tall; the images cover its first ${4 * SLICE}px, so look at the rest in a browser before relying on it`);
				if (first.kind === "explainer") {
					let figuresHeight = 0;
					try { figuresHeight = Math.min((await evaluate(hideProse)) as number, 3 * 1400); } catch {}
					for (let y = 0, part = 1; y < figuresHeight; part++) {
						// A remainder under 300px joins this slice.
						const tall = figuresHeight - y <= 1700 ? figuresHeight - y : 1400;
						await capture(`1280-figures-only-${part}`, `figures only, part ${part}: every paragraph, list and card outside the figures is hidden`, { x: 0, y, width: 1280, height: tall, scale: 1 });
						y += tall;
					}
				}
				await smallShot?.();
			}
			// Keep the result within a fixed size: drop images from the end and say so.
			let total = 0;
			let keepCount = screenshots.length;
			screenshots.forEach((path, i) => {
				total += statSync(path).size;
				if (total > MAX_IMAGE_BYTES && keepCount === screenshots.length && i > 0) keepCount = i;
			});
			if (keepCount < screenshots.length) {
				notes.push(`${screenshots.length - keepCount} of ${screenshots.length} images were left out to keep the result small (${captions.slice(keepCount).join("; ")})`);
				for (const path of screenshots.splice(keepCount)) rmSync(path, { force: true });
				captions.splice(keepCount);
			}
		}

		// Await process close before removing its disposable profile.
		child.kill("SIGKILL");
		await closed;
		if (result.network.length) {
			const urls = `${result.network.slice(0, 5).join(", ")}${result.network.length > 5 ? ", …" : ""}`;
			notes.unshift(standIn
				? `Mermaid loads from the CDN when the reader is online; with the network cut the page shows the drawing saved at publish time (in the dark palette): ${urls}`
				: `needs the network when viewed${offlineOnly ? " (it does not draw correctly offline)" : ""}: ${urls}`);
		}
		return { status: "checked", issues: foldFindings(findings), notes: [...foldFindings(noteFindings), ...notes], screenshots, captions, ...result, ms: Date.now() - started };
	} catch (error) {
		const reason = (error as Error).message;
		if (ran && !signal?.aborted) {
			// A browser ran and something in the protocol failed part-way: report what was gathered, and the failure as an issue.
			findings.unshift([0, "the browser check stopped early", reason, "what follows is what was gathered before that; publishing again re-runs it"]);
			return { status: "checked", issues: foldFindings(findings), notes: [...foldFindings(noteFindings), ...notes], screenshots, captions, ...result, ms: Date.now() - started };
		}
		return { status: "skipped", issues: foldFindings(findings), notes, screenshots, captions, reason, skipKind: signal?.aborted ? "cancelled" : skipKind };
	} finally {
		clearTimeout(deadline);
		signal?.removeEventListener("abort", abort);
		child?.kill("SIGKILL");
		failPending(new Error("browser check ended"));
		// Never remove files until the browser has released the profile.
		await closed;
		// A cleanup failure must never hide an already-saved page or its check report.
		try { if (profile) rmSync(profile, { recursive: true, force: true, maxRetries: 3, retryDelay: 100 }); } catch {}
		try { if (artifacts && !options.outDir && !screenshots.length) rmSync(artifacts, { recursive: true, force: true }); } catch {}
	}
}

const CLOSING: Record<string, string> = {
	explainer: "Look at the figures-only images: do they alone answer the reader's question? A red \"Text-only figure hidden\" marker, bare boxes or nothing for a central mechanism means redraw before delivery.",
	document: "Read the page images as the reader would: is the argument easy to follow, are tables and figures placed where the text needs them?",
	dashboard: "Check that every number is legible in the images and that good, bad and unchanged values differ in form as well as colour.",
	deck: "Each slide should make one point at a glance; the images show them stacked top to bottom.",
	app: "The check does not operate controls. The page must open in a working state: confirm the first screen shows a real result, then reason through each control's handler.",
	mock: "Compare the first screen with the design you intended; the shell adds nothing to a mock.",
};

/** The text the model reads. Everything the check found is in it; nothing is left for a channel the model cannot see. */
export function checkMessage(check: VisualCheck): string {
	if (check.status === "skipped") return `Visual check skipped: ${check.reason}. Do not claim browser verification.`;
	const kind = check.kind ?? "explainer";
	const lines = [check.issues.length
		? `Browser check (${kind} page, 1280px): ${check.issues.length} issue${check.issues.length === 1 ? "" : "s"} to fix before delivery, most serious first:`
		: `Browser check (${kind} page, 1280px): no issues found (runtime errors, rendering, contrast, clipping, overlap${kind === "explainer" ? ", drawing and content rules" : ""}). Not a correctness or accessibility audit.`];
	lines.push(...check.issues.map((issue) => `- ${issue}`));
	if (check.notes.length) {
		lines.push("Lower priority:");
		lines.push(...check.notes.map((note) => `- ${note}`));
	}
	if (check.selfContained) lines.push("Self-contained: the saved file drew everything with the network cut.");
	if (check.captions.length) {
		lines.push(`Images: ${check.captions.map((caption, i) => `(${i + 1}) ${caption}`).join("; ")}.`);
		// Advice about images only when those images were sent.
		const figures = check.captions.some((caption) => caption.startsWith("figures only"));
		if (kind !== "explainer" || figures) lines.push(CLOSING[kind] ?? CLOSING.app);
		else lines.push("Only the first screen was returned; captures: \"all\" adds the whole page and the figures alone.");
	} else if (check.status === "checked") lines.push("No images were asked for; the check ran on the whole page.");
	return lines.join("\n");
}
