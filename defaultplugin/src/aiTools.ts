import type { AiContent, AiTool, WorkspaceContext } from "vmrm-sdk";
import { compositeLayers, DEFAULT_ANIM, frameLayers, newLayer, normalize, normalizeHex, uid, valueToHex, type Layer, type Texture } from "./layers";
import { toPx } from "./layerOps";
import { K, remember, updateTexture } from "./texture";
import { api, loadStored, saveStored } from "./runtime";
import { DEFAULT_PALETTES, type PaletteGroup } from "./brushes";
import { decode } from "./vanilla";
import { checkTiling, describeReport, drawMarks, type SeamReport } from "./seams";
import { amplitudeOf, bellWeights, fromOklab, learnStyle, lineSpread, noiseImage, oklab, profileFn, resampleWeights, tinted } from "./noise";
import { rotated, tileRotation } from "./tiles";
import type { PackData } from "./pack";

type Ctx = WorkspaceContext<PackData>;
type Image = { w: number, h: number, px: number[] };

const PATH = /^[a-z0-9_.-]+(\/[a-z0-9_.-]+)*$/;
const CHARS = "0123456789abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ!#$%&*+-=?@^~<>/|:;()[]{}";

function cleanPath(data: PackData, p: string) {
    return String(p ?? "").trim().replace(/\\/g, "/").replace(new RegExp(`^assets/${data.namespace}/textures/`), "").replace(new RegExp(`^${data.namespace}:`), "").replace(/\.png$/i, "");
}

function textureOf(ctx: Ctx, path: string) {
    const p = cleanPath(ctx.data, path);
    const raw = ctx.data.textures.find(t => t.path === p);
    if (!raw) throw new Error(`No texture ${p}. Use list_textures.`);
    return normalize(raw);
}

function frameIndex(t: Texture, frame: unknown) {
    if (frame === undefined || frame === null || frame === "") return t.frame;
    const f = Number(frame);
    if (!Number.isInteger(f) || f < 0 || f >= t.frames.length) throw new Error(`frame must be 0-${t.frames.length - 1}.`);
    return f;
}

function composed(t: Texture, frame: number): Image {
    return { w: t.w, h: t.h, px: toPx(compositeLayers(frameLayers(t, frame), t.w, t.h)) };
}

function parseColor(c: unknown) {
    const s = String(c ?? "").trim().toLowerCase();
    if (s === "transparent" || s === "none" || s === "") return 0;
    const hex = normalizeHex(s);
    if (!hex) throw new Error(`Bad color ${c}. Use #rrggbb or #rrggbbaa.`);
    return parseInt(hex.slice(1), 16) >>> 0;
}

function encodeGrid(img: Image) {
    const used = [...new Set(img.px.filter(v => v & 255))];
    if (used.length > CHARS.length) {
        return { width: img.w, height: img.h, format: "hex", rows: Array.from({ length: img.h }, (_, y) => img.px.slice(y * img.w, (y + 1) * img.w).map(v => (v & 255) ? valueToHex(v).slice(1) : "-").join(" ")) };
    }
    const key = new Map(used.map((v, i) => [v, CHARS[i]]));
    const palette: Record<string, string> = { ".": "transparent" };
    used.forEach((v, i) => { palette[CHARS[i]] = valueToHex(v); });
    return { width: img.w, height: img.h, palette, rows: Array.from({ length: img.h }, (_, y) => img.px.slice(y * img.w, (y + 1) * img.w).map(v => (v & 255) ? key.get(v)! : ".").join("")) };
}

function decodeGrid(grid: unknown): { w: number, h: number, px: (number | null)[] } {
    const g = (typeof grid === "string" ? JSON.parse(grid) : grid) as { palette?: Record<string, string>, rows?: string[] };
    if (!g || !Array.isArray(g.rows) || !g.rows.length) throw new Error("grid needs rows.");
    const pal = new Map<string, number | null>([[".", null]]);
    for (const [k, v] of Object.entries(g.palette ?? {})) {
        if ([...k].length !== 1) throw new Error(`Palette key ${k} must be one character.`);
        pal.set(k, String(v).toLowerCase() === "transparent" ? 0 : parseColor(v));
    }
    const rows = g.rows.map(r => [...String(r)]);
    const w = Math.max(...rows.map(r => r.length)), h = rows.length;
    const px: (number | null)[] = [];
    rows.forEach((r, y) => {
        for (let x = 0; x < w; x++) {
            const c = r[x] ?? ".";
            if (!pal.has(c)) throw new Error(`Row ${y} uses ${c} which is not in the palette.`);
            px.push(pal.get(c)!);
        }
    });
    return { w, h, px };
}

async function pngBase64(img: Image, scale: number) {
    const c = document.createElement("canvas");
    c.width = img.w * scale;
    c.height = img.h * scale;
    const g = c.getContext("2d")!;
    const src = new ImageData(img.w, img.h);
    img.px.forEach((v, i) => src.data.set([v >>> 24, (v >>> 16) & 255, (v >>> 8) & 255, v & 255], i * 4));
    const tmp = document.createElement("canvas");
    tmp.width = img.w;
    tmp.height = img.h;
    tmp.getContext("2d")!.putImageData(src, 0, 0);
    g.imageSmoothingEnabled = false;
    g.drawImage(tmp, 0, 0, c.width, c.height);
    const blob = await new Promise<Blob | null>(r => c.toBlob(r, "image/png"));
    if (!blob) throw new Error("PNG encode failed.");
    const bytes = new Uint8Array(await blob.arrayBuffer());
    let s = "";
    for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode.apply(null, bytes.subarray(i, i + 0x8000) as unknown as number[]);
    return btoa(s);
}

function autoScale(img: Image, scale: unknown) {
    const s = Number(scale);
    if (Number.isInteger(s) && s >= 1 && s <= 32) return s;
    return Math.max(1, Math.min(16, Math.floor(512 / Math.max(img.w, img.h))));
}

async function imageContent(img: Image, scale: unknown): Promise<AiContent> {
    return { type: "image", data: await pngBase64(img, autoScale(img, scale)), mimeType: "image/png" };
}

const dist = (a: number[], b: number[]) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);
const hueOf = (lab: number[]) => (Math.atan2(lab[2], lab[1]) * 180 / Math.PI + 360) % 360;
const chromaOf = (lab: number[]) => Math.hypot(lab[1], lab[2]);
const r2 = (n: number) => Math.round(n * 100) / 100;
const HUE_NAMES = ["red", "orange", "yellow", "lime", "green", "teal", "cyan", "sky", "blue", "violet", "purple", "pink"];

type Profile = ReturnType<typeof profile>;

function profile(images: Image[]) {
    const counts = new Map<number, number>();
    let opaque = 0, total = 0, semi = 0, same = 0, pairs = 0, dl = 0, checker = 0, blocks = 0;
    let sx = 0, sy = 0, sl = 0, sxx = 0, syy = 0, sll = 0, sxl = 0, syl = 0, edgeL = 0, edges = 0;
    const lab = new Map<number, [number, number, number]>();
    const L = (v: number) => {
        let o = lab.get(v);
        if (!o) lab.set(v, o = oklab(v));
        return o;
    };
    for (const img of images) {
        const { w, h, px } = img;
        const at = (x: number, y: number) => x < 0 || y < 0 || x >= w || y >= h ? 0 : px[y * w + x];
        for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
            const v = px[y * w + x];
            total++;
            if (!(v & 255)) continue;
            opaque++;
            if ((v & 255) < 255) semi++;
            counts.set(v, (counts.get(v) ?? 0) + 1);
            const l = L(v)[0], nx = x / Math.max(1, w - 1), ny = y / Math.max(1, h - 1);
            sx += nx; sy += ny; sl += l; sxx += nx * nx; syy += ny * ny; sll += l * l; sxl += nx * l; syl += ny * l;
            for (const [dx, dy] of [[1, 0], [0, 1]]) {
                const n = at(x + dx, y + dy);
                if (!(n & 255)) continue;
                pairs++;
                if (n === v) same++;
                dl += Math.abs(L(n)[0] - l);
            }
            if ([[1, 0], [-1, 0], [0, 1], [0, -1]].some(([dx, dy]) => !(at(x + dx, y + dy) & 255)) && opaque < total) {
                edgeL += l;
                edges++;
            }
            const b = at(x + 1, y), c = at(x, y + 1), d = at(x + 1, y + 1);
            if (x < w - 1 && y < h - 1 && (b & 255) && (c & 255) && (d & 255)) {
                blocks++;
                if (v === d && b === c && v !== b) checker++;
            }
        }
    }
    const n = Math.max(1, opaque);
    const meanL = sl / n;
    const ls = [...counts].flatMap(([v, c]) => Array(Math.min(c, 4096)).fill(L(v)[0]) as number[]).sort((a, b) => a - b);
    const pct = (p: number) => ls.length ? ls[Math.min(ls.length - 1, Math.floor(p * ls.length))] : 0;
    const corr = (sab: number, sa: number, saa: number) => {
        const cov = sab / n - (sa / n) * meanL, va = saa / n - (sa / n) ** 2, vl = sll / n - meanL ** 2;
        return va > 0 && vl > 0 ? cov / Math.sqrt(va * vl) : 0;
    };
    const sorted = [...counts].sort((a, b) => b[1] - a[1]);
    const groups = new Map<string, { v: number, c: number, lab: number[] }[]>();
    for (const [v, c] of sorted) {
        const o = L(v);
        const key = chromaOf(o) < .03 ? "neutral" : HUE_NAMES[Math.floor(((hueOf(o) + 15) % 360) / 30)];
        if (!groups.has(key)) groups.set(key, []);
        groups.get(key)!.push({ v, c, lab: o });
    }
    const ramps = [...groups].map(([name, list]) => {
        const byL = [...list].sort((a, b) => a.lab[0] - b.lab[0]);
        const dark = byL[0].lab, light = byL[byL.length - 1].lab;
        let shift = chromaOf(dark) > .02 && chromaOf(light) > .02 ? hueOf(light) - hueOf(dark) : 0;
        if (shift > 180) shift -= 360;
        if (shift < -180) shift += 360;
        return {
            hue: name,
            share: r2(list.reduce((s, x) => s + x.c, 0) / n),
            steps: byL.length,
            colors: byL.slice(0, 12).map(x => valueToHex(x.v)),
            hueShiftDarkToLight: Math.round(shift),
            lightnessRange: [r2(dark[0]), r2(light[0])]
        };
    }).sort((a, b) => b.share - a.share);
    return {
        pixels: opaque,
        transparentShare: r2(1 - opaque / Math.max(1, total)),
        semiTransparentShare: r2(semi / n),
        colorCount: counts.size,
        palette: sorted.slice(0, 48).map(([v, c]) => ({ color: valueToHex(v), share: r2(c / n) })),
        lightness: { mean: r2(meanL), p5: r2(pct(.05)), p95: r2(pct(.95)), contrast: r2(pct(.95) - pct(.05)) },
        chroma: r2(sorted.reduce((s, [v, c]) => s + chromaOf(L(v)) * c, 0) / n),
        sameNeighborShare: r2(same / Math.max(1, pairs)),
        noise: r2(dl / Math.max(1, pairs)),
        dither: r2(checker / Math.max(1, blocks)),
        outlineDarkness: edges ? r2(meanL - edgeL / edges) : null,
        light: { fromLeft: r2(-corr(sxl, sx, sxx)), fromTop: r2(-corr(syl, sy, syy)) },
        ramps,
        colors: sorted.map(([v]) => v)
    };
}

function describeProfile(p: Profile) {
    const lines: string[] = [];
    lines.push(`${p.colorCount} colors over ${p.pixels} opaque pixels. Contrast ${p.lightness.contrast} (OKLab L ${p.lightness.p5}-${p.lightness.p95}), mean chroma ${p.chroma}.`);
    lines.push(`Ramps: ${p.ramps.slice(0, 5).map(r => `${r.hue} ${r.steps} steps${r.hueShiftDarkToLight ? ` (hue ${r.hueShiftDarkToLight > 0 ? "+" : ""}${r.hueShiftDarkToLight}° toward light)` : ""}`).join(", ")}.`);
    lines.push(`Texture: ${Math.round(p.sameNeighborShare * 100)}% of neighbours share a color, neighbour lightness change ${p.noise}${p.dither > .05 ? `, checker dithering ${Math.round(p.dither * 100)}%` : ", little dithering"}.`);
    const lx = p.light.fromLeft, ly = p.light.fromTop;
    if (Math.abs(lx) > .15 || Math.abs(ly) > .15) lines.push(`Lighting: brighter toward the ${ly > .15 ? "top" : ly < -.15 ? "bottom" : ""}${Math.abs(lx) > .15 && Math.abs(ly) > .15 ? "-" : ""}${lx > .15 ? "left" : lx < -.15 ? "right" : ""}.`);
    if (p.outlineDarkness !== null) lines.push(`Edges are ${p.outlineDarkness > .08 ? "darker than the inside (outlined)" : p.outlineDarkness < -.05 ? "lighter than the inside" : "about as bright as the inside"}.`);
    return lines.join("\n");
}

async function loadRef(ctx: Ctx, name: string, frame?: unknown): Promise<{ label: string, img: Image }> {
    const raw = String(name ?? "").trim();
    const m = /^([a-z0-9_.-]+):(.+)$/.exec(raw);
    if (!m || m[1] === ctx.data.namespace) {
        const own = ctx.data.textures.find(t => t.path === cleanPath(ctx.data, raw));
        if (own || !m) {
            const t = textureOf(ctx, raw);
            return { label: t.path, img: composed(t, frameIndex(t, frame)) };
        }
    }
    if (!m) throw new Error(`No texture ${raw}.`);
    const [, ns, path] = m;
    const jars = await api().minecraft.jars();
    const vanilla = jars.filter(j => !j.mod);
    const pick = ns === "minecraft" ? [...vanilla.filter(j => j.version === ctx.data.version), ...vanilla] : jars.filter(j => j.mod);
    for (const j of pick) {
        const list = await api().minecraft.textures(j.path);
        const key = ns === "minecraft" ? path : `${ns}:${path}`;
        if (!list.textures.includes(key)) continue;
        const d = await decode(j.path, key);
        const fh = d.h > d.w && d.h % d.w === 0 ? d.w : d.h;
        const f = Math.max(0, Math.min(d.h / fh - 1, Number(frame) || 0));
        return { label: `${raw} (${j.version})`, img: { w: d.w, h: fh, px: d.px.slice(f * fh * d.w, (f + 1) * fh * d.w) } };
    }
    throw new Error(`${raw} was not found in the Minecraft or mod jars. Use list_reference_textures.`);
}

function nearestMap(colors: number[]) {
    const labs = colors.map(oklab);
    const cache = new Map<number, number>();
    return (v: number) => {
        if (!(v & 255)) return v;
        const key = v | 255;
        let hit = cache.get(key);
        if (hit === undefined) {
            const o = oklab(v);
            let best = 0, bd = Infinity;
            labs.forEach((l, i) => { const d = dist(o, l); if (d < bd) { bd = d; best = i; } });
            cache.set(key, hit = colors[best]);
        }
        return ((hit & 0xffffff00) | (v & 255)) >>> 0;
    };
}

function targetLayer(t: Texture, layers: Layer[], name: unknown) {
    if (name !== undefined && name !== null && name !== "") {
        const l = layers.find(x => x.name === String(name));
        return l ?? null;
    }
    const active = layers.find(x => x.id === t.active);
    if (active?.kind === "normal") return active;
    return [...layers].reverse().find(x => x.kind === "normal") ?? null;
}

function editLayer(ctx: Ctx, t: Texture, frame: number, layerName: unknown, fn: (px: number[]) => number[]) {
    remember(ctx.project.id, t);
    const before = frame === t.frame ? t.layers : t.frames[frame].layers;
    const made = targetLayer(t, before, layerName) ? "" : String(layerName || "AI");
    updateTexture(ctx.setData, t.id, cur => {
        const layers = frame === cur.frame ? cur.layers : cur.frames[frame].layers;
        let l = targetLayer(cur, layers, layerName);
        let next: Layer[];
        if (!l) {
            const nl = newLayer(cur.w, cur.h, String(layerName || "AI"));
            nl.px = fn(nl.px!.slice());
            next = [...layers, nl];
            l = nl;
        } else {
            const px = fn((l.px ?? new Array(cur.w * cur.h).fill(0)).slice());
            next = layers.map(x => x.id === l!.id ? { ...x, px } : x);
        }
        if (frame === cur.frame) return { ...cur, layers: next, active: made ? l.id : cur.active };
        return { ...cur, frames: cur.frames.map((f, i) => i === frame ? { ...f, layers: next } : f) };
    });
    return made;
}

async function palettes(): Promise<PaletteGroup[]> {
    return await loadStored<PaletteGroup[]>("palettes", DEFAULT_PALETTES);
}

function globRe(m: string) {
    const esc = (c: string) => /[a-z0-9_/-]/.test(c) ? c : "\\" + c;
    if (!/[*?]/.test(m)) return new RegExp(m.split("").map(esc).join(""));
    return new RegExp("^" + m.split("").map(c => c === "*" ? ".*" : c === "?" ? "." : esc(c)).join("") + "$");
}

function clampInt(v: unknown, min: number, max: number, fallback: number) {
    const n = Math.round(Number(v));
    return Number.isFinite(n) && v !== undefined && v !== null && v !== "" ? Math.max(min, Math.min(max, n)) : fallback;
}

function imgCanvas(img: Image) {
    const c = document.createElement("canvas");
    c.width = img.w;
    c.height = img.h;
    const d = new ImageData(img.w, img.h);
    img.px.forEach((v, i) => d.data.set([v >>> 24, (v >>> 16) & 255, (v >>> 8) & 255, v & 255], i * 4));
    c.getContext("2d")!.putImageData(d, 0, 0);
    return c;
}

async function canvasPng(c: HTMLCanvasElement) {
    const blob = await new Promise<Blob | null>(r => c.toBlob(r, "image/png"));
    if (!blob) throw new Error("PNG encode failed.");
    const bytes = new Uint8Array(await blob.arrayBuffer());
    let s = "";
    for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode.apply(null, bytes.subarray(i, i + 0x8000) as unknown as number[]);
    return btoa(s);
}

function tiledCanvas(img: Image, cols: number, rows: number, scale: number, rotate: boolean, seed: number, report: SeamReport | null) {
    const src = imgCanvas(img);
    const turns = [src, rotated(src, 1), rotated(src, 2), rotated(src, 3)];
    const tw = img.w * scale, th = img.h * scale;
    const c = document.createElement("canvas");
    c.width = cols * tw;
    c.height = rows * th;
    const g = c.getContext("2d")!;
    g.imageSmoothingEnabled = false;
    const square = img.w === img.h;
    const ox = cols >> 1, oy = rows >> 1;
    for (let y = 0; y < rows; y++) for (let x = 0; x < cols; x++) {
        const k = rotate ? tileRotation(x - ox, y - oy, seed, square) : 0;
        g.drawImage(turns[k], x * tw, y * th, tw, th);
        if (report) {
            g.save();
            g.translate(x * tw + tw / 2, y * th + th / 2);
            g.rotate(k * Math.PI / 2);
            g.translate(-tw / 2, -th / 2);
            drawMarks(g, report, scale);
            g.restore();
        }
    }
    if (cols > 1 || rows > 1) {
        g.strokeStyle = "rgba(255,255,255,.5)";
        g.lineWidth = 1;
        g.strokeRect(ox * tw + .5, oy * th + .5, tw - 1, th - 1);
    }
    return c;
}

const str = (description: string) => ({ type: "string", description });
const num = (description: string) => ({ type: "integer", description });
const GRID = {
    type: "object",
    description: "Pixel grid: palette maps single characters to #rrggbb or #rrggbbaa ('.' is transparent), rows are strings of those characters, top row first.",
    properties: { palette: { type: "object", additionalProperties: { type: "string" } }, rows: { type: "array", items: { type: "string" } } },
    required: ["rows"]
};

export const aiTools: AiTool<PackData>[] = [
    {
        name: "get_project_info",
        description: "Summary of the open VMRM project: kind, Minecraft version, namespace, textures, models, the open document and the current brush color.",
        run: ctx => {
            const d = ctx.data;
            const active = d.textures.find(t => t.id === ctx.activeDoc);
            return JSON.stringify({
                project: ctx.project.name,
                kind: d.kind === "resourcepack" ? "Java resource pack" : d.kind === "bedrock-pack" ? "Bedrock resource pack (textures/<path>.png)" : "Mod resources",
                minecraft: d.version,
                namespace: d.namespace,
                textureRoot: `assets/${d.namespace}/textures`,
                textures: d.textures.length,
                models: (d.models ?? []).map(m => m.name),
                activeTexture: active?.path ?? null,
                color: ctx.shared.get<string>(K.color) ?? null
            }, null, 2);
        }
    },
    {
        name: "list_textures",
        description: "List the project's textures (path relative to the textures folder, size, frames, layers).",
        properties: { folder: str("Only paths starting with this folder, e.g. block."), match: str("Only paths matching this: a word (contains) or a glob with * and ?, e.g. *ruin*concrete.") },
        run: (ctx, a) => {
            const f = a.folder ? cleanPath(ctx.data, a.folder).replace(/\/$/, "") + "/" : "";
            const m = String(a.match ?? "").trim().toLowerCase();
            const re = m ? globRe(m) : null;
            const list = ctx.data.textures.map(normalize).filter(t => t.path.startsWith(f) && (!re || re.test(t.path))).sort((x, y) => x.path.localeCompare(y.path));
            return list.length ? list.map(t => `${t.path} ${t.w}x${t.h}${t.frames.length > 1 ? ` frames=${t.frames.length}` : ""} layers=${t.layers.map(l => l.name).join("|")}`).join("\n") : "No textures.";
        }
    },
    {
        name: "view_texture",
        description: "Look at a texture as an enlarged PNG image.",
        properties: { path: str("Texture path, e.g. block/stone."), frame: num("Animation frame, default the current one."), scale: num("Pixel scale 1-32, default fits about 512px.") },
        required: ["path"],
        run: async (ctx, a) => {
            const t = textureOf(ctx, a.path);
            const img = composed(t, frameIndex(t, a.frame));
            return [await imageContent(img, a.scale), { type: "text", text: `${t.path} ${t.w}x${t.h}` }];
        }
    },
    {
        name: "read_pixels",
        description: "Read a texture (or one layer) as a pixel grid you can edit and send back with write_pixels.",
        properties: { path: str("Texture path."), layer: str("Layer name. Default: all visible layers combined."), frame: num("Animation frame.") },
        required: ["path"],
        run: (ctx, a) => {
            const t = textureOf(ctx, a.path);
            const f = frameIndex(t, a.frame);
            let img = composed(t, f);
            if (a.layer) {
                const l = frameLayers(t, f).find(x => x.name === String(a.layer));
                if (!l?.px) throw new Error(`No pixel layer ${a.layer}.`);
                img = { w: t.w, h: t.h, px: l.px };
            }
            return JSON.stringify(encodeGrid(img));
        }
    },
    {
        name: "write_pixels",
        description: "Draw on a texture layer with a pixel grid placed at x,y, or with a list of single pixels. The user can undo it with Ctrl+Z.",
        properties: {
            path: str("Texture path."),
            layer: str("Layer name. A new layer with this name is made if it does not exist. Default: the active layer."),
            grid: GRID,
            pixels: { type: "array", description: "Single pixels to set.", items: { type: "object", properties: { x: { type: "integer" }, y: { type: "integer" }, color: { type: "string" } }, required: ["x", "y", "color"] } },
            x: num("Left of the grid, default 0."),
            y: num("Top of the grid, default 0."),
            mode: { type: "string", enum: ["replace", "over"], description: "replace: '.' clears pixels. over: '.' keeps what is there. Default over." },
            frame: num("Animation frame.")
        },
        required: ["path"],
        run: (ctx, a) => {
            const t = textureOf(ctx, a.path);
            const f = frameIndex(t, a.frame);
            const g = a.grid ? decodeGrid(a.grid) : null;
            const pts = Array.isArray(a.pixels) ? a.pixels.map((p: { x: number, y: number, color: string }) => ({ x: Number(p.x), y: Number(p.y), v: parseColor(p.color) })) : [];
            if (!g && !pts.length) throw new Error("Send grid or pixels.");
            const ox = Number(a.x) || 0, oy = Number(a.y) || 0, replace = a.mode === "replace";
            const inside = (x: number, y: number) => x >= 0 && y >= 0 && x < t.w && y < t.h;
            let changed = pts.filter(p => inside(p.x, p.y)).length;
            if (g) for (let y = 0; y < g.h; y++) for (let x = 0; x < g.w; x++) if (inside(ox + x, oy + y) && (replace || g.px[y * g.w + x] !== null)) changed++;
            const made = editLayer(ctx, t, f, a.layer, px => {
                if (g) for (let y = 0; y < g.h; y++) for (let x = 0; x < g.w; x++) {
                    const tx = ox + x, ty = oy + y;
                    if (tx < 0 || ty < 0 || tx >= t.w || ty >= t.h) continue;
                    const v = g.px[y * g.w + x];
                    if (v === null && !replace) continue;
                    px[ty * t.w + tx] = v ?? 0;
                }
                for (const p of pts) {
                    if (!inside(p.x, p.y)) continue;
                    px[p.y * t.w + p.x] = p.v;
                }
                return px;
            });
            return `Wrote ${changed} pixels to ${t.path}${made ? ` on the new layer ${made}` : ""}.`;
        }
    },
    {
        name: "create_texture",
        description: "Make a new texture, optionally filled from a pixel grid, and open it.",
        properties: { path: str("Path like block/my_ore (lowercase)."), width: num("Width, default from the grid or 16."), height: num("Height, default from the grid or 16."), grid: GRID },
        required: ["path"],
        run: (ctx, a) => {
            const path = cleanPath(ctx.data, a.path);
            if (!PATH.test(path)) throw new Error("Use lowercase letters, numbers, _ - . and / in the path.");
            if (ctx.data.textures.some(t => t.path === path)) throw new Error(`${path} already exists.`);
            const g = a.grid ? decodeGrid(a.grid) : null;
            const w = Number(a.width) || g?.w || 16, h = Number(a.height) || g?.h || 16;
            if (w < 1 || h < 1 || w > 1024 || h > 1024) throw new Error("Size must be 1-1024.");
            const layer = newLayer(w, h, "Layer 1");
            if (g) for (let y = 0; y < Math.min(h, g.h); y++) for (let x = 0; x < Math.min(w, g.w); x++) layer.px![y * w + x] = g.px[y * g.w + x] ?? 0;
            const tex: Texture = { id: uid(), path, w, h, layers: [layer], active: layer.id, frames: [{ id: uid(), layers: [layer], active: layer.id }], frame: 0, anim: { ...DEFAULT_ANIM }, animated: false };
            ctx.setData(d => ({ ...d, textures: [...d.textures, tex] }));
            ctx.open(tex.id);
            return `Created ${path} (${w}x${h}).`;
        }
    },
    {
        name: "open_texture",
        description: "Show a texture to the user in the editor.",
        properties: { path: str("Texture path.") },
        required: ["path"],
        run: (ctx, a) => {
            const t = textureOf(ctx, a.path);
            ctx.open(t.id);
            return `Opened ${t.path}.`;
        }
    },
    {
        name: "set_color",
        description: "Set the user's current brush color.",
        properties: { color: str("#rrggbb or #rrggbbaa.") },
        required: ["color"],
        run: (ctx, a) => {
            const hex = normalizeHex(String(a.color));
            if (!hex) throw new Error("Bad color.");
            ctx.shared.set(K.color, hex);
            return `Color ${hex}.`;
        }
    },
    {
        name: "get_palettes",
        description: "List the user's saved palettes.",
        run: async () => JSON.stringify((await palettes()).map(p => ({ name: p.name, colors: p.colors })), null, 1)
    },
    {
        name: "add_palette",
        description: "Save a new palette for the user.",
        properties: { name: str("Palette name."), colors: { type: "array", items: { type: "string" }, description: "Colors as #rrggbb or #rrggbbaa." } },
        required: ["name", "colors"],
        run: async (ctx, a) => {
            const colors = (a.colors as string[]).map(c => normalizeHex(c)).filter((c): c is string => !!c).slice(0, 256);
            if (!colors.length) throw new Error("No valid colors.");
            const next = [...(ctx.shared.get<PaletteGroup[]>(K.palettes) ?? await palettes()), { id: uid(), name: String(a.name || "AI"), colors }];
            ctx.shared.set(K.palettes, next);
            saveStored("palettes", next);
            return `Saved ${colors.length} colors as ${a.name}.`;
        }
    },
    {
        name: "list_reference_textures",
        description: "Search textures in the user's Minecraft and downloaded mod jars, to use as style references. Names look like minecraft:block/stone or modid:block/thing.",
        properties: { query: str("Part of the name, e.g. ore or block/oak."), limit: num("Default 100.") },
        run: async (ctx, a) => {
            const q = String(a.query ?? "").toLowerCase();
            const limit = Math.min(500, Number(a.limit) || 100);
            const jars = await api().minecraft.jars();
            const out: string[] = [];
            for (const j of jars) {
                if (!j.mod && j.version !== ctx.data.version && jars.some(x => !x.mod && x.version === ctx.data.version)) continue;
                const list = await api().minecraft.textures(j.path);
                for (const t of list.textures) {
                    const name = j.mod ? t : "minecraft:" + t;
                    if (!q || name.includes(q)) out.push(`${name}${j.mod ? ` (${j.version})` : ""}`);
                    if (out.length >= limit) break;
                }
                if (out.length >= limit) break;
            }
            return out.length ? out.join("\n") : jars.length ? "Nothing matched." : "No Minecraft jar was found. The user can choose one in the Vanilla & Mods panel.";
        }
    },
    {
        name: "read_reference",
        description: "Look at a reference texture from the project or a jar (minecraft:block/stone) as an image and/or pixel grid.",
        properties: { name: str("Project path or namespaced jar texture."), format: { type: "string", enum: ["image", "grid", "both"], description: "Default image." }, scale: num("Image scale.") },
        required: ["name"],
        run: async (ctx, a) => {
            const r = await loadRef(ctx, a.name);
            const out: AiContent[] = [];
            if (a.format !== "grid") out.push(await imageContent(r.img, a.scale));
            if (a.format === "grid" || a.format === "both") out.push({ type: "text", text: JSON.stringify(encodeGrid(r.img)) });
            out.push({ type: "text", text: `${r.label} ${r.img.w}x${r.img.h}` });
            return out;
        }
    },
    {
        name: "analyze_style",
        description: "Measure the pixel-art style of reference textures: palette, shading ramps and hue shifting, contrast, noise, dithering, outlines and light direction. Use it before drawing in that style.",
        properties: { references: { type: "array", items: { type: "string" }, description: "Project paths and/or jar textures like minecraft:block/stone." } },
        required: ["references"],
        run: async (ctx, a) => {
            const refs = await Promise.all((a.references as string[]).slice(0, 32).map(n => loadRef(ctx, n)));
            const p = profile(refs.map(r => r.img));
            const { colors, ...rest } = p;
            return `${describeProfile(p)}\n\n${JSON.stringify(rest)}`;
        }
    },
    {
        name: "compare_style",
        description: "Score how close a project texture is to the style of reference textures (0-100) and list what differs.",
        properties: { path: str("Texture to check."), references: { type: "array", items: { type: "string" } } },
        required: ["path", "references"],
        run: async (ctx, a) => {
            const t = textureOf(ctx, a.path);
            const refs = await Promise.all((a.references as string[]).slice(0, 32).map(n => loadRef(ctx, n)));
            const me = profile([composed(t, t.frame)]), ref = profile(refs.map(r => r.img));
            const refLabs = ref.colors.map(oklab);
            let pd = 0, pw = 0;
            for (const c of me.palette) {
                const o = oklab(parseInt(c.color.slice(1), 16) >>> 0);
                pd += Math.min(...refLabs.map(l => dist(o, l))) * c.share;
                pw += c.share;
            }
            const paletteDistance = pd / Math.max(1e-6, pw);
            const notes: string[] = [];
            const penalty = [
                Math.min(40, paletteDistance * 400),
                Math.min(15, Math.abs(me.lightness.contrast - ref.lightness.contrast) * 60),
                Math.min(15, Math.abs(me.noise - ref.noise) * 150),
                Math.min(10, Math.abs(Math.log2(Math.max(1, me.colorCount) / Math.max(1, ref.colorCount))) * 5),
                Math.min(10, Math.abs(me.sameNeighborShare - ref.sameNeighborShare) * 30),
                Math.min(10, (Math.abs(me.light.fromTop - ref.light.fromTop) + Math.abs(me.light.fromLeft - ref.light.fromLeft)) * 5)
            ];
            if (paletteDistance > .03) notes.push(`Colors drift from the reference palette (average distance ${r2(paletteDistance)}). apply_palette can snap them.`);
            if (me.lightness.contrast < ref.lightness.contrast - .08) notes.push("Less contrast than the reference: use darker shadows and brighter highlights.");
            if (me.lightness.contrast > ref.lightness.contrast + .08) notes.push("More contrast than the reference.");
            if (me.noise > ref.noise + .03) notes.push("Noisier than the reference: merge single pixels into larger clusters.");
            if (me.noise < ref.noise - .03) notes.push("Flatter than the reference: add more small variation.");
            if (me.colorCount > ref.colorCount * 1.6) notes.push(`Too many colors (${me.colorCount} vs ${ref.colorCount}).`);
            if (me.colorCount < ref.colorCount * .5) notes.push(`Fewer colors than the reference (${me.colorCount} vs ${ref.colorCount}).`);
            if (Math.abs(me.light.fromTop - ref.light.fromTop) > .3 || Math.abs(me.light.fromLeft - ref.light.fromLeft) > .3) notes.push("Light direction differs from the reference.");
            const score = Math.max(0, Math.round(100 - penalty.reduce((s, x) => s + x, 0)));
            return `Score ${score}/100.\n${notes.join("\n") || "Close to the reference."}\n\nTexture:\n${describeProfile(me)}\n\nReference:\n${describeProfile(ref)}`;
        }
    },
    {
        name: "apply_palette",
        description: "Snap a texture layer's colors to the nearest colors (perceptual OKLab) of a palette or of reference textures. Undoable.",
        properties: {
            path: str("Texture path."),
            layer: str("Layer name. Default: the active layer."),
            colors: { type: "array", items: { type: "string" }, description: "Palette colors." },
            references: { type: "array", items: { type: "string" }, description: "Take the palette from these references instead." },
            max_colors: num("Use only the most common N reference colors."),
            frame: num("Animation frame.")
        },
        required: ["path"],
        run: async (ctx, a) => {
            const t = textureOf(ctx, a.path);
            let colors: number[] = Array.isArray(a.colors) ? a.colors.map(parseColor).filter((v: number) => v & 255) : [];
            if (!colors.length && Array.isArray(a.references)) {
                const refs = await Promise.all((a.references as string[]).slice(0, 32).map(n => loadRef(ctx, n)));
                colors = profile(refs.map(r => r.img)).colors;
                if (Number(a.max_colors) > 0) colors = colors.slice(0, Number(a.max_colors));
            }
            if (!colors.length) throw new Error("Send colors or references.");
            const map = nearestMap(colors);
            const f = frameIndex(t, a.frame);
            const cur = targetLayer(t, f === t.frame ? t.layers : t.frames[f].layers, a.layer);
            const changed = (cur?.px ?? []).filter(v => map(v) !== v).length;
            editLayer(ctx, t, f, a.layer, px => px.map(map));
            return `Changed ${changed} pixels in ${t.path} to a ${colors.length}-color palette.`;
        }
    },
    {
        name: "view_tiled",
        description: "Look at a texture repeated in a grid, the way it looks placed as many blocks. Shows seams and repetition. Optional random 90° rotation per tile (like randomRotate blocks).",
        properties: {
            path: str("Texture path."),
            cols: num("Tiles across, 1-8, default 3."),
            rows: num("Tiles down, 1-8, default 3."),
            rotate: { type: "boolean", description: "Random rotation per tile." },
            seed: num("Rotation seed, default 1."),
            marks: { type: "boolean", description: "Draw the check_tiling marks on every tile." },
            scale: num("Pixel scale."),
            frame: num("Animation frame.")
        },
        required: ["path"],
        run: async (ctx, a) => {
            const t = textureOf(ctx, a.path);
            const img = composed(t, frameIndex(t, a.frame));
            const cols = clampInt(a.cols, 1, 8, 3), rows = clampInt(a.rows, 1, 8, 3);
            const scale = clampInt(a.scale, 1, 16, Math.max(1, Math.floor(720 / (Math.max(img.w * cols, img.h * rows)))));
            const report = a.marks ? checkTiling(img, !!a.rotate) : null;
            const c = tiledCanvas(img, cols, rows, scale, !!a.rotate, clampInt(a.seed, 0, 1e6, 1), report);
            return [{ type: "image", data: await canvasPng(c), mimeType: "image/png" }, { type: "text", text: `${t.path} ${cols}x${rows}${a.rotate ? " random rotation" : ""}${report ? ` score ${report.score}/100` : ""}` }];
        }
    },
    {
        name: "check_tiling",
        description: "Detect what makes a tiling texture look wrong to people: seams at the tile border (also for every edge pair under random rotation), straight lines or edges running across the texture, stripes (whole rows/columns lighter, darker or more coloured, which tile into regular lines), and large light/dark/colour areas that repeat every tile and reveal the grid. Returns a report and an image: 3x3 tiles plain, with marks (red = edge line, orange = thin line, cyan/yellow fill = lightness/colour stripe, white/blue haze = light/dark area, magenta dashes = seam), and with random rotation.",
        properties: {
            path: str("Texture path."),
            rotate: { type: "boolean", description: "Also judge random rotation (randomRotate blocks). Default true for square textures." },
            image: { type: "boolean", description: "Include the marked image, default true." },
            frame: num("Animation frame.")
        },
        required: ["path"],
        run: async (ctx, a) => {
            const t = textureOf(ctx, a.path);
            const img = composed(t, frameIndex(t, a.frame));
            const rotate = a.rotate === undefined ? img.w === img.h : !!a.rotate;
            const r = checkTiling(img, rotate);
            const out: AiContent[] = [{ type: "text", text: `${t.path}\n` + describeReport(r, rotate) }];
            if (a.image !== false) {
                const scale = Math.max(1, Math.floor(400 / (Math.max(img.w, img.h) * 3)));
                const panels = [tiledCanvas(img, 3, 3, scale, false, 1, null), tiledCanvas(img, 3, 3, scale, false, 1, r)];
                if (rotate) panels.push(tiledCanvas(img, 3, 3, scale, true, 1, null));
                const gap = 8;
                const c = document.createElement("canvas");
                c.width = panels.reduce((s, p) => s + p.width, 0) + gap * (panels.length - 1);
                c.height = Math.max(...panels.map(p => p.height));
                const g = c.getContext("2d")!;
                g.fillStyle = "#1e1e1e";
                g.fillRect(0, 0, c.width, c.height);
                panels.reduce((x, p) => { g.drawImage(p, x, 0); return x + p.width + gap; }, 0);
                out.unshift({ type: "image", data: await canvasPng(c), mimeType: "image/png" });
                out.push({ type: "text", text: `Image: left plain 3x3, middle with marks${rotate ? ", right with random rotation" : ""}.` });
            }
            return out;
        }
    },
    {
        name: "view_textures",
        description: "Contact sheet: several textures side by side in one image, numbered in the order given, to compare a set or a new texture against references.",
        properties: {
            paths: { type: "array", items: { type: "string" }, description: "Project paths or jar textures like minecraft:block/stone (up to 24)." },
            columns: num("Images per row, default up to 6."),
            tile: { type: "boolean", description: "Show each as 2x2 tiles." },
            scale: num("Pixel scale.")
        },
        required: ["paths"],
        run: async (ctx, a) => {
            const names = (Array.isArray(a.paths) ? a.paths : []).slice(0, 24).map(String);
            if (!names.length) throw new Error("Send paths.");
            const refs = await Promise.all(names.map(n => loadRef(ctx, n)));
            const rep = a.tile ? 2 : 1;
            const cell = Math.max(...refs.map(r => Math.max(r.img.w, r.img.h))) * rep;
            const cols = clampInt(a.columns, 1, 12, Math.min(6, refs.length));
            const rowsN = Math.ceil(refs.length / cols);
            const scale = clampInt(a.scale, 1, 16, Math.max(1, Math.floor(900 / (cell * cols))));
            const gap = Math.max(4, scale * 2), label = 14;
            const c = document.createElement("canvas");
            c.width = cols * (cell * scale + gap) + gap;
            c.height = rowsN * (cell * scale + gap + label) + gap;
            const g = c.getContext("2d")!;
            g.fillStyle = "#1e1e1e";
            g.fillRect(0, 0, c.width, c.height);
            g.imageSmoothingEnabled = false;
            refs.forEach((r, i) => {
                const x = gap + (i % cols) * (cell * scale + gap), y = gap + Math.floor(i / cols) * (cell * scale + gap + label);
                const src = imgCanvas(r.img);
                for (let ty = 0; ty < rep; ty++) for (let tx = 0; tx < rep; tx++) g.drawImage(src, x + tx * r.img.w * scale, y + label + ty * r.img.h * scale, r.img.w * scale, r.img.h * scale);
                g.fillStyle = "#cfd8dc";
                g.font = "11px sans-serif";
                g.fillText(String(i + 1), x, y + 11);
            });
            return [{ type: "image", data: await canvasPng(c), mimeType: "image/png" }, { type: "text", text: refs.map((r, i) => `${i + 1}: ${r.label} ${r.img.w}x${r.img.h}`).join("\n") }];
        }
    },
    {
        name: "fill_noise",
        description: "Fill a texture layer with seamless (tileable) noise for stone, concrete, dirt and similar. Best: pass like = an existing texture of the look you want (e.g. the mod's ruin concrete); its colour proportions, contrast and grain size are copied into new pixels, optionally on your own colours. Without like, colours are used with a bell-shaped share (middle colours most) — keep their lightness range narrow for smooth concrete, wide ranges look like gravel. Periodic spectral noise with no stripes in any direction, so it repeats without seams (set keep to copy the reference's streaks and blotches instead). Optional stains. Ends with contrast numbers and a check_tiling score. Undoable.",
        properties: {
            path: str("Texture path (create_texture first)."),
            layer: str("Layer name, default the active layer. A new name makes a new layer."),
            like: str("Reference texture whose look to copy: project path or a jar texture like minecraft:block/stone."),
            colors: { type: "array", items: { type: "string" }, description: "Colours from dark to light, 2-32. With like: used instead of the reference colours, with the reference proportions." },
            tint: str("Average colour to move the palette to, keeping its light/dark differences (contrast). With like this makes a new-coloured variant that keeps the reference look."),
            cell: num("Without like: feature size in pixels, default a quarter of the width."),
            octaves: num("1-5, default 3."),
            warp: num("Domain warp 0-100, default 35 (0 with like)."),
            grain: num("Per-pixel randomness 0-100, default 25 (0 with like)."),
            stain_colors: { type: "array", items: { type: "string" }, description: "Optional stain colours from dark to light." },
            stain_coverage: num("Percent of pixels stained, 0-90, default 30."),
            stain_cell: num("Stain blob size in pixels, default a quarter of the width."),
            keep: num("With like: 0-100, how much of the reference's own unevenness to copy. 0 (default) removes every stripe so the block tiles cleanly. 100 copies the reference's streak directions and blotches as they are (it then tiles about as well as the reference); 50 keeps half of each direction's stripes. Needs a reference the same size as the texture."),
            seed: num("Random seed."),
            frame: num("Animation frame.")
        },
        required: ["path"],
        run: async (ctx, a) => {
            const t = textureOf(ctx, a.path);
            const refImg = a.like ? (await loadRef(ctx, String(a.like))).img : null;
            const style = refImg ? learnStyle(refImg) : null;
            const keep = refImg ? clampInt(a.keep, 0, 100, 0) / 100 : 0;
            if (keep > 0 && (refImg!.w !== t.w || refImg!.h !== t.h)) throw new Error(`keep needs a reference the same size as the texture (${t.w}×${t.h}); the reference is ${refImg!.w}×${refImg!.h}.`);
            const given = (Array.isArray(a.colors) ? a.colors : []).map(parseColor).filter((v: number) => v & 255);
            let colors = given.length ? given : style?.colors ?? [];
            if (colors.length < 2) throw new Error(style ? "The reference has only one colour; send colors." : "Send at least 2 colors, or like.");
            const weights = style ? (given.length ? resampleWeights(style.weights, given.length) : style.weights) : undefined;
            const givenStains = (Array.isArray(a.stain_colors) ? a.stain_colors : []).map(parseColor).filter((v: number) => v & 255);
            const learned = !given.length && !givenStains.length ? style?.stains : undefined;
            let stains = givenStains.length ? givenStains : learned?.colors ?? [];
            if (a.tint) {
                const all = tinted([...colors, ...stains], [...(weights ?? bellWeights(colors.length)), ...(learned?.weights ?? bellWeights(stains.length))], parseColor(a.tint));
                colors = all.slice(0, colors.length);
                stains = all.slice(colors.length);
            }
            const stainWeights = learned?.weights ?? bellWeights(stains.length);
            const merged = keep > 0;
            const make = (seed: number) => noiseImage(t.w, t.h, merged ? {
                colors: [...colors, ...stains], stains: [], seed, cell: 4, octaves: 3, warp: 0, grain: 0, coverage: 0, stainCell: 4,
                weights: [...(weights ?? bellWeights(colors.length)), ...(stains.length ? stainWeights : [])],
                cluster: style?.cluster,
                amplitude: amplitudeOf(refImg!),
                limits: lineSpread(refImg!).map(v => Math.max(.004, keep * v)),
                even: keep < 1
            } : {
                colors, stains, seed,
                cell: clampInt(a.cell, 2, 1024, Math.max(2, Math.round(t.w / 4))),
                octaves: clampInt(a.octaves, 1, 5, 3),
                warp: clampInt(a.warp, 0, 100, style ? 0 : 35) / 100,
                grain: clampInt(a.grain, 0, 100, style ? 0 : 25) / 100,
                coverage: a.stain_coverage === undefined && learned ? learned.coverage : clampInt(a.stain_coverage, 0, 90, 30) / 100,
                stainCell: clampInt(a.stain_cell, 2, 1024, Math.max(2, Math.round(t.w / 4))),
                weights,
                profile: style ? profileFn(style) : undefined,
                cluster: style?.cluster,
                stainWeights: learned?.weights,
                stainProfile: learned ? profileFn(learned) : undefined
            });
            const seeds = a.seed !== undefined ? [clampInt(a.seed, 0, 2 ** 31, 0)] : Array.from({ length: t.w * t.h <= 4096 ? 4 : 1 }, () => Math.floor(Math.random() * 1e9));
            const tries = seeds.map(seed => {
                const img = make(seed);
                return { seed, img, score: checkTiling(img, false).score };
            }).sort((x, y) => y.score - x.score);
            const { seed, img } = tries[0];
            const f = frameIndex(t, a.frame);
            const made = editLayer(ctx, t, f, a.layer, () => img.px.slice());
            const r = checkTiling(img, false);
            const turned = t.w === t.h ? checkTiling(img, true).score : null;
            const own = learnStyle(img);
            const contrast = `Lightness spread sd ${own.sd.toFixed(3)}, 90% range ${own.range.toFixed(3)}${style ? ` (reference sd ${style.sd.toFixed(3)}, range ${style.range.toFixed(3)})` : ""}.`;
            return `Filled ${t.path}${made ? ` on the new layer ${made}` : ""} (seed ${seed}). check_tiling score ${r.score}/100${turned !== null ? ` (${turned}/100 with random rotation)` : ""}, structure ${r.structure}${r.bands.length ? `, ${r.bands.length} band(s)` : ""}${r.lines.length ? `, ${r.lines.length} line(s)` : ""}. ${contrast}`;
        }
    },
    {
        name: "derive_texture",
        description: "Make a new texture from an existing one with changed colours, keeping every layer and frame: shift hue, scale chroma, shift lightness (OKLCh), or map its colours onto a new palette by lightness rank. Good for colour variants of a block family.",
        properties: {
            from: str("Source texture path."),
            path: str("New texture path."),
            hue_shift: num("Degrees, -180..180."),
            chroma_scale: num("Percent, 0-400, default 100."),
            lightness_shift: num("Percent of full range, -50..50."),
            colors: { type: "array", items: { type: "string" }, description: "Target palette. Source colours are matched by lightness rank, dark to light. Used instead of the shifts." },
            open: { type: "boolean", description: "Open it, default true." }
        },
        required: ["from", "path"],
        run: (ctx, a) => {
            const src = textureOf(ctx, a.from);
            const path = cleanPath(ctx.data, a.path);
            if (!PATH.test(path)) throw new Error("Use lowercase letters, numbers, _ - . and / in the path.");
            if (ctx.data.textures.some(t => t.path === path)) throw new Error(`${path} already exists.`);
            const target = (Array.isArray(a.colors) ? a.colors : []).map(parseColor).filter((v: number) => v & 255);
            const all = new Set<number>();
            for (const fr of src.frames) for (const l of fr.layers) for (const v of l.px ?? []) if (v & 255) all.add(v >>> 0);
            const map = new Map<number, number>();
            if (target.length) {
                const lum = (v: number) => oklab(v)[0];
                const srcSorted = [...new Set([...all].map(v => (v & ~255) >>> 0))].sort((x, y) => lum(x) - lum(y));
                const tgt = target.map((v: number) => (v & ~255) >>> 0).sort((x: number, y: number) => lum(x) - lum(y));
                const rgbMap = new Map<number, number>();
                srcSorted.forEach((v, i) => rgbMap.set(v, tgt[Math.min(tgt.length - 1, Math.floor(i / srcSorted.length * tgt.length))]));
                for (const v of all) map.set(v, (rgbMap.get((v & ~255) >>> 0)! | (v & 255)) >>> 0);
            } else {
                const hs = (Number(a.hue_shift) || 0) * Math.PI / 180;
                const cs = a.chroma_scale === undefined ? 1 : Math.max(0, Math.min(4, Number(a.chroma_scale) / 100));
                const ls = (Number(a.lightness_shift) || 0) / 100;
                for (const v of all) {
                    const [L, A, B] = oklab(v);
                    const C = Math.hypot(A, B) * cs, H = Math.atan2(B, A) + hs;
                    map.set(v, fromOklab(Math.max(0, Math.min(1, L + ls)), C * Math.cos(H), C * Math.sin(H), v & 255));
                }
            }
            const conv = (px: number[]) => px.map(v => map.get(v >>> 0) ?? v);
            const frames = src.frames.map(fr => ({ ...fr, layers: fr.layers.map(l => l.px ? { ...l, px: conv(l.px) } : l) }));
            const tex: Texture = { ...src, id: uid(), path, frames, layers: frames[src.frame].layers, synced: undefined };
            ctx.setData(d => ({ ...d, textures: [...d.textures, tex] }));
            if (a.open !== false) ctx.open(tex.id);
            return `Created ${path} from ${src.path} (${map.size} colours changed).`;
        }
    },
    {
        name: "save_project",
        description: "Save the project to disk now (VMRM also saves on its own after edits).",
        run: async ctx => {
            if (!ctx.save) return "This VMRM saves automatically; nothing to do.";
            await ctx.save();
            return "Saved.";
        }
    }
];
