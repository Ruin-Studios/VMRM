import type { WorkspaceContext } from "vmrm-sdk";
import { newLayer, valueToMask, type Layer, type Texture } from "./layers";
import { remember, updateTexture } from "./texture";
import { selectionStore } from "./selection";
import { commitPixels, layerTarget } from "./paint";
import type { PackData } from "./pack";

export type SelTarget = {
    projectId: string,
    setData: WorkspaceContext<PackData>["setData"],
    tex: Texture,
    layer: Layer,
    mask: boolean,
    sel: Uint8Array
};

export type Transform = "flipH" | "flipV" | "rotate";

export function selBounds(sel: Uint8Array, w: number, h: number) {
    let x0 = w, y0 = h, x1 = -1, y1 = -1;
    for (let i = 0; i < sel.length; i++) {
        if (!sel[i]) continue;
        const x = i % w, y = (i / w) | 0;
        if (x < x0) x0 = x;
        if (x > x1) x1 = x;
        if (y < y0) y0 = y;
        if (y > y1) y1 = y;
    }
    return x1 < 0 ? null : { x: x0, y: y0, w: x1 - x0 + 1, h: y1 - y0 + 1 };
}

function write(t: SelTarget, out: number[]) {
    remember(t.projectId, t.tex);
    commitPixels(t.setData, t.tex.id, t.layer.id, t.mask, out);
}

function target(t: SelTarget) {
    return layerTarget(t.tex, t.layer, t.mask);
}

export function fillSel(t: SelTarget, color: number) {
    const v = t.mask ? valueToMask(color) : color;
    write(t, target(t).map((p, i) => t.sel[i] ? v : p));
}

export function clearSel(t: SelTarget) {
    write(t, target(t).map((p, i) => t.sel[i] ? 0 : p));
}

export function outlineSel(t: SelTarget, color: number) {
    const { w, h } = t.tex, s = t.sel;
    const v = t.mask ? valueToMask(color) : color;
    write(t, target(t).map((p, i) => {
        if (!s[i]) return p;
        const x = i % w, y = (i / w) | 0;
        const edge = x === 0 || y === 0 || x === w - 1 || y === h - 1 || !s[i - 1] || !s[i + 1] || !s[i - w] || !s[i + w];
        return edge ? v : p;
    }));
}

export function transformSel(t: SelTarget, kind: Transform) {
    const { w, h } = t.tex;
    const b = selBounds(t.sel, w, h);
    if (!b) return;
    const src = target(t);
    const out = src.map((p, i) => t.sel[i] ? 0 : p);
    const mask = new Uint8Array(w * h);
    const ox = kind === "rotate" ? b.x + Math.floor((b.w - b.h) / 2) : b.x;
    const oy = kind === "rotate" ? b.y + Math.floor((b.h - b.w) / 2) : b.y;
    for (let i = 0; i < t.sel.length; i++) {
        if (!t.sel[i]) continue;
        const lx = i % w - b.x, ly = ((i / w) | 0) - b.y;
        const [nx, ny] = kind === "flipH" ? [b.w - 1 - lx, ly] : kind === "flipV" ? [lx, b.h - 1 - ly] : [b.h - 1 - ly, lx];
        const x = ox + nx, y = oy + ny;
        if (x < 0 || y < 0 || x >= w || y >= h) continue;
        out[y * w + x] = src[i];
        mask[y * w + x] = 1;
    }
    write(t, out);
    selectionStore.set(t.tex.id, mask);
}

export function resizeSel(tex: Texture, sel: Uint8Array, grow: boolean) {
    const { w, h } = tex;
    const out = new Uint8Array(w * h);
    for (let i = 0; i < out.length; i++) {
        const x = i % w, y = (i / w) | 0;
        const n = [x > 0 ? sel[i - 1] : -1, x < w - 1 ? sel[i + 1] : -1, y > 0 ? sel[i - w] : -1, y < h - 1 ? sel[i + w] : -1];
        out[i] = grow ? (sel[i] || n.some(v => v === 1) ? 1 : 0) : (sel[i] && n.every(v => v !== 0) ? 1 : 0);
    }
    selectionStore.set(tex.id, out);
}

export function selToLayer(t: SelTarget) {
    const px = t.layer.px;
    if (!px) return;
    const layer = newLayer(t.tex.w, t.tex.h, t.layer.name + " Copy");
    layer.px = px.map((v, i) => t.sel[i] ? v : 0);
    remember(t.projectId, t.tex);
    updateTexture(t.setData, t.tex.id, tx => {
        const index = tx.layers.findIndex(l => l.id === tx.active);
        const layers = tx.layers.slice();
        layers.splice(index + 1, 0, layer);
        return { ...tx, layers, active: layer.id };
    });
}

export function selToMask(t: SelTarget) {
    const mask = Array.from(t.sel, v => v ? 255 : 0);
    remember(t.projectId, t.tex);
    updateTexture(t.setData, t.tex.id, tx => ({ ...tx, layers: tx.layers.map(l => l.id === t.layer.id ? { ...l, mask } : l) }));
}
