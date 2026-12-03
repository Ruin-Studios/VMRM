import type { AssetSource } from "vmrm-sdk";
import { addUserBrushes, brushJson, DEFAULT_PALETTES, parseBrushes, readUserBrushes, type BrushSetting, type PaletteGroup, type UserBrush } from "./brushes";
import { filePreview } from "./brushProject";
import { svgs } from "./icons";
import { api } from "./runtime";

function fileOf(u: UserBrush) {
    const { id: _, ...f } = u;
    return f;
}

function paletteSvg(colors: string[]) {
    const n = Math.max(1, Math.ceil(Math.sqrt(colors.length)));
    const cells = colors.map((c, i) => `<rect x="${i % n}" y="${Math.floor(i / n)}" width="1" height="1" fill="#${c.replace("#", "").slice(0, 6)}"/>`).join("");
    return `<svg viewBox="0 0 ${n} ${n}" xmlns="http://www.w3.org/2000/svg" shape-rendering="crispEdges">${cells}</svg>`;
}

const brushSource: AssetSource = {
    id: "brushes",
    title: "Brushes",
    icon: svgs.brush,
    async list() {
        return (await readUserBrushes()).map(u => {
            const f = fileOf(u);
            const kind = f.script ? "Script" : typeof f.shape === "object" ? `${f.shape.w}×${f.shape.h}` : f.shape;
            return {
                id: u.id, name: f.name, preview: filePreview(f), info: `${kind} · ${f.size ?? "-"}px · ${f.opacity ?? 100}%`,
                view: () => ({ preview: filePreview(f), text: brushJson(f) })
            };
        });
    },
    async remove(id) {
        const user = await readUserBrushes();
        await api().storage.set("userBrushes", user.filter(u => u.id !== id));
        const settings = await api().storage.get<Record<string, BrushSetting>>("brushSettings");
        if (settings?.["user:" + id]) {
            const { ["user:" + id]: _, ...rest } = settings;
            await api().storage.set("brushSettings", rest);
        }
    },
    async import() {
        const file = await api().files.openText({ filters: [{ name: "VMRM Brush", extensions: ["vmbrush", "vmbrushpack"] }] });
        if (!file) return 0;
        const n = (await addUserBrushes(parseBrushes(file.text).brushes)).added;
        api().notify(n ? `+${n}` : "No changes.");
        return n;
    }
};

const paletteSource: AssetSource = {
    id: "palettes",
    title: "Palettes",
    icon: svgs.palette,
    async list() {
        const list = (await api().storage.get<PaletteGroup[]>("palettes")) ?? DEFAULT_PALETTES;
        return list.map(p => ({
            id: p.id, name: p.name, preview: paletteSvg(p.colors), info: String(p.colors.length),
            view: () => ({ preview: paletteSvg(p.colors), text: p.colors.map(c => "#" + c.replace("#", "")).join("\n") })
        }));
    },
    async remove(id) {
        const list = (await api().storage.get<PaletteGroup[]>("palettes")) ?? DEFAULT_PALETTES;
        await api().storage.set("palettes", list.filter(p => p.id !== id));
    }
};

export const assetSources = [brushSource, paletteSource];
