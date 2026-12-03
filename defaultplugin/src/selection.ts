import { useSyncExternalStore } from "react";

export type SelectMode = "replace" | "add" | "subtract";

const masks = new Map<string, Uint8Array>();
const listeners = new Set<() => void>();
let version = 0;

export const selectionStore = {
    get(id: string | null | undefined) {
        return id ? masks.get(id) ?? null : null;
    },
    set(id: string, mask: Uint8Array | null) {
        if (mask && mask.some(v => v)) masks.set(id, mask);
        else masks.delete(id);
        version++;
        listeners.forEach(l => l());
    },
    subscribe(fn: () => void) {
        listeners.add(fn);
        return () => { listeners.delete(fn); };
    }
};

export function useSelection(id: string | null | undefined) {
    useSyncExternalStore(selectionStore.subscribe, () => version);
    return selectionStore.get(id);
}

export function combine(prev: Uint8Array | null, next: Uint8Array, mode: SelectMode) {
    if (mode === "replace" || !prev) return mode === "subtract" ? null : next;
    const out = prev.slice();
    for (let i = 0; i < out.length; i++) {
        if (!next[i]) continue;
        out[i] = mode === "add" ? 1 : 0;
    }
    return out;
}

export function modeOf(e: { shiftKey: boolean, altKey: boolean }): SelectMode {
    return e.altKey ? "subtract" : e.shiftKey ? "add" : "replace";
}

export function rectMask(w: number, h: number, a: [number, number], b: [number, number]) {
    const m = new Uint8Array(w * h);
    const x0 = Math.max(0, Math.min(a[0], b[0])), x1 = Math.min(w - 1, Math.max(a[0], b[0]));
    const y0 = Math.max(0, Math.min(a[1], b[1])), y1 = Math.min(h - 1, Math.max(a[1], b[1]));
    for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) m[y * w + x] = 1;
    return m;
}

export function ellipseMask(w: number, h: number, a: [number, number], b: [number, number]) {
    const m = new Uint8Array(w * h);
    const x0 = Math.min(a[0], b[0]), x1 = Math.max(a[0], b[0]);
    const y0 = Math.min(a[1], b[1]), y1 = Math.max(a[1], b[1]);
    const cx = (x0 + x1 + 1) / 2, cy = (y0 + y1 + 1) / 2;
    const rx = (x1 - x0 + 1) / 2, ry = (y1 - y0 + 1) / 2;
    for (let y = Math.max(0, y0); y <= Math.min(h - 1, y1); y++) for (let x = Math.max(0, x0); x <= Math.min(w - 1, x1); x++) {
        const dx = (x + .5 - cx) / rx, dy = (y + .5 - cy) / ry;
        if (dx * dx + dy * dy <= 1.0001) m[y * w + x] = 1;
    }
    return m;
}

export function polygonMask(w: number, h: number, pts: [number, number][]) {
    const m = new Uint8Array(w * h);
    if (pts.length < 3) {
        for (const [x, y] of pts) {
            const ix = Math.floor(x), iy = Math.floor(y);
            if (ix >= 0 && iy >= 0 && ix < w && iy < h) m[iy * w + ix] = 1;
        }
        return m;
    }
    for (let y = 0; y < h; y++) {
        const py = y + .5;
        const xs: number[] = [];
        for (let i = 0; i < pts.length; i++) {
            const [ax, ay] = pts[i], [bx, by] = pts[(i + 1) % pts.length];
            if ((ay <= py) !== (by <= py)) xs.push(ax + (py - ay) / (by - ay) * (bx - ax));
        }
        xs.sort((p, q) => p - q);
        for (let k = 0; k + 1 < xs.length; k += 2) {
            const from = Math.max(0, Math.ceil(xs[k] - .5)), to = Math.min(w - 1, Math.floor(xs[k + 1] - .5));
            for (let x = from; x <= to; x++) m[y * w + x] = 1;
        }
    }
    return m;
}

export function wandMask(px: number[], w: number, h: number, x: number, y: number) {
    const m = new Uint8Array(w * h);
    const target = px[y * w + x];
    const stack = [y * w + x];
    while (stack.length) {
        const i = stack.pop()!;
        if (m[i] || px[i] !== target) continue;
        m[i] = 1;
        const cx = i % w, cy = (i / w) | 0;
        if (cx > 0) stack.push(i - 1);
        if (cx < w - 1) stack.push(i + 1);
        if (cy > 0) stack.push(i - w);
        if (cy < h - 1) stack.push(i + w);
    }
    return m;
}

export function invertMask(m: Uint8Array | null, size: number) {
    const out = new Uint8Array(size);
    for (let i = 0; i < size; i++) out[i] = m && m[i] ? 0 : 1;
    return out;
}

export function shiftMask(m: Uint8Array, w: number, h: number, dx: number, dy: number) {
    const out = new Uint8Array(w * h);
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
        if (!m[y * w + x]) continue;
        const nx = x + dx, ny = y + dy;
        if (nx >= 0 && ny >= 0 && nx < w && ny < h) out[ny * w + nx] = 1;
    }
    return out;
}

export function edgePath(m: Uint8Array, w: number, h: number) {
    const parts: string[] = [];
    const on = (x: number, y: number) => x >= 0 && y >= 0 && x < w && y < h && !!m[y * w + x];
    for (let y = 0; y <= h; y++) {
        let start = -1, kind = 0;
        for (let x = 0; x <= w; x++) {
            const a = on(x, y - 1), b = on(x, y);
            const k = x < w && a !== b ? (a ? 1 : 2) : 0;
            if (k !== kind) {
                if (kind) parts.push(`M${start} ${y}H${x}`);
                start = x;
                kind = k;
            }
        }
    }
    for (let x = 0; x <= w; x++) {
        let start = -1, kind = 0;
        for (let y = 0; y <= h; y++) {
            const a = on(x - 1, y), b = on(x, y);
            const k = y < h && a !== b ? (a ? 1 : 2) : 0;
            if (k !== kind) {
                if (kind) parts.push(`M${x} ${start}V${y}`);
                start = y;
                kind = k;
            }
        }
    }
    return parts.join("");
}
