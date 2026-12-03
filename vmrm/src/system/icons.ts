import { invoke } from "@tauri-apps/api/core";
import { emit, listen } from "@tauri-apps/api/event";
import { createStore } from "./store";

export type IconOverride = { url: string, w: number, h: number };

const CHANGED = "vmrm:icons-changed";

export const iconOverrides = createStore<Record<string, IconOverride>>({});
export const iconRegistry = createStore<{ name: string, svg: string, owner: string }[]>([]);
const bySvg = new Map<string, string>();

function pngSize(data: Uint8Array) {
    const v = new DataView(data.buffer, data.byteOffset, data.byteLength);
    return data.length >= 24 ? { w: v.getUint32(16), h: v.getUint32(20) } : { w: 16, h: 16 };
}

export async function loadIcons() {
    const files = await invoke<{ name: string, data: number[] }[]>("icon_overrides");
    for (const o of Object.values(iconOverrides.get())) URL.revokeObjectURL(o.url);
    const next: Record<string, IconOverride> = {};
    for (const f of files) {
        const bytes = new Uint8Array(f.data);
        next[f.name] = { url: URL.createObjectURL(new Blob([bytes], { type: "image/png" })), ...pngSize(bytes) };
    }
    iconOverrides.set(next);
}

export function watchIcons() {
    listen(CHANGED, () => { loadIcons().catch(() => { }); }).catch(() => { });
}

export async function iconsChanged() {
    await loadIcons();
    await emit(CHANGED, {}).catch(() => { });
}

export function registerIcons(owner: string, icons: Record<string, string>, prefix = "") {
    const list = iconRegistry.get().slice();
    for (const [key, svg] of Object.entries(icons)) {
        const name = prefix + key;
        if (!/^[A-Za-z0-9_.-]{1,64}$/.test(name) || typeof svg !== "string") continue;
        if (prefix && !bySvg.has(svg.trim())) bySvg.set(svg.trim(), name);
        if (!list.some(x => x.name === name)) list.push({ name, svg, owner });
    }
    iconRegistry.set(list);
}

export function iconNameOf(svg: string) {
    return bySvg.get(svg.trim()) ?? null;
}

export function iconOverride(name: string | null | undefined) {
    return name ? iconOverrides.get()[name] ?? null : null;
}

export function overrideSize(o: IconOverride, size: number) {
    const s = Math.max(1, Math.round(size / Math.max(o.w, o.h)));
    return { width: o.w * s, height: o.h * s };
}
