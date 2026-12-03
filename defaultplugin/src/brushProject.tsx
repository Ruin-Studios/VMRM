import { useEffect, useMemo, useRef, useState } from "react";
import type { BrushFile, BrushMask, DocumentProps, ProjectType, TreeActions, TreeMenuItem, TreeNode, WorkspaceContext } from "vmrm-sdk";
import { addUserBrushes, brushPreview, bundleJson, ERASER, fromFile, parseBrushes, PEN, scriptError, SMUDGE, stampCells, type BrushInfo } from "./brushes";
import { Icon, IconButton, SvgIcon, svgs, type IconName } from "./icons";
import { useContextMenu, type MenuEntry } from "./contextMenu";
import { compositeRegion, DEFAULT_ANIM, hexToValue, newLayer, toImageData, type Region, type Texture } from "./layers";
import { line, startStroke, strokeCells, type Stroke } from "./paint";
import { KeyActions } from "./actions";
import { toolKeyId } from "./keymap";
import { api } from "./runtime";
import { JS_TEMPLATES, useJsReady, type ScriptLang } from "./jsBrush";

export type BrushEntry = { id: string, path: string, file: BrushFile, stash?: BrushMask };
export type BrushPackData = { kind: "brushpack", name: string, author: string, brushes: BrushEntry[], folders?: string[] };
type Ctx = WorkspaceContext<BrushPackData>;

const SETTINGS = "bundle";
const NEW = "new-brush";
const DIR = "bdir:";
const PREVIEW_FILL = "#cfd8dc";
const PATH_PART = /^[^\\/:*?"<>|]+$/;

const join = (dir: string, name: string) => dir ? dir + "/" + name : name;
const baseOf = (path: string) => path.split("/").pop()!;
const dirOf = (path: string) => { const i = path.lastIndexOf("/"); return i < 0 ? "" : path.slice(0, i); };

function uniquePath(data: BrushPackData, path: string, skip?: string) {
    let p = path;
    for (let n = 2; data.brushes.some(b => b.id !== skip && b.path === p); n++) p = path + "_" + n;
    return p;
}

export function filePreview(f: BrushFile) {
    return brushPreview({ ...fromFile(f), id: "", key: "" }).replace("<svg ", `<svg fill="${PREVIEW_FILL}" `);
}

type Param = { key: string, label: string, min: number, max: number, step: number, value: number };
type Template = { id: string, name: string, icon: IconName, params: Param[], make: (p: Record<string, number>) => string };

const IN = "v.d <= v.r + 0.5";

export const TEMPLATES: Template[] = [
    { id: "soft", name: "Soft", icon: "spray", params: [{ key: "h", label: "Hardness", min: 0, max: 1, step: .05, value: .5 }],
        make: p => `${IN} ? math.clamp((v.r + 0.5 - v.d) / math.max((v.r + 0.5) * ${(1 - p.h).toFixed(2)}, 0.5), 0, 1) : 0` },
    { id: "scatter", name: "Scatter", icon: "dice", params: [{ key: "p", label: "Density", min: .05, max: 1, step: .05, value: .3 }],
        make: p => `${IN} && v.rand < ${p.p}` },
    { id: "ring", name: "Ring", icon: "selEllipse", params: [{ key: "t", label: "Width", min: 1, max: 8, step: 1, value: 1 }],
        make: p => `${IN} && v.d > v.r + 0.5 - ${p.t}` },
    { id: "dither", name: "Dither", icon: "chessBoard", params: [{ key: "s", label: "Step", min: 2, max: 6, step: 1, value: 2 }],
        make: p => `${IN} && math.mod(math.abs(v.px + v.py), ${p.s}) == 0` },
    { id: "stripes", name: "Stripes", icon: "stairs", params: [{ key: "s", label: "Spacing", min: 2, max: 8, step: 1, value: 2 }, { key: "a", label: "Angle", min: 0, max: 2, step: 1, value: 0 }],
        make: p => `${IN} && math.mod(math.abs(${["v.py", "v.px", "v.px + v.py"][p.a]}), ${p.s}) == 0` },
    { id: "noise", name: "Noise", icon: "wave", params: [{ key: "f", label: "Falloff", min: 0, max: 1, step: .05, value: .6 }],
        make: p => `${IN} ? v.rand * (1 - ${p.f} * v.d / (v.r + 1)) : 0` }
];

function paramsOf(t: Template) {
    return Object.fromEntries(t.params.map(p => [p.key, p.value]));
}

function StampView({ file, size, seed, box = 120, bare }: { file: BrushFile, size: number, seed: number, box?: number, bare?: boolean }) {
    const canvas = useRef<HTMLCanvasElement>(null);
    const n = Math.max(size, typeof file.shape === "object" && !file.script ? Math.max(file.shape.w, file.shape.h) : size);
    const scale = Math.max(1, Math.min(24, Math.floor(box / n)));
    useEffect(() => {
        const c = canvas.current;
        if (!c) return;
        const g = c.getContext("2d")!;
        g.clearRect(0, 0, c.width, c.height);
        let s = seed;
        const random = () => (s = (s * 16807) % 2147483647) / 2147483647;
        const off = Math.floor((n - 1) / 2);
        const cells = stampCells({ id: "", ...fromFile(file) }, size, 0, 0, random);
        for (const [x, y, a] of cells) {
            g.fillStyle = `rgba(207,216,220,${a})`;
            g.fillRect((x + off) * scale, (y + off) * scale, scale, scale);
        }
    }, [file, size, seed, n, scale]);
    return <canvas ref={canvas} width={n * scale} height={n * scale} data-stamp-preview
        style={{ imageRendering: "pixelated", ...(bare ? {} : { outline: "1px solid var(--primaryBorder)", backgroundColor: "var(--subSubBackground)" }) }} />;
}

const PAD_W = 160, PAD_H = 100;
type PadTool = "pen" | "eraser" | "smudge";
const PAD_TOOLS: { id: PadTool, key: string, icon: IconName, title: string }[] = [
    { id: "pen", key: PEN, icon: "pen", title: "Pen" },
    { id: "eraser", key: ERASER, icon: "eraser", title: "Eraser" },
    { id: "smudge", key: SMUDGE, icon: "smudge", title: "Smudge" }
];
const CHECKER = "repeating-conic-gradient(var(--subBackground) 0 25%, var(--subSubBackground) 0 50%) 0 0 / 16px 16px";

function blankPad(): Texture {
    const layer = newLayer(PAD_W, PAD_H, "Pad");
    return { id: "brush-pad", path: "pad", w: PAD_W, h: PAD_H, layers: [layer], active: layer.id, frames: [{ id: "pad", layers: [layer], active: layer.id }], frame: 0, anim: { ...DEFAULT_ANIM } };
}

function Playground({ file, tool, color, clear, onSize, onOpacity }: {
    file: BrushFile, tool: PadTool, color: string, clear: number,
    onSize: (delta: number) => void, onOpacity: (delta: number) => void
}) {
    const box = useRef<HTMLDivElement>(null);
    const canvas = useRef<HTMLCanvasElement>(null);
    const tex = useRef<Texture>(blankPad());
    const stroke = useRef<Stroke | null>(null);
    const last = useRef<[number, number] | null>(null);
    const [scale, setScale] = useState(4);
    const brush = useMemo(() => ({ id: "pad", key: "pad", ...fromFile(file) }) as BrushInfo, [file]);
    const wheel = useRef({ onSize, onOpacity });
    wheel.current = { onSize, onOpacity };

    function paint(layers: Texture["layers"], r: Region) {
        const g = canvas.current?.getContext("2d");
        if (!g) return;
        g.putImageData(toImageData(compositeRegion(layers, PAD_W, r), r.w, r.h), r.x, r.y);
    }

    useEffect(() => {
        tex.current = blankPad();
        paint(tex.current.layers, { x: 0, y: 0, w: PAD_W, h: PAD_H });
    }, [clear]);

    useEffect(() => {
        const el = box.current;
        if (!el) return;
        const fit = () => setScale(Math.max(1, Math.floor(Math.min(el.clientWidth / PAD_W, el.clientHeight / PAD_H))));
        fit();
        const ro = new ResizeObserver(fit);
        ro.observe(el);
        const onWheel = (e: WheelEvent) => {
            if (!e.shiftKey && !e.ctrlKey) return;
            e.preventDefault();
            const d = e.deltaY < 0 ? 1 : -1;
            if (e.ctrlKey) wheel.current.onOpacity(d * 5);
            else wheel.current.onSize(d);
        };
        el.addEventListener("wheel", onWheel, { passive: false });
        return () => { ro.disconnect(); el.removeEventListener("wheel", onWheel); };
    }, []);

    function cellOf(e: React.PointerEvent): [number, number] {
        const r = canvas.current!.getBoundingClientRect();
        return [Math.floor((e.clientX - r.left) / r.width * PAD_W), Math.floor((e.clientY - r.top) / r.height * PAD_H)];
    }

    function down(e: React.PointerEvent) {
        if (e.button !== 0) return;
        e.currentTarget.setPointerCapture(e.pointerId);
        const layer = tex.current.layers[0];
        const key = PAD_TOOLS.find(t => t.id === tool)!.key;
        const setting = { size: file.size ?? 7, opacity: file.opacity ?? 100, overlap: !!file.overlap };
        const st = startStroke({ brush, setting, tool: key, color: hexToValue(color), mask: false, layerId: layer.id, sel: null }, tex.current, layer);
        stroke.current = st;
        const c = cellOf(e);
        last.current = c;
        const r = strokeCells(st, [c], false);
        if (r) paint(st.layers, r);
    }

    function move(e: React.PointerEvent) {
        const st = stroke.current, prev = last.current;
        if (!st || !prev) return;
        const c = cellOf(e);
        if (c[0] === prev[0] && c[1] === prev[1]) return;
        const r = strokeCells(st, line(prev[0], prev[1], c[0], c[1]), true);
        if (r) paint(st.layers, r);
        last.current = c;
    }

    function up() {
        const st = stroke.current;
        if (!st) return;
        tex.current = { ...tex.current, layers: st.layers };
        stroke.current = null;
        last.current = null;
    }

    return (
        <div ref={box} style={{ flex: 1, minWidth: 0, minHeight: 0, display: "flex", alignItems: "center", justifyContent: "center" }}>
            <canvas ref={canvas} width={PAD_W} height={PAD_H} data-test-pad
                onPointerDown={down} onPointerMove={move} onPointerUp={up} onPointerCancel={up} onContextMenu={e => e.preventDefault()}
                style={{ width: PAD_W * scale, height: PAD_H * scale, imageRendering: "pixelated", background: CHECKER, outline: "1px solid var(--primaryBorder)", cursor: "crosshair", touchAction: "none" }} />
        </div>
    );
}

const row: React.CSSProperties = { display: "flex", alignItems: "center", gap: 10, minHeight: 32, padding: "0 14px", borderBottom: "1px solid var(--subBorder)" };
const label: React.CSSProperties = { width: 64, flexShrink: 0, color: "var(--darkText)", fontSize: 12 };
const bar: React.CSSProperties = { display: "flex", alignItems: "center", gap: 8, height: 36, padding: "0 6px 0 14px", borderBottom: "1px solid var(--primaryBorder)", flexShrink: 0 };

function Field({ name, children }: { name: string, children: React.ReactNode }) {
    return <div style={row}><span style={label}>{name}</span>{children}</div>;
}

function NumberRange({ value, min, max, step = 1, onChange, data }: { value: number, min: number, max: number, step?: number, onChange: (v: number) => void, data?: string }) {
    return (
        <div style={{ display: "flex", alignItems: "center", gap: 8, flex: 1, maxWidth: 260 }}>
            <input type="range" min={min} max={max} step={step} value={value} data-field={data} onChange={e => onChange(+e.target.value)} onPointerUp={e => e.currentTarget.blur()} style={{ flex: 1, minWidth: 0 }} />
            <span className="small" style={{ width: 30, textAlign: "right" }}>{value}</span>
        </div>
    );
}

function Segment({ items, value, onChange }: { items: { id: string, icon: IconName, title: string, data?: string }[], value: string, onChange: (id: string) => void }) {
    return (
        <div style={{ display: "flex", border: "1px solid var(--primaryBorder)", flexShrink: 0 }}>
            {items.map(it => {
                const on = it.id === value;
                return (
                    <div key={it.id} title={it.title} data-action={it.data} onClick={() => onChange(it.id)}
                        style={{ display: "flex", alignItems: "center", gap: 6, height: 24, padding: "0 10px", cursor: "pointer", backgroundColor: on ? "var(--chosenWindowButtonBackground)" : "transparent" }}>
                        <Icon name={it.icon} size={11} color={on ? "var(--stressText)" : "var(--darkText)"} />
                        <span className="small" style={{ color: on ? "var(--stressText)" : "var(--subText)" }}>{it.title}</span>
                    </div>
                );
            })}
        </div>
    );
}

function mergeMask(stash: BrushMask | undefined, cur: BrushMask): BrushMask {
    if (!stash) return cur;
    const w = Math.max(stash.w, cur.w), h = Math.max(stash.h, cur.h);
    const data = new Array(w * h).fill(0);
    for (let y = 0; y < stash.h; y++) for (let x = 0; x < stash.w; x++) data[y * w + x] = stash.data[y * stash.w + x];
    for (let y = 0; y < cur.h; y++) for (let x = 0; x < cur.w; x++) data[y * w + x] = cur.data[y * cur.w + x];
    return { w, h, data };
}

function cropMask(base: BrushMask, w: number, h: number): BrushMask {
    const data = new Array(w * h).fill(0);
    for (let y = 0; y < Math.min(h, base.h); y++) for (let x = 0; x < Math.min(w, base.w); x++) data[y * w + x] = base.data[y * base.w + x];
    return { w, h, data };
}

const MASK_MAX = 64;

function cornerDrag(e: React.PointerEvent, step: number, onMove: (dx: number, dy: number) => void) {
    e.preventDefault();
    e.stopPropagation();
    const sx = e.clientX, sy = e.clientY;
    const move = (m: PointerEvent) => onMove(Math.round((m.clientX - sx) / step), Math.round((m.clientY - sy) / step));
    const up = () => {
        window.removeEventListener("pointermove", move);
        window.removeEventListener("pointerup", up);
        document.body.style.cursor = "";
    };
    document.body.style.cursor = "nwse-resize";
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", up);
}

function Corner({ onDown, data }: { onDown: (e: React.PointerEvent) => void, data: string }) {
    return <div data-corner={data} title="Resize" onPointerDown={onDown}
        style={{ position: "absolute", right: -7, bottom: -7, width: 12, height: 12, cursor: "nwse-resize", backgroundColor: "var(--stressText)", outline: "2px solid var(--subBackground)" }} />;
}

function MaskEditor({ mask, onChange, onResize }: {
    mask: BrushMask,
    onChange: (fn: (m: BrushMask) => BrushMask, group?: string) => void,
    onResize: (w: number, h: number, group: string) => void
}) {
    const [alpha, setAlpha] = useState(255);
    const painting = useRef<number | null>(null);
    const stroke = useRef("");
    const cell = Math.max(8, Math.min(26, Math.floor(280 / Math.max(mask.w, mask.h))));

    function set(i: number, v: number) {
        if (mask.data[i] === v) return;
        onChange(m => {
            if (m.data[i] === v) return m;
            const data = m.data.slice();
            data[i] = v;
            return { ...m, data };
        }, stroke.current);
    }

    const clamp = (n: number) => Math.max(1, Math.min(MASK_MAX, n || 1));
    const resize = (w: number, h: number, group = "resize") => onResize(clamp(w), clamp(h), group);

    return (
        <div style={{ borderBottom: "1px solid var(--subBorder)" }}>
            <div style={{ ...row, gap: 6 }}>
                <Icon name="grid" size={11} color="var(--darkText)" />
                <input className="textInput" type="number" min={1} max={MASK_MAX} value={mask.w} data-field="mask-w" title="Width" style={{ width: 44, height: 22 }} onChange={e => resize(+e.target.value, mask.h)} />
                <span className="dim small">×</span>
                <input className="textInput" type="number" min={1} max={MASK_MAX} value={mask.h} data-field="mask-h" title="Height" style={{ width: 44, height: 22 }} onChange={e => resize(mask.w, +e.target.value)} />
                <span style={{ flex: 1 }} />
                <IconButton name="trash" title="Clear" data="mask-clear" onClick={() => onChange(m => ({ ...m, data: new Array(m.w * m.h).fill(0) }))} />
            </div>
            <div style={{ ...row, gap: 6 }}>
                <Icon name="droplet" size={11} color="var(--darkText)" />
                <input type="range" min={1} max={255} value={alpha} data-field="mask-alpha" title="Alpha" onChange={e => setAlpha(+e.target.value)} onPointerUp={e => e.currentTarget.blur()} style={{ flex: 1, minWidth: 0 }} />
                <span className="small" style={{ width: 26, textAlign: "right" }}>{alpha}</span>
            </div>
            <div style={{ padding: "16px 20px 22px", display: "flex", justifyContent: "flex-start", overflow: "auto" }}>
                <div style={{ position: "relative", width: "fit-content" }}>
                    <div data-mask-grid onContextMenu={e => e.preventDefault()} onPointerUp={() => { painting.current = null; }} onPointerLeave={() => { painting.current = null; }}
                        style={{ display: "grid", gridTemplateColumns: `repeat(${mask.w}, ${cell}px)`, gap: 1, width: "fit-content", backgroundColor: "var(--subBorder)", padding: 1, userSelect: "none" }}>
                        {mask.data.map((v, i) => (
                            <div key={i} data-cell={i}
                                onPointerDown={e => { stroke.current = "stroke:" + crypto.randomUUID(); painting.current = e.button === 2 ? 0 : alpha; set(i, painting.current); }}
                                onPointerEnter={() => painting.current !== null && set(i, painting.current)}
                                style={{ width: cell, height: cell, backgroundColor: v ? `rgba(207,216,220,${v / 255})` : "var(--subSubBackground)", cursor: "crosshair" }} />
                        ))}
                    </div>
                    <Corner data="mask" onDown={e => {
                        const w0 = mask.w, h0 = mask.h, group = "corner:" + crypto.randomUUID();
                        cornerDrag(e, cell + 1, (dx, dy) => resize(w0 + dx, h0 + dy, group));
                    }} />
                </div>
            </div>
        </div>
    );
}

function templateFile(t: Template, p: Record<string, number>): BrushFile {
    return { format: "vmrm-brush", version: 1, name: t.name, shape: "square", script: t.make(p), size: 7, opacity: 100, overlap: false };
}

function Wizard({ onUse, onFile }: { onUse: (script: string, name: string) => void, onFile?: (f: BrushFile) => void }) {
    const [tid, setTid] = useState(TEMPLATES[0].id);
    const t = TEMPLATES.find(x => x.id === tid) ?? TEMPLATES[0];
    const [values, setValues] = useState<Record<string, Record<string, number>>>({});
    const p = values[t.id] ?? paramsOf(t);
    const file = useMemo(() => templateFile(t, p), [t, p]);
    useEffect(() => { onFile?.(file); }, [file.script]);
    return (
        <div data-wizard>
            <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fill, 76px)", gap: 6, padding: 14, borderBottom: "1px solid var(--subBorder)" }}>
                {TEMPLATES.map(x => {
                    const on = x.id === t.id;
                    return (
                        <div key={x.id} data-template={x.id} title={x.name} onClick={() => setTid(x.id)}
                            style={{
                                display: "flex", flexDirection: "column", alignItems: "center", gap: 4, padding: "8px 0 6px", cursor: "pointer",
                                backgroundColor: on ? "var(--chosenWindowButtonBackground)" : "var(--subSubBackground)",
                                outline: on ? "1px solid var(--chosenWindowButtonBackground)" : "1px solid var(--subBorder)"
                            }}>
                            <StampView file={templateFile(x, values[x.id] ?? paramsOf(x))} size={7} seed={7} box={42} bare />
                            <span className="small" style={{ color: on ? "var(--stressText)" : "var(--subText)" }}>{x.name}</span>
                        </div>
                    );
                })}
            </div>
            {t.params.map(q => (
                <Field key={q.key} name={q.label}>
                    <NumberRange value={p[q.key]} min={q.min} max={q.max} step={q.step} data={"param-" + q.key}
                        onChange={v => setValues({ ...values, [t.id]: { ...p, [q.key]: v } })} />
                </Field>
            ))}
            <div style={{ ...row, gap: 8 }}>
                <Icon name="code" size={11} color="var(--darkText)" />
                <code className="small dim" style={{ flex: 1, minWidth: 0, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }} title={file.script}>{file.script}</code>
                <IconButton name="check" title="Use" data="wizard-use" onClick={() => onUse(file.script!, t.name)} />
            </div>
        </div>
    );
}

type Snap = { file: BrushFile, stash?: BrushMask };
type History = { undo: Snap[], redo: Snap[], group?: string, at: number };
const histories = new Map<string, History>();
const MERGE_MS = 1200;

function historyOf(id: string) {
    let h = histories.get(id);
    if (!h) histories.set(id, h = { undo: [], redo: [], at: 0 });
    return h;
}

function updateEntry(ctx: Ctx, id: string, fn: (e: BrushEntry) => BrushEntry, group?: string) {
    const cur = ctx.data.brushes.find(b => b.id === id);
    if (!cur) return;
    const h = historyOf(id);
    const now = Date.now();
    if (!group || group !== h.group || now - h.at > MERGE_MS) {
        h.undo.push({ file: cur.file, stash: cur.stash });
        if (h.undo.length > 200) h.undo.shift();
    }
    h.redo = [];
    h.group = group;
    h.at = now;
    ctx.setData(d => ({ ...d, brushes: d.brushes.map(b => b.id === id ? fn(b) : b) }));
}

function canStep(ctx: Ctx, redo: boolean) {
    const id = ctx.activeDoc;
    if (!id || !ctx.data.brushes.some(b => b.id === id)) return false;
    const h = histories.get(id);
    return !!h && (redo ? h.redo : h.undo).length > 0;
}

function step(ctx: Ctx, redo: boolean) {
    const id = ctx.activeDoc;
    const cur = ctx.data.brushes.find(b => b.id === id);
    const h = id ? histories.get(id) : undefined;
    if (!cur || !h) return;
    const snap = (redo ? h.redo : h.undo).pop();
    if (!snap) return;
    (redo ? h.undo : h.redo).push({ file: cur.file, stash: cur.stash });
    h.group = undefined;
    ctx.setData(d => ({ ...d, brushes: d.brushes.map(b => b.id === cur.id ? { ...b, file: snap.file, stash: snap.stash } : b) }));
}

const SIDE = 320;
const clampTo = (v: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, Math.round(v)));

function typingIn(e: KeyboardEvent) {
    const t = e.target as HTMLElement | null;
    return !!t && (t.tagName === "TEXTAREA" || t.isContentEditable || (t.tagName === "INPUT" && !["range", "checkbox", "color", "button"].includes((t as HTMLInputElement).type)));
}

function BrushDoc({ ctx, entry }: { ctx: Ctx, entry: BrushEntry }) {
    const f = entry.file;
    const script = f.script !== undefined;
    const [wizard, setWizard] = useState(false);
    const [draft, setDraft] = useState(f.script ?? "");
    const [tool, setTool] = useState<PadTool>("pen");
    const [color, setColor] = useState("#cfd8dc");
    const [clear, setClear] = useState(0);
    const [seed, setSeed] = useState(7);
    const lang: ScriptLang = f.lang ?? "molang";
    useJsReady();
    useEffect(() => setDraft(f.script ?? ""), [entry.id, f.script]);
    const error = script ? scriptError(draft, lang) : null;
    const mask: BrushMask = typeof f.shape === "object" ? f.shape : { w: 5, h: 5, data: new Array(25).fill(0) };
    const set = (fn: (f: BrushFile) => BrushFile, group?: string) => updateEntry(ctx, entry.id, e => ({ ...e, file: fn(e.file) }), group);
    const size = f.size ?? 7;
    const opacity = f.opacity ?? 100;
    const setSize = (v: number) => set(x => ({ ...x, size: clampTo(v, 1, 64) }), "size");
    const setOpacity = (v: number) => set(x => ({ ...x, opacity: clampTo(v, 1, 100) }), "opacity");

    useEffect(() => {
        const key = (e: KeyboardEvent) => {
            if (typingIn(e) || e.repeat) return;
            const hit = PAD_TOOLS.find(t => api().keys.matches(toolKeyId("texture", t.key), e));
            if (!hit) return;
            e.preventDefault();
            setTool(hit.id);
        };
        window.addEventListener("keydown", key);
        return () => window.removeEventListener("keydown", key);
    }, []);

    function mode(toScript: boolean) {
        if (toScript === script) return;
        if (toScript) {
            const src = TEMPLATES[0].make(paramsOf(TEMPLATES[0]));
            setDraft(src);
            set(x => ({ ...x, shape: "square", script: src }));
        } else {
            set(({ script: _, lang: __, ...x }) => ({ ...x, shape: mask }));
        }
    }

    function applyScript(src: string, to: ScriptLang = lang) {
        setDraft(src);
        if (!scriptError(src, to)) set(({ lang: _, ...x }) => ({ ...x, script: src, ...(to !== "molang" ? { lang: to } : {}) }), "script");
    }

    function setLang(to: ScriptLang) {
        if (to === lang) return;
        const keep = to !== "molang" && lang !== "molang";
        const src = keep ? draft : to === "molang" ? TEMPLATES[0].make(paramsOf(TEMPLATES[0])) : JS_TEMPLATES[to];
        setDraft(src);
        set(({ lang: _, ...x }) => ({ ...x, script: src, ...(to !== "molang" ? { lang: to } : {}) }));
    }

    function resizeMask(w: number, h: number, group: string) {
        updateEntry(ctx, entry.id, e => {
            const cur = typeof e.file.shape === "object" ? e.file.shape : mask;
            if (cur.w === w && cur.h === h) return e;
            const base = mergeMask(e.stash, cur);
            return { ...e, stash: base, file: { ...e.file, shape: cropMask(base, w, h) } };
        }, group);
    }

    const toolTitle = PAD_TOOLS.find(t => t.id === tool)!.title;
    const stampBox = SIDE - 80;

    return (
        <div style={{ height: "100%", display: "flex", flexDirection: "column" }} data-brush-doc={entry.id}>
            <KeyActions map={{
                "brushes.sizeUp": () => setSize(size + 1),
                "brushes.sizeDown": () => setSize(size - 1),
                "brushes.opacityUp": () => setOpacity(opacity + 10),
                "brushes.opacityDown": () => setOpacity(opacity - 10),
                "brushes.overlap": () => set(x => ({ ...x, overlap: !x.overlap }))
            }} />
            <div style={bar}>
                <Icon name="brush" size={12} color="var(--darkText)" />
                <input className="textInput" value={f.name} spellCheck={false} data-field="brush-name" title="Name" style={{ flex: 1, minWidth: 0, maxWidth: 320, height: 24 }}
                    onChange={e => set(x => ({ ...x, name: e.target.value.slice(0, 64) || x.name }), "name")} />
                <span style={{ flex: 1 }} />
                <Segment value={script ? "script" : "mask"} onChange={id => mode(id === "script")} items={[
                    { id: "mask", icon: "grid", title: "Mask", data: "kind-mask" },
                    { id: "script", icon: "code", title: "Script", data: "kind-script" }
                ]} />
            </div>
            <div style={{ flex: 1, minHeight: 0, display: "flex" }}>
                <div data-pad-tools style={{ width: 38, flexShrink: 0, borderRight: "1px solid var(--primaryBorder)", display: "flex", flexDirection: "column", alignItems: "center", gap: 2, padding: "6px 0", backgroundColor: "var(--subBackground)" }}>
                    {PAD_TOOLS.map(t => (
                        <IconButton key={t.id} name={t.icon} title={t.title} on={tool === t.id} data={"pad-" + t.id} onClick={() => setTool(t.id)} />
                    ))}
                    <label title="Color" style={{ width: 20, height: 20, marginTop: 8, outline: "1px solid var(--primaryBorder)", backgroundColor: color, cursor: "pointer", position: "relative" }}>
                        <input type="color" value={color} data-field="pad-color" onChange={e => setColor(e.target.value)} style={{ position: "absolute", inset: 0, opacity: 0, cursor: "pointer" }} />
                    </label>
                    <span style={{ flex: 1 }} />
                    <IconButton name="trash" title="Clear" data="pad-clear" onClick={() => setClear(c => c + 1)} />
                </div>
                <div style={{ flex: 1, minWidth: 0, display: "flex", flexDirection: "column", backgroundColor: "var(--subSubBackground)" }}>
                    <div style={{ flex: 1, minHeight: 0, display: "flex", padding: 16 }}>
                        <Playground file={f} tool={tool} color={color} clear={clear} onSize={d => setSize(size + d)} onOpacity={d => setOpacity(opacity + d)} />
                    </div>
                    <div className="small dim" data-pad-status style={{ height: 24, flexShrink: 0, display: "flex", alignItems: "center", gap: 6, padding: "0 10px", borderTop: "1px solid var(--primaryBorder)", backgroundColor: "var(--subBackground)" }}>
                        {toolTitle} · {size}px · {opacity}%{f.spacing ? ` · ${f.spacing}%` : ""}
                    </div>
                </div>
                <div data-brush-side style={{ width: SIDE, flexShrink: 0, borderLeft: "1px solid var(--primaryBorder)", overflow: "auto", backgroundColor: "var(--subBackground)" }}>
                    {script ? (
                        <div style={{ borderBottom: "1px solid var(--subBorder)" }}>
                            <div style={{ padding: "10px 14px 0", display: "flex", alignItems: "center", gap: 6 }}>
                                <div className="choice" data-script-lang title="Language">
                                    {([["molang", "Molang"], ["js", "JS"], ["ts", "TS"]] as const).map(([id, name]) => (
                                        <div key={id} className={"choiceItem" + (lang === id ? " chosen" : "")} data-lang={id} onClick={() => setLang(id)}
                                            style={{ height: 22, lineHeight: "22px", padding: "0 8px", fontSize: 12 }}>{name}</div>
                                    ))}
                                </div>
                                <span style={{ flex: 1 }} />
                                {lang === "molang" && <IconButton name="wand" title="Wizard" on={wizard} data="open-wizard" onClick={() => setWizard(!wizard)} />}
                            </div>
                            <div style={{ padding: "8px 14px 8px", display: "flex", alignItems: "flex-start", gap: 6 }}>
                                <textarea className={"textInput" + (error ? " invalid" : "")} spellCheck={false} value={draft} data-field="brush-script"
                                    onChange={e => applyScript(e.target.value)}
                                    onKeyDown={e => {
                                        if (e.key !== "Tab") return;
                                        e.preventDefault();
                                        const t = e.currentTarget, a = t.selectionStart, b = t.selectionEnd;
                                        const next = draft.slice(0, a) + "    " + draft.slice(b);
                                        applyScript(next);
                                        requestAnimationFrame(() => { t.selectionStart = t.selectionEnd = a + 4; });
                                    }}
                                    style={{ flex: 1, minHeight: lang === "molang" ? 80 : 220, resize: "vertical", fontFamily: "monospace", fontSize: 12, padding: 6, lineHeight: 1.5, whiteSpace: "pre", tabSize: 4 }} />
                            </div>
                            <div style={{ padding: "0 14px 10px" }}>
                                {error
                                    ? <span className="small" style={{ color: "var(--danger)" }} data-script-error>{error}</span>
                                    : <span className="small dim" style={{ fontFamily: "monospace" }}>{lang === "molang" ? "v.x v.y v.px v.py v.size v.r v.d v.rand · math.*" : "v.x v.y v.px v.py v.size v.r v.d v.rand v.seed · noise fbm hash clamp lerp smoothstep"}</span>}
                            </div>
                            {wizard && lang === "molang" && <div style={{ borderTop: "1px solid var(--subBorder)" }}><Wizard onUse={src => { applyScript(src, "molang"); setWizard(false); }} /></div>}
                            <div style={{ padding: "8px 14px 20px", display: "flex", justifyContent: "center", alignItems: "center", gap: 8 }}>
                                <div style={{ position: "relative" }}>
                                    <StampView file={f} size={size} seed={seed} box={stampBox} />
                                    <Corner data="size" onDown={e => { const s0 = size, group = "corner:" + crypto.randomUUID(); cornerDrag(e, 8, (dx, dy) => set(x => ({ ...x, size: clampTo(s0 + Math.max(dx, dy), 1, 64) }), group)); }} />
                                </div>
                                <IconButton name="dice" title="Shuffle" data="brush-seed" onClick={() => setSeed(s => s * 7 % 2147483647 + 1)} />
                            </div>
                        </div>
                    ) : (
                        <MaskEditor mask={mask} onResize={resizeMask} onChange={(fn, g) => set(x => ({ ...x, shape: fn(typeof x.shape === "object" ? x.shape : mask) }), g)} />
                    )}
                    <Field name="Size">
                        <NumberRange value={size} min={1} max={64} data="brush-size" onChange={setSize} />
                    </Field>
                    <Field name="Opacity">
                        <NumberRange value={opacity} min={1} max={100} data="brush-opacity" onChange={setOpacity} />
                    </Field>
                    <Field name="Spacing">
                        <NumberRange value={f.spacing ?? 0} min={0} max={300} step={5} data="brush-spacing" onChange={v => set(({ spacing: _, ...x }) => v > 0 ? { ...x, spacing: v } : x, "spacing")} />
                    </Field>
                    <Field name="Overlap">
                        <div className={"switch" + (f.overlap ? " on" : "")} role="switch" aria-checked={!!f.overlap} data-field="brush-overlap" onClick={() => set(x => ({ ...x, overlap: !x.overlap }))} />
                    </Field>
                </div>
            </div>
        </div>
    );
}

const BLANK_MASK: BrushFile = { format: "vmrm-brush", version: 1, name: "Brush", shape: { w: 5, h: 5, data: new Array(25).fill(0) }, size: 5, opacity: 100, overlap: false };

function NewBrush({ ctx }: { ctx: Ctx }) {
    const [kind, setKind] = useState<"script" | null>(null);
    const [hover, setHover] = useState<string | null>(null);
    const [preview, setPreview] = useState<BrushFile | null>(null);
    const folder = ctx.shared.get<string>("brush.newFolder") ?? "";

    function create(file: BrushFile) {
        const path = uniquePath(ctx.data, join(folder, file.name.toLowerCase().replace(/[\\/:*?"<>|\s]+/g, "_") || "brush"));
        const entry: BrushEntry = { id: crypto.randomUUID(), path, file };
        ctx.setData(d => ({ ...d, brushes: [...d.brushes, entry] }));
        ctx.shared.set("brush.newFolder", "");
        ctx.close(NEW);
        ctx.open(entry.id);
    }

    if (!kind) {
        const kinds: { id: "mask" | "script", icon: IconName, title: string }[] = [
            { id: "mask", icon: "grid", title: "Mask" },
            { id: "script", icon: "code", title: "Script" }
        ];
        return (
            <div data-new-brush style={{ height: "100%", display: "flex", flexDirection: "column" }}>
                <div style={bar}>
                    <Icon name="plus" size={12} color="var(--darkText)" />
                    {folder && <span className="small dim">{folder}/</span>}
                </div>
                <div style={{ flex: 1, display: "flex", alignItems: "center", justifyContent: "center", gap: 24 }}>
                    {kinds.map(k => (
                        <div key={k.id} data-new-kind={k.id} title={k.title} onClick={() => k.id === "mask" ? create(BLANK_MASK) : setKind("script")}
                            onPointerEnter={() => setHover(k.id)} onPointerLeave={() => setHover(null)}
                            style={{
                                width: 168, height: 148, display: "flex", flexDirection: "column", alignItems: "center", justifyContent: "center", gap: 14, cursor: "pointer",
                                backgroundColor: hover === k.id ? "var(--chosenWindowButtonBackground)" : "var(--subBackground)", outline: "1px solid var(--primaryBorder)"
                            }}>
                            <Icon name={k.icon} size={40} color="var(--stressText)" />
                            <span style={{ color: hover === k.id ? "var(--stressText)" : "var(--subText)" }}>{k.title}</span>
                        </div>
                    ))}
                </div>
            </div>
        );
    }

    return (
        <div style={{ height: "100%", display: "flex", flexDirection: "column" }} data-new-brush>
            <div style={bar}>
                <IconButton name="chevronLeft" title="Back" data="new-back" onClick={() => setKind(null)} />
                <Icon name="code" size={12} color="var(--darkText)" />
                {folder && <span className="small dim">{folder}/</span>}
            </div>
            <div style={{ flex: 1, minHeight: 0, display: "flex" }}>
                <div style={{ flex: 1, minWidth: 0, overflow: "auto" }}>
                    <Wizard onFile={setPreview} onUse={(script, name) => create({ format: "vmrm-brush", version: 1, name, shape: "square", script, size: 7, opacity: 100, overlap: false })} />
                </div>
                <div style={{ width: SIDE, flexShrink: 0, borderLeft: "1px solid var(--primaryBorder)", display: "flex", alignItems: "center", justifyContent: "center", backgroundColor: "var(--subBackground)" }}>
                    {preview && <StampView file={preview} size={preview.size ?? 7} seed={7} box={SIDE - 80} />}
                </div>
            </div>
        </div>
    );
}

function groupsOf(d: BrushPackData) {
    return [...new Set([...(d.folders ?? []), ...d.brushes.map(b => dirOf(b.path)).filter(Boolean)])].sort((a, b) => a.localeCompare(b));
}

function moveToGroup(ctx: Ctx, id: string, group: string) {
    ctx.setData(x => {
        const b = x.brushes.find(y => y.id === id);
        if (!b || dirOf(b.path) === group) return x;
        const path = uniquePath(x, join(group, baseOf(b.path)), id);
        return { ...x, brushes: x.brushes.map(y => y.id === id ? { ...y, path } : y) };
    });
}

function moveGroup(ctx: Ctx, group: string, into: string): string | void {
    if (into === group || into.startsWith(group + "/")) return "A folder cannot go into itself.";
    if (dirOf(group) === into) return;
    const next = join(into, baseOf(group));
    if (groupsOf(ctx.data).includes(next)) return "A folder with that name already exists.";
    const move = (p: string) => p === group ? next : p.startsWith(group + "/") ? next + p.slice(group.length) : p;
    ctx.setData(x => ({ ...x, folders: [...new Set([...(x.folders ?? []).map(move), next])], brushes: x.brushes.map(b => ({ ...b, path: move(b.path) })) }));
}

function moveNode(ctx: Ctx, node: TreeNode, target: TreeNode | null): string | void {
    const into = target && target.id.startsWith(DIR) ? target.id.slice(DIR.length) : "";
    if (target && target.id !== SETTINGS && !target.id.startsWith(DIR)) return;
    if (node.id.startsWith(DIR)) return moveGroup(ctx, node.id.slice(DIR.length), into);
    if (ctx.data.brushes.some(b => b.id === node.id)) moveToGroup(ctx, node.id, into);
}

function dragTile(e: React.PointerEvent, name: string, onDrop: (group: string) => void) {
    if (e.button !== 0) return;
    const sx = e.clientX, sy = e.clientY;
    let ghost: HTMLDivElement | null = null;
    let lit: HTMLElement | null = null;
    const find = (x: number, y: number) => {
        const el = document.elementFromPoint(x, y) as HTMLElement | null;
        const list = el?.closest("[data-bundle-list]") as HTMLElement | null;
        if (!el || !list) return null;
        const head = el.closest("[data-bundle-group]") as HTMLElement | null;
        if (head) return { el: head, group: head.dataset.bundleGroup! };
        const tile = el.closest("[data-bundle-brush]") as HTMLElement | null;
        const group = tile?.dataset.group ?? "";
        const groupHead = group ? list.querySelector(`[data-bundle-group="${CSS.escape(group)}"]`) as HTMLElement | null : null;
        return { el: groupHead ?? list, group };
    };
    const light = (el: HTMLElement | null) => {
        if (lit === el) return;
        if (lit) lit.style.backgroundColor = "";
        lit = el;
        if (lit) lit.style.backgroundColor = "var(--chosenWindowButtonBackground)";
    };
    const move = (m: PointerEvent) => {
        if (!ghost) {
            if (Math.hypot(m.clientX - sx, m.clientY - sy) < 6) return;
            ghost = document.createElement("div");
            ghost.className = "dragGhost";
            ghost.textContent = name;
            document.body.appendChild(ghost);
            document.body.classList.add("treeDragging");
        }
        ghost.style.left = m.clientX + 12 + "px";
        ghost.style.top = m.clientY + 8 + "px";
        light(find(m.clientX, m.clientY)?.el ?? null);
    };
    const up = (m: PointerEvent) => {
        window.removeEventListener("pointermove", move);
        window.removeEventListener("pointerup", up);
        if (!ghost) return;
        light(null);
        ghost.remove();
        document.body.classList.remove("treeDragging");
        const swallow = (c: MouseEvent) => { c.stopPropagation(); c.preventDefault(); };
        window.addEventListener("click", swallow, { capture: true, once: true });
        setTimeout(() => window.removeEventListener("click", swallow, { capture: true }), 0);
        const t = find(m.clientX, m.clientY);
        if (t) onDrop(t.group);
    };
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", up);
}

function addGroup(ctx: Ctx, then?: (path: string) => void) {
    const taken = new Set(groupsOf(ctx.data));
    let name = "group";
    for (let n = 2; taken.has(name); n++) name = "group_" + n;
    ctx.setData(x => ({ ...x, folders: [...(x.folders ?? []), name] }));
    then?.(name);
    return name;
}

function ungroup(ctx: Ctx, group: string) {
    ctx.setData(x => {
        const next = { ...x, folders: (x.folders ?? []).filter(f => f !== group && !f.startsWith(group + "/")), brushes: [...x.brushes] };
        next.brushes = next.brushes.map(b => {
            if (b.path !== group && !b.path.startsWith(group + "/")) return b;
            return { ...b, path: uniquePath(next, baseOf(b.path), b.id) };
        });
        return next;
    });
}

function BundleDoc({ ctx }: { ctx: Ctx }) {
    const d = ctx.data;
    const ready = useJsReady();
    const menu = useContextMenu();
    const [renaming, setRenaming] = useState<string | null>(null);
    const [collapsed, setCollapsed] = useState<Set<string>>(() => new Set());
    const [error, setError] = useState<string | null>(null);
    const groups = groupsOf(d);
    const icons = useMemo(() => new Map(d.brushes.map(b => [b.id, brushPreview({ id: b.id, key: b.id, ...fromFile(b.file) })])), [d.brushes, ready]);
    const newIn = (group: string) => { ctx.shared.set("brush.newFolder", group); ctx.open(NEW); };

    function rename(group: string, name: string) {
        setRenaming(null);
        const v = name.trim();
        if (!v || v === baseOf(group)) return setError(null);
        const r = renameNode(ctx, { id: DIR + group, name: baseOf(group) }, v);
        setError(r ? r : null);
    }

    const brushMenu = (b: BrushEntry): MenuEntry[] => [
        { label: "Open", run: () => ctx.open(b.id) },
        { label: "Duplicate", run: () => {
            const copy = { id: crypto.randomUUID(), path: uniquePath(d, b.path + "_copy"), file: { ...b.file, name: b.file.name + " Copy" } };
            ctx.setData(x => ({ ...x, brushes: [...x.brushes, copy] }));
        } },
        { separator: true },
        { label: "No Group", checked: !dirOf(b.path), run: () => moveToGroup(ctx, b.id, "") },
        ...groups.map(g => ({ label: g, checked: dirOf(b.path) === g, run: () => moveToGroup(ctx, b.id, g) })),
        { label: "New Group", run: () => addGroup(ctx, g => { moveToGroup(ctx, b.id, g); setRenaming(g); }) },
        { separator: true },
        { label: "Delete", danger: true, run: () => { ctx.close(b.id); ctx.setData(x => ({ ...x, brushes: x.brushes.filter(y => y.id !== b.id) })); } }
    ];

    const groupMenu = (g: string): MenuEntry[] => [
        { label: "New Brush", run: () => newIn(g) },
        { label: "Import", run: () => importInto(ctx, g) },
        { separator: true },
        { label: "Rename", run: () => setRenaming(g) },
        { label: "New Group", run: () => addGroup(ctx, setRenaming) },
        { separator: true },
        { label: "Delete Group", danger: true, run: () => ungroup(ctx, g) }
    ];

    const tile = (b: BrushEntry) => (
        <div key={b.id} title={b.file.name} data-bundle-brush={b.id} data-group={dirOf(b.path)} onClick={() => ctx.open(b.id)} onContextMenu={e => menu.open(e, brushMenu(b))}
            onPointerDown={e => dragTile(e, b.file.name, g => moveToGroup(ctx, b.id, g))}
            style={{ width: 44, height: 44, display: "flex", alignItems: "center", justifyContent: "center", boxSizing: "border-box", cursor: "pointer", border: "1px solid var(--subBorder)" }}
            onPointerEnter={e => { e.currentTarget.style.backgroundColor = "var(--chosenWindowButtonBackground)"; }}
            onPointerLeave={e => { e.currentTarget.style.backgroundColor = ""; }}>
            <SvgIcon svg={icons.get(b.id) ?? ""} size={30} color="var(--subText)" />
        </div>
    );

    const loose = d.brushes.filter(b => !dirOf(b.path));

    return (
        <div style={{ height: "100%", display: "flex", flexDirection: "column" }} data-bundle-doc>
            <div style={bar}>
                <Icon name="box" size={12} color="var(--darkText)" />
                <input className="textInput" value={d.name} placeholder={ctx.project.name} spellCheck={false} data-field="bundle-name" title="Name" style={{ width: 180, height: 24 }}
                    onChange={e => ctx.setData(x => ({ ...x, name: e.target.value.slice(0, 64) }))} />
                <Icon name="pen" size={11} color="var(--darkText)" />
                <input className="textInput" value={d.author} spellCheck={false} data-field="bundle-author" title="Author" style={{ width: 140, height: 24 }}
                    onChange={e => ctx.setData(x => ({ ...x, author: e.target.value.slice(0, 64) }))} />
                <span style={{ flex: 1 }} />
                <span className="small dim">{d.brushes.length}</span>
            </div>
            <div style={{ display: "flex", alignItems: "center", borderBottom: "1px solid var(--subBorder)", flexShrink: 0, padding: "0 6px" }}>
                <IconButton name="plus" title="New Brush" data="bundle-new" onClick={() => newIn("")} />
                <IconButton name="folderClosed" title="New Group" data="bundle-group-new" onClick={() => addGroup(ctx, setRenaming)} />
                <IconButton name="fileImport" title="Import" data="bundle-import" onClick={() => importInto(ctx)} />
                <span style={{ flex: 1 }} />
                <IconButton name="check" title="Install" data="bundle-install" disabled={!d.brushes.length} onClick={() => installAll(ctx)} />
                <IconButton name="fileExport" title="Export Bundle" data="bundle-export" disabled={!d.brushes.length} onClick={() => exportBundle(ctx)} />
            </div>
            {error && <div className="small" style={{ color: "var(--danger)", padding: "4px 12px" }} data-bundle-error>{error}</div>}
            <div data-bundle-list onContextMenu={e => menu.open(e, [{ label: "New Brush", run: () => newIn("") }, { label: "New Group", run: () => addGroup(ctx, setRenaming) }, { label: "Import", run: () => importInto(ctx) }])}
                style={{ flex: 1, minHeight: 0, overflow: "auto", display: "flex", flexWrap: "wrap", alignContent: "flex-start", gap: 6, padding: 10 }}>
                {loose.map(tile)}
                {groups.map(g => {
                    const members = d.brushes.filter(b => dirOf(b.path) === g);
                    const shut = collapsed.has(g);
                    return [
                        <div key={"group:" + g} data-bundle-group={g}
                            onPointerDown={e => renaming !== g && dragTile(e, g, to => { const r = moveGroup(ctx, g, to); setError(r ? r : null); })}
                            onClick={() => renaming !== g && setCollapsed(c => { const n = new Set(c); if (n.has(g)) n.delete(g); else n.add(g); return n; })}
                            onDoubleClick={() => setRenaming(g)} onContextMenu={e => menu.open(e, groupMenu(g))}
                            style={{ flexBasis: "100%", minWidth: 0, maxWidth: "100%", boxSizing: "border-box", display: "flex", alignItems: "center", gap: 6, height: 26, marginTop: 6, borderBottom: "1px solid var(--subBorder)", cursor: "pointer", userSelect: "none" }}>
                            <Icon name={shut ? "chevronRight" : "chevronDown"} size={9} color="var(--darkText)" />
                            {renaming === g ? (
                                <input autoFocus className="textInput" defaultValue={baseOf(g)} spellCheck={false} data-field="bundle-group-name"
                                    style={{ height: 20, flex: 1, width: 0, minWidth: 0, boxSizing: "border-box", padding: "0 4px", fontSize: 12 }} onClick={e => e.stopPropagation()}
                                    onFocus={e => e.currentTarget.select()} onBlur={e => rename(g, e.currentTarget.value)}
                                    onKeyDown={e => { if (e.key === "Enter") e.currentTarget.blur(); else if (e.key === "Escape") setRenaming(null); }} />
                            ) : (
                                <span style={{ flex: 1, minWidth: 0, fontSize: 12, color: "var(--subText)", overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{g}</span>
                            )}
                            <span className="small dim">{members.length}</span>
                            <IconButton name="plus" title="New Brush" size={10} data={"bundle-new:" + g} onClick={() => newIn(g)} />
                        </div>,
                        ...(shut ? [] : members.map(tile))
                    ];
                })}
            </div>
            {menu.menu}
        </div>
    );
}

function packFiles(d: BrushPackData): BrushFile[] {
    return d.brushes.map(b => {
        const { group: _, ...f } = b.file;
        const g = dirOf(b.path);
        return g ? { ...f, group: g } : f;
    });
}

function safeName(name: string) {
    return name.replace(/[\\/:*?"<>|]+/g, "_").trim() || "brushes";
}

async function exportBundle(ctx: Ctx) {
    const d = ctx.data;
    if (!d.brushes.length) return;
    const name = d.name.trim() || ctx.project.name;
    const path = await api().files.saveFile({
        defaultName: safeName(name) + ".vmbrushpack",
        filters: [{ name: "VMRM Brush Bundle", extensions: ["vmbrushpack"] }],
        data: bundleJson(name, d.author.trim(), packFiles(d))
    });
    if (path) api().notify(path);
}

async function installAll(ctx: Ctx) {
    const n = (await addUserBrushes(packFiles(ctx.data), ctx.shared)).added;
    api().notify(n ? `+${n}` : "No changes.");
}

async function importInto(ctx: Ctx, folder = "") {
    const file = await api().files.openText({ filters: [{ name: "VMRM Brush", extensions: ["vmbrush", "vmbrushpack"] }] });
    if (!file) return;
    try {
        const { brushes } = parseBrushes(file.text);
        ctx.setData(d => {
            const next = { ...d, brushes: [...d.brushes] };
            for (const { group, ...f } of brushes) {
                const dir = join(folder, (group ?? "").split("/").map(p => p.replace(/[\\:*?"<>|]+/g, "_").trim()).filter(Boolean).join("/"));
                if (dir && !(next.folders ?? []).includes(dir)) next.folders = [...(next.folders ?? []), dir];
                next.brushes.push({ id: crypto.randomUUID(), path: uniquePath(next, join(dir, f.name.toLowerCase().replace(/[\\/:*?"<>|\s]+/g, "_") || "brush")), file: f });
            }
            return next;
        });
        api().notify(`+${brushes.length}`);
    } catch (e) {
        api().notify(e instanceof Error ? e.message : String(e), "error");
    }
}

function explorer(data: BrushPackData): TreeNode[] {
    const bundle: TreeNode = { id: SETTINGS, name: data.name.trim() || "bundle", icon: svgs.box, doc: SETTINGS, children: [] };
    const root: TreeNode[] = [bundle];
    const dirs = new Map<string, TreeNode>();
    function dir(path: string): TreeNode[] {
        if (!path) return bundle.children!;
        const hit = dirs.get(path);
        if (hit) return hit.children!;
        const node: TreeNode = { id: DIR + path, name: baseOf(path), children: [] };
        dir(dirOf(path)).push(node);
        dirs.set(path, node);
        return node.children!;
    }
    for (const f of data.folders ?? []) dir(f);
    for (const b of [...data.brushes].sort((a, c) => a.path.localeCompare(c.path))) {
        dir(dirOf(b.path)).push({ id: b.id, name: baseOf(b.path) + ".vmbrush", renameValue: baseOf(b.path), icon: filePreview(b.file) });
    }
    const sort = (nodes: TreeNode[]) => { nodes.sort((a, b) => Number(!!b.children) - Number(!!a.children)); nodes.forEach(n => n.children && sort(n.children)); };
    sort(root);
    return root;
}

function treeMenu(ctx: Ctx, node: TreeNode | null, actions: TreeActions): TreeMenuItem[] {
    const items = brushMenu(ctx, node, actions);
    const reveal: TreeMenuItem = { label: "Open in Explorer", key: "reveal", run: () => { revealCopy(ctx, node).catch(e => api().notify(e instanceof Error ? e.message : String(e), "error")); } };
    return items.length ? [...items, { separator: true }, reveal] : [reveal];
}

async function revealCopy(ctx: Ctx, node: TreeNode | null) {
    const d = ctx.data;
    const file = (b: BrushEntry) => ({ path: b.path + ".vmbrush", data: JSON.stringify(b.file, null, 2) + "\n" });
    let files: { path: string, data: string }[] = [];
    let target = "";
    if (!node) files = d.brushes.map(file);
    else if (node.id === SETTINGS) {
        files = [{ path: safeName(d.name.trim() || ctx.project.name) + ".vmbrushpack", data: bundleJson(d.name.trim() || ctx.project.name, d.author.trim(), packFiles(d)) }];
        target = files[0].path;
    } else if (node.id.startsWith(DIR)) {
        const dir = node.id.slice(DIR.length);
        files = d.brushes.filter(b => b.path.startsWith(dir + "/")).map(file);
        target = dir;
    } else {
        const b = d.brushes.find(x => x.id === node.id);
        if (b) { files = [file(b)]; target = files[0].path; }
    }
    const folder = await api().files.workFolder(ctx.project.id.replace(/[^\w-]/g, "").slice(0, 64) || "project", !node);
    if (files.length) await api().files.writeFiles(folder, files);
    await api().files.reveal(folder, target);
}

function brushMenu(ctx: Ctx, node: TreeNode | null, actions: TreeActions): TreeMenuItem[] {
    const d = ctx.data;
    const newHere = (folder: string) => { ctx.shared.set("brush.newFolder", folder); ctx.open(NEW); };
    const newFolder = (folder: string) => {
        let name = "new_folder";
        for (let n = 2; (d.folders ?? []).includes(join(folder, name)); n++) name = "new_folder_" + n;
        ctx.setData(x => ({ ...x, folders: [...(x.folders ?? []), join(folder, name)] }));
        actions.rename(DIR + join(folder, name));
    };
    if (!node || node.id === SETTINGS) return [
        { label: "New Brush", key: "new", run: () => newHere("") },
        { label: "New Folder", key: "newFolder", run: () => newFolder("") },
        { label: "Import", key: "import", run: () => importInto(ctx) }
    ];
    if (node.id.startsWith(DIR)) {
        const path = node.id.slice(DIR.length);
        const empty = !d.brushes.some(b => b.path.startsWith(path + "/"));
        return [
            { label: "New Brush", key: "new", run: () => newHere(path) },
            { label: "New Folder", key: "newFolder", run: () => newFolder(path) },
            { label: "Import", key: "import", run: () => importInto(ctx, path) },
            { separator: true },
            { label: "Rename", key: "rename", run: () => actions.rename(node.id) },
            { label: "Delete Folder", key: "delete", disabled: !empty, run: () => ctx.setData(x => ({ ...x, folders: (x.folders ?? []).filter(f => f !== path && !f.startsWith(path + "/")) })) }
        ];
    }
    const b = d.brushes.find(x => x.id === node.id);
    if (!b) return [];
    return [
        { label: "Open", key: "open", run: () => ctx.open(b.id) },
        { label: "Rename", key: "rename", run: () => actions.rename(node.id) },
        { label: "Duplicate", key: "duplicate", run: () => {
            const copy = { id: crypto.randomUUID(), path: uniquePath(d, b.path + "_copy"), file: { ...b.file, name: b.file.name + " Copy" } };
            ctx.setData(x => ({ ...x, brushes: [...x.brushes, copy] }));
            ctx.open(copy.id);
        } },
        { separator: true },
        { label: "Delete", key: "delete", run: () => { ctx.close(b.id); ctx.setData(x => ({ ...x, brushes: x.brushes.filter(y => y.id !== b.id) })); } }
    ];
}

function renameNode(ctx: Ctx, node: TreeNode, name: string): string | void {
    const v = name.replace(/\.vmbrush$/i, "").trim();
    if (!PATH_PART.test(v)) return "The name cannot contain / \\ : * ? \" < > |.";
    const d = ctx.data;
    if (node.id.startsWith(DIR)) {
        const path = node.id.slice(DIR.length);
        const next = join(dirOf(path), v);
        if ((d.folders ?? []).includes(next)) return "A folder with that name already exists.";
        const move = (p: string) => p === path ? next : p.startsWith(path + "/") ? next + p.slice(path.length) : p;
        ctx.setData(x => ({ ...x, folders: (x.folders ?? []).map(move), brushes: x.brushes.map(b => ({ ...b, path: move(b.path) })) }));
        return;
    }
    const b = d.brushes.find(x => x.id === node.id);
    if (!b) return;
    const next = join(dirOf(b.path), v);
    if (d.brushes.some(x => x.id !== b.id && x.path === next)) return "A brush with that name already exists.";
    ctx.setData(x => ({ ...x, brushes: x.brushes.map(y => y.id === b.id ? { ...y, path: next } : y) }));
}

function Document(props: DocumentProps<BrushPackData>) {
    const { docId, data } = props;
    const entry = useMemo(() => data.brushes.find(b => b.id === docId), [data.brushes, docId]);
    if (docId === SETTINGS) return <BundleDoc ctx={props} />;
    if (docId === NEW) return <NewBrush ctx={props} />;
    if (!entry) return <div className="centerMessage dim">-</div>;
    return <BrushDoc key={entry.id} ctx={props} entry={entry} />;
}

const TYPE_ICON = svgs.brush.replace(/fill="currentColor"/g, `style="fill: var(--stressText)"`);

export const brushPack: ProjectType<BrushPackData> = {
    id: "brushpack",
    name: "Brushes",
    group: "VMRM",
    description: "*.vmbrush · *.vmbrushpack",
    icon: TYPE_ICON,
    create: () => ({ kind: "brushpack", name: "", author: "", brushes: [] }),
    explorer,
    describe: (data, docId) => {
        if (docId === SETTINGS) return { title: data.name.trim() || "bundle", icon: svgs.box };
        if (docId === NEW) return { title: "+" };
        const b = data.brushes.find(x => x.id === docId);
        return b ? { title: baseOf(b.path) + ".vmbrush", icon: filePreview(b.file) } : null;
    },
    Document,
    initialDocs: () => [SETTINGS],
    treeMenu,
    renameNode,
    moveNode,
    commands: [
        { id: "brush-new", icon: svgs.plus, title: "New Brush", menu: "File", run: ctx => { ctx.shared.set("brush.newFolder", ""); ctx.open(NEW); } },
        { id: "brush-import", icon: svgs.fileImport, title: "Import", menu: "File", run: ctx => importInto(ctx) },
        { id: "brush-export", icon: svgs.fileExport, title: "Export Bundle", menu: "File", enabled: ctx => ctx.data.brushes.length > 0, run: exportBundle },
        { id: "brush-install", icon: svgs.check, title: "Install", menu: "File", enabled: ctx => ctx.data.brushes.length > 0, run: installAll },
        { id: "brush-bundle", icon: svgs.box, title: "Bundle", menu: "File", run: ctx => ctx.open(SETTINGS) },
        { id: "undo", title: "Undo", menu: "Edit", shortcut: "Ctrl+Z", enabled: ctx => canStep(ctx, false), run: ctx => step(ctx, false) },
        { id: "redo", title: "Redo", menu: "Edit", shortcut: "Ctrl+Y / Ctrl+Shift+Z", enabled: ctx => canStep(ctx, true), run: ctx => step(ctx, true) }
    ]
};
