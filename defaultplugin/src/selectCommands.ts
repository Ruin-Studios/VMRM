import type { Command, WorkspaceContext } from "vmrm-sdk";
import { newLayer, type Layer, type Texture } from "./layers";
import { activeLayer, findTexture, K, remember, updateTexture } from "./texture";
import { invertMask, selectionStore } from "./selection";
import { MOVE } from "./brushes";
import type { PackData } from "./pack";

type Ctx = WorkspaceContext<PackData>;
type Clip = { w: number, h: number, px: number[], mask: Uint8Array };

let clipboard: Clip | null = null;

function current(ctx: Ctx) {
    const tex = findTexture(ctx.data, ctx.activeDoc);
    return tex ? { tex, layer: activeLayer(tex), sel: selectionStore.get(tex.id) } : null;
}

export function copySelection(tex: Texture, layer: Layer, sel: Uint8Array | null) {
    const px = layer.px;
    if (!px) return false;
    const mask = sel ?? new Uint8Array(tex.w * tex.h).fill(1);
    clipboard = { w: tex.w, h: tex.h, px: px.map((v, i) => mask[i] ? v : 0), mask };
    return true;
}

function copy(ctx: Ctx) {
    const c = current(ctx);
    return c ? copySelection(c.tex, c.layer, c.sel) : false;
}

function clear(ctx: Ctx) {
    const c = current(ctx);
    if (!c?.sel || !c.layer.px) return;
    const sel = c.sel;
    remember(ctx.project.id, c.tex);
    updateTexture(ctx.setData, c.tex.id, t => ({
        ...t,
        layers: t.layers.map(l => l.id === c.layer.id && l.px ? { ...l, px: l.px.map((v, i) => sel[i] ? 0 : v) } : l)
    }));
}

function paste(ctx: Ctx) {
    const c = current(ctx);
    if (!c || !clipboard) return;
    const { tex } = c;
    const clip = clipboard;
    const layer = newLayer(tex.w, tex.h, "Pasted");
    const mask = new Uint8Array(tex.w * tex.h);
    for (let y = 0; y < Math.min(tex.h, clip.h); y++) for (let x = 0; x < Math.min(tex.w, clip.w); x++) {
        const i = y * tex.w + x, j = y * clip.w + x;
        layer.px![i] = clip.px[j];
        mask[i] = clip.mask[j];
    }
    remember(ctx.project.id, tex);
    updateTexture(ctx.setData, tex.id, t => {
        const index = t.layers.findIndex(l => l.id === t.active);
        const layers = t.layers.slice();
        layers.splice(index + 1, 0, layer);
        return { ...t, layers, active: layer.id };
    });
    ctx.shared.set(K.maskEdit, false);
    ctx.shared.set(K.tool, MOVE);
    selectionStore.set(tex.id, mask);
}

const has = (ctx: Ctx) => !!findTexture(ctx.data, ctx.activeDoc);
const hasSel = (ctx: Ctx) => { const c = current(ctx); return !!c?.sel; };

export const selectCommands: Command<PackData>[] = [
    { id: "copy", title: "Copy", menu: "Edit", shortcut: "Ctrl+C", enabled: has, run: ctx => { copy(ctx); } },
    { id: "cut", title: "Cut", menu: "Edit", shortcut: "Ctrl+X", enabled: hasSel, run: ctx => { if (hasSel(ctx) && copy(ctx)) clear(ctx); } },
    { id: "paste", title: "Paste", menu: "Edit", shortcut: "Ctrl+V", enabled: ctx => has(ctx) && !!clipboard, run: paste },
    { id: "delete", title: "Delete", menu: "Edit", shortcut: "Delete", enabled: hasSel, run: clear },
    { id: "select-all", title: "Select All", menu: "Edit", shortcut: "Ctrl+A", enabled: has, run: ctx => { const c = current(ctx); if (c) selectionStore.set(c.tex.id, new Uint8Array(c.tex.w * c.tex.h).fill(1)); } },
    { id: "deselect", title: "Deselect", menu: "Edit", shortcut: "Ctrl+D", enabled: hasSel, run: ctx => { const c = current(ctx); if (c) selectionStore.set(c.tex.id, null); } },
    { id: "invert-selection", title: "Invert Selection", menu: "Edit", shortcut: "Ctrl+Shift+I", enabled: has, run: ctx => { const c = current(ctx); if (c) selectionStore.set(c.tex.id, invertMask(c.sel, c.tex.w * c.tex.h)); } }
];
