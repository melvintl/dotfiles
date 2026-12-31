/*
 * pv.chart(target, spec): a line or bar chart as inline SVG, drawn from the page's tokens.
 * No library and no network: the chart is in the saved file.
 *
 *   pv.chart("#latency", {
 *     type: "line",                       // "line" | "bar" | "hbar"
 *     x: ["Mon", "Tue", "Wed"],           // category or time labels, one per value
 *     series: [{ name: "p95", values: [212, 240, 198], color: "blue", dashed: false }],
 *     y: { label: "ms", min: 0, max: 300, unit: " ms", format: (v) => String(v) },
 *     marks: [{ y: 250, label: "budget 250 ms" },    // a reference line at a value
 *             { x: "Tue", label: "cache on" }],       // an event at an x label
 *     label: "p95 latency fell after the cache change",   // what the chart shows, for screen readers
 *     height: 320,
 *   });
 *
 * Every series is drawn, in all three types. Lines are labelled at their right end and
 * bars carry their value; grouped bars (bar or hbar with several series) get a legend.
 * A series without a colour takes the next one no other series named. All text is 14px
 * at any width because the drawing is made at the figure's real width and redrawn when
 * that changes, and again at the paper's width for printing. The numbers are also
 * written as a table for screen readers.
 */
(() => {
	const NS = "http://www.w3.org/2000/svg";
	const COLORS = ["blue", "orange", "purple", "cyan", "green", "red", "yellow"];
	const el = (tag, attrs, parent) => {
		const node = document.createElementNS(NS, tag);
		for (const [key, value] of Object.entries(attrs ?? {})) node.setAttribute(key, value);
		parent?.append(node);
		return node;
	};
	let ruler;
	function measure(text, font = "14px") {
		ruler ??= document.createElement("canvas").getContext("2d");
		ruler.font = `${font} ${getComputedStyle(document.documentElement).getPropertyValue("--sans") || "sans-serif"}`;
		return ruler.measureText(String(text)).width;
	}

	/** Round axis steps: 1, 2, 2.5 or 5 times a power of ten. */
	function ticks(min, max, want = 5) {
		const span = max - min || 1;
		const raw = span / want;
		const power = 10 ** Math.floor(Math.log10(raw));
		const step = [1, 2, 2.5, 5, 10].map((m) => m * power).find((s) => s >= raw);
		const out = [];
		// "|| 0" turns the -0 that rounding a small negative gives into 0, which would print as "-0".
		for (let v = Math.ceil(min / step) * step; v <= max + step * 1e-6; v += step) out.push(Math.round(v / step) * step || 0);
		return { step, values: out };
	}

	function validate(spec) {
		const fail = (message) => { throw new Error(`pv.chart: ${message}`); };
		if (!spec || typeof spec !== "object") fail("needs a spec object");
		if (!["line", "bar", "hbar"].includes(spec.type ?? "line")) fail(`type "${spec.type}" is not one of line, bar, hbar`);
		if (!Array.isArray(spec.x) || spec.x.length === 0) fail("x must be a non-empty array of labels");
		if (!Array.isArray(spec.series) || spec.series.length === 0) fail("series must be a non-empty array of { name, values }");
		for (const series of spec.series) {
			if (!series.name) fail("every series needs a name");
			if (!Array.isArray(series.values) || series.values.length !== spec.x.length) fail(`series "${series.name}" has ${series.values?.length ?? 0} values for ${spec.x.length} x labels`);
			if (series.values.some((v) => v !== null && !Number.isFinite(v))) fail(`series "${series.name}" has a value that is not a number (use null for a gap; convert CSV strings with Number)`);
			if (series.color && !COLORS.includes(series.color)) fail(`series "${series.name}" color "${series.color}" is not one of ${COLORS.join(", ")}`);
		}
		if (spec.marks !== undefined && !Array.isArray(spec.marks)) fail("marks must be an array of { y, label } or { x, label }");
		for (const mark of spec.marks ?? []) {
			const atValue = Number.isFinite(mark?.y);
			const atLabel = mark?.x !== undefined;
			if (atValue === atLabel) fail(`a mark needs either y (a value) or x (one of the x labels); got ${JSON.stringify(mark)}`);
			if (atLabel && !spec.x.includes(mark.x)) fail(`mark x "${mark.x}" is not one of the x labels`);
			if (atLabel && spec.type === "hbar") fail("an hbar chart lists categories down the side, so a mark takes y (a value), not x");
		}
	}

	function draw(host, spec) {
		const type = spec.type ?? "line";
		const yAxis = spec.y ?? {};
		// Decimals follow the axis step (set below, once the scale is known): values of 0.001 to 0.004 are not all "0".
		let digits = 2;
		const format = yAxis.format ?? ((v) => `${new Intl.NumberFormat("en", { maximumFractionDigits: digits }).format(v)}${yAxis.unit ?? ""}`);
		// Automatic colours skip the ones a series asked for by name, so no two series share a colour by accident.
		const named = new Set(spec.series.map((s) => s.color).filter(Boolean));
		const free = COLORS.filter((color) => !named.has(color));
		let nextFree = 0;
		const series = spec.series.map((s) => {
			const turn = nextFree;
			const color = `var(--${s.color ?? (free.length ? free[nextFree++ % free.length] : COLORS[nextFree++ % COLORS.length])})`;
			// Past the last free colour they repeat: lines of the second round are dashed, so two lines never look the same.
			return { ...s, color, dashed: s.dashed ?? (!s.color && turn >= Math.max(free.length, 1)) };
		});
		if (spec.series.length > COLORS.length) console.error(`pv.chart: ${spec.series.length} series and ${COLORS.length} colours, so colours repeat${type === "line" ? " (the repeats are drawn dashed)" : ""} and the reader cannot tell every series apart. Show the few that matter and sum the rest as "Other", or draw one small chart per series.`);
		const valueMarks = (spec.marks ?? []).filter((m) => Number.isFinite(m.y));
		const eventMarks = (spec.marks ?? []).filter((m) => m.x !== undefined);
		const all = series.flatMap((s) => s.values.filter((v) => v !== null)).concat(valueMarks.map((m) => m.y));
		const low = yAxis.min ?? Math.min(0, ...all);
		const high = yAxis.max ?? Math.max(...all);
		const scale = ticks(low, high === low ? low + 1 : high);
		// One decimal more than the step needs, so a value between two ticks does not read as the tick.
		digits = Math.min(12, Math.max(2, Math.ceil(-Math.log10(scale.step) - 1e-9) + 1));
		let min = Math.min(low, scale.values[0]);
		const max = Math.max(high, scale.values.at(-1) + (scale.values.at(-1) < high ? scale.step : 0));
		if (scale.values.at(-1) < max) scale.values.push(scale.values.at(-1) + scale.step);

		// Drawn at the figure's real width, so text keeps its size in a narrow tile too.
		const width = Math.max(240, Math.round(host.clientWidth || 720));
		host.querySelectorAll("[data-pv-chart-part]").forEach((node) => node.remove());

		if (type === "hbar") return hbars(host, spec, series, format, width, Math.min(0, low), max, valueMarks);

		const height = spec.height ?? 320;
		// A bar below zero carries its value under its end: keep that clear of the x labels.
		if (type === "bar" && yAxis.min === undefined && all.some((v) => v < 0)) {
			const lowest = Math.min(...all);
			while ((lowest - min) / (max - min) * (height - 56) < 24) { min -= scale.step; scale.values.unshift(Math.round(min / scale.step) * scale.step || 0); }
		}
		// A long series name is cut at the line's end (and whole in the tooltip and the table) so the plot keeps its width.
		const endMax = Math.round(width * 0.28);
		const endName = (name) => {
			if (measure(name, "600 14px") <= endMax) return name;
			let cut = String(name);
			while (cut.length > 3 && measure(`${cut}…`, "600 14px") > endMax) cut = cut.slice(0, -1);
			return `${cut.trimEnd()}…`;
		};
		const endLabels = type === "line" ? Math.max(...series.map((s) => measure(endName(s.name), "600 14px"))) + 16 : 12;
		const left = Math.max(...scale.values.map((v) => measure(format(v)))) + 16;
		const plot = { x: left, y: 0, w: width - left - endLabels, h: 0 };
		const band = plot.w / spec.x.length;
		const X = (i) => (type === "line" ? plot.x + (spec.x.length === 1 ? plot.w / 2 : (i / (spec.x.length - 1)) * plot.w) : plot.x + band * (i + 0.5));
		// Event names sit above the plot, each beside the top of its own rule. A name takes the lowest row
		// where it prints over no other name, where its rule (which rises through the rows below it) passes
		// through no other name, and where no rule already drawn higher passes through it. Placed from the
		// right, the later event keeps the row next to the plot and the earlier one steps up, so its rule
		// rises to the left of the names below it.
		const events = eventMarks.map((mark) => {
			const x = X(spec.x.indexOf(mark.x));
			if (!mark.label) return { mark, x, row: 0 };
			const w = measure(mark.label, "600 14px");
			const right = x + w + 6 > plot.x + plot.w;
			return { mark, x, w, right, row: 0 };
		});
		const laid = [];
		for (const event of events.filter((item) => item.mark.label).sort((a, b) => b.x - a.x)) {
			const span = (row) => { const from = event.right ? Math.max(event.x, event.w) - event.w : event.x + (row ? 6 : 0); return [from, from + event.w]; };
			const clear = (row) => {
				const [from, to] = span(row);
				return laid.every((other) => {
					if (other.row === row) return from > other.to + 10 || to < other.from - 10;
					if (other.row < row) return event.x < other.from - 4 || event.x > other.to + 4;
					return other.x < from - 4 || other.x > to + 4;
				});
			};
			let row = 0;
			while (!clear(row) && row < events.length) row++;
			event.row = row;
			laid.push({ x: event.x, row, from: span(row)[0], to: span(row)[1] });
		}
		const rows = { length: laid.length ? Math.max(...laid.map((item) => item.row)) + 1 : 0 };
		const top = (yAxis.label || rows.length ? 34 : 16) + Math.max(0, rows.length - 1) * 20;
		plot.y = top;
		plot.h = height - top - 40;
		const svg = el("svg", { class: "pv-chart", viewBox: `0 0 ${width} ${height}`, width, height, role: "img", "aria-label": spec.label ?? series.map((s) => s.name).join(", "), "data-pv-chart-part": "" });
		const Y = (v) => plot.y + plot.h - ((v - min) / (max - min)) * plot.h;

		if (yAxis.label) el("text", { class: "pv-chart-tick", x: 0, y: eventMarks.some((m) => m.label) && plot.x < measure(yAxis.label) + 12 ? 12 : 16 }, svg).textContent = yAxis.label;
		for (const v of scale.values) {
			el("line", { class: "pv-chart-grid", x1: plot.x, x2: plot.x + plot.w, y1: Y(v), y2: Y(v) }, svg);
			el("text", { class: "pv-chart-tick", "data-pv-axis": "value", x: plot.x - 10, y: Y(v) + 5, "text-anchor": "end" }, svg).textContent = format(v);
		}
		el("line", { class: "pv-chart-axis", x1: plot.x, x2: plot.x + plot.w, y1: Y(Math.max(min, 0)), y2: Y(Math.max(min, 0)) }, svg);
		// As many x labels as fit without touching; always the first and the last.
		const widest = Math.max(...spec.x.map((label) => measure(label))) + 14;
		// A first label wider than the room to its left is moved right, so the next one needs that much more room.
		const shove = type === "line" ? 0 : Math.max(0, measure(spec.x[0]) / 2 - (plot.x + band / 2));
		const every = Math.max(1, Math.ceil((widest + shove) / (type === "line" ? plot.w / Math.max(1, spec.x.length - 1) : band)));
		// Bars over a sequence (days, weeks, numbers) can skip labels; bars over named categories cannot.
		if (type === "bar" && every > 1 && spec.x.filter((label) => String(label).length <= 10 && /\d/.test(String(label))).length < spec.x.length / 2 && !host.dataset.pvChartSaid) {
			host.dataset.pvChartSaid = "1";
			const longest = spec.x.reduce((a, b) => (String(b).length > String(a).length ? b : a));
			console.error(`pv.chart: ${spec.x.length} category names do not fit under their bars at ${width}px (the longest is "${longest}"), so only every ${every}${every === 2 ? "nd" : every === 3 ? "rd" : "th"} is shown. Use type: "hbar", which gives names their own column, or shorten the names`);
		}
		spec.x.forEach((label, i) => {
			const last = i === spec.x.length - 1;
			if (i % every !== 0 && !last) return;
			if (last && i % every !== 0 && (spec.x.length - 1) % every !== 0 && X(i) - X(i - (i % every)) < widest) return;
			const anchor = type === "line" ? (i === 0 ? "start" : last ? "end" : "middle") : "middle";
			// A centred label never runs off either edge of the drawing.
			const half = measure(label) / 2;
			const x = anchor === "middle" ? Math.min(Math.max(X(i), half), width - half) : X(i);
			el("text", { class: "pv-chart-tick", x, y: plot.y + plot.h + 24, "text-anchor": anchor }, svg).textContent = label;
		});
		for (const mark of valueMarks) {
			el("line", { class: "pv-chart-mark", x1: plot.x, x2: plot.x + plot.w, y1: Y(mark.y), y2: Y(mark.y) }, svg);
			if (!mark.label) continue;
			// Above its line, unless another mark's line runs there (two thresholds close together): then below.
			const at = Y(mark.y);
			const crowded = (from, to) => valueMarks.some((other) => other !== mark && Y(other.y) > from && Y(other.y) < to);
			const above = !crowded(at - 24, at - 2) && at - 22 >= 0;
			el("text", { class: "pv-chart-label", x: plot.x + 8, y: above || crowded(at + 2, at + 24) ? at - 8 : at + 19 }, svg).textContent = mark.label;
		}
		// An event on the x axis: a vertical rule with its name above the plot.
		for (const { mark, x, w, right, row } of events) {
			// The rule rises to its own name, so a name in an upper row is still tied to its line.
			el("line", { class: "pv-chart-mark", x1: x, x2: x, y1: mark.label ? plot.y - row * 20 : plot.y, y2: plot.y + plot.h }, svg);
			if (!mark.label) continue;
			el("text", { class: "pv-chart-label", x: right ? Math.max(x, w) : x + (row ? 6 : 0), y: plot.y - 8 - row * 20, "text-anchor": right ? "end" : "start" }, svg).textContent = mark.label;
		}

		if (type === "line") {
			const ends = [];
			for (const s of series) {
				let d = "";
				let pen = false;
				s.values.forEach((v, i) => {
					if (v === null) { pen = false; return; }
					d += `${pen ? "L" : "M"}${X(i).toFixed(1)},${Y(v).toFixed(1)}`;
					pen = true;
				});
				el("path", { class: `pv-chart-line${s.dashed ? " is-dashed" : ""}`, d, stroke: s.color }, svg);
				const lastIndex = s.values.findLastIndex((v) => v !== null);
				if (lastIndex < 0) continue;
				if (spec.x.length <= 24) s.values.forEach((v, i) => v !== null && (el("circle", { class: "pv-chart-point", cx: X(i), cy: Y(v), r: 4, fill: s.color }, svg).append(Object.assign(document.createElementNS(NS, "title"), { textContent: `${s.name}, ${spec.x[i]}: ${format(v)}` }))));
				else el("circle", { class: "pv-chart-point", cx: X(lastIndex), cy: Y(s.values[lastIndex]), r: 4, fill: s.color }, svg);
				ends.push({ s, x: X(lastIndex), y: Y(s.values[lastIndex]) });
			}
			// Direct labels at the line ends, pushed apart so they never share a line of text.
			ends.sort((a, b) => a.y - b.y);
			for (let i = 1; i < ends.length; i++) if (ends[i].y - ends[i - 1].y < 18) ends[i].y = ends[i - 1].y + 18;
			const overflow = ends.length ? Math.max(0, ends.at(-1).y - (plot.y + plot.h)) : 0;
			for (const end of ends) {
				const text = el("text", { class: "pv-chart-label", x: plot.x + plot.w + 10, y: end.y - overflow + 5, fill: end.s.color, style: `fill:${end.s.color}` }, svg);
				text.textContent = endName(end.s.name);
				if (text.textContent !== end.s.name) text.append(Object.assign(document.createElementNS(NS, "title"), { textContent: end.s.name }));
			}
		} else {
			const gap = Math.min(band * 0.25, 28);
			const bar = (band - gap) / series.length;
			const base = Y(Math.max(min, 0));
			// Values are printed on every bar or on none: a value on some bars only reads as if the others had none. The table has them all.
			const valued = series.every((s) => s.values.every((v) => v === null || measure(format(v)) + 4 <= bar));
			series.forEach((s, k) => s.values.forEach((v, i) => {
				if (v === null) return;
				const x = plot.x + band * i + gap / 2 + bar * k;
				const y = Math.min(Y(v), base);
				el("rect", { x: x + 1, y, width: Math.max(1, bar - 2), height: Math.max(1, Math.abs(Y(v) - base)), rx: 2, fill: s.color }, svg).append(Object.assign(document.createElementNS(NS, "title"), { textContent: `${s.name}, ${spec.x[i]}: ${format(v)}` }));
				if (valued) el("text", { class: "pv-chart-value", x: x + bar / 2, y: (v >= 0 ? y : y + Math.abs(Y(v) - base)) + (v >= 0 ? -6 : 18), "text-anchor": "middle" }, svg).textContent = format(v);
			}));
		}
		host.querySelector("figcaption") ? host.querySelector("figcaption").before(svg) : host.append(svg);
		if (type === "bar" && series.length > 1) legend(svg, series);
		table(host, spec, series, format);
	}

	/**
	 * Horizontal bars: the form for ranked categories with long names. Several series are drawn as a
	 * group of bars per category, with a legend. Values below zero run left of a zero line.
	 */
	function hbars(host, spec, series, format, width, low, high, marks) {
		const many = series.length > 1;
		const bar = many ? 18 : 22;
		const row = bar * series.length + (many ? 14 : 12);
		const names = Math.min(width * 0.4, Math.max(...spec.x.map((label) => measure(label))) + 14);
		const values = Math.max(...series.flatMap((s) => s.values.map((v) => measure(format(v ?? 0))))) + 14;
		const top = marks.some((m) => m.label) ? 26 : 0;
		const height = top + spec.x.length * row + 8;
		const svg = el("svg", { class: "pv-chart", viewBox: `0 0 ${width} ${height}`, width, height, role: "img", "aria-label": spec.label ?? series.map((s) => s.name).join(", "), "data-pv-chart-part": "" });
		const min = Math.min(low, ...series.flatMap((s) => s.values.filter((v) => v !== null)), 0);
		const max = Math.max(high, 0) || 1;
		// Room for a value label at each end that has bars.
		const leftPad = min < 0 ? values : 0;
		const room = Math.max(40, width - names - values - leftPad);
		const X = (v) => names + leftPad + ((v - min) / (max - min)) * room;
		spec.x.forEach((label, i) => {
			const y = top + i * row + 6;
			const text = el("text", { class: "pv-chart-tick", x: names - 12, y: y + (bar * series.length) / 2 + 5, "text-anchor": "end" }, svg);
			text.textContent = label;
			// A name longer than its column is cut with an ellipsis and kept whole in a tooltip.
			if (measure(label) > names - 14) {
				let cut = label;
				while (cut.length > 3 && measure(`${cut}…`) > names - 14) cut = cut.slice(0, -1);
				text.textContent = `${cut}…`;
				text.append(Object.assign(document.createElementNS(NS, "title"), { textContent: label }));
			}
			series.forEach((s, k) => {
				const v = s.values[i];
				if (v === null || v === undefined) return;
				const from = Math.min(X(0), X(v));
				const w = Math.max(2, Math.abs(X(v) - X(0)));
				const by = y + k * bar;
				el("rect", { x: from, y: by, width: w, height: bar - (many ? 3 : 0), rx: 2, fill: s.color }, svg).append(Object.assign(document.createElementNS(NS, "title"), { textContent: `${s.name}, ${label}: ${format(v)}` }));
				el("text", { class: "pv-chart-value", x: v < 0 ? from - 8 : from + w + 8, y: by + (bar - (many ? 3 : 0)) / 2 + 5, "text-anchor": v < 0 ? "end" : "start" }, svg).textContent = format(v);
			});
		});
		if (min < 0) el("line", { class: "pv-chart-axis", x1: X(0), x2: X(0), y1: top + 2, y2: height - 4 }, svg);
		for (const mark of marks) {
			if (mark.y < min || mark.y > max) continue;
			el("line", { class: "pv-chart-mark", x1: X(mark.y), x2: X(mark.y), y1: top + 2, y2: height - 4 }, svg);
			if (!mark.label) continue;
			const w = measure(mark.label, "600 14px");
			const right = X(mark.y) + w / 2 > width;
			el("text", { class: "pv-chart-label", x: right ? width - 2 : Math.max(w / 2, X(mark.y)), y: 16, "text-anchor": right ? "end" : "middle" }, svg).textContent = mark.label;
		}
		host.querySelector("figcaption") ? host.querySelector("figcaption").before(svg) : host.append(svg);
		if (many) legend(svg, series);
		table(host, spec, series, format);
	}

	function legend(svg, series) {
		const list = document.createElement("p");
		list.className = "pv-legend";
		list.dataset.pvChartPart = "";
		for (const s of series) {
			const item = document.createElement("span");
			const swatch = document.createElement("i");
			// Drawn as a border: browsers leave backgrounds out when printing.
			swatch.style.cssText = `display:inline-block;box-sizing:border-box;width:12px;height:12px;border-radius:2px;margin-right:6px;border:6px solid ${s.color}`;
			item.append(swatch, s.name);
			list.append(item);
		}
		svg.after(list);
	}

	/** The same numbers as a table, off screen, for a reader who cannot see the drawing. */
	function table(host, spec, series, format) {
		// The table sits in a block that is clipped to one pixel: a table itself takes the width of its text
		// whatever width it is given, and would widen the page from off screen.
		const hidden = document.createElement("div");
		hidden.className = "pv-sr";
		hidden.dataset.pvChartPart = "";
		const out = hidden.appendChild(document.createElement("table"));
		// The table keeps the class too, for style sheets and scripts that look for "table.pv-sr".
		out.className = "pv-sr";
		const head = out.createTHead().insertRow();
		head.append(Object.assign(document.createElement("th"), { textContent: "" }), ...series.map((s) => Object.assign(document.createElement("th"), { textContent: s.name })));
		const body = out.createTBody();
		spec.x.forEach((label, i) => {
			const row = body.insertRow();
			row.append(Object.assign(document.createElement("th"), { textContent: label }), ...series.map((s) => Object.assign(document.createElement("td"), { textContent: s.values[i] === null ? "" : format(s.values[i]) })));
		});
		host.append(hidden);
	}

	/** Every chart on the page, to draw again for paper. */
	const charts = new Map();
	let printing = false;
	const redrawAll = () => { for (const [host, spec] of charts) if (host.isConnected) { try { draw(host, spec); } catch {} } };

	/**
	 * Printing: a chart drawn for a 1200px screen and scaled onto paper has text 60% of the body's.
	 * Before the browser prints, the page is laid out for an instant at paper width with its print
	 * rules (html[data-pv-print], the same rules as @media print) and every chart is drawn at the
	 * width it has there; afterwards they are drawn for the screen again.
	 */
	function forPaper(width = 718) {
		const root = document.documentElement;
		const before = root.style.cssText;
		const had = "pvPrint" in root.dataset;
		root.dataset.pvPrint = "";
		root.style.cssText = `${before};width:${width}px !important;min-width:0 !important;max-width:none !important`;
		redrawAll();
		if (!had) delete root.dataset.pvPrint;
		root.style.cssText = before;
	}
	addEventListener("beforeprint", () => { printing = true; forPaper(); });
	addEventListener("afterprint", () => { printing = false; redrawAll(); });

	function chart(target, spec) {
		const host = typeof target === "string" ? document.querySelector(target) : target;
		if (!host) throw new Error(`pv.chart: no element matches ${target}`);
		validate(spec);
		host.dataset.pvChart = "pending";
		draw(host, spec);
		host.dataset.pvChart = "drawn";
		const known = charts.has(host);
		charts.set(host, spec);
		if (known) return host;
		let last = host.clientWidth;
		let timer;
		new ResizeObserver(() => {
			if (printing || Math.abs(host.clientWidth - last) < 8) return;
			last = host.clientWidth;
			clearTimeout(timer);
			timer = setTimeout(() => { if (!printing) draw(host, charts.get(host)); }, 60);
		}).observe(host);
		return host;
	}

	window.pv = Object.assign(window.pv ?? {}, { chart, __chartsFor: (paper) => (paper ? redrawAll() : redrawAll()) });
})();
