import { useCallback, useRef, useState } from "react";
import { allKeyActions, bindingsOf, combo, detectedLayout, displayBinding, keyLabel, keyLayout, keyMode, keyName, loneModifier, MODS, MOUSE, pluginActions, setBindings, setKeyMode, split, type KeyEntry } from "../system/keys";
import { projectTypes } from "../system/plugin/loader";
import { settings, updateSettings } from "../system/settings";
import { useStore } from "../system/store";
import { Icons } from "../ui/icons";
import { BarButton } from "../ui/common";

type Cap = { k?: string, label?: string, w: number, h?: number, off?: boolean };

const letters = (s: string) => s.split("").map((k): Cap => ({ k, w: 1 }));

const MAIN: Cap[][] = [
    [{ k: "Escape", label: "Esc", w: 1 }, { w: 1 }, ...[1, 2, 3, 4].map((n): Cap => ({ k: "F" + n, w: 1 })), { w: .5 },
        ...[5, 6, 7, 8].map((n): Cap => ({ k: "F" + n, w: 1 })), { w: .5 }, ...[9, 10, 11, 12].map((n): Cap => ({ k: "F" + n, w: 1 }))],
    [...letters("`1234567890-="), { k: "Backspace", label: "⌫", w: 2 }],
    [{ k: "Tab", w: 1.5 }, ...letters("QWERTYUIOP[]"), { k: "\\", w: 1.5 }],
    [{ k: "CapsLock", label: "Caps", w: 1.75, off: true }, ...letters("ASDFGHJKL;'"), { k: "Enter", w: 2.25 }],
    [{ k: "Shift", w: 2.25 }, ...letters("ZXCVBNM,./"), { k: "Shift", w: 2.75 }],
    [{ k: "Ctrl", w: 1.5 }, { label: "Win", w: 1.25, off: true }, { k: "Alt", w: 1.25 }, { k: "Space", w: 7 },
        { k: "Alt", w: 1.25 }, { label: "Win", w: 1.25, off: true }, { k: "Ctrl", w: 1.5 }]
];

const JIS: Cap[][] = [
    MAIN[0],
    [{ label: "半/全", w: 1, off: true }, ...letters("1234567890-="), { k: "¥", w: 1 }, { k: "Backspace", label: "⌫", w: 1 }],
    [{ k: "Tab", w: 1.5 }, ...letters("QWERTYUIOP[]"), { k: "Enter", w: 1.5, h: 2 }],
    [{ k: "CapsLock", label: "英数", w: 1.5, off: true }, ...letters("ASDFGHJKL;'\\")],
    [{ k: "Shift", w: 2.25 }, ...letters("ZXCVBNM,./_"), { k: "Shift", w: 1.75 }],
    [{ k: "Ctrl", w: 1.5 }, { label: "Win", w: 1.25, off: true }, { k: "Alt", w: 1.25 }, { k: "NonConvert", label: "無変換", w: 1.25 },
        { k: "Space", w: 4.5 }, { k: "Convert", label: "変換", w: 1.25 }, { k: "KanaMode", label: "かな", w: 1.25 }, { k: "Alt", w: 1.25 }, { k: "Ctrl", w: 1.5 }]
];

const NAV: Cap[][] = [
    [{ w: 3 }],
    [{ k: "Insert", label: "Ins", w: 1 }, { k: "Home", w: 1 }, { k: "PageUp", label: "PgUp", w: 1 }],
    [{ k: "Delete", label: "Del", w: 1 }, { k: "End", w: 1 }, { k: "PageDown", label: "PgDn", w: 1 }],
    [{ w: 3 }],
    [{ w: 1 }, { k: "ArrowUp", label: "↑", w: 1 }, { w: 1 }],
    [{ k: "ArrowLeft", label: "←", w: 1 }, { k: "ArrowDown", label: "↓", w: 1 }, { k: "ArrowRight", label: "→", w: 1 }]
];

function conflicts(list: KeyEntry[]) {
    const bad = new Set<string>();
    const byCtx = new Map<string, KeyEntry[]>();
    const live = list.filter(a => !a.fixed);
    const global = live.filter(a => a.context === "Project");
    for (const a of live) if (a.context !== "Project") byCtx.set(a.context!, [...(byCtx.get(a.context!) ?? []), a]);
    if (!byCtx.size) byCtx.set("Project", global);
    else for (const [k, v] of byCtx) byCtx.set(k, [...global, ...v]);
    for (const group of byCtx.values()) {
        if (group.length < 2) continue;
        const g = group[0].group;
        if (g && group.every(a => a.group === g && a.plugin === group[0].plugin)) continue;
        group.forEach(a => bad.add(a.id));
    }
    return bad;
}

export function KeySettings() {
    const s = useStore(settings);
    useStore(pluginActions);
    useStore(projectTypes);
    useStore(detectedLayout);
    const layout = keyLayout();
    const actions = allKeyActions();
    const contexts = [...new Set(actions.map(a => a.context!))];
    const [held, setHeld] = useState<string[]>([]);
    const [sel, setSel] = useState<string | null>(null);
    const [scope, setScope] = useState<string | null>(null);
    const [adding, setAdding] = useState(false);
    const [query, setQuery] = useState("");
    const [width, setWidth] = useState(900);
    const observer = useRef<ResizeObserver | null>(null);
    const measure = useCallback((el: HTMLDivElement | null) => {
        observer.current?.disconnect();
        if (!el) return;
        const box = el.parentElement!;
        const update = () => setWidth(Math.min(1160, box.clientWidth - 24));
        observer.current = new ResizeObserver(update);
        observer.current.observe(box);
        update();
    }, []);
    const stacked = width / 22 < 30;

    const inScope = (a: KeyEntry) => !scope || a.context === scope || a.context === "Project";
    const shown = actions.filter(inScope);
    const map = new Map<string, KeyEntry[]>();
    for (const a of shown) for (const b of bindingsOf(a.id, a.keys)) {
        const k = b.toLowerCase();
        map.set(k, [...(map.get(k) ?? []), a]);
    }

    const isModKey = (k: string) => (MODS as readonly string[]).includes(k);
    const bind = (key: string) => isModKey(key) ? combo(held.filter(x => x !== key), key) : combo(held, key);
    const at = (key: string) => map.get(bind(key).toLowerCase()) ?? [];
    const lone = useRef("");
    const comboHas = (mod: string) => [...map.keys()].some(k => split(k).mods.map(x => x.toLowerCase()).includes(mod.toLowerCase()));

    function toggleMod(m: string) {
        setHeld(h => h.includes(m) ? h.filter(x => x !== m) : [...h, m]);
    }

    function clickMod(m: string) {
        if (sel && !isModKey(sel)) { toggleMod(m); return; }
        setAdding(false);
        setQuery("");
        if (sel === m) { setSel(null); return; }
        setHeld([]);
        setSel(m);
    }

    function pick(key: string, mods?: string[]) {
        if (mods && mods.length) setHeld(mods);
        else if (sel && isModKey(sel)) setHeld(h => [...new Set([...h, sel])]);
        setSel(key);
        setAdding(false);
        setQuery("");
    }

    const unit = Math.max(20, Math.min(52, stacked ? width / 15 : width / 22));
    const rowH = Math.round(unit * .92);
    const named = unit >= 40;

    function cap(c: Cap, i: number) {
        const span = Math.round(c.w * 4);
        if (!c.k && !c.label) return <span key={i} style={{ gridColumn: `span ${span}` }} />;
        const text = c.label ?? keyLabel(c.k!);
        const isMod = !!c.k && (MODS as readonly string[]).includes(c.k);
        const list = c.k ? at(c.k) : [];
        const bad = conflicts(list).size > 0;
        const on = isMod ? held.includes(c.k!) || sel === c.k : sel === c.k;
        const hint = isMod && !held.includes(c.k!) && comboHas(c.k!);
        const room = unit * c.w - 8;
        const wide = [...text].reduce((n, ch) => n + (ch.charCodeAt(0) > 127 ? 1.05 : .7), 0);
        const size = Math.max(8, Math.min(unit * .34, room / Math.max(1, wide)));
        return (
            <div key={i} style={{ gridColumn: `span ${span}`, gridRow: c.h ? `span ${c.h}` : undefined, padding: 1.5, minWidth: 0 }}>
                <div data-key={c.k ?? ""} data-bound={list.length || undefined}
                    title={list.map(a => a.context + " · " + (a.section ? a.section + " · " : "") + a.title).join("\n") || undefined}
                    onClick={() => { if (c.off || !c.k) return; if (isMod) clickMod(c.k); else pick(c.k); }}
                    style={{
                        height: c.h ? rowH * c.h + 3 * (c.h - 1) : rowH, boxSizing: "border-box", padding: "2px 4px", display: "flex", flexDirection: "column", justifyContent: "space-between",
                        border: "1px solid " + (bad ? "var(--danger)" : list.length || hint ? "var(--accent)" : "var(--subBorder)"),
                        backgroundColor: on ? "var(--chosenWindowButtonBackground)" : list.length ? "var(--subBackground)" : "var(--subSubBackground)",
                        color: on || list.length ? "var(--stressText)" : "var(--darkText)",
                        opacity: c.off ? .35 : 1, cursor: c.off ? "default" : "pointer", overflow: "hidden", position: "relative"
                    }}>
                    <span style={{ fontSize: size, lineHeight: 1.1, whiteSpace: "nowrap" }}>{text}</span>
                    {named ? (
                        <span style={{ fontSize: Math.max(8, unit * .2), lineHeight: 1.15, whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis", color: bad ? "var(--danger)" : "var(--primaryText)" }}>
                            {list.map(a => a.title).join(" · ")}
                        </span>
                    ) : list.length > 0 && (
                        <span style={{ display: "flex", gap: 2 }}>
                            {list.slice(0, 4).map(a => <span key={a.id} style={{ width: 4, height: 4, backgroundColor: bad ? "var(--danger)" : "var(--accent)" }} />)}
                        </span>
                    )}
                </div>
            </div>
        );
    }

    function grid(rows: Cap[][], units: number) {
        return (
            <div style={{ display: "grid", gridTemplateColumns: `repeat(${units * 4}, ${unit / 4}px)`, gridAutoRows: rowH + 3 }}>
                {rows.flatMap((r, y) => r.map((c, x) => cap(c, y * 100 + x)))}
            </div>
        );
    }

    function mouseDown(e: React.MouseEvent) {
        e.preventDefault();
        const t = (e.target as HTMLElement).closest("[data-key]")?.getAttribute("data-key");
        const name = e.button === 1 ? "Middle" : e.button === 2 ? "Right" : t === "Wheel" ? "Wheel" : t === "Middle" ? "Middle" : t === "Right" ? "Right" : "Left";
        pick(name, mods(e));
    }

    function mods(e: { ctrlKey: boolean, shiftKey: boolean, altKey: boolean, metaKey: boolean }) {
        const m: string[] = [];
        if (e.ctrlKey || e.metaKey) m.push("Ctrl");
        if (e.shiftKey) m.push("Shift");
        if (e.altKey) m.push("Alt");
        return m;
    }

    function part(name: string) {
        const list = at(name);
        const on = sel === name;
        return {
            "data-key": name,
            "data-bound": list.length || undefined,
            fill: on ? "var(--chosenWindowButtonBackground)" : list.length ? "var(--subBackground)" : "var(--subSubBackground)",
            stroke: list.length ? "var(--accent)" : "var(--primaryBorder)",
            strokeWidth: 1.2,
            style: { cursor: "pointer" } as React.CSSProperties,
            children: <title>{name + (list.length ? "\n" + list.map(a => a.context + " · " + a.title).join("\n") : "")}</title>
        };
    }

    const markFill = (name: string) => sel === name || at(name).length ? "var(--stressText)" : "var(--darkText)";

    const mouse = (
        <div data-mouse onMouseDown={mouseDown} onContextMenu={e => e.preventDefault()}
            onWheel={e => pick("Wheel", mods(e))}
            style={{ width: unit * 2.8, flexShrink: 0, alignSelf: "flex-end", userSelect: "none" }}>
            <svg viewBox="0 0 100 172" width="100%" style={{ display: "block", overflow: "visible" }}>
                <path fill="var(--subSubBackground)" stroke="var(--primaryBorder)" strokeWidth={1.2}
                    d="M8,74 L92,74 L92,118 C92,150 74,170 50,170 C26,170 8,150 8,118 Z" />
                <path {...part("Left")} d="M8,72 L8,62 C8,24 24,2 48.5,2 L48.5,72 Z" />
                <path {...part("Right")} d="M51.5,72 L51.5,2 C76,2 92,24 92,62 L92,72 Z" />
                <rect {...part("Middle")} x={42} y={16} width={16} height={30} rx={8} />
                {[22, 27, 32, 37, 42].map(y => <line key={y} x1={45} x2={55} y1={y - 2} y2={y - 2} stroke="var(--primaryBorder)" strokeWidth={1} pointerEvents="none" />)}
                <path {...part("Wheel")} d="M44,12 L50,5 L56,12 Z M44,50 L50,57 L56,50 Z" />
                <text x={27} y={44} fontSize={13} textAnchor="middle" fill={markFill("Left")} pointerEvents="none">L</text>
                <text x={73} y={44} fontSize={13} textAnchor="middle" fill={markFill("Right")} pointerEvents="none">R</text>
            </svg>
        </div>
    );

    const current = sel ? bind(sel) : "";
    const shownCurrent = current ? displayBinding(current) : "";
    const here = sel ? at(sel) : [];
    const bad = conflicts(here);
    const overridden = Object.keys(s.keys).length > 0 || Object.keys(s.keyModes).length > 0;
    const candidates = actions.filter(a => !a.fixed && !here.some(h => h.id === a.id) && inScope(a)
        && (a.title + " " + a.context + " " + (a.section ?? "")).toLowerCase().includes(query.toLowerCase()));

    function remove(a: KeyEntry) {
        setBindings(a.id, bindingsOf(a.id, a.keys).filter(b => b.toLowerCase() !== current.toLowerCase()));
    }

    function add(a: KeyEntry) {
        setBindings(a.id, [...bindingsOf(a.id, a.keys), current]);
        setAdding(false);
        setQuery("");
    }

    function reset(a: KeyEntry) {
        setBindings(a.id, null);
    }

    const chip = (text: string, on: boolean, click: () => void, data: string) => (
        <span key={data} data-key-scope={data} onClick={click} style={{
            padding: "2px 8px", fontSize: 11, cursor: "pointer", border: "1px solid var(--subBorder)",
            backgroundColor: on ? "var(--chosenWindowButtonBackground)" : "transparent", color: on ? "var(--stressText)" : "var(--primaryText)"
        }}>{text}</span>
    );

    return (
        <div data-key-settings>
            <div className="pageBar" style={{ display: "flex", alignItems: "center", paddingRight: 0 }}>
                <span style={{ flex: 1 }}>Keys</span>
                {(["us", "jis"] as const).map(l => (
                    <span key={l} data-key-layout={l} title={l === "jis" ? "Japanese" : "US"} onClick={() => updateSettings({ keyLayout: l })} style={{
                        padding: "1px 6px", marginRight: 4, fontSize: 11, cursor: "pointer", border: "1px solid var(--subBorder)",
                        backgroundColor: layout === l ? "var(--chosenWindowButtonBackground)" : "transparent", color: layout === l ? "var(--stressText)" : "var(--darkText)"
                    }}>{l.toUpperCase()}</span>
                ))}
                {overridden && <BarButton title="Reset All" data-action="keys-reset" onClick={() => updateSettings({ keys: {}, keyModes: {} })}><Icons.reload size={12} /></BarButton>}
            </div>
            <div style={{ display: "flex", flexWrap: "wrap", gap: 4, padding: "8px 12px 0" }}>
                {chip("All", !scope, () => setScope(null), "all")}
                {contexts.map(c => chip(c, scope === c, () => setScope(c), c))}
            </div>
            <div tabIndex={0} data-keyboard
                onKeyDown={e => {
                    e.preventDefault();
                    e.stopPropagation();
                    const k = keyName(e.code, e.key);
                    if (!k) { setHeld(mods(e)); lone.current = loneModifier(e.code); return; }
                    lone.current = "";
                    setHeld(mods(e));
                    setSel(k);
                    setAdding(false);
                }}
                onKeyUp={e => {
                    const m = loneModifier(e.code);
                    if (!m || lone.current !== m) { lone.current = ""; return; }
                    lone.current = "";
                    setHeld(mods(e).filter(x => x !== m));
                    setSel(m);
                    setAdding(false);
                }}
                style={{ padding: "8px 12px", outline: "none" }}>
                <div ref={measure} style={{ display: "flex", flexWrap: stacked ? "wrap" : "nowrap", gap: unit * .3, alignItems: "flex-end", maxWidth: 1160 }}>
                    <div style={{ flexBasis: stacked ? "100%" : undefined }}>{grid(layout === "jis" ? JIS : MAIN, 15)}</div>
                    {grid(stacked ? [NAV[1], NAV[2], NAV[4], NAV[5]] : NAV, 3)}
                    {mouse}
                </div>
            </div>
            {sel && (
                <div data-key-detail style={{ padding: "0 12px 10px", maxWidth: 1160, boxSizing: "border-box" }}>
                    <div style={{ display: "flex", alignItems: "center", gap: 4, minHeight: 28, borderBottom: "1px solid var(--subBorder)" }}>
                        {shownCurrent.split("+").map((p, i) => (
                            <span key={i} style={{ padding: "1px 6px", fontSize: 12, border: "1px solid var(--primaryBorder)", color: "var(--stressText)" }}>{p}</span>
                        ))}
                        <span style={{ flex: 1 }} />
                        {!MOUSE.includes(sel) && <BarButton title="Add" data-action="key-add" onClick={() => setAdding(!adding)}><Icons.plus size={12} /></BarButton>}
                    </div>
                    {contexts.filter(c => here.some(a => a.context === c)).map(c => (
                        <div key={c} style={{ display: "flex", borderBottom: "1px solid var(--subBorder)" }}>
                            <span className="dim small" style={{ width: 90, flexShrink: 0, padding: "6px 0" }}>{c}</span>
                            <div style={{ flex: 1, minWidth: 0 }}>
                                {here.filter(a => a.context === c).map(a => (
                                    <div key={a.id} data-key-action={a.id} style={{ display: "flex", alignItems: "center", gap: 6, minHeight: 26 }}>
                                        {a.section && <span className="dim small" style={{ width: 80, flexShrink: 0 }}>{a.section}</span>}
                                        <span style={{ flex: 1, fontSize: 13, color: bad.has(a.id) ? "var(--danger)" : undefined }}>{a.title}</span>
                                        {a.fixed ? <span title="Fixed" style={{ color: "var(--darkText)", padding: "0 6px" }}><Icons.lock size={10} /></span> : <>
                                            {a.modes && !MOUSE.includes(split(current).key) && (
                                                <span data-key-mode={keyMode(a.id, current)} style={{ display: "flex", border: "1px solid var(--subBorder)" }}>
                                                    {(["toggle", "hold"] as const).map(m => {
                                                        const chosen = keyMode(a.id, current) === m;
                                                        return (
                                                            <span key={m} data-key-mode-option={m} title={m === "toggle" ? "Toggle" : "Hold"} onClick={() => setKeyMode(a.id, current, m)}
                                                                style={{ padding: "3px 6px", cursor: "pointer", display: "flex", backgroundColor: chosen ? "var(--chosenWindowButtonBackground)" : "transparent", color: chosen ? "var(--stressText)" : "var(--darkText)" }}>
                                                                {m === "toggle" ? <Icons.toggle size={12} /> : <Icons.hold size={11} />}
                                                            </span>
                                                        );
                                                    })}
                                                </span>
                                            )}
                                            {(s.keys[a.id] || s.keyModes[a.id]) && <BarButton title="Reset" onClick={() => reset(a)}><Icons.reload size={10} /></BarButton>}
                                            <BarButton title="Remove" data-action="key-remove" onClick={() => remove(a)}><Icons.close size={10} /></BarButton>
                                        </>}
                                    </div>
                                ))}
                            </div>
                        </div>
                    ))}
                    {adding && (
                        <div data-key-candidates style={{ borderBottom: "1px solid var(--subBorder)", padding: "6px 0" }}>
                            <input className="textInput" autoFocus value={query} spellCheck={false} data-field="key-search"
                                onChange={e => setQuery(e.target.value)}
                                onKeyDown={e => { e.stopPropagation(); if (e.key === "Escape") setAdding(false); }}
                                style={{ width: "100%", height: 24, boxSizing: "border-box", marginBottom: 4 }} />
                            <div style={{ maxHeight: 220, overflowY: "auto" }}>
                                {contexts.filter(c => candidates.some(a => a.context === c)).map(c => (
                                    <div key={c} style={{ display: "flex" }}>
                                        <span className="dim small" style={{ width: 90, flexShrink: 0, padding: "4px 0" }}>{c}</span>
                                        <div style={{ flex: 1, minWidth: 0 }}>
                                            {candidates.filter(a => a.context === c).map(a => (
                                                <div key={a.id} className="listElement" data-key-candidate={a.id} onClick={() => add(a)}
                                                    style={{ minHeight: 22, display: "flex", alignItems: "center", gap: 8 }}>
                                                    {a.section && <span className="dim small" style={{ width: 80, flexShrink: 0 }}>{a.section}</span>}
                                                    <span style={{ flex: 1 }}>{a.title}</span>
                                                    <span className="dim small">{bindingsOf(a.id, a.keys).map(displayBinding).join(" / ")}</span>
                                                </div>
                                            ))}
                                        </div>
                                    </div>
                                ))}
                            </div>
                        </div>
                    )}
                </div>
            )}
        </div>
    );
}
