/**
 * The functions the browser check runs inside the page. Each is self-contained
 * (its source is sent through CDP) and returns findings as tuples:
 *
 *   [rank, group, item, advice?]
 *
 * rank orders the report (0 runtime, 1 failed rendering, 2 legibility, 3 drawing,
 * 4 content and structure); findings with the same group are folded into one line.
 */

export type Finding = [rank: number, group: string, item: string, advice?: string];

/** Layout and labelling: overflow, SVG label size and bounds, names and captions. */
export function inspectPage() {
	const found: any[] = [];
	const width = innerWidth;
	const kind = document.querySelector('meta[name="pv-kind"]')?.getAttribute("content") ?? "explainer";
	const visible = (el: Element) => {
		const style = getComputedStyle(el);
		const rect = el.getBoundingClientRect();
		if (style.display === "none" || style.visibility === "hidden" || !rect.width || !rect.height || el.closest('[aria-hidden="true"]')) return false;
		if ((el as any).checkVisibility && !(el as any).checkVisibility()) return false;
		let opacity = 1;
		for (let parent: Element | null = el; parent; parent = parent.parentElement) opacity *= Number(getComputedStyle(parent).opacity);
		return opacity > .01;
	};
	const name = (el: Element) => (el.textContent ?? "").trim().replace(/\s+/g, " ").slice(0, 60);
	const tagOf = (el: Element) => `<${el.tagName.toLowerCase()}${el.id ? `#${el.id}` : el.classList.length ? `.${[...el.classList].slice(0, 2).join(".")}` : ""}>`;

	// Horizontal overflow: name the element that sticks out, not just the fact.
	const scrolled = (el: Element) => {
		for (let at = el.parentElement; at && at !== document.body; at = at.parentElement) {
			const overflow = getComputedStyle(at).overflowX;
			if (overflow === "auto" || overflow === "scroll" || overflow === "hidden" || overflow === "clip") return true;
		}
		return false;
	};
	let widest: Element | undefined;
	let reach = width + 2;
	for (const el of document.body.querySelectorAll("*")) {
		if ((el.closest("svg") && el.tagName.toLowerCase() !== "svg") || el.closest("#pv-pins")) continue;
		const rect = el.getBoundingClientRect();
		if (rect.right <= reach || !rect.width || !rect.height) continue;
		const style = getComputedStyle(el);
		if (style.position === "fixed" || style.display === "none" || style.visibility === "hidden" || scrolled(el)) continue;
		widest = el;
		reach = rect.right;
	}
	if (widest) {
		const rect = widest.getBoundingClientRect();
		found.push([2, "page overflows horizontally", `${tagOf(widest)} is ${Math.round(rect.width)}px wide and ends ${Math.round(reach - width)}px past the ${width}px window${name(widest) ? ` ("${name(widest).slice(0, 40)}")` : ""}`, "put wide content in a .pv-scroll region or let it wrap"]);
	}

	for (const el of document.querySelectorAll(".mermaid")) {
		// A block showing the drawing saved at publish time (see runtime.js) is drawn, by its stand-in.
		const standIn = (el as HTMLElement).dataset.pvBaked && el.nextElementSibling?.matches(".pv-mermaid-saved") && el.nextElementSibling.querySelector("svg");
		if (!el.querySelector("svg") && !standIn) found.push([1, "Mermaid did not render", `"${name(el).slice(0, 50)}"`, "check the import in references/libraries.md and the diagram syntax"]);
	}
	for (const el of document.querySelectorAll('[data-pv-graph="pending"], [data-pv-chart="pending"]')) {
		found.push([1, "a pv drawing never finished", `${tagOf(el)}`, "its layout library did not load or its promise never settled"]);
	}
	let index = 0;
	for (const svg of document.querySelectorAll("svg")) {
		if (svg.parentElement?.closest("svg")) continue;
		if (!visible(svg) || svg.closest("[aria-hidden=true]")) continue;
		index++;
		const bounds = svg.getBoundingClientRect();
		const labels = [...svg.querySelectorAll("text")].filter(visible);
		if (kind !== "mock" && labels.length && !svg.hasAttribute("aria-label") && !svg.hasAttribute("aria-labelledby") && !svg.querySelector("title")) {
			found.push([4, "diagram needs an accessible name (aria-label or <title>)", `SVG ${index}${svg.id ? ` #${svg.id}` : ""}, whose first label is "${name(labels[0]).slice(0, 30)}"`]);
		}
		for (const label of labels) {
			const rect = label.getBoundingClientRect();
			const matrix = (label as SVGGraphicsElement).getScreenCTM();
			const style = getComputedStyle(label);
			const pixels = parseFloat(style.fontSize) * (matrix ? Math.hypot(matrix.a, matrix.b) : 1);
			if (pixels < 11.95) found.push([2, "label below 12px", `"${name(label)}" (${pixels.toFixed(1)}px)`, "enlarge the labels or give the SVG a larger --pv-min-width; do not shrink to fit"]);
			if (rect.left < bounds.left - 2 || rect.right > bounds.right + 2 || rect.top < bounds.top - 2 || rect.bottom > bounds.bottom + 2) {
				found.push([2, "label outside diagram", `"${name(label)}"`, "widen the viewBox or move the label"]);
			}
			const node = label.closest("g[data-pv-node]");
			const shape = node?.querySelector("rect, ellipse");
			if (shape) {
				const box = shape.getBoundingClientRect();
				if (rect.left < box.left || rect.right > box.right || rect.top < box.top || rect.bottom > box.bottom) found.push([2, "label outside node", `"${name(label)}"`, "widen the box or wrap the label with <tspan>"]);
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
				if (x > 2 && y > Math.min(a.height, b.height) * .4) found.push([2, "labels overlap", `"${name(labels[i])}" / "${name(labels[j])}"`]);
			}
		}
	}
	// Two ticks of one value axis with the same text: the format shows fewer decimals than the step between them.
	for (const chart of document.querySelectorAll("svg.pv-chart")) {
		const texts = [...chart.querySelectorAll('[data-pv-axis="value"]')].map((tick) => (tick.textContent ?? "").trim());
		const twice = [...new Set(texts.filter((text, i) => texts.indexOf(text) !== i))];
		if (twice.length) found.push([2, "axis ticks repeat", `${texts.length} ticks read ${texts.map((text) => `"${text}"`).join(", ")} on the chart "${(chart.getAttribute("aria-label") ?? "").slice(0, 40)}"`, "the y format rounds away the difference between ticks: return more decimals from y.format, or scale the values and say so in y.unit (ms instead of s)"]);
	}
	// Mermaid uses HTML labels unless htmlLabels:false. Surface clipping there too.
	for (const label of document.querySelectorAll(".mermaid foreignObject")) {
		const content = label.firstElementChild;
		if (content && (content.scrollWidth > label.getBoundingClientRect().width + 2 || content.scrollHeight > label.getBoundingClientRect().height + 2)) found.push([2, "Mermaid HTML label is clipped", `"${name(content)}"`, "set htmlLabels:false"]);
	}
	if (kind !== "mock") {
		let n = 0;
		for (const figure of document.querySelectorAll("figure.pv-figure")) {
			n++;
			if (!figure.querySelector("figcaption")) found.push([4, "figure needs a claim in its caption (<figcaption>)", `figure ${n}${figure.id ? ` #${figure.id}` : ""}${name(figure) ? `, which starts "${name(figure).slice(0, 30)}"` : ""}`]);
		}
	}
	// A wide figure inside a scroll region: reported by the caller only at the small-laptop width.
	for (const region of document.querySelectorAll(".pv-scroll, pre")) {
		if (!visible(region) || region.scrollWidth <= region.clientWidth + 2) continue;
		const figure = region.closest("figure");
		const what = region.tagName === "PRE" ? `code block "${name(region).slice(0, 30)}"` : `figure "${(figure?.querySelector("figcaption")?.textContent ?? region.getAttribute("aria-label") ?? "").trim().slice(0, 40)}"`;
		found.push([5, "scrolls sideways", `${what} needs ${region.scrollWidth}px and has ${region.clientWidth}px`]);
	}
	const own = document.querySelector("main h1");
	if (own && document.querySelector("header.pv h1")) found.push([4, "the body has its own <h1>", `"${name(own)}"`, "the shell already prints the title as the page's h1; remove it or make it an h2"]);
	return found.slice(0, 400);
}

/** Legibility: text contrast against what is painted behind it, text cut off by its box, and HTML labels drawn over each other. */
export function inspectLegibility() {
	const found: any[] = [];
	const probe = document.createElement("canvas").getContext("2d", { willReadFrequently: true })!;
	const cache = new Map<string, number[] | null>();
	/** Any CSS colour as [r, g, b, a], through a canvas so color-mix(), named colours and hex all work. */
	const rgba = (value: string): number[] | null => {
		if (!value || value === "none") return null;
		if (cache.has(value)) return cache.get(value)!;
		let out: number[] | null = null;
		const direct = /^rgba?\(\s*([\d.]+)[,\s]+([\d.]+)[,\s]+([\d.]+)(?:\s*[,/]\s*([\d.]+%?))?\s*\)$/.exec(value);
		if (direct) out = [Number(direct[1]), Number(direct[2]), Number(direct[3]), direct[4] === undefined ? 1 : direct[4].endsWith("%") ? parseFloat(direct[4]) / 100 : Number(direct[4])];
		else if (!/^url\(/.test(value)) {
			probe.clearRect(0, 0, 1, 1);
			probe.fillStyle = "#000";
			probe.fillStyle = value;
			probe.fillRect(0, 0, 1, 1);
			const d = probe.getImageData(0, 0, 1, 1).data;
			out = [d[0], d[1], d[2], d[3] / 255];
		}
		cache.set(value, out);
		return out;
	};
	const over = (top: number[], under: number[]) => [0, 1, 2].map((i) => top[i] * top[3] + under[i] * (1 - top[3])).concat(1);
	const luminance = (c: number[]) => {
		const [r, g, b] = c.slice(0, 3).map((v) => { const s = v / 255; return s <= 0.04045 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4; });
		return 0.2126 * r + 0.7152 * g + 0.0722 * b;
	};
	const ratio = (a: number[], b: number[]) => { const [x, y] = [luminance(a), luminance(b)].sort((p, q) => q - p); return (x + 0.05) / (y + 0.05); };
	const canvasColour = () => (getComputedStyle(document.documentElement).colorScheme.includes("dark") ? [18, 18, 18, 1] : [255, 255, 255, 1]);
	/** The colour painted behind an HTML element, or null when an image or gradient makes it unknowable. */
	const backdrop = (el: Element | null): number[] | null => {
		const layers: number[][] = [];
		for (let at = el; at; at = at.parentElement) {
			const style = getComputedStyle(at);
			if (style.backgroundImage !== "none") return null;
			const colour = rgba(style.backgroundColor);
			if (colour && colour[3] > 0) {
				layers.push(colour);
				if (colour[3] >= 1) break;
			}
		}
		let base = layers.length && layers[layers.length - 1][3] >= 1 ? layers.pop()! : canvasColour();
		for (let i = layers.length - 1; i >= 0; i--) base = over(layers[i], base);
		return base;
	};
	const opacityOf = (el: Element) => {
		let opacity = 1;
		for (let at: Element | null = el; at; at = at.parentElement) opacity *= Number(getComputedStyle(at).opacity);
		return opacity;
	};
	const shown = (el: Element) => {
		const rect = el.getBoundingClientRect();
		if (!rect.width || !rect.height || el.closest('[aria-hidden="true"], .pv-sr')) return false;
		return !(el as any).checkVisibility || (el as any).checkVisibility({ checkOpacity: false, checkVisibilityCSS: true });
	};
	const said = (text: string) => text.trim().replace(/\s+/g, " ").slice(0, 44);
	const judge = (text: string, colour: number[] | null, behind: number[] | null, opacity: number, px: number, bold: boolean) => {
		if (!colour || !behind || opacity < .3) return;
		const ink = over([colour[0], colour[1], colour[2], colour[3] * opacity], behind);
		const got = ratio(ink, behind);
		const need = px >= 24 || (px >= 18.66 && bold) ? 3 : 4.5;
		if (got < need - 0.05) found.push([2, "low contrast text", `"${said(text)}" (${got.toFixed(1)}:1, needs ${need}:1)`, "use --fg, --strong or --soft for text (--muted and --line are decoration), and keep text off same-coloured fills"]);
	};

	// HTML text.
	const seen = new Set<Element>();
	const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
	let budget = 1500;
	for (let node = walker.nextNode(); node && budget > 0; node = walker.nextNode()) {
		const el = node.parentElement;
		if (!el || seen.has(el) || !(node.textContent ?? "").trim()) continue;
		if (el.closest("svg, script, style, noscript, select, option, [disabled], canvas, #pv-pins")) continue;
		seen.add(el);
		budget--;
		if (!shown(el)) continue;
		const style = getComputedStyle(el);
		if (style.visibility === "hidden") continue;
		judge(node.textContent ?? "", rgba(style.color), backdrop(el), opacityOf(el), parseFloat(style.fontSize), Number(style.fontWeight) >= 700);
	}

	// SVG text: against the topmost filled shape under the label, else whatever is behind the SVG.
	for (const svg of document.querySelectorAll("svg")) {
		if (svg.parentElement?.closest("svg") || !shown(svg)) continue;
		const shapes = ([...svg.querySelectorAll("rect, circle, ellipse, polygon, path")] as SVGGraphicsElement[]).filter((shape) => {
			if (shape.closest("defs, marker, clipPath, mask, pattern, symbol")) return false;
			const style = getComputedStyle(shape);
			if (style.display === "none" || style.visibility === "hidden") return false;
			if (shape.tagName === "path" && !/z\s*$/i.test(shape.getAttribute("d") ?? "")) return false;
			const fill = rgba(style.fill);
			return Boolean(fill) && fill![3] * Number(style.fillOpacity) * opacityOf(shape) > .5;
		}).map((shape) => ({ shape, rect: shape.getBoundingClientRect() }));
		const behindSvg = backdrop(svg);
		for (const label of ([...svg.querySelectorAll("text")] as SVGTextElement[]).slice(0, 400)) {
			if (!(label.textContent ?? "").trim() || !shown(label)) continue;
			const style = getComputedStyle(label);
			if (style.visibility === "hidden" || style.display === "none") continue;
			// The glyphs take the fill of the <tspan> that holds them when there is one (Mermaid colours those, not the <text>).
			const inked = ([...label.querySelectorAll("tspan")] as SVGElement[]).find((span) => (span.textContent ?? "").trim() && !span.querySelector("tspan"));
			const inkStyle = inked ? getComputedStyle(inked) : style;
			const colour = rgba(inkStyle.fill);
			if (!colour) continue;
			const rect = label.getBoundingClientRect();
			const cx = (rect.left + rect.right) / 2;
			const cy = (rect.top + rect.bottom) / 2;
			let behind = behindSvg;
			for (const { shape, rect: box } of shapes) {
				if (cx < box.left || cx > box.right || cy < box.top || cy > box.bottom) continue;
				if (!(shape.compareDocumentPosition(label) & Node.DOCUMENT_POSITION_FOLLOWING)) continue;
				const fill = rgba(getComputedStyle(shape).fill)!;
				const alpha = fill[3] * Number(getComputedStyle(shape).fillOpacity) * opacityOf(shape);
				behind = behind ? over([fill[0], fill[1], fill[2], Math.min(1, alpha)], behind) : null;
			}
			const matrix = label.getScreenCTM();
			const px = parseFloat(style.fontSize) * (matrix ? Math.hypot(matrix.a, matrix.b) : 1);
			judge(label.textContent ?? "", [colour[0], colour[1], colour[2], colour[3] * Number(inkStyle.fillOpacity)], behind, opacityOf(label), px, Number(style.fontWeight) >= 700);
		}
	}

	// Text cut off by its own box.
	let clipped = 0;
	for (const el of document.body.querySelectorAll("*")) {
		if (clipped >= 12) break;
		if (el.closest("svg, #pv-pins") || !(el instanceof HTMLElement) || el === document.body) continue;
		const style = getComputedStyle(el);
		const cutsX = style.overflowX === "hidden" || style.overflowX === "clip";
		const cutsY = style.overflowY === "hidden" || style.overflowY === "clip";
		if ((!cutsX && !cutsY) || el.clientWidth < 8 || el.clientHeight < 8 || !shown(el) || !el.innerText.trim()) continue;
		if (el.tagName === "MAIN" && document.documentElement.dataset.pvKind === "deck") continue;
		const wide = cutsX && el.scrollWidth > el.clientWidth + 1;
		const tall = cutsY && el.scrollHeight > el.clientHeight + 1;
		if (!wide && !tall) continue;
		clipped++;
		found.push([2, "text is cut off by its box", `"${said(el.innerText)}" (needs ${wide ? `${el.scrollWidth}px width, has ${el.clientWidth}px` : `${el.scrollHeight}px height, has ${el.clientHeight}px`})`, "let the box grow or the text wrap; overflow:hidden hides the end of the sentence"]);
	}

	// HTML labels drawn over each other. Each run of text is clipped to the scroll regions that contain it first.
	const runs: { el: Element; rect: DOMRect; text: string }[] = [];
	const clipTo = (rect: DOMRect, el: Element): DOMRect | null => {
		let { left, top, right, bottom } = rect;
		for (let at = el.parentElement; at; at = at.parentElement) {
			const style = getComputedStyle(at);
			if (style.overflowX === "visible" && style.overflowY === "visible") continue;
			const box = at.getBoundingClientRect();
			left = Math.max(left, box.left); right = Math.min(right, box.right);
			top = Math.max(top, box.top); bottom = Math.min(bottom, box.bottom);
		}
		return right - left > 2 && bottom - top > 2 ? new DOMRect(left, top, right - left, bottom - top) : null;
	};
	const range = document.createRange();
	const texts = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
	for (let node = texts.nextNode(); node && runs.length < 600; node = texts.nextNode()) {
		const el = node.parentElement;
		const text = (node.textContent ?? "").trim();
		if (!el || !text || el.closest("svg, script, style, noscript, select, option, .pv-sr, #pv-pins, .pv-deck-count") || !shown(el)) continue;
		let fixed = false;
		for (let at: Element | null = el; at; at = at.parentElement) if (getComputedStyle(at).position === "fixed") fixed = true;
		if (fixed || getComputedStyle(el).visibility === "hidden" || opacityOf(el) < .3) continue;
		range.selectNodeContents(node);
		for (const rect of range.getClientRects()) {
			const cut = clipTo(rect, el);
			if (cut) runs.push({ el, rect: cut, text });
		}
	}
	const pairs = new Set<string>();
	for (let i = 0; i < runs.length && pairs.size < 8; i++) {
		for (let j = i + 1; j < runs.length; j++) {
			const a = runs[i];
			const b = runs[j];
			if (a.el === b.el || a.el.contains(b.el) || b.el.contains(a.el)) continue;
			const x = Math.min(a.rect.right, b.rect.right) - Math.max(a.rect.left, b.rect.left);
			const y = Math.min(a.rect.bottom, b.rect.bottom) - Math.max(a.rect.top, b.rect.top);
			if (x < 6 || y < Math.min(a.rect.height, b.rect.height) * .45) continue;
			const key = `${said(a.text)}|${said(b.text)}`;
			if (pairs.has(key)) continue;
			pairs.add(key);
			found.push([2, "text overlaps text", `"${said(a.text)}" / "${said(b.text)}"`, "move one of them; positioned labels need their own space"]);
		}
	}
	return found;
}

/**
 * Drawing defects that rendering alone does not reveal: text sitting on a line or
 * a box border, and lines that pass through a box they do not start or end at
 * (which reads as a relationship that does not exist).
 */
export function inspectGeometry() {
	const found: any[] = [];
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
	const decorative = (el: Element) => decor.has(getComputedStyle(el).stroke) || el.matches(".pv-chart-grid, .pv-chart-axis");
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
			// A sequence diagram's message text always crosses the lifelines between its two participants.
			const sequence = label.matches(".messageText, .loopText, .labelText, .noteText, .sequenceNumber");
			let lines = 0;
			let borders = 0;
			for (const [shape, pts] of points) {
				if (own?.contains(shape) || decorative(shape)) continue;
				if (sequence && shape.matches('[class*="actor-line"], .actor-line, .messageLine0, .messageLine1')) continue;
				if (!pts.some((p) => inside(p, box, 1))) continue;
				if (isLine(shape)) lines++;
				else borders++;
			}
			if (borders || lines > (halo ? 1 : 0)) found.push([3, `text sits on ${borders ? "a box border or outline" : "a line"}`, `"${name(label)}"`, label.matches(".pv-group-label") ? "pv.graph placed this zone title; shorten the group label" : label.closest("svg.pv-graph") ? "pv.graph placed this label: shorten the edge label, set direction (\"down\" or \"right\"), give the two nodes different ranks, or split the graph in two" : "move the label clear of the line, or give it a halo (class pv-edge-label)"]);
		}
		// Lines through boxes. Boxes are stroked and filled shapes that do not contain other boxes (so zones and lanes are skipped).
		const area = bounds.width * bounds.height;
		// Node dots in force graphs often have no outline, so filled circles count; rectangles need an outline (filled-only ones are bars or label backgrounds).
		const candidates = shapes.filter((shape) => (/^(circle|ellipse)$/.test(shape.tagName) ? filled(shape) : /^(rect|polygon)$/.test(shape.tagName) && filled(shape) && stroked(shape)) && !shape.closest(".edgeLabel, .labelBkg, .cluster, .pv-chart")
			// Mermaid sequence furniture: a note sits over the lifelines it is about, and an activation bar is on its lifeline.
			&& !shape.matches('.note, [class*="activation"], .loopLine, .labelBox'))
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
				if (said) found.push([3, "a line passes through a box it does not connect to", `"${said}"`, "route the line around the box"]);
			}
		}
	}
	// What pv.graph measured about its own layout (see graph.js quality()).
	for (const host of document.querySelectorAll("[data-pv-graph-issues]")) {
		let list: string[] = [];
		try { list = JSON.parse((host as HTMLElement).dataset.pvGraphIssues ?? "[]"); } catch {}
		for (const text of list) found.push([3, "pv.graph layout", text, /px wide/.test(text)
			? "set direction: \"down\", shorten labels, put fewer nodes on one rank (rank: n), or split the graph into two figures"
			: /no clear place for the label/.test(text)
				? "pv.graph already laid this out with room reserved for every label and still found none: there are too many labelled lines between these boxes. Say some of the labels in the caption instead, or split the graph into two figures"
				: "list sources first in nodes, set direction, set rank on the nodes involved, or split the graph; see references/graph.md"]);
	}
	return found.slice(0, 200);
}

/**
 * Rendering that failed, and (for explainers only) whether the page is a visual
 * explanation at all: figures that are only text in boxes, pages without a
 * drawing, prose-heavy sections.
 */
export function inspectContent() {
	const found: any[] = [];
	const kind = document.querySelector('meta[name="pv-kind"]')?.getAttribute("content") ?? "explainer";
	const explainer = kind === "explainer";
	if (kind === "deck" && !document.querySelector("main .pv-slide")) {
		found.push([1, "a deck has no slides", "nothing in the body has class pv-slide, so it is one long page: no slide per screen, no arrow keys", 'wrap each slide in <section class="pv-slide">…</section> (references/deck.md), or use kind: "document"']);
	}
	const shown = (el: Element) => {
		const style = getComputedStyle(el);
		const rect = el.getBoundingClientRect();
		if (style.display === "none" || style.visibility === "hidden" || rect.width <= 0 || rect.height <= 0 || el.closest('[aria-hidden="true"]')) return false;
		// Content inside a closed <details> keeps its size but is not rendered.
		return !(el as any).checkVisibility || (el as any).checkVisibility();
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
		found.push([1, "Mermaid could not parse a diagram", `${said || "syntax error"}`, "a bare ; or # in a label is the usual cause"]);
	}
	for (const error of document.querySelectorAll(".pv-graph-error")) found.push([1, "a pv drawing failed", (error.textContent ?? "").trim().slice(0, 200)]);
	const drawings = drawingsIn(document.body);
	if (explainer) {
		for (const figure of [...document.querySelectorAll("figure")].filter(shown)) {
			if (!drawingsIn(figure).length && !figure.querySelector("table, .mermaid, [data-pv-graph], [data-pv-chart]") && !specimen(figure) && !htmlGraphic(figure)) {
				found.push([4, "figure has no drawing (no SVG, canvas or image), so it is text in boxes, not a picture", `"${caption(figure)}"`]);
			}
		}
		const htmlDrawn = [...document.querySelectorAll("figure, section, article, main, div")].some((el) => el.getBoundingClientRect().width >= 200 && htmlGraphic(el));
		if (!drawings.length && !htmlDrawn && !document.querySelector("table, pre, meter, progress, .pv-kpis, .pv-bar-row")) {
			found.push([4, "page has no drawing (SVG, canvas or image)", "nothing is explained by a picture", 'if this page is a report, a tool, slides or a mock rather than a visual explanation, publish it with that kind (kind: "document", "app", "deck", "mock")']);
		}
	}

	// Drawn areas that show nothing: an SVG without visible marks, or a 2D canvas with no painted pixel.
	for (const d of drawings) {
		const r = d.getBoundingClientRect();
		if (d instanceof SVGSVGElement && ![...d.querySelectorAll("path, line, polyline, polygon, rect, circle, ellipse, text, image, foreignObject")].some(shown)) found.push([1, "a diagram is empty", `${Math.round(r.width)}×${Math.round(r.height)}px SVG${d.id ? ` #${d.id}` : ""}`]);
		if (d instanceof HTMLCanvasElement && d.width && d.height) {
			let context: CanvasRenderingContext2D | null = null;
			try { context = d.getContext("2d", { willReadFrequently: true }); } catch {}
			if (context) {
				const data = context.getImageData(0, 0, d.width, d.height).data;
				let inked = false;
				for (let i = 3; i < data.length && !inked; i += 4 * 97) inked = data[i] > 0;
				if (!inked) found.push([1, "a canvas is blank", `${Math.round(r.width)}×${Math.round(r.height)}px${d.id ? ` #${d.id}` : ""}`, "its script probably failed or its library did not load"]);
			}
		}
	}
	// Large empty boxes: a container sized for content that never arrived.
	if (kind !== "mock") {
		for (const el of document.body.querySelectorAll("main, section, article, figure, div")) {
			const r = el.getBoundingClientRect();
			if (r.width < 300 || r.height < 150 || !shown(el) || el.closest("svg")) continue;
			if ((el as HTMLElement).innerText.trim() || el.textContent?.trim() || drawingsIn(el).length || el.querySelector("input, select, button, textarea")) continue;
			if (getComputedStyle(el).backgroundImage !== "none") continue;
			found.push([1, "an area is empty", `${Math.round(r.width)}×${Math.round(r.height)}px <${el.tagName.toLowerCase()}${el.id ? `#${el.id}` : ""}>`, "its content may have failed to render"]);
			break;
		}
	}
	if (!explainer) return found;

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
		if (parent.closest("svg, canvas, table, figcaption, .mermaid, [data-pv-graph], [data-pv-chart], pre") || (mark && painted(mark) && words((mark as HTMLElement).innerText) <= 3 && words(mark.textContent ?? "") <= 3)) {
			pictured += count;
			continue;
		}
		if (parent.closest("header.pv, nav, .pv-sources, .pv-top, h1, h2, h3, button, select, option, label, summary, code, kbd")) continue;
		prose += count;
		let heading = "opening";
		for (const h of headings) if (h.compareDocumentPosition(node) & Node.DOCUMENT_POSITION_FOLLOWING) heading = (h.textContent ?? "").trim().slice(0, 50);
		sections.set(heading, (sections.get(heading) ?? 0) + count);
	}
	for (const [heading, count] of sections) {
		if (count > 150) found.push([4, "section has more than 150 words of prose outside its pictures", `"${heading}" (${count} words)`, 'draw the mechanism the words describe or cut repetition; a report that is meant to be read belongs in kind: "document"']);
	}
	if (prose > 250 && prose > (prose + pictured) * .6) found.push([4, "page is text-heavy", `${prose} of ${prose + pictured} words are prose outside pictures`]);
	return found;
}

/**
 * The skill's figures-only check as a picture: hide every paragraph, list and
 * card outside the figures, and replace figures that hold only text with a
 * marker. Headings stay, so the reader knows the question.
 */
export function hideProse() {
	const KEEP = "figure, svg, canvas, img, video, iframe, table, .mermaid, .pv-mermaid-saved, [data-pv-graph], [data-pv-chart], h1, h2, h3, header.pv, style, script";
	const DRAWING = "svg, canvas, img, video, iframe, table, .mermaid, .pv-mermaid-saved, [data-pv-graph], [data-pv-chart]";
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

/** What the check keeps from a rendered page so the saved file can draw it without a network. */
export function collectBaked() {
	const graphs: Record<string, { room: number; html: string; issues?: string }> = {};
	for (const host of document.querySelectorAll('[data-pv-graph="done"][data-pv-graph-key]') as NodeListOf<HTMLElement>) {
		if (host.dataset.pvGraphBaked) continue;
		const html = [...host.querySelectorAll(":scope > [data-pv-graph-part]")].map((part) => part.outerHTML).join("");
		if (html) graphs[host.dataset.pvGraphKey!] = { room: Number(host.dataset.pvGraphRoom) || 0, html, issues: host.dataset.pvGraphIssues };
	}
	const mermaid: Record<string, string> = {};
	for (const el of document.querySelectorAll(".mermaid[data-pv-source]") as NodeListOf<HTMLElement>) {
		const svg = el.querySelector("svg");
		if (svg && !el.dataset.pvBaked && svg.getAttribute("aria-roledescription") !== "error") mermaid[el.dataset.pvSource!] = svg.outerHTML;
	}
	return { graphs, mermaid };
}

/**
 * Installed before any page script, in the check only. Served pages are sandboxed,
 * so the check makes the same things fail here that fail there (storage), and turns
 * what would stall or leave the page (dialogs, navigation, popups) into findings.
 */
export function guardPage() {
	(window as any).__pvCheck = true;
	const say = (what: string) => console.error(`pv-check:${what}`);
	window.alert = (message?: any) => say(`dialog:alert(${JSON.stringify(String(message ?? "")).slice(0, 80)})`);
	window.confirm = (message?: any) => { say(`dialog:confirm(${JSON.stringify(String(message ?? "")).slice(0, 80)})`); return true; };
	window.prompt = (message?: any) => { say(`dialog:prompt(${JSON.stringify(String(message ?? "")).slice(0, 80)})`); return ""; };
	window.open = (url?: any) => { say(`open:${String(url ?? "").slice(0, 200)}`); return null; };
	for (const store of ["localStorage", "sessionStorage"]) {
		try {
			Object.defineProperty(window, store, {
				configurable: true,
				get() { say(`storage:${store}`); throw new DOMException(`${store} is not available: served pages are sandboxed`, "SecurityError"); },
			});
		} catch {}
	}
	const here = location.href.split("#")[0];
	try {
		(window as any).navigation?.addEventListener("navigate", (event: any) => {
			const to = String(event.destination?.url ?? "");
			if (event.hashChange || to.split("#")[0] === here || event.downloadRequest != null) return;
			if (event.cancelable) event.preventDefault();
			say(`navigate:${to.slice(0, 300)}`);
		});
	} catch {}
}
