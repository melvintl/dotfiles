/*
 * pv.chart(target, spec): a line or bar chart as inline SVG, drawn from the page's tokens.
 * No library and no network: the chart is in the saved file.
 *
 *   pv.chart("#latency", {
 *     type: "line",                       // "line" | "bar" | "hbar"
 *     x: ["Mon", "Tue", "Wed"],           // category or time labels, one per value
 *     series: [{ name: "p95", values: [212, 240, 198], color: "blue", dashed: false }],
 *     y: { label: "ms", min: 0, max: 300, unit: " ms", format: (v) => String(v) },
 *     marks: [{ y: 250, label: "budget 250 ms" }],   // a reference line
 *     label: "p95 latency fell after the cache change",   // what the chart shows, for screen readers
 *     height: 320,
 *   });
 *
 * Lines are labelled at their right end, bars carry their value, so no legend lookup is
 * needed; a legend appears only for grouped bars. All text is 14px at any width because
 * the drawing is made at the figure's real width and redrawn when that changes. The
 * numbers are also written as a table for screen readers.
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
		for (let v = Math.ceil(min / step) * step; v <= max + step * 1e-6; v += step) out.push(Math.round(v / step) * step);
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
	}

	function draw(host, spec) {
		const type = spec.type ?? "line";
		const yAxis = spec.y ?? {};
		const format = yAxis.format ?? ((v) => `${new Intl.NumberFormat("en", { maximumFractionDigits: 2 }).format(v)}${yAxis.unit ?? ""}`);
		const series = spec.series.map((s, i) => ({ ...s, color: `var(--${s.color ?? COLORS[i % COLORS.length]})` }));
		const all = series.flatMap((s) => s.values.filter((v) => v !== null)).concat((spec.marks ?? []).map((m) => m.y));
		const low = yAxis.min ?? Math.min(0, ...all);
		const high = yAxis.max ?? Math.max(...all);
		const scale = ticks(low, high === low ? low + 1 : high);
		const min = Math.min(low, scale.values[0]);
		const max = Math.max(high, scale.values.at(-1) + (scale.values.at(-1) < high ? scale.step : 0));
		if (scale.values.at(-1) < max) scale.values.push(scale.values.at(-1) + scale.step);

		const width = Math.max(360, Math.round(host.clientWidth || 720));
		host.querySelectorAll("[data-pv-chart-part]").forEach((node) => node.remove());

		if (type === "hbar") return hbars(host, spec, series, format, width, max);

		const height = spec.height ?? 320;
		const endLabels = type === "line" ? Math.max(...series.map((s) => measure(s.name, "600 14px"))) + 16 : 12;
		const left = Math.max(...scale.values.map((v) => measure(format(v)))) + 16;
		const top = yAxis.label ? 34 : 16;
		const plot = { x: left, y: top, w: width - left - endLabels, h: height - top - 40 };
		const svg = el("svg", { class: "pv-chart", viewBox: `0 0 ${width} ${height}`, width, height, role: "img", "aria-label": spec.label ?? series.map((s) => s.name).join(", "), "data-pv-chart-part": "" });
		const Y = (v) => plot.y + plot.h - ((v - min) / (max - min)) * plot.h;
		const band = plot.w / spec.x.length;
		const X = (i) => (type === "line" ? plot.x + (spec.x.length === 1 ? plot.w / 2 : (i / (spec.x.length - 1)) * plot.w) : plot.x + band * (i + 0.5));

		if (yAxis.label) el("text", { class: "pv-chart-tick", x: 0, y: 16 }, svg).textContent = yAxis.label;
		for (const v of scale.values) {
			el("line", { class: "pv-chart-grid", x1: plot.x, x2: plot.x + plot.w, y1: Y(v), y2: Y(v) }, svg);
			el("text", { class: "pv-chart-tick", x: plot.x - 10, y: Y(v) + 5, "text-anchor": "end" }, svg).textContent = format(v);
		}
		el("line", { class: "pv-chart-axis", x1: plot.x, x2: plot.x + plot.w, y1: Y(Math.max(min, 0)), y2: Y(Math.max(min, 0)) }, svg);
		// As many x labels as fit without touching; always the first and the last.
		const widest = Math.max(...spec.x.map((label) => measure(label))) + 14;
		const every = Math.max(1, Math.ceil(widest / (type === "line" ? plot.w / Math.max(1, spec.x.length - 1) : band)));
		spec.x.forEach((label, i) => {
			const last = i === spec.x.length - 1;
			if (i % every !== 0 && !last) return;
			if (last && i % every !== 0 && (spec.x.length - 1) % every !== 0 && X(i) - X(i - (i % every)) < widest) return;
			const anchor = type === "line" ? (i === 0 ? "start" : last ? "end" : "middle") : "middle";
			el("text", { class: "pv-chart-tick", x: X(i), y: plot.y + plot.h + 24, "text-anchor": anchor }, svg).textContent = label;
		});
		for (const mark of spec.marks ?? []) {
			el("line", { class: "pv-chart-mark", x1: plot.x, x2: plot.x + plot.w, y1: Y(mark.y), y2: Y(mark.y) }, svg);
			if (mark.label) el("text", { class: "pv-chart-label", x: plot.x + 8, y: Y(mark.y) - 8 }, svg).textContent = mark.label;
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
			for (const end of ends) el("text", { class: "pv-chart-label", x: plot.x + plot.w + 10, y: end.y - overflow + 5, fill: end.s.color, style: `fill:${end.s.color}` }, svg).textContent = end.s.name;
		} else {
			const gap = Math.min(band * 0.25, 28);
			const bar = (band - gap) / series.length;
			const base = Y(Math.max(min, 0));
			series.forEach((s, k) => s.values.forEach((v, i) => {
				if (v === null) return;
				const x = plot.x + band * i + gap / 2 + bar * k;
				const y = Math.min(Y(v), base);
				el("rect", { x: x + 1, y, width: Math.max(1, bar - 2), height: Math.max(1, Math.abs(Y(v) - base)), rx: 2, fill: s.color }, svg).append(Object.assign(document.createElementNS(NS, "title"), { textContent: `${s.name}, ${spec.x[i]}: ${format(v)}` }));
				if (measure(format(v)) + 4 <= bar) el("text", { class: "pv-chart-value", x: x + bar / 2, y: (v >= 0 ? y : y + Math.abs(Y(v) - base)) + (v >= 0 ? -6 : 18), "text-anchor": "middle" }, svg).textContent = format(v);
			}));
		}
		host.querySelector("figcaption") ? host.querySelector("figcaption").before(svg) : host.append(svg);
		if (type === "bar" && series.length > 1) legend(svg, series);
		table(host, spec, series, format);
	}

	/** Horizontal bars: the form for ranked categories with long names. One series. */
	function hbars(host, spec, series, format, width, max) {
		const s = series[0];
		const row = 34;
		const names = Math.min(width * 0.4, Math.max(...spec.x.map((label) => measure(label))) + 14);
		const values = Math.max(...s.values.map((v) => measure(format(v ?? 0)))) + 14;
		const height = spec.x.length * row + 8;
		const svg = el("svg", { class: "pv-chart", viewBox: `0 0 ${width} ${height}`, width, height, role: "img", "aria-label": spec.label ?? s.name, "data-pv-chart-part": "" });
		const room = width - names - values;
		spec.x.forEach((label, i) => {
			const y = i * row + 6;
			const v = s.values[i] ?? 0;
			const w = Math.max(2, (v / (max || 1)) * room);
			const text = el("text", { class: "pv-chart-tick", x: names - 12, y: y + 17, "text-anchor": "end" }, svg);
			text.textContent = label;
			// A name longer than its column is cut with an ellipsis and kept whole in a tooltip.
			if (measure(label) > names - 14) {
				let cut = label;
				while (cut.length > 3 && measure(`${cut}…`) > names - 14) cut = cut.slice(0, -1);
				text.textContent = `${cut}…`;
				text.append(Object.assign(document.createElementNS(NS, "title"), { textContent: label }));
			}
			el("rect", { x: names, y, width: w, height: row - 12, rx: 2, fill: s.color }, svg);
			el("text", { class: "pv-chart-value", x: names + w + 8, y: y + 17 }, svg).textContent = format(v);
		});
		host.querySelector("figcaption") ? host.querySelector("figcaption").before(svg) : host.append(svg);
		table(host, spec, series, format);
	}

	function legend(svg, series) {
		const list = document.createElement("p");
		list.className = "pv-legend";
		list.dataset.pvChartPart = "";
		for (const s of series) {
			const item = document.createElement("span");
			const swatch = document.createElement("i");
			swatch.style.cssText = `display:inline-block;width:12px;height:12px;border-radius:2px;margin-right:6px;background:${s.color}`;
			item.append(swatch, s.name);
			list.append(item);
		}
		svg.after(list);
	}

	/** The same numbers as a table, off screen, for a reader who cannot see the drawing. */
	function table(host, spec, series, format) {
		const out = document.createElement("table");
		out.className = "pv-sr";
		out.dataset.pvChartPart = "";
		const head = out.createTHead().insertRow();
		head.append(Object.assign(document.createElement("th"), { textContent: "" }), ...series.map((s) => Object.assign(document.createElement("th"), { textContent: s.name })));
		const body = out.createTBody();
		spec.x.forEach((label, i) => {
			const row = body.insertRow();
			row.append(Object.assign(document.createElement("th"), { textContent: label }), ...series.map((s) => Object.assign(document.createElement("td"), { textContent: s.values[i] === null ? "" : format(s.values[i]) })));
		});
		host.append(out);
	}

	function chart(target, spec) {
		const host = typeof target === "string" ? document.querySelector(target) : target;
		if (!host) throw new Error(`pv.chart: no element matches ${target}`);
		validate(spec);
		host.dataset.pvChart = "pending";
		draw(host, spec);
		host.dataset.pvChart = "drawn";
		let last = host.clientWidth;
		let timer;
		new ResizeObserver(() => {
			if (Math.abs(host.clientWidth - last) < 8) return;
			last = host.clientWidth;
			clearTimeout(timer);
			timer = setTimeout(() => draw(host, spec), 60);
		}).observe(host);
		return host;
	}

	window.pv = Object.assign(window.pv ?? {}, { chart });
})();
