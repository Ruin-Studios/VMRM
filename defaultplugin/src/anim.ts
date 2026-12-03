import { normalize, syncFrame, type Texture } from "./layers";
import { cachedAtlases, fallbackAtlases } from "./versions";

export type AnimFormat = "mcmeta";

export function animationFormat(version: string, path: string): AnimFormat | null {
    if (!version) return null;
    const p = path + "/";
    const atlases = cachedAtlases(version);
    if (atlases) return atlases.some(a => a.startsWith("=") ? a.slice(1) === path : p.startsWith(a)) ? "mcmeta" : null;
    return fallbackAtlases(version).some(a => p.startsWith(a)) ? "mcmeta" : null;
}

export function animatedFrames(version: string, raw: Texture) {
    const t = syncFrame(normalize(raw));
    if (!(t.animated ?? t.frames.length > 1) || !animationFormat(version, t.path)) return null;
    return t;
}

export function mcmeta(t: Texture) {
    const animation: Record<string, unknown> = { frametime: Math.max(1, Math.round(t.anim.frametime)) };
    if (t.anim.interpolate) animation.interpolate = true;
    if (t.w !== t.h) {
        animation.width = t.w;
        animation.height = t.h;
    }
    if (t.frames.some(f => f.time)) animation.frames = t.frames.map((f, i) => f.time ? { index: i, time: Math.max(1, Math.round(f.time)) } : i);
    return JSON.stringify({ animation }, null, 2) + "\n";
}
