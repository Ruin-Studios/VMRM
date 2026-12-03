export type Img = { w: number, h: number, px: number[] };

export type Line = {
    kind: "edge" | "ridge",
    axis: "row" | "col",
    pos: number,
    from: number,
    len: number,
    sign: number,
    z: number,
    strength: number
};

export type Seam = { axis: "row" | "col", ratio: number, z: number, bad: boolean };

export type PairCheck = { right: number, left: number, ratio: number, z: number, bad: boolean };

export type Band = { axis: "row" | "col" | "diag", dir: [number, number], from: number, len: number, sign: number, channel: "lightness" | "chroma", amp: number, z: number };

export type Wave = { fx: number, fy: number, channel: "lightness" | "chroma", ratio: number };

export type SeamReport = {
    w: number,
    h: number,
    noise: number,
    lines: Line[],
    seams: Seam[],
    pairs: PairCheck[],
    bands: Band[],
    waves: Wave[],
    structure: number,
    blotch: number[],
    score: number
};

export const EDGE_NAMES = ["Top", "Right", "Bottom", "Left"];

function chroma(v: number) {
    if ((v & 255) < 128) return NaN;
    const f = (c: number) => { c /= 255; return c <= .04045 ? c / 12.92 : ((c + .055) / 1.055) ** 2.4; };
    const r = f(v >>> 24), g = f((v >>> 16) & 255), b = f((v >>> 8) & 255);
    const l = Math.cbrt(.4122214708 * r + .5363325363 * g + .0514459929 * b);
    const m = Math.cbrt(.2119034982 * r + .6806995451 * g + .1073969566 * b);
    const s = Math.cbrt(.0883024619 * r + .2817188376 * g + .6299787005 * b);
    return Math.hypot(1.9779984951 * l - 2.428592205 * m + .4505937099 * s, .0259040371 * l + .7827717662 * m - .808675766 * s);
}

function std(a: number[]) {
    const v = a.filter(Number.isFinite);
    if (v.length < 2) return 0;
    const m = v.reduce((s, x) => s + x, 0) / v.length;
    return Math.sqrt(v.reduce((s, x) => s + (x - m) ** 2, 0) / (v.length - 1));
}

function lowFrequency(F: number[], w: number, h: number, channel: "lightness" | "chroma", max = 2) {
    const fin = F.filter(Number.isFinite);
    const mean = fin.reduce((s, x) => s + x, 0) / Math.max(1, fin.length);
    const sd = Math.max(std(F), 1e-4);
    const waves: Wave[] = [];
    const lp = new Array(w * h).fill(0);
    for (let fy = 0; fy <= max; fy++) for (let fx = -max; fx <= max; fx++) {
        if (fy === 0 && fx <= 0) continue;
        let re = 0, im = 0;
        for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
            const v = F[y * w + x];
            if (!Number.isFinite(v)) continue;
            const a = -2 * Math.PI * (fx * x / w + fy * y / h);
            re += (v - mean) * Math.cos(a);
            im += (v - mean) * Math.sin(a);
        }
        re *= 2 / (w * h);
        im *= 2 / (w * h);
        const amp = Math.hypot(re, im);
        waves.push({ fx, fy, channel, ratio: Math.round(amp / sd * 100) / 100 });
        for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
            const a = 2 * Math.PI * (fx * x / w + fy * y / h);
            lp[y * w + x] += (re * Math.cos(a) - im * Math.sin(a)) / sd;
        }
    }
    return { waves, lp };
}

export const STRIPE_LIMIT = { lightness: .008, chroma: .008 };

export const LINE_DIRS: [number, number][] = [[1, 0], [0, 1], [1, 1], [1, -1], [1, 2], [2, 1], [1, -2], [2, -1], [1, 3], [3, 1], [1, -3], [3, -1]];

export function lineDirs(w: number, h: number) {
    return w === h ? LINE_DIRS : LINE_DIRS.slice(0, 2);
}

export function lineOf(a: number, b: number, x: number, y: number, w: number, h: number) {
    const m = a ? w : h;
    return (((a * x + b * y) % m) + m) % m;
}

function bandsOf(F: number[], w: number, h: number, channel: "lightness" | "chroma"): Band[] {
    const fin = F.filter(Number.isFinite);
    const mean = fin.reduce((s, x) => s + x, 0) / Math.max(1, fin.length);
    const limit = STRIPE_LIMIT[channel];
    const out: Band[] = [];
    for (const dir of lineDirs(w, h)) {
        const [a, b] = dir;
        const axis = !a ? "row" : !b ? "col" : "diag";
        const n = a ? w : h;
        const sum = new Array(n).fill(0), cnt = new Array(n).fill(0), all = new Array(n).fill(0);
        for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
            const c = lineOf(a, b, x, y, w, h), v = F[y * w + x];
            all[c]++;
            if (Number.isFinite(v)) { sum[c] += v; cnt[c]++; }
        }
        const p = sum.map((s, i) => cnt[i] >= all[i] / 2 ? s / cnt[i] - mean : 0);
        const found: Band[] = [];
        for (let len = 1; len <= Math.min(3, n - 1); len++) for (let from = 0; from < n; from++) {
            const vals = Array.from({ length: len }, (_, k) => p[(from + k) % n]);
            const g = vals.reduce((s, v) => s + v, 0) / len;
            if (Math.abs(g) < limit || vals.some(v => Math.sign(v) !== Math.sign(g))) continue;
            const amp = Math.abs(g);
            found.push({ axis, dir, from, len, sign: Math.sign(g), channel, amp: Math.round(amp * 1000) / 1000, z: Math.round(amp * Math.sqrt(len) / limit * 30) / 10 });
        }
        found.sort((x, y) => y.z - x.z);
        const used = new Set<number>();
        for (const f of found) {
            const cells = Array.from({ length: f.len }, (_, k) => (f.from + k) % n);
            if (cells.some(c => used.has(c))) continue;
            cells.forEach(c => used.add(c));
            out.push(f);
        }
    }
    return out;
}

function lightness(v: number) {
    if ((v & 255) < 128) return NaN;
    const f = (c: number) => { c /= 255; return c <= .04045 ? c / 12.92 : ((c + .055) / 1.055) ** 2.4; };
    const r = f(v >>> 24), g = f((v >>> 16) & 255), b = f((v >>> 8) & 255);
    const l = Math.cbrt(.4122214708 * r + .5363325363 * g + .0514459929 * b);
    const m = Math.cbrt(.2119034982 * r + .6806995451 * g + .1073969566 * b);
    const s = Math.cbrt(.0883024619 * r + .2817188376 * g + .6299787005 * b);
    return .2104542553 * l + .793617785 * m - .0040720468 * s;
}

function median(a: number[]) {
    const v = a.filter(x => Number.isFinite(x)).sort((x, y) => x - y);
    if (!v.length) return 0;
    const m = v.length >> 1;
    return v.length % 2 ? v[m] : (v[m - 1] + v[m]) / 2;
}

function robust(values: number[]) {
    const med = median(values);
    const mad = median(values.map(v => Math.abs(v - med))) * 1.4826;
    return { med, spread: Math.max(mad, med * .15, 1e-4) };
}

function rotateL(L: number[], w: number, h: number, k: number): { L: number[], w: number, h: number } {
    k &= 3;
    if (!k) return { L, w, h };
    const W = k & 1 ? h : w, H = k & 1 ? w : h;
    const out = new Array(W * H);
    for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
        let sx: number, sy: number;
        if (k === 1) { sx = y; sy = h - 1 - x; }
        else if (k === 2) { sx = w - 1 - x; sy = h - 1 - y; }
        else { sx = w - 1 - y; sy = x; }
        out[y * W + x] = L[sy * w + sx];
    }
    return { L: out, w: W, h: H };
}

function windowed(d: number[], win: number) {
    const n = d.length;
    let best = 0, at = 0;
    for (let s = 0; s < n; s++) {
        let sum = 0, cnt = 0;
        for (let i = 0; i < win; i++) {
            const v = d[(s + i) % n];
            if (Number.isFinite(v)) { sum += v; cnt++; }
        }
        if (cnt < win * .75) continue;
        const c = Math.abs(sum) / win;
        if (c > best) { best = c; at = s; }
    }
    return { best, at };
}

function extend(d: number[], at: number, win: number, noise: number) {
    const n = d.length;
    let sum = 0;
    for (let i = 0; i < win; i++) sum += d[(at + i) % n] || 0;
    const sign = Math.sign(sum) || 1;
    const ok = (v: number) => Number.isFinite(v) && v * sign > noise * .35;
    let from = at, len = win;
    while (len < n && ok(d[(from - 1 + n) % n])) { from = (from - 1 + n) % n; len++; }
    while (len < n && ok(d[(from + len) % n])) len++;
    return { from, len, sign };
}

export function checkTiling(img: Img, rotate = true): SeamReport {
    const { w, h } = img;
    const L = img.px.map(lightness);
    const at = (x: number, y: number) => L[((y % h) + h) % h * w + ((x % w) + w) % w];
    const all: number[] = [];
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
        if (x > 0) all.push(Math.abs(at(x, y) - at(x - 1, y)));
        if (y > 0) all.push(Math.abs(at(x, y) - at(x, y - 1)));
    }
    const noise = Math.max(median(all), .004);

    type Cand = { kind: "edge" | "ridge", axis: "row" | "col", pos: number, d: number[], win: number, best: number, at: number, mean: number };
    const cands: Cand[] = [];
    const add = (kind: "edge" | "ridge", axis: "row" | "col", pos: number, d: number[]) => {
        const win = Math.max(4, Math.round(d.length / 3));
        const { best, at: a } = windowed(d, win);
        const fin = d.filter(Number.isFinite);
        cands.push({ kind, axis, pos, d, win, best, at: a, mean: fin.length ? fin.reduce((s, v) => s + Math.abs(v), 0) / fin.length : 0 });
    };
    for (let y = 0; y < h; y++) {
        add("edge", "row", y, Array.from({ length: w }, (_, x) => at(x, y) - at(x, y - 1)));
        add("ridge", "row", y, Array.from({ length: w }, (_, x) => at(x, y) - (at(x, y - 1) + at(x, y + 1)) / 2));
    }
    for (let x = 0; x < w; x++) {
        add("edge", "col", x, Array.from({ length: h }, (_, y) => at(x, y) - at(x - 1, y)));
        add("ridge", "col", x, Array.from({ length: h }, (_, y) => at(x, y) - (at(x - 1, y) + at(x + 1, y)) / 2));
    }

    const lines: Line[] = [];
    for (const kind of ["edge", "ridge"] as const) {
        const group = cands.filter(c => c.kind === kind);
        const { med, spread } = robust(group.map(c => c.best));
        for (const c of group) {
            const z = (c.best - med) / spread;
            if (z < 3.2 || c.best < noise * .9) continue;
            const e = extend(c.d, c.at, c.win, noise);
            lines.push({ kind, axis: c.axis, pos: c.pos, from: e.from, len: e.len, sign: e.sign, z: Math.round(z * 10) / 10, strength: Math.round(c.best / noise * 10) / 10 });
        }
    }
    lines.sort((a, b) => b.z - a.z);

    const seams: Seam[] = [];
    for (const axis of ["row", "col"] as const) {
        const group = cands.filter(c => c.kind === "edge" && c.axis === axis);
        const inner = group.filter(c => c.pos !== 0).map(c => c.mean);
        const { med, spread } = robust(inner);
        const wrap = group.find(c => c.pos === 0)!.mean;
        const z = (wrap - med) / spread;
        const ratio = wrap / Math.max(med, 1e-4);
        seams.push({ axis, ratio: Math.round(ratio * 100) / 100, z: Math.round(z * 10) / 10, bad: z > 2.5 && ratio > 1.35 });
    }

    const pairs: PairCheck[] = [];
    if (rotate) {
        const square = w === h;
        const rots = (square ? [0, 1, 2, 3] : [0, 2]).map(k => ({ k, ...rotateL(L, w, h, k) }));
        const inner = cands.filter(c => c.kind === "edge" && c.pos !== 0).map(c => c.mean);
        const { med, spread } = robust(inner);
        for (const a of rots) for (const b of rots) {
            if (a.h !== b.h) continue;
            const d = Array.from({ length: a.h }, (_, y) => b.L[y * b.w] - a.L[y * a.w + a.w - 1]);
            const fin = d.filter(Number.isFinite);
            const mean = fin.length ? fin.reduce((s, v) => s + Math.abs(v), 0) / fin.length : 0;
            const z = (mean - med) / spread;
            const ratio = mean / Math.max(med, 1e-4);
            pairs.push({ right: (1 - a.k + 4) % 4, left: (3 - b.k + 4) % 4, ratio: Math.round(ratio * 100) / 100, z: Math.round(z * 10) / 10, bad: z > 2.5 && ratio > 1.35 });
        }
        pairs.sort((x, y) => y.z - x.z);
    }

    const C = img.px.map(chroma);
    const lfL = lowFrequency(L, w, h, "lightness");
    const lfC = lowFrequency(C, w, h, "chroma");
    const chromaMatters = std(C) > .012;
    const waves = [...lfL.waves, ...(chromaMatters ? lfC.waves : [])].sort((a, b) => b.ratio - a.ratio);
    const energy = (ws: Wave[]) => Math.sqrt(ws.reduce((s, x) => s + x.ratio * x.ratio * (Math.max(Math.abs(x.fx), x.fy) === 1 ? 1 : .35), 0));
    const structure = Math.round(Math.max(energy(lfL.waves), chromaMatters ? energy(lfC.waves) : 0) * 100) / 100;
    const blotch = lfL.lp.map((v, i) => chromaMatters && Math.abs(lfC.lp[i]) > Math.abs(v) ? lfC.lp[i] : v);
    const bands = [...bandsOf(L, w, h, "lightness"), ...(chromaMatters ? bandsOf(C, w, h, "chroma") : [])].sort((a, b) => b.z - a.z);

    let score = 100;
    score -= Math.max(0, structure - .6) * 80;
    for (const b of bands.slice(0, 4)) score -= Math.min(12, b.z * 2);
    for (const s of seams) if (s.bad) score -= Math.min(30, 8 + s.z * 3);
    for (const l of lines.slice(0, 6)) score -= Math.min(15, 3 + l.z * 1.2) * Math.min(1, l.len / Math.max(w, h) * 2);
    const badPairs = pairs.filter(p => p.bad).length;
    if (pairs.length) score -= Math.min(25, badPairs / pairs.length * 50);
    return { w, h, noise: Math.round(noise * 1000) / 1000, lines, seams, pairs, bands, waves, structure, blotch, score: Math.max(0, Math.round(score)) };
}

export function describeReport(r: SeamReport, rotate: boolean) {
    const out: string[] = [`Score ${r.score}/100 (higher is cleaner). Typical neighbour lightness change ${r.noise}.`];
    const axisName = (a: "row" | "col") => a === "row" ? "top↔bottom" : "left↔right";
    const level = r.structure > .8 ? "STRONG" : r.structure > .6 ? "visible" : "low";
    out.push(`Tile-scale structure ${r.structure} (${level}; under 0.6 repeats quietly). ${level === "low" ? "" : "Large light/dark or colour areas repeat every tile, so the grid shows when tiled."}`.trim());
    for (const wv of r.waves.slice(0, 3).filter(x => x.ratio > .25)) {
        const dir = wv.fx === 0 ? "horizontal bands" : wv.fy === 0 ? "vertical bands" : "diagonal bands";
        out.push(`  ${wv.channel} wave ${dir}, ${Math.max(Math.abs(wv.fx), wv.fy)}x per tile: ${wv.ratio} of the pixel spread.`);
    }
    if (r.bands.length) out.push(`STRIPES: these show as regular lines when the block is tiled (every ${r.w}px across / ${r.h}px down).`);
    for (const b of r.bands.slice(0, 6)) {
        const [a, c] = b.dir;
        const unit = b.axis === "row" ? "row" : b.axis === "col" ? "column" : `line ${a}x${c >= 0 ? "+" : "-"}${Math.abs(c)}y≡`;
        const span = b.len > 1 ? `${b.axis === "diag" ? unit : unit + "s "}${b.from}..${(b.from + b.len - 1) % (a ? r.w : r.h)}` : `${b.axis === "diag" ? unit : unit + " "}${b.from}`;
        const kind = b.axis === "row" ? "horizontal" : b.axis === "col" ? "vertical" : `diagonal (${a}:${c})`;
        out.push(`STRIPE ${kind} ${span}: ${b.channel === "lightness" ? (b.sign > 0 ? "lighter" : "darker") : (b.sign > 0 ? "more saturated" : "greyer")} across the whole tile (${b.channel} ${b.sign > 0 ? "+" : "-"}${b.amp}, visible from ${STRIPE_LIMIT[b.channel]}).`);
    }
    for (const s of r.seams) out.push(`${s.bad ? "SEAM" : "ok"} ${axisName(s.axis)} wrap: ${s.ratio}× the inner neighbour change (z ${s.z}).`);
    if (!r.lines.length) out.push(r.bands.length ? "No thin lines besides the stripes above." : "No lines or stripes found.");
    for (const l of r.lines.slice(0, 8)) {
        const where = l.axis === "row"
            ? (l.kind === "edge" ? `horizontal edge between rows ${(l.pos - 1 + r.h) % r.h} and ${l.pos}` : `horizontal line on row ${l.pos}`)
            : (l.kind === "edge" ? `vertical edge between columns ${(l.pos - 1 + r.w) % r.w} and ${l.pos}` : `vertical line on column ${l.pos}`);
        const span = l.axis === "row" ? `x ${l.from}..${(l.from + l.len - 1) % r.w}` : `y ${l.from}..${(l.from + l.len - 1) % r.h}`;
        const tone = l.kind === "edge" ? (l.sign > 0 ? (l.axis === "row" ? "lighter below" : "lighter right") : (l.axis === "row" ? "darker below" : "darker right")) : (l.sign > 0 ? "lighter line" : "darker line");
        out.push(`LINE ${where}, ${span} (${l.len}px, ${tone}, ${l.strength}× typical, z ${l.z})${l.pos === 0 ? " — on the tile border" : ""}.`);
    }
    if (rotate && r.pairs.length) {
        const bad = r.pairs.filter(p => p.bad);
        out.push(bad.length ? `Random rotation: ${bad.length}/${r.pairs.length} edge pairs show a seam. Worst: ${bad.slice(0, 4).map(p => `${EDGE_NAMES[p.right]}→${EDGE_NAMES[p.left]} ${p.ratio}×`).join(", ")}.` : `Random rotation: all ${r.pairs.length} edge pairs blend (worst ${r.pairs[0].ratio}×).`);
    }
    const ideas: string[] = [];
    if (r.structure > .6) ideas.push("break up the big light/dark/colour areas: keep large features under about a quarter of the tile or spread them evenly so no half of the tile is lighter or more coloured than the other");
    if (r.bands.length) ideas.push("mix the stripe rows/columns/diagonals with pixels from their neighbours so no full stripe stands out");
    if (r.lines.length) ideas.push("break long straight runs with offset pixels");
    if (r.seams.some(s => s.bad)) ideas.push("blend the wrap edges toward each other");
    if (rotate && r.pairs.some(p => p.bad)) ideas.push("make all four edges similar in brightness and colour so any rotation meets cleanly");
    if (ideas.length) out.push("Fix ideas: " + ideas.join("; ") + ".");
    return out.join("\n");
}

export function stripes(r: SeamReport, max: number) {
    const n = (b: Band) => b.dir[0] ? r.w : r.h;
    const cells = (b: Band) => new Set(Array.from({ length: b.len }, (_, k) => (b.from + k) % n(b)));
    const out: Band[] = [];
    for (const b of r.bands) {
        if (out.length >= max) break;
        const c = cells(b);
        if (out.some(o => o.dir[0] === b.dir[0] && o.dir[1] === b.dir[1] && [...cells(o)].some(i => c.has(i)))) continue;
        out.push(b);
    }
    return out;
}

export function drawMarks(g: CanvasRenderingContext2D, r: SeamReport, scale: number, opts: { seams?: boolean, max?: number, maxBands?: number, blotch?: boolean, bands?: boolean } = {}) {
    const lw = Math.max(1, Math.round(scale / 5));
    g.save();
    if (opts.blotch !== false && r.structure > .6) {
        for (let y = 0; y < r.h; y++) for (let x = 0; x < r.w; x++) {
            const v = r.blotch[y * r.w + x];
            const a = Math.min(.35, Math.abs(v) * .22);
            if (a < .06) continue;
            g.fillStyle = v > 0 ? `rgba(255,255,255,${a})` : `rgba(0,30,90,${a})`;
            g.fillRect(x * scale, y * scale, scale, scale);
        }
    }
    if (opts.bands !== false) {
        for (const b of stripes(r, opts.maxBands ?? 3)) {
            g.fillStyle = b.channel === "lightness" ? "rgba(0,220,255,.3)" : "rgba(255,230,0,.3)";
            const n = b.dir[0] ? r.w : r.h;
            if (b.axis !== "diag") {
                for (let k = 0; k < b.len; k++) {
                    const i = (b.from + k) % n;
                    if (b.axis === "row") g.fillRect(0, i * scale, r.w * scale, scale);
                    else g.fillRect(i * scale, 0, scale, r.h * scale);
                }
                continue;
            }
            const [a, c] = b.dir, reach = Math.abs(a) + Math.abs(c) + 1;
            g.save();
            g.beginPath();
            g.rect(0, 0, r.w * scale, r.h * scale);
            g.clip();
            g.strokeStyle = g.fillStyle;
            g.lineWidth = scale * b.len / Math.hypot(a, c) * Math.max(Math.abs(a), Math.abs(c));
            g.beginPath();
            for (let k = -reach; k <= reach; k++) {
                const v = b.from + (b.len - 1) / 2 + k * n + (a + c) / 2;
                if (Math.abs(c) >= Math.abs(a)) g.moveTo(-r.w * scale, (v + a * r.w) / c * scale), g.lineTo(2 * r.w * scale, (v - 2 * a * r.w) / c * scale);
                else g.moveTo((v + c * r.h) / a * scale, -r.h * scale), g.lineTo((v - 2 * c * r.h) / a * scale, 2 * r.h * scale);
            }
            g.stroke();
            g.restore();
        }
    }
    g.lineCap = "butt";
    for (const l of r.lines.slice(0, opts.max ?? 8)) {
        g.strokeStyle = l.kind === "edge" ? "rgba(255,60,60,.9)" : "rgba(255,170,0,.9)";
        g.lineWidth = l.kind === "edge" ? lw * 2 : lw;
        for (let i = 0; i < l.len; i++) {
            const t = (l.from + i) % (l.axis === "row" ? r.w : r.h);
            g.beginPath();
            if (l.axis === "row") {
                const y = l.kind === "edge" ? l.pos * scale : (l.pos + .5) * scale;
                g.moveTo(t * scale, y);
                g.lineTo((t + 1) * scale, y);
            } else {
                const x = l.kind === "edge" ? l.pos * scale : (l.pos + .5) * scale;
                g.moveTo(x, t * scale);
                g.lineTo(x, (t + 1) * scale);
            }
            g.stroke();
        }
    }
    if (opts.seams !== false) {
        g.strokeStyle = "rgba(220,60,255,.95)";
        g.lineWidth = lw * 3;
        g.setLineDash([scale, scale / 2]);
        for (const s of r.seams) {
            if (!s.bad) continue;
            g.beginPath();
            if (s.axis === "row") { g.moveTo(0, 0); g.lineTo(r.w * scale, 0); g.moveTo(0, r.h * scale); g.lineTo(r.w * scale, r.h * scale); }
            else { g.moveTo(0, 0); g.lineTo(0, r.h * scale); g.moveTo(r.w * scale, 0); g.lineTo(r.w * scale, r.h * scale); }
            g.stroke();
        }
    }
    g.restore();
}
