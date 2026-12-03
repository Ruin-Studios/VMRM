import { api } from "./runtime";
import { decodePng, type Decoded } from "./textureImport";
import { bedrockReleases } from "./bedrock";

const KEY = "packIcon";
const S = 32;

const SETS = [
    { top: "block/grass_block_top.png", side: "block/grass_block_side.png", overlay: "block/grass_block_side_overlay.png" },
    { top: "blocks/grass_top.png", side: "blocks/grass_side.png", overlay: "blocks/grass_side_overlay.png" }
];

function newer(a: string, b: string) {
    const pa = a.split(/[.\-]/).map(n => parseInt(n) || 0), pb = b.split(/[.\-]/).map(n => parseInt(n) || 0);
    for (let i = 0; i < Math.max(pa.length, pb.length); i++) if ((pa[i] ?? 0) !== (pb[i] ?? 0)) return (pa[i] ?? 0) - (pb[i] ?? 0);
    return 0;
}

const channels = (v: number) => [(v >>> 24) & 255, (v >>> 16) & 255, (v >>> 8) & 255, v & 255];

function texel(t: Decoded, u: number, v: number) {
    const n = Math.min(t.w, t.h);
    const x = Math.min(n - 1, Math.max(0, Math.floor(u * n)));
    const y = Math.min(n - 1, Math.max(0, Math.floor(v * n)));
    return channels(t.px[y * t.w + x]);
}

async function render(jar: string) {
    const read = async (p: string) => decodePng(await api().minecraft.read(jar, p));
    let tex: { top: Decoded, side: Decoded, overlay: Decoded | null } | null = null;
    for (const s of SETS) {
        try {
            tex = { top: await read(s.top), side: await read(s.side), overlay: await read(s.overlay).catch(() => null) };
            break;
        } catch {
            tex = null;
        }
    }
    if (!tex) return null;
    let tint = [121, 192, 90];
    try {
        const map = await read("colormap/grass.png");
        tint = channels(map.px[Math.floor(map.h / 2) * map.w + Math.floor(map.w / 2)]).slice(0, 3);
    } catch {
        tint = [121, 192, 90];
    }
    const sideAt = (u: number, v: number) => {
        const c = texel(tex!.side, u, v);
        if (!tex!.overlay) return c;
        const o = texel(tex!.overlay, u, v);
        if (o[3] < 128) return c;
        return [o[0] * tint[0] / 255, o[1] * tint[1] / 255, o[2] * tint[2] / 255, 255];
    };
    const a = 14, t = 7, h = 17, cx = 16, y0 = 1;
    const canvas = document.createElement("canvas");
    canvas.width = canvas.height = S;
    const g = canvas.getContext("2d")!;
    const img = g.createImageData(S, S);
    for (let y = 0; y < S; y++) for (let x = 0; x < S; x++) {
        const px = x + .5, py = y + .5;
        let c: number[] | null = null;
        const tx = px - (cx - a), ty = py - (y0 + t);
        const tu = (tx * t - ty * a) / (2 * a * t), tv = (a * ty + t * tx) / (2 * a * t);
        if (tu >= 0 && tu < 1 && tv >= 0 && tv < 1) {
            const k = texel(tex.top, tu, tv);
            c = [k[0] * tint[0] / 255, k[1] * tint[1] / 255, k[2] * tint[2] / 255, k[3]];
        } else if (px < cx) {
            const u = tx / a, v = (a * ty - t * tx) / (a * h);
            if (u >= 0 && u < 1 && v >= 0 && v < 1) c = sideAt(u, v).map((n, i) => i < 3 ? n * .8 : n);
        } else {
            const rx = px - cx, ry = py - (y0 + 2 * t);
            const u = rx / a, v = (a * ry + t * rx) / (a * h);
            if (u >= 0 && u < 1 && v >= 0 && v < 1) c = sideAt(u, v).map((n, i) => i < 3 ? n * .6 : n);
        }
        if (!c) continue;
        const i = (y * S + x) * 4;
        img.data[i] = c[0]; img.data[i + 1] = c[1]; img.data[i + 2] = c[2]; img.data[i + 3] = c[3];
    }
    g.putImageData(img, 0, 0);
    return canvas.toDataURL("image/png");
}

function dataUrl(bytes: Uint8Array) {
    let bin = "";
    for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
    return "data:image/png;base64," + btoa(bin);
}

async function vanilla(jar: string) {
    const bytes = await api().minecraft.packIcon(jar);
    return bytes && bytes.length > 8 ? dataUrl(bytes) : null;
}

async function build() {
    const jars = (await api().minecraft.jars()).filter(j => !j.mod).sort((x, y) => newer(y.version, x.version));
    for (const j of jars) {
        const url = await vanilla(j.path).catch(() => null);
        if (url) {
            await api().storage.set(KEY, url).catch(() => { });
            return url;
        }
    }
    for (const j of jars) {
        const url = await render(j.path).catch(() => null);
        if (url) {
            await api().storage.set(KEY, url).catch(() => { });
            return url;
        }
    }
    return null;
}

async function cachedOr(key: string, make: () => Promise<string | null>) {
    const cached = await api().storage.get<string>(key).catch(() => undefined);
    if (cached) return cached;
    return Promise.race([make().catch(() => null), new Promise<null>(r => setTimeout(() => r(null), 3000))]);
}

export function grassIcon() {
    return cachedOr(KEY, build);
}

const CRAFT = [
    { top: "block/crafting_table_top.png", left: "block/crafting_table_front.png", right: "block/crafting_table_side.png" },
    { top: "blocks/crafting_table_top.png", left: "blocks/crafting_table_front.png", right: "blocks/crafting_table_side.png" }
];

function closeUp(top: Decoded, left: Decoded, right: Decoded) {
    const SS = 4, N = 128, W = N * SS, k = 6.6 * SS;
    const L = [-k, -k * .55], R = [k, -k * .55], dy = k * .95, cx = 64 * SS, cy = 60 * SS;
    const det = L[0] * R[1] - L[1] * R[0];
    const big = document.createElement("canvas");
    big.width = big.height = W;
    const bg = big.getContext("2d")!;
    const img = bg.createImageData(W, W);
    const put = (i: number, c: number[], f: number) => {
        img.data[i] = c[0] * f; img.data[i + 1] = c[1] * f; img.data[i + 2] = c[2] * f; img.data[i + 3] = 255;
    };
    for (let y = 0; y < W; y++) for (let x = 0; x < W; x++) {
        const X = x + .5 - cx, Y = y + .5 - cy, i = (y * W + x) * 4;
        const a = (X * R[1] - Y * R[0]) / det, b = (L[0] * Y - L[1] * X) / det;
        if (a >= 0 && a < 16 && b >= 0 && b < 16) {
            put(i, texel(top, 1 - b / 16, 1 - a / 16), 1);
        } else if (X < 0) {
            const s = X / L[0], d = (Y - s * L[1]) / dy;
            if (s >= 0 && s < 16 && d >= 0 && d < 16) put(i, texel(left, 1 - s / 16, d / 16), .62);
        } else {
            const s = X / R[0], d = (Y - s * R[1]) / dy;
            if (s >= 0 && s < 16 && d >= 0 && d < 16) put(i, texel(right, s / 16, d / 16), .8);
        }
    }
    bg.putImageData(img, 0, 0);
    const half = document.createElement("canvas");
    half.width = half.height = W / 2;
    const hg = half.getContext("2d")!;
    hg.imageSmoothingQuality = "high";
    hg.drawImage(big, 0, 0, W / 2, W / 2);
    const out = document.createElement("canvas");
    out.width = out.height = N;
    const og = out.getContext("2d")!;
    og.imageSmoothingQuality = "high";
    og.drawImage(half, 0, 0, N, N);
    return out.toDataURL("image/png");
}

async function buildCraft() {
    const jars = (await api().minecraft.jars()).filter(j => !j.mod).sort((x, y) => newer(y.version, x.version));
    for (const j of jars) {
        for (const s of CRAFT) {
            try {
                const read = async (p: string) => decodePng(await api().minecraft.read(j.path, p));
                const url = closeUp(await read(s.top), await read(s.left), await read(s.right));
                await api().storage.set("modIcon", url).catch(() => { });
                return url;
            } catch {
                continue;
            }
        }
    }
    return null;
}

export function craftIcon() {
    return cachedOr("modIcon", buildCraft);
}

async function flatGrass(jar: string) {
    const read = async (p: string) => decodePng(await api().minecraft.read(jar, p));
    for (const s of SETS) {
        try {
            const side = await read(s.side), overlay = await read(s.overlay).catch(() => null);
            let tint = [121, 192, 90];
            try {
                const map = await read("colormap/grass.png");
                tint = channels(map.px[Math.floor(map.h / 2) * map.w + Math.floor(map.w / 2)]).slice(0, 3);
            } catch { }
            const n = Math.min(side.w, side.h);
            const px = new Array<number>(n * n);
            for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) {
                let c = channels(side.px[y * side.w + x]);
                const o = overlay ? texel(overlay, (x + .5) / n, (y + .5) / n) : null;
                if (o && o[3] >= 128) c = [o[0] * tint[0] / 255, o[1] * tint[1] / 255, o[2] * tint[2] / 255, 255];
                px[y * n + x] = ((c[0] << 24) | (c[1] << 16) | (c[2] << 8) | c[3]) >>> 0;
            }
            return upscale({ w: n, h: n, px });
        } catch { }
    }
    return null;
}

async function buildBedrock() {
    try {
        const tag = (await bedrockReleases())[0]?.tag;
        if (tag) {
            const bytes = await api().minecraft.bedrockFile(tag, "resource_pack/textures/blocks/grass_side_carried.png");
            const url = await upscale(await decodePng(bytes));
            await api().storage.set(BE_KEY, url).catch(() => { });
            return url;
        }
    } catch { }
    const jars = (await api().minecraft.jars()).filter(j => !j.mod).sort((x, y) => newer(y.version, x.version));
    for (const j of jars) {
        const url = await flatGrass(j.path).catch(() => null);
        if (url) return url;
    }
    return null;
}

const BE_KEY = "bedrockIcon32";

function upscale(img: Decoded) {
    const c = document.createElement("canvas");
    c.width = c.height = S;
    const g = c.getContext("2d")!;
    const out = g.createImageData(S, S);
    for (let y = 0; y < S; y++) for (let x = 0; x < S; x++) out.data.set(texel(img, (x + .5) / S, (y + .5) / S), (y * S + x) * 4);
    g.putImageData(out, 0, 0);
    return c.toDataURL("image/png");
}

export function bedrockIcon() {
    return cachedOr(BE_KEY, buildBedrock);
}
