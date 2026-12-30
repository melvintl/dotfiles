/** Best-effort browser feedback using Chrome's CDP pipe. No npm dependency or user profile. */
import { spawn } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import type { Readable, Writable } from "node:stream";

export interface VisualCheck {
	status: "checked" | "skipped";
	/** Desktop (1280px) layout, drawing and content problems: fix these before delivery. */
	issues: string[];
	/** Phone-width (390px) findings: lower priority, the pages are read on a desktop. */
	notes: string[];
	/** First screen at 1280px, then the page with its prose hidden (figures only), in slices. */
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
	return [...new Set(issues)].slice(0, 30);
}

/**
 * Runs inside the browser. Drawing defects that rendering alone does not reveal:
 * text sitting on a line or a box border, and lines that pass through a box they
 * do not start or end at (which reads as a relationship that does not exist).
 */
function inspectGeometry() {
	const issues: string[] = [];
	const shown = (el: Element) => {
		const style = getComputedStyle(el);
		const rect = el.getBoundingClientRect();
		if (style.display === "none" || style.visibility === "hidden" || (!rect.width && !rect.height)) return false;
		for (let at: Element | null = el; at; at = at.parentElement) if (Number(getComputedStyle(at).opacity) <= .01) return false;
		return !el.closest('[aria-hidden="true"], defs, marker, clipPath, mask, pattern, symbol');
	};
	const name = (el: Element) => (el.textContent ?? "").trim().replace(/\s+/g, " ").slice(0, 50);
	const root = getComputedStyle(document.documentElement);
	// The skill reserves --line and --muted for decoration (grids, subtle borders), so lines in those colours never count.
	const decor = new Set(["--line", "--muted"].map((token) => {
		const probe = document.createElement("i");
		probe.style.color = root.getPropertyValue(token).trim();
		document.body.append(probe);
		const value = getComputedStyle(probe).color;
		probe.remove();
		return value;
	}));
	const stroked = (el: Element) => {
		const style = getComputedStyle(el);
		return style.stroke !== "none" && parseFloat(style.strokeWidth) > 0 && Number(style.strokeOpacity) > .1;
	};
	const decorative = (el: Element) => decor.has(getComputedStyle(el).stroke);
	const filled = (el: Element) => {
		const style = getComputedStyle(el);
		return style.fill !== "none" && Number(style.fillOpacity) > .1 && !/rgba\(.*, 0\)$/.test(style.fill);
	};
	const sample = (el: SVGGeometryElement) => {
		let length = 0;
		try { length = el.getTotalLength(); } catch { return []; }
		const matrix = el.getScreenCTM();
		if (!length || !Number.isFinite(length) || !matrix) return [];
		const step = Math.max(2, length / 500);
		const points: DOMPoint[] = [];
		for (let at = 0; at <= length; at += step) {
			const p = el.getPointAtLength(at);
			points.push(new DOMPoint(p.x, p.y).matrixTransform(matrix));
		}
		return points;
	};
	const inside = (p: DOMPoint, r: { left: number; right: number; top: number; bottom: number }, pad: number) => p.x > r.left + pad && p.x < r.right - pad && p.y > r.top + pad && p.y < r.bottom - pad;
	for (const drawing of document.querySelectorAll("svg")) {
		if (!shown(drawing) || drawing.parentElement?.closest("svg")) continue;
		const bounds = drawing.getBoundingClientRect();
		if (bounds.width < 120 || bounds.height < 60) continue;
		const shapes = ([...drawing.querySelectorAll("path, line, polyline, polygon, rect, circle, ellipse")] as SVGGeometryElement[]).filter(shown);
		const points = new Map(shapes.filter(stroked).map((shape) => [shape, sample(shape)]));
		// A <line> reports a black fill it never paints, so only paths and polylines are judged by fill.
		// An open path is a line whatever fill it inherits.
		const isLine = (el: Element) => el.tagName === "line" || (el.tagName === "path" && (!filled(el) || !/z\s*$/i.test(el.getAttribute("d") ?? ""))) || (el.tagName === "polyline" && !filled(el));
		// Text on a line. A label with a halo (paint-order stroke) or a Mermaid edge label may sit on its own edge, but not on a second line or a box border.
		for (const label of ([...drawing.querySelectorAll("text")] as SVGTextElement[]).filter(shown).slice(0, 300)) {
			if (!name(label)) continue;
			const box = label.getBoundingClientRect();
			const style = getComputedStyle(label);
			const halo = (style.paintOrder.startsWith("stroke") && parseFloat(style.strokeWidth) >= 2) || Boolean(label.closest(".edgeLabel, .edgeLabels"));
			const own = label.closest("g[data-pv-node], g.node, g.cluster");
			let lines = 0;
			let borders = 0;
			for (const [shape, pts] of points) {
				if (own?.contains(shape) || decorative(shape)) continue;
				if (!pts.some((p) => inside(p, box, 1))) continue;
				if (isLine(shape)) lines++;
				else borders++;
			}
			if (borders || lines > (halo ? 1 : 0)) issues.push(`text sits on ${borders ? "a box border or outline" : "a line"}: "${name(label)}"`);
		}
		// Lines through boxes. Boxes are stroked and filled shapes that do not contain other boxes (so zones and lanes are skipped).
		const area = bounds.width * bounds.height;
		// Node dots in force graphs often have no outline, so filled circles count; rectangles need an outline (filled-only ones are bars or label backgrounds).
		const candidates = shapes.filter((shape) => (/^(circle|ellipse)$/.test(shape.tagName) ? filled(shape) : /^(rect|polygon)$/.test(shape.tagName) && filled(shape) && stroked(shape)) && !shape.closest(".edgeLabel, .labelBkg, .cluster"))
			.map((shape) => ({ shape, r: shape.getBoundingClientRect() }))
			.filter(({ r }) => r.width >= 16 && r.height >= 12 && r.width * r.height < area * .12);
		const boxes = candidates.filter((a) => !candidates.some((b) => b !== a && b.r.left >= a.r.left && b.r.right <= a.r.right && b.r.top >= a.r.top && b.r.bottom <= a.r.bottom && b.r.width * b.r.height < a.r.width * a.r.height));
		for (const [shape, pts] of points) {
			if (!isLine(shape) || pts.length < 3 || shape.closest("g[data-pv-node], g.node")) continue;
			const ends = [pts[0], pts[pts.length - 1]];
			// A closed loop (an orbit, a ring) is not a connector.
			if (Math.hypot(ends[0].x - ends[1].x, ends[0].y - ends[1].y) < 3) continue;
			for (const { shape: target, r } of boxes) {
				if (ends.some((p) => inside(p, r, -8))) continue;
				if (pts.filter((p) => inside(p, r, 4)).length < 2) continue;
				// A dot centred on the line is a marker on it (a data point, a planet on its axis), not a crossing.
				const cx = (r.left + r.right) / 2;
				const cy = (r.top + r.bottom) / 2;
				if (target.tagName !== "rect" && target.tagName !== "polygon" && pts.some((p) => Math.hypot(p.x - cx, p.y - cy) < 2.5)) continue;
				const group = target.closest("g[data-pv-node], g.node");
				// The box's own label, or for a dot the nearest text beside it.
				const near = [...drawing.querySelectorAll("text")].map((t) => ({ t, b: t.getBoundingClientRect() }))
					.map(({ t, b }) => ({ t, d: Math.hypot((b.left + b.right) / 2 - (r.left + r.right) / 2, (b.top + b.bottom) / 2 - (r.top + r.bottom) / 2) }))
					.sort((a, b) => a.d - b.d)[0];
				const label = group ? name(group) : near && near.d < Math.max(r.width, r.height) / 2 + 30 ? near.t : undefined;
				// Unlabelled shapes are decoration, not nodes a reader could mistake for a relationship.
				const said = typeof label === "string" ? label : label ? name(label) : "";
				if (said) issues.push(`a line passes through a box it does not connect to: "${said}"`);
			}
		}
	}
	return [...new Set(issues)].slice(0, 20);
}

/**
 * Runs inside the browser. Is the page a visual explanation at all? Flags
 * figures that are only text in boxes, pages without a drawing, prose-heavy
 * sections, failed Mermaid diagrams and blank areas a broken script leaves.
 */
function inspectContent() {
	const issues: string[] = [];
	const shown = (el: Element) => {
		const style = getComputedStyle(el);
		const rect = el.getBoundingClientRect();
		return style.display !== "none" && style.visibility !== "hidden" && rect.width > 0 && rect.height > 0 && !el.closest('[aria-hidden="true"]');
	};
	// Words with letters: numbers in data listings are not prose.
	const words = (text: string) => text.trim().split(/\s+/).filter((word) => /\p{L}/u.test(word)).length;
	const DRAWING = "svg, canvas, img, video, iframe, object";
	const drawingsIn = (el: Element) => [...el.querySelectorAll(DRAWING)].filter((d) => {
		const r = d.getBoundingClientRect();
		return shown(d) && r.width >= 120 && r.height >= 60 && !d.parentElement?.closest("svg, button");
	});
	// HTML and CSS can draw too: a grid of cells, CSS bars, a timeline of markers. Count elements that are
	// painted (fill, border or image) and hold at most three words; eight or more of them make a picture.
	const painted = (el: Element) => {
		const style = getComputedStyle(el);
		const fill = style.backgroundColor !== "rgba(0, 0, 0, 0)" && style.backgroundColor !== "transparent";
		const border = ["Top", "Right", "Bottom", "Left"].some((side) => parseFloat((style as any)[`border${side}Width`]) > 0 && (style as any)[`border${side}Style`] !== "none");
		return fill || border || style.backgroundImage !== "none";
	};
	const htmlGraphic = (el: Element) => {
		let marks = 0;
		for (const item of el.querySelectorAll("div, span, li, i, b, em, mark, output, td")) {
			const r = item.getBoundingClientRect();
			if (r.width < 4 || r.height < 4 || !shown(item) || item.closest("button, select, input, label, svg")) continue;
			if (painted(item) && words((item as HTMLElement).innerText) <= 3 && ++marks >= 8) return true;
		}
		return false;
	};
	// Annotated specimens (a request, a record, code with callouts) and nested trees are visual forms the skill names.
	const mono = (el: Element) => /mono|courier|consolas|menlo/i.test(getComputedStyle(el).fontFamily);
	const specimen = (el: Element) => {
		if (el.querySelector("pre, ul ul, ol ol, ul ol, ol ul, .pv-kpis, .pv-bar-row, meter, progress")) return true;
		// Annotated lines: a line that starts with code and goes on to explain it (a request or record with callouts).
		const annotated = [...el.querySelectorAll("code")].filter((code) => {
			const line = code.parentElement;
			const first = line && [...line.childNodes].find((n) => n.nodeType !== Node.TEXT_NODE || n.textContent?.trim());
			return first === code && (line!.textContent ?? "").trim().length > (code.textContent ?? "").trim().length + 3;
		});
		if (annotated.length >= 3) return true;
		// Mostly monospace text: a message, record or code excerpt laid out with callouts.
		let all = 0;
		let code = 0;
		const walk = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
		for (let t = walk.nextNode(); t; t = walk.nextNode()) {
			const n = (t.textContent ?? "").trim().split(/\s+/).filter(Boolean).length;
			all += n;
			if (t.parentElement && mono(t.parentElement)) code += n;
		}
		return all > 0 && code / all >= .5;
	};
	const caption = (figure: Element) => (figure.querySelector("figcaption")?.textContent ?? figure.textContent ?? "").trim().replace(/\s+/g, " ").slice(0, 60);

	for (const error of document.querySelectorAll('svg[aria-roledescription="error"]')) {
		const said = [...error.querySelectorAll("text")].map((t) => t.textContent ?? "").join(" ").trim().replace(/\s+/g, " ").slice(0, 60);
		issues.push(`Mermaid could not parse a diagram (${said || "syntax error"}); a bare ; or # in a label is the usual cause`);
	}
	const figures = [...document.querySelectorAll("figure")].filter(shown);
	for (const figure of figures) {
		if (!drawingsIn(figure).length && !figure.querySelector("table, .mermaid, [data-pv-graph]") && !specimen(figure) && !htmlGraphic(figure)) {
			issues.push(`figure has no drawing (no SVG, canvas or image), so it is text in boxes, not a picture: "${caption(figure)}"`);
		}
	}
	const drawings = drawingsIn(document.body);
	const htmlDrawn = [...document.querySelectorAll("figure, section, article, main, div")].some((el) => el.getBoundingClientRect().width >= 200 && htmlGraphic(el));
	if (!drawings.length && !htmlDrawn && !document.querySelector("table, pre, meter, progress, .pv-kpis, .pv-bar-row")) issues.push("page has no drawing (SVG, canvas or image): nothing is explained by a picture");

	// Drawn areas that show nothing: an SVG without visible marks, or a 2D canvas with no painted pixel.
	for (const d of drawings) {
		const r = d.getBoundingClientRect();
		if (d instanceof SVGSVGElement && ![...d.querySelectorAll("path, line, polyline, polygon, rect, circle, ellipse, text, image, foreignObject")].some(shown)) issues.push(`a ${Math.round(r.width)}×${Math.round(r.height)} diagram is empty`);
		if (d instanceof HTMLCanvasElement && d.width && d.height) {
			let context: CanvasRenderingContext2D | null = null;
			try { context = d.getContext("2d", { willReadFrequently: true }); } catch {}
			if (context) {
				const data = context.getImageData(0, 0, d.width, d.height).data;
				let painted = false;
				for (let i = 3; i < data.length && !painted; i += 4 * 97) painted = data[i] > 0;
				if (!painted) issues.push(`a ${Math.round(r.width)}×${Math.round(r.height)} canvas is blank; its script probably failed`);
			}
		}
	}
	// Large empty boxes: a container sized for content that never arrived.
	for (const el of document.body.querySelectorAll("main, section, article, figure, div")) {
		const r = el.getBoundingClientRect();
		if (r.width < 300 || r.height < 150 || !shown(el) || el.closest("svg")) continue;
		if ((el as HTMLElement).innerText.trim() || el.textContent?.trim() || drawingsIn(el).length || el.querySelector("input, select, button, textarea")) continue;
		if (getComputedStyle(el).backgroundImage !== "none") continue;
		issues.push(`a ${Math.round(r.width)}×${Math.round(r.height)} area is empty${el.id ? ` (#${el.id})` : ""}; its content may have failed to render`);
		break;
	}

	// Prose: visible words outside drawings, tables, captions, code and page chrome, grouped by section heading.
	const headings = [...document.querySelectorAll("h2")].filter(shown);
	const sections = new Map<string, number>();
	let prose = 0;
	let pictured = 0;
	const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
	for (let node = walker.nextNode(); node; node = walker.nextNode()) {
		const parent = node.parentElement;
		if (!parent || !node.textContent?.trim() || !shown(parent) || parent.closest("script, style, noscript")) continue;
		const count = words(node.textContent);
		const mark = parent.closest("div, span, li, td, output, mark");
		if (parent.closest("svg, canvas, table, figcaption, .mermaid, [data-pv-graph], pre") || (mark && painted(mark) && words((mark as HTMLElement).innerText) <= 3 && words(mark.textContent ?? "") <= 3)) {
			pictured += count;
			continue;
		}
		if (parent.closest("header.pv, nav, .pv-sources, h1, h2, h3, button, select, option, label, summary, code, kbd")) continue;
		prose += count;
		let heading = "opening";
		for (const h of headings) if (h.compareDocumentPosition(node) & Node.DOCUMENT_POSITION_FOLLOWING) heading = (h.textContent ?? "").trim().slice(0, 50);
		sections.set(heading, (sections.get(heading) ?? 0) + count);
	}
	for (const [heading, count] of sections) {
		if (count > 150) issues.push(`section "${heading}" has ${count} words of prose outside its pictures; draw the mechanism it describes, cut repetition, or move optional detail into a closed <details>`);
	}
	if (prose > 250 && prose > (prose + pictured) * .6) issues.push(`page is text-heavy: ${prose} of ${prose + pictured} words are prose outside pictures`);
	return issues;
}

/**
 * Runs inside the browser. The skill's figures-only check as a picture: hide
 * every paragraph, list and card outside the figures, and replace figures
 * that hold only text with a marker. Headings stay, so the reader knows the question.
 */
function hideProse() {
	const KEEP = "figure, svg, canvas, img, video, iframe, table, .mermaid, [data-pv-graph], h1, h2, h3, header.pv, style, script";
	const DRAWING = "svg, canvas, img, video, iframe, table, .mermaid, [data-pv-graph]";
	const painted = (el: Element) => {
		const style = getComputedStyle(el);
		return (style.backgroundColor !== "rgba(0, 0, 0, 0)" && style.backgroundColor !== "transparent") || parseFloat(style.borderTopWidth) + parseFloat(style.borderLeftWidth) > 0 || style.backgroundImage !== "none";
	};
	const htmlGraphic = (el: Element) => [...el.querySelectorAll("div, span, li, i, b, em, mark, output, td")].filter((item) => {
		const r = item.getBoundingClientRect();
		return r.width >= 4 && r.height >= 4 && painted(item) && (item as HTMLElement).innerText.trim().split(/\s+/).filter(Boolean).length <= 3;
	}).length >= 8;
	for (const figure of document.querySelectorAll("figure")) {
		if (figure.querySelector(`${DRAWING}, pre, ul ul, ol ol, ul ol, ol ul`) || htmlGraphic(figure)) continue;
		const marker = document.createElement("p");
		marker.textContent = `Text-only figure hidden: "${(figure.querySelector("figcaption")?.textContent ?? "").trim().slice(0, 80)}"`;
		marker.setAttribute("style", "border:1px dashed var(--red);color:var(--red);padding:10px 14px;margin:0");
		figure.replaceChildren(marker);
	}
	const kept = (el: Element) => el.matches(KEEP) || Boolean(el.parentElement?.closest(KEEP));
	for (const el of [...document.body.querySelectorAll("*")]) {
		if (kept(el)) continue;
		if (el.querySelector(KEEP)) {
			// A container of kept content: hide only its own loose text.
			for (const child of [...el.childNodes]) {
				if (child.nodeType === Node.TEXT_NODE && child.textContent?.trim()) {
					const span = document.createElement("span");
					span.style.display = "none";
					child.replaceWith(span);
					span.append(child);
				}
			}
			continue;
		}
		(el as HTMLElement).style.setProperty("display", "none", "important");
	}
	window.scrollTo(0, 0);
	return document.documentElement.scrollHeight;
}

/** Does not certify correctness or exercise arbitrary controls. Callers must inspect images and interactions. */
export async function checkVisual(file: string, signal?: AbortSignal): Promise<VisualCheck> {
	if (process.env.PI_VISUAL_CHECK === "0") return { status: "skipped", issues: [], notes: [], screenshots: [], reason: "PI_VISUAL_CHECK=0", skipKind: "disabled" };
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
	const notes: string[] = [];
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
	const deadline = setTimeout(abort, 45_000);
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
		const send = (method: string, params: object = {}, sessionId = session, timeoutMs = 8000): Promise<any> => new Promise((resolve, reject) => {
			if (child?.exitCode !== null || child?.signalCode || signal?.aborted) return reject(new Error("browser is no longer running"));
			const id = ++sequence;
			const timer = setTimeout(() => { pending.delete(id); reject(new Error(`${method} timed out`)); }, timeoutMs);
			pending.set(id, { resolve, reject, timer });
			input.write(`${JSON.stringify({ id, method, params, ...(sessionId ? { sessionId } : {}) })}\0`);
		});
		// The first command also waits for Chrome to start, which can take well over 8s on a cold CI runner.
		const target = await send("Target.createTarget", { url: "about:blank" }, undefined, 30_000);
		session = (await send("Target.attachToTarget", { targetId: target.targetId, flatten: true })).sessionId;
		await send("Page.enable");
		await send("Runtime.enable");
		await send("Log.enable");
		await send("Emulation.setEmulatedMedia", { features: [{ name: "prefers-reduced-motion", value: "reduce" }] });
		const evaluate = async (fn: Function) => {
			const result = await send("Runtime.evaluate", { expression: `(${fn.toString()})()`, returnByValue: true });
			if (result.exceptionDetails) throw new Error(result.exceptionDetails.exception?.description ?? result.exceptionDetails.text);
			return result.result.value;
		};
		const capture = async (name: string, clip?: object) => {
			const shot = await send("Page.captureScreenshot", { format: "png", captureBeyondViewport: Boolean(clip), ...(clip ? { clip } : {}) });
			const path = join(artifacts!, `${name}.png`);
			writeFileSync(path, Buffer.from(shot.data, "base64"));
			screenshots.push(path);
		};
		// Phone width first, so the page is left at desktop width for the figures-only capture.
		for (const width of [390, 1280]) {
			errors.clear();
			await send("Emulation.setDeviceMetricsOverride", { width, height: 900, deviceScaleFactor: 1, mobile: false });
			const navigation = await send("Page.navigate", { url: pathToFileURL(file).href });
			if (navigation.errorText) throw new Error(navigation.errorText);
			// Libraries and fonts get a bounded wait. A pending diagram still becomes a reported issue.
			const ready = await send("Runtime.evaluate", {
				expression: `(async () => {
					const until = Date.now() + 8000;
					while (Date.now() < until) {
						const diagrams = [...document.querySelectorAll('.mermaid')];
						const graphs = document.querySelector('[data-pv-graph="pending"]');
						if (document.readyState === 'complete' && !graphs && diagrams.every(el => el.querySelector('svg'))) break;
						await new Promise(resolve => setTimeout(resolve, 100));
					}
					await Promise.race([document.fonts.ready, new Promise(resolve => setTimeout(resolve, 1000))]);
					await new Promise(resolve => setTimeout(resolve, 250));
				})()`,
				awaitPromise: true,
			});
			if (ready.exceptionDetails) throw new Error(ready.exceptionDetails.text);
			const found: string[] = [...(await evaluate(inspectPage)), ...[...errors]];
			if (width === 390) {
				notes.push(...found);
				continue;
			}
			found.push(...(await evaluate(inspectGeometry)), ...(await evaluate(inspectContent)));
			issues.push(...found);
			await capture("1280-first-screen");
			const height = Math.min(await evaluate(hideProse), 4 * 1400);
			for (let y = 0, part = 1; y < height; y += 1400, part++) {
				await capture(`1280-figures-only-${part}`, { x: 0, y, width: 1280, height: Math.min(1400, height - y), scale: 1 });
			}
		}
		// Await process close before removing its disposable profile.
		child.kill("SIGKILL");
		await closed;
		return { status: "checked", issues: [...new Set(issues)].slice(0, 40), notes: [...new Set(notes)].slice(0, 20), screenshots };
	} catch (error) {
		return { status: "skipped", issues, notes, screenshots, reason: (error as Error).message, skipKind: signal?.aborted ? "cancelled" : skipKind };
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
	if (check.status === "skipped") return `Visual check skipped: ${check.reason}. Do not claim browser verification.`;
	const lines = [check.issues.length ? `Visual check found ${check.issues.length} issue(s) at 1280px; fix them before delivery:` : "Visual check: no detected layout, drawing or content issues at 1280px (not a correctness or accessibility audit)."];
	lines.push(...check.issues.slice(0, 15).map((issue) => `- ${issue}`));
	if (check.issues.length > 15) lines.push("- More issues are in details.visualCheck.");
	if (check.notes.length) lines.push(`Phone width (390px), lower priority: ${check.notes.slice(0, 4).join("; ")}${check.notes.length > 4 ? "; ..." : ""}`);
	if (check.screenshots.length) {
		lines.push("Screenshots: the first screen at 1280px, then the whole page with its prose hidden (figures only). Look at the figures-only images: do they alone answer the question? If they show text-only markers, bare boxes or nothing for a central mechanism, redraw before delivery.");
	}
	return lines.join("\n");
}
