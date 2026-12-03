import { compositeRegion, DEFAULT_ANIM, newLayer, normalize, uid, valueToMask, type Layer, type Region, type Texture } from "./layers";
import type { PackData } from "./pack";

export const NO_EMISSION = 0x000000ff;
const SHADE = 170;

export function emissionOf(v: number) {
    const a = v & 255;
    return a === 255 ? 0 : a / 254;
}

export function emit(v: number, color: number, strength: number) {
    const target = valueToMask(color) / 255;
    const e0 = emissionOf(v);
    const e = e0 + (target - e0) * Math.min(1, strength);
    const a = e < .5 / 254 ? 255 : Math.min(254, Math.round(e * 254));
    return ((v & 0xffffff00) | a) >>> 0;
}

export function isMapPath(path: string) {
    return /_(s|n)$/.test(path);
}

export function lightPath(tex: Texture) {
    return tex.path + "_s";
}

export function findLight(data: PackData, tex: Texture) {
    if (isMapPath(tex.path)) return null;
    const raw = data.textures.find(t => t.path === lightPath(tex));
    return raw ? normalize(raw) : null;
}

export function newLight(tex: Texture): Texture {
    const layer: Layer = { ...newLayer(tex.w, tex.h, "Layer 1"), px: new Array(tex.w * tex.h).fill(NO_EMISSION) };
    return {
        id: crypto.randomUUID(), path: lightPath(tex), w: tex.w, h: tex.h, layers: [layer], active: layer.id,
        frames: [{ id: uid(), layers: [layer], active: layer.id }], frame: 0, anim: { ...DEFAULT_ANIM }, animated: false
    };
}

export function lightImage(layers: Layer[] | null, w: number, r: Region) {
    const img = new ImageData(r.w, r.h);
    const d = img.data;
    if (!layers) {
        for (let i = 3; i < d.length; i += 4) d[i] = SHADE;
        return img;
    }
    const buf = compositeRegion(layers, w, r);
    for (let i = 0; i < r.w * r.h; i++) {
        const a = Math.round(buf[i * 4 + 3] * 255);
        d[i * 4 + 3] = Math.round(SHADE * (1 - (a === 255 || a === 0 ? 0 : a / 254)));
    }
    return img;
}
