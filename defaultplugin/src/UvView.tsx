import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import type { DocumentProps } from "vmrm-sdk";
import { compositeLayers, newLayer, toImageData, type Texture } from "./layers";
import { checkerStore } from "./runtime";
import { remember, updateTexture } from "./texture";
import { canResize, editUv, rotateUv, type Face, type FaceInfo, type Geometry, type ModelEntry, type Rect, type UvRef } from "./models";
import { polygonMask } from "./selection";
import { rememberModel, setModelSource } from "./ModelDoc";
import { IconButton } from "./icons";
import type { PackData } from "./pack";
import { KeyActions } from "./actions";

const DIR_COLORS: Record<Face | "none", number> = {
    north: 0xd9534fff, south: 0x4a90d9ff, east: 0x5cb85cff, west: 0xe0c341ff, up: 0xe8e8e8ff, down: 0x7a7a7aff, none: 0xb070d0ff
};

function shade(v: number, k: number) {
    const r = Math.round(((v >>> 24) & 255) * k), g = Math.round(((v >>> 16) & 255) * k), b = Math.round(((v >>> 8) & 255) * k);
    return ((r << 24) | (g << 16) | (b << 8) | (v & 255)) >>> 0;
}

export function templatePixels(geo: Geometry, slot: number, w: number, h: number) {
    const px = new Array(w * h).fill(0);
    for (const f of geo.faces) {
        if (f.slot !== slot) continue;
        const m = polygonMask(w, h, f.poly.map(([u, v]) => [u * w, v * h] as [number, number]));
        const c = DIR_COLORS[f.dir ?? "none"];
        for (let i = 0; i < m.length; i++) {
            if (!m[i]) continue;
            const x = i % w, y = (i / w) | 0;
            const edge = x === 0 || y === 0 || x === w - 1 || y === h - 1 || !m[i - 1] || !m[i + 1] || !m[i - w] || !m[i + w];
            px[i] = edge ? shade(c, .62) : c;
        }
    }
    return px;
}

function sameGroup(a: UvRef | null, b: UvRef | null) {
    return a?.kind === "box" && b?.kind === "box" && a.bone === b.bone && a.cube === b.cube;
}

export function groupOf(geo: Geometry, index: number) {
    const ref = geo.faces[index]?.ref;
    if (ref?.kind !== "box") return [index];
    return geo.faces.map((f, i) => sameGroup(f.ref, ref) ? i : -1).filter(i => i >= 0);
}

type Drag =
    | { kind: "move", start: [number, number], source: string, faces: FaceInfo[], applied: [number, number] }
    | { kind: "corner", corner: number, source: string, face: FaceInfo, applied: string };

export function UvView({ ctx, geo, entry, slot, tex, selected, setSelected, hidden }: {
    ctx: DocumentProps<PackData>, geo: Geometry, entry: ModelEntry, slot: number, tex: Texture | null,
    selected: number[], setSelected: (s: number[]) => void, hidden: Uint8Array
}) {
    const canvas = useRef<HTMLCanvasElement>(null);
    const svg = useRef<SVGSVGElement>(null);
    const drag = useRef<Drag | null>(null);
    const [box, setBox] = useState({ w: 0, h: 0 });
    const checker = useSyncExternalStore(checkerStore.subscribe, checkerStore.get);
    const w = tex?.w ?? geo.slots[slot]?.w ?? 16, h = tex?.h ?? geo.slots[slot]?.h ?? 16;
    const observer = useRef<ResizeObserver | null>(null);
    const [zoom, setZoom] = useState<{ scale: number, offset: [number, number] } | null>(null);
    const zoomRef = useRef(zoom);
    zoomRef.current = zoom;
    const pan = useRef<{ x: number, y: number, ox: number, oy: number } | null>(null);
    const fitRef = useRef(1);
    const area = useRef<HTMLDivElement | null>(null);
    const areaRef = useCallback((el: HTMLDivElement | null) => {
        observer.current?.disconnect();
        area.current = el;
        if (!el) return;
        const fit = () => setBox({ w: el.clientWidth, h: el.clientHeight });
        fit();
        observer.current = new ResizeObserver(fit);
        observer.current.observe(el);
    }, []);

    useEffect(() => {
        if (tex) canvas.current?.getContext("2d")?.putImageData(toImageData(compositeLayers(tex.layers, tex.w, tex.h), tex.w, tex.h), 0, 0);
    }, [tex?.layers, w, h]);

    const fitScale = Math.max(.25, Math.min(box.w - 24, box.h - 24) / Math.max(w, h));
    const fit = fitScale >= 1 ? Math.floor(fitScale) : fitScale;
    fitRef.current = fit;
    const scale = zoom?.scale ?? fit;
    const offset = zoom?.offset ?? [0, 0];

    useEffect(() => setZoom(null), [w, h]);

    useEffect(() => {
        const el = area.current;
        if (!el) return;
        function wheel(e: WheelEvent) {
            if (e.shiftKey || e.altKey) return;
            e.preventDefault();
            const r = el!.getBoundingClientRect();
            const px = e.clientX - (r.left + r.width / 2), py = e.clientY - (r.top + r.height / 2);
            const cur = zoomRef.current ?? { scale: fitRef.current, offset: [0, 0] as [number, number] };
            const next = Math.max(.25, Math.min(256, cur.scale * (e.deltaY < 0 ? 1.25 : .8)));
            if (next === cur.scale) return;
            const k = next / cur.scale;
            setZoom({ scale: next, offset: [px - (px - cur.offset[0]) * k, py - (py - cur.offset[1]) * k] });
        }
        el.addEventListener("wheel", wheel, { passive: false });
        return () => el.removeEventListener("wheel", wheel);
    }, []);
    const size = { width: w * scale, height: h * scale };
    const faces = useMemo(() => geo.faces.map((f, i) => ({ f, i })).filter(x => x.f.slot === slot && !hidden[x.f.part]), [geo, slot, hidden]);
    const one = selected.length && selected.every(i => groupOf(geo, selected[0]).includes(i)) ? geo.faces[selected[0]] : null;
    const handles = one && canResize(one) && one.rect && selected.length === 1 ? one.rect : null;

    function texel(e: { clientX: number, clientY: number }): [number, number] {
        const r = svg.current!.getBoundingClientRect();
        return [(e.clientX - r.left) / r.width * w, (e.clientY - r.top) / r.height * h];
    }

    function downFace(e: React.PointerEvent, index: number) {
        if (e.button !== 0) return;
        e.stopPropagation();
        const group = groupOf(geo, index);
        let next = selected;
        if (e.shiftKey) next = selected.includes(index) ? selected.filter(i => !group.includes(i)) : [...selected, ...group];
        else if (!selected.includes(index)) next = group;
        setSelected(next);
        if (!next.includes(index)) return;
        svg.current!.setPointerCapture(e.pointerId);
        drag.current = { kind: "move", start: texel(e), source: entry.source, faces: next.map(i => geo.faces[i]), applied: [0, 0] };
    }

    function downCorner(e: React.PointerEvent, corner: number) {
        if (e.button !== 0 || !one) return;
        e.stopPropagation();
        svg.current!.setPointerCapture(e.pointerId);
        drag.current = { kind: "corner", corner, source: entry.source, face: one, applied: "" };
    }

    function down(e: React.PointerEvent) {
        if (e.button === 0 && !e.shiftKey) setSelected([]);
    }

    function move(e: React.PointerEvent) {
        const d = drag.current;
        if (!d || !(e.buttons & 1)) return;
        const p = texel(e);
        if (d.kind === "move") {
            const us = d.faces.flatMap(f => f.poly.map(q => q[0] * w)), vs = d.faces.flatMap(f => f.poly.map(q => q[1] * h));
            const du = Math.max(-Math.min(...us), Math.min(w - Math.max(...us), Math.round(p[0] - d.start[0])));
            const dv = Math.max(-Math.min(...vs), Math.min(h - Math.max(...vs), Math.round(p[1] - d.start[1])));
            if (du === d.applied[0] && dv === d.applied[1]) return;
            if (d.applied[0] === 0 && d.applied[1] === 0) rememberModel(ctx.project.id, { ...entry, source: d.source });
            d.applied = [du, dv];
            setModelSource(ctx.setData, entry.id, editUv(entry.format, d.source, d.faces.map(face => ({ face, du: du / w, dv: dv / h }))));
            return;
        }
        const r = d.face.rect!.slice() as Rect;
        const x = Math.max(0, Math.min(w, Math.round(p[0]))) / w, y = Math.max(0, Math.min(h, Math.round(p[1]))) / h;
        if (d.corner === 0 || d.corner === 3) r[0] = x; else r[2] = x;
        if (d.corner === 0 || d.corner === 1) r[1] = y; else r[3] = y;
        const key = r.join(",");
        if (key === d.applied || r[0] === r[2] || r[1] === r[3]) return;
        if (!d.applied) rememberModel(ctx.project.id, { ...entry, source: d.source });
        d.applied = key;
        setModelSource(ctx.setData, entry.id, editUv(entry.format, d.source, [{ face: d.face, rect: r }]));
    }

    function up() {
        drag.current = null;
    }

    function rotate() {
        let src = entry.source;
        for (const i of selected) src = rotateUv(src, geo.faces[i]);
        if (src === entry.source) return;
        rememberModel(ctx.project.id, entry);
        setModelSource(ctx.setData, entry.id, src);
    }

    function flip() {
        const edits = selected.map(i => geo.faces[i]).filter(f => canResize(f) && f.rect).map(f => ({ face: f, rect: [f.rect![2], f.rect![1], f.rect![0], f.rect![3]] as Rect }));
        if (!edits.length) return;
        rememberModel(ctx.project.id, entry);
        setModelSource(ctx.setData, entry.id, editUv(entry.format, entry.source, edits));
    }

    function template() {
        if (!tex) return;
        const layer = newLayer(tex.w, tex.h, "UV Template");
        layer.px = templatePixels(geo, slot, tex.w, tex.h);
        remember(ctx.project.id, tex);
        updateTexture(ctx.setData, tex.id, t => {
            const index = t.layers.findIndex(l => l.id === t.active);
            const layers = t.layers.slice();
            layers.splice(index + 1, 0, layer);
            return { ...t, layers, active: layer.id };
        });
    }

    const rectFaces = selected.map(i => geo.faces[i]).filter(f => f && canResize(f));
    const javaSel = selected.some(i => geo.faces[i]?.ref?.kind === "java");

    return (
        <div style={{ height: "100%", display: "flex", flexDirection: "column", borderLeft: "1px solid var(--subBorder)", minWidth: 0 }} data-uv-view>
            <KeyActions map={{
                "uv.rotate": { run: rotate, enabled: () => javaSel },
                "uv.flip": { run: flip, enabled: () => rectFaces.length > 0 },
                "uv.template": { run: template, enabled: () => !!tex }
            }} />
            <div style={{ display: "flex", alignItems: "center", borderBottom: "1px solid var(--subBorder)", flexShrink: 0 }}>
                <IconButton name="redo" title="Rotate UV" disabled={!javaSel} data="uv-rotate" onClick={rotate} />
                <IconButton name="flipH" title="Flip UV" disabled={!rectFaces.length} data="uv-flip" onClick={flip} />
                <IconButton name="grid" title="UV Template Layer" disabled={!tex} data="uv-template" onClick={template} />
                <IconButton name="home" title="Fit" disabled={!zoom} data="uv-fit" onClick={() => setZoom(null)} />
                <span className="dim small" style={{ marginLeft: "auto", padding: "0 8px" }}>{w}×{h}</span>
            </div>
            <div ref={areaRef} data-uv-area data-zoom={scale} style={{ flex: 1, minHeight: 0, display: "flex", alignItems: "center", justifyContent: "center", overflow: "hidden", position: "relative", cursor: pan.current ? "grabbing" : undefined }}
                onPointerDown={e => {
                    if (e.button !== 1) return;
                    e.preventDefault();
                    e.currentTarget.setPointerCapture(e.pointerId);
                    pan.current = { x: e.clientX, y: e.clientY, ox: offset[0], oy: offset[1] };
                }}
                onPointerMove={e => {
                    const p = pan.current;
                    if (!p) return;
                    setZoom({ scale, offset: [p.ox + e.clientX - p.x, p.oy + e.clientY - p.y] });
                }}
                onPointerUp={e => { if (e.button === 1) pan.current = null; }}
                onAuxClick={e => e.preventDefault()}>
                <div style={{
                    position: "relative", ...size, flexShrink: 0, transform: `translate(${offset[0]}px, ${offset[1]}px)`, backgroundColor: checker.b,
                    backgroundImage: `conic-gradient(${checker.a} 25%, transparent 0 50%, ${checker.a} 0 75%, transparent 0)`,
                    backgroundSize: `${Math.max(2, scale * 2)}px ${Math.max(2, scale * 2)}px`, outline: "1px solid var(--primaryBorder)"
                }}>
                    <canvas ref={canvas} width={w} height={h} style={{ position: "absolute", inset: 0, ...size, imageRendering: "pixelated" }} />
                    <svg ref={svg} viewBox={`0 0 ${w} ${h}`} preserveAspectRatio="none" data-uv-svg
                        style={{ position: "absolute", inset: 0, ...size, overflow: "visible" }}
                        onPointerDown={down} onPointerMove={move} onPointerUp={up}>
                        {faces.map(({ f, i }) => {
                            const on = selected.includes(i);
                            return (
                                <polygon key={i} data-uv-face={i} points={f.poly.map(([u, v]) => `${u * w},${v * h}`).join(" ")}
                                    fill={on ? "rgba(120,190,255,.28)" : "rgba(0,0,0,0)"} stroke={on ? "#78beff" : "rgba(255,255,255,.75)"}
                                    strokeWidth={on ? 2 : 1} vectorEffect="non-scaling-stroke" style={{ cursor: f.ref ? "move" : "default" }}
                                    onPointerDown={e => f.ref ? downFace(e, i) : undefined} />
                            );
                        })}
                        {handles && [[handles[0], handles[1]], [handles[2], handles[1]], [handles[2], handles[3]], [handles[0], handles[3]]].map(([u, v], k) => (
                            <rect key={k} data-uv-corner={k} x={u * w - 5 / scale} y={v * h - 5 / scale} width={10 / scale} height={10 / scale}
                                fill="#78beff" stroke="#000" strokeWidth={1} vectorEffect="non-scaling-stroke" style={{ cursor: "nwse-resize" }}
                                onPointerDown={e => downCorner(e, k)} />
                        ))}
                    </svg>
                </div>
            </div>
        </div>
    );
}
