export type BlendMode = "normal" | "multiply" | "screen" | "overlay" | "add" | "darken" | "lighten";
export type FilterType = "hsl" | "brightness" | "colorize" | "grayscale" | "invert" | "posterize" | "threshold" | "noise";

export type Filter = {
    id: string,
    type: FilterType,
    enabled: boolean,
    params: Record<string, number | string>
};

export type Layer = {
    id: string,
    name: string,
    kind: "normal" | "filter" | "group",
    visible: boolean,
    opacity: number,
    blend: BlendMode,
    clip: boolean,
    px: number[] | null,
    mask: number[] | null,
    filters: Filter[],
    parent?: string,
    collapsed?: boolean,
    from?: string
};

export type Frame = {
    id: string,
    layers: Layer[],
    active: string,
    time?: number
};

export type Anim = {
    frametime: number,
    interpolate: boolean
};

export type Texture = {
    id: string,
    path: string,
    w: number,
    h: number,
    layers: Layer[],
    active: string,
    frames: Frame[],
    frame: number,
    anim: Anim,
    animated?: boolean,
    origin?: string,
    synced?: string,
    base?: string,
    cut?: boolean,
    model?: string,
    modelView?: boolean,
    iconOnly?: boolean,
    target?: string,
    templated?: boolean,
    seedKey?: string,
    tintMask?: number[]
};

export type ParamDef = { id: string, kind: "range", min: number, max: number, default: number } | { id: string, kind: "color", default: string };

export const BLENDS: BlendMode[] = ["normal", "multiply", "screen", "overlay", "add", "darken", "lighten"];

export const FILTERS: Record<FilterType, { name: string, params: ParamDef[] }> = {
    hsl: { name: "Hue/Saturation", params: [
        { id: "hue", kind: "range", min: -180, max: 180, default: 0 },
        { id: "saturation", kind: "range", min: -100, max: 100, default: 0 },
        { id: "lightness", kind: "range", min: -100, max: 100, default: 0 }
    ] },
    brightness: { name: "Brightness/Contrast", params: [
        { id: "brightness", kind: "range", min: -100, max: 100, default: 0 },
        { id: "contrast", kind: "range", min: -100, max: 100, default: 0 }
    ] },
    colorize: { name: "Colorize", params: [
        { id: "color", kind: "color", default: "#e0a030" },
        { id: "amount", kind: "range", min: 0, max: 100, default: 100 }
    ] },
    grayscale: { name: "Grayscale", params: [{ id: "amount", kind: "range", min: 0, max: 100, default: 100 }] },
    invert: { name: "Invert", params: [] },
    posterize: { name: "Posterize", params: [{ id: "levels", kind: "range", min: 2, max: 16, default: 4 }] },
    threshold: { name: "Threshold", params: [{ id: "level", kind: "range", min: 0, max: 255, default: 128 }] },
    noise: { name: "Noise", params: [
        { id: "amount", kind: "range", min: 0, max: 100, default: 20 },
        { id: "seed", kind: "range", min: 0, max: 999, default: 1 }
    ] }
};

export function uid() {
    return crypto.randomUUID();
}

export function newFilter(type: FilterType): Filter {
    return {
        id: uid(),
        type,
        enabled: true,
        params: Object.fromEntries(FILTERS[type].params.map(p => [p.id, p.default]))
    };
}

export function newLayer(w: number, h: number, name: string): Layer {
    return { id: uid(), name, kind: "normal", visible: true, opacity: 100, blend: "normal", clip: false, px: new Array(w * h).fill(0), mask: null, filters: [] };
}

export function newFilterLayer(type: FilterType): Layer {
    return { id: uid(), name: FILTERS[type].name, kind: "filter", visible: true, opacity: 100, blend: "normal", clip: false, px: null, mask: null, filters: [newFilter(type)] };
}

export function newGroup(name: string): Layer {
    return { id: uid(), name, kind: "group", visible: true, opacity: 100, blend: "normal", clip: false, px: null, mask: null, filters: [] };
}

export function blockRange(layers: Layer[], id: string): [number, number] {
    const end = layers.findIndex(l => l.id === id);
    if (end < 0) return [-1, -1];
    const inside = new Set([id]);
    let start = end;
    while (start > 0 && layers[start - 1].parent && inside.has(layers[start - 1].parent!)) {
        start--;
        inside.add(layers[start].id);
    }
    return [start, end];
}

export function depthOf(layers: Layer[], l: Layer) {
    let d = 0, p = l.parent;
    const byId = new Map(layers.map(x => [x.id, x]));
    while (p && byId.has(p) && d < 32) {
        d++;
        p = byId.get(p)!.parent;
    }
    return d;
}

export function hiddenByCollapse(layers: Layer[], l: Layer) {
    const byId = new Map(layers.map(x => [x.id, x]));
    let p = l.parent, n = 0;
    while (p && n++ < 32) {
        const g = byId.get(p);
        if (!g) return false;
        if (g.collapsed) return true;
        p = g.parent;
    }
    return false;
}

export function isInside(layers: Layer[], l: Layer, groupId: string) {
    const byId = new Map(layers.map(x => [x.id, x]));
    let p = l.parent, n = 0;
    while (p && n++ < 32) {
        if (p === groupId) return true;
        p = byId.get(p)?.parent;
    }
    return false;
}

export function moveBlock(layers: Layer[], id: string, to: number, parent: string | undefined) {
    const [s, e] = blockRange(layers, id);
    if (s < 0) return layers;
    const block = layers.slice(s, e + 1);
    if (parent && block.some(l => l.id === parent)) return layers;
    const rest = [...layers.slice(0, s), ...layers.slice(e + 1)];
    const at = to > e ? to - block.length : to > s ? s : to;
    const root = block[block.length - 1];
    block[block.length - 1] = parent ? { ...root, parent } : (({ parent: _, ...r }) => r as Layer)(root);
    rest.splice(Math.max(0, Math.min(rest.length, at)), 0, ...block);
    return rest;
}

type Legacy = { id: string, path: string, w: number, h: number, px?: number[], layers?: Layer[], active?: string, frames?: Frame[], frame?: number, anim?: Anim, animated?: boolean };

const normalized = new WeakMap<object, Texture>();

export const DEFAULT_ANIM: Anim = { frametime: 2, interpolate: false };

function valid(raw: Legacy) {
    return !!raw.layers?.length && !!raw.active && raw.layers.some(l => l.id === raw.active)
        && Array.isArray(raw.frames) && raw.frames.length > 0 && typeof raw.frame === "number"
        && raw.frame >= 0 && raw.frame < raw.frames.length && !!raw.anim;
}

export function normalize(raw: Legacy): Texture {
    if (valid(raw)) return raw as Texture;
    const cached = normalized.get(raw);
    if (cached) return cached;
    const layers = raw.layers?.length ? raw.layers : [{ ...newLayer(raw.w, raw.h, "Layer 1"), px: raw.px ?? new Array(raw.w * raw.h).fill(0) }];
    const active = raw.active && layers.some(l => l.id === raw.active) ? raw.active : layers[layers.length - 1].id;
    const frames = Array.isArray(raw.frames) && raw.frames.length ? raw.frames : [{ id: uid(), layers, active }];
    const frame = typeof raw.frame === "number" && raw.frame >= 0 && raw.frame < frames.length ? raw.frame : 0;
    const t: Texture = { id: raw.id, path: raw.path, w: raw.w, h: raw.h, layers, active, frames, frame, anim: raw.anim ?? { ...DEFAULT_ANIM }, animated: raw.animated ?? frames.length > 1 };
    normalized.set(raw, t);
    return t;
}

export function syncFrame(t: Texture): Texture {
    const f = t.frames[t.frame];
    if (f && f.layers === t.layers && f.active === t.active) return t;
    return { ...t, frames: t.frames.map((x, i) => i === t.frame ? { ...x, layers: t.layers, active: t.active } : x) };
}

export function selectFrame(t: Texture, index: number): Texture {
    const s = syncFrame(t);
    const i = Math.max(0, Math.min(s.frames.length - 1, index));
    const f = s.frames[i];
    return { ...s, frame: i, layers: f.layers, active: f.layers.some(l => l.id === s.active) ? s.active : f.active };
}

export function frameLayers(t: Texture, index: number) {
    return index === t.frame ? t.layers : t.frames[index].layers;
}

function hash(x: number, y: number, seed: number) {
    let h = (x * 374761393 + y * 668265263 + seed * 2246822519) >>> 0;
    h = Math.imul(h ^ (h >>> 13), 1274126177) >>> 0;
    return ((h ^ (h >>> 16)) >>> 0) / 4294967295;
}

function rgbToHsl(r: number, g: number, b: number): [number, number, number] {
    const max = Math.max(r, g, b), min = Math.min(r, g, b);
    const l = (max + min) / 2;
    if (max === min) return [0, 0, l];
    const d = max - min;
    const s = l > .5 ? d / (2 - max - min) : d / (max + min);
    const h = max === r ? (g - b) / d + (g < b ? 6 : 0) : max === g ? (b - r) / d + 2 : (r - g) / d + 4;
    return [h / 6, s, l];
}

function hueToRgb(p: number, q: number, t: number) {
    if (t < 0) t += 1;
    if (t > 1) t -= 1;
    if (t < 1 / 6) return p + (q - p) * 6 * t;
    if (t < 1 / 2) return q;
    if (t < 2 / 3) return p + (q - p) * (2 / 3 - t) * 6;
    return p;
}

function hslToRgb(h: number, s: number, l: number): [number, number, number] {
    if (s === 0) return [l, l, l];
    const q = l < .5 ? l * (1 + s) : l + s - l * s;
    const p = 2 * l - q;
    return [hueToRgb(p, q, h + 1 / 3), hueToRgb(p, q, h), hueToRgb(p, q, h - 1 / 3)];
}

const clamp = (v: number) => v < 0 ? 0 : v > 1 ? 1 : v;
const lum = (r: number, g: number, b: number) => .2126 * r + .7152 * g + .0722 * b;

function hexRgb(hex: string): [number, number, number] {
    const v = parseInt(String(hex).slice(1, 7), 16) || 0;
    return [((v >> 16) & 255) / 255, ((v >> 8) & 255) / 255, (v & 255) / 255];
}

function filterPixel(f: Filter, r: number, g: number, b: number, x: number, y: number): [number, number, number] {
    const p = f.params;
    switch (f.type) {
        case "hsl": {
            let [h, s, l] = rgbToHsl(r, g, b);
            const sat = Number(p.saturation) / 100, light = Number(p.lightness) / 100;
            h = (h + Number(p.hue) / 360 + 1) % 1;
            s = clamp(s + sat * (sat > 0 ? 1 - s : s));
            l = clamp(l + light * (light > 0 ? 1 - l : l));
            return hslToRgb(h, s, l);
        }
        case "brightness": {
            const c = Number(p.contrast) / 100;
            const k = c >= 0 ? 1 / Math.max(.01, 1 - c) : 1 + c;
            const o = Number(p.brightness) / 200;
            return [clamp((r - .5) * k + .5 + o), clamp((g - .5) * k + .5 + o), clamp((b - .5) * k + .5 + o)];
        }
        case "colorize": {
            const [h, s] = rgbToHsl(...hexRgb(String(p.color)));
            const [cr, cg, cb] = hslToRgb(h, s, lum(r, g, b));
            const a = Number(p.amount) / 100;
            return [r + (cr - r) * a, g + (cg - g) * a, b + (cb - b) * a];
        }
        case "grayscale": {
            const v = lum(r, g, b), a = Number(p.amount) / 100;
            return [r + (v - r) * a, g + (v - g) * a, b + (v - b) * a];
        }
        case "invert":
            return [1 - r, 1 - g, 1 - b];
        case "posterize": {
            const n = Math.max(2, Number(p.levels)) - 1;
            return [Math.round(r * n) / n, Math.round(g * n) / n, Math.round(b * n) / n];
        }
        case "threshold": {
            const v = lum(r, g, b) * 255 >= Number(p.level) ? 1 : 0;
            return [v, v, v];
        }
        case "noise": {
            const d = (hash(x, y, Number(p.seed)) * 2 - 1) * Number(p.amount) / 200;
            return [clamp(r + d), clamp(g + d), clamp(b + d)];
        }
    }
}

function applyFilters(buf: Float32Array, w: number, filters: Filter[], weight?: (i: number) => number, ox = 0, oy = 0, step = 1) {
    for (const f of filters) {
        if (!f.enabled || !FILTERS[f.type]) continue;
        for (let i = 0; i < buf.length / 4; i++) {
            const a = weight ? weight(i) : 1;
            if (a <= 0) continue;
            const o = i * 4;
            const [r, g, b] = filterPixel(f, buf[o], buf[o + 1], buf[o + 2], ox + (i % w) * step, oy + ((i / w) | 0) * step);
            buf[o] += (r - buf[o]) * a;
            buf[o + 1] += (g - buf[o + 1]) * a;
            buf[o + 2] += (b - buf[o + 2]) * a;
        }
    }
}

function blend(mode: BlendMode, cb: number, cs: number) {
    switch (mode) {
        case "multiply": return cb * cs;
        case "screen": return cb + cs - cb * cs;
        case "overlay": return cb <= .5 ? 2 * cb * cs : 1 - 2 * (1 - cb) * (1 - cs);
        case "add": return Math.min(1, cb + cs);
        case "darken": return Math.min(cb, cs);
        case "lighten": return Math.max(cb, cs);
        default: return cs;
    }
}

function toFloat(px: number[]) {
    const out = new Float32Array(px.length * 4);
    for (let i = 0; i < px.length; i++) {
        const v = px[i];
        out[i * 4] = ((v >>> 24) & 255) / 255;
        out[i * 4 + 1] = ((v >>> 16) & 255) / 255;
        out[i * 4 + 2] = ((v >>> 8) & 255) / 255;
        out[i * 4 + 3] = (v & 255) / 255;
    }
    return out;
}

export function composite(t: Texture): Float32Array {
    return compositeLayers(t.layers, t.w, t.h);
}

const UNIT = Float32Array.from({ length: 256 }, (_, i) => i / 255);

const recentComposites: { layers: Layer[], w: number, h: number, buf: Float32Array }[] = [];

export function compositeLayers(layers: Layer[], w: number, h: number): Float32Array {
    const hit = recentComposites.find(r => r.layers === layers && r.w === w && r.h === h);
    if (hit) return hit.buf;
    const buf = computeLayers(layers, w, h);
    recentComposites.unshift({ layers, w, h, buf });
    if (recentComposites.length > 8) recentComposites.pop();
    return buf;
}

export type Region = { x: number, y: number, w: number, h: number };

function computeLayers(layers: Layer[], w: number, h: number): Float32Array {
    return compositeRegion(layers, w, { x: 0, y: 0, w, h });
}

export function compositeRegion(layers: Layer[], w: number, r: Region, step = 1, scope?: string): Float32Array {
    if (scope === undefined && !layers.some(l => l.kind === "group" || l.parent)) return regionOf(layers, layers, w, r, step);
    const ids = new Set(layers.map(l => l.id));
    const own = layers.filter(l => (l.parent && ids.has(l.parent) ? l.parent : undefined) === scope);
    return regionOf(own, layers, w, r, step);
}

function regionOf(layers: Layer[], all: Layer[], w: number, r: Region, step: number): Float32Array {
    const n = r.w * r.h;
    const full = step === 1 && r.x === 0 && r.y === 0 && r.w === w;
    const idx = full ? null : new Int32Array(n);
    if (idx) for (let j = 0; j < n; j++) idx[j] = (r.y + ((j / r.w) | 0) * step) * w + r.x + (j % r.w) * step;
    const acc = new Float32Array(n * 4);
    let base = new Float32Array(n);
    for (const l of layers) {
        const k = l.visible ? l.opacity / 100 : 0;
        const mask = l.mask;
        if (l.kind === "filter") {
            const own = new Float32Array(n);
            for (let i = 0; i < n; i++) own[i] = k * (mask ? mask[idx ? idx[i] : i] / 255 : 1) * (l.clip ? base[i] : 1);
            applyFilters(acc, r.w, l.filters, i => own[i], r.x, r.y, step);
            if (!l.clip) base = own;
            continue;
        }
        const group = l.kind === "group";
        const px = l.px;
        const next = l.clip ? null : new Float32Array(n);
        if ((!px && !group) || k <= 0) {
            if (next) base = next;
            continue;
        }
        const src = group ? compositeRegion(all, w, r, step, l.id) : l.filters.some(f => f.enabled && FILTERS[f.type]) ? toFloat(idx ? Array.from(idx, g => px![g]) : px!) : null;
        if (src && l.filters.some(f => f.enabled && FILTERS[f.type])) applyFilters(src, r.w, l.filters, undefined, r.x, r.y, step);
        const mode = l.blend;
        const normal = mode === "normal";
        for (let i = 0; i < n; i++) {
            const o = i * 4;
            const gi = idx ? idx[i] : i;
            let sr: number, sg: number, sb: number, sa: number;
            if (src) {
                sr = src[o]; sg = src[o + 1]; sb = src[o + 2]; sa = src[o + 3];
            } else {
                const v = px![gi];
                sa = UNIT[v & 255];
                if (sa <= 0) {
                    if (next) next[i] = 0;
                    continue;
                }
                sr = UNIT[(v >>> 24) & 255]; sg = UNIT[(v >>> 16) & 255]; sb = UNIT[(v >>> 8) & 255];
            }
            const m = mask ? mask[gi] / 255 : 1;
            if (next) next[i] = sa * m * k;
            const as = sa * k * m * (l.clip ? base[i] : 1);
            if (as <= 0) continue;
            const ab = acc[o + 3];
            const ao = as + ab * (1 - as);
            const keep = (1 - as) * ab, mix = as * ab, fresh = as * (1 - ab);
            if (normal) {
                acc[o] = (as * sr + keep * acc[o]) / ao;
                acc[o + 1] = (as * sg + keep * acc[o + 1]) / ao;
                acc[o + 2] = (as * sb + keep * acc[o + 2]) / ao;
            } else {
                const cr = acc[o], cg = acc[o + 1], cb = acc[o + 2];
                acc[o] = (fresh * sr + mix * blend(mode, cr, sr) + keep * cr) / ao;
                acc[o + 1] = (fresh * sg + mix * blend(mode, cg, sg) + keep * cg) / ao;
                acc[o + 2] = (fresh * sb + mix * blend(mode, cb, sb) + keep * cb) / ao;
            }
            acc[o + 3] = ao;
        }
        if (next) base = next;
    }
    return acc;
}

export function sameLook(a: Layer[], b: Layer[]) {
    return a.length === b.length && a.every((l, i) => {
        const o = b[i];
        return l === o || (l.kind === o.kind && l.visible === o.visible && l.opacity === o.opacity && l.blend === o.blend
            && l.clip === o.clip && l.px === o.px && l.mask === o.mask && l.filters === o.filters && l.parent === o.parent);
    });
}

export function toImageData(buf: Float32Array, w: number, h: number) {
    const img = new ImageData(w, h);
    const d = img.data;
    for (let i = 0; i < buf.length; i++) d[i] = buf[i] * 255;
    return img;
}

const THUMB_MAX = 64;

function thumbGrid(w: number, h: number) {
    const k = Math.max(1, Math.ceil(Math.max(w, h) / THUMB_MAX));
    const tw = Math.ceil(w / k), th = Math.ceil(h / k);
    const at = (j: number) => ((j / tw) | 0) * k * w + (j % tw) * k;
    return { k, tw, th, at };
}

export function layerThumb(l: Layer, w: number, h: number) {
    const px = l.px;
    if (!px) return null;
    const g = thumbGrid(w, h);
    const buf = toFloat(Array.from({ length: g.tw * g.th }, (_, j) => px[g.at(j)]));
    applyFilters(buf, g.tw, l.filters, undefined, 0, 0, g.k);
    return toImageData(buf, g.tw, g.th);
}

export function groupThumb(layers: Layer[], id: string, w: number, h: number) {
    const g = thumbGrid(w, h);
    return toImageData(compositeRegion(layers, w, { x: 0, y: 0, w: g.tw, h: g.th }, g.k, id), g.tw, g.th);
}

export function maskThumb(mask: number[], w: number, h: number) {
    const g = thumbGrid(w, h);
    const img = new ImageData(g.tw, g.th);
    for (let j = 0; j < g.tw * g.th; j++) {
        const v = mask[g.at(j)];
        img.data[j * 4] = img.data[j * 4 + 1] = img.data[j * 4 + 2] = v;
        img.data[j * 4 + 3] = 255;
    }
    return img;
}

function shrink(img: ImageData) {
    const k = Math.ceil(Math.max(img.width, img.height) / THUMB_MAX);
    if (k <= 1) return img;
    const w = Math.ceil(img.width / k), h = Math.ceil(img.height / k);
    const out = new ImageData(w, h);
    const src = new Uint32Array(img.data.buffer, img.data.byteOffset, img.width * img.height);
    const dst = new Uint32Array(out.data.buffer);
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) dst[y * w + x] = src[y * k * img.width + x * k];
    return out;
}

const BMP_HEAD = 14 + 108;

export function imageToUrl(img: ImageData) {
    const small = shrink(img);
    const w = small.width, h = small.height;
    const size = BMP_HEAD + w * h * 4;
    const buf = new Uint8Array(size);
    const v = new DataView(buf.buffer);
    buf[0] = 66;
    buf[1] = 77;
    v.setUint32(2, size, true);
    v.setUint32(10, BMP_HEAD, true);
    v.setUint32(14, 108, true);
    v.setInt32(18, w, true);
    v.setInt32(22, -h, true);
    v.setUint16(26, 1, true);
    v.setUint16(28, 32, true);
    v.setUint32(30, 3, true);
    v.setUint32(34, w * h * 4, true);
    v.setUint32(54, 0x00ff0000, true);
    v.setUint32(58, 0x0000ff00, true);
    v.setUint32(62, 0x000000ff, true);
    v.setUint32(66, 0xff000000, true);
    v.setUint32(70, 0x73524742, true);
    const d = small.data;
    for (let i = 0, o = BMP_HEAD; i < d.length; i += 4, o += 4) {
        buf[o] = d[i + 2];
        buf[o + 1] = d[i + 1];
        buf[o + 2] = d[i];
        buf[o + 3] = d[i + 3];
    }
    let s = "";
    for (let i = 0; i < buf.length; i += 0x8000) s += String.fromCharCode.apply(null, buf.subarray(i, i + 0x8000) as unknown as number[]);
    return "data:image/bmp;base64," + btoa(s);
}

const compositeCache = new WeakMap<Layer[], string>();

export function layersUrl(layers: Layer[], w: number, h: number) {
    let url = compositeCache.get(layers);
    if (!url) {
        const g = thumbGrid(w, h);
        compositeCache.set(layers, url = imageToUrl(toImageData(compositeRegion(layers, w, { x: 0, y: 0, w: g.tw, h: g.th }, g.k), g.tw, g.th)));
    }
    return url;
}

export function textureUrl(t: Texture) {
    return layersUrl(t.layers, t.w, t.h);
}

export function texturePng(t: Texture, frames: number[] = [t.frame]) {
    const c = document.createElement("canvas");
    c.width = t.w;
    c.height = t.h * frames.length;
    const g = c.getContext("2d");
    frames.forEach((f, i) => g?.putImageData(toImageData(compositeLayers(frameLayers(t, f), t.w, t.h), t.w, t.h), 0, t.h * i));
    return new Promise<Uint8Array>((resolve, reject) => {
        c.toBlob(async blob => {
            if (!blob) return reject(new Error("png encode failed"));
            resolve(new Uint8Array(await blob.arrayBuffer()));
        }, "image/png");
    });
}

export function normalizeHex(hex: string) {
    const h = String(hex).trim().replace(/^#/, "").toLowerCase();
    if (/^[0-9a-f]{8}$/.test(h)) return "#" + h;
    if (/^[0-9a-f]{6}$/.test(h)) return "#" + h + "ff";
    if (/^[0-9a-f]{3}$/.test(h)) return "#" + h.split("").map(c => c + c).join("") + "ff";
    return null;
}

export function hexToValue(hex: string) {
    return parseInt((normalizeHex(hex) ?? "#000000ff").slice(1), 16) >>> 0;
}

export function valueToHex(v: number) {
    return "#" + (v >>> 0).toString(16).padStart(8, "0");
}

export function rgbHex(hex: string) {
    return (normalizeHex(hex) ?? "#000000ff").slice(0, 7);
}

export function alphaOf(hex: string) {
    return parseInt((normalizeHex(hex) ?? "#000000ff").slice(7, 9), 16);
}

export function withAlpha(hex: string, a: number) {
    return rgbHex(hex) + Math.max(0, Math.min(255, Math.round(a))).toString(16).padStart(2, "0");
}

export function over(dst: number, src: number, k: number) {
    const sa = (src & 255) / 255 * k;
    if (sa <= 0) return dst >>> 0;
    const da = (dst & 255) / 255;
    const oa = sa + da * (1 - sa);
    if (oa <= 0) return 0;
    const ch = (s: number) => {
        const cs = (src >>> s) & 255, cd = (dst >>> s) & 255;
        return Math.round((cs * sa + cd * da * (1 - sa)) / oa) & 255;
    };
    return ((ch(24) << 24) | (ch(16) << 16) | (ch(8) << 8) | Math.round(oa * 255)) >>> 0;
}

export function mix(a: number, b: number, k: number) {
    k = Math.max(0, Math.min(1, k));
    if (k <= 0) return a >>> 0;
    if (k >= 1) return b >>> 0;
    const aa = (a & 255) / 255, ba = (b & 255) / 255;
    const oa = aa + (ba - aa) * k;
    if (oa <= 0) return 0;
    const ch = (s: number) => Math.round((((a >>> s) & 255) * aa * (1 - k) + ((b >>> s) & 255) * ba * k) / oa) & 255;
    return ((ch(24) << 24) | (ch(16) << 16) | (ch(8) << 8) | Math.round(oa * 255)) >>> 0;
}

export function average(values: number[]) {
    let r = 0, g = 0, b = 0, a = 0;
    for (const v of values) {
        const va = v & 255;
        r += (v >>> 24) * va;
        g += ((v >>> 16) & 255) * va;
        b += ((v >>> 8) & 255) * va;
        a += va;
    }
    if (!a) return 0;
    const ch = (c: number) => Math.round(c / a) & 255;
    return ((ch(r) << 24) | (ch(g) << 16) | (ch(b) << 8) | Math.round(a / values.length)) >>> 0;
}

export function erase(dst: number, k: number) {
    const a = Math.round((dst & 255) * (1 - Math.max(0, Math.min(1, k))));
    return a <= 0 ? 0 : ((dst & 0xffffff00) | a) >>> 0;
}

export function shade(dst: number, k: number) {
    if (!(dst & 255)) return dst >>> 0;
    const ch = (s: number) => {
        const c = (dst >>> s) & 255;
        return Math.max(0, Math.min(255, Math.round(k > 0 ? c + (255 - c) * k : c * (1 + k))));
    };
    return ((ch(24) << 24) | (ch(16) << 16) | (ch(8) << 8) | (dst & 255)) >>> 0;
}

export function grayValue(m: number) {
    return ((m << 24) | (m << 16) | (m << 8) | 255) >>> 0;
}

export function valueToMask(v: number) {
    const r = ((v >>> 24) & 255) / 255, g = ((v >>> 16) & 255) / 255, b = ((v >>> 8) & 255) / 255;
    return Math.round(lum(r, g, b) * (v & 255));
}

export function luminance255(hex: string) {
    const [r, g, b] = hexRgb(hex);
    return Math.round(lum(r, g, b) * 255);
}
