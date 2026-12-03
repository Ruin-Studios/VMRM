import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { api } from "./runtime";

export type MenuEntry =
    | { separator: true }
    | { separator?: false, label: string, shortcut?: string, action?: string, checked?: boolean, disabled?: boolean, danger?: boolean, run: () => void };

export type MenuState = { x: number, y: number, items: MenuEntry[] } | null;

function clean(items: MenuEntry[]) {
    const out: MenuEntry[] = [];
    for (const it of items) {
        if (it.separator && (!out.length || out[out.length - 1].separator)) continue;
        out.push(it);
    }
    while (out.length && out[out.length - 1].separator) out.pop();
    return out;
}

export function ContextMenu({ state, onClose }: { state: MenuState, onClose: () => void }) {
    const root = useRef<HTMLDivElement>(null);
    const [pos, setPos] = useState<{ x: number, y: number } | null>(null);

    useLayoutEffect(() => {
        if (!state) return setPos(null);
        const el = root.current;
        const r = el?.getBoundingClientRect();
        const w = r?.width ?? 0, h = r?.height ?? 0;
        setPos({ x: Math.max(0, Math.min(state.x, window.innerWidth - w - 2)), y: Math.max(0, Math.min(state.y, window.innerHeight - h - 2)) });
    }, [state]);

    useEffect(() => {
        if (!state) return;
        const down = (e: PointerEvent) => { if (!root.current?.contains(e.target as Node)) onClose(); };
        const key = (e: KeyboardEvent) => { if (e.key === "Escape") onClose(); };
        window.addEventListener("pointerdown", down, true);
        window.addEventListener("keydown", key);
        window.addEventListener("blur", onClose);
        return () => {
            window.removeEventListener("pointerdown", down, true);
            window.removeEventListener("keydown", key);
            window.removeEventListener("blur", onClose);
        };
    }, [state]);

    if (!state) return null;
    return createPortal(
        <div ref={root} className="menuDrop contextMenu" data-context-menu onContextMenu={e => e.preventDefault()}
            style={{ position: "fixed", left: pos?.x ?? state.x, top: pos?.y ?? state.y, visibility: pos ? "visible" : "hidden", zIndex: 1000 }}>
            {clean(state.items).map((item, i) => item.separator ? (
                <div key={i} className="menuSeparator" />
            ) : (
                <div key={i} className={"menuItem" + (item.disabled ? " disabled" : "")} data-menu-item={item.label}
                    style={item.danger && !item.disabled ? { color: "var(--danger)" } : undefined}
                    onClick={() => {
                        if (item.disabled) return;
                        onClose();
                        item.run();
                    }}>
                    <span className="menuCheck">{item.checked && <svg viewBox="0 0 448 512" width={10} height={10} style={{ fill: "currentColor" }}><path d="M438.6 105.4c12.5 12.5 12.5 32.8 0 45.3l-256 256c-12.5 12.5-32.8 12.5-45.3 0l-128-128c-12.5-12.5-12.5-32.8 0-45.3s32.8-12.5 45.3 0L160 338.7 393.4 105.4c12.5-12.5 32.8-12.5 45.3 0z" /></svg>}</span>
                    <span className="menuLabel">{item.label}</span>
                    {(item.shortcut || (item.action && api().keys.get(item.action).length > 0)) && <span className="menuShortcut">{item.shortcut ?? api().keys.get(item.action!).join(" / ")}</span>}
                </div>
            ))}
        </div>,
        document.body
    );
}

export function useContextMenu() {
    const [state, setState] = useState<MenuState>(null);
    const open = (e: { clientX: number, clientY: number, preventDefault: () => void, stopPropagation: () => void }, items: MenuEntry[]) => {
        e.preventDefault();
        e.stopPropagation();
        setState({ x: e.clientX, y: e.clientY, items });
    };
    return { open, menu: <ContextMenu state={state} onClose={() => setState(null)} /> };
}
