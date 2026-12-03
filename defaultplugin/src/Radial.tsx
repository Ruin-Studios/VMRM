import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { SvgIcon, svgs } from "./icons";

export type RadialItem = { id: string, title: string, icon?: string, color?: string, on?: boolean };
export type RadialPage = { name: string, items: RadialItem[] };

const ITEM = 30;
const RING = 12;

export function checkerBg(color: string) {
    return {
        backgroundColor: "#ffffff",
        backgroundImage: `linear-gradient(${color}, ${color}), conic-gradient(#cfcfcf 25%, transparent 0 50%, #cfcfcf 0 75%, transparent 0)`,
        backgroundSize: "100% 100%, 8px 8px"
    };
}

function positions(n: number) {
    const out: [number, number][] = [];
    const inner = Math.min(n, RING);
    const r1 = Math.max(58, inner * (ITEM + 6) / (2 * Math.PI));
    for (let i = 0; i < inner; i++) {
        const a = -Math.PI / 2 + i * 2 * Math.PI / inner;
        out.push([Math.cos(a) * r1, Math.sin(a) * r1]);
    }
    const outer = n - inner;
    const r2 = Math.max(r1 + ITEM + 8, outer * (ITEM + 6) / (2 * Math.PI));
    for (let i = 0; i < outer; i++) {
        const a = -Math.PI / 2 + (i + .5) * 2 * Math.PI / outer;
        out.push([Math.cos(a) * r2, Math.sin(a) * r2]);
    }
    return out;
}

export function Radial({ x, y, pages, page, setPage, onPick, onClose, dragButton }: {
    x: number,
    y: number,
    pages: RadialPage[],
    page: number,
    setPage: (page: number) => void,
    onPick: (item: RadialItem) => void,
    onClose: () => void,
    dragButton: boolean
}) {
    const [hover, setHover] = useState<string | null>(null);
    const moved = useRef(false);
    const current = pages[Math.max(0, Math.min(pages.length - 1, page))] ?? { name: "", items: [] };
    const items = current.items.slice(0, 28);
    const pos = positions(items.length);
    const extent = Math.max(70, ...pos.map(([a, b]) => Math.hypot(a, b))) + ITEM;
    const cx = Math.max(extent, Math.min(window.innerWidth - extent, x));
    const cy = Math.max(extent, Math.min(window.innerHeight - extent, y));
    const state = useRef({ items, onPick, onClose, setPage, page, pages: pages.length });
    state.current = { items, onPick, onClose, setPage, page, pages: pages.length };

    useEffect(() => {
        function key(e: KeyboardEvent) {
            if (e.key === "Escape") state.current.onClose();
        }
        function move() {
            moved.current = true;
        }
        function up(e: PointerEvent) {
            if (!dragButton || e.button !== 2) return;
            const el = (document.elementFromPoint(e.clientX, e.clientY) as HTMLElement | null)?.closest("[data-radial-item]") as HTMLElement | null;
            const item = el && state.current.items.find(i => i.id === el.dataset.radialItem);
            if (item) {
                state.current.onPick(item);
                state.current.onClose();
            }
        }
        window.addEventListener("keydown", key);
        window.addEventListener("pointermove", move);
        window.addEventListener("pointerup", up);
        return () => {
            window.removeEventListener("keydown", key);
            window.removeEventListener("pointermove", move);
            window.removeEventListener("pointerup", up);
        };
    }, []);

    function turn(d: number) {
        const s = state.current;
        if (s.pages < 2) return;
        s.setPage((s.page + d + s.pages) % s.pages);
    }

    return createPortal(
        <div data-radial style={{ position: "fixed", inset: 0, zIndex: 1000 }}
            onPointerDown={e => { if (e.target === e.currentTarget) onClose(); }}
            onContextMenu={e => e.preventDefault()}
            onWheel={e => turn(e.deltaY > 0 ? 1 : -1)}>
            <div style={{ position: "absolute", left: cx, top: cy, width: 0, height: 0 }}>
                <div style={{
                    position: "absolute", left: -38, top: -38, width: 76, height: 76, borderRadius: "50%",
                    backgroundColor: "var(--subSubBackground)", border: "1px solid var(--primaryBorder)",
                    boxShadow: "0 4px 16px rgba(0,0,0,.35)", display: "flex", flexDirection: "column",
                    alignItems: "center", justifyContent: "center", gap: 2
                }}>
                    <span data-radial-page={current.name} style={{ fontSize: 11, fontWeight: 100, maxWidth: 60, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap", color: "var(--stressText)" }}>{current.name}</span>
                    {pages.length > 1 && (
                        <div style={{ display: "flex", gap: 6 }}>
                            <div title="Previous" data-radial-prev onClick={() => turn(-1)} style={{ padding: 3 }}><SvgIcon svg={svgs.chevronLeft} size={9} color="var(--darkText)" /></div>
                            <span style={{ fontSize: 9, color: "var(--darkText)" }}>{page + 1}/{pages.length}</span>
                            <div title="Next" data-radial-next onClick={() => turn(1)} style={{ padding: 3 }}><SvgIcon svg={svgs.chevronRight} size={9} color="var(--darkText)" /></div>
                        </div>
                    )}
                </div>
                {items.map((item, i) => {
                    const [dx, dy] = pos[i];
                    const h = hover === item.id;
                    return (
                        <div key={item.id + i} title={item.title} data-radial-item={item.id}
                            onPointerEnter={() => setHover(item.id)} onPointerLeave={() => setHover(null)}
                            onClick={() => { onPick(item); onClose(); }}
                            style={{
                                position: "absolute", left: dx - ITEM / 2, top: dy - ITEM / 2, width: ITEM, height: ITEM, borderRadius: "50%",
                                display: "flex", alignItems: "center", justifyContent: "center", boxSizing: "border-box",
                                border: "2px solid " + (item.on ? "var(--stressText)" : h ? "var(--chosenWindowButtonBackground)" : "var(--primaryBorder)"),
                                boxShadow: "0 2px 8px rgba(0,0,0,.3)",
                                transform: h ? "scale(1.18)" : "none", transition: "transform .1s",
                                ...(item.color ? checkerBg(item.color) : { backgroundColor: "var(--subSubBackground)" })
                            }}>
                            {item.icon && <SvgIcon svg={item.icon} size={13} color={h || item.on ? "var(--stressText)" : "var(--subText)"} />}
                        </div>
                    );
                })}
                {hover && (
                    <div style={{ position: "absolute", left: 0, top: extent - ITEM / 2 + 4, transform: "translateX(-50%)", padding: "2px 8px", fontSize: 11, whiteSpace: "nowrap", backgroundColor: "var(--decorationBackground)", border: "1px solid var(--primaryBorder)" }}>
                        {items.find(i => i.id === hover)?.title}
                    </div>
                )}
            </div>
        </div>,
        document.body
    );
}
