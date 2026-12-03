export type Adjust = { hue: number, sat: number, light: number, contrast: number };

export type Texturize = { source: "color" | "pixels", block: number, noise: number, hue: number, seed: number };

export const NO_ADJUST: Adjust = { hue: 0, sat: 0, light: 0, contrast: 0 };

type Rgba = [number, number, number, number];

function unpack(v: number): Rgba {
    return [v >>> 24, (v >>> 16) & 255, (v >>> 8) & 255, v & 255];
}

function pack(r: number, g: number, b: number, a: number) {
    const c = (x: number) => Math.max(0, Math.min(255, Math.round(x)));
    const al = c(a);
    return al === 0 ? 0 : ((c(r) << 24) | (c(g) << 16) | (c(b) << 8) | al) >>> 0;
}

function toHsl(r: number, g: number, b: number): [number, number, number] {
    r /= 255; g /= 255; b /= 255;
    const max = Math.max(r, g, b), min = Math.min(r, g, b);
    const l = (max + min) / 2;
    if (max === min) return [0, 0, l];
    const d = max - min;
    const s = l > .5 ? d / (2 - max - min) : d / (max + min);
    const h = max === r ? (g - b) / d + (g < b ? 6 : 0) : max === g ? (b - r) / d + 2 : (r - g) / d + 4;
    return [h * 60, s, l];
}

function toRgb(h: number, s: number, l: number): [number, number, number] {
    h = ((h % 360) + 360) % 360 / 360;
    if (s === 0) return [l * 255, l * 255, l * 255];
    const q = l < .5 ? l * (1 + s) : l + s - l * s, p = 2 * l - q;
    const f = (t: number) => {
        t = (t + 1) % 1;
        if (t < 1 / 6) return p + (q - p) * 6 * t;
        if (t < 1 / 2) return q;
        if (t < 2 / 3) return p + (q - p) * (2 / 3 - t) * 6;
        return p;
    };
    return [f(h + 1 / 3) * 255, f(h) * 255, f(h - 1 / 3) * 255];
}

function shift(v: number, hue: number, sat: number, light: number) {
    const [r, g, b, a] = unpack(v);
    let [h, s, l] = toHsl(r, g, b);
    h += hue;
    s = sat >= 0 ? s + (1 - s) * sat : s * (1 + sat);
    l = light >= 0 ? l + (1 - l) * light : l * (1 + light);
    const [nr, ng, nb] = toRgb(h, Math.max(0, Math.min(1, s)), Math.max(0, Math.min(1, l)));
    return pack(nr, ng, nb, a);
}

export function adjustPixels(src: number[], sel: Uint8Array, a: Adjust) {
    let n = 0, mr = 0, mg = 0, mb = 0;
    for (let i = 0; i < src.length; i++) {
        if (!sel[i] || !(src[i] & 255)) continue;
        const [r, g, b] = unpack(src[i]);
        mr += r; mg += g; mb += b; n++;
    }
    if (n) { mr /= n; mg /= n; mb /= n; }
    const k = 1 + a.contrast / 100;
    return src.map((v, i) => {
        if (!sel[i] || !(v & 255)) return v;
        const [r, g, b, al] = unpack(v);
        const spread = k === 1 ? v : pack(mr + (r - mr) * k, mg + (g - mg) * k, mb + (b - mb) * k, al);
        return a.hue || a.sat || a.light ? shift(spread, a.hue, a.sat / 100, a.light / 100) : spread;
    });
}

function hash(x: number, y: number, seed: number) {
    let h = (Math.imul(x, 374761393) + Math.imul(y, 668265263) + Math.imul(seed, 2147483647)) | 0;
    h = Math.imul(h ^ (h >>> 13), 1274126177);
    h ^= h >>> 16;
    return (h >>> 0) / 4294967296;
}

export function texturize(src: number[], sel: Uint8Array, w: number, color: number, o: Texturize) {
    let x0 = Infinity, y0 = Infinity;
    for (let i = 0; i < sel.length; i++) if (sel[i]) { x0 = Math.min(x0, i % w); y0 = Math.min(y0, (i / w) | 0); }
    if (x0 === Infinity) return src;
    const k = Math.max(1, Math.round(o.block));
    const key = (i: number) => {
        const bx = Math.floor((i % w - x0) / k), by = Math.floor((((i / w) | 0) - y0) / k);
        return [bx, by] as const;
    };
    const avg = new Map<number, number>();
    if (o.source === "pixels" && k > 1) {
        const sums = new Map<number, number[]>();
        for (let i = 0; i < src.length; i++) {
            if (!sel[i]) continue;
            const [bx, by] = key(i);
            const id = by * 65536 + bx;
            const s = sums.get(id) ?? [0, 0, 0, 0, 0];
            const [r, g, b, a] = unpack(src[i]);
            s[0] += r * a; s[1] += g * a; s[2] += b * a; s[3] += a; s[4]++;
            sums.set(id, s);
        }
        for (const [id, s] of sums) avg.set(id, s[3] ? pack(s[0] / s[3], s[1] / s[3], s[2] / s[3], s[3] / s[4]) : 0);
    }
    const noise = o.noise / 100, hueJitter = o.hue;
    return src.map((v, i) => {
        if (!sel[i]) return v;
        const [bx, by] = key(i);
        const base = o.source === "color" ? color : k > 1 ? avg.get(by * 65536 + bx) ?? 0 : v;
        if (!(base & 255)) return base;
        if (!noise && !hueJitter) return base;
        const n = (hash(bx, by, o.seed) * 2 - 1) * noise * .5;
        const hj = (hash(bx, by, o.seed + 7919) * 2 - 1) * hueJitter;
        return shift(base, hj, 0, n);
    });
}
