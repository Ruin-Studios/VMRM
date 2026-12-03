import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { normalize, textureUrl, type Texture } from "./layers";
import { Icon } from "./icons";

const LIMIT = 200;

function Thumb({ t }: { t: Texture }) {
    return <img src={textureUrl(normalize(t))} draggable={false} style={{ width: 16, height: 16, imageRendering: "pixelated", flexShrink: 0, objectFit: "contain" }} />;
}

export function useTreeDrop(onDrop: (doc: string) => void) {
    const [over, setOver] = useState(false);
    const ref = useRef<HTMLDivElement | null>(null);
    const drop = useRef(onDrop);
    drop.current = onDrop;
    useEffect(() => {
        const el = ref.current;
        if (!el) return;
        const handle = (e: Event) => { setOver(false); drop.current((e as CustomEvent<{ doc: string }>).detail.doc); };
        el.addEventListener("vmrm-tree-drop", handle);
        return () => el.removeEventListener("vmrm-tree-drop", handle);
    }, []);
    const props = {
        ref,
        onPointerEnter: () => setOver(!!document.body.dataset.treeDrag),
        onPointerLeave: () => setOver(false)
    };
    return { over, props };
}

export function TexturePicker({ textures, value, onPick, data }: {
    textures: Texture[], value: string | null, onPick: (id: string | null) => void, data?: string
}) {
    const [open, setOpen] = useState<{ x: number, y: number, w: number } | null>(null);
    const [query, setQuery] = useState("");
    const [cursor, setCursor] = useState(0);
    const button = useRef<HTMLDivElement>(null);
    const pop = useRef<HTMLDivElement>(null);
    const list = useRef<HTMLDivElement>(null);
    const current = value ? textures.find(t => t.id === value) ?? null : null;
    const words = query.toLowerCase().split(/\s+/).filter(Boolean);
    const hits = textures.filter(t => words.every(w => t.path.includes(w)));
    const shown: (Texture | null)[] = [...(words.length ? [] : [null]), ...hits.slice(0, LIMIT)];

    useEffect(() => {
        if (!open) return;
        const away = (e: PointerEvent) => {
            if (!pop.current?.contains(e.target as Node) && !button.current?.contains(e.target as Node)) setOpen(null);
        };
        window.addEventListener("pointerdown", away, true);
        return () => window.removeEventListener("pointerdown", away, true);
    }, [open]);

    useEffect(() => {
        list.current?.querySelector(`[data-pick-index="${cursor}"]`)?.scrollIntoView({ block: "nearest" });
    }, [cursor]);

    function show() {
        if (open) return setOpen(null);
        const r = button.current!.getBoundingClientRect();
        const w = Math.max(r.width, 260);
        setQuery("");
        setCursor(Math.max(0, current ? shownIndex(current.id) : 0));
        setOpen({ x: Math.min(r.left, window.innerWidth - w - 4), y: r.bottom + 2, w });
    }

    function shownIndex(id: string) {
        return [null, ...textures].findIndex(t => t?.id === id);
    }

    function choose(t: Texture | null) {
        onPick(t?.id ?? null);
        setOpen(null);
    }

    const maxH = open ? Math.max(120, Math.min(320, window.innerHeight - open.y - 8)) : 0;

    return (
        <>
            <div ref={button} data-pick={data} onClick={show} title={current?.path ?? ""}
                style={{
                    flex: 1, minWidth: 0, height: 22, display: "flex", alignItems: "center", gap: 5, padding: "0 6px", cursor: "pointer",
                    backgroundColor: "var(--subSubBackground)", border: "1px solid var(--primaryBorder)", fontSize: 12
                }}>
                {current ? <Thumb t={current} /> : null}
                <span style={{ flex: 1, minWidth: 0, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap", direction: "rtl", textAlign: "left" }}><bdi>{current ? current.path : "-"}</bdi></span>
                <Icon name="chevronDown" size={9} color="var(--darkText)" />
            </div>
            {open && createPortal(
                <div ref={pop} data-pick-menu style={{
                    position: "fixed", left: open.x, top: open.y, width: open.w, zIndex: 50, display: "flex", flexDirection: "column",
                    backgroundColor: "var(--subBackground)", border: "1px solid var(--primaryBorder)", boxShadow: "0 4px 14px rgba(0,0,0,.35)"
                }}>
                    <div style={{ display: "flex", alignItems: "center", gap: 6, padding: "0 8px", height: 26, borderBottom: "1px solid var(--subBorder)" }}>
                        <Icon name="search" size={11} color="var(--darkText)" />
                        <input autoFocus spellCheck={false} value={query} data-pick-search
                            onChange={e => { setQuery(e.target.value); setCursor(0); }}
                            onKeyDown={e => {
                                if (e.key === "ArrowDown") { e.preventDefault(); setCursor(c => Math.min(shown.length - 1, c + 1)); }
                                else if (e.key === "ArrowUp") { e.preventDefault(); setCursor(c => Math.max(0, c - 1)); }
                                else if (e.key === "Enter") { e.preventDefault(); if (shown[cursor] !== undefined) choose(shown[cursor]); }
                                else if (e.key === "Escape") { e.preventDefault(); setOpen(null); }
                                e.stopPropagation();
                            }}
                            style={{ flex: 1, minWidth: 0, background: "none", border: "none", outline: "none", font: "inherit", fontSize: 12 }} />
                        <span className="dim small">{hits.length}</span>
                    </div>
                    <div ref={list} style={{ maxHeight: maxH, overflowY: "auto" }}>
                        {shown.map((t, i) => (
                            <div key={t?.id ?? "-"} data-pick-index={i} data-pick-path={t?.path ?? ""}
                                onPointerEnter={() => setCursor(i)} onClick={() => choose(t)}
                                style={{
                                    display: "flex", alignItems: "center", gap: 6, height: 22, padding: "0 8px", cursor: "pointer", fontSize: 12,
                                    backgroundColor: i === cursor ? "var(--chosenWindowButtonBackground)" : t?.id === value ? "var(--subSubBackground)" : "transparent",
                                    color: i === cursor ? "var(--stressText)" : undefined
                                }}>
                                {t ? <Thumb t={t} /> : <span style={{ width: 16 }} />}
                                <span style={{ flex: 1, minWidth: 0, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{t ? t.path : "-"}</span>
                            </div>
                        ))}
                    </div>
                </div>,
                document.body
            )}
        </>
    );
}
