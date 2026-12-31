/**
 * The detached pi-visual server: `node server-main.ts` with PI_VISUAL_DIR and
 * PI_VISUAL_PORT set. Started by ensureServer() in server.ts; pi sessions come
 * and go, this keeps the links working. It exits on SIGTERM, when a session with
 * newer code replaces it, or after PI_VISUAL_IDLE_HOURS without a request when that
 * is set (by default it stays: a link opened next week should still work).
 */

import { serve } from "./server.ts";

const dir = process.env.PI_VISUAL_DIR;
const port = Number(process.env.PI_VISUAL_PORT);
if (!dir || !Number.isInteger(port) || port <= 0) {
	console.error("pi-visual server: set PI_VISUAL_DIR and PI_VISUAL_PORT");
	process.exit(2);
}
const idleHours = Number(process.env.PI_VISUAL_IDLE_HOURS ?? 0);
const hosts = (process.env.PI_VISUAL_HOSTS ?? "").split(",").filter(Boolean);

try {
	const server = await serve(dir, port, { daemon: true, hosts });
	if (server === "shared") process.exit(0);
	console.error(`${new Date().toISOString()} pi-visual server ${process.pid} serving ${dir} on 127.0.0.1:${port}`);
	const stop = () => { server.close(); server.closeAllConnections(); process.exit(0); };
	process.on("SIGTERM", stop);
	process.on("SIGINT", stop);
	process.on("SIGHUP", () => {});
	setInterval(() => {
		const idle = (server as typeof server & { idleMs?: () => number }).idleMs?.() ?? 0;
		if (idleHours > 0 && idle > idleHours * 3_600_000) stop();
	}, 60_000).unref();
} catch (error) {
	console.error(`${new Date().toISOString()} pi-visual server: ${(error as Error).message}`);
	process.exit(1);
}
