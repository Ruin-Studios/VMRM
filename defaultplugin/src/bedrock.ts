import { api } from "./runtime";
import type { Texture } from "./layers";
import { applyPlan, pickVersion, type MigratePlan, type MigrateTarget } from "./migrate";

type OutFile = { path: string, data: Uint8Array | string };
export type BedrockRelease = { tag: string, version: string };
export type BedrockIds = { header: string, module: string };

const TEXTURES = "resource_pack/textures/";
const DAY = 24 * 60 * 60 * 1000;

export const TINT_MASKED = new Set(["blocks/grass_side", "blocks/grass_side_snowed"]);

export function encodeTga(buf: Float32Array, w: number, h: number, mask: number[], mw: number, mh: number) {
    const out = new Uint8Array(18 + w * h * 4);
    out[2] = 2;
    out[12] = w & 255; out[13] = w >> 8; out[14] = h & 255; out[15] = h >> 8;
    out[16] = 32; out[17] = 0x28;
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
        const i = y * w + x, o = 18 + i * 4;
        const m = mask[Math.min(mh - 1, Math.floor(y * mh / h)) * mw + Math.min(mw - 1, Math.floor(x * mw / w))] ?? 255;
        out[o] = Math.round(buf[i * 4 + 2] * 255);
        out[o + 1] = Math.round(buf[i * 4 + 1] * 255);
        out[o + 2] = Math.round(buf[i * 4] * 255);
        out[o + 3] = m;
    }
    return out;
}

export const BEDROCK_FOLDERS = ["blocks", "items", "entity", "particle", "painting", "environment", "ui", "misc"];

function versionOf(tag: string) {
    const m = tag.match(/^v(\d+)\.(\d+)\.(\d+)/);
    return m ? `${+m[1]}.${+m[2]}.${+m[3]}` : null;
}

export function bedrockKey(v: string) {
    const [a, b, c] = v.split(".").map(n => +n || 0);
    return a * 1e8 + b * 1e4 + c;
}

export async function bedrockReleases(): Promise<BedrockRelease[]> {
    const cached = await api().storage.get<{ at: number, list: BedrockRelease[] }>("bedrock.releases");
    if (cached && Date.now() - cached.at < DAY && cached.list.length) return cached.list;
    try {
        const seen = new Map<string, BedrockRelease>();
        for (let page = 1; page <= 10; page++) {
            const tags = JSON.parse(await api().minecraft.bedrockSamples(`tags?per_page=100&page=${page}`)) as { name: string }[];
            for (const { name } of tags) {
                if (/preview/i.test(name)) continue;
                const version = versionOf(name);
                if (version && !seen.has(version)) seen.set(version, { tag: name, version });
            }
            if (tags.length < 100) break;
        }
        const list = [...seen.values()].sort((a, b) => bedrockKey(b.version) - bedrockKey(a.version));
        if (list.length) await api().storage.set("bedrock.releases", { at: Date.now(), list });
        return list;
    } catch (e) {
        if (cached?.list.length) return cached.list;
        throw e;
    }
}

export async function bedrockVersions() {
    return (await bedrockReleases()).map(r => r.version);
}

export async function bedrockTextures(version: string): Promise<Map<string, string>> {
    const key = "bedrock.files." + version;
    const cached = await api().storage.get<Record<string, string>>(key);
    if (cached) return new Map(Object.entries(cached));
    const release = (await bedrockReleases()).find(r => r.version === version);
    if (!release) throw new Error(`Bedrock ${version} was not found.`);
    const tree = JSON.parse(await api().minecraft.bedrockSamples(`git/trees/${release.tag}?recursive=1`)) as { tree: { path: string, type: string, sha: string }[] };
    const out: Record<string, string> = {};
    for (const e of tree.tree) {
        if (e.type !== "blob" || !e.path.startsWith(TEXTURES)) continue;
        const m = e.path.slice(TEXTURES.length).match(/^(.+)\.(png|tga)$/);
        if (m && !/_(mers|mer|normal|heightmap)$/.test(m[1]) && (!out[m[1]] || m[2] === "png")) out[m[1]] = e.sha + "." + m[2];
    }
    await api().storage.set(key, out);
    return new Map(Object.entries(out));
}

export async function bedrockTag(version: string) {
    const release = (await bedrockReleases()).find(r => r.version === version);
    if (!release) throw new Error(`Bedrock ${version} was not found.`);
    return release.tag;
}

export function newIds(): BedrockIds {
    return { header: crypto.randomUUID(), module: crypto.randomUUID() };
}

export function manifestJson(name: string, description: string, version: string, ids: BedrockIds) {
    const engine = version.split(".").map(n => +n || 0).slice(0, 3);
    while (engine.length < 3) engine.push(0);
    return JSON.stringify({
        format_version: 2,
        header: { name, description, uuid: ids.header, version: [1, 0, 0], min_engine_version: engine },
        modules: [{ type: "resources", uuid: ids.module, version: [1, 0, 0] }]
    }, null, 2) + "\n";
}

export async function atlasFiles(version: string, paths: string[]): Promise<OutFile[]> {
    const vanilla = await bedrockTextures(version).catch(e => { api().notify(`terrain_texture.json: ${e}`, "error"); return null; });
    if (!vanilla) return [];
    const short = (p: string) => p.slice(p.lastIndexOf("/") + 1);
    const vanillaShort = new Set([...vanilla.keys()].map(short));
    const custom = paths.filter(p => !vanilla.has(p) && !vanillaShort.has(short(p)));
    const out: OutFile[] = [];
    for (const [file, dir, atlas] of [["terrain_texture.json", "blocks/", "atlas.terrain"], ["item_texture.json", "items/", "atlas.items"]] as const) {
        const list = custom.filter(p => p.startsWith(dir));
        if (!list.length) continue;
        const data = Object.fromEntries(list.map(p => [short(p), { textures: "textures/" + p }]));
        out.push({ path: "textures/" + file, data: JSON.stringify({ resource_pack_name: "vanilla", texture_name: atlas, texture_data: data }, null, 2) + "\n" });
    }
    return out;
}

export async function migrateBedrock(d: MigrateTarget, projectName: string, output: (t: Texture) => Promise<OutFile[]>): Promise<{ version: string, textures: Texture[] } | null> {
    let versions: string[];
    try {
        versions = await bedrockVersions();
    } catch (e) {
        api().notify(String(e), "error");
        return null;
    }
    const to = await pickVersion(d.version, versions);
    if (!to) return null;
    let S: Map<string, string>, T: Map<string, string>;
    try {
        api().notify(`↓ ${d.version} · ${to}`);
        [S, T] = await Promise.all([bedrockTextures(d.version), bedrockTextures(to)]);
    } catch (e) {
        api().notify(String(e), "error");
        return null;
    }
    const plan: MigratePlan = { renames: new Map(), removed: [] };
    const taken = new Set(d.textures.map(t => t.path));
    const bySha = new Map<string, string>();
    for (const [p, sha] of T) if (!S.has(p) && !bySha.has(sha)) bySha.set(sha, p);
    for (const t of d.textures) {
        if (t.iconOnly || T.has(t.path) || !S.has(t.path)) continue;
        const q = bySha.get(S.get(t.path)!);
        if (q && !taken.has(q)) { plan.renames.set(t.id, q); taken.add(q); }
        else plan.removed.push(t);
    }
    const textures = await applyPlan(d, to, plan, projectName, output);
    return textures ? { version: to, textures } : null;
}
