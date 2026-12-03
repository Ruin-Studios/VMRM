import { compositeLayers, newLayer, type Layer } from "./layers";

export function toPx(buf: Float32Array) {
    const n = buf.length / 4;
    const px = new Array<number>(n);
    for (let i = 0; i < n; i++) {
        const o = i * 4;
        const a = Math.round(buf[o + 3] * 255);
        px[i] = a === 0 ? 0 : ((Math.round(buf[o] * 255) << 24) | (Math.round(buf[o + 1] * 255) << 16) | (Math.round(buf[o + 2] * 255) << 8) | a) >>> 0;
    }
    return px;
}

function baked(name: string, layers: Layer[], w: number, h: number): Layer {
    const l = newLayer(w, h, name);
    l.px = toPx(compositeLayers(layers, w, h));
    return l;
}

export function mergeDown(layers: Layer[], index: number, w: number, h: number) {
    const lower = layers[index - 1], upper = layers[index];
    const merged = baked(lower.name, [{ ...lower, parent: undefined }, { ...upper, parent: undefined }], w, h);
    if (lower.parent) merged.parent = lower.parent;
    const out = layers.slice();
    out.splice(index - 1, 2, merged);
    return { layers: out, active: merged.id };
}

export function canMergeDown(layers: Layer[], index: number) {
    return index > 0 && layers[index - 1].kind === "normal" && layers[index].kind !== "group" && layers[index - 1].parent === layers[index].parent;
}

export function mergeVisible(layers: Layer[], w: number, h: number) {
    const visible = layers.filter(l => l.visible);
    if (!visible.length) return null;
    const merged = baked("Merged", layers, w, h);
    const first = layers.indexOf(visible[0]);
    const out = layers.filter(l => !l.visible && l.kind !== "group").map(({ parent, ...l }) => l as Layer);
    out.splice(Math.min(first, out.length), 0, merged);
    return { layers: out, active: merged.id };
}

export function flatten(layers: Layer[], w: number, h: number) {
    const merged = baked("Layer 1", layers, w, h);
    return { layers: [merged], active: merged.id };
}

export function flipLayer(l: Layer, w: number, h: number, vertical: boolean): Layer {
    const map = (a: number[] | null) => {
        if (!a) return a;
        const out = new Array<number>(a.length);
        for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) out[y * w + x] = vertical ? a[(h - 1 - y) * w + x] : a[y * w + (w - 1 - x)];
        return out;
    };
    return { ...l, px: map(l.px), mask: map(l.mask) };
}

export function applyMask(l: Layer): Layer {
    if (!l.mask || !l.px) return { ...l, mask: null };
    const m = l.mask;
    const px = l.px.map((v, i) => {
        const a = Math.round((v & 255) * m[i] / 255);
        return a === 0 ? 0 : ((v & 0xffffff00) | a) >>> 0;
    });
    return { ...l, px, mask: null };
}

export function alphaSelection(l: Layer, size: number) {
    const out = new Uint8Array(size);
    if (l.px) for (let i = 0; i < size; i++) out[i] = (l.px[i] & 255) > 0 ? 1 : 0;
    else if (l.mask) for (let i = 0; i < size; i++) out[i] = l.mask[i] > 0 ? 1 : 0;
    return out;
}

export function fillLayer(l: Layer, color: number, sel: Uint8Array | null): Layer {
    if (!l.px) return l;
    return { ...l, px: l.px.map((v, i) => !sel || sel[i] ? color : v) };
}
