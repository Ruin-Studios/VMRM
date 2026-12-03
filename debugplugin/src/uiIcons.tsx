import { useEffect } from "react";
import type { WorkspaceContext } from "vmrm-sdk";
import type { PackData, TextureProjectSpec } from "../../defaultplugin/src/pack";
import { svgs } from "../../defaultplugin/src/icons";
import { normalize, syncFrame, texturePng, type Texture } from "../../defaultplugin/src/layers";
import { blankTexture } from "../../defaultplugin/src/models";
import { decodePng } from "../../defaultplugin/src/textureImport";
import { api } from "../../defaultplugin/src/runtime";

export const UI_ICON = `<svg viewBox="0 0 16 16" xmlns="http://www.w3.org/2000/svg"><rect x="1" y="1" width="14" height="14" fill="#263238"/><rect x="2" y="2" width="12" height="1" fill="#3a4a52"/><g fill="#d6d6e4"><rect x="3" y="4" width="1" height="3"/><rect x="5" y="4" width="1" height="3"/><rect x="4" y="7" width="1" height="1"/><rect x="7" y="4" width="1" height="4"/><rect x="8" y="5" width="1" height="1"/><rect x="9" y="4" width="1" height="4"/><rect x="3" y="9" width="2" height="1"/><rect x="3" y="10" width="1" height="3"/><rect x="5" y="10" width="1" height="1"/><rect x="4" y="11" width="1" height="1"/><rect x="5" y="12" width="1" height="1"/><rect x="7" y="9" width="1" height="4"/><rect x="8" y="10" width="1" height="1"/><rect x="9" y="9" width="1" height="4"/></g></svg>`;

const TEMPLATE = 16;
const MARK = "titlebarMark";
const LINES = "titlebarLines";

const GLYPHS: Record<string, string[]> = {
    V: ["1...1", "1...1", "1...1", ".1.1.", "..1.."],
    M: ["1...1", "11.11", "1.1.1", "1...1", "1...1"],
    R: ["111.", "1..1", "111.", "1.1.", "1..1"]
};

const rgba = (r: number, g: number, b: number, a: number) => (((r & 255) << 24) | ((g & 255) << 16) | ((b & 255) << 8) | (a & 255)) >>> 0;

function markSeed() {
    const cells: [number, number][] = [];
    let left = 0;
    for (const ch of "VMRM") {
        const g = GLYPHS[ch];
        g.forEach((row, y) => [...row].forEach((c, x) => { if (c === "1") cells.push([left + x, y]); }));
        left += g[0].length + 1;
    }
    const w = left, h = 6;
    const px = new Array(w * h).fill(0);
    for (const [x, y] of cells) px[(y + 1) * w + x + 1] = rgba(0, 0, 0, 90);
    for (const [x, y] of cells) px[y * w + x] = y < 2 ? rgba(236, 236, 246, 255) : rgba(194, 194, 210, 255);
    return { w, h, px };
}

function linesSeed() {
    const px = new Array(16).fill(0);
    for (let y = 0; y < 4; y++) px[y * 4 + 3 - y] = rgba(214, 214, 228, 70);
    return { w: 4, h: 4, px };
}

async function svgSeed(svg: string) {
    const color = "#d8d8d8";
    const sized = svg.replace(/currentColor/g, color).replace("<svg", `<svg width="${TEMPLATE}" height="${TEMPLATE}" fill="${color}"`);
    const img = new Image();
    img.src = "data:image/svg+xml;charset=utf-8," + encodeURIComponent(sized);
    await img.decode();
    const c = document.createElement("canvas");
    c.width = c.height = TEMPLATE;
    const g = c.getContext("2d")!;
    g.drawImage(img, 0, 0, TEMPLATE, TEMPLATE);
    const d = g.getImageData(0, 0, TEMPLATE, TEMPLATE).data;
    const px: number[] = [];
    for (let i = 0; i < d.length; i += 4) px.push(rgba(d[i], d[i + 1], d[i + 2], d[i + 3]));
    return { w: TEMPLATE, h: TEMPLATE, px };
}

function snake(name: string) {
    return name.replace(/([a-z0-9])([A-Z])/g, "$1_$2").toLowerCase().replace(/[^a-z0-9_.-]+/g, "_");
}

function pathOf(name: string, owner: string) {
    if (name === MARK) return "titlebar/mark";
    if (name === LINES) return "titlebar/lines";
    const short = owner !== "vmrm" && name.startsWith(owner + ".") ? name.slice(owner.length + 1) : name;
    return "icons/" + (owner === "vmrm" ? "app" : owner.split(".").pop()) + "/" + snake(short);
}

function hash(bytes: Uint8Array) {
    let h = 0x811c9dc5;
    for (let i = 0; i < bytes.length; i++) h = Math.imul(h ^ bytes[i], 0x01000193) >>> 0;
    return h.toString(36) + ":" + bytes.length;
}

export function pixelKey(t: Texture) {
    let h = 0x811c9dc5;
    const n = normalize(t);
    for (const l of n.layers) {
        h = Math.imul(h ^ (l.visible ? 1 : 2), 0x01000193) >>> 0;
        for (const v of l.px ?? []) h = Math.imul(h ^ v, 0x01000193) >>> 0;
    }
    return n.layers.length + ":" + h.toString(36);
}

export function untouched(t: Texture) {
    return !!t.templated && !!t.seedKey && pixelKey(t) === t.seedKey;
}

export function tinted(url: string, w: number, h: number) {
    return `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}" viewBox="0 0 ${w} ${h}"><filter id="t" color-interpolation-filters="sRGB"><feColorMatrix type="matrix" values=".33 .33 .33 0 .12  .2 .2 .2 0 .06  .05 .05 .05 0 0  0 0 0 1 0"/></filter><image href="${url}" width="${w}" height="${h}" filter="url(#t)" style="image-rendering:pixelated"/></svg>`;
}

const pngOf = (t: Texture) => texturePng(syncFrame(normalize(t)), [0]);

export async function uiTextures(have: Texture[]) {
    const taken = new Set(have.map(t => t.path));
    const targets = new Set(have.map(t => t.target).filter(Boolean));
    const out: Texture[] = [];
    for (const it of api().icons.list()) {
        if (targets.has(it.name)) continue;
        let seed: { w: number, h: number, px: number[] } | null = null;
        let templated = false;
        const bytes = it.overridden ? await api().icons.read(it.name).catch(() => null) : null;
        if (bytes) seed = await decodePng(bytes).catch(() => null);
        if (!seed) {
            templated = true;
            seed = it.name === MARK ? markSeed() : it.name === LINES ? linesSeed() : await svgSeed(it.svg).catch(() => null);
        }
        if (!seed) continue;
        let path = pathOf(it.name, it.owner);
        for (let n = 2; taken.has(path); n++) path = pathOf(it.name, it.owner) + "_" + n;
        taken.add(path);
        const blank = blankTexture(path, seed.w, seed.h);
        const layer = { ...blank.layers[0], px: seed.px };
        const t: Texture = { ...blank, layers: [layer], frames: [{ ...blank.frames[0], layers: [layer] }], target: it.name, ...(templated ? { templated: true } : {}) };
        t.synced = hash(await pngOf(t));
        if (templated) t.seedKey = pixelKey(t);
        out.push(t);
    }
    out.sort((a, b) => a.path.localeCompare(b.path));
    return out;
}

const written = new Map<string, string>();
let queue: Promise<void> = Promise.resolve();

async function sync(textures: Texture[]) {
    for (const t of textures) {
        if (!t.target) continue;
        const png = await pngOf(t);
        const key = hash(png);
        if (key === (written.get(t.target) ?? t.synced)) continue;
        if (key === t.synced && t.templated) await api().icons.remove(t.target);
        else await api().icons.write(t.target, png);
        written.set(t.target, key);
    }
}

export function UiSync({ textures }: { textures: Texture[] }) {
    useEffect(() => {
        const timer = window.setTimeout(() => {
            queue = queue.then(() => sync(textures)).catch(e => api().notify(e instanceof Error ? e.message : String(e), "error"));
        }, 400);
        return () => window.clearTimeout(timer);
    }, [textures]);
    return null;
}

async function addMissingIcons(ctx: WorkspaceContext<PackData>) {
    const fresh = await uiTextures(ctx.data.textures);
    if (fresh.length) ctx.setData(d => ({ ...d, textures: [...d.textures, ...fresh.filter(t => !d.textures.some(x => x.target === t.target))] }));
    api().notify(fresh.length ? `+${fresh.length}` : "No changes.");
}

export function uiIconsSpec(): TextureProjectSpec {
    return {
        id: "vmrm-ui",
        group: "VMRM",
        name: "UI Icons",
        description: "Icons and title bar · drawn here, applied to VMRM as you paint",
        icon: UI_ICON,
        single: true,
        kind: "ui",
        root: "ui",
        create: async () => ({ kind: "ui", version: "1.20.1", format: 15, description: "", namespace: "vmrm", icon: null, textures: await uiTextures([]) }),
        initialDocs: data => {
            const mark = data.textures.find(t => t.target === MARK);
            return mark ? [mark.id] : data.textures.length ? [data.textures[0].id] : [];
        },
        thumbnailTexture: data => data.textures.find(t => t.target === MARK),
        leafIcon: (t, url) => untouched(t) ? tinted(url, t.w, t.h) : url,
        Extra: UiSync,
        commands: [{ id: "ui-reload", icon: svgs.redo, title: "Add Missing Icons", menu: "File", run: addMissingIcons }]
    };
}
