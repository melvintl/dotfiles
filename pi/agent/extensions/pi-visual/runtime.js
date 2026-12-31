/*
 * In-page runtime, inlined into every page shell before pv.graph and pv.chart.
 *
 *   pv.file(name) / pv.json(name) / pv.csv(name)   text files attached at publish time
 *   pv.store.get(key, fallback) / set / remove      per-page state that survives reloads
 *
 * It also adds the contents list, marks scroll regions that really scroll, drives
 * deck slides, restores what the check baked (see check.ts) and, when the page is
 * shown inside the pi-visual viewer, answers the viewer's messages (the reader's place,
 * note targets, print, deck keys) and tells it how tall the page prints. Opened from disk, none of the viewer parts run.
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
	// Served pages are sandboxed and have no localStorage. Inside the viewer, the viewer keeps each page's
	// data (in its own storage) and hands it in through the frame's address, after "#pv-store=", so it is
	// here before any page script runs. Opened from disk, the page uses the file's own localStorage.
	let stored = {};
	const local = () => { if (window.__pvCheck) return null; try { return window.localStorage; } catch { return null; } };
	const HANDOVER = "#pv-store=";
	// Larger data comes in the frame's name instead: an address past about 2 MB is refused by the browser,
	// which would leave the page blank. Both are readable before the page's first script.
	const NAMED = "pv-store:";
	const carry = (text) => {
		try {
			const carried = JSON.parse(text);
			if (carried && typeof carried === "object" && !Array.isArray(carried)) stored = carried;
		} catch {}
	};
	// Each load of the frame by the viewer comes with a key ("k" in the address, or in front of the data in
	// the frame's name). The page sends it back with what it saves, so the viewer takes a save only from a
	// document that was given the state it would replace. The page also keeps key and state in the frame's
	// name, which stays when the page moves within the frame (a reload button, a link to ?tab=2): the next
	// document starts from the state as it was left, not from nothing.
	let handed = "";
	const named = /^pv-store:([A-Za-z0-9]+):/.exec(framed && typeof window.name === "string" ? window.name : "");
	if (framed && location.hash.startsWith(HANDOVER)) {
		try { carry(decodeURIComponent(location.hash.slice(HANDOVER.length))); } catch {}
		try { handed = new URLSearchParams(location.search).get("k") ?? ""; } catch {}
		try { history.replaceState(null, "", location.pathname + location.search); } catch {}
	} else if (named) {
		carry(window.name.slice(named[0].length));
		handed = named[1];
	} else if (location.hash.startsWith(HANDOVER)) {
		try { carry(decodeURIComponent(location.hash.slice(HANDOVER.length))); } catch {}
		try { history.replaceState(null, "", location.pathname + location.search); } catch {}
	} else if (!framed) {
		try { stored = JSON.parse(local()?.getItem(`pv:${id}`) ?? "null") ?? stored; } catch {}
	}
	const remember = () => { if (handed) try { window.name = `${NAMED}${handed}:${JSON.stringify(stored)}`; } catch {} };
	if (framed) remember();
	const persist = () => {
		// "named" tells the viewer this page can take large data by the frame's name (pages published earlier cannot).
		if (framed) { remember(); parent.postMessage({ type: "pv-store", page: id, data: stored, named: true, key: handed }, "*"); }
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
	let deckKey = () => false;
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
		/** One key press; true when it moved the deck. Also called for keys the viewer forwards. */
		deckKey = (key) => {
			if (["ArrowRight", "ArrowDown", "PageDown", " "].includes(key)) go(current() + 1);
			else if (["ArrowLeft", "ArrowUp", "PageUp"].includes(key)) go(current() - 1);
			else if (key === "Home") go(0);
			else if (key === "End") go(slides.length - 1);
			else return false;
			return true;
		};
		document.addEventListener("keydown", (event) => {
			if (event.target instanceof HTMLElement && event.target.closest("input, select, textarea, button, [contenteditable]")) return;
			if (event.metaKey || event.ctrlKey || event.altKey) return;
			if (deckKey(event.key)) event.preventDefault();
			// F with the slides focused: the viewer around them goes full screen (it listens for F only on itself).
			else if (framed && event.key.toLowerCase() === "f" && !event.repeat) parent.postMessage({ type: "pv-present", page: id }, "*");
		});
		show();
	}

	// ---- Mermaid: the saved drawing first ----------------------------------
	// Mermaid loads as a module from the CDN, which can be slow or unreachable. The check saved what it
	// rendered at publish time, so that drawing is shown at once, and the source block is kept out of
	// sight (still laid out, so Mermaid can render into it). When Mermaid does render, its fresh drawing
	// takes over. The saved one was coloured for the dark page, so it keeps a dark plate.
	function mermaidFallback() {
		const drawings = bakedData().mermaid ?? {};
		for (const el of document.querySelectorAll(".mermaid")) {
			const key = hash((el.textContent ?? "").trim());
			// Mermaid replaces the element's content but keeps its attributes, so the check can file the drawing under its source.
			el.dataset.pvSource = key;
			if (!drawings[key] || el.querySelector("svg")) continue;
			const saved = document.createElement("div");
			saved.className = "pv-mermaid-saved pv-keep-dark";
			saved.innerHTML = drawings[key];
			saved.style.cssText = "background:#282c34;border-radius:6px;padding:12px;overflow:auto";
			const holder = el.parentElement;
			const wasStatic = holder && getComputedStyle(holder).position === "static";
			if (wasStatic) holder.style.position = "relative";
			const before = el.style.cssText;
			el.style.cssText += ";position:absolute;left:0;top:0;width:100%;visibility:hidden;pointer-events:none";
			el.dataset.pvBaked = "true";
			el.setAttribute("aria-hidden", "true");
			el.after(saved);
			const watch = new MutationObserver(() => {
				const svg = el.querySelector("svg");
				if (!svg || svg.getAttribute("aria-roledescription") === "error") return;
				watch.disconnect();
				saved.remove();
				el.style.cssText = before;
				el.removeAttribute("aria-hidden");
				delete el.dataset.pvBaked;
				if (wasStatic) holder.style.position = "";
				regions();
			});
			watch.observe(el, { childList: true, subtree: true });
		}
		regions();
	}

	// ---- viewer bridge -----------------------------------------------------
	function bridge() {
		if (!framed) return;
		const scroller = () => (kind === "deck" ? document.querySelector("main") : document.scrollingElement);
		const post = (message) => parent.postMessage({ ...message, page: id, version }, "*");
		// How tall the page will be on paper, at two paper widths, so the viewer can give its frame that
		// height when the reader prints the viewer itself (see viewer.ts). Measured by applying the print
		// rules for an instant; nothing is painted in between.
		const PRINT_WIDTHS = kind === "deck" ? [940, 980] : [718, 739];
		// The page area of A4 and of US Letter at the browser's default margins, in CSS pixels.
		const PAPERS = kind === "deck" ? [] : [[718, 1047], [739, 979]];
		let lastPrint = "";
		const printHeights = () => {
			const root = document.documentElement;
			const before = root.style.cssText;
			const bodyBefore = document.body.style.cssText;
			const place = scroller()?.scrollTop ?? 0;
			root.dataset.pvPrint = "";
			const sized = (width) => { root.style.cssText = `${before};width:${width}px !important;min-width:0 !important;max-width:none !important`; };
			const heights = PRINT_WIDTHS.map((width) => {
				sized(width);
				// Charts are drawn again for paper when the page prints (chart.js): measure them that way.
				try { pv.__chartsFor?.(true); } catch {}
				return Math.ceil(document.body.getBoundingClientRect().height);
			});
			// How many sheets the page takes: laid out in columns the size of a sheet, the browser breaks it
			// as it does for paper (blocks kept whole leave gaps), and the columns are counted. A printed
			// frame is as tall as its pages, gaps included; its unbroken height would cut off the end.
			const pages = PAPERS.map(([width, sheet]) => {
				sized(width);
				document.body.style.cssText = `${bodyBefore};width:${width}px !important;height:${sheet}px !important;min-height:0 !important;max-height:none !important;margin:0 !important;columns:${width}px 1 !important;column-gap:0 !important;column-fill:auto !important;overflow:visible !important`;
				const count = Math.max(1, Math.ceil((document.body.scrollWidth - 2) / width));
				document.body.style.cssText = bodyBefore;
				return count;
			});
			// A deck prints one slide a sheet, on landscape paper the viewer asks for (viewer.ts).
			if (kind === "deck") pages.push(...[0, 1].map(() => Math.max(1, document.querySelectorAll("main .pv-slide").length)));
			delete root.dataset.pvPrint;
			root.style.cssText = before;
			try { pv.__chartsFor?.(false); } catch {}
			scroller()?.scrollTo(0, place);
			return { heights, pages };
		};
		const height = () => {
			let measured = { heights: [0, 0], pages: [] };
			try { measured = printHeights(); } catch {}
			const key = JSON.stringify(measured);
			if (key === lastPrint) return;
			lastPrint = key;
			post({ type: "pv-height", height: document.documentElement.scrollHeight, print: { widths: PRINT_WIDTHS, heights: measured.heights, pages: measured.pages } });
		};
		let heightTimer;
		const heightSoon = () => { clearTimeout(heightTimer); heightTimer = setTimeout(height, 250); };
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
			if (message.type === "pv-restore") restorePlace(message);
			else if (message.type === "pv-key") deckKey(String(message.key));
			else if (message.type === "pv-note-mode") {
				noting = Boolean(message.on);
				document.documentElement.classList.toggle("pv-noting", noting);
				if (!noting) hover?.classList.remove("pv-note-hover");
			} else if (message.type === "pv-pins") {
				pins = Array.isArray(message.pins) ? message.pins : [];
				drawPins();
			} else if (message.type === "pv-print") window.print();
		});
		// Where the reader is: the first block on screen (by its kind and opening words) and how far it is
		// from the top. After a reload the page returns to that block, not to a pixel offset, because a new
		// version, a chart or a diagram drawn late can change every height above it.
		const BLOCKS = "main h1, main h2, main h3, main h4, main p, main li, main figure, main table, main pre, main blockquote, main .pv-kpi, main .pv-slide";
		const sign = (el) => `${el.tagName}:${(el.textContent ?? "").trim().replace(/\s+/g, " ").slice(0, 60)}`;
		const place = () => {
			const y = scroller()?.scrollTop ?? 0;
			const blocks = [...document.querySelectorAll(BLOCKS)];
			// What the reader is on: the first block that starts on screen. A block cut by the top edge (a tall
			// figure, a long list) is the fallback only, because a change inside it would move what follows.
			const starts = blocks.findIndex((el) => { const r = el.getBoundingClientRect(); return r.height > 0 && r.top >= 0 && r.top < innerHeight * 0.7; });
			const index = starts >= 0 ? starts : blocks.findIndex((el) => { const r = el.getBoundingClientRect(); return r.height > 0 && r.bottom > 4; });
			if (index < 0 || y < 4) return { y };
			const mark = (i) => ({ sign: sign(blocks[i]), index: i, offset: Math.round(blocks[i].getBoundingClientRect().top) });
			// The blocks that follow are kept too: if the one being read is reworded, the place is found by its neighbours.
			const next = [];
			for (let i = index + 1; i < blocks.length && next.length < 4; i++) if (blocks[i].getBoundingClientRect().height > 0) next.push(mark(i));
			return { y, anchor: { ...mark(index), next } };
		};
		let wanted;
		let userMoved = false;
		const applyPlace = () => {
			if (!wanted || userMoved) return;
			const view = scroller();
			if (!view) return;
			const blocks = [...document.querySelectorAll(BLOCKS)];
			const anchor = wanted.anchor;
			let el;
			let offset = 0;
			// The block that was being read, else the nearest following block that is still there. With none of
			// them left, the old distance from the top is the best guess: a block that merely has the same
			// position in the page is something else once content was added above.
			for (const mark of anchor ? [anchor, ...(Array.isArray(anchor.next) ? anchor.next : [])] : []) {
				const same = blocks.map((block, i) => [block, i]).filter(([block]) => sign(block) === mark.sign);
				// The same words may occur twice: take the one nearest to where it was.
				el = same.sort((a, b) => Math.abs(a[1] - mark.index) - Math.abs(b[1] - mark.index))[0]?.[0];
				offset = mark.offset;
				if (el) break;
			}
			if (el) view.scrollTo(0, view.scrollTop + el.getBoundingClientRect().top - offset);
			else view.scrollTo(0, Number(wanted.y) || 0);
		};
		const restorePlace = (message) => {
			wanted = { y: message.y, anchor: message.anchor };
			userMoved = false;
			applyPlace();
			// Late drawing moves things: hold the place for a few seconds unless the reader scrolls.
			setTimeout(() => { wanted = undefined; }, 4000);
		};
		for (const type of ["wheel", "touchmove", "keydown", "mousedown"]) addEventListener(type, () => { userMoved = true; }, { passive: true, capture: true });

		let ticking = false;
		const report = () => {
			if (ticking) return;
			ticking = true;
			requestAnimationFrame(() => { ticking = false; if (!wanted || userMoved) post({ type: "pv-scroll", ...place() }); });
		};
		addEventListener("scroll", report, { passive: true, capture: true });
		addEventListener("resize", () => { heightSoon(); drawPins(); });
		// Cmd/Ctrl+P with the page focused: print the page itself, not the viewer around it.
		addEventListener("keydown", (event) => {
			if ((event.metaKey || event.ctrlKey) && !event.altKey && event.key.toLowerCase() === "p") { event.preventDefault(); window.print(); }
		});
		const ready = () => { height(); post({ type: "pv-ready", named: true, key: handed, title: document.title, kind, height: document.documentElement.scrollHeight }); };
		if (document.readyState === "complete") ready();
		else addEventListener("load", ready, { once: true });
		if (window.ResizeObserver) new ResizeObserver(() => { applyPlace(); heightSoon(); drawPins(); }).observe(document.body);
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
