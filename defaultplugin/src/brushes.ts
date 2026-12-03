import { useCallback, useEffect } from "react";
import type { BrushBundle, BrushDef, BrushFile, BrushMask, BrushStampInput, PixelTool, Shared } from "vmrm-sdk";
import { check, compile, parse } from "./molang";
import { jsError, jsStamp, type ScriptLang } from "./jsBrush";
import { erase, over, shade } from "./layers";
import { svgs } from "./icons";
import { emit } from "./light";
import { api, loadStored, saveStored } from "./runtime";
import { K } from "./texture";
import ditherFile from "./brushes/dither.vmbrush";
import grassFile from "./brushes/grass.vmbrush";

export type BrushInfo = BrushDef & { key: string, user?: boolean, script?: string, lang?: ScriptLang };
export type BrushSetting = { size: number, opacity: number, overlap: boolean };
export type RadialPageDef = { id: string, name: string, items: string[] };
export type PaletteGroup = { id: string, name: string, colors: string[] };
export type UserBrush = BrushFile & { id: string };

export const FILL = "fill";
export const PICKER = "picker";
export const SEL_RECT = "select-rect";
export const SEL_ELLIPSE = "select-ellipse";
export const SEL_LASSO = "select-lasso";
export const SEL_WAND = "select-wand";
export const MOVE = "move";
export const SELECT_TOOLS = [SEL_RECT, SEL_ELLIPSE, SEL_LASSO, SEL_WAND, MOVE];
export const LINE = "shape-line";
export const RECT = "shape-rect";
export const ELLIPSE = "shape-ellipse";
export const SHAPE_TOOLS = [LINE, RECT, ELLIPSE];
export const SHAPE_KIND: Record<string, "line" | "rect" | "ellipse"> = { [LINE]: "line", [RECT]: "rect", [ELLIPSE]: "ellipse" };
const BUILTIN_TOOLS: Record<string, { name: string, icon: string }> = {
    [FILL]: { name: "Fill", icon: svgs.fill },
    [PICKER]: { name: "Picker", icon: svgs.picker },
    [LINE]: { name: "Line", icon: svgs.line },
    [RECT]: { name: "Rectangle", icon: svgs.rect },
    [ELLIPSE]: { name: "Ellipse", icon: svgs.ellipse },
    [SEL_RECT]: { name: "Rectangle Select", icon: svgs.selRect },
    [SEL_ELLIPSE]: { name: "Ellipse Select", icon: svgs.selEllipse },
    [SEL_LASSO]: { name: "Lasso Select", icon: svgs.lasso },
    [SEL_WAND]: { name: "Magic Wand", icon: svgs.wand },
    [MOVE]: { name: "Move", icon: svgs.move }
};
export const PEN = "vmrm.default:pen";
export const ERASER = "vmrm.default:eraser";
export const LIGHTEN = "vmrm.default:lighten";
export const DARKEN = "vmrm.default:darken";
export const SQUARE = "vmrm.default:square";
export const EMISSION = "vmrm.default:emission";
export const SMUDGE = "vmrm.default:smudge";

export const pixelTools: PixelTool[] = [
    { id: "pen", name: "Pen", icon: svgs.pen, pixel: (v, i) => over(v, i.color, i.strength) },
    { id: "eraser", name: "Eraser", icon: svgs.eraser, pixel: (v, i) => erase(v, i.strength) },
    { id: "lighten", name: "Lighten", icon: svgs.sun, pixel: (v, i) => shade(v, i.strength * .5) },
    { id: "darken", name: "Darken", icon: svgs.moon, pixel: (v, i) => shade(v, -i.strength * .5) },
    { id: "smudge", name: "Smudge", icon: svgs.smudge, pixel: v => v },
    { id: "emission", name: "Emission", icon: svgs.lightbulb, pixel: (v, i) => emit(v, i.color, i.strength) }
];

function airbrush({ size, random }: { size: number, random: () => number }): [number, number, number][] {
    return footprint(Math.max(2, size), "circle").filter(() => random() < .3).map(([x, y]) => [x, y, 1]);
}

export const builtinBrushes: BrushDef[] = [
    { id: "square", name: "Square", shape: "square", size: 1, opacity: 100, overlap: false },
    { id: "circle", name: "Circle", shape: "circle", size: 3, opacity: 100, overlap: false },
    { id: "airbrush", name: "Airbrush", stamp: airbrush, size: 5, opacity: 30, overlap: true },
    { id: "dither", ...fromFile(ditherFile) },
    { id: "grass", ...fromFile(grassFile) }
];

export const DEFAULT_RADIAL: RadialPageDef[] = [
    { id: "tools", name: "Tools", items: ["tool:" + PEN, "tool:" + ERASER, "tool:" + FILL, "tool:" + PICKER, "tool:" + LIGHTEN, "tool:" + DARKEN, "tool:" + SMUDGE, "tool:" + EMISSION] },
    { id: "shapes", name: "Shapes", items: ["tool:" + LINE, "tool:" + RECT, "tool:" + ELLIPSE] },
    { id: "select", name: "Select", items: ["tool:" + SEL_RECT, "tool:" + SEL_ELLIPSE, "tool:" + SEL_LASSO, "tool:" + SEL_WAND, "tool:" + MOVE] },
    { id: "brushes", name: "Brushes", items: ["brush:" + SQUARE, "brush:vmrm.default:circle", "brush:vmrm.default:airbrush", "brush:vmrm.default:dither", "brush:vmrm.default:grass"] }
];

export const DEFAULT_PALETTE = [
    "#000000", "#3f3f3f", "#7f7f7f", "#bfbfbf", "#ffffff", "#6b4421", "#8b5a2b", "#b98654",
    "#5d9c3a", "#79c05a", "#2e6b2e", "#3b8fd9", "#1f4f8f", "#6fd3e8", "#d93b3b", "#8f1f1f",
    "#e0a030", "#f4d03f", "#c86ad9", "#7a3fa0", "#e88aa8", "#4a3020", "#9c9c9c", "#d9c39a"
].map(c => c + "ff");

export const DEFAULT_PALETTES: PaletteGroup[] = [
    { id: "basic", name: "Basic", colors: DEFAULT_PALETTE },
    { id: "grass", name: "Grass", colors: ["#2e6b2eff", "#3f7f30ff", "#5d9c3aff", "#79c05aff", "#9bd66fff", "#6b4421ff", "#8b5a2bff", "#b98654ff"] }
];

function validMask(m: unknown): m is BrushMask {
    const x = m as BrushMask;
    return !!x && Number.isInteger(x.w) && Number.isInteger(x.h) && x.w >= 1 && x.h >= 1 && x.w <= 64 && x.h <= 64
        && Array.isArray(x.data) && x.data.length === x.w * x.h && x.data.every(v => typeof v === "number" && v >= 0 && v <= 255);
}

export const SCRIPT_VARS = ["x", "y", "px", "py", "size", "r", "d", "rand"];
const scripts = new Map<string, ((input: BrushStampInput) => [number, number, number][]) | null>();

export const SCRIPT_LANGS: ScriptLang[] = ["molang", "js", "ts"];

export function scriptError(src: string, lang: ScriptLang = "molang") {
    if (!src.trim()) return "Empty";
    if (lang !== "molang") return src.length > 20000 ? "Too long" : jsError(src, lang);
    if (src.length > 2000) return "Too long";
    return check(src, SCRIPT_VARS);
}

export function scriptStamp(src: string, lang: ScriptLang = "molang") {
    if (lang !== "molang") return jsStamp(src, lang);
    const hit = scripts.get(src);
    if (hit !== undefined) return hit;
    let out: ((input: BrushStampInput) => [number, number, number][]) | null = null;
    if (!scriptError(src)) {
        const f = compile(parse(src));
        out = ({ size, x, y, random }) => {
            const r = (size - 1) / 2, off = Math.floor(r);
            const cells: [number, number, number][] = [];
            for (let j = 0; j < size; j++) for (let i = 0; i < size; i++) {
                const dx = i - off, dy = j - off;
                const v = f({ x: dx, y: dy, px: x + dx, py: y + dy, size, r, d: Math.hypot(i - r, j - r), rand: random() });
                if (v > 0 && isFinite(v)) cells.push([dx, dy, Math.min(1, v)]);
            }
            return cells;
        };
    }
    scripts.set(src, out);
    return out;
}

export function fromFile(f: BrushFile): Omit<BrushDef, "id"> & { script?: string } {
    const stamp = f.script ? scriptStamp(f.script, f.lang ?? "molang") ?? (() => []) : undefined;
    return { name: f.name, shape: f.shape, pattern: f.pattern, size: f.size, opacity: f.opacity, spacing: f.spacing, overlap: f.overlap, ...(f.script ? { script: f.script, stamp, ...(f.lang && f.lang !== "molang" ? { lang: f.lang } : {}) } : {}) };
}

export function parseBrushObject(j: any): BrushFile {
    if (j?.format !== "vmrm-brush" || j.version !== 1) throw new Error("Not a VMRM brush file.");
    if (typeof j.name !== "string" || !j.name.trim()) throw new Error("Brush name is missing.");
    if (j.shape !== "square" && j.shape !== "circle" && !validMask(j.shape)) throw new Error("Brush shape is invalid.");
    if (j.pattern !== undefined && !validMask(j.pattern)) throw new Error("Brush pattern is invalid.");
    if (j.lang !== undefined && !SCRIPT_LANGS.includes(j.lang)) throw new Error("Brush script language is invalid.");
    if (j.script !== undefined && (typeof j.script !== "string" || scriptError(j.script, j.lang ?? "molang"))) throw new Error("Brush script is invalid.");
    const num = (v: unknown, min: number, max: number) => typeof v === "number" ? Math.max(min, Math.min(max, Math.round(v))) : undefined;
    const f: BrushFile = {
        format: "vmrm-brush", version: 1, name: j.name.trim().slice(0, 64), shape: j.shape, pattern: j.pattern,
        size: num(j.size, 1, 64), opacity: num(j.opacity, 1, 100), spacing: num(j.spacing, 1, 300), overlap: typeof j.overlap === "boolean" ? j.overlap : undefined
    };
    if (j.script) f.script = j.script;
    if (j.script && j.lang && j.lang !== "molang") f.lang = j.lang;
    if (typeof j.group === "string" && j.group.trim()) f.group = j.group.trim().slice(0, 64);
    return f;
}

export function parseBrushFile(text: string): BrushFile {
    return parseBrushObject(JSON.parse(text));
}

export function parseBrushes(text: string): { name: string, brushes: BrushFile[] } {
    const j = JSON.parse(text);
    if (j?.format === "vmrm-brushpack") {
        if (j.version !== 1 || !Array.isArray(j.brushes)) throw new Error("Not a VMRM brush bundle.");
        return { name: typeof j.name === "string" ? j.name : "", brushes: j.brushes.slice(0, 1000).map(parseBrushObject) };
    }
    const b = parseBrushObject(j);
    return { name: b.name, brushes: [b] };
}

export function bundleJson(name: string, author: string, brushes: BrushFile[]) {
    const b: BrushBundle = { format: "vmrm-brushpack", version: 1, name, ...(author ? { author } : {}), brushes };
    return JSON.stringify(b, null, 2).replace(/\[\s*([\d,\s]+?)\s*\]/g, (_, nums: string) => "[" + nums.split(/[\s,]+/).filter(Boolean).join(", ") + "]") + "\n";
}

export async function readUserBrushes() {
    return (await api().storage.get<UserBrush[]>("userBrushes")) ?? [];
}

export type BrushGroup = { id: string, name: string, collapsed?: boolean };
export type BrushGroups = { groups: BrushGroup[], of: Record<string, string> };
export const GROUPS_KEY = "img.brushGroups";
export const NO_GROUPS: BrushGroups = { groups: [], of: {} };

async function groupInto(list: [string, string][], shared?: Shared) {
    if (!list.length) return;
    const cur = shared?.get<BrushGroups | null>(GROUPS_KEY) ?? await loadStored<BrushGroups>("brushGroups", NO_GROUPS);
    const groups = [...cur.groups], of = { ...cur.of };
    for (const [key, name] of list) {
        let g = groups.find(x => x.name === name);
        if (!g) {
            g = { id: crypto.randomUUID(), name: name.slice(0, 40) };
            groups.push(g);
        }
        if (!of[key] || !groups.some(x => x.id === of[key])) of[key] = g.id;
    }
    const next = { groups, of };
    shared?.set(GROUPS_KEY, next);
    saveStored("brushGroups", next);
    await api().storage.set("brushGroups", next);
}

export async function addUserBrushes(files: BrushFile[], shared?: Shared) {
    const user = shared?.get<UserBrush[] | null>(K.userBrushes) ?? await readUserBrushes();
    const key = (f: object) => JSON.stringify(Object.entries(f).filter(([k, v]) => k !== "id" && k !== "group" && v !== undefined).sort(([a], [b]) => a.localeCompare(b)));
    const have = new Map(user.map(u => [key(u), u.id]));
    const fresh: UserBrush[] = [];
    const keys: string[] = [];
    const grouped: [string, string][] = [];
    for (const f of files) {
        const { group, ...plain } = f;
        const k = key(plain);
        let id = have.get(k);
        if (!id) {
            id = crypto.randomUUID();
            have.set(k, id);
            fresh.push({ ...plain, id });
        }
        keys.push("user:" + id);
        if (group) grouped.push(["user:" + id, group]);
    }
    if (fresh.length) {
        const next = [...user, ...fresh];
        shared?.set(K.userBrushes, next);
        saveStored("userBrushes", next);
        await api().storage.set("userBrushes", next);
    }
    await groupInto(grouped, shared);
    return { added: fresh.length, keys };
}

export function toBrushFile(b: BrushInfo): BrushFile | null {
    if ((b.stamp && !b.script) || !b.shape) return null;
    const f: BrushFile = { format: "vmrm-brush", version: 1, name: b.name, shape: b.shape };
    if (b.script) f.script = b.script;
    if (b.script && b.lang) f.lang = b.lang;
    if (b.pattern) f.pattern = b.pattern;
    if (b.size !== undefined) f.size = b.size;
    if (b.opacity !== undefined) f.opacity = b.opacity;
    if (b.spacing !== undefined) f.spacing = b.spacing;
    if (b.overlap !== undefined) f.overlap = b.overlap;
    return f;
}

export function brushJson(f: BrushFile) {
    return JSON.stringify(f, null, 2).replace(/\[\s*([\d,\s]+?)\s*\]/g, (_, nums: string) => "[" + nums.split(/[\s,]+/).filter(Boolean).join(", ") + "]") + "\n";
}

export function toolIcon(tool: string) {
    if (BUILTIN_TOOLS[tool]) return BUILTIN_TOOLS[tool].icon;
    return api().pixelTools().find(t => t.key === tool)?.icon ?? svgs.brush;
}

export function toolName(tool: string) {
    if (BUILTIN_TOOLS[tool]) return BUILTIN_TOOLS[tool].name;
    return api().pixelTools().find(t => t.key === tool)?.name ?? tool;
}

export function toolKeys() {
    return [...api().pixelTools().map(t => t.key), FILL, PICKER, ...SHAPE_TOOLS, ...SELECT_TOOLS];
}

export function pixelTool(tool: string) {
    return api().pixelTools().find(t => t.key === tool) ?? api().pixelTools().find(t => t.key === PEN)!;
}

export function footprint(size: number, shape: "square" | "circle") {
    const out: [number, number][] = [];
    const off = Math.floor((size - 1) / 2);
    const c = (size - 1) / 2, r2 = (size / 2) ** 2 - .5;
    for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) {
        if (shape === "circle" && size > 2 && (x - c) ** 2 + (y - c) ** 2 > r2) continue;
        out.push([x - off, y - off]);
    }
    return out;
}

function scaled(mask: BrushMask, size: number): [number, number, number][] {
    const k = size / Math.max(mask.w, mask.h);
    const w = Math.max(1, Math.round(mask.w * k)), h = Math.max(1, Math.round(mask.h * k));
    const ox = Math.floor((w - 1) / 2), oy = Math.floor((h - 1) / 2);
    const out: [number, number, number][] = [];
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
        const v = mask.data[Math.min(mask.h - 1, Math.floor(y / k)) * mask.w + Math.min(mask.w - 1, Math.floor(x / k))];
        if (v > 0) out.push([x - ox, y - oy, v / 255]);
    }
    return out;
}

export function maskSize(b: BrushDef) {
    return b.shape && typeof b.shape === "object" ? Math.max(b.shape.w, b.shape.h) : 1;
}

export function stampCells(b: BrushDef, size: number, x: number, y: number, random: () => number): [number, number, number][] {
    let cells: [number, number, number][];
    if (b.stamp) {
        try {
            cells = b.stamp({ size, x, y, random }).filter(c => Array.isArray(c) && c.length >= 2).map(([dx, dy, s]) => [Math.round(dx), Math.round(dy), s ?? 1]);
        } catch {
            cells = [];
        }
    } else if (b.shape && typeof b.shape === "object") {
        cells = scaled(b.shape, size);
    } else {
        cells = footprint(size, b.shape === "circle" ? "circle" : "square").map(([dx, dy]) => [dx, dy, 1]);
    }
    return cells.map(([dx, dy, s]) => [dx, dy, Math.max(0, Math.min(1, s * patternAt(b, x + dx, y + dy)))]);
}

export function spacingStep(b: BrushDef, size: number) {
    return b.spacing ? Math.max(1, Math.round(size * b.spacing / 100)) : 1;
}

export function patternAt(b: BrushDef, x: number, y: number) {
    const p = b.pattern;
    if (!p) return 1;
    const px = ((x % p.w) + p.w) % p.w, py = ((y % p.h) + p.h) % p.h;
    return p.data[py * p.w + px] / 255;
}

export function outlineCells(b: BrushDef, size: number): [number, number][] {
    if (b.stamp) return footprint(Math.max(2, size), "circle");
    if (b.shape && typeof b.shape === "object") return scaled(b.shape, size).map(([x, y]) => [x, y]);
    return footprint(size, b.shape === "circle" ? "circle" : "square");
}

export function useStored<T>(shared: Shared, sharedKey: string, storageKey: string, fallback: T, migrate?: () => Promise<T | undefined>): [T, (next: T) => void, boolean] {
    const [value, setValue] = shared.use<T | null>(sharedKey, null);
    useEffect(() => {
        if (value !== null) return;
        loadStored(storageKey, fallback, migrate).then(v => {
            if (shared.get(sharedKey) == null) setValue(v);
        });
    }, []);
    const set = useCallback((next: T) => {
        setValue(next);
        saveStored(storageKey, next);
    }, []);
    return [value ?? fallback, set, value !== null];
}

export function allBrushes(user: UserBrush[]): BrushInfo[] {
    return [
        ...api().brushes(),
        ...user.map(u => ({ id: u.id, key: "user:" + u.id, user: true, ...fromFile(u) }))
    ];
}

export function settingFor(b: BrushDef, settings: Record<string, BrushSetting>, key: string): BrushSetting {
    const s = settings[key];
    return {
        size: s?.size ?? b.size ?? maskSize(b),
        opacity: s?.opacity ?? b.opacity ?? 100,
        overlap: s?.overlap ?? b.overlap ?? false
    };
}

export function useBrushes(shared: Shared) {
    const [user, setUser, ready] = useStored<UserBrush[]>(shared, K.userBrushes, "userBrushes", []);
    const [settings, setSettings] = useStored<Record<string, BrushSetting>>(shared, K.brushSettings, "brushSettings", {});
    const [brushKey, setBrushKey] = shared.use<string>(K.brush, SQUARE);
    const [tool, setTool] = shared.use<string>(K.tool, PEN);
    const brushes = allBrushes(user);
    const brush = brushes.find(b => b.key === brushKey) ?? brushes[0];
    const setting = settingFor(brush, settings, brush.key);
    const updateSetting = (patch: Partial<BrushSetting>) => setSettings({ ...settings, [brush.key]: { ...setting, ...patch } });
    return { brushes, brush, setting, setBrushKey, updateSetting, tool, setTool, user, setUser, settings, setSettings, ready };
}

export function singleCell(b: BrushDef, size: number) {
    return !b.stamp && outlineCells(b, size).length === 1;
}

export function usePaintOptions(shared: Shared) {
    const [perfect, setPerfect] = useStored<boolean>(shared, K.perfect, "pixelPerfect", false);
    const [filled, setFilled] = useStored<boolean>(shared, K.shapeFill, "shapeFill", false);
    return { perfect, setPerfect, filled, setFilled };
}

export function useRadialPages(shared: Shared) {
    return useStored<RadialPageDef[]>(shared, K.radialPages, "radialPages", DEFAULT_RADIAL);
}

export function usePalettes(shared: Shared) {
    return useStored<PaletteGroup[]>(shared, K.palettes, "palettes", DEFAULT_PALETTES, async () => {
        const old = await api().storage.get<string[]>("palette");
        if (!old?.length) return undefined;
        return [{ id: "basic", name: "Basic", colors: old.map(c => c.length === 7 ? c + "ff" : c) }, ...DEFAULT_PALETTES.slice(1)];
    });
}

export function maskPreview(cells: [number, number][] | [number, number, number][], box?: { x: number, y: number, w: number, h: number }) {
    const shown = (cells as [number, number, number?][]).filter(c => (c[2] ?? 1) > 0);
    if (!shown.length) return "";
    const xs = shown.map(c => c[0]), ys = shown.map(c => c[1]);
    const x0 = box ? Math.min(box.x, ...xs) : Math.min(...xs), y0 = box ? Math.min(box.y, ...ys) : Math.min(...ys);
    const w = Math.max(box ? box.x + box.w : 0, ...xs.map(x => x + 1)) - x0, h = Math.max(box ? box.y + box.h : 0, ...ys.map(y => y + 1)) - y0;
    const n = Math.max(w, h);
    const ox = (n - w) / 2, oy = (n - h) / 2;
    const levels = new Map<number, string[]>();
    for (const c of shown) {
        const q = Math.max(1, Math.round((c[2] ?? 1) * 20));
        const list = levels.get(q) ?? [];
        list.push(`M${c[0] - x0 + ox} ${c[1] - y0 + oy}h1v1h-1z`);
        levels.set(q, list);
    }
    const paths = [...levels].map(([q, d]) => `<path d="${d.join("")}"${q < 20 ? ` fill-opacity="${(q / 20).toFixed(2)}"` : ""}/>`).join("");
    return `<svg viewBox="0 0 ${n} ${n}" xmlns="http://www.w3.org/2000/svg" shape-rendering="crispEdges">${paths}</svg>`;
}

function previewSize(b: BrushInfo) {
    if (b.shape && typeof b.shape === "object") return maskSize(b);
    const p = b.pattern ? Math.max(b.pattern.w, b.pattern.h) * 2 : 0;
    const base = b.stamp ? Math.max(b.size ?? 0, 12) : b.shape === "circle" ? 7 : 5;
    return Math.max(3, Math.min(16, Math.max(base, p)));
}

export function brushPreview(b: BrushInfo) {
    const size = previewSize(b);
    let seed = 7;
    const random = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
    const off = Math.floor((size - 1) / 2);
    return maskPreview(stampCells(b, size, 0, 0, random), b.stamp ? { x: -off, y: -off, w: size, h: size } : undefined);
}

export function brushTitle(b: BrushInfo, s: BrushSetting) {
    return `${b.name} (${s.size}px · ${s.opacity}%)`;
}
