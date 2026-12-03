import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import { api } from "./runtime";
import type { WorkspaceContext } from "vmrm-sdk";
import { hexToValue, type Layer, type Texture } from "./layers";
import { selectionStore } from "./selection";
import { clearSel, fillSel, outlineSel, resizeSel, selBounds, selToLayer, selToMask, transformSel, type SelTarget } from "./selectOps";
import { adjustPixels, NO_ADJUST, texturize, type Adjust, type Texturize } from "./selectAdjust";
import { remember } from "./texture";
import { commitPixels, layerTarget } from "./paint";
import { Icon, IconButton, type IconName } from "./icons";
import type { PackData } from "./pack";
import { KeyActions, type ActionMap } from "./actions";

type Props = {
    projectId: string,
    setData: WorkspaceContext<PackData>["setData"],
    tex: Texture,
    layer: Layer,
    mask: boolean,
    sel: Uint8Array,
    color: string
};

type Item = { icon: IconName, title: string, data: string, run: () => void, disabled?: boolean, on?: boolean } | "|";

type Panel = "adjust" | "texture" | null;

let lastPos: { x: number, bottom: number } | null = null;

type Carry = { adjust?: Adjust, texture?: Texturize };
const CARRY_KEY = "selectionCarry";
let carry: Carry = {};
let carryLoaded = false;
const carryListeners = new Set<() => void>();

function setCarry(next: Carry) {
    carry = next;
    carryListeners.forEach(l => l());
    api().storage.set(CARRY_KEY, next).catch(() => { });
}

function useCarry() {
    useEffect(() => {
        if (carryLoaded) return;
        carryLoaded = true;
        api().storage.get<Carry>(CARRY_KEY, {}).then(v => {
            if (v && typeof v === "object") {
                carry = v;
                carryListeners.forEach(l => l());
            }
        }).catch(() => { });
    }, []);
    return useSyncExternalStore(l => { carryListeners.add(l); return () => { carryListeners.delete(l); }; }, () => carry);
}

const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);

export function CarryBadge() {
    const c = useCarry();
    const kinds = (["adjust", "texture"] as const).filter(k => c[k]);
    if (!kinds.length) return null;
    return (
        <div data-carry-badge onPointerDown={e => e.stopPropagation()} style={{ position: "absolute", left: 10, top: 6, zIndex: 5, display: "flex", gap: 4 }}>
            <KeyActions map={{ "sel.carryClear": () => setCarry({}) }} />
            {kinds.map(k => (
                <div key={k} data-carry={k} title={k === "adjust" ? "Adjust" : "Mosaic & Noise"}
                    style={{ display: "flex", alignItems: "center", gap: 4, paddingLeft: 6, backgroundColor: "var(--subBackground)", border: "1px solid var(--subBorder)" }}>
                    <Icon name="thumbtack" size={10} color="var(--accent)" />
                    <Icon name={k === "adjust" ? "sliders" : "chessBoard"} size={11} color="var(--darkText)" />
                    <IconButton name="xmark" title="Remove" data={"carry-remove-" + k} size={10} onClick={() => { const next = { ...carry }; delete next[k]; setCarry(next); }} />
                </div>
            ))}
        </div>
    );
}

const NO_TEXTURE: Texturize = { source: "color", block: 1, noise: 0, hue: 0, seed: 1 };

function Slider({ label, value, min, max, onChange, field }: { label: string, value: number, min: number, max: number, onChange: (v: number) => void, field: string }) {
    return (
        <div style={{ display: "flex", alignItems: "center", gap: 6, height: 22 }} title={label}>
            <span className="dim" style={{ fontSize: 11, width: 62, flexShrink: 0 }}>{label}</span>
            <input type="range" min={min} max={max} value={value} data-field={field}
                onChange={e => onChange(Number(e.target.value))}
                onDoubleClick={() => onChange(min < 0 ? 0 : min)}
                style={{ flex: 1, minWidth: 40, accentColor: "var(--chosenWindowButtonBackground)" }} />
            <span style={{ fontSize: 11, width: 30, textAlign: "right" }}>{value}</span>
        </div>
    );
}

function Row({ items }: { items: Item[] }) {
    return (
        <div style={{ display: "flex", alignItems: "center" }}>
            {items.map((it, k) => it === "|"
                ? <span key={k} style={{ width: 1, alignSelf: "stretch", margin: "6px 2px", backgroundColor: "var(--subBorder)" }} />
                : <IconButton key={k} name={it.icon} title={it.title} data={it.data} disabled={it.disabled} on={it.on} onClick={it.run} size={12} />)}
        </div>
    );
}

export function SelectionBar({ projectId, setData, tex, layer, mask, sel, color }: Props) {
    const t: SelTarget = { projectId, setData, tex, layer, mask, sel };
    const v = hexToValue(color);
    const b = selBounds(sel, tex.w, tex.h);
    const [panel, setPanel] = useState<Panel>(null);
    const [adjust, setAdjust] = useState<Adjust>(NO_ADJUST);
    const [texture, setTexture] = useState<Texturize>(NO_TEXTURE);
    const carried = useCarry();
    const base = useRef<{ px: number[], tex: string, layer: string, saved: boolean } | null>(null);
    const pixels = !mask && !!layer.px;
    const root = useRef<HTMLDivElement>(null);
    const [pos, setPos] = useState(lastPos);

    function place(next: typeof lastPos) {
        lastPos = next;
        setPos(next);
    }

    function startDrag(e: React.PointerEvent) {
        const el = root.current;
        const parent = el?.offsetParent;
        if (!el || !parent || e.button !== 0) return;
        e.preventDefault();
        const r = el.getBoundingClientRect();
        const dx = e.clientX - r.left, dy = e.clientY - r.top;
        const move = (ev: PointerEvent) => {
            const pr = parent.getBoundingClientRect();
            const x = Math.min(Math.max(0, ev.clientX - pr.left - dx), Math.max(0, pr.width - el.offsetWidth));
            const top = Math.min(Math.max(0, ev.clientY - pr.top - dy), Math.max(0, pr.height - el.offsetHeight));
            place({ x, bottom: pr.height - top - el.offsetHeight });
        };
        const up = () => {
            window.removeEventListener("pointermove", move);
            window.removeEventListener("pointerup", up);
        };
        window.addEventListener("pointermove", move);
        window.addEventListener("pointerup", up);
    }

    useEffect(() => {
        if (panel && (!pixels || base.current?.layer !== layer.id)) close(false);
    }, [layer.id, pixels]);

    useEffect(() => { if (panel) close(false); }, [sel]);

    useEffect(() => () => {
        const st = base.current;
        if (st?.saved) commitPixels(setData, st.tex, st.layer, false, st.px);
        base.current = null;
    }, []);

    function open(p: Panel) {
        if (panel) close(true);
        if (!p || p === panel) return setPanel(null);
        base.current = { px: layerTarget(tex, layer, false).slice(), tex: tex.id, layer: layer.id, saved: false };
        const a = p === "adjust" && carry.adjust ? carry.adjust : NO_ADJUST;
        const x = p === "texture" && carry.texture ? carry.texture : { ...NO_TEXTURE, source: texture.source, seed: texture.seed };
        setAdjust(a);
        setTexture(x);
        setPanel(p);
        preview(p, a, x);
    }

    function preview(p: Panel, a: Adjust, x: Texturize) {
        const st = base.current;
        if (!st || !p) return;
        const out = p === "adjust" ? adjustPixels(st.px, sel, a) : texturize(st.px, sel, tex.w, v, x);
        const changed = out.some((c, i) => c !== st.px[i]);
        if (!changed && !st.saved) return;
        if (!st.saved) {
            remember(projectId, tex);
            st.saved = true;
        }
        commitPixels(setData, st.tex, st.layer, false, out);
    }

    function close(apply: boolean) {
        const st = base.current;
        if (st && !apply && st.saved) commitPixels(setData, st.tex, st.layer, false, st.px);
        base.current = null;
        setPanel(null);
    }

    function setA(patch: Partial<Adjust>) {
        const next = { ...adjust, ...patch };
        setAdjust(next);
        preview("adjust", next, texture);
    }

    function setX(patch: Partial<Texturize>) {
        const next = { ...texture, ...patch };
        setTexture(next);
        preview("texture", adjust, next);
    }

    const top: Item[] = [
        { icon: "xmark", title: "Deselect", data: "sel-none", run: () => { close(true); selectionStore.set(tex.id, null); } },
        { icon: "plus", title: "Grow", data: "sel-grow", run: () => resizeSel(tex, sel, true), disabled: !!panel },
        { icon: "minus", title: "Shrink", data: "sel-shrink", run: () => resizeSel(tex, sel, false), disabled: !!panel },
        "|",
        { icon: "flipH", title: "Flip Horizontal", data: "sel-flip-h", run: () => transformSel(t, "flipH"), disabled: !!panel },
        { icon: "flipV", title: "Flip Vertical", data: "sel-flip-v", run: () => transformSel(t, "flipV"), disabled: !!panel },
        { icon: "redo", title: "Rotate 90°", data: "sel-rotate", run: () => transformSel(t, "rotate"), disabled: !!panel }
    ];
    const bottom: Item[] = [
        { icon: "fill", title: "Fill", data: "sel-fill", run: () => fillSel(t, v), disabled: !!panel },
        { icon: "outline", title: "Outline", data: "sel-outline", run: () => outlineSel(t, v), disabled: !!panel },
        { icon: "eraser", title: "Clear", data: "sel-clear", run: () => clearSel(t), disabled: !!panel },
        "|",
        { icon: "sliders", title: "Adjust", data: "sel-adjust", run: () => open("adjust"), disabled: !pixels, on: panel === "adjust" },
        { icon: "chessBoard", title: "Mosaic & Noise", data: "sel-texture", run: () => open("texture"), disabled: !pixels, on: panel === "texture" },
        "|",
        { icon: "addLayer", title: "To New Layer", data: "sel-layer", run: () => selToLayer(t), disabled: !layer.px || !!panel },
        { icon: "mask", title: "To Mask", data: "sel-mask", run: () => selToMask(t), disabled: !!panel }
    ];

    const byData: Record<string, string> = {
        "sel-grow": "sel.grow", "sel-shrink": "sel.shrink", "sel-flip-h": "sel.flipH", "sel-flip-v": "sel.flipV", "sel-rotate": "sel.rotate",
        "sel-fill": "sel.fill", "sel-outline": "sel.outline", "sel-clear": "sel.clear", "sel-adjust": "sel.adjust", "sel-texture": "sel.texture",
        "sel-layer": "sel.toLayer", "sel-mask": "sel.toMask"
    };
    const selKeys: ActionMap = {
        "sel.barReset": () => place(null),
        ...(panel ? {
            "sel.apply": () => close(true),
            "sel.cancel": () => close(false),
            "sel.carry": () => setCarry({ ...carry, [panel]: panel === "adjust" ? adjust : texture }),
            ...(panel === "texture" ? {
                "sel.sourceColor": () => setX({ source: "color" }),
                "sel.sourcePixels": () => setX({ source: "pixels" }),
                "sel.shuffle": () => setX({ seed: (texture.seed * 16807 + 1) % 2147483647 })
            } : {})
        } : {})
    };
    for (const it of [...top, ...bottom]) if (it !== "|" && byData[it.data]) selKeys[byData[it.data]] = { run: it.run, enabled: () => !it.disabled };

    return (
        <div ref={root} data-selection-bar onPointerDown={e => e.stopPropagation()} style={{
            position: "absolute", zIndex: 5,
            ...(pos ? { left: pos.x, bottom: pos.bottom } : { left: "50%", bottom: 28, transform: "translateX(-50%)" }),
            display: "flex", flexDirection: "column", backgroundColor: "var(--subBackground)", border: "1px solid var(--subBorder)"
        }}>
            <KeyActions map={selKeys} />
            {panel && (
                <div data-sel-panel={panel} style={{ display: "flex", flexDirection: "column", gap: 2, padding: "6px 8px 4px", borderBottom: "1px solid var(--subBorder)", width: 236, boxSizing: "border-box" }}>
                    {panel === "adjust" ? (
                        <>
                            <Slider label="Hue" field="adj-hue" value={adjust.hue} min={-180} max={180} onChange={hue => setA({ hue })} />
                            <Slider label="Saturation" field="adj-sat" value={adjust.sat} min={-100} max={100} onChange={sat => setA({ sat })} />
                            <Slider label="Brightness" field="adj-light" value={adjust.light} min={-100} max={100} onChange={light => setA({ light })} />
                            <Slider label="Contrast" field="adj-contrast" value={adjust.contrast} min={-100} max={100} onChange={contrast => setA({ contrast })} />
                        </>
                    ) : (
                        <>
                            <div style={{ display: "flex", alignItems: "center", height: 26 }}>
                                <IconButton name="droplet" title="Current Color" data="tex-color" on={texture.source === "color"} onClick={() => setX({ source: "color" })} size={12} />
                                <IconButton name="image" title="Pixels" data="tex-pixels" on={texture.source === "pixels"} onClick={() => setX({ source: "pixels" })} size={12} />
                                <span style={{ flex: 1 }} />
                                <IconButton name="dice" title="Shuffle" data="tex-seed" onClick={() => setX({ seed: (texture.seed * 16807 + 1) % 2147483647 })} size={12} />
                            </div>
                            <Slider label="Block" field="tex-block" value={texture.block} min={1} max={16} onChange={block => setX({ block })} />
                            <Slider label="Noise" field="tex-noise" value={texture.noise} min={0} max={100} onChange={noise => setX({ noise })} />
                            <Slider label="Hue" field="tex-hue" value={texture.hue} min={0} max={60} onChange={hue => setX({ hue })} />
                        </>
                    )}
                    <div style={{ display: "flex", justifyContent: "flex-end" }}>
                        <IconButton name="thumbtack" title="Carry Over" data="sel-panel-carry"
                            on={panel === "adjust" ? same(carried.adjust, adjust) : same(carried.texture, texture)}
                            onClick={() => setCarry({ ...carry, [panel]: panel === "adjust" ? adjust : texture })} size={12} />
                        <span style={{ flex: 1 }} />
                        <IconButton name="xmark" title="Cancel" data="sel-panel-cancel" onClick={() => close(false)} size={12} />
                        <IconButton name="check" title="Apply" data="sel-panel-apply" onClick={() => close(true)} size={12} />
                    </div>
                </div>
            )}
            <div style={{ display: "flex", alignItems: "center" }}>
                <div data-sel-grip title="Move" onPointerDown={startDrag} onDoubleClick={() => place(null)}
                    style={{ width: 16, alignSelf: "stretch", display: "flex", alignItems: "center", justifyContent: "center", cursor: "move" }}>
                    <Icon name="grip" size={10} color="var(--darkText)" />
                </div>
                <Row items={top} />
                {b && <span className="dim small" style={{ flex: 1, textAlign: "right", padding: "0 8px", whiteSpace: "nowrap" }} data-sel-size>{b.w}×{b.h}</span>}
            </div>
            <Row items={bottom} />
        </div>
    );
}
