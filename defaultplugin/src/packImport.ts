import type { ProjectFill } from "vmrm-sdk";
import { api } from "./runtime";
import { buildTexture, decodePng, decodeTga, parseMeta, TEXTURE_PATH } from "./textureImport";
import { bedrockTag, bedrockTextures, TINT_MASKED } from "./bedrock";
import { JAVA_VERSIONS, packFormat } from "./versions";
import type { Texture } from "./layers";

type Source = { files: string[], read: (path: string) => Promise<Uint8Array | null> };

type ZipEntry = { method: number, size: number, offset: number };

async function inflate(data: Uint8Array) {
    const stream = new Blob([data as BlobPart]).stream().pipeThrough(new DecompressionStream("deflate-raw"));
    return new Uint8Array(await new Response(stream).arrayBuffer());
}

function zipEntries(buf: Uint8Array) {
    const view = new DataView(buf.buffer, buf.byteOffset, buf.byteLength);
    let end = -1;
    for (let i = buf.length - 22; i >= Math.max(0, buf.length - 65557); i--) {
        if (view.getUint32(i, true) === 0x06054b50) { end = i; break; }
    }
    if (end < 0) throw new Error("This file is not a zip.");
    const count = view.getUint16(end + 10, true);
    let p = view.getUint32(end + 16, true);
    const dec = new TextDecoder();
    const out = new Map<string, ZipEntry>();
    for (let i = 0; i < count; i++) {
        if (view.getUint32(p, true) !== 0x02014b50) break;
        const method = view.getUint16(p + 10, true);
        const size = view.getUint32(p + 20, true);
        const nameLen = view.getUint16(p + 28, true), extraLen = view.getUint16(p + 30, true), commentLen = view.getUint16(p + 32, true);
        const offset = view.getUint32(p + 42, true);
        const name = dec.decode(buf.subarray(p + 46, p + 46 + nameLen)).replace(/\\/g, "/");
        if (!name.endsWith("/")) out.set(name, { method, size, offset });
        p += 46 + nameLen + extraLen + commentLen;
    }
    return out;
}

async function zipSource(path: string): Promise<Source> {
    const buf = await api().files.readPicked(path);
    if (!buf) throw new Error("The zip could not be read.");
    const entries = zipEntries(buf);
    const view = new DataView(buf.buffer, buf.byteOffset, buf.byteLength);
    return {
        files: [...entries.keys()],
        read: async name => {
            const e = entries.get(name);
            if (!e) return null;
            const start = e.offset + 30 + view.getUint16(e.offset + 26, true) + view.getUint16(e.offset + 28, true);
            const raw = buf.subarray(start, start + e.size);
            if (e.method === 0) return raw;
            if (e.method === 8) return inflate(raw);
            return null;
        }
    };
}

async function folderSource(folder: string): Promise<Source> {
    const has = (list: { name: string, dir: boolean }[] | null, name: string) => !!list?.some(e => !e.dir && e.name === name);
    const top = await api().files.list(folder, "").catch(() => null);
    let root = has(top, "pack.mcmeta") ? "" : null;
    for (const e of top ?? []) {
        if (root !== null) break;
        if (e.dir && has(await api().files.list(folder, e.name).catch(() => null), "pack.mcmeta")) root = e.name + "/";
    }
    if (root === null) throw new Error("pack.mcmeta was not found.");
    const files = ["pack.mcmeta"];
    if (has(await api().files.list(folder, root.slice(0, -1)).catch(() => null), "pack.png")) files.push("pack.png");
    const walk = async (dir: string, depth: number) => {
        const list = await api().files.list(folder, root + dir).catch(() => null);
        if (!list) return;
        for (const e of list) {
            const p = dir + "/" + e.name;
            if (e.dir) { if (depth < 16) await walk(p, depth + 1); }
            else files.push(p);
        }
    };
    await walk("assets", 0);
    return { files, read: p => api().files.readBytes(folder, root + p) };
}

function rooted(src: Source, marker = "pack.mcmeta"): Source {
    const metas = src.files.filter(f => f === marker || f.endsWith("/" + marker)).sort((a, b) => a.split("/").length - b.split("/").length);
    if (!metas.length) throw new Error(marker + " was not found.");
    const prefix = metas[0].slice(0, -marker.length);
    return { files: src.files.filter(f => f.startsWith(prefix)).map(f => f.slice(prefix.length)), read: p => src.read(prefix + p) };
}

function plain(c: unknown): string {
    if (typeof c === "string") return c;
    if (typeof c === "number") return String(c);
    if (Array.isArray(c)) return c.map(plain).join("");
    if (c && typeof c === "object") {
        const o = c as { text?: unknown, translate?: unknown, extra?: unknown };
        return plain(o.text ?? o.translate ?? "") + (Array.isArray(o.extra) ? plain(o.extra) : "");
    }
    return "";
}

function versionOf(format: number | null) {
    if (format == null) return null;
    return JAVA_VERSIONS.find(v => packFormat(v) === format) ?? null;
}

function first(v: unknown): number | null {
    if (typeof v === "number") return v;
    if (Array.isArray(v) && typeof v[0] === "number") return v[0];
    return null;
}

const bytesText = (b: Uint8Array | null) => b ? new TextDecoder().decode(b) : null;

function namespaces(src: Source) {
    const count = new Map<string, number>();
    for (const f of src.files) {
        const m = /^assets\/([^/]+)\/textures\/.+\.png$/.exec(f);
        if (m) count.set(m[1], (count.get(m[1]) ?? 0) + 1);
    }
    return [...count.entries()].sort((a, b) => b[1] - a[1]).map(([ns]) => ns);
}

async function dataUrl(bytes: Uint8Array) {
    return new Promise<string>((resolve, reject) => {
        const r = new FileReader();
        r.onload = () => resolve(String(r.result));
        r.onerror = () => reject(r.error);
        r.readAsDataURL(new Blob([bytes as BlobPart], { type: "image/png" }));
    });
}

const cache = new Map<string, Source>();

async function open(kind: "folder" | "zip", path: string, marker = "pack.mcmeta") {
    const key = kind + ":" + marker + ":" + path;
    let src = cache.get(key);
    if (!src) {
        src = rooted(kind === "zip" ? await zipSource(path) : await folderSource(path), marker);
        cache.clear();
        cache.set(key, src);
    }
    return src;
}

export async function fillPack(kind: "folder" | "zip", path: string): Promise<ProjectFill | string> {
    try {
        const src = await open(kind, path);
        let meta: { pack?: { description?: unknown, pack_format?: unknown, min_format?: unknown, max_format?: unknown } } = {};
        try { meta = JSON.parse(bytesText(await src.read("pack.mcmeta")) ?? "{}"); } catch { }
        const values: Record<string, string> = {};
        const version = versionOf(first(meta.pack?.pack_format) ?? first(meta.pack?.max_format) ?? first(meta.pack?.min_format));
        if (version) values.version = version;
        values.description = plain(meta.pack?.description);
        const ns = namespaces(src);
        if (ns.length) values.namespace = ns[0];
        const icon = await src.read("pack.png");
        values.icon = icon ? await dataUrl(icon) : "";
        const name = path.split(/[\\/]/).filter(Boolean).pop()?.replace(/\.zip$/i, "");
        return { name, values };
    } catch (e) {
        return e instanceof Error ? e.message : String(e);
    }
}

type BedrockManifest = { header?: { name?: unknown, description?: unknown, uuid?: unknown, min_engine_version?: unknown }, modules?: { uuid?: unknown }[] };

async function bedrockManifest(kind: "folder" | "zip", path: string) {
    const src = await open(kind, path, "manifest.json");
    let m: BedrockManifest = {};
    try { m = JSON.parse(bytesText(await src.read("manifest.json")) ?? "{}"); } catch { }
    return { src, m };
}

export async function fillBedrock(kind: "folder" | "zip", path: string): Promise<ProjectFill | string> {
    try {
        const { src, m } = await bedrockManifest(kind, path);
        const values: Record<string, string> = { description: plain(m.header?.description) };
        const icon = await src.read("pack_icon.png");
        values.icon = icon ? await dataUrl(icon) : "";
        const name = plain(m.header?.name) || path.split(/[\\/]/).filter(Boolean).pop()?.replace(/\.(zip|mcpack)$/i, "");
        return { name, values };
    } catch (e) {
        return e instanceof Error ? e.message : String(e);
    }
}

export async function bedrockPackTextures(kind: "folder" | "zip", path: string, version: string) {
    const { src, m } = await bedrockManifest(kind, path);
    const uuid = (v: unknown) => typeof v === "string" && /^[0-9a-f-]{36}$/i.test(v) ? v : null;
    const header = uuid(m.header?.uuid), module = uuid(m.modules?.[0]?.uuid);
    const base = "textures/";
    const all = src.files.filter(f => f.startsWith(base) && /\.(png|tga)$/.test(f));
    const pngs = all.filter(f => f.endsWith(".png") || !all.includes(f.slice(0, -4) + ".png"));
    const out: Texture[] = [];
    let failed = 0;
    for (let i = 0; i < pngs.length; i += 16) {
        const part = await Promise.all(pngs.slice(i, i + 16).map(async file => {
            const p = file.slice(base.length, -4);
            if (!TEXTURE_PATH.test(p) || /_(mers|mer|normal|heightmap)$/.test(p)) return null;
            try {
                const bytes = await src.read(file);
                if (!bytes) throw new Error(file);
                return bedrockTexture(version, p, file.slice(-3), bytes);
            } catch {
                failed++;
                return null;
            }
        }));
        for (const t of part) if (t) out.push(t);
    }
    out.sort((a, b) => a.path.localeCompare(b.path));
    return { textures: out, failed, ids: header && module ? { header, module } : null };
}

export async function packTextures(kind: "folder" | "zip", path: string, namespace: string, version: string) {
    const src = await open(kind, path);
    const base = `assets/${namespace}/textures/`;
    const pngs = src.files.filter(f => f.startsWith(base) && f.endsWith(".png"));
    const out: Texture[] = [];
    let failed = 0;
    for (let i = 0; i < pngs.length; i += 16) {
        const part = await Promise.all(pngs.slice(i, i + 16).map(async file => {
            const p = file.slice(base.length, -4);
            if (!TEXTURE_PATH.test(p)) return null;
            try {
                const bytes = await src.read(file);
                if (!bytes) throw new Error(file);
                return buildTexture(version, p, await decodePng(bytes), parseMeta(bytesText(await src.read(file + ".mcmeta"))));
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

export async function vanillaTextures(version: string, folders: string[]) {
    const jars = (await api().minecraft.jars().catch(() => [])).filter(j => !j.mod);
    const jar = jars.find(j => j.version === version) ?? jars.find(j => packFormat(j.version) === packFormat(version));
    if (!jar) throw new Error(`Minecraft ${version} is not installed.`);
    const list = (await api().minecraft.textures(jar.path)).textures
        .filter(p => !p.includes(":") && TEXTURE_PATH.test(p) && (!folders.length || folders.some(f => p.startsWith(f + "/"))));
    const out: Texture[] = [];
    let failed = 0;
    for (let i = 0; i < list.length; i += 24) {
        const part = await Promise.all(list.slice(i, i + 24).map(async p => {
            try {
                const bytes = await api().minecraft.read(jar.path, p + ".png");
                const meta = parseMeta(bytesText(await api().minecraft.read(jar.path, p + ".png.mcmeta").catch(() => null)));
                return buildTexture(version, p, await decodePng(bytes), meta, "Minecraft " + jar.version);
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

async function bedrockTexture(version: string, p: string, ext: string, bytes: Uint8Array, origin?: string) {
    if (ext !== "tga") return buildTexture(version, p, await decodePng(bytes), null, origin);
    const masked = TINT_MASKED.has(p);
    const img = decodeTga(bytes, masked);
    const t = buildTexture(version, p, img, null, origin);
    return masked ? { ...t, tintMask: img.alpha.map(a => a >= 128 ? 255 : 0) } : t;
}

export async function bedrockVanillaTextures(version: string, folders: string[]) {
    const tag = await bedrockTag(version);
    const files = await bedrockTextures(version);
    const list = [...files.keys()].filter(p => TEXTURE_PATH.test(p) && (!folders.length || folders.some(f => p.startsWith(f + "/"))));
    const out: Texture[] = [];
    let failed = 0;
    for (let i = 0; i < list.length; i += 24) {
        const part = await Promise.all(list.slice(i, i + 24).map(async p => {
            try {
                const ext = files.get(p)!.split(".").pop()!;
                const bytes = await api().minecraft.bedrockFile(tag, `resource_pack/textures/${p}.${ext}`);
                return bedrockTexture(version, p, ext, bytes, "Bedrock " + version);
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

export async function iconTexture(url: string, version: string) {
    const bytes = Uint8Array.from(atob(url.slice(url.indexOf(",") + 1)), c => c.charCodeAt(0));
    return { ...buildTexture(version, "pack", await decodePng(bytes), null), iconOnly: true };
}

function hash(x: number, y: number, seed: number) {
    let h = (Math.imul(x, 73856093) ^ Math.imul(y, 19349663) ^ Math.imul(seed, 83492791)) >>> 0;
    h = Math.imul(h ^ (h >>> 13), 1274126177);
    h ^= h >>> 16;
    return (h >>> 0) / 4294967296;
}

function hsl(h: number, s: number, l: number) {
    const f = (n: number) => {
        const k = (n + h * 12) % 12;
        return l - s * Math.min(l, 1 - l) * Math.max(-1, Math.min(k - 3, 9 - k, 1));
    };
    return [f(0), f(8), f(4)].map(v => Math.round(v * 255));
}

let generated = 0;

export function generateIcon(name: string) {
    const S = 32;
    let seed = generated++ * 7919;
    for (const ch of name) seed = Math.imul(seed ^ ch.charCodeAt(0), 16777619) >>> 0;
    const hue = hash(1, 2, seed);
    const hue2 = (hue + .08 + hash(3, 4, seed) * .25) % 1;
    const canvas = document.createElement("canvas");
    canvas.width = canvas.height = S;
    const g = canvas.getContext("2d")!;
    const img = g.createImageData(S, S);
    const cx = 16, top = 3, hw = 13, hh = 6.5, depth = 15;
    for (let y = 0; y < S; y++) for (let x = 0; x < S; x++) {
        const dx = x + .5 - cx, py = y + .5;
        const mid = top + hh;
        const inTop = Math.abs(dx) / hw + Math.abs(py - mid) / hh <= 1;
        const lower = mid + hh * (1 - Math.abs(dx) / hw);
        const inSide = Math.abs(dx) <= hw && py > lower && py <= lower + depth;
        if (!inTop && !inSide) continue;
        const n = hash(x, y, seed + 9);
        let c: number[];
        if (inTop) c = hsl(hue, .55, .58 + .12 * (n - .5));
        else {
            const capped = py - lower < 3 + Math.round(hash(Math.floor(x / 2), 0, seed) * 2);
            const shade = dx < 0 ? .42 : .3;
            c = capped ? hsl(hue, .5, shade + .08 + .08 * (n - .5)) : hsl(hue2, .35, shade + .1 * (n - .5));
        }
        const edge = !(Math.abs(dx + 1) / hw + Math.abs(py - mid) / hh <= 1 || Math.abs(dx - 1) / hw + Math.abs(py - mid) / hh <= 1) && inTop;
        const i = (y * S + x) * 4;
        const k = edge ? .8 : 1;
        img.data[i] = c[0] * k; img.data[i + 1] = c[1] * k; img.data[i + 2] = c[2] * k; img.data[i + 3] = 255;
    }
    g.putImageData(img, 0, 0);
    return canvas.toDataURL("image/png");
}
