import type { WorkspaceContext } from "vmrm-sdk";
import { normalize, syncFrame, type Frame, type Layer, type Texture } from "./layers";
import { history } from "./runtime";
import type { PackData } from "./pack";
import { selectionStore } from "./selection";

export const K = {
    brush: "img.brush2",
    tool: "img.tool2",
    userBrushes: "img.userBrushes",
    brushSettings: "img.brushSettings",
    radialPages: "img.radialPages",
    color: "img.color",
    maskEdit: "img.maskEdit",
    recent: "img.recent",
    palettes: "img.palettes",
    palette: "img.palette",
    toolPage: "img.toolPage",
    colorPage: "img.colorPage",
    onion: "img.onion",
    play: "img.play",
    uvView: "img.uvView",
    modelShader: "img.modelShader",
    modelNight: "img.modelNight",
    perfect: "img.perfect",
    shapeFill: "img.shapeFill"
};

export const DEFAULT_COLOR = "#5d9c3aff";

export const MODEL_PREFIX = "model:";

export function findModel(data: PackData, docId: string | null) {
    return docId?.startsWith(MODEL_PREFIX) ? (data.models ?? []).find(m => MODEL_PREFIX + m.id === docId) ?? null : null;
}

export function docTextureId(data: PackData, docId: string | null) {
    if (!docId?.startsWith(MODEL_PREFIX)) return docId;
    const m = findModel(data, docId);
    if (!m) return null;
    const ok = (id: string | null | undefined) => !!id && data.textures.some(t => t.id === id);
    const cur = m.bind[m.slot];
    return ok(cur) ? cur : Object.values(m.bind).find(ok) ?? null;
}

export function findTexture(data: PackData, docId: string | null) {
    const id = docTextureId(data, docId);
    const raw = id ? data.textures.find(t => t.id === id) : undefined;
    return raw ? normalize(raw) : null;
}

function structure(layers: Layer[]) {
    return JSON.stringify(layers.map(l => [l.id, l.name, l.kind, l.visible, l.opacity, l.blend, l.clip, !!l.mask, l.filters, l.from ?? null, l.parent ?? null, !!l.collapsed]));
}

function strip(t: Texture): Texture {
    return t.layers.some(l => l.from) ? { ...t, layers: t.layers.map(({ from, ...l }) => l as Layer) } : t;
}

function propagate(prev: Texture, next: Texture): Texture {
    if (next.frames !== prev.frames || next.layers === prev.layers) return next;
    if (next.frames.length < 2 || structure(prev.layers) === structure(next.layers)) return strip(next);
    const n = next.w * next.h;
    const layers = next.layers.map(({ from, ...l }) => l as Layer);
    const frames = next.frames.map((f, i) => {
        if (i === next.frame) return f;
        const own = next.layers.map(L => {
            const { from, ...base } = L;
            const mine = f.layers.find(x => x.id === L.id) ?? (from ? f.layers.find(x => x.id === from) : undefined);
            if (mine) return { ...base, px: L.kind !== "normal" ? null : mine.px ?? new Array(n).fill(0), mask: L.mask ? mine.mask ?? L.mask : null } as Layer;
            return { ...base, px: L.px ? new Array(n).fill(0) : null, mask: L.mask ? new Array(n).fill(255) : null } as Layer;
        });
        return { ...f, layers: own, active: own.some(l => l.id === f.active) ? f.active : next.active };
    });
    return { ...next, layers, frames };
}

export function updateTexture(setData: WorkspaceContext<PackData>["setData"], id: string, fn: (t: Texture) => Texture) {
    setData(d => ({
        ...d,
        textures: d.textures.map(t => {
            if (t.id !== id) return t;
            const prev = normalize(t);
            return syncFrame(propagate(prev, fn(prev)));
        })
    }));
}

export function updateLayer(setData: WorkspaceContext<PackData>["setData"], texId: string, layerId: string, fn: (l: Layer) => Layer) {
    updateTexture(setData, texId, t => ({ ...t, layers: t.layers.map(l => l.id === layerId ? fn(l) : l) }));
}

export function activeLayer(t: Texture) {
    return t.layers.find(l => l.id === t.active) ?? t.layers[t.layers.length - 1];
}

export type Snapshot = { frames: Frame[], frame: number, seq?: number, sel?: Uint8Array | null };

let seq = 0;
export function nextSeq() {
    return ++seq;
}

export function topSeq(list: unknown[]) {
    const top = list[list.length - 1] as { seq?: number } | undefined;
    return top ? top.seq ?? 0 : -1;
}

export function snapshot(t: Texture): Snapshot {
    const s = syncFrame(t);
    return { frames: s.frames, frame: s.frame };
}

export function remember(projectId: string, t: Texture) {
    const h = history(projectId, t.id);
    h.undo.push({ ...snapshot(t), seq: nextSeq(), sel: selectionStore.get(t.id) });
    if (h.undo.length > 100) h.undo.shift();
    h.redo = [];
}

export function restore(t: Texture, snap: Snapshot): Texture {
    const f = snap.frames[snap.frame];
    return { ...t, frames: snap.frames, frame: snap.frame, layers: f.layers, active: f.layers.some(l => l.id === t.active) ? t.active : f.active };
}
