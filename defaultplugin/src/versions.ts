import { api } from "./runtime";
import { mcVersion } from "./particles";

const LINES: [format: number, versions: string[]][] = [
    [1, ["1.6.1", "1.6.2", "1.6.4", "1.7.2", "1.7.4", "1.7.5", "1.7.6", "1.7.7", "1.7.8", "1.7.9", "1.7.10", "1.8", "1.8.1", "1.8.2", "1.8.3", "1.8.4", "1.8.5", "1.8.6", "1.8.7", "1.8.8", "1.8.9"]],
    [2, ["1.9", "1.9.1", "1.9.2", "1.9.3", "1.9.4", "1.10", "1.10.1", "1.10.2"]],
    [3, ["1.11", "1.11.1", "1.11.2", "1.12", "1.12.1", "1.12.2"]],
    [4, ["1.13", "1.13.1", "1.13.2", "1.14", "1.14.1", "1.14.2", "1.14.3", "1.14.4"]],
    [5, ["1.15", "1.15.1", "1.15.2", "1.16", "1.16.1"]],
    [6, ["1.16.2", "1.16.3", "1.16.4", "1.16.5"]],
    [7, ["1.17", "1.17.1"]],
    [8, ["1.18", "1.18.1", "1.18.2"]],
    [9, ["1.19", "1.19.1", "1.19.2"]],
    [12, ["1.19.3"]],
    [13, ["1.19.4"]],
    [15, ["1.20", "1.20.1"]],
    [18, ["1.20.2"]],
    [22, ["1.20.3", "1.20.4"]],
    [32, ["1.20.5", "1.20.6"]],
    [34, ["1.21", "1.21.1"]],
    [42, ["1.21.2", "1.21.3"]],
    [46, ["1.21.4"]],
    [55, ["1.21.5"]],
    [63, ["1.21.6"]],
    [64, ["1.21.7", "1.21.8"]],
    [69, ["1.21.9", "1.21.10"]],
    [75, ["1.21.11"]],
    [84, ["26.1", "26.1.1", "26.1.2"]],
    [88, ["26.2"]]
];

const FORMATS = new Map(LINES.flatMap(([f, vs]) => vs.map(v => [v, f] as const)));

export const JAVA_VERSIONS = LINES.flatMap(([, vs]) => vs).reverse();

export function versionKey(v: string) {
    const m = mcVersion(v).match(/^(\d+)\.(\d+)(?:\.(\d+))?/);
    return m ? +m[1] * 1e6 + +m[2] * 1e3 + +(m[3] ?? 0) : 0;
}

export function atLeast(version: string, min: string) {
    return versionKey(version) >= versionKey(min);
}

export function packFormat(version: string) {
    const exact = FORMATS.get(mcVersion(version));
    if (exact) return exact;
    const k = versionKey(version);
    let best = LINES[0][0];
    for (const [f, vs] of LINES) if (versionKey(vs[0]) <= k) best = f;
    return best;
}

export function packMeta(version: string, format: number, description: string) {
    if (atLeast(version, "1.21.9")) return { pack: { description, min_format: format, max_format: format } };
    return { pack: { pack_format: format, description } };
}

export function textureFolder(version: string, folder: string) {
    if (atLeast(version, "1.13")) return folder;
    return folder === "block" ? "blocks" : folder === "item" ? "items" : folder;
}

export function hasFolder(version: string, folder: string) {
    if (folder === "mob_effect") return atLeast(version, "1.14");
    return true;
}

export function particleCommands(version: string) {
    return !version || atLeast(version, "1.13");
}

export function particleLooks(version: string) {
    return atLeast(version, "1.14");
}

const atlasCache = new Map<string, string[] | null>();
const loading = new Map<string, Promise<string[] | null>>();
const listeners = new Set<() => void>();

export function onAtlases(f: () => void) {
    listeners.add(f);
    return () => { listeners.delete(f); };
}

function strip(id: string) {
    return id.replace(/^minecraft:/, "");
}

export function atlasPrefixes(atlases: Record<string, string>) {
    const out = new Set<string>();
    const walk = (s: Record<string, unknown>) => {
        const type = strip(String(s.type ?? ""));
        if (type === "directory" && typeof s.source === "string") out.add(s.source.replace(/\/?$/, "/"));
        if (type === "single" && typeof s.resource === "string") {
            const r = s.resource;
            if (!r.includes(":") || r.startsWith("minecraft:")) out.add("=" + strip(r));
        }
    };
    for (const text of Object.values(atlases)) {
        try {
            const j = JSON.parse(text) as { sources?: Record<string, unknown>[] };
            for (const s of j.sources ?? []) walk(s);
        } catch { }
    }
    return [...out];
}

export function loadAtlases(version: string) {
    const v = mcVersion(version);
    if (!v || !atLeast(v, "1.19.3")) return Promise.resolve(null);
    if (atlasCache.has(v)) return Promise.resolve(atlasCache.get(v)!);
    let p = loading.get(v);
    if (!p) {
        p = api().minecraft.jars().then(async jars => {
            const jar = jars.find(j => !j.mod && mcVersion(j.version) === v);
            if (!jar) return null;
            const meta = await api().minecraft.meta(jar.path);
            const list = atlasPrefixes(meta.atlases);
            return list.length ? list : null;
        }).catch(() => null).then(list => {
            atlasCache.set(v, list);
            listeners.forEach(f => f());
            return list;
        });
        loading.set(v, p);
    }
    return p;
}

export function cachedAtlases(version: string) {
    return atlasCache.get(mcVersion(version)) ?? null;
}

export function fallbackAtlases(version: string) {
    if (!version || !atLeast(version, "1.6.1")) return [];
    if (!atLeast(version, "1.13")) return ["blocks/", "items/"];
    const out = ["block/", "item/"];
    if (atLeast(version, "1.14")) out.push("particle/", "painting/", "mob_effect/");
    if (atLeast(version, "1.15")) out.push("entity/chest/", "entity/shulker/", "entity/banner/", "entity/shield/");
    if (atLeast(version, "1.15") && !atLeast(version, "26.2")) out.push("entity/bed/", "entity/signs/");
    if (atLeast(version, "1.19.3")) out.push("entity/conduit/");
    if (atLeast(version, "1.20")) out.push("entity/decorated_pot/");
    if (atLeast(version, "1.20.2")) out.push("gui/sprites/");
    if (atLeast(version, "1.20.5")) out.push("map/decorations/");
    if (atLeast(version, "1.21.11")) out.push("environment/celestial/");
    return out;
}
