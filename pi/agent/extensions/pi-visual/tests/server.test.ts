/** Routes, isolation headers, Host and Origin checks, port sharing, live events, the detached server. No browser. */
import { spawn, spawnSync } from "node:child_process";
import { appendFileSync, cpSync, existsSync, readdirSync, readFileSync, symlinkSync, utimesSync, writeFileSync } from "node:fs";
import { createServer as createHttpServer, request, type Server } from "node:http";
import { createServer as createTcpServer, type AddressInfo } from "node:net";
import { join } from "node:path";
import { editVisual, readNotes, saveVisual } from "../core.ts";
import { SERVER_BUILT, SERVER_VERSION, dirTag, ensureServer, probe, serve, stopServer } from "../server.ts";
import { check, freePort, rejects, section, tempDir, until, wait } from "./harness.ts";

const HERE_EXT = join(import.meta.dirname, "..");

interface Reply { status: number; headers: Record<string, string | string[] | undefined>; body: string }

/** A raw request, so the Host and Origin headers are exactly what the test says. */
function http(port: number, path: string, options: { method?: string; host?: string; headers?: Record<string, string>; body?: string } = {}): Promise<Reply> {
	return new Promise((resolvePromise, reject) => {
		const req = request({ host: "127.0.0.1", port, path, method: options.method ?? "GET", setHost: false, headers: { host: options.host ?? `localhost:${port}`, ...(options.headers ?? {}) } }, (res) => {
			let body = "";
			res.setEncoding("utf8");
			res.on("data", (chunk) => { body += chunk; });
			res.on("end", () => resolvePromise({ status: res.statusCode ?? 0, headers: res.headers, body }));
		});
		req.on("error", reject);
		req.setTimeout(5000, () => req.destroy(new Error("timeout")));
		req.end(options.body);
	});
}

export async function run(): Promise<void> {
	section("server: routes and isolation");
	const dir = tempDir("server");
	const page = saveVisual(dir, { title: "Served page", html: "<p>version one</p>" });
	const other = saveVisual(dir, { title: "Other page", html: "<p>other</p>" });
	const first = await serve(dir, 0);
	if (first === "shared") throw new Error("port 0 cannot be shared");
	const port = (first.address() as AddressInfo).port;
	const origin = `http://localhost:${port}`;
	const post = (path: string, body: unknown, headers: Record<string, string> = { origin, "content-type": "application/json" }) => http(port, path, { method: "POST", headers, body: JSON.stringify(body) });
	try {
		const index = await http(port, "/");
		check(index.status === 200 && index.body.includes("Served page") && index.headers["x-content-type-options"] === "nosniff" && index.headers["cache-control"] === "no-store", "/ is the index, with nosniff and no-store");
		const raw = await http(port, `/${page.name}`);
		const sandbox = String(raw.headers["content-security-policy"] ?? "");
		check(raw.status === 200 && raw.body.includes("version one") && /^sandbox /.test(sandbox) && sandbox.includes("allow-scripts") && !sandbox.includes("allow-same-origin"), "a page is served sandboxed without allow-same-origin, so pages cannot read each other or share storage", sandbox);
		const viewer = await http(port, `/${page.id}`);
		const viewerCsp = String(viewer.headers["content-security-policy"] ?? "");
		check(viewer.status === 200 && viewer.body.includes('<iframe id="page"') && /script-src 'nonce-[^']+'/.test(viewerCsp) && viewerCsp.includes("frame-src 'self'") && viewer.headers["x-frame-options"] === "DENY", "/<id> is the viewer: the page in a frame, scripts by nonce only, not frameable itself", viewerCsp);
		check(viewer.body.includes('"id":"' + page.id) && viewer.body.includes("Add note") && viewer.body.includes("/api/events?page="), "the viewer carries the notes UI and subscribes to the page's events");
		check((await http(port, `/${page.name}`, { method: "HEAD" })).body === "", "HEAD returns no body");

		for (const [label, path] of [["a missing page", "/2026-01-01-0000-nope.html"], ["a missing viewer", "/2026-01-01-0000-nope"], ["a source file", "/core.ts"], ["traversal", "/../../etc/passwd"], ["encoded traversal", "/%2e%2e%2f%2e%2e%2fetc%2fpasswd"], ["page data", `/_pv/${page.id}/meta.json`], ["the notes log", "/_pv/notes.log"]] as const) {
			check((await http(port, path)).status === 404, `404 for ${label}`);
		}
		writeFileSync(join(dir, "secret.txt"), "secret");
		symlinkSync(join(dir, "secret.txt"), join(dir, "2026-01-03-0000-link.html"));
		check((await http(port, "/2026-01-03-0000-link.html")).status === 404, "404 for a symlink named like a page");
		check((await http(port, `/${page.name}`, { method: "DELETE" })).status === 405, "other methods on pages are refused");

		section("server: who may ask");
		const evil = await http(port, "/", { host: "evil.example" });
		check(evil.status === 421 && !evil.body.includes("Served page"), "a request for another host name is refused (DNS rebinding)", evil.status);
		check((await http(port, "/", { host: `127.0.0.1:${port}` })).status === 200 && (await http(port, "/", { host: "localhost" })).status === 200, "localhost and 127.0.0.1 are served");
		const marker = String(index.headers["x-pi-visual"]);
		check(marker === `${dirTag(dir)};${SERVER_VERSION}` && !decodeURIComponent(marker).includes(dir), "the marker header is a hash and a version, not the directory path", marker);
		check((await post("/api/notes", { page: page.id, text: "x" }, { "content-type": "application/json" })).status === 403, "a write without an Origin is refused");
		check((await post("/api/notes", { page: page.id, text: "x" }, { origin: "null", "content-type": "application/json" })).status === 403, "a write from a sandboxed page (Origin: null) is refused, so a page cannot write notes to the agent");
		check((await post("/api/notes", { page: page.id, text: "x" }, { origin: "https://evil.example", "content-type": "application/json" })).status === 403, "a write from another site is refused");
		check((await post("/api/notes", { page: page.id, text: "x" }, { origin: "http://localhost", "content-type": "application/json" })).status === 403, "a write from a page on port 80 of this machine (Origin: http://localhost) is refused");
		check((await post("/api/notes", { page: page.id, text: "x" }, { origin, "content-type": "text/plain" })).status === 415, "a write that is not JSON is refused");
		check((await http(port, "/api/pages", { headers: { origin: "null" } })).status === 403 && (await http(port, "/api/pages", { headers: { "sec-fetch-site": "cross-site" } })).status === 403, "a page or another site cannot read the list of pages");
		check(readNotes(dir, page.id).length === 0, "none of the refused writes stored anything");

		section("server: notes, pins, versions, events");
		const noted = await post("/api/notes", { page: page.id, text: "tighten the lead", selector: "main > p", tag: "p", quote: "version one" });
		check(noted.status === 200 && JSON.parse(noted.body).note.id === "n1" && readNotes(dir, page.id)[0]?.text === "tighten the lead", "the viewer's note is stored", noted.body);
		check((await post("/api/notes", { page: "2026-01-01-0000-nope", text: "x" })).status === 404 && (await post("/api/notes", { page: page.id, text: "" })).status === 400, "a note for an unknown page is 404, an empty one 400");
		const view = JSON.parse((await http(port, `/api/page?page=${page.id}`)).body);
		check(view.version === 1 && view.notes.length === 1 && view.versions[0].kept === true, "/api/page gives the viewer versions and notes");
		check((await post("/api/pin", { page: other.id, pinned: true })).status === 200 && JSON.parse((await http(port, "/api/pages")).body).pages[0].id === other.id, "pin from the index");
		const health = JSON.parse((await http(port, "/api/health")).body);
		check(health.ok === true && health.version === SERVER_VERSION && health.pid === process.pid && health.daemon === false && !JSON.stringify(health).includes(dir), "health names the code version and pid, not the directory");

		// Live reload: an open viewer hears about the next version.
		const seen: string[] = [];
		const stream = request({ host: "127.0.0.1", port, path: `/api/events?page=${page.id}`, headers: { host: `localhost:${port}` } }, (res) => {
			res.setEncoding("utf8");
			res.on("data", (chunk) => seen.push(chunk));
		});
		stream.end();
		await wait(700);
		editVisual(dir, { page: page.id, baseVersion: 1, edits: [{ old_text: "version one", new_text: "version two" }] });
		const heard = await until(() => seen.join("").includes('event: version\ndata: {"version":2}'), 4000);
		check(heard, "an open tab is told when a new version is published", seen.join("").slice(0, 300));
		await post("/api/notes", { page: page.id, text: "second note" });
		check(await until(() => seen.join("").includes("event: notes"), 4000), "and when notes change");
		check((await http(port, `/${page.name}`)).body.includes("version two") && (await http(port, `/${page.name}?v=1`)).body.includes("version one"), "the live URL serves the new version; ?v=1 still serves the old one");
		check((await http(port, `/${page.name}?v=7`)).status === 404, "a version that does not exist is 404");
		const gone = await post("/api/delete", { page: page.id });
		check(gone.status === 200 && (await http(port, `/${page.name}`)).status === 404 && (await http(port, `/${page.id}`)).status === 404, "delete from the index: the page and its viewer stop resolving");
		check(await until(() => seen.join("").includes("event: deleted"), 4000), "an open tab is told the page was deleted");
		stream.destroy();

		section("server: sharing a port");
		check((await serve(dir, port)) === "shared", "a second server for the same directory reports shared");
		await rejects(() => serve(tempDir("elsewhere"), port), /another visuals directory/, "a server for another directory is an error that does not print the other path");
		const foreign = createHttpServer((_req, res) => res.end("hi")).listen(0, "127.0.0.1");
		await new Promise((done) => foreign.once("listening", done));
		await rejects(() => serve(dir, (foreign.address() as AddressInfo).port), /used by another program/, "a port held by another program is an error");
		foreign.close();
		const old = createHttpServer((_req, res) => { res.setHeader("x-pi-visual", encodeURIComponent(dir)); res.end(); }).listen(0, "127.0.0.1");
		await new Promise((done) => old.once("listening", done));
		await rejects(() => serve(dir, (old.address() as AddressInfo).port), /older pi-visual/, "a pre-versions pi-visual server on the port is named as such");
		old.close();
		// A listener that accepts and never answers must not hang the publish.
		const sockets: unknown[] = [];
		const mute = createTcpServer((socket) => { sockets.push(socket); }).listen(0, "127.0.0.1");
		await new Promise((done) => mute.once("listening", done));
		const started = Date.now();
		await rejects(() => serve(dir, (mute.address() as AddressInfo).port), /did not answer/, "a port that accepts and never answers is an error");
		check(Date.now() - started < 4000, `and that error comes within 4 s (${Date.now() - started} ms)`);
		for (const socket of sockets) (socket as { destroy: () => void }).destroy();
		mute.close();
	} finally {
		(first as Server).closeAllConnections();
		first.close();
	}

	section("server: the detached server outlives its starter");
	const home = tempDir("daemon");
	const daemonPort = await freePort();
	const made = saveVisual(home, { title: "Daemon page", html: "<p>still here</p>" });
	let pid: number | undefined;
	try {
		const how = await ensureServer(home, daemonPort);
		const state = await probe(home, daemonPort);
		pid = state.state === "ours" ? state.pid : undefined;
		check(how.mode === "daemon" && state.state === "ours" && state.daemon === true && pid !== process.pid, "ensureServer starts a separate process that serves the directory", { how, state });
		check((await http(daemonPort, `/${made.name}`)).body.includes("still here"), "and it serves pages");
		check((await ensureServer(home, daemonPort)).mode === "daemon" && (await probe(home, daemonPort) as { pid?: number }).pid === pid, "a second session reuses it");
		check(existsSync(join(home, "_pv", "server.log")) && readFileSync(join(home, "_pv", "server.log"), "utf8").includes(`127.0.0.1:${daemonPort}`), "its log is beside the page data");
		// A detached server left by older code: the same script from a copy whose server.ts differs by one byte.
		check(await stopServer(home, daemonPort), "it can be stopped");
		await until(async () => (await probe(home, daemonPort)).state === "free", 3000);
		const older = tempDir("older-code");
		for (const name of readdirSync(HERE_EXT)) if (/\.(ts|js)$/.test(name)) cpSync(join(HERE_EXT, name), join(older, name));
		appendFileSync(join(older, "server.ts"), "\n// older\n");
		// Older code is code last changed earlier.
		for (const name of readdirSync(older)) utimesSync(join(older, name), new Date(Date.now() - 86_400_000), new Date(Date.now() - 86_400_000));
		const stale = spawn(process.execPath, [join(older, "server-main.ts")], { detached: true, stdio: "ignore", env: { ...process.env, PI_VISUAL_DIR: home, PI_VISUAL_PORT: String(daemonPort) } });
		stale.unref();
		pid = stale.pid;
		const before = await until(async () => { const found = await probe(home, daemonPort); return found.state === "ours" ? found : undefined; }, 5000) as { version?: string; pid?: number } | undefined;
		process.env.PV_TEST_TOKEN = "not-for-the-server";
		const again = await ensureServer(home, daemonPort);
		delete process.env.PV_TEST_TOKEN;
		const after = await probe(home, daemonPort) as { state: string; version?: string; pid?: number };
		pid = after.pid;
		check(Boolean(before) && before!.version !== SERVER_VERSION && again.mode === "daemon" && after.state === "ours" && after.version === SERVER_VERSION && after.pid !== before!.pid, "a detached server left by older code is replaced by the current one", { before, again, after });
		// The other way round: a session whose code is older than the server's leaves the server alone (E2-9).
		const kept: (number | undefined)[] = [];
		let said = "";
		for (let i = 0; i < 3; i++) {
			const result = await ensureServer(home, daemonPort, { built: SERVER_BUILT - 60_000, version: "0000older0000" });
			said = result.note ?? "";
			kept.push((await probe(home, daemonPort) as { pid?: number }).pid);
		}
		check(kept.every((item) => item === after.pid) && /newer pi-visual code/.test(said), "a session running older code does not restart a newer detached server, and is told to reload", { kept, said });
		// The detached server keeps PI_VISUAL_* and PATH, not the session's other variables (E2-11).
		const env = spawnSync("ps", ["eww", "-o", "command=", "-p", String(after.pid)], { encoding: "utf8" }).stdout ?? "";
		check(env.includes("PI_VISUAL_DIR=") && !env.includes("PV_TEST_TOKEN"), "the detached server does not inherit the session's environment", env.slice(0, 600));
		check(await stopServer(home, daemonPort), "and that one can be stopped too");
		check(await until(async () => (await probe(home, daemonPort)).state === "free", 3000), "and the port is free afterwards");
		pid = undefined;
	} finally {
		if (pid) try { process.kill(pid, "SIGTERM"); } catch {}
	}
}
