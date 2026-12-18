/** Best-effort browser feedback using Chrome's CDP pipe. No npm dependency or user profile. */
import { spawn } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import type { Readable, Writable } from "node:stream";

export interface VisualCheck {
	status: "checked" | "skipped";
	issues: string[];
	screenshots: string[];
	reason?: string;
	skipKind?: "disabled" | "unavailable" | "cancelled" | "failed";
}

type Reply = { id?: number; result?: any; error?: { message: string }; method?: string; params?: any };

/** Runs inside the browser. Keep self-contained so its source can be evaluated through CDP. */
function inspectPage() {
	const issues: string[] = [];
	const width = innerWidth;
	const visible = (el: Element) => {
		const style = getComputedStyle(el);
		const rect = el.getBoundingClientRect();
		if (style.display === "none" || style.visibility === "hidden" || !rect.width || !rect.height || el.closest('[aria-hidden="true"]')) return false;
		let opacity = 1;
		for (let parent: Element | null = el; parent; parent = parent.parentElement) opacity *= Number(getComputedStyle(parent).opacity);
		return opacity > .01;
	};
	const name = (el: Element) => (el.textContent ?? "").trim().replace(/\s+/g, " ").slice(0, 60);
	if (document.documentElement.scrollWidth > width + 2) issues.push("page overflows horizontally");
	for (const el of document.querySelectorAll(".mermaid")) {
		if (!el.querySelector("svg")) issues.push("Mermaid did not render");
	}
	for (const svg of document.querySelectorAll("svg")) {
		if (!visible(svg) || svg.closest("[aria-hidden=true]")) continue;
		const bounds = svg.getBoundingClientRect();
		const labels = [...svg.querySelectorAll("text")].filter(visible);
		if (labels.length && !svg.hasAttribute("aria-label") && !svg.hasAttribute("aria-labelledby") && !svg.querySelector("title")) {
			issues.push("diagram needs an accessible name");
		}
		for (const label of labels) {
			const rect = label.getBoundingClientRect();
			const matrix = label.getScreenCTM();
			const style = getComputedStyle(label);
			const pixels = parseFloat(style.fontSize) * (matrix ? Math.hypot(matrix.a, matrix.b) : 1);
			if (pixels < 12) issues.push(`label below 12px: "${name(label)}" (${pixels.toFixed(1)}px)`);
			if (rect.left < bounds.left - 2 || rect.right > bounds.right + 2 || rect.top < bounds.top - 2 || rect.bottom > bounds.bottom + 2) {
				issues.push(`label outside diagram: "${name(label)}"`);
			}
			const node = label.closest("g[data-pv-node]");
			const shape = node?.querySelector("rect, ellipse");
			if (shape) {
				const box = shape.getBoundingClientRect();
				if (rect.left < box.left || rect.right > box.right || rect.top < box.top || rect.bottom > box.bottom) issues.push(`label outside node: "${name(label)}"`);
			}
		}
		// Avoid unbounded pair checks on large diagrams. This is feedback, not a layout proof.
		for (let i = 0; i < Math.min(labels.length, 200); i++) {
			const a = labels[i].getBoundingClientRect();
			for (let j = i + 1; j < Math.min(labels.length, 200); j++) {
				if (labels[i].contains(labels[j]) || labels[j].contains(labels[i])) continue;
				const b = labels[j].getBoundingClientRect();
				const x = Math.min(a.right, b.right) - Math.max(a.left, b.left);
				const y = Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top);
				if (x > 2 && y > Math.min(a.height, b.height) * .4) issues.push(`labels overlap: "${name(labels[i])}" / "${name(labels[j])}"`);
			}
		}
	}
	// Mermaid uses HTML labels unless htmlLabels:false. Surface clipping there too.
	for (const label of document.querySelectorAll(".mermaid foreignObject")) {
		const content = label.firstElementChild;
		if (content && (content.scrollWidth > label.getBoundingClientRect().width + 2 || content.scrollHeight > label.getBoundingClientRect().height + 2)) issues.push("Mermaid HTML label is clipped, prefer htmlLabels:false");
	}
	for (const figure of document.querySelectorAll("figure.pv-figure")) {
		if (!figure.querySelector("figcaption")) issues.push("figure needs a claim in its caption");
	}
	return [...new Set(issues)].slice(0, 30).map((issue) => `${width}px: ${issue}`);
}

/** Does not certify correctness or exercise arbitrary controls. Callers must inspect images and interactions. */
export async function checkVisual(file: string, signal?: AbortSignal): Promise<VisualCheck> {
	if (process.env.PI_VISUAL_CHECK === "0") return { status: "skipped", issues: [], screenshots: [], reason: "PI_VISUAL_CHECK=0", skipKind: "disabled" };
	let profile: string | undefined;
	let artifacts: string | undefined;
	let skipKind: VisualCheck["skipKind"] = "failed";
	let child: ReturnType<typeof spawn> | undefined;
	let closed: Promise<void> | undefined;
	let session: string | undefined;
	let sequence = 0;
	let buffer = "";
	const pending = new Map<number, { resolve: (value: any) => void; reject: (error: Error) => void; timer: ReturnType<typeof setTimeout> }>();
	const errors = new Set<string>();
	const screenshots: string[] = [];
	const issues: string[] = [];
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
	const deadline = setTimeout(abort, 30_000);
	signal?.addEventListener("abort", abort, { once: true });
	try {
		if (signal?.aborted) throw new Error("browser check cancelled");
		profile = mkdtempSync(join(tmpdir(), "pi-visual-chrome-"));
		artifacts = mkdtempSync(join(tmpdir(), "pi-visual-check-"));
		const candidates = process.env.PI_VISUAL_BROWSER ? [process.env.PI_VISUAL_BROWSER] : process.platform === "darwin"
			? ["/Applications/Google Chrome.app/Contents/MacOS/Google Chrome", "/Applications/Chromium.app/Contents/MacOS/Chromium"]
			: ["google-chrome", "chromium", "chromium-browser", "chrome"];
		let lastError = "Chrome/Chromium not found; set PI_VISUAL_BROWSER to its executable";
		for (const executable of candidates) {
			const attempt = spawn(executable, ["--headless=new", "--remote-debugging-pipe", `--user-data-dir=${profile}`, "--no-first-run", "--no-default-browser-check", "--disable-background-networking", "about:blank"], { stdio: ["ignore", "ignore", "pipe", "pipe", "pipe"] });
			const started = await new Promise<boolean>((resolve) => {
				attempt.once("spawn", () => resolve(true));
				attempt.once("error", (error) => { lastError = error.message; resolve(false); });
			});
			if (started) { child = attempt; break; }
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
					errors.add(`JavaScript: ${String(detail.exception?.description ?? detail.text).slice(0, 300)}`);
				} else if (reply.method === "Runtime.consoleAPICalled" && reply.params.type === "error") {
					errors.add(`console: ${reply.params.args.map((arg: any) => arg.value ?? arg.description ?? "error").join(" ").slice(0, 300)}`);
				} else if (reply.method === "Log.entryAdded" && reply.params.entry.level === "error") {
					errors.add(`browser: ${String(reply.params.entry.text).slice(0, 300)}`);
				}
			}
		});
		const send = (method: string, params: object = {}, sessionId = session): Promise<any> => new Promise((resolve, reject) => {
			if (child?.exitCode !== null || child?.signalCode || signal?.aborted) return reject(new Error("browser is no longer running"));
			const id = ++sequence;
			const timer = setTimeout(() => { pending.delete(id); reject(new Error(`${method} timed out`)); }, 8000);
			pending.set(id, { resolve, reject, timer });
			input.write(`${JSON.stringify({ id, method, params, ...(sessionId ? { sessionId } : {}) })}\0`);
		});
		const target = await send("Target.createTarget", { url: "about:blank" });
		session = (await send("Target.attachToTarget", { targetId: target.targetId, flatten: true })).sessionId;
		await send("Page.enable");
		await send("Runtime.enable");
		await send("Log.enable");
		await send("Emulation.setEmulatedMedia", { features: [{ name: "prefers-reduced-motion", value: "reduce" }] });
		for (const width of [1280, 390]) {
			errors.clear();
			await send("Emulation.setDeviceMetricsOverride", { width, height: 900, deviceScaleFactor: 1, mobile: false });
			const navigation = await send("Page.navigate", { url: pathToFileURL(file).href });
			if (navigation.errorText) throw new Error(navigation.errorText);
			// Libraries and fonts get a bounded wait. A pending diagram still becomes a reported issue.
			const ready = await send("Runtime.evaluate", {
				expression: `(async () => {
					const until = Date.now() + 6000;
					while (Date.now() < until) {
						const diagrams = [...document.querySelectorAll('.mermaid')];
						if (document.readyState === 'complete' && diagrams.every(el => el.querySelector('svg'))) break;
						await new Promise(resolve => setTimeout(resolve, 100));
					}
					await Promise.race([document.fonts.ready, new Promise(resolve => setTimeout(resolve, 1000))]);
					await new Promise(resolve => setTimeout(resolve, 250));
				})()`,
				awaitPromise: true,
			});
			if (ready.exceptionDetails) throw new Error(ready.exceptionDetails.text);
			const measured = await send("Runtime.evaluate", { expression: `(${inspectPage.toString()})()`, returnByValue: true });
			if (measured.exceptionDetails) throw new Error(measured.exceptionDetails.exception?.description ?? measured.exceptionDetails.text);
			issues.push(...measured.result.value, ...[...errors].map((error) => `${width}px: ${error}`));
			const shot = await send("Page.captureScreenshot", { format: "png", captureBeyondViewport: false });
			const path = join(artifacts, `${width}.png`);
			writeFileSync(path, Buffer.from(shot.data, "base64"));
			screenshots.push(path);
		}
		// Await process close before removing its disposable profile.
		child.kill("SIGKILL");
		await closed;
		return { status: "checked", issues: [...new Set(issues)].slice(0, 40), screenshots };
	} catch (error) {
		return { status: "skipped", issues, screenshots, reason: (error as Error).message, skipKind: signal?.aborted ? "cancelled" : skipKind };
	} finally {
		clearTimeout(deadline);
		signal?.removeEventListener("abort", abort);
		child?.kill("SIGKILL");
		failPending(new Error("browser check ended"));
		// Never remove files until the browser has released the profile.
		await closed;
		// A cleanup failure must never hide an already-saved page or its check report.
		try { if (profile) rmSync(profile, { recursive: true, force: true, maxRetries: 3, retryDelay: 100 }); } catch {}
		try { if (artifacts && !screenshots.length) rmSync(artifacts, { recursive: true, force: true }); } catch {}
	}
}

export function checkMessage(check: VisualCheck): string {
	const note = check.status === "skipped"
		? `Visual check skipped: ${check.reason}. Do not claim browser verification.`
		: check.issues.length ? `Visual check found ${check.issues.length} issue(s):` : "Visual check: no detected layout/runtime issues at 1280px and 390px (not a correctness or accessibility audit).";
	return [note, ...check.issues.slice(0, 12).map((issue) => `- ${issue}`), ...(check.issues.length > 12 ? ["- More issues are in details.visualCheck."] : []), ...(check.screenshots.length ? ["Inspect the attached first-viewport screenshots; test meaningful controls and below-fold content before delivery."] : [])].join("\n");
}
