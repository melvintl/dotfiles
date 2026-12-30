/*
 * In-page runtime, inlined into every page shell before pv.graph and pv.chart.
 *
 *   pv.file(name) / pv.json(name) / pv.csv(name)   text files attached at publish time
 *   pv.store.get(key, fallback) / set / remove      per-page state that survives reloads
 *
 * It also adds the contents list, marks scroll regions that really scroll, drives
 * deck slides, restores what the check baked (see check.ts) and, when the page is
 * shown inside the pi-visual viewer, answers the viewer's messages (scroll restore,
 * note targets, print). Opened from disk, none of the viewer parts run.
 */
(() => {
	const meta = (name) => document.querySelector(`meta[name="${name}"]`)?.content ?? "";
	const id = meta("pv-page");
	const version = Number(meta("pv-version")) || 1;
	const kind = meta("pv-kind") || "explainer";
	const framed = window.parent !== window;

	/** FNV-1a, 8 hex digits: names baked drawings by the spec or source that produced them. */
	function hash(text) {
		let h = 0x811c9dc5;
		for (let i = 0; i < text.length; i++) {
			h ^= text.charCodeAt(i);
			h = Math.imul(h, 0x01000193);
		}
		return (h >>> 0).toString(16).padStart(8, "0");
	}

	// ---- files -------------------------------------------------------------
	const files = new Map();
	function file(name) {
		if (!files.has(name)) {
			const block = [...document.querySelectorAll("script[data-pv-file]")].find((el) => el.dataset.pvFile === name);
			if (!block) {
				const known = [...document.querySelectorAll("script[data-pv-file]")].map((el) => el.dataset.pvFile);
				throw new Error(`pv.file: no file named "${name}" was attached to this page (attached: ${known.join(", ") || "none"}); pass it in render_ui files`);
			}
			files.set(name, JSON.parse(block.textContent));
		}
		return files.get(name);
	}
	/** RFC 4180 rows as objects keyed by the header row. Numbers stay strings: convert the columns you plot. */
	function csv(name, separator) {
		const text = file(name);
		const sep = separator ?? (name.endsWith(".tsv") ? "\t" : ",");
		const rows = [];
		let row = [];
		let cell = "";
		let quoted = false;
		for (let i = 0; i < text.length; i++) {
			const c = text[i];
			if (quoted) {
				if (c === '"' && text[i + 1] === '"') { cell += '"'; i++; }
				else if (c === '"') quoted = false;
				else cell += c;
			} else if (c === '"') quoted = true;
			else if (c === sep) { row.push(cell); cell = ""; }
			else if (c === "\n" || c === "\r") {
				if (c === "\r" && text[i + 1] === "\n") i++;
				row.push(cell);
				cell = "";
				if (row.length > 1 || row[0] !== "") rows.push(row);
				row = [];
			} else cell += c;
		}
		row.push(cell);
		if (row.length > 1 || row[0] !== "") rows.push(row);
		const head = rows.shift() ?? [];
		return rows.map((cells) => Object.fromEntries(head.map((key, i) => [key, cells[i] ?? ""])));
	}

	// ---- store -------------------------------------------------------------
	// Served pages are sandboxed and have no localStorage. State lives in window.name (it survives a
	// reload of the same tab) and the viewer keeps a copy per page, which it hands back through the frame name.
	let stored = {};
	const local = () => { if (window.__pvCheck) return null; try { return window.localStorage; } catch { return null; } };
	try {
		const carried = JSON.parse(window.name || "{}");
		if (carried && carried.pvStore === id && carried.data && typeof carried.data === "object") stored = carried.data;
	} catch {}
	if (!framed) {
		try { stored = JSON.parse(local()?.getItem(`pv:${id}`) ?? "null") ?? stored; } catch {}
	}
	const persist = () => {
		try { window.name = JSON.stringify({ pvStore: id, data: stored }); } catch {}
		if (framed) parent.postMessage({ type: "pv-store", page: id, data: stored }, "*");
		else try { local()?.setItem(`pv:${id}`, JSON.stringify(stored)); } catch {}
	};
	const store = {
		get: (key, fallback) => (Object.prototype.hasOwnProperty.call(stored, key) ? stored[key] : fallback),
		set(key, value) { stored[key] = value; persist(); },
		remove(key) { delete stored[key]; persist(); },
		clear() { stored = {}; persist(); },
	};

	// ---- baked drawings ----------------------------------------------------
	let baked;
	function bakedData() {
		if (baked === undefined) {
			try { baked = JSON.parse(document.getElementById("pv-baked")?.textContent ?? "null") ?? {}; } catch { baked = {}; }
		}
		return baked;
	}

	// ---- scroll regions ----------------------------------------------------
	const watched = new WeakSet();
	function region(el) {
		const scrolls = el.scrollWidth > el.clientWidth + 1;
		if (scrolls) {
			el.tabIndex = 0;
			if (!el.hasAttribute("role")) el.setAttribute("role", "region");
			el.dataset.pvScrolls = el.scrollLeft + el.clientWidth >= el.scrollWidth - 2 ? "end" : "more";
		} else {
			// A region that does not scroll is not a tab stop.
			el.removeAttribute("tabindex");
			delete el.dataset.pvScrolls;
		}
	}
	function regions() {
		for (const el of document.querySelectorAll(".pv-scroll")) {
			region(el);
			if (watched.has(el)) continue;
			watched.add(el);
			el.addEventListener("scroll", () => region(el), { passive: true });
			if (window.ResizeObserver) new ResizeObserver(() => region(el)).observe(el);
		}
	}

	// ---- contents list -----------------------------------------------------
	function contents() {
		const main = document.querySelector("main");
		if (!main || !["explainer", "document"].includes(kind) || main.querySelector("nav")) return;
		const headings = [...main.querySelectorAll("h2")];
		const used = new Set([...document.querySelectorAll("[id]")].map((el) => el.id));
		for (const h of headings) {
			if (h.id) continue;
			const base = `s-${(h.textContent ?? "").toLowerCase().normalize("NFKD").replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 40) || "section"}`;
			let slug = base;
			for (let n = 2; used.has(slug); n++) slug = `${base}-${n}`;
			used.add(slug);
			h.id = slug;
		}
		if (headings.length < 3) return;
		const nav = document.createElement("nav");
		nav.className = "pv-toc";
		nav.setAttribute("aria-label", "Contents");
		const list = document.createElement("ol");
		for (const h of headings) {
			const link = document.createElement("a");
			link.href = `#${h.id}`;
			link.textContent = (h.textContent ?? "").trim();
			const item = document.createElement("li");
			item.append(link);
			list.append(item);
		}
		nav.append(list);
		const lead = main.querySelector(":scope > .pv-lead");
		if (lead) lead.after(nav);
		else main.prepend(nav);
		const top = document.createElement("a");
		top.className = "pv-top";
		top.href = "#top";
		top.textContent = "↑ Back to top";
		main.append(top);
	}

	// ---- deck --------------------------------------------------------------
	function deck() {
		const main = document.querySelector("main");
		const slides = [...document.querySelectorAll(".pv-slide")];
		if (kind !== "deck" || !main || !slides.length) return;
		const count = document.createElement("p");
		count.className = "pv-deck-count";
		count.setAttribute("aria-live", "polite");
		document.body.append(count);
		const current = () => slides.reduce((best, slide, i) => (Math.abs(slide.offsetTop - main.scrollTop) < Math.abs(slides[best].offsetTop - main.scrollTop) ? i : best), 0);
		const show = () => { count.textContent = `${current() + 1} / ${slides.length}`; };
		const go = (i) => main.scrollTo({ top: slides[Math.max(0, Math.min(slides.length - 1, i))].offsetTop, behavior: matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth" });
		main.tabIndex = 0;
		main.addEventListener("scroll", show, { passive: true });
		document.addEventListener("keydown", (event) => {
			if (event.target instanceof HTMLElement && event.target.closest("input, select, textarea, button, [contenteditable]")) return;
			if (["ArrowRight", "ArrowDown", "PageDown", " "].includes(event.key)) { event.preventDefault(); go(current() + 1); }
			else if (["ArrowLeft", "ArrowUp", "PageUp"].includes(event.key)) { event.preventDefault(); go(current() - 1); }
			else if (event.key === "Home") go(0);
			else if (event.key === "End") go(slides.length - 1);
		});
		show();
	}

	// ---- Mermaid fallback --------------------------------------------------
	// Mermaid loads as a module from the CDN. When it cannot (offline, or the CDN changed), show what the
	// check rendered at publish time. Its colours were resolved for the dark page, so it keeps a dark plate.
	function mermaidFallback() {
		const blocks = [...document.querySelectorAll(".mermaid")].map((el) => {
			const key = hash((el.textContent ?? "").trim());
			// Mermaid replaces the element's content but keeps its attributes, so the check can file the drawing under its source.
			el.dataset.pvSource = key;
			return { el, key };
		});
		if (!blocks.length) return;
		const restore = () => {
			const drawings = bakedData().mermaid ?? {};
			for (const { el, key } of blocks) {
				if (el.querySelector("svg") || !drawings[key]) continue;
				el.innerHTML = drawings[key];
				el.dataset.pvBaked = "true";
				el.classList.add("pv-keep-dark");
				el.style.cssText += ";background:#282c34;border-radius:6px;padding:12px;overflow:auto";
			}
			regions();
		};
		const later = () => setTimeout(restore, window.__pvCheck ? 400 : 2500);
		if (document.readyState === "complete") later();
		else addEventListener("load", later, { once: true });
	}

	// ---- viewer bridge -----------------------------------------------------
	function bridge() {
		if (!framed) return;
		const scroller = () => (kind === "deck" ? document.querySelector("main") : document.scrollingElement);
		const post = (message) => parent.postMessage({ ...message, page: id, version }, "*");
		const height = () => post({ type: "pv-height", height: document.documentElement.scrollHeight });
		let noting = false;
		let hover;
		const style = document.createElement("style");
		style.textContent = `
			html.pv-noting, html.pv-noting * { cursor: crosshair !important; }
			.pv-note-hover { outline: 2px solid #e5c07b !important; outline-offset: 2px !important; }
			#pv-pins { position: absolute; left: 0; top: 0; width: 0; height: 0; z-index: 2147483000; }
			.pv-pin { position: absolute; min-width: 22px; height: 22px; padding: 0 6px; border-radius: 11px; border: 2px solid #282c34; background: #e5c07b; color: #282c34;
				font: 700 12px/18px -apple-system, sans-serif; cursor: pointer; transform: translate(-50%, -50%); }
			.pv-pin.is-resolved { background: #98c379; }
			@media print { #pv-pins { display: none; } }`;
		document.head.append(style);

		/** A selector the agent can find in its source: an id when there is one, else a short path. */
		const selectorOf = (el) => {
			const parts = [];
			for (let at = el; at && at.nodeType === 1 && at !== document.body && parts.length < 7; at = at.parentElement) {
				if (at.id) { parts.unshift(`#${CSS.escape(at.id)}`); break; }
				if (at.dataset?.id) { parts.unshift(`[data-id="${at.dataset.id}"]`); continue; }
				const tag = at.tagName.toLowerCase();
				if (tag === "main") { parts.unshift("main"); break; }
				const same = at.parentElement ? [...at.parentElement.children].filter((child) => child.tagName === at.tagName) : [];
				parts.unshift(same.length > 1 ? `${tag}:nth-of-type(${same.indexOf(at) + 1})` : tag);
			}
			return parts.join(" > ");
		};
		const headingBefore = (el) => {
			let found = "";
			for (const h of document.querySelectorAll("main h2, main h3")) {
				if (h.compareDocumentPosition(el) & (Node.DOCUMENT_POSITION_FOLLOWING | Node.DOCUMENT_POSITION_CONTAINED_BY)) found = (h.textContent ?? "").trim();
			}
			return found.slice(0, 120);
		};
		const pick = (event) => {
			if (!noting) return;
			event.preventDefault();
			event.stopPropagation();
			const el = event.target instanceof Element ? event.target : document.body;
			const selection = String(getSelection() ?? "").trim();
			const rect = el.getBoundingClientRect();
			post({
				type: "pv-note-target",
				selector: selectorOf(el),
				tag: el.tagName.toLowerCase(),
				quote: (selection || (el.textContent ?? "").trim().replace(/\s+/g, " ")).slice(0, 240),
				heading: headingBefore(el),
				point: { x: event.clientX, y: event.clientY },
				rect: { x: rect.left, y: rect.top, w: rect.width, h: rect.height },
			});
		};
		addEventListener("click", pick, true);
		addEventListener("mouseover", (event) => {
			if (!noting) return;
			hover?.classList.remove("pv-note-hover");
			hover = event.target instanceof Element ? event.target : undefined;
			hover?.classList.add("pv-note-hover");
		}, true);
		addEventListener("keydown", (event) => { if (event.key === "Escape" && noting) post({ type: "pv-note-cancel" }); });

		let pins = [];
		const drawPins = () => {
			let layer = document.getElementById("pv-pins");
			if (!layer) {
				layer = document.createElement("div");
				layer.id = "pv-pins";
				document.body.append(layer);
			}
			layer.replaceChildren();
			for (const pin of pins) {
				let el;
				try { el = pin.selector ? document.querySelector(pin.selector) : null; } catch { el = null; }
				if (!el) continue;
				const rect = el.getBoundingClientRect();
				const mark = document.createElement("button");
				mark.className = `pv-pin${pin.resolved ? " is-resolved" : ""}`;
				mark.textContent = String(pin.n);
				mark.title = pin.text;
				// At the element's top-left corner, where its text starts, not at the far end of a wide block.
				mark.style.left = `${Math.max(14, rect.left) + scrollX}px`;
				mark.style.top = `${rect.top + scrollY}px`;
				mark.addEventListener("click", (event) => { event.stopPropagation(); post({ type: "pv-pin", id: pin.id }); });
				layer.append(mark);
			}
		};

		addEventListener("message", (event) => {
			if (event.source !== parent || !event.data || typeof event.data !== "object") return;
			const message = event.data;
			if (message.type === "pv-restore") scroller()?.scrollTo(0, Number(message.y) || 0);
			else if (message.type === "pv-note-mode") {
				noting = Boolean(message.on);
				document.documentElement.classList.toggle("pv-noting", noting);
				if (!noting) hover?.classList.remove("pv-note-hover");
			} else if (message.type === "pv-pins") {
				pins = Array.isArray(message.pins) ? message.pins : [];
				drawPins();
			} else if (message.type === "pv-print") window.print();
		});
		let ticking = false;
		const report = () => {
			if (ticking) return;
			ticking = true;
			requestAnimationFrame(() => { ticking = false; post({ type: "pv-scroll", y: scroller()?.scrollTop ?? 0 }); });
		};
		addEventListener("scroll", report, { passive: true, capture: true });
		addEventListener("resize", () => { height(); drawPins(); });
		const ready = () => { post({ type: "pv-ready", title: document.title, height: document.documentElement.scrollHeight }); };
		if (document.readyState === "complete") ready();
		else addEventListener("load", ready, { once: true });
		if (window.ResizeObserver) new ResizeObserver(() => { height(); drawPins(); }).observe(document.documentElement);
	}

	/** Called by the shell once the body has been parsed, before module scripts run. */
	function ready() {
		if (window.__pvCheck) document.documentElement.dataset.pvCheck = "";
		document.documentElement.dataset.pvRendered = getComputedStyle(document.documentElement).colorScheme.includes("light") ? "light" : "dark";
		try { contents(); } catch (error) { console.error("pv: contents list failed", error); }
		regions();
		deck();
		mermaidFallback();
		bridge();
		addEventListener("load", regions, { once: true });
		addEventListener("resize", regions);
	}

	window.pv = Object.assign(window.pv ?? {}, {
		page: { id, version, kind },
		file,
		json: (name) => JSON.parse(file(name)),
		csv,
		store,
		__hash: hash,
		__baked: bakedData,
		__regions: regions,
		__ready: ready,
	});
})();
