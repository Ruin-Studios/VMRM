import type { WorkspaceContext } from "vmrm-sdk";
import { average, compositeLayers, compositeRegion, grayValue, mix, toImageData, valueToHex, valueToMask, type Layer, type Region, type Texture } from "./layers";
import { patternAt, PEN, pixelTool, SMUDGE, spacingStep, stampCells, type BrushInfo, type BrushSetting } from "./brushes";
import { updateTexture } from "./texture";
import type { PackData } from "./pack";

export type Stroke = {
    texId: string, w: number, h: number,
    base: number[], px: number[], cover: Float32Array,
    brush: BrushInfo, setting: BrushSetting, tool: string, color: number,
    mask: boolean, layerId: string, sel: Uint8Array | null,
    layers: Layer[], changed: boolean, pixel: (v: number, x: number, y: number, strength: number) => number,
    wrap?: boolean, perfect?: boolean,
    trail?: { i: number, x: number, y: number, prev: number, cover: number }[],
    carry?: Map<string, number>,
    lastStamp?: [number, number]
};

const live = new Set<(st: Stroke, r: Region) => void>();

export function onLiveStroke(f: (st: Stroke, r: Region) => void) {
    live.add(f);
    return () => { live.delete(f); };
}

const SMUDGE_STRENGTH = .35;

let seed = 1;
export function random() {
    seed = (seed * 16807) % 2147483647;
    return seed / 2147483647;
}

export function line(x0: number, y0: number, x1: number, y1: number) {
    const out: [number, number][] = [];
    const dx = Math.abs(x1 - x0), dy = -Math.abs(y1 - y0);
    const sx = x0 < x1 ? 1 : -1, sy = y0 < y1 ? 1 : -1;
    let err = dx + dy;
    for (;;) {
        out.push([x0, y0]);
        if (x0 === x1 && y0 === y1) return out;
        const e2 = 2 * err;
        if (e2 >= dy) { err += dy; x0 += sx; }
        if (e2 <= dx) { err += dx; y0 += sy; }
    }
}

function region(px: number[], w: number, h: number, x: number, y: number) {
    const target = px[y * w + x];
    const seen = new Uint8Array(w * h);
    const out: number[] = [];
    const stack = [y * w + x];
    while (stack.length) {
        const i = stack.pop()!;
        if (seen[i] || px[i] !== target) continue;
        seen[i] = 1;
        out.push(i);
        const cx = i % w, cy = (i / w) | 0;
        if (cx > 0) stack.push(i - 1);
        if (cx < w - 1) stack.push(i + 1);
        if (cy > 0) stack.push(i - w);
        if (cy < h - 1) stack.push(i + w);
    }
    return out;
}

export function layerTarget(tex: Texture, layer: Layer, mask: boolean) {
    if (mask) return layer.mask ?? new Array(tex.w * tex.h).fill(255);
    return layer.px ?? new Array(tex.w * tex.h).fill(0);
}

type StrokeInput = Omit<Stroke, "base" | "px" | "cover" | "w" | "h" | "texId" | "layers" | "changed" | "pixel">;

function pixelFn(toolKey: string, color: number, mask: boolean) {
    const t = pixelTool(toolKey);
    return (v: number, x: number, y: number, strength: number) => {
        const input = { x, y, color, strength };
        if (mask) return valueToMask(t.pixel(grayValue(v), input) >>> 0);
        return t.pixel(v, input) >>> 0;
    };
}

export function startStroke(o: StrokeInput, tex: Texture, layer: Layer): Stroke {
    const base = layerTarget(tex, layer, o.mask);
    const px = base.slice();
    const layers = tex.layers.map(l => l.id !== layer.id ? l : o.mask ? { ...l, mask: px } : { ...l, px });
    return { ...o, texId: tex.id, w: tex.w, h: tex.h, base, px, cover: new Float32Array(tex.w * tex.h), layers, changed: false, pixel: pixelFn(o.tool, o.color, o.mask) };
}

function apply(st: Stroke, toolKey: string, v: number, x: number, y: number, strength: number) {
    if (toolKey === st.tool) return st.pixel(v, x, y, strength);
    return pixelFn(toolKey, st.color, st.mask)(v, x, y, strength);
}

export function emitLive(st: Stroke, r: Region) {
    live.forEach(f => f(st, r));
}

export function resetStroke(st: Stroke, r: Region | null) {
    if (r) for (let y = r.y; y < r.y + r.h; y++) for (let x = r.x; x < r.x + r.w; x++) st.px[y * st.w + x] = st.base[y * st.w + x];
    st.cover.fill(0);
    st.trail = undefined;
    st.carry = undefined;
    st.lastStamp = undefined;
}

export function unionRegion(a: Region | null, b: Region | null): Region | null {
    if (!a) return b;
    if (!b) return a;
    const x = Math.min(a.x, b.x), y = Math.min(a.y, b.y);
    return { x, y, w: Math.max(a.x + a.w, b.x + b.w) - x, h: Math.max(a.y + a.h, b.y + b.h) - y };
}

export function strokeCells(st: Stroke, cells: [number, number][], skipFirst: boolean): Region | null {
    const opacity = st.setting.opacity / 100;
    const px = st.px;
    let x0 = Infinity, y0 = Infinity, x1 = -1, y1 = -1;
    const grow = (x: number, y: number) => {
        if (x < x0) x0 = x;
        if (y < y0) y0 = y;
        if (x > x1) x1 = x;
        if (y > y1) y1 = y;
    };
    const corner = (i: number, x: number, y: number, prev: number, cover: number) => {
        const t = st.trail ??= [];
        if (t.length && t[t.length - 1].i === i) return;
        t.push({ i, x, y, prev, cover });
        if (t.length > 3) t.shift();
        if (t.length < 3) return;
        const [a, m, c] = t;
        const near = (p: typeof a, q: typeof a) => Math.abs(p.x - q.x) + Math.abs(p.y - q.y) === 1;
        if (!near(a, m) || !near(m, c) || Math.abs(a.x - c.x) !== 1 || Math.abs(a.y - c.y) !== 1) return;
        px[m.i] = m.prev;
        st.cover[m.i] = m.cover;
        grow(m.x, m.y);
        t.splice(1, 1);
    };
    const smudgeAt = (cx: number, cy: number) => {
        const carry = st.carry ??= new Map();
        const first = carry.size === 0;
        const hits: { i: number, x: number, y: number, key: string, s: number }[] = [];
        for (const [dx, dy, s] of stampCells(st.brush, st.setting.size, cx, cy, random)) {
            if (s <= 0) continue;
            let x = cx + dx, y = cy + dy;
            if (st.wrap) {
                x = ((x % st.w) + st.w) % st.w;
                y = ((y % st.h) + st.h) % st.h;
            }
            if (x < 0 || y < 0 || x >= st.w || y >= st.h) continue;
            const i = y * st.w + x;
            if (st.sel && !st.sel[i]) continue;
            hits.push({ i, x, y, key: dx + "," + dy, s });
        }
        if (!hits.length) return;
        const values = hits.map(h => px[h.i]);
        const avg = st.mask ? values.reduce((a, b) => a + b, 0) / values.length : average(values);
        for (const h of hits) {
            const cur = px[h.i];
            const held = carry.get(h.key);
            if (first || held === undefined) {
                carry.set(h.key, cur);
                continue;
            }
            const k = h.s * opacity * SMUDGE_STRENGTH;
            const v = st.mask
                ? Math.round(cur + ((held + avg) / 2 - cur) * k)
                : mix(cur, mix(held, avg, .5), k);
            carry.set(h.key, v);
            if (v === cur) continue;
            px[h.i] = v;
            grow(h.x, h.y);
        }
    };
    const step = spacingStep(st.brush, st.setting.size);
    cells.forEach(([cx, cy], idx) => {
        if (skipFirst && idx === 0) return;
        if (step > 1) {
            const last = st.lastStamp;
            if (last && Math.hypot(cx - last[0], cy - last[1]) < step) return;
            st.lastStamp = [cx, cy];
        }
        if (st.tool === SMUDGE) return smudgeAt(cx, cy);
        for (const [dx, dy, s] of stampCells(st.brush, st.setting.size, cx, cy, random)) {
            if (s <= 0) continue;
            let x = cx + dx, y = cy + dy;
            if (st.wrap) {
                x = ((x % st.w) + st.w) % st.w;
                y = ((y % st.h) + st.h) % st.h;
            }
            if (x < 0 || y < 0 || x >= st.w || y >= st.h) continue;
            const i = y * st.w + x;
            if (st.sel && !st.sel[i]) continue;
            const prev = px[i], cover = st.cover[i];
            if (st.perfect) corner(i, x, y, prev, cover);
            let v: number;
            if (st.setting.overlap) {
                v = st.pixel(px[i], x, y, s * opacity);
            } else {
                if (s <= st.cover[i]) continue;
                st.cover[i] = s;
                v = st.pixel(st.base[i], x, y, s * opacity);
            }
            if (v === px[i]) continue;
            px[i] = v;
            grow(x, y);
        }
    });
    if (x1 < 0) return null;
    st.changed = true;
    const r = { x: x0, y: y0, w: x1 - x0 + 1, h: y1 - y0 + 1 };
    live.forEach(f => f(st, r));
    return r;
}

export function drawStroke(st: Stroke, ctx: CanvasRenderingContext2D | null | undefined, r: Region) {
    if (!ctx) return;
    ctx.putImageData(toImageData(compositeRegion(st.layers, st.w, r), r.w, r.h), r.x, r.y);
}

export function finishStroke(setData: WorkspaceContext<PackData>["setData"], st: Stroke) {
    if (st.changed) commitPixels(setData, st.texId, st.layerId, st.mask, st.px);
    st.changed = false;
}

export function fillStroke(st: Stroke, x: number, y: number) {
    if (st.sel && !st.sel[y * st.w + x]) return null;
    const out = st.base.slice();
    for (const i of region(st.base, st.w, st.h, x, y)) {
        if (st.sel && !st.sel[i]) continue;
        const cx = i % st.w, cy = (i / st.w) | 0;
        const s = patternAt(st.brush, cx, cy) * st.setting.opacity / 100;
        if (s > 0) out[i] = apply(st, PEN, st.base[i], cx, cy, s);
    }
    return out;
}

export function commitPixels(setData: WorkspaceContext<PackData>["setData"], texId: string, layerId: string, mask: boolean, arr: number[]) {
    updateTexture(setData, texId, t => ({
        ...t,
        layers: t.layers.map(l => l.id !== layerId ? l : mask ? { ...l, mask: arr } : { ...l, px: arr })
    }));
}

export function pickColor(tex: Texture, x: number, y: number) {
    const buf = compositeLayers(tex.layers, tex.w, tex.h);
    const o = (y * tex.w + x) * 4;
    if (buf[o + 3] <= 0) return null;
    const v = [0, 1, 2, 3].map(i => Math.round(buf[o + i] * 255));
    return valueToHex(((v[0] << 24) | (v[1] << 16) | (v[2] << 8) | v[3]) >>> 0);
}
