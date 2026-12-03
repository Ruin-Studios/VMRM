import { compositeLayers, frameLayers, normalizeHex, valueToHex, type Texture } from "./layers";
import type { PaletteGroup } from "./brushes";

export const MIN_PANEL = 120;

export function colorsOf(images: number[][]) {
    const seen = new Map<string, number>();
    for (const px of images) for (const v of px) {
        if (!(v & 255)) continue;
        const hex = valueToHex(v);
        if (!seen.has(hex)) seen.set(hex, .2126 * (v >>> 24) + .7152 * ((v >>> 16) & 255) + .0722 * ((v >>> 8) & 255));
    }
    return [...seen.entries()].sort((a, b) => a[1] - b[1]).map(e => e[0]);
}

export function imageColors(t: Texture) {
    return colorsOf(t.frames.map((_, f) => {
        const buf = compositeLayers(frameLayers(t, f), t.w, t.h);
        const px: number[] = [];
        for (let i = 0; i < buf.length; i += 4) {
            const v = [0, 1, 2, 3].map(k => Math.round(Math.max(0, Math.min(1, buf[i + k])) * 255));
            px.push(((v[0] << 24) | (v[1] << 16) | (v[2] << 8) | v[3]) >>> 0);
        }
        return px;
    }));
}

export type PaletteFormat = { id: string, name: string, ext: string };

export const PALETTE_FORMATS: PaletteFormat[] = [
    { id: "gpl", name: "GIMP Palette", ext: "gpl" },
    { id: "hex", name: "HEX", ext: "hex" },
    { id: "txt", name: "Paint.NET", ext: "txt" },
    { id: "json", name: "VMRM JSON", ext: "json" }
];

const hex2 = (n: number) => n.toString(16).padStart(2, "0");

export function formatPalette(format: string, group: PaletteGroup) {
    const colors = group.colors.map(c => normalizeHex(c) ?? "#000000ff");
    switch (format) {
        case "gpl":
            return ["GIMP Palette", "Name: " + group.name, "Columns: 8", "#", ...colors.map(c => {
                const v = parseInt(c.slice(1, 7), 16);
                return [(v >> 16) & 255, (v >> 8) & 255, v & 255].map(n => String(n).padStart(3)).join(" ") + "\t" + c.slice(1, 7);
            })].join("\n") + "\n";
        case "hex":
            return colors.map(c => c.slice(1, 7)).join("\n") + "\n";
        case "txt":
            return ["; paint.net Palette File", "; " + group.name, ...colors.map(c => (c.slice(7, 9) + c.slice(1, 7)).toUpperCase())].join("\n") + "\n";
        default:
            return JSON.stringify({ name: group.name, colors }, null, 2) + "\n";
    }
}

export function parsePalette(fileName: string, text: string): { name: string, colors: string[] } {
    const ext = fileName.split(".").pop()?.toLowerCase() ?? "";
    let name = fileName.replace(/\.[^.]+$/, "") || "Imported";
    const colors: string[] = [];
    const push = (c: string | null) => { if (c && !colors.includes(c)) colors.push(c); };
    if (ext === "json") {
        const j = JSON.parse(text);
        if (typeof j?.name === "string" && j.name.trim()) name = j.name.trim();
        const list = Array.isArray(j) ? j : Array.isArray(j?.colors) ? j.colors : [];
        for (const c of list) push(typeof c === "string" ? normalizeHex(c) : null);
        return { name, colors };
    }
    for (const raw of text.split(/\r?\n/)) {
        const line = raw.trim();
        if (!line) continue;
        if (ext === "gpl") {
            const m = line.match(/^Name:\s*(.+)$/i);
            if (m) { name = m[1].trim() || name; continue; }
            const rgb = line.match(/^(\d{1,3})\s+(\d{1,3})\s+(\d{1,3})/);
            if (rgb) push(normalizeHex([rgb[1], rgb[2], rgb[3]].map(n => hex2(Math.min(255, Number(n)))).join("")));
            continue;
        }
        if (line.startsWith(";") || line.startsWith("#") && !/^#[0-9a-f]{3,8}$/i.test(line)) continue;
        const token = line.replace(/^#/, "").split(/\s+/)[0];
        if (ext === "txt" && /^[0-9a-f]{8}$/i.test(token)) push(normalizeHex(token.slice(2) + token.slice(0, 2)));
        else push(normalizeHex(token));
    }
    return { name, colors };
}
