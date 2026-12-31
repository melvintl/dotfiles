/**
 * The viewer: the trusted page at /<page id> that frames one published page.
 *
 * The published page itself is served sandboxed (see server.ts), so it cannot
 * reach other pages, the API or shared browser storage. Everything that needs
 * trust lives here, outside the frame: leaving notes for the agent, switching
 * versions, reloading when the agent publishes a new version (keeping the
 * reader's place), printing, and holding pv.store data across reloads.
 *
 * The frame tells the viewer what the reader pointed at (postMessage, see
 * runtime.js); only the viewer talks to the API, so a page's own script
 * cannot write a note the agent would read as the reader's words.
 */

import { TOKEN_CSS, escapeHtml, jsonForScript } from "./shell.ts";
import type { PageMeta } from "./core.ts";

const VIEWER_CSS = `
* { box-sizing: border-box; }
html, body { height: 100%; margin: 0; background: var(--bg); color: var(--fg); font: 14px/1.45 -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif; }
iframe { position: fixed; inset: 0; width: 100%; height: 100%; border: 0; background: var(--bg); }
button, select, textarea { font: inherit; color: var(--fg); background: var(--panel); border: 1px solid var(--line); border-radius: 6px; }
button, select { padding: 5px 10px; cursor: pointer; }
button:hover, select:hover { border-color: var(--soft); }
button:focus-visible, select:focus-visible, textarea:focus-visible, a:focus-visible { outline: 2px solid var(--blue); outline-offset: 2px; }
button[aria-pressed="true"] { background: var(--yellow); color: var(--bg); border-color: var(--yellow); font-weight: 600; }
a { color: var(--blue); }
#bar { position: fixed; right: 16px; bottom: 16px; z-index: 10; display: flex; gap: 6px; align-items: center; padding: 6px; background: var(--bg); border: 1px solid var(--line); border-radius: 10px; box-shadow: 0 6px 24px rgb(0 0 0 / .35); }
#bar a { padding: 5px 8px; color: var(--soft); text-decoration: none; }
#bar a:hover { color: var(--fg); }
#count { background: var(--yellow); color: var(--bg); border-radius: 9px; padding: 0 6px; margin-left: 6px; font-weight: 700; font-size: 12px; }
#count:empty { display: none; }
#banner { position: fixed; left: 50%; top: 12px; transform: translateX(-50%); z-index: 11; background: var(--panel); border: 1px solid var(--blue); border-radius: 8px; padding: 6px 12px; display: flex; gap: 10px; align-items: center; box-shadow: 0 6px 24px rgb(0 0 0 / .35); }
#banner[hidden], #panel[hidden], #composer[hidden] { display: none; }
#panel { position: fixed; right: 16px; bottom: 68px; z-index: 10; width: min(400px, calc(100vw - 32px)); max-height: min(70vh, 640px); overflow: auto; background: var(--bg); border: 1px solid var(--line); border-radius: 10px; padding: 14px 16px; box-shadow: 0 6px 24px rgb(0 0 0 / .35); }
#panel h2 { font-size: 15px; margin: 0 0 4px; color: var(--strong); }
#panel p.hint { color: var(--soft); margin: 0 0 12px; }
#panel ol { list-style: none; margin: 0; padding: 0; display: grid; gap: 10px; }
#panel li { border: 1px solid var(--line); border-left: 3px solid var(--yellow); border-radius: 6px; padding: 8px 10px; }
#panel li.resolved { border-left-color: var(--green); }
#panel li .where { color: var(--soft); font-size: 12px; margin: 0 0 4px; overflow-wrap: anywhere; }
#panel li .text { margin: 0; white-space: pre-wrap; overflow-wrap: anywhere; color: var(--strong); }
#panel li .reply { margin: 6px 0 0; padding-left: 10px; border-left: 2px solid var(--green); white-space: pre-wrap; overflow-wrap: anywhere; }
#panel li .row { display: flex; justify-content: space-between; align-items: center; margin-top: 6px; color: var(--soft); font-size: 12px; }
#panel li button { font-size: 12px; padding: 2px 8px; }
#composer { position: fixed; z-index: 12; width: min(360px, calc(100vw - 24px)); background: var(--bg); border: 1px solid var(--yellow); border-radius: 10px; padding: 12px; box-shadow: 0 6px 24px rgb(0 0 0 / .45); }
#composer .where { color: var(--soft); font-size: 12px; margin: 0 0 8px; max-height: 3.2em; overflow: hidden; overflow-wrap: anywhere; }
#composer textarea { width: 100%; min-height: 84px; padding: 8px; resize: vertical; }
#composer .row { display: flex; justify-content: space-between; align-items: center; gap: 8px; margin-top: 8px; color: var(--soft); font-size: 12px; }
#composer .primary { background: var(--blue); color: var(--bg); border-color: var(--blue); font-weight: 600; }
#status { position: fixed; left: 16px; bottom: 16px; z-index: 10; color: var(--red); background: var(--bg); border: 1px solid var(--line); border-radius: 8px; padding: 6px 10px; }
#status:empty { display: none; }
#panel li .row .waiting { color: var(--yellow); }
#bar.is-small > :not(#hide) { display: none; }
#bar.is-small { padding: 2px; opacity: .55; }
#bar.is-small:hover, #bar.is-small:focus-within { opacity: 1; }
#hide { padding: 5px 8px; color: var(--soft); border-color: transparent; background: none; }
iframe:fullscreen { background: var(--bg); }
/* Printing the viewer prints the page: the frame takes the page's printed height (reported by the page,
   for two paper widths; 100vw is the paper's content width here) and flows over as many sheets as it needs. */
@media print {
	#bar, #panel, #composer, #banner, #status { display: none !important; }
	html, body { height: auto; background: #fff; }
	html, body { margin: 0; padding: 0; }
	iframe { position: static; display: block; width: 100%; border: 0; background: #fff;
		/* Whole sheets when the page said how many it takes on this paper (US Letter here, A4 below; 100vh is one
		   sheet's page area); otherwise its unbroken height at this width. */
		height: max(calc(var(--pv-print-a, 1000) * 1px + (100vw - var(--pv-print-w, 718) * 1px) * var(--pv-print-k, 0)), calc(var(--pv-pages-letter, 0) * 100vh - 2px)); }
}
@media print and (max-width: 728px) {
	iframe { height: max(calc(var(--pv-print-a, 1000) * 1px + (100vw - var(--pv-print-w, 718) * 1px) * var(--pv-print-k, 0)), calc(var(--pv-pages-a4, 0) * 100vh - 2px)); }
}
`;

/* A deck printed from the viewer (the browser's own Print on this address): the same landscape sheet the deck
   asks for when printed by itself, and a frame exactly as many sheets tall as there are slides. The sheet's
   page area is 10in by 7.5in, which a 4:3 slide fills, so each slide lands on a sheet of its own. */
const DECK_PRINT_CSS = `
@page { size: 11in 8.5in; margin: 0.5in; }
@media print { iframe { height: var(--pv-deck-h, calc(var(--pv-print-a, 1000) * 1px + (100vw - var(--pv-print-w, 718) * 1px) * var(--pv-print-k, 0))) !important; } }
`;

// Runs in the viewer page. Kept free of template literals so it can sit inside one.
const VIEWER_JS = String.raw`
(() => {
	const page = JSON.parse(document.getElementById("pv-viewer-data").textContent);
	let frame = document.getElementById("page");
	const $ = (id) => document.getElementById(id);
	const params = new URLSearchParams(location.search);
	let live = page.version;
	let shown = Number(params.get("v")) || live;
	let notes = page.notes;
	let place = { y: 0 };
	let listening = page.listening;
	let homeless = page.homeless;
	let noting = false;
	let target = null;
	const storeKey = "pv-store:" + page.id;
	const STORE_IN_ADDRESS = 60000;
	const STORE_LIMIT = 2000000;
	let storeWarned = false;
	let handover = "address";
	let loadKey = "";
	let retried = false;
	const STORE_ADDRESS_MAX = 1500000;
	// The first version of this page seen to read large state from the frame's name (it says so when ready).
	// Kept for all pages under one key (page id to version), the 300 most recent.
	const namedKey = "pv-named";
	const namedAll = () => { try { const all = JSON.parse(localStorage.getItem(namedKey) || "{}"); return all && typeof all === "object" && !Array.isArray(all) ? all : {}; } catch { return {}; } };
	let namedSince = Number(namedAll()[page.id]) || 0;
	const api = async (path, body) => {
		const response = await fetch(path, body ? { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) } : undefined);
		const data = await response.json().catch(() => ({}));
		if (!response.ok) throw new Error(data.error || ("request failed: " + response.status));
		return data;
	};
	const say = (text) => { $("status").textContent = text || ""; if (text) setTimeout(() => { if ($("status").textContent === text) $("status").textContent = ""; }, 6000); };
	const send = (message) => frame.contentWindow?.postMessage(message, "*");

	function load(version, keepPlace, again) {
		shown = version;
		if (!keepPlace) place = { y: 0 };
		// What pv.store saved travels in after "#pv-store=": the sandboxed page has no storage of its own,
		// and this way the data is there before the page's first script runs.
		let data = "{}";
		try { data = JSON.stringify(JSON.parse(localStorage.getItem(storeKey) || "{}")); } catch {}
		// Small data rides in the address. Past that it goes in the frame's name: the browser refuses an
		// address over about 2 MB and would show a blank page. A page published before that was possible
		// (its file carries the runtime it was made with) cannot read the name, so it keeps the address for
		// as much as an address safely carries, and past that opens without its state, which stays stored.
		// "again" is the second load of a page that turned out able to read the name after all.
		const capable = Boolean(again) || (namedSince > 0 && version >= namedSince);
		const small = data.length <= STORE_IN_ADDRESS;
		const encoded = small || !capable ? encodeURIComponent(data) : "";
		handover = small ? "address" : capable ? "name" : encoded.length <= STORE_ADDRESS_MAX ? "address" : "none";
		// The key of this load: a save is taken only from a document that sends it back (see "pv-store" below).
		loadKey = Math.random().toString(36).slice(2) + Date.now().toString(36);
		retried = Boolean(again);
		storeWarned = false;
		if (handover !== "address" || frame.name) {
			// A frame takes its name when it is made, so large data gets a frame of its own.
			const next = frame.cloneNode(false);
			next.removeAttribute("src");
			next.name = handover === "name" ? "pv-store:" + loadKey + ":" + data : "";
			frame.replaceWith(next);
			frame = next;
		}
		frame.src = "/" + encodeURIComponent(page.name) + "?v=" + version + "&t=" + Date.now() + "&k=" + loadKey + (handover === "address" ? "#pv-store=" + encoded : "");
		const url = new URL(location.href);
		if (version === live) url.searchParams.delete("v"); else url.searchParams.set("v", version);
		history.replaceState(null, "", url);
		renderVersions();
	}

	function renderVersions() {
		const select = $("versions");
		select.replaceChildren(...page.versions.slice().reverse().map((entry) => {
			const option = document.createElement("option");
			option.value = entry.n;
			option.textContent = "v" + entry.n + (entry.n === live ? " · live" : "") + " · " + new Date(entry.at).toLocaleString([], { dateStyle: "medium", timeStyle: "short" });
			option.disabled = entry.n !== live && !entry.kept;
			if (option.disabled) option.textContent += " · not kept";
			return option;
		}));
		select.value = shown;
		select.hidden = page.versions.length < 2;
		const banner = $("banner");
		banner.hidden = shown === live;
		if (shown !== live) $("banner-text").textContent = "You are reading version " + shown + ". Version " + live + " is live.";
	}

	function pins() {
		const open = notes.filter((note) => note.status === "open");
		$("count").textContent = open.length ? String(open.length) : "";
		send({ type: "pv-pins", pins: notes.map((note, i) => ({ id: note.id, n: i + 1, selector: note.selector, text: note.text, resolved: note.status !== "open" })).filter((pin) => pin.selector) });
	}

	function renderNotes() {
		const list = $("notes");
		list.replaceChildren(...notes.map((note, i) => {
			const item = document.createElement("li");
			item.className = note.status === "open" ? "" : "resolved";
			item.dataset.id = note.id;
			const where = document.createElement("p");
			where.className = "where";
			where.textContent = (i + 1) + " · v" + note.version + (note.heading ? " · " + note.heading : "") + (note.quote ? " · “" + note.quote.slice(0, 80) + "”" : " · whole page");
			const text = document.createElement("p");
			text.className = "text";
			text.textContent = note.text;
			item.append(where, text);
			if (note.reply) {
				const reply = document.createElement("p");
				reply.className = "reply";
				reply.textContent = note.reply;
				item.append(reply);
			}
			const row = document.createElement("div");
			row.className = "row";
			const state = document.createElement("span");
			if (note.status !== "open") state.textContent = "Resolved by the agent";
			else if (note.delivered && note.delivered.held !== false) state.textContent = "Open · handed to a pi session at " + new Date(note.delivered.at).toLocaleTimeString([], { timeStyle: "short" });
			else if (listening) state.textContent = "Open · on its way to " + (listening === "owner" ? "the pi session that made this page" : listening === "project" ? "the pi session running in this project" : "a running pi session (this page records no project)") + (note.delivered ? ", since the session it was handed to has ended" : "");
			else {
				state.textContent = "Waiting · " + (note.delivered ? "the pi session it was handed to ended without resolving it, and " : "") + (homeless ? "no pi session is running. The next one that starts gets it." : "no pi session is running for this project. The next one that starts there gets it.");
				state.className = "waiting";
			}
			const remove = document.createElement("button");
			remove.textContent = "Remove";
			remove.addEventListener("click", async () => {
				try { notes = (await api("/api/notes", { page: page.id, remove: note.id })).notes; renderNotes(); pins(); } catch (error) { say(error.message); }
			});
			row.append(state, remove);
			item.append(row);
			return item;
		}));
		$("empty").hidden = notes.length > 0;
	}

	function setNoting(on) {
		noting = on;
		$("note").setAttribute("aria-pressed", String(on));
		$("note").firstChild.textContent = on ? "Click what you mean… (Esc cancels)" : "Add note";
		send({ type: "pv-note-mode", on });
	}

	function compose(at) {
		target = at;
		const box = $("composer");
		$("composer-where").textContent = at ? "On <" + at.tag + ">" + (at.heading ? " under “" + at.heading + "”" : "") + (at.quote ? ": “" + at.quote.slice(0, 120) + "”" : "") : "On the whole page";
		box.hidden = false;
		const x = at ? Math.min(Math.max(12, at.point.x + 12), innerWidth - box.offsetWidth - 12) : innerWidth - box.offsetWidth - 16;
		const y = at ? Math.min(Math.max(12, at.point.y + 12), innerHeight - box.offsetHeight - 12) : innerHeight - box.offsetHeight - 68;
		box.style.left = x + "px";
		box.style.top = y + "px";
		$("composer-text").focus();
	}
	function closeComposer() { $("composer").hidden = true; $("composer-text").value = ""; target = null; }

	async function save() {
		const text = $("composer-text").value.trim();
		if (!text) return;
		try {
			const result = await api("/api/notes", { page: page.id, version: shown, text, selector: target?.selector, tag: target?.tag, quote: target?.quote, heading: target?.heading });
			notes = result.notes;
			closeComposer();
			renderNotes();
			pins();
			$("panel").hidden = false;
		} catch (error) { say(error.message); }
	}

	addEventListener("message", (event) => {
		if (event.source !== frame.contentWindow || !event.data || typeof event.data !== "object" || event.data.page !== page.id) return;
		const message = event.data;
		if (message.type === "pv-ready") {
			if (message.title) document.title = message.title;
			if (message.named && (!namedSince || shown < namedSince)) {
				namedSince = shown;
				try {
					const all = namedAll();
					delete all[page.id];
					all[page.id] = shown;
					const ids = Object.keys(all);
					for (const old of ids.slice(0, Math.max(0, ids.length - 300))) delete all[old];
					localStorage.setItem(namedKey, JSON.stringify(all));
				} catch {}
			}
			// A page that can take its state by name and did not get this load's state (it was withheld because
			// the viewer did not know the page could, or the document lost it): load it once more, with the state.
			if (message.named && message.key !== loadKey && !retried) { load(shown, true, true); return; }
			if (!message.named && handover !== "address" && !storeWarned) {
				say("This page was published before large saved state was supported, so it opened without its saved state. The state is kept, and nothing this page saves replaces it. The next version of the page gets it back.");
				storeWarned = true;
			}
			if (place.y) send({ type: "pv-restore", y: place.y, anchor: place.anchor });
			pins();
			if (noting) send({ type: "pv-note-mode", on: true });
			// Keys go to the page (deck arrows, the page's own shortcuts) without a click first.
			if ($("composer").hidden && $("panel").hidden) frame.focus();
		} else if (message.type === "pv-scroll") place = { y: Number(message.y) || 0, anchor: message.anchor };
		else if (message.type === "pv-height") {
			const print = message.print;
			if (print && print.heights && print.heights[0] > 0) {
				const [w1, w2] = print.widths, [h1, h2] = print.heights;
				const root = document.documentElement.style;
				root.setProperty("--pv-print-a", String(h1 + 2));
				root.setProperty("--pv-print-w", String(w1));
				root.setProperty("--pv-print-k", String((h2 - h1) / (w2 - w1)));
				const pages = print.pages || [];
				root.setProperty("--pv-pages-a4", String(Number(pages[0]) || 0));
				root.setProperty("--pv-pages-letter", String(Number(pages[1]) || 0));
				// A deck that says how many slides it has gets a frame of exactly that many sheets (see DECK_PRINT_CSS).
				if (page.kind === "deck" && Number(pages[0]) > 0) root.setProperty("--pv-deck-h", "calc(" + Number(pages[0]) + " * 100vh)");
			}
		}
		else if (message.type === "pv-store") {
			// A save replaces the stored state, so it is taken only from a document that was given that state:
			// one that sends back the key of this load, or, for a page published before keys existed, one that
			// was handed the state in its address. Anything else (state withheld, a document that started
			// without it) would replace the reader's state with a fraction of it.
			if (message.named ? message.key !== loadKey : handover !== "address") return;
			let kept = false;
			try { const text = JSON.stringify(message.data); if (text.length <= STORE_LIMIT) { localStorage.setItem(storeKey, text); kept = true; } } catch {}
			if (!kept && !storeWarned) say("This page tried to save more than the viewer keeps (about 2 MB, or the browser's storage is full). What it saved before stays; the newer state is lost on reload.");
			storeWarned = !kept;
		}
		else if (message.type === "pv-present") { if (page.kind === "deck" && !document.fullscreenElement) present(true); }
		// Only after the reader pressed "Add note": a page cannot open the note box with words of its choosing.
		else if (message.type === "pv-note-target") { if (!noting) return; setNoting(false); compose(message); }
		else if (message.type === "pv-note-cancel") setNoting(false);
		else if (message.type === "pv-pin") { $("panel").hidden = false; $("notes").querySelector('[data-id="' + message.id + '"]')?.scrollIntoView({ block: "nearest" }); }
	});

	$("note").addEventListener("click", () => { closeComposer(); setNoting(!noting); });
	$("whole").addEventListener("click", () => { setNoting(false); compose(null); });
	$("toggle").addEventListener("click", () => { $("panel").hidden = !$("panel").hidden; });
	$("print").addEventListener("click", () => send({ type: "pv-print" }));
	$("versions").addEventListener("change", (event) => load(Number(event.target.value)));
	$("go-live").addEventListener("click", () => load(live));
	$("composer-save").addEventListener("click", save);
	$("composer-cancel").addEventListener("click", closeComposer);
	$("composer-text").addEventListener("keydown", (event) => {
		if (event.key === "Enter" && (event.metaKey || event.ctrlKey)) save();
		if (event.key === "Escape") closeComposer();
	});
	addEventListener("keydown", (event) => {
		if (event.key === "Escape") { if (noting) setNoting(false); else if (!$("composer").hidden) closeComposer(); else $("panel").hidden = true; return; }
		// Cmd/Ctrl+P prints the page itself (its own page breaks), not the viewer around it.
		if ((event.metaKey || event.ctrlKey) && !event.altKey && event.key.toLowerCase() === "p") { event.preventDefault(); send({ type: "pv-print" }); return; }
		if (event.target instanceof HTMLElement && event.target.closest("textarea, select, input, button, a")) return;
		if (event.metaKey || event.ctrlKey || event.altKey) return;
		if (page.kind === "deck") {
			if (event.key.toLowerCase() === "f") { present(); return; }
			if (["ArrowRight", "ArrowLeft", "ArrowDown", "ArrowUp", "PageDown", "PageUp", " ", "Home", "End"].includes(event.key)) { event.preventDefault(); send({ type: "pv-key", key: event.key }); }
		}
	});
	function present(quiet) {
		// Full screen shows the frame alone: no tool bar over the slides. Esc leaves.
		(frame.requestFullscreen ? frame.requestFullscreen() : Promise.reject()).then(() => frame.focus(), () => { if (!quiet) say("Full screen is not available here"); });
	}
	function setSmall(small) {
		$("bar").classList.toggle("is-small", small);
		$("hide").textContent = small ? "‹ pi" : "›";
		$("hide").title = small ? "Show the page tools" : "Tuck the page tools away";
		$("hide").setAttribute("aria-expanded", String(!small));
	}
	// Tucked away by default where the bar would sit on the design itself.
	let small = page.kind === "deck" || page.kind === "mock";
	try { const saved = localStorage.getItem("pv-bar:" + page.kind); if (saved) small = saved === "small"; } catch {}
	setSmall(small);
	$("hide").addEventListener("click", () => { small = !small; setSmall(small); try { localStorage.setItem("pv-bar:" + page.kind, small ? "small" : "full"); } catch {} if (small) $("panel").hidden = true; });
	$("present").hidden = page.kind !== "deck";
	$("present").addEventListener("click", () => present());

	// The agent published a new version, answered a note, or deleted the page: follow it without a manual reload.
	const events = new EventSource("/api/events?page=" + encodeURIComponent(page.id));
	events.addEventListener("version", async (event) => {
		const data = JSON.parse(event.data);
		const wasLive = shown === live;
		try { const fresh = await api("/api/page?page=" + encodeURIComponent(page.id)); page.versions = fresh.versions; page.title = fresh.title; } catch {}
		live = data.version;
		if (wasLive) { load(live, true); say(""); $("status").style.color = "var(--green)"; say("Updated to version " + live); }
		else renderVersions();
	});
	events.addEventListener("notes", async () => {
		try { const fresh = await api("/api/page?page=" + encodeURIComponent(page.id)); notes = fresh.notes; listening = fresh.listening; homeless = fresh.homeless; renderNotes(); pins(); } catch {}
	});
	events.addEventListener("deleted", () => { $("status").style.color = "var(--red)"; $("status").textContent = "This page was deleted. The copy on screen is the last one loaded."; events.close(); });

	renderNotes();
	load(shown);
})();
`;

export interface ViewerPage {
	id: string;
	name: string;
	title: string;
	version: number;
	kind?: string;
	versions: { n: number; at: string; kept: boolean }[];
	notes: unknown[];
	/** Who a note left now would reach: the page's own session, another session in its project, or nobody. */
	listening?: "owner" | "project" | "any" | null;
	homeless?: boolean;
}

export function viewerCsp(nonce: string): string {
	return `default-src 'none'; script-src 'nonce-${nonce}'; style-src 'unsafe-inline'; frame-src 'self'; connect-src 'self'; img-src 'self' data:; base-uri 'none'; form-action 'none'`;
}

export function viewerHtml(page: ViewerPage, nonce: string): string {
	return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${escapeHtml(page.title)}</title>
<link rel="icon" href="data:,">
<style>${TOKEN_CSS}${VIEWER_CSS}${page.kind === "deck" ? DECK_PRINT_CSS : ""}</style>
</head>
<body>
<iframe id="page" title="${escapeHtml(page.title)}" allow="fullscreen; clipboard-write"></iframe>
<div id="banner" hidden><span id="banner-text"></span><button id="go-live">Show the live version</button></div>
<section id="panel" hidden aria-label="Notes for the agent">
<h2>Notes for the agent</h2>
<p class="hint">A note goes to the pi session that made this page, or to one running in the same project. If none is running it waits for the next one. The agent answers by changing the page or replying here.</p>
<ol id="notes"></ol>
<p id="empty" class="hint">No notes yet. Use “Add note” and click the part you mean.</p>
<button id="whole">Note on the whole page</button>
</section>
<div id="composer" hidden role="dialog" aria-label="New note">
<p class="where" id="composer-where"></p>
<textarea id="composer-text" aria-label="Note for the agent" placeholder="What should change here?"></textarea>
<div class="row"><span>⌘/Ctrl + Enter sends</span><span><button id="composer-cancel">Cancel</button> <button id="composer-save" class="primary">Send to agent</button></span></div>
</div>
<nav id="bar" aria-label="Page tools">
<button id="note" aria-pressed="false">Add note</button>
<button id="toggle">Notes<span id="count"></span></button>
<select id="versions" aria-label="Version" hidden></select>
<button id="present" title="Full screen (F). Esc leaves." hidden>Present</button>
<button id="print" title="Print or save as PDF (light palette)">Print</button>
<a href="/" title="All pages">All pages</a>
<button id="hide" aria-expanded="true" title="Tuck the page tools away">›</button>
</nav>
<p id="status" role="status"></p>
<script type="application/json" id="pv-viewer-data">${jsonForScript(page)}</script>
<script nonce="${nonce}">${VIEWER_JS}</script>
</body>
</html>
`;
}

export type { PageMeta };
