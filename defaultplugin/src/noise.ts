import { lineDirs, lineOf } from "./seams";
export type NoiseImage = { w: number, h: number, px: number[] };

export function oklab(v: number): [number, number, number] {
    const f = (c: number) => { c /= 255; return c <= .04045 ? c / 12.92 : ((c + .055) / 1.055) ** 2.4; };
    const r = f(v >>> 24), g = f((v >>> 16) & 255), b = f((v >>> 8) & 255);
    const l = Math.cbrt(.4122214708 * r + .5363325363 * g + .0514459929 * b);
    const m = Math.cbrt(.2119034982 * r + .6806995451 * g + .1073969566 * b);
    const s = Math.cbrt(.0883024619 * r + .2817188376 * g + .6299787005 * b);
    return [.2104542553 * l + .793617785 * m - .0040720468 * s, 1.9779984951 * l - 2.428592205 * m + .4505937099 * s, .0259040371 * l + .7827717662 * m - .808675766 * s];
}

export function fromOklab(L: number, a: number, b: number, alpha: number) {
    const l = (L + .3963377774 * a + .2158037573 * b) ** 3;
    const m = (L - .1055613458 * a - .0638541728 * b) ** 3;
    const s = (L - .0894841775 * a - 1.291485548 * b) ** 3;
    const lin = [4.0767416621 * l - 3.3077115913 * m + .2309699292 * s, -1.2684380046 * l + 2.6097574011 * m - .3413193965 * s, -.0041960863 * l - .7034186147 * m + 1.707614701 * s];
    const [r, g, bl] = lin.map(c => {
        c = Math.max(0, Math.min(1, c));
        return Math.round((c <= .0031308 ? c * 12.92 : 1.055 * c ** (1 / 2.4) - .055) * 255);
    });
    return ((r << 24) | (g << 16) | (bl << 8) | alpha) >>> 0;
}

export function rng(seed: number) {
    let s = (seed >>> 0) || 0x9e3779b9;
    return () => {
        s ^= s << 13; s >>>= 0;
        s ^= s >>> 17;
        s ^= s << 5; s >>>= 0;
        return s / 4294967296;
    };
}

export function spectralField(w: number, h: number, cell: number, octaves: number, rand: () => number, minF = 3, profile?: (k: number) => number) {
    const k0 = 1 / Math.max(2, cell);
    const slope = Math.max(.6, 2.4 - .4 * octaves);
    const fxs = Array.from({ length: w }, (_, i) => i < w / 2 ? i : i - w);
    const fys = Array.from({ length: h }, (_, i) => i < h / 2 ? i : i - h);
    const re = new Float64Array(w * h), im = new Float64Array(w * h);
    for (let j = 0; j < h; j++) for (let i = 0; i < w; i++) {
        const fx = fxs[i], fy = fys[j];
        const ph = rand() * Math.PI * 2;
        if (Math.max(Math.abs(fx), Math.abs(fy)) < minF) continue;
        const k = Math.hypot(fx / w, fy / h);
        const amp = profile ? profile(k) : k < k0 ? (k / k0) ** 2 : (k / k0) ** -slope;
        re[j * w + i] = amp * Math.cos(ph);
        im[j * w + i] = amp * Math.sin(ph);
    }
    return fromSpectrum(re, im, w, h);
}

export function amplitudeOf(img: NoiseImage) {
    const { w, h, px } = img;
    const L = px.map(v => (v & 255) >= 128 ? oklab(v)[0] : NaN);
    const fin = L.filter(Number.isFinite);
    const mean = fin.reduce((a, b) => a + b, 0) / Math.max(1, fin.length);
    const { re, im } = dft2(L.map(v => Number.isFinite(v) ? v - mean : 0), w, h);
    return Array.from(re, (r, i) => Math.hypot(r, im[i]));
}

export function fromAmplitude(amp: number[], w: number, h: number, rand: () => number) {
    const re = new Float64Array(w * h), im = new Float64Array(w * h);
    for (let i = 0; i < w * h; i++) {
        const ph = rand() * Math.PI * 2;
        if (i === 0) continue;
        re[i] = amp[i] * Math.cos(ph);
        im[i] = amp[i] * Math.sin(ph);
    }
    return fromSpectrum(re, im, w, h);
}

function fromSpectrum(re: Float64Array, im: Float64Array, w: number, h: number) {
    const fxs = Array.from({ length: w }, (_, i) => i < w / 2 ? i : i - w);
    const fys = Array.from({ length: h }, (_, i) => i < h / 2 ? i : i - h);
    const cx = Array.from({ length: w }, (_, i) => Array.from({ length: w }, (_, x) => Math.cos(2 * Math.PI * fxs[i] * x / w)));
    const sx = Array.from({ length: w }, (_, i) => Array.from({ length: w }, (_, x) => Math.sin(2 * Math.PI * fxs[i] * x / w)));
    const tr = new Float64Array(w * h), ti = new Float64Array(w * h);
    for (let j = 0; j < h; j++) for (let i = 0; i < w; i++) {
        const r = re[j * w + i], m = im[j * w + i];
        if (!r && !m) continue;
        const c = cx[i], s2 = sx[i];
        for (let x = 0; x < w; x++) {
            tr[j * w + x] += r * c[x] - m * s2[x];
            ti[j * w + x] += r * s2[x] + m * c[x];
        }
    }
    const out = new Array(w * h).fill(0);
    for (let j = 0; j < h; j++) for (let y = 0; y < h; y++) {
        const a = 2 * Math.PI * fys[j] * y / h, c = Math.cos(a), s2 = Math.sin(a);
        for (let x = 0; x < w; x++) out[y * w + x] += tr[j * w + x] * c - ti[j * w + x] * s2;
    }
    return out;
}

function normalized(f: number[]) {
    const sd = Math.sqrt(f.reduce((s, v) => s + v * v, 0) / f.length) || 1;
    return f.map(v => v / sd);
}

export function warped(field: number[], w: number, h: number, amount: number, cell: number, rand: () => number) {
    if (amount <= 0) return field;
    const dx = normalized(spectralField(w, h, cell * 2, 1, rand, 1)), dy = normalized(spectralField(w, h, cell * 2, 1, rand, 1));
    const at = (x: number, y: number) => field[((y % h) + h) % h * w + ((x % w) + w) % w];
    return field.map((_, i) => {
        const u = i % w + dx[i] * amount * cell * .5, v = Math.floor(i / w) + dy[i] * amount * cell * .5;
        const x0 = Math.floor(u), y0 = Math.floor(v), fx = u - x0, fy = v - y0;
        return (at(x0, y0) * (1 - fx) + at(x0 + 1, y0) * fx) * (1 - fy) + (at(x0, y0 + 1) * (1 - fx) + at(x0 + 1, y0 + 1) * fx) * fy;
    });
}

export function bellWeights(n: number) {
    return Array.from({ length: n }, (_, i) => Math.exp(-(((i - (n - 1) / 2) / Math.max(1, n / 3.2)) ** 2)));
}

export function resampleWeights(ref: number[], n: number) {
    const total = ref.reduce((a, b) => a + b, 0) || 1;
    const cum = [0];
    ref.forEach(v => cum.push(cum[cum.length - 1] + v / total));
    const at = (t: number) => {
        const x = t * ref.length, i = Math.min(ref.length - 1, Math.floor(x));
        return cum[i] + (cum[i + 1] - cum[i]) * (x - i);
    };
    return Array.from({ length: n }, (_, i) => at((i + 1) / n) - at(i / n));
}

export function rankMap(values: number[], idx: number[], colors: number[], out: number[], weights = bellWeights(colors.length)) {
    const order = idx.slice().sort((a, b) => values[a] - values[b]);
    const total = weights.reduce((a, b) => a + b, 0) || 1;
    const edges: number[] = [];
    weights.reduce((c, v) => { edges.push(c + v / total); return c + v / total; }, 0);
    let ci = 0;
    order.forEach((i, r) => {
        const t = (r + .5) / order.length;
        while (ci < colors.length - 1 && t > edges[ci]) ci++;
        out[i] = colors[ci];
    });
}

export type NoiseStyle = { colors: number[], weights: number[], profile: number[], sd: number, range: number, cluster: number, stains?: { colors: number[], weights: number[], profile: number[], coverage: number } };

const BINS = 32;

function radialProfile(F: number[], w: number, h: number) {
    const { re, im } = dft2(F, w, h);
    const sum = new Array(BINS).fill(0), n = new Array(BINS).fill(0);
    for (let fy = 0; fy < h; fy++) for (let fx = 0; fx < w; fx++) {
        const kx = (fx < w / 2 ? fx : fx - w) / w, ky = (fy < h / 2 ? fy : fy - h) / h;
        const b = Math.min(BINS - 1, Math.round(Math.hypot(kx, ky) / .75 * (BINS - 1)));
        sum[b] += re[fy * w + fx] ** 2 + im[fy * w + fx] ** 2;
        n[b]++;
    }
    const profile = sum.map((v, i) => n[i] ? Math.sqrt(v / n[i]) : NaN);
    for (let i = 0; i < BINS; i++) if (!Number.isFinite(profile[i])) profile[i] = i ? profile[i - 1] : 0;
    return profile;
}

function splitHue(colors: number[], counts: number[]) {
    const ab = colors.map(c => { const l = oklab(c); return [l[1], l[2]]; });
    const total = counts.reduce((a, b) => a + b, 0);
    let best: { group: number[], gap: number, minor: number } | null = null;
    for (let seed = 0; seed < colors.length; seed++) {
        let c0 = ab[0], c1 = ab[seed];
        let group = ab.map(() => 0);
        for (let it = 0; it < 12; it++) {
            group = ab.map(p => Math.hypot(p[0] - c0[0], p[1] - c0[1]) <= Math.hypot(p[0] - c1[0], p[1] - c1[1]) ? 0 : 1);
            const mean = (g: number) => {
                let wsum = 0, x = 0, y = 0;
                ab.forEach((p, i) => { if (group[i] === g) { wsum += counts[i]; x += p[0] * counts[i]; y += p[1] * counts[i]; } });
                return wsum ? [x / wsum, y / wsum] : null;
            };
            const m0 = mean(0), m1 = mean(1);
            if (!m0 || !m1) break;
            c0 = m0; c1 = m1;
        }
        const w1 = counts.reduce((s, c, i) => s + (group[i] ? c : 0), 0);
        const minor = Math.min(w1, total - w1) / total;
        const gap = Math.hypot(c0[0] - c1[0], c0[1] - c1[1]);
        if (minor >= .12 && (!best || gap > best.gap)) best = { group: w1 * 2 > total ? group.map(g => 1 - g) : group, gap, minor };
    }
    return best && best.gap > .012 ? best : null;
}

export function dft2(F: number[], w: number, h: number) {
    const tr = new Float64Array(w * h), ti = new Float64Array(w * h);
    for (let y = 0; y < h; y++) for (let fx = 0; fx < w; fx++) {
        let r = 0, m = 0;
        for (let x = 0; x < w; x++) { const a = -2 * Math.PI * fx * x / w; r += F[y * w + x] * Math.cos(a); m += F[y * w + x] * Math.sin(a); }
        tr[y * w + fx] = r; ti[y * w + fx] = m;
    }
    const re = new Float64Array(w * h), im = new Float64Array(w * h);
    for (let fy = 0; fy < h; fy++) for (let y = 0; y < h; y++) {
        const a = -2 * Math.PI * fy * y / h, c = Math.cos(a), sn = Math.sin(a);
        for (let fx = 0; fx < w; fx++) {
            re[fy * w + fx] += tr[y * w + fx] * c - ti[y * w + fx] * sn;
            im[fy * w + fx] += tr[y * w + fx] * sn + ti[y * w + fx] * c;
        }
    }
    return { re, im };
}

export function clustering({ w, h, px }: NoiseImage) {
    const n = w * h, counts = new Map<number, number>();
    px.forEach(v => counts.set(v, (counts.get(v) ?? 0) + 1));
    const expected = [...counts.values()].reduce((s, c) => s + c * c / n, 0) * 4;
    let same = 0;
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
        const c = px[y * w + x], r = (x + 1) % w, l = (x + w - 1) % w, d = ((y + 1) % h) * w;
        same += (c === px[y * w + r] ? 1 : 0) + (c === px[d + x] ? 1 : 0) + (c === px[d + r] ? 1 : 0) + (c === px[d + l] ? 1 : 0);
    }
    return expected ? same / expected : 1;
}

export function learnStyle(img: NoiseImage): NoiseStyle {
    const { w, h, px } = img;
    const solid = px.filter(v => (v & 255) >= 128);
    if (solid.length < 4) throw new Error("The reference has too few opaque pixels.");
    const counts = new Map<number, number>();
    for (const v of solid) counts.set(v >>> 0, (counts.get(v >>> 0) ?? 0) + 1);
    const colors = [...counts.keys()].sort((a, b) => oklab(a)[0] - oklab(b)[0]);
    const L = px.map(v => (v & 255) >= 128 ? oklab(v)[0] : NaN);
    const fin = L.filter(Number.isFinite);
    const mean = fin.reduce((a, b) => a + b, 0) / fin.length;
    const F = L.map(v => Number.isFinite(v) ? v - mean : 0);
    const sd = Math.sqrt(F.reduce((a, b) => a + b * b, 0) / fin.length);
    const sorted = fin.slice().sort((a, b) => a - b);
    const range = sorted[Math.floor(sorted.length * .95)] - sorted[Math.floor(sorted.length * .05)];
    const weights = colors.map(c => counts.get(c)!);
    const split = splitHue(colors, weights);
    const cluster = clustering(img);
    if (!split) return { colors, weights, profile: radialProfile(F, w, h), sd, range, cluster };
    const pick = (g: number) => colors.map((c, i) => [c, weights[i], split.group[i]]).filter(x => x[2] === g);
    const stainSet = new Set(pick(1).map(x => x[0]));
    const isStain = px.map(v => (v & 255) >= 128 && stainSet.has(v >>> 0) ? 1 : 0);
    const cover = isStain.reduce((a: number, b) => a + b, 0) / px.length;
    return {
        colors: pick(0).map(x => x[0]), weights: pick(0).map(x => x[1]), profile: radialProfile(F, w, h), sd, range, cluster,
        stains: { colors: pick(1).map(x => x[0]), weights: pick(1).map(x => x[1]), profile: radialProfile(isStain.map(v => v - cover), w, h).map(v => v * v), coverage: split.minor }
    };
}

export function profileFn(style: { profile: number[] }) {
    return (k: number) => {
        const x = Math.min(BINS - 1, k / .75 * (BINS - 1)), i = Math.floor(x);
        const a = style.profile[i], b = style.profile[Math.min(BINS - 1, i + 1)];
        return a + (b - a) * (x - i);
    };
}

export function noiseImage(w: number, h: number, o: { colors: number[], stains: number[], seed: number, cell: number, octaves: number, warp: number, grain: number, coverage: number, stainCell: number, weights?: number[], profile?: (k: number) => number, cluster?: number, amplitude?: number[], limits?: number[], even?: boolean, stainWeights?: number[], stainProfile?: (k: number) => number }): NoiseImage {
    const rand = rng(o.seed);
    const lum = (v: number) => oklab(v)[0];
    const order = o.colors.map((_, i) => i).sort((a, b) => lum(o.colors[a]) - lum(o.colors[b]));
    const colors = order.map(i => o.colors[i]);
    const weights = o.weights ? order.map(i => o.weights![i]) : bellWeights(colors.length);
    const stains = o.stains.slice().sort((a, b) => lum(a) - lum(b));
    const base = o.amplitude && o.amplitude.length === w * h
        ? fromAmplitude(o.amplitude, w, h, rand)
        : removeLow(warped(spectralField(w, h, o.cell, o.octaves, rand, o.profile ? 2 : 3, o.profile), w, h, o.warp, o.cell, rand), w, h, o.profile ? 1 : 2);
    const sd = Math.sqrt(base.reduce((s, v) => s + v * v, 0) / base.length) || 1;
    const value = base.map(v => v / sd + (rand() - .5) * o.grain * 3.4);
    const px = new Array(w * h).fill(0);
    let stained = new Set<number>();
    if (stains.length && o.coverage > 0) {
        const mask = o.stainProfile
            ? normalized(removeLow(spectralField(w, h, o.stainCell, 2, rand, 2, o.stainProfile), w, h, 1))
            : normalized(removeLow(warped(spectralField(w, h, o.stainCell, 2, rand), w, h, o.warp, o.stainCell, rand), w, h)).map(v => v + (rand() - .5) * .5);
        const order = mask.map((_, i) => i).sort((a, b) => mask[b] - mask[a]);
        stained = new Set(order.slice(0, Math.round(order.length * o.coverage)));
    }
    const all = value.map((_, i) => i);
    rankMap(value, all.filter(i => !stained.has(i)), colors, px, weights);
    if (stained.size) {
        const sw = o.stainWeights ? o.stains.map((_, i) => i).sort((a, b) => lum(o.stains[a]) - lum(o.stains[b])).map(i => o.stainWeights![i]) : bellWeights(stains.length);
        rankMap(value, all.filter(i => stained.has(i)), stains, px, sw);
    }
    balanceLines(px, w, h, [colors, stains], stained, rand, { cluster: o.cluster ?? 1.5, target: o.limits ?? .004, even: o.even ?? true });
    return { w, h, px };
}

export function lineSpread(img: NoiseImage) {
    const { w, h, px } = img;
    const L = px.map(v => (v & 255) >= 128 ? oklab(v)[0] : NaN);
    const fin = L.filter(Number.isFinite);
    const mean = fin.reduce((a, b) => a + b, 0) / Math.max(1, fin.length);
    return lineDirs(w, h).map(([a, b]) => {
        const m = a ? w : h, sum = new Array(m).fill(0), cnt = new Array(m).fill(0);
        L.forEach((v, i) => {
            if (!Number.isFinite(v)) return;
            const c = lineOf(a, b, i % w, Math.floor(i / w), w, h);
            sum[c] += v - mean;
            cnt[c]++;
        });
        return Math.max(...sum.map((s, i) => cnt[i] ? Math.abs(s / cnt[i]) : 0));
    });
}

export function balanceLines(px: number[], w: number, h: number, groups: number[][], stained: Set<number>, rand: () => number, { target = .004 as number | number[], cluster = 1.5, even = true, smooth = 0 } = {}) {
    const n = px.length;
    const limits = lineDirs(w, h).map((_, k) => Array.isArray(target) ? target[k] ?? .004 : target);
    const lines = lineDirs(w, h).map(([a, b]) => {
        const idx = new Int32Array(n), cnt = new Array(a ? w : h).fill(0);
        for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
            const c = lineOf(a, b, x, y, w, h);
            idx[y * w + x] = c;
            cnt[c]++;
        }
        return { idx, cnt };
    });
    const L = px.map(v => oklab(v)[0]);
    const mean = L.reduce((a, b) => a + b, 0) / n;
    const sums = lines.map(({ idx, cnt }) => {
        const s = new Array(cnt.length).fill(0);
        L.forEach((v, i) => s[idx[i]] += v - mean);
        return s;
    });
    const rank = new Map<number, [number, number]>();
    groups.forEach((g, gi) => g.forEach((c, ci) => rank.set(c >>> 0, [gi, ci])));
    const over = (v: number, k: number) => Math.max(0, Math.abs(v) - limits[k]) ** 2;
    const near = Array.from({ length: n }, (_, i) => {
        const x = i % w, y = Math.floor(i / w);
        const l = (x + w - 1) % w, r = (x + 1) % w, u = (y + h - 1) % h, d = (y + 1) % h;
        return [y * w + r, d * w + x, d * w + r, d * w + l, y * w + l, u * w + x, u * w + l, u * w + r];
    });
    const same = (i: number, c: number, skip: number) => near[i].reduce((s, j) => s + (j !== skip && px[j] === c ? 1 : 0), 0);
    const adjGain = (a: number, b: number) => same(a, px[b], b) + same(b, px[a], a) - same(a, px[a], b) - same(b, px[b], a);
    const inside = (i: number, skip: number) => near[i].reduce((s, j) => s + (j !== skip && stained.has(j) ? 1 : 0), 0);
    const stainGain = (a: number, b: number) => {
        const sa = stained.has(a), sb = stained.has(b);
        if (sa === sb) return 0;
        const [s, t] = sa ? [a, b] : [b, a];
        return inside(t, s) - inside(s, t);
    };
    const lineCost = (a: number, b: number) => {
        const d = L[b] - L[a];
        let e = 0;
        for (let k = 0; k < lines.length; k++) {
            const ca = lines[k].idx[a], cb = lines[k].idx[b];
            if (ca === cb) continue;
            const na = lines[k].cnt[ca], nb = lines[k].cnt[cb], va = sums[k][ca] / na, vb = sums[k][cb] / nb;
            e += over(va + d / na, k) - over(va, k) + over(vb - d / nb, k) - over(vb, k);
        }
        return e;
    };
    const swappable = (a: number, b: number, reach: number) => {
        if (a === b || px[a] === px[b]) return false;
        if (reach === Infinity) return true;
        if (stained.has(a) !== stained.has(b)) return false;
        const ra = rank.get(px[a] >>> 0), rb = rank.get(px[b] >>> 0);
        return !!ra && !!rb && ra[0] === rb[0] && Math.abs(ra[1] - rb[1]) <= reach;
    };
    const swap = (a: number, b: number) => {
        const d = L[b] - L[a];
        for (let k = 0; k < lines.length; k++) {
            sums[k][lines[k].idx[a]] += d;
            sums[k][lines[k].idx[b]] -= d;
        }
        [px[a], px[b]] = [px[b], px[a]];
        [L[a], L[b]] = [L[b], L[a]];
        if (stained.has(a) !== stained.has(b)) {
            const [s, t] = stained.has(a) ? [a, b] : [b, a];
            stained.delete(s);
            stained.add(t);
        }
    };
    const sides = [0, 1, 4, 5];
    const edges = (i: number, v: number, other: number, ov: number) => sides.reduce((s, k) => {
        const j = near[i][k];
        return s + (v - (j === other ? ov : L[j])) ** 2;
    }, 0);
    const gradGain = (a: number, b: number) => edges(a, L[b], b, L[a]) + edges(b, L[a], a, L[b]) - edges(a, L[a], b, L[b]) - edges(b, L[b], a, L[a]);
    let grad = 0;
    for (let i = 0; i < n; i++) grad += (L[i] - L[near[i][0]]) ** 2 + (L[i] - L[near[i][1]]) ** 2;
    const gradCap = grad * (1 + smooth);
    const rough = (a: number, b: number) => {
        const d = gradGain(a, b);
        return d > 0 && grad + d > gradCap ? null : d;
    };
    const counts = new Map<number, number>();
    px.forEach(v => counts.set(v, (counts.get(v) ?? 0) + 1));
    const expected = [...counts.values()].reduce((s, c) => s + c * c / n, 0) * 4;
    let adj = 0;
    for (let i = 0; i < n; i++) for (let k = 0; k < 4; k++) adj += px[i] === px[near[i][k]] ? 1 : 0;
    for (let it = 0; it < n * 60 && adj < cluster * expected; it++) {
        const a = Math.floor(rand() * n), b = Math.floor(rand() * n);
        if (!swappable(a, b, 1)) continue;
        const g = adjGain(a, b);
        if (g <= 0 || lineCost(a, b) > 1e-7) continue;
        const dg = rough(a, b);
        if (dg === null) continue;
        swap(a, b);
        adj += g;
        grad += dg;
    }
    for (const [reach, loss] of [[1, 1], [2, 2], [4, 4], [Infinity, 0]]) {
        for (let it = 0; it < n * 20; it++) {
            let wk = -1, wc = 0, wv = 0, worst = 0;
            sums.forEach((s, k) => s.forEach((v, c) => {
                const d = v / lines[k].cnt[c];
                if (Math.abs(d) - limits[k] > worst) { worst = Math.abs(d) - limits[k]; wv = d; wk = k; wc = c; }
            }));
            if (wk < 0) break;
            const on: number[] = [];
            for (let i = 0; i < n; i++) if (lines[wk].idx[i] === wc) on.push(i);
            let best: { a: number, b: number, e: number, g: number, dg: number } | null = null;
            for (let t = 0; t < 600; t++) {
                const a = on[Math.floor(rand() * on.length)], b = Math.floor(rand() * n);
                if (!swappable(a, b, reach) || Math.sign(L[b] - L[a]) !== -Math.sign(wv)) continue;
                const g = adjGain(a, b);
                if (g < -loss || stainGain(a, b) < -1) continue;
                const e = lineCost(a, b) - (adj < cluster * expected ? g * 1e-7 : 0);
                if (e >= 0 || (best && e >= best.e)) continue;
                const dg = rough(a, b);
                if (dg !== null) best = { a, b, e, g, dg };
            }
            if (!best) break;
            swap(best.a, best.b);
            adj += best.g;
            grad += best.dg;
        }
    }
    if (!even) return;
    const freqs = [[1, 0], [0, 1], [1, 1], [1, -1]].map(([fx, fy]) => Array.from({ length: n }, (_, i) => 2 * Math.PI * (fx * (i % w) / w + fy * Math.floor(i / w) / h)));
    const cosT = freqs.map(f => f.map(Math.cos)), sinT = freqs.map(f => f.map(Math.sin));
    const spread = new Map<number, { n: number, c: number[], s: number[] }>();
    px.forEach((v, i) => {
        const e = spread.get(v) ?? { n: 0, c: [0, 0, 0, 0], s: [0, 0, 0, 0] };
        e.n++;
        for (let k = 0; k < 4; k++) { e.c[k] += cosT[k][i]; e.s[k] += sinT[k][i]; }
        spread.set(v, e);
    });
    const biasOf = (e: { n: number, c: number[], s: number[] }, from: number, to: number, sign: number) => {
        let t = 0;
        for (let k = 0; k < 4; k++) t += (e.c[k] + sign * (cosT[k][to] - cosT[k][from])) ** 2 + (e.s[k] + sign * (sinT[k][to] - sinT[k][from])) ** 2;
        return t / e.n;
    };
    for (let it = 0; it < n * 40; it++) {
        const a = Math.floor(rand() * n), b = Math.floor(rand() * n);
        if (!swappable(a, b, 1)) continue;
        const A = spread.get(px[a])!, B = spread.get(px[b])!;
        const gain = biasOf(A, a, b, 1) - biasOf(A, a, a, 0) + biasOf(B, b, a, 1) - biasOf(B, b, b, 0);
        if (gain >= 0 || lineCost(a, b) > 0 || adjGain(a, b) < 0) continue;
        const dg = rough(a, b);
        if (dg === null) continue;
        grad += dg;
        for (let k = 0; k < 4; k++) {
            A.c[k] += cosT[k][b] - cosT[k][a]; A.s[k] += sinT[k][b] - sinT[k][a];
            B.c[k] += cosT[k][a] - cosT[k][b]; B.s[k] += sinT[k][a] - sinT[k][b];
        }
        swap(a, b);
    }
}

export function removeLow(field: number[], w: number, h: number, maxF = 2) {
    const out = field.slice();
    const n = w * h;
    maxF = Math.min(maxF, Math.floor((Math.min(w, h) - 1) / 2));
    for (let fy = 0; fy <= maxF; fy++) for (let fx = -maxF; fx <= maxF; fx++) {
        if (fy === 0 && fx <= 0) continue;
        let re = 0, im = 0;
        for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
            const a = 2 * Math.PI * (fx * x / w + fy * y / h);
            re += field[y * w + x] * Math.cos(a);
            im -= field[y * w + x] * Math.sin(a);
        }
        re = re * 2 / n;
        im = im * 2 / n;
        for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
            const a = 2 * Math.PI * (fx * x / w + fy * y / h);
            out[y * w + x] -= re * Math.cos(a) - im * Math.sin(a);
        }
    }
    return out;
}

export function tinted(colors: number[], weights: number[], target: number) {
    const labs = colors.map(oklab);
    const total = weights.reduce((a, b) => a + b, 0) || 1;
    const mean = [0, 1, 2].map(k => labs.reduce((s, l, i) => s + l[k] * weights[i], 0) / total);
    const t = oklab(target);
    return labs.map((l, i) => fromOklab(Math.max(0, Math.min(1, l[0] - mean[0] + t[0])), l[1] - mean[1] + t[1], l[2] - mean[2] + t[2], colors[i] & 255));
}
