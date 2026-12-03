import { DEFAULT_ANIM, newLayer, uid, type Texture } from "./layers";
import { animationFormat } from "./anim";
import { api } from "./runtime";

export type Decoded = { w: number, h: number, px: number[] };

export type Meta = { frametime?: number, interpolate?: boolean, width?: number, height?: number, frames?: (number | { index: number, time?: number })[] };

export const TEXTURE_PATH = /^[a-z0-9_.-]+(\/[a-z0-9_.-]+)*$/;

export function pixelsOf(source: CanvasImageSource, w: number, h: number): Decoded {
    const c = document.createElement("canvas");
    c.width = w;
    c.height = h;
    const g = c.getContext("2d", { willReadFrequently: true })!;
    g.drawImage(source, 0, 0);
    const d = g.getImageData(0, 0, w, h).data;
    const px = new Array<number>(w * h);
    for (let i = 0; i < px.length; i++) {
        const a = d[i * 4 + 3];
        px[i] = a === 0 ? 0 : ((d[i * 4] << 24) | (d[i * 4 + 1] << 16) | (d[i * 4 + 2] << 8) | a) >>> 0;
    }
    return { w, h, px };
}

export function decodeTga(b: Uint8Array, opaque = false): Decoded & { alpha: number[] } {
    const type = b[2], w = b[12] | (b[13] << 8), h = b[14] | (b[15] << 8), size = b[16] / 8, top = (b[17] & 0x20) !== 0;
    if (b[1] !== 0 || ![2, 3, 10, 11].includes(type) || ![1, 3, 4].includes(size) || !w || !h || w * h > 4096 * 4096) throw new Error("unsupported tga");
    const raw = new Uint8Array(w * h * size);
    let p = 18 + b[0];
    if (type < 9) raw.set(b.subarray(p, p + raw.length));
    else for (let o = 0; o < raw.length && p < b.length;) {
        const head = b[p++], n = (head & 127) + 1;
        if (head & 128) { for (let k = 0; k < n && o < raw.length; k++) { raw.set(b.subarray(p, p + size), o); o += size; } p += size; }
        else { raw.set(b.subarray(p, p + n * size), o); o += n * size; p += n * size; }
    }
    const px = new Array<number>(w * h);
    const alpha = new Array<number>(w * h);
    for (let row = 0; row < h; row++) {
        const y = top ? row : h - 1 - row;
        for (let x = 0; x < w; x++) {
            const i = (row * w + x) * size;
            const [r, g, bl, a] = size === 1 ? [raw[i], raw[i], raw[i], 255] : [raw[i + 2], raw[i + 1], raw[i], size === 4 ? raw[i + 3] : 255];
            alpha[y * w + x] = a;
            px[y * w + x] = opaque ? ((r << 24) | (g << 16) | (bl << 8) | 255) >>> 0 : a === 0 ? 0 : ((r << 24) | (g << 16) | (bl << 8) | a) >>> 0;
        }
    }
    return { w, h, px, alpha };
}

export async function decodePng(bytes: Uint8Array): Promise<Decoded> {
    const bmp = await createImageBitmap(new Blob([bytes as BlobPart], { type: "image/png" }), { premultiplyAlpha: "none", colorSpaceConversion: "none" });
    try {
        return pixelsOf(bmp, bmp.width, bmp.height);
    } finally {
        bmp.close();
    }
}

export function parseMeta(text: string | null): Meta | null {
    if (text == null) return null;
    try {
        return JSON.parse(text).animation ?? {};
    } catch {
        return null;
    }
}

export function frameSize(img: Decoded, meta: Meta) {
    let fw = meta.width, fh = meta.height;
    if (!fw && !fh) fw = fh = Math.min(img.w, img.h);
    else if (!fw) fw = fh;
    else if (!fh) fh = fw;
    return { fw: fw!, fh: fh! };
}

function crop(img: Decoded, x0: number, y0: number, w: number, h: number) {
    const out = new Array(w * h);
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) out[y * w + x] = img.px[(y0 + y) * img.w + x0 + x] ?? 0;
    return out;
}

export function buildTexture(version: string, path: string, img: Decoded, meta: Meta | null, origin?: string): Texture {
    const animated = !!meta && !!animationFormat(version, path);
    let w = img.w, h = img.h, anim = { ...DEFAULT_ANIM };
    let frames: { px: number[], time?: number }[] = [{ px: img.px }];
    if (animated && meta) {
        const { fw, fh } = frameSize(img, meta);
        const cols = Math.max(1, Math.floor(img.w / fw)), rows = Math.max(1, Math.floor(img.h / fh));
        const count = cols * rows;
        const order = meta.frames?.length
            ? meta.frames.map(f => typeof f === "number" ? { index: f } : f).filter(f => f.index >= 0 && f.index < count)
            : Array.from({ length: count }, (_, i) => ({ index: i } as { index: number, time?: number }));
        frames = order.map(o => ({ px: crop(img, (o.index % cols) * fw, Math.floor(o.index / cols) * fh, fw, fh), time: o.time }));
        w = fw;
        h = fh;
        anim = { frametime: Math.max(1, meta.frametime ?? 1), interpolate: !!meta.interpolate };
    }
    const layer = newLayer(w, h, "Layer 1");
    const list = frames.map(f => ({ id: uid(), layers: [{ ...layer, px: f.px }], active: layer.id, ...(f.time ? { time: f.time } : {}) }));
    return {
        id: crypto.randomUUID(), path, w, h, layers: list[0].layers, active: layer.id,
        frames: list, frame: 0, anim, animated, ...(origin ? { origin } : {})
    };
}

async function walk(folder: string, dir: string): Promise<string[]> {
    const list = await api().files.list(folder, dir).catch(() => null);
    if (!list) return [];
    const out: string[] = [];
    for (const e of list) {
        const p = dir + "/" + e.name;
        if (e.dir) out.push(...await walk(folder, p));
        else if (e.name.endsWith(".png")) out.push(p);
    }
    return out;
}

export async function readFolderTextures(folder: string, base: string, version: string, skip: (path: string) => boolean) {
    const files = await walk(folder, base);
    const out: Texture[] = [];
    let failed = 0;
    for (let i = 0; i < files.length; i += 16) {
        const part = await Promise.all(files.slice(i, i + 16).map(async file => {
            const path = file.slice(base.length + 1, -4);
            if (!TEXTURE_PATH.test(path) || skip(path)) return null;
            try {
                const bytes = await api().files.readBytes(folder, file);
                if (!bytes) throw new Error(file);
                const meta = parseMeta(await api().files.readText(folder, file + ".mcmeta").catch(() => null));
                return buildTexture(version, path, await decodePng(bytes), meta);
            } catch {
                failed++;
                return null;
            }
        }));
        for (const t of part) if (t) out.push(t);
    }
    out.sort((a, b) => a.path.localeCompare(b.path));
    return { textures: out, failed };
}
