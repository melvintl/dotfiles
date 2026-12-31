/*
 * pv.graph(target, spec): draw a node-link diagram from data. ELK lays it out
 * (layered, orthogonal edges, nested groups), so the author never places
 * coordinates. Edge labels are set beside their line, clear of every line and box;
 * what could not be drawn cleanly is reported to the browser check.
 *
 * Every page shell inlines this file. It does nothing until a page calls it,
 * and loads ELK from cdn.jsdelivr.net only then. The browser check bakes the
 * finished drawing into the saved page, so a published page draws it again
 * without ELK and without a network. Docs: skills/visual/references/graph.md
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
	function elkGraph(spec, font, direction, variant = {}, compact = false, layered = spec.edgeLabels === "center") {
		// Compact: boxes wrap their text sooner and zones pad less, for a drawing that would not fit its figure.
		const nodeMax = compact ? Math.min(spec.nodeWidth ?? 240, 168) : spec.nodeWidth ?? 240;
		const pad = compact ? 10 : 16;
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
			const label = wrap(node.label ?? node.id, font["pv-label"], nodeMax - pad * 2);
			const note = node.note ? wrap(node.note, font["pv-note"], nodeMax - pad * 2) : [];
			const lineL = Math.round(font["pv-label"].size * 1.35);
			const lineN = Math.round(font["pv-note"].size * 1.35);
			const textWidth = Math.max(...label.map((line) => width(line, font["pv-label"])), ...note.map((line) => width(line, font["pv-note"])));
			const w = Math.ceil(Math.max(compact ? Math.min(spec.nodeMinWidth ?? 96, 72) : spec.nodeMinWidth ?? 96, textWidth + pad * 2));
			const h = Math.ceil(14 + label.length * lineL + (note.length ? 4 + note.length * lineN : 0) + 10);
			sized.set(node.id, { label, note, lineL, lineN, pad });
			const options = {};
			if (Number.isInteger(node.rank)) options["elk.partitioning.partition"] = String(node.rank);
			elkNodes.set(node.id, { id: node.id, width: w, height: h, layoutOptions: options });
		}
		const groups = new Map();
		for (const group of spec.groups ?? []) {
			// The title is a node label, so ELK widens the zone to fit it and keeps it in the top-left corner.
			const title = group.label ? [{ text: group.label, width: Math.ceil(width(group.label, font["pv-group-label"]) + 6), height: Math.ceil(font["pv-group-label"].size + 8) }] : [];
			groups.set(group.id, {
				id: group.id,
				children: [],
				labels: title,
				layoutOptions: {
					"elk.padding": compact ? "[top=10,left=12,bottom=12,right=12]" : "[top=14,left=20,bottom=20,right=20]",
					"elk.nodeLabels.placement": "INSIDE V_TOP H_LEFT",
					"elk.nodeLabels.padding": compact ? "[top=10,left=12,bottom=2,right=12]" : "[top=12,left=18,bottom=4,right=18]",
					"elk.nodeSize.constraints": "[NODE_LABELS, MINIMUM_SIZE]",
					"elk.nodeSize.minimum": "(96, 72)",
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
				// Two lines side by side leave room for a label between them.
				"elk.spacing.edgeEdge": "22",
				"elk.spacing.edgeLabel": "6",
				"elk.layered.spacing.edgeNodeBetweenLayers": "18",
				"elk.layered.spacing.edgeEdgeBetweenLayers": "22",
				"elk.partitioning.activate": String(spec.nodes.some((node) => Number.isInteger(node.rank))),
				"elk.edgeLabels.placement": "CENTER",
				// Every label on the same side of its own line, so the side tells the reader which line it names.
				"elk.layered.edgeLabels.sideSelection": "ALWAYS_DOWN",
				...variant,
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
				// Beside the source end rather than on a layer of its own: a centred label pushes its edge's ends a layer apart, which drags whole zones out of place.
				item.labels = [{ text: edge.label, width: Math.ceil(Math.max(...lines.map((line) => width(line, font["pv-edge-label"]))) + 8), height: lines.length * lineE + 4, layoutOptions: { "elk.edgeLabels.placement": layered ? "CENTER" : "TAIL" } }];
			}
			root.edges.push(item);
		});
		return { root, sized, edgeText, layered };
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

	/** Every edge's route as absolute straight segments. */
	function routesOf(layout, at) {
		return layout.edges.map((out) => {
			const origin = at.get(out.container ?? "__root") ?? { x: 0, y: 0 };
			const segments = [];
			for (const section of out.sections ?? []) {
				const points = [section.startPoint, ...(section.bendPoints ?? []), section.endPoint].map((p) => ({ x: origin.x + p.x, y: origin.y + p.y }));
				for (let i = 1; i < points.length; i++) segments.push([points[i - 1], points[i]]);
			}
			return { out, origin, segments };
		});
	}

	/**
	 * Where each edge label goes: beside a stretch of its own edge, a few pixels off the line, so no
	 * line runs through the words. A spot is refused when it touches a box, a zone outline or title,
	 * another label, or any edge (its own included); among the rest the one nearest the middle of the
	 * edge wins, with a penalty when another edge is as close as its own (the reader could not tell
	 * whose label it is). A label that cannot be placed cleanly is reported, not drawn over a line.
	 */
	function placeLabels(spec, layout, built, font, at, boxes) {
		const groupIds = new Set((spec.groups ?? []).map((group) => group.id));
		const solid = [...boxes].filter(([id]) => !groupIds.has(id)).map(([, box]) => box);
		for (const group of spec.groups ?? []) {
			const title = found(layout, group.id)?.labels?.[0];
			const box = boxes.get(group.id);
			if (title && box) solid.push({ x: box.x + title.x, y: box.y + title.y, w: title.width, h: title.height });
			// The zone outline itself: a label must not sit on it.
			if (box) solid.push({ x: box.x - 2, y: box.y - 2, w: box.w + 4, h: 4 }, { x: box.x - 2, y: box.y + box.h - 2, w: box.w + 4, h: 4 }, { x: box.x - 2, y: box.y - 2, w: 4, h: box.h + 4 }, { x: box.x + box.w - 2, y: box.y - 2, w: 4, h: box.h + 4 });
		}
		const routes = routesOf(layout, at);
		const all = routes.flatMap((route) => route.segments.map((segment) => ({ route, segment })));
		const hits = (r, s, pad = 0) => r.x - pad < s.x + s.w && r.x + r.w + pad > s.x && r.y - pad < s.y + s.h && r.y + r.h + pad > s.y;
		const crosses = (r, [a, b], pad = 0) => Math.max(a.x, b.x) > r.x - pad && Math.min(a.x, b.x) < r.x + r.w + pad && Math.max(a.y, b.y) > r.y - pad && Math.min(a.y, b.y) < r.y + r.h + pad;
		const GAP = 5;
		const placed = [];
		const spots = new Map();
		const order = routes.filter((route) => built.edgeText.has(route.out.id))
			// Short edges have the fewest places to put a label: they choose first.
			.map((route) => ({ route, total: route.segments.reduce((sum, [a, b]) => sum + Math.abs(a.x - b.x) + Math.abs(a.y - b.y), 0) }))
			.sort((a, b) => a.total - b.total);
		for (const { route, total } of order) {
			const text = built.edgeText.get(route.out.id);
			const w = Math.max(...text.lines.map((line) => width(line, font["pv-edge-label"]))) + 8;
			const h = text.lines.length * text.lineE + 2;
			let best;
			// With labels in the layout, each has a slot of its own that nothing else was routed through.
			const slot = built.layered ? route.out.labels?.[0] : undefined;
			if (slot) {
				const x = route.origin.x + slot.x + slot.width / 2;
				const y = route.origin.y + slot.y + slot.height / 2;
				const rect = { x: x - w / 2, y: y - h / 2, w, h };
				if (!all.some(({ segment }) => crosses(rect, segment, 1)) && !solid.some((box) => hits(rect, box, 1)) && !placed.some((other) => hits(rect, other, 1))) {
					placed.push(rect);
					spots.set(route.out.id, { x, y, rect, cost: 60 });
					continue;
				}
			}
			const consider = (rect, mid, extra) => {
				if (rect.x < 0 || rect.y < 0 || rect.x + rect.w > layout.width || rect.y + rect.h > layout.height) return;
				if (solid.some((box) => hits(rect, box, 2)) || placed.some((other) => hits(rect, other, 4))) return;
				if (all.some(({ segment }) => crosses(rect, segment, 1.5))) return;
				// Another edge closer than the label's own line makes it ambiguous.
				const crowd = all.filter(({ route: other, segment }) => other !== route && crosses(rect, segment, GAP + 3)).length;
				const cost = crowd * 400 + Math.abs(mid - 0.5) * 100 + extra;
				if (!best || cost < best.cost) best = { x: rect.x + rect.w / 2, y: rect.y + rect.h / 2, rect, cost };
			};
			let walked = 0;
			for (const [a, b] of route.segments) {
				const length = Math.abs(a.x - b.x) + Math.abs(a.y - b.y);
				if (length < 12) { walked += length; continue; }
				const flat = Math.abs(a.y - b.y) < 0.5;
				const need = flat ? w : h;
				// Along the stretch: centred, then towards either end while the label still lies beside it.
				const slack = Math.max(0, (length - need - 12) / 2 / length);
				const short = length < need ? 40 : 0;
				for (const f of [0.5, 0.5 - slack * 0.5, 0.5 + slack * 0.5, 0.5 - slack, 0.5 + slack]) {
					const x = a.x + (b.x - a.x) * f;
					const y = a.y + (b.y - a.y) * f;
					const mid = (walked + length * f) / total;
					if (flat) {
						consider({ x: x - w / 2, y: y - GAP - h, w, h }, mid, short);
						consider({ x: x - w / 2, y: y + GAP, w, h }, mid, short + 4);
					} else {
						consider({ x: x + GAP, y: y - h / 2, w, h }, mid, short + 10);
						consider({ x: x - GAP - w, y: y - h / 2, w, h }, mid, short + 14);
					}
					if (!slack) break;
				}
				walked += length;
			}
			if (best) {
				placed.push(best.rect);
				spots.set(route.out.id, best);
				continue;
			}
			// No clean spot. The room ELK kept beside the source end is used, and the layout reports it.
			const label = route.out.labels?.[0];
			if (!label) continue;
			const x = route.origin.x + label.x + label.width / 2;
			const y = route.origin.y + label.y + label.height / 2;
			const rect = { x: x - w / 2, y: y - h / 2, w, h };
			placed.push(rect);
			spots.set(route.out.id, { x, y, rect, cost: 1000, crowded: all.some(({ segment }) => crosses(rect, segment, 1)) || placed.slice(0, -1).some((other) => hits(rect, other)) });
		}
		return spots;
	}

	/** A laid-out node or group by id, anywhere in the hierarchy. */
	function found(node, id) {
		for (const child of node.children ?? []) {
			if (child.id === id) return child;
			const inner = found(child, id);
			if (inner) return inner;
		}
		return undefined;
	}

	function draw(spec, layout, built, font, n, spots) {
		const { at, boxes } = absolute(layout);
		const W = Math.ceil(layout.width + MARGIN * 2);
		const H = Math.ceil(layout.height + MARGIN * 2);
		const root = svg("svg", { class: "pv-graph", viewBox: `0 0 ${W} ${H}`, width: W, height: H, role: spec.explore ? "group" : "img", "aria-label": spec.label });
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

		const depth = (group) => (group.parent ? 1 + depth(spec.groups.find((g) => g.id === group.parent)) : 0);
		for (const group of [...(spec.groups ?? [])].sort((a, b) => depth(a) - depth(b))) {
			const box = boxes.get(group.id);
			const g = svg("g", { "data-pv-group": group.id }, groupLayer);
			svg("rect", { class: "pv-boundary", x: box.x, y: box.y, width: box.w, height: box.h, rx: 12 }, g);
			const title = found(layout, group.id)?.labels?.[0];
			if (!group.label || !title) continue;
			svg("text", { class: "pv-group-label", x: box.x + title.x + 3, y: box.y + title.y + font["pv-group-label"].size + 2 }, labelLayer).textContent = group.label;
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
			const tx = center ? box.x + box.w / 2 : box.x + (text.pad ?? 16);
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
			const text = built.edgeText.get(out.id);
			const spot = spots.get(out.id);
			if (text && spot) {
				const t = textBlock(labelLayer, text.lines, spot.x, spot.y - ((text.lines.length - 1) * text.lineE) / 2 + font["pv-edge-label"].size * 0.35, text.lineE, "pv-edge-label", "middle");
				t.dataset.from = edge.from;
				t.dataset.to = edge.to;
				edgeEls.push(t);
			}
		}
		return root;
	}

	/**
	 * Click or Enter on a node keeps it, its neighbours and their edges; everything else dims.
	 * Works from the drawing alone (data-id, data-from, data-to), so a baked drawing is explorable too.
	 */
	function explore(spec, host, root) {
		const nodeEls = new Map([...root.querySelectorAll("g[data-id]")].map((g) => [g.dataset.id, g]));
		const edgeEls = [...root.querySelectorAll("[data-from]")];
		const reset = host.querySelector(":scope > .pv-graph-hint button");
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
			if (reset) reset.disabled = !selected;
		};
		const labels = new Map(spec.nodes.map((node) => [node.id, [node.label ?? node.id, node.note].filter(Boolean).join(", ")]));
		for (const [id, g] of nodeEls) {
			g.setAttribute("tabindex", "0");
			g.setAttribute("role", "button");
			g.setAttribute("aria-label", labels.get(id) ?? id);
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
		reset?.addEventListener("click", () => {
			selected = undefined;
			apply();
		});
		root.classList.add("is-explorable");
		apply();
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

	/**
	 * What a layout costs the reader, in drawing coordinates: edges that run against the
	 * reading direction, edges that take a long way round, and labels far from both ends.
	 * Used to choose between candidate layouts and reported to the browser check.
	 */
	function quality(spec, layout, direction, spots) {
		const { at, boxes } = absolute(layout);
		const centre = (id) => { const b = boxes.get(id); return { x: b.x + b.w / 2, y: b.y + b.h / 2 }; };
		const along = direction === "down" || direction === "up" ? "y" : "x";
		const sign = direction === "left" || direction === "up" ? -1 : 1;
		// An edge inside a cycle has to point backwards somewhere; only edges outside cycles are held to the reading direction.
		const next = new Map();
		for (const edge of spec.edges ?? []) next.set(edge.from, [...(next.get(edge.from) ?? []), edge.to]);
		const reaches = (from, to) => {
			const seen = new Set([from]);
			const queue = [from];
			while (queue.length) {
				for (const id of next.get(queue.shift()) ?? []) {
					if (id === to) return true;
					if (!seen.has(id)) { seen.add(id); queue.push(id); }
				}
			}
			return false;
		};
		const issues = [];
		let cost = 0;
		const outgoing = new Set((spec.edges ?? []).map((edge) => edge.from));
		const name = (id) => spec.nodes.find((node) => node.id === id)?.label ?? id;
		(spec.edges ?? []).forEach((edge, i) => {
			const out = layout.edges.find((e) => e.id === `e${i}`);
			const origin = at.get(out?.container ?? "__root") ?? { x: 0, y: 0 };
			const a = centre(edge.from);
			const b = centre(edge.to);
			let run = 0;
			for (const section of out?.sections ?? []) {
				const points = [section.startPoint, ...(section.bendPoints ?? []), section.endPoint];
				for (let p = 1; p < points.length; p++) run += Math.abs(points[p].x - points[p - 1].x) + Math.abs(points[p].y - points[p - 1].y);
			}
			cost += run * 0.5;
			const direct = Math.abs(a.x - b.x) + Math.abs(a.y - b.y);
			if (edge.from !== edge.to && sign * (b[along] - a[along]) < -1 && !reaches(edge.to, edge.from)) {
				// A result coming back to a sink is a return and reads fine; a step in the middle of the flow drawn backwards does not.
				const returns = !outgoing.has(edge.to);
				cost += returns ? 300 : 1500;
				if (!returns && run > 450) issues.push(`"${name(edge.from)}" → "${name(edge.to)}" runs backwards across the diagram (${Math.round(run)}px against the reading direction)`);
			} else if (run > direct * 2.2 + 240) {
				cost += 800;
				issues.push(`"${name(edge.from)}" → "${name(edge.to)}" takes a long way round (${Math.round(run)}px of line for boxes ${Math.round(direct)}px apart)`);
			}
			const spot = out ? spots.get(out.id) : undefined;
			if (spot?.crowded) {
				cost += 2500;
				issues.push(`there is no clear place for the label "${edge.label}" on "${name(edge.from)}" → "${name(edge.to)}", so it touches a line or another label`);
			} else if (spot) cost += Math.min(spot.cost, 800) * 0.5;
		});
		// Reading starts at the first node listed: it belongs at the start corner, not wherever the layering left it.
		const start = boxes.get(spec.nodes[0].id);
		const corner = (box) => sign * box[along] + box[along === "x" ? "y" : "x"] * 0.5;
		cost += (corner(start) - Math.min(...spec.nodes.map((node) => corner(boxes.get(node.id))))) * 4;
		return { cost, issues };
	}

	/**
	 * Lay the spec out several ways (left-to-right and top-down, each with ELK's own
	 * ordering and with the author's node order) and keep the one that costs the reader least.
	 */
	async function choose(spec, font, elk, room) {
		const directions = spec.direction ? [spec.direction] : ["right", "down"];
		const orders = [{}, { "elk.layered.considerModelOrder.strategy": "NODES_AND_EDGES", "elk.layered.cycleBreaking.strategy": "MODEL_ORDER" }];
		// Text may shrink to 12px before a drawing is allowed to scroll sideways.
		const smallest = Math.min(...Object.values(font).map((item) => item.size));
		const fits = (width) => width * Math.max(12.1 / smallest, 0.8) <= room;
		let best;
		const attempt = async (direction, order, tight, layered) => {
			const built = elkGraph(spec, font, direction, { ...order, ...tight, ...(spec.elk ?? {}) }, Object.keys(tight).length > 0, layered);
			const layout = await elk.layout(built.root);
			const { at, boxes } = absolute(layout);
			const spots = placeLabels(spec, layout, built, font, at, boxes);
			const q = quality(spec, layout, direction, spots);
			const width = layout.width + MARGIN * 2;
			// Then sideways scrolling, and a drawing that leaves most of the figure empty.
			const cost = q.cost + (fits(width) ? Math.max(0, width - room) * 1.5 : 1200 + (width - room) * 6) + Math.max(0, room * 0.5 - width) * 1.5 + layout.height * 0.15;
			// A drawing with nothing to report is preferred to one with something, whatever their costs: the
			// report is what the author is asked to fix, and "set direction" should not be the fix for a default.
			// A drawing too wide for the figure is reported as well (it scrolls sideways), so it counts here.
			const reported = q.issues.length + (fits(width) ? 0 : 1);
			const fewer = best ? reported - best.reported : -1;
			if (!best || fewer < 0 || (fewer === 0 && cost < best.cost - 1)) best = { built, layout, direction, cost, issues: q.issues, reported, spots, width };
		};
		// Labels are first set beside their lines in whatever room the layout left (the compact drawing).
		// Where one finds no clear place (two boxes with a request and its reply, a fan of labelled edges),
		// the graph is laid out again with every label as part of the layout, so each gets room of its own.
		const crowded = () => [...best.spots.values()].some((spot) => spot.crowded);
		const rounds = async (tight) => {
			const fixed = spec.edgeLabels === "center" ? [true] : spec.edgeLabels === "beside" ? [false] : [false, true];
			for (const layered of fixed) {
				// Tried whenever the compact drawings all have something to report, crowded labels or not.
				if (layered && fixed.length > 1 && !crowded() && !best.reported) break;
				for (const direction of directions) for (const order of orders) await attempt(direction, order, tight, layered);
			}
		};
		await rounds({});
		if (!fits(best.width)) {
			// Too wide for the figure: the same layouts packed tighter.
			const tight = { "elk.layered.spacing.nodeNodeBetweenLayers": String(Math.min(spec.layerGap ?? 64, 40)), "elk.spacing.nodeNode": String(Math.min(spec.nodeGap ?? 36, 22)), "elk.spacing.edgeNode": "12", "elk.layered.spacing.edgeNodeBetweenLayers": "12", "elk.spacing.edgeEdge": "14", "elk.layered.spacing.edgeEdgeBetweenLayers": "14" };
			await rounds(tight);
		}
		if (!fits(best.width)) {
			const wide = spec.nodes.filter((node) => node.shape !== "dot").length;
			best.issues.unshift(`the drawing is ${Math.round(best.width)}px wide and the figure has ${Math.round(room)}px, so the reader has to scroll sideways to see ${wide} boxes`);
		}
		return best;
	}

	/**
	 * Size the drawing for its figure: shrunk to fit while its smallest text stays at 12px or more,
	 * and in a deck enlarged towards the slide's width so it reads from the back of a room.
	 */
	function fit(drawing, layout, font, room) {
		const W = Math.ceil(layout.width + MARGIN * 2);
		const H = Math.ceil(layout.height + MARGIN * 2);
		const smallest = Math.min(...Object.values(font).map((item) => item.size));
		let scale = 1;
		if (W > room) scale = Math.max(room / W, 12.1 / smallest, 0.8);
		else if (document.documentElement.dataset.pvKind === "deck") scale = Math.max(1, Math.min(room / W, 520 / H, 1.8));
		if (W * scale > room && W * scale - room < 2) scale = room / W;
		drawing.style.width = `${Math.floor(W * scale)}px`;
	}

	/** Use a drawing the check baked into the page for this exact spec, if there is one: no layout library, no network. */
	function adopt(host, spec, key, room) {
		const variants = [...(pv.__baked?.().graphs?.[key] ?? [])].sort((a, b) => a.room - b.room);
		if (!variants.length) return undefined;
		// The widest layout that fits the room; when none fits, the narrowest.
		const variant = variants.filter((item) => item.room <= room + 8).pop() ?? variants[0];
		const holder = document.createElement("template");
		holder.innerHTML = variant.html;
		const parts = [...holder.content.children];
		const caption = host.tagName === "FIGURE" ? host.querySelector(":scope > figcaption") : null;
		if (caption) caption.before(...parts);
		else host.append(...parts);
		host.dataset.pvGraphBaked = "true";
		if (variant.issues) host.dataset.pvGraphIssues = variant.issues;
		return host.querySelector(":scope > .pv-scroll svg.pv-graph");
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
			const key = pv.__hash ? pv.__hash(JSON.stringify(spec)) : "";
			const room = (host.clientWidth || document.body.clientWidth) - 4;
			host.dataset.pvGraphKey = key;
			host.dataset.pvGraphRoom = String(room);
			let drawing = key ? adopt(host, spec, key, room) : undefined;
			if (!drawing) {
				await Promise.race([document.fonts.ready, new Promise((resolve) => setTimeout(resolve, 1000))]);
				const font = fonts();
				const elk = await loadElk();
				const { built, layout, issues, spots } = await choose(spec, font, elk, room);
				drawing = draw(spec, layout, built, font, n, spots);
				fit(drawing, layout, font, room);
				if (issues.length) host.dataset.pvGraphIssues = JSON.stringify(issues.slice(0, 6));
				const region = document.createElement("div");
				region.className = "pv-scroll";
				region.setAttribute("role", "region");
				region.setAttribute("aria-label", `${spec.label} Scrolls sideways if wider than the screen.`);
				region.append(drawing);
				let hint;
				if (spec.explore) {
					hint = document.createElement("p");
					hint.className = "pv-graph-hint";
					hint.dataset.pvHint = "";
					const text = document.createElement("span");
					text.textContent = "Select a box to see only what it connects to.";
					const reset = document.createElement("button");
					reset.type = "button";
					reset.textContent = "Show all";
					hint.append(text, reset);
				}
				const parts = [hint, region, legend(spec)].filter(Boolean);
				for (const part of parts) part.dataset.pvGraphPart = "";
				const caption = host.tagName === "FIGURE" ? host.querySelector(":scope > figcaption") : null;
				if (caption) caption.before(...parts);
				else host.append(...parts);
			}
			if (spec.explore) explore(spec, host, drawing);
			host.dataset.pvGraph = "done";
			pv.__regions?.();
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
