/*
 * pv.graph(target, spec): draw a node-link diagram from data. ELK lays it out
 * (layered, orthogonal edges, nested groups), so the author never places
 * coordinates, labels never sit on lines and edges never cross boxes.
 *
 * Every page shell inlines this file. It does nothing until a page calls it,
 * and loads ELK from cdn.jsdelivr.net only then. Docs: skills/visual/references/graph.md
 */
(() => {
	const ELK_URL = "https://cdn.jsdelivr.net/npm/elkjs@0.12.2/lib/elk.bundled.js";
	const NS = "http://www.w3.org/2000/svg";
	const TONES = ["blue", "green", "yellow", "red", "purple", "cyan", "orange", "soft"];
	const MARGIN = 12;
	let elkLoading;
	let graphs = 0;

	function loadElk() {
		elkLoading ??= new Promise((resolve, reject) => {
			if (window.ELK) return resolve(new window.ELK());
			const script = document.createElement("script");
			script.src = ELK_URL;
			script.onload = () => resolve(new window.ELK());
			script.onerror = () => reject(new Error("could not load the layout library (elkjs) from cdn.jsdelivr.net"));
			document.head.append(script);
		});
		return elkLoading;
	}

	function svg(name, attrs = {}, parent) {
		const node = document.createElementNS(NS, name);
		for (const [key, value] of Object.entries(attrs)) if (value !== undefined && value !== null) node.setAttribute(key, String(value));
		parent?.append(node);
		return node;
	}

	/** Fonts of the shared SVG text classes, read from the page so measuring matches drawing. */
	function fonts() {
		const probe = svg("svg", { width: 0, height: 0, style: "position:absolute;visibility:hidden" }, document.body);
		const out = {};
		for (const name of ["pv-label", "pv-note", "pv-edge-label", "pv-group-label"]) {
			const style = getComputedStyle(svg("text", { class: name }, probe));
			const size = parseFloat(style.fontSize) || 16;
			out[name] = { css: `${style.fontStyle} ${style.fontWeight} ${size}px ${style.fontFamily}`, size, spacing: parseFloat(style.letterSpacing) || 0, upper: style.textTransform === "uppercase" };
		}
		probe.remove();
		return out;
	}

	const context = document.createElement("canvas").getContext("2d");
	function width(text, font) {
		context.font = font.css;
		return context.measureText(font.upper ? text.toUpperCase() : text).width + font.spacing * text.length;
	}

	/** Greedy word wrap. A single word longer than the limit gets its own line rather than being cut. */
	function wrap(text, font, max) {
		const lines = [];
		for (const paragraph of String(text).split("\n")) {
			let line = "";
			for (const word of paragraph.split(/\s+/).filter(Boolean)) {
				const next = line ? `${line} ${word}` : word;
				if (line && width(next, font) > max) {
					lines.push(line);
					line = word;
				} else line = next;
			}
			lines.push(line);
		}
		return lines;
	}

	function textBlock(parent, lines, x, y, lineHeight, cls, anchor) {
		const text = svg("text", { class: cls, x, y, "text-anchor": anchor }, parent);
		lines.forEach((line, i) => {
			const span = svg("tspan", { x, dy: i ? lineHeight : 0 }, text);
			span.textContent = line;
		});
		return text;
	}

	function validate(spec) {
		if (!spec || !Array.isArray(spec.nodes) || !spec.nodes.length) throw new Error("spec.nodes must be a non-empty array");
		if (!spec.label) throw new Error("spec.label is required: one sentence naming what the diagram shows, for screen readers");
		const ids = new Set();
		const groups = new Map((spec.groups ?? []).map((group) => [group.id, group]));
		for (const item of [...spec.nodes, ...(spec.groups ?? [])]) {
			if (typeof item.id !== "string" || !item.id) throw new Error(`every node and group needs a string id (got ${JSON.stringify(item)})`);
			if (ids.has(item.id)) throw new Error(`duplicate id "${item.id}"`);
			ids.add(item.id);
		}
		for (const item of [...spec.nodes, ...(spec.groups ?? [])]) {
			const parent = item.group ?? item.parent;
			if (parent !== undefined && !groups.has(parent)) throw new Error(`"${item.id}" is in unknown group "${parent}"`);
		}
		for (const group of groups.values()) {
			for (let at = group, seen = 0; at?.parent; at = groups.get(at.parent)) if (++seen > groups.size) throw new Error(`group "${group.id}" is inside itself`);
		}
		const nodeIds = new Set(spec.nodes.map((node) => node.id));
		for (const edge of spec.edges ?? []) {
			for (const end of [edge.from, edge.to]) if (!nodeIds.has(end)) throw new Error(`edge ${edge.from} → ${edge.to} names unknown node "${end}"`);
			if (edge.kind !== undefined && !spec.kinds?.[edge.kind]) throw new Error(`edge ${edge.from} → ${edge.to} has kind "${edge.kind}", which is not in spec.kinds`);
		}
		const rank = new Map(spec.nodes.map((node) => [node.id, node.rank]));
		for (const edge of spec.edges ?? []) {
			if (Number.isInteger(rank.get(edge.from)) && rank.get(edge.from) === rank.get(edge.to)) console.warn(`pv.graph: edge ${edge.from} → ${edge.to} joins two nodes of rank ${rank.get(edge.from)}, which pushes one of them onto its own row; link them through a shape:"dot" node on the next rank instead`);
		}
		for (const node of spec.nodes) if (node.tone && !TONES.includes(node.tone)) throw new Error(`node "${node.id}" tone must be one of ${TONES.join(", ")}`);
		for (const [name, kind] of Object.entries(spec.kinds ?? {})) {
			if (kind.color && !TONES.includes(kind.color)) throw new Error(`kind "${name}" color must be one of ${TONES.join(", ")}`);
		}
	}

	/** Build the ELK graph. Sizes come from measured text; groups become compound nodes. */
	function elkGraph(spec, font, direction) {
		const nodeMax = spec.nodeWidth ?? 240;
		const sized = new Map();
		const elkNodes = new Map();
		for (const node of spec.nodes) {
			if (node.shape === "dot") {
				// One port in, one port out: edges meet at a single point instead of fanning along the dot's sides.
				const [inSide, outSide] = { down: ["NORTH", "SOUTH"], up: ["SOUTH", "NORTH"], left: ["EAST", "WEST"] }[direction] ?? ["WEST", "EAST"];
				sized.set(node.id, { label: [], note: [], lineL: 0, lineN: 0 });
				elkNodes.set(node.id, {
					id: node.id,
					width: 12,
					height: 12,
					ports: [
						{ id: `${node.id}__in`, width: 0, height: 0, layoutOptions: { "elk.port.side": inSide } },
						{ id: `${node.id}__out`, width: 0, height: 0, layoutOptions: { "elk.port.side": outSide } },
					],
					layoutOptions: { "elk.portConstraints": "FIXED_SIDE", "elk.portAlignment.default": "CENTER", ...(Number.isInteger(node.rank) ? { "elk.partitioning.partition": String(node.rank) } : {}) },
				});
				continue;
			}
			const label = wrap(node.label ?? node.id, font["pv-label"], nodeMax - 32);
			const note = node.note ? wrap(node.note, font["pv-note"], nodeMax - 32) : [];
			const lineL = Math.round(font["pv-label"].size * 1.35);
			const lineN = Math.round(font["pv-note"].size * 1.35);
			const textWidth = Math.max(...label.map((line) => width(line, font["pv-label"])), ...note.map((line) => width(line, font["pv-note"])));
			const w = Math.ceil(Math.max(spec.nodeMinWidth ?? 96, textWidth + 32));
			const h = Math.ceil(14 + label.length * lineL + (note.length ? 4 + note.length * lineN : 0) + 10);
			sized.set(node.id, { label, note, lineL, lineN });
			const options = {};
			if (Number.isInteger(node.rank)) options["elk.partitioning.partition"] = String(node.rank);
			elkNodes.set(node.id, { id: node.id, width: w, height: h, layoutOptions: options });
		}
		const groups = new Map();
		for (const group of spec.groups ?? []) {
			const title = width(group.label ?? "", font["pv-group-label"]);
			groups.set(group.id, {
				id: group.id,
				children: [],
				layoutOptions: {
					"elk.padding": "[top=46,left=20,bottom=20,right=20]",
					"elk.nodeSize.constraints": "[MINIMUM_SIZE]",
					"elk.nodeSize.minimum": `(${Math.ceil(title + 40)}, 80)`,
				},
			});
		}
		const root = {
			id: "__root",
			layoutOptions: {
				"elk.algorithm": "layered",
				"elk.direction": { down: "DOWN", up: "UP", left: "LEFT" }[direction] ?? "RIGHT",
				"elk.layered.mergeEdges": String(spec.merge === true),
				"elk.hierarchyHandling": "INCLUDE_CHILDREN",
				"elk.edgeRouting": "ORTHOGONAL",
				"elk.layered.nodePlacement.strategy": "NETWORK_SIMPLEX",
				"elk.layered.spacing.nodeNodeBetweenLayers": String(spec.layerGap ?? 64),
				"elk.spacing.nodeNode": String(spec.nodeGap ?? 36),
				"elk.spacing.edgeNode": "18",
				"elk.spacing.edgeEdge": "14",
				"elk.spacing.edgeLabel": "6",
				"elk.layered.spacing.edgeNodeBetweenLayers": "18",
				"elk.layered.spacing.edgeEdgeBetweenLayers": "12",
				"elk.partitioning.activate": String(spec.nodes.some((node) => Number.isInteger(node.rank))),
				"elk.edgeLabels.placement": "CENTER",
			},
			children: [],
			edges: [],
		};
		const into = (parent) => (parent === undefined ? root : groups.get(parent));
		for (const group of spec.groups ?? []) into(group.parent).children.push(groups.get(group.id));
		for (const node of spec.nodes) into(node.group).children.push(elkNodes.get(node.id));
		const edgeText = new Map();
		(spec.edges ?? []).forEach((edge, i) => {
			const dots = new Set(spec.nodes.filter((node) => node.shape === "dot").map((node) => node.id));
			const item = { id: `e${i}`, sources: [dots.has(edge.from) ? `${edge.from}__out` : edge.from], targets: [dots.has(edge.to) ? `${edge.to}__in` : edge.to] };
			if (edge.label) {
				const lines = wrap(edge.label, font["pv-edge-label"], spec.edgeLabelWidth ?? 170);
				const lineE = Math.round(font["pv-edge-label"].size * 1.3);
				edgeText.set(item.id, { lines, lineE });
				item.labels = [{ text: edge.label, width: Math.ceil(Math.max(...lines.map((line) => width(line, font["pv-edge-label"]))) + 8), height: lines.length * lineE + 4 }];
			}
			root.edges.push(item);
		});
		return { root, sized, edgeText };
	}

	/** Absolute positions: ELK reports children relative to their parent and edges relative to their container. */
	function absolute(layout) {
		const at = new Map([["__root", { x: 0, y: 0 }]]);
		const boxes = new Map();
		const walk = (node, ox, oy) => {
			for (const child of node.children ?? []) {
				const x = ox + child.x;
				const y = oy + child.y;
				at.set(child.id, { x, y });
				boxes.set(child.id, { x, y, w: child.width, h: child.height });
				walk(child, x, y);
			}
		};
		walk(layout, 0, 0);
		return { at, boxes };
	}

	function draw(spec, layout, built, font, n) {
		const { at, boxes } = absolute(layout);
		const W = Math.ceil(layout.width + MARGIN * 2);
		const H = Math.ceil(layout.height + MARGIN * 2);
		const root = svg("svg", { class: "pv-graph", viewBox: `0 0 ${W} ${H}`, width: W, height: H, role: "img", "aria-label": spec.label });
		root.style.width = `${W}px`;
		root.style.maxWidth = "none";
		svg("title", {}, root).textContent = spec.label;
		const defs = svg("defs", {}, root);
		const markers = new Map();
		const marker = (color) => {
			if (!markers.has(color)) {
				const id = `pvg${n}-${color}`;
				const m = svg("marker", { id, viewBox: "0 0 10 10", refX: 9, refY: 5, markerWidth: 7, markerHeight: 7, orient: "auto-start-reverse" }, defs);
				svg("path", { d: "M0 0L10 5L0 10z", fill: `var(--${color})` }, m);
				markers.set(color, id);
			}
			return `url(#${markers.get(color)})`;
		};
		const layer = svg("g", { transform: `translate(${MARGIN} ${MARGIN})` }, root);
		const groupLayer = svg("g", {}, layer);
		const edgeLayer = svg("g", { fill: "none" }, layer);
		const nodeLayer = svg("g", {}, layer);
		const labelLayer = svg("g", {}, layer);

		// Edge polylines in drawing coordinates, so group titles can avoid them.
		const segments = [];
		for (const out of layout.edges) {
			const origin = at.get(out.container ?? "__root") ?? { x: 0, y: 0 };
			for (const section of out.sections ?? []) {
				const points = [section.startPoint, ...(section.bendPoints ?? []), section.endPoint].map((p) => ({ x: origin.x + p.x, y: origin.y + p.y }));
				for (let i = 1; i < points.length; i++) segments.push([points[i - 1], points[i]]);
			}
		}
		const crossings = (r) => segments.filter(([a, b]) => Math.max(a.x, b.x) >= r.x && Math.min(a.x, b.x) <= r.x + r.w && Math.max(a.y, b.y) >= r.y && Math.min(a.y, b.y) <= r.y + r.h).length;
		const depth = (group) => (group.parent ? 1 + depth(spec.groups.find((g) => g.id === group.parent)) : 0);
		for (const group of [...(spec.groups ?? [])].sort((a, b) => depth(a) - depth(b))) {
			const box = boxes.get(group.id);
			const g = svg("g", { "data-pv-group": group.id }, groupLayer);
			svg("rect", { class: "pv-boundary", x: box.x, y: box.y, width: box.w, height: box.h, rx: 12 }, g);
			if (!group.label) continue;
			// Title in whichever corner of the top band (then bottom band) the fewest edges cross.
			const tw = width(group.label, font["pv-group-label"]);
			const th = font["pv-group-label"].size;
			const spots = [
				{ x: box.x + 18, y: box.y + 28, anchor: "start" },
				{ x: box.x + box.w - 18, y: box.y + 28, anchor: "end" },
				{ x: box.x + 18, y: box.y + box.h - 10, anchor: "start" },
				{ x: box.x + box.w - 18, y: box.y + box.h - 10, anchor: "end" },
			].map((spot) => ({ ...spot, hits: crossings({ x: spot.anchor === "end" ? spot.x - tw : spot.x, y: spot.y - th, w: tw, h: th + 4 }) }));
			const spot = spots.reduce((best, next) => (next.hits < best.hits ? next : best));
			svg("text", { class: "pv-group-label", x: spot.x, y: spot.y, "text-anchor": spot.anchor }, labelLayer).textContent = group.label;
		}

		const nodeEls = new Map();
		for (const node of spec.nodes) {
			const box = boxes.get(node.id);
			const text = built.sized.get(node.id);
			if (node.shape === "dot") {
				const g = svg("g", { "data-id": node.id }, nodeLayer);
				svg("circle", { class: "pv-dot", cx: box.x + box.w / 2, cy: box.y + box.h / 2, r: 5 }, g);
				nodeEls.set(node.id, g);
				continue;
			}
			const g = svg("g", { "data-pv-node": "", "data-id": node.id }, nodeLayer);
			const rect = svg("rect", { class: `pv-node${node.key ? " is-key" : ""}`, x: box.x, y: box.y, width: box.w, height: box.h, rx: node.shape === "pill" ? box.h / 2 : 8 }, g);
			if (node.tone) rect.style.stroke = `var(--${node.tone})`;
			if (node.shape === "store") svg("path", { class: "pv-node-detail", d: `M${box.x} ${box.y + 9}H${box.x + box.w}` }, g);
			const center = spec.align === "center";
			const tx = center ? box.x + box.w / 2 : box.x + 16;
			const anchor = center ? "middle" : undefined;
			let y = box.y + 14 + font["pv-label"].size * 0.95;
			textBlock(g, text.label, tx, y, text.lineL, "pv-label", anchor);
			if (text.note.length) textBlock(g, text.note, tx, y + (text.label.length - 1) * text.lineL + 4 + text.lineN, text.lineN, "pv-note", anchor);
			nodeEls.set(node.id, g);
		}

		const edgeEls = [];
		for (const [i, edge] of (spec.edges ?? []).entries()) {
			const out = layout.edges.find((e) => e.id === `e${i}`);
			const origin = at.get(out.container ?? "__root") ?? { x: 0, y: 0 };
			const kind = edge.kind ? spec.kinds[edge.kind] : undefined;
			const color = edge.key ? "pv-accent" : kind?.color ?? "soft";
			const classes = ["pv-edge", edge.key && "is-key", (edge.async || kind?.dashed) && "is-async"].filter(Boolean).join(" ");
			for (const section of out.sections ?? []) {
				const points = [section.startPoint, ...(section.bendPoints ?? []), section.endPoint].map((p) => `${(origin.x + p.x).toFixed(1)} ${(origin.y + p.y).toFixed(1)}`);
				const path = svg("path", { class: classes, d: `M${points.join("L")}`, "data-from": edge.from, "data-to": edge.to }, edgeLayer);
				if (kind?.color && !edge.key) path.style.stroke = `var(--${kind.color})`;
				if (edge.arrow !== false && !kind?.undirected) path.setAttribute("marker-end", marker(color));
				if (edge.both) path.setAttribute("marker-start", marker(color));
				edgeEls.push(path);
			}
			const label = out.labels?.[0];
			const text = built.edgeText.get(out.id);
			if (label && text) {
				const t = textBlock(labelLayer, text.lines, origin.x + label.x + label.width / 2, origin.y + label.y + font["pv-edge-label"].size, text.lineE, "pv-edge-label", "middle");
				t.dataset.from = edge.from;
				t.dataset.to = edge.to;
				edgeEls.push(t);
			}
		}
		if (spec.explore) explore(spec, root, nodeEls, edgeEls);
		return root;
	}

	/** Click or Enter on a node keeps it, its neighbours and their edges; everything else dims. */
	function explore(spec, root, nodeEls, edgeEls) {
		let selected;
		const apply = () => {
			const keep = new Set(selected ? [selected] : []);
			for (const edge of spec.edges ?? []) {
				if (edge.from === selected) keep.add(edge.to);
				if (edge.to === selected) keep.add(edge.from);
			}
			for (const [id, g] of nodeEls) {
				g.classList.toggle("is-dim", Boolean(selected) && !keep.has(id));
				g.setAttribute("aria-pressed", String(id === selected));
			}
			for (const el of edgeEls) el.classList.toggle("is-dim", Boolean(selected) && el.dataset.from !== selected && el.dataset.to !== selected);
		};
		for (const [id, g] of nodeEls) {
			g.setAttribute("tabindex", "0");
			g.setAttribute("role", "button");
			g.classList.add("is-selectable");
			const toggle = () => {
				selected = selected === id ? undefined : id;
				apply();
			};
			g.addEventListener("click", toggle);
			g.addEventListener("keydown", (event) => {
				if (event.key === "Enter" || event.key === " ") {
					event.preventDefault();
					toggle();
				} else if (event.key === "Escape") {
					selected = undefined;
					apply();
				}
			});
		}
		root.classList.add("is-explorable");
	}

	function legend(spec) {
		const kinds = Object.entries(spec.kinds ?? {});
		if (!kinds.length) return undefined;
		const list = document.createElement("ul");
		list.className = "pv-legend";
		for (const [, kind] of kinds) {
			const item = document.createElement("li");
			const swatch = svg("svg", { width: 34, height: 12, "aria-hidden": "true" }, item);
			const line = svg("path", { d: "M1 6H33", class: `pv-edge${kind.dashed ? " is-async" : ""}` }, swatch);
			if (kind.color) line.style.stroke = `var(--${kind.color})`;
			item.append(` ${kind.label ?? ""}`);
			list.append(item);
		}
		return list;
	}

	async function graph(target, spec) {
		const host = typeof target === "string" ? document.querySelector(target) : target;
		if (!host) {
			console.error(`pv.graph: no element matches ${target}`);
			return undefined;
		}
		host.dataset.pvGraph = "pending";
		const n = ++graphs;
		try {
			validate(spec);
			await Promise.race([document.fonts.ready, new Promise((resolve) => setTimeout(resolve, 1000))]);
			const font = fonts();
			const elk = await loadElk();
			// Without a direction, prefer left-to-right and fall back to top-down when that is too wide to read without scrolling.
			const room = (host.clientWidth || document.body.clientWidth) - 4;
			let built = elkGraph(spec, font, spec.direction ?? "right");
			let layout = await elk.layout(built.root);
			if (!spec.direction && layout.width + MARGIN * 2 > room) {
				const down = elkGraph(spec, font, "down");
				const tall = await elk.layout(down.root);
				if (tall.width < layout.width) [built, layout] = [down, tall];
			}
			const drawing = draw(spec, layout, built, font, n);
			const region = document.createElement("div");
			region.className = "pv-scroll";
			region.tabIndex = 0;
			region.setAttribute("role", "region");
			region.setAttribute("aria-label", `${spec.label} Scrolls sideways if wider than the screen.`);
			region.append(drawing);
			const parts = [region, legend(spec)].filter(Boolean);
			const caption = host.tagName === "FIGURE" ? host.querySelector(":scope > figcaption") : null;
			if (caption) caption.before(...parts);
			else host.append(...parts);
			host.dataset.pvGraph = "done";
			return drawing;
		} catch (error) {
			const message = `pv.graph: ${(error && error.message) || error}`;
			console.error(message);
			const note = document.createElement("p");
			note.className = "pv-graph-error";
			note.textContent = `Diagram failed to draw. ${message}`;
			host.append(note);
			host.dataset.pvGraph = "error";
			return undefined;
		}
	}

	window.pv = Object.assign(window.pv ?? {}, { graph });
})();
