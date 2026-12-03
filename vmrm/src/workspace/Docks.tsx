import { useRef, useState, type ReactNode } from "react";
import type { Panel, WorkspaceContext } from "vmrm-sdk";
import type { PanelDock, PanelState, Workspace } from "../system/projects";
import { Icons } from "../ui/icons";
import { ErrorBoundary, PluginIcon } from "../ui/common";

export type PanelDef = Panel<unknown>;

export function panelState(ws: Workspace, defs: PanelDef[], id: string): PanelState {
    const def = defs.find(d => d.id === id)!;
    return ws.panels[id] ?? { dock: def.dock, order: defs.indexOf(def) };
}

export function movePanel(ws: Workspace, defs: PanelDef[], id: string, dock: PanelDock, before?: string): Workspace {
    const panels = { ...ws.panels };
    const list = defs
        .map(d => d.id)
        .filter(pid => pid !== id && panelState(ws, defs, pid).dock === dock)
        .sort((a, b) => panelState(ws, defs, a).order - panelState(ws, defs, b).order);
    const i = before ? list.indexOf(before) : -1;
    list.splice(i < 0 ? list.length : i, 0, id);
    list.forEach((pid, order) => {
        panels[pid] = { ...panelState(ws, defs, pid), dock, order, prev: undefined };
    });
    return { ...ws, panels };
}

export type DragState = { id: string, title: string, x: number, y: number, active: boolean };
export type DropTarget = { dock: PanelDock, before?: string };

export function usePanelDrag(onDrop: (id: string, target: DropTarget) => void) {
    const [drag, setDrag] = useState<DragState | null>(null);
    const [target, setTarget] = useState<DropTarget | null>(null);
    const dropRef = useRef(onDrop);
    dropRef.current = onDrop;

    function begin(e: React.PointerEvent, id: string, title: string) {
        if (e.button !== 0) return;
        const sx = e.clientX, sy = e.clientY;
        let current: DragState = { id, title, x: sx, y: sy, active: false };
        let over: DropTarget | null = null;
        setDrag(current);
        function move(m: PointerEvent) {
            const active = current.active || Math.hypot(m.clientX - sx, m.clientY - sy) > 5;
            current = { ...current, x: m.clientX, y: m.clientY, active };
            setDrag(current);
            if (!active) return;
            const el = document.elementFromPoint(m.clientX, m.clientY) as HTMLElement | null;
            const zone = el?.closest("[data-drop]") as HTMLElement | null;
            if (!zone) {
                over = null;
            } else {
                const dock = zone.dataset.drop as PanelDock;
                const list = Array.from(zone.querySelectorAll<HTMLElement>("[data-panel]")).filter(p => p.closest("[data-drop]") === zone);
                const vertical = dock !== "bottom";
                let before: string | undefined;
                for (const p of list) {
                    const r = p.getBoundingClientRect();
                    const mid = vertical ? r.top + r.height / 2 : r.left + r.width / 2;
                    if ((vertical ? m.clientY : m.clientX) < mid) { before = p.dataset.panel; break; }
                }
                if (before === id) {
                    const i = list.findIndex(p => p.dataset.panel === id);
                    before = list[i + 1]?.dataset.panel;
                }
                over = { dock, before };
            }
            setTarget(over);
        }
        function up() {
            window.removeEventListener("pointermove", move);
            window.removeEventListener("pointerup", up);
            if (current.active && over) dropRef.current(id, over);
            setDrag(null);
            setTarget(null);
        }
        window.addEventListener("pointermove", move);
        window.addEventListener("pointerup", up);
    }

    return { drag, target, begin };
}

export function PanelFrame({ def, state, dock, ctx, onHeaderDown, onToggle, onPopOut, highlight, onResize }: {
    def: PanelDef,
    state: PanelState,
    dock: PanelDock,
    ctx: WorkspaceContext<unknown>,
    onHeaderDown: (e: React.PointerEvent) => void,
    onToggle: () => void,
    onPopOut: () => void,
    highlight: boolean,
    onResize?: (e: React.PointerEvent) => void
}) {
    const C = def.Component;
    return (
        <div className={"panel" + (state.collapsed ? " collapsed" : "") + (highlight ? " dropBefore" : "")} data-panel={def.id}
            style={state.collapsed ? undefined : { flexGrow: state.grow ?? 1 }}>
            <div className="panelHead" onPointerDown={onHeaderDown}>
                {def.icon && <PluginIcon icon={def.icon} size={11} />}
                <span className="panelTitle">{def.title}</span>
                <span className="panelHeadButtons" onPointerDown={e => e.stopPropagation()}>
                    {def.popOut && (
                        <span className="panelHeadButton" title="Pop out" onClick={onPopOut} data-popout={def.id}><Icons.popOut size={10} /></span>
                    )}
                    <span className="panelHeadButton" title={state.collapsed ? "Expand" : "Collapse"} onClick={onToggle}>
                        {state.collapsed ? <Icons.chevronRight size={9} /> : <Icons.chevronDown size={9} />}
                    </span>
                </span>
            </div>
            {!state.collapsed && (
                <div className="panelBody">
                    <ErrorBoundary resetKey={def.id}>
                        <C {...ctx} dock={dock} popOut={onPopOut} />
                    </ErrorBoundary>
                </div>
            )}
            {onResize && !state.collapsed && <div className="panelResize" data-panel-resize={def.id} onPointerDown={onResize} />}
        </div>
    );
}

export function DockArea({ side, size, show, dragging, target, children }: {
    side: PanelDock,
    size: number,
    show: boolean,
    dragging: boolean,
    target: DropTarget | null,
    children: ReactNode
}) {
    if (!show && !dragging) return null;
    const style = side === "bottom" ? { height: show ? size : 44 } : { width: show ? size : 44 };
    return (
        <div className={"dock " + side + (target?.dock === side ? " dropTarget" + (target.before ? "" : " dropEnd") : "") + (show ? "" : " placeholder")}
            data-drop={side} data-dock={side} style={style}>
            {children}
        </div>
    );
}

export function Splitter({ side, size, onResize, name }: { side: PanelDock, size: number, onResize: (size: number) => void, name?: string }) {
    function down(e: React.PointerEvent) {
        e.preventDefault();
        const sx = e.clientX, sy = e.clientY, s = size;
        function move(m: PointerEvent) {
            const d = side === "left" ? m.clientX - sx : side === "right" ? sx - m.clientX : sy - m.clientY;
            const [min, max] = side === "bottom" ? [70, 480] : [120, 520];
            onResize(Math.max(min, Math.min(max, s + d)));
        }
        function up() {
            window.removeEventListener("pointermove", move);
            window.removeEventListener("pointerup", up);
        }
        window.addEventListener("pointermove", move);
        window.addEventListener("pointerup", up);
    }
    return <div className={"splitter " + (side === "bottom" ? "horizontal" : "vertical")} data-splitter={name ?? side} onPointerDown={down} />;
}
