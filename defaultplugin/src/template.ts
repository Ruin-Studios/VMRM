import { compositeLayers, normalize, syncFrame, type Texture } from "./layers";

const hashes = new WeakMap<Texture, string>();

export function contentHash(raw: Texture) {
    const hit = hashes.get(raw);
    if (hit) return hit;
    const t = syncFrame(normalize(raw));
    let h = 2166136261;
    const mix = (n: number) => { h ^= n & 0xffff; h = Math.imul(h, 16777619); h ^= n >>> 16; h = Math.imul(h, 16777619); };
    mix(t.w);
    mix(t.h);
    mix(t.frames.length);
    mix(t.animated ? 1 : 0);
    for (const c of JSON.stringify(t.anim)) mix(c.charCodeAt(0));
    for (const f of t.frames) {
        const buf = compositeLayers(f.layers, t.w, t.h);
        for (let i = 0; i < buf.length; i++) mix(Math.round(buf[i] * 255));
        mix(f.time ?? -1);
    }
    const out = (h >>> 0).toString(36);
    hashes.set(raw, out);
    return out;
}

export function unchanged(t: Texture) {
    return !!t.base && contentHash(t) === t.base;
}

export function isCut(t: Texture) {
    return !t.iconOnly && (!!t.cut || unchanged(t));
}

export function markTemplate(list: Texture[]) {
    for (const t of list) t.base = contentHash(t);
    return list;
}
