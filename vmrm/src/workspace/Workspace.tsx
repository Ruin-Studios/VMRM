import { memo, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { getCurrentWindow } from "@tauri-apps/api/window";
import { emit as emitEvent } from "@tauri-apps/api/event";
import type { Command, TreeNode, WorkspaceContext } from "vmrm-sdk";
import "../startwindow/Pages.css";
import "./Workspace.css";
import { emit, pluginAiTools, projectTypes } from "../system/plugin/loader";
import { loadWorkspace, projectInfo, saveProject, saveWorkspace, type PanelDock, type ProjectFile, type Workspace as WorkspaceState } from "../system/projects";
import { errorText, notice, showNotice, useStore } from "../system/store";
import { settings } from "../system/settings";
import { sharedFor } from "../system/shared";
import { destroyPanelWindow, EVENTS, exitApp, markExiting, onEvent, openPanelWindow, showStartWindow } from "../system/windows";
import { DEFAULT_SIZES } from "../system/projects";
import { SETTINGS_TABS, SettingsSection, type SettingsTab } from "../settings/Settings";
import { ContextMenu, MenuBar, type Menu, type MenuItem } from "./MenuBar";
import { actionKeys, allKeyActions, commandKeyId, commandKeys, createHold, detectedLayout, displayBinding, eventBinding, keyMode, matches, matchesBinding, panelKeyId, runHandlers, typing } from "../system/keys";
import { Icons } from "../ui/icons";
import { ErrorBoundary, PluginIcon, TypeIcon } from "../ui/common";
import { DockArea, movePanel, PanelFrame, panelState, Splitter, usePanelDrag, type DropTarget, type PanelDef } from "./Docks";
import { registerMcpTools, setMcpHandler, textResult, unregisterMcpTools, watchMcp } from "../system/mcp";

function NodeIcon({ icon, folder, open }: { icon?: string, folder: boolean, open: boolean }) {
    if (icon) {
        const src = icon.trim().startsWith("<svg") ? "data:image/svg+xml;charset=utf-8," + encodeURIComponent(icon) : icon;
        return <img className="nodeIcon" src={src} draggable={false} />;
    }
    if (folder) return open ? <Icons.folderOpen size={13} className="nodeGlyph" /> : <Icons.folderClosed size={13} className="nodeGlyph" />;
    return <Icons.file size={12} className="nodeGlyph" />;
}

type TreeHandlers = {
    open: (doc: string) => void,
    drag: (e: React.PointerEvent, id: string, doc: string, name: string) => void,
    menu: (e: React.MouseEvent, id: string | null) => void,
    commit: (id: string, name: string | null) => void
};

function RenameInput({ value, onDone }: { value: string, onDone: (name: string | null) => void }) {
    const done = useRef(false);
    const finish = (v: string | null) => {
        if (done.current) return;
        done.current = true;
        onDone(v);
    };
    return (
        <input className="treeRename" autoFocus defaultValue={value} spellCheck={false} data-field="tree-rename"
            onFocus={e => { const v = e.target.value, dot = v.lastIndexOf("."); e.target.setSelectionRange(0, dot > 0 ? dot : v.length); }}
            onClick={e => e.stopPropagation()}
            onBlur={e => finish(e.target.value)}
            onKeyDown={e => {
                if (e.key === "Enter") finish((e.target as HTMLInputElement).value);
                if (e.key === "Escape") finish(null);
                e.stopPropagation();
            }} />
    );
}

const Leaf = memo(function Leaf({ id, name, icon, tone, doc, chosen, depth, renaming, renameValue, parent, h }: {
    id: string,
    parent: string,
    name: string,
    icon?: string,
    tone?: string,
    doc: string,
    chosen: boolean,
    depth: number,
    renaming: boolean,
    renameValue?: string,
    h: TreeHandlers
}) {
    return (
        <div>
            <div className={"treeRow" + (chosen ? " chosen" : "") + (tone === "danger" ? " toneDanger" : "")} data-node={id} data-tone={tone} data-parent={parent}
                style={{ paddingLeft: 8 + depth * 14 }}
                onPointerDown={e => h.drag(e, id, doc, name)}
                onClick={() => h.open(doc)}
                onContextMenu={e => h.menu(e, id)}>
                <span className="twisty" />
                <NodeIcon icon={icon} folder={false} open={false} />
                {renaming ? <RenameInput value={renameValue ?? name} onDone={v => h.commit(id, v)} /> : <span className="treeName">{name}</span>}
            </div>
        </div>
    );
});

function Tree({ nodes, depth, active, collapsed, toggle, renaming, h, parent = "" }: {
    nodes: TreeNode[],
    parent?: string,
    depth: number,
    active: string | null,
    collapsed: Set<string>,
    toggle: (id: string) => void,
    renaming: string | null,
    h: TreeHandlers
}) {
    return (
        <>
            {nodes.map(n => {
                const folder = Array.isArray(n.children);
                const isOpen = folder && !collapsed.has(n.id);
                const doc = n.doc ?? (folder ? undefined : n.id);
                if (!folder) return <Leaf key={n.id} id={n.id} name={n.name} icon={n.icon} tone={n.tone} doc={doc!} chosen={doc === active} depth={depth} renaming={renaming === n.id} renameValue={n.renameValue} parent={parent} h={h} />;
                return (
                    <div key={n.id}>
                        <div className={"treeRow" + (doc && doc === active ? " chosen" : "")} data-node={n.id} data-folder="1" data-parent={parent}
                            style={{ paddingLeft: 8 + depth * 14 }}
                            onPointerDown={e => h.drag(e, n.id, doc ?? "", n.name)}
                            onClick={() => { if (doc) h.open(doc); else toggle(n.id); }}
                            onContextMenu={e => h.menu(e, n.id)}>
                            <span className="twisty" onClick={e => { if (doc) { e.stopPropagation(); toggle(n.id); } }}>
                                {folder && (isOpen ? <Icons.chevronDown size={9} /> : <Icons.chevronRight size={9} />)}
                            </span>
                            <NodeIcon icon={n.icon} folder={folder} open={isOpen} />
                            {renaming === n.id ? <RenameInput value={n.renameValue ?? n.name} onDone={v => h.commit(n.id, v)} /> : <span className="treeName">{n.name}</span>}
                        </div>
                        {isOpen && <Tree nodes={n.children!} depth={depth + 1} active={active} collapsed={collapsed} toggle={toggle} renaming={renaming} h={h} parent={n.id} />}
                    </div>
                );
            })}
        </>
    );
}

type TreeMove = { can: () => boolean, drop: (target: string | null) => void };

function treeTarget(x: number, y: number) {
    const el = document.elementFromPoint(x, y);
    const scroll = el?.closest(".treeScroll") as HTMLElement | null;
    if (!el || !scroll) return null;
    const row = el.closest(".treeRow[data-node]") as HTMLElement | null;
    if (!row) return { el: scroll, id: null };
    if (row.dataset.folder) return { el: row, id: row.dataset.node! };
    const parent = row.dataset.parent || null;
    const prow = parent ? scroll.querySelector(`.treeRow[data-node="${CSS.escape(parent)}"]`) as HTMLElement | null : null;
    return { el: prow ?? scroll, id: parent };
}

function startTreeDrag(e: React.PointerEvent, id: string, doc: string, name: string, tree?: TreeMove) {
    if (e.button !== 0) return;
    e.stopPropagation();
    const sx = e.clientX, sy = e.clientY;
    let ghost: HTMLDivElement | null = null;
    let lit: HTMLElement | null = null;
    const light = (el: HTMLElement | null) => {
        if (lit === el) return;
        lit?.classList.remove("treeDropTarget");
        lit = el;
        lit?.classList.add("treeDropTarget");
    };
    function move(m: PointerEvent) {
        if (!ghost) {
            if (Math.hypot(m.clientX - sx, m.clientY - sy) < 6) return;
            ghost = document.createElement("div");
            ghost.className = "dragGhost";
            ghost.textContent = name;
            document.body.appendChild(ghost);
            document.body.classList.add("treeDragging");
            document.body.dataset.treeDrag = doc;
        }
        ghost.style.left = m.clientX + 12 + "px";
        ghost.style.top = m.clientY + 8 + "px";
        const t = tree?.can() ? treeTarget(m.clientX, m.clientY) : null;
        light(t && t.id !== id ? t.el : null);
    }
    function up(m: PointerEvent) {
        window.removeEventListener("pointermove", move);
        window.removeEventListener("pointerup", up);
        if (!ghost) return;
        light(null);
        ghost.remove();
        document.body.classList.remove("treeDragging");
        delete document.body.dataset.treeDrag;
        const swallow = (c: MouseEvent) => { c.stopPropagation(); c.preventDefault(); };
        window.addEventListener("click", swallow, { capture: true, once: true });
        setTimeout(() => window.removeEventListener("click", swallow, { capture: true }), 0);
        const t = tree?.can() ? treeTarget(m.clientX, m.clientY) : null;
        if (t) {
            if (t.id !== id) tree!.drop(t.id);
            return;
        }
        if (doc) document.elementFromPoint(m.clientX, m.clientY)?.dispatchEvent(new CustomEvent("vmrm-tree-drop", { bubbles: true, detail: { id, doc } }));
    }
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", up);
}

function filterTree(nodes: TreeNode[], words: string[], prefix = ""): TreeNode[] {
    const out: TreeNode[] = [];
    for (const n of nodes) {
        const path = (prefix + "/" + n.name).toLowerCase();
        const hit = words.every(w => path.includes(w));
        if (!Array.isArray(n.children)) {
            if (hit) out.push(n);
            continue;
        }
        if (hit) { out.push(n); continue; }
        const kids = filterTree(n.children, words, path);
        if (kids.length) out.push({ ...n, children: kids });
    }
    return out;
}

function firstDoc(nodes: TreeNode[]): string | null {
    for (const n of nodes) {
        if (!Array.isArray(n.children)) return n.doc ?? n.id;
        if (n.doc) return n.doc;
        const d = firstDoc(n.children);
        if (d) return d;
    }
    return null;
}

function docIcon(icon: string) {
    return icon.trim().startsWith("<svg") ? "data:image/svg+xml;charset=utf-8," + encodeURIComponent(icon) : icon;
}

let openedEmitted = false;

const SETTINGS_DOC = "vmrm:settings";

export default function Workspace({ project }: { project: ProjectFile }) {
    const types = useStore(projectTypes);
    const type = types.find(t => t.key === project.type);
    const message = useStore(notice);
    useStore(settings);
    useStore(detectedLayout);
    const [data, setDataState] = useState<unknown>(project.data);
    const [name, setName] = useState(project.name);
    const [dirty, setDirty] = useState(false);
    const [ws, setWs] = useState<WorkspaceState | null>(null);
    const [settingsTab, setSettingsTab] = useState<string>("theme");
    const [tabMenu, setTabMenu] = useState<{ id: string, x: number, y: number } | null>(null);
    const pending = useRef<unknown>(undefined);
    const timer = useRef<number | undefined>(undefined);
    const wsTimer = useRef<number | undefined>(undefined);
    const wsRef = useRef<WorkspaceState | null>(null);
    const deleted = useRef(false);
    const shared = sharedFor(project.id);
    const info = useMemo(() => projectInfo({ ...project, name }), [project, name]);
    const defs: PanelDef[] = useMemo(() => (type?.panels ?? []) as PanelDef[], [type]);

    const flush = useCallback(async () => {
        clearTimeout(timer.current);
        if (pending.current === undefined || deleted.current) return;
        const next = pending.current;
        pending.current = undefined;
        try {
            await saveProject(project.id, { data: next });
            if (pending.current === undefined) setDirty(false);
        } catch (e) {
            showNotice("Project could not be saved: " + errorText(e));
        }
    }, [project.id]);

    const flushWs = useCallback(async () => {
        clearTimeout(wsTimer.current);
        if (wsRef.current && !deleted.current) await saveWorkspace(project.id, wsRef.current).catch(() => { });
    }, [project.id]);

    useEffect(() => {
        loadWorkspace(project.id).then(w => {
            if (!w.tabs.length && type?.initialDocs) {
                try {
                    w.tabs = type.initialDocs(project.data);
                    w.active = w.tabs[0] ?? null;
                } catch { }
            }
            setWs(w);
        });
        if (!openedEmitted) {
            openedEmitted = true;
            emit("projectOpened", { project: projectInfo(project) });
        }
    }, []);

    useEffect(() => {
        wsRef.current = ws;
        if (!ws) return;
        clearTimeout(wsTimer.current);
        wsTimer.current = window.setTimeout(flushWs, 500);
    }, [ws, flushWs]);

    useEffect(() => {
        const win = getCurrentWindow();
        const offClose = win.onCloseRequested(async () => {
            await flush();
            await flushWs();
            for (const [id, s] of Object.entries(wsRef.current?.panels ?? {})) {
                if (s.dock === "window") await destroyPanelWindow(project.id, id).catch(() => { });
            }
            await emit("projectClosed", { project: projectInfo(project) });
            await showStartWindow(win.label).catch(() => { });
        });
        const offExit = onEvent(EVENTS.appExit, () => {
            markExiting();
            win.close();
        });
        const offDeleted = onEvent<{ id: string }>(EVENTS.projectDeleted, async ({ id }) => {
            if (id !== project.id) return;
            deleted.current = true;
            await win.destroy();
        });
        const offPanel = onEvent<{ project: string, panel: string }>(EVENTS.panelClosed, ({ project: p, panel }) => {
            if (p !== project.id) return;
            setWs(w => {
                const s = w?.panels[panel];
                if (!w || !s || s.dock !== "window") return w;
                return { ...w, panels: { ...w.panels, [panel]: { ...s, dock: s.prev ?? "right", prev: undefined } } };
            });
        });
        return () => {
            offClose.then(f => f());
            offDeleted.then(f => f());
            offPanel.then(f => f());
            offExit.then(f => f());
        };
    }, [flush, flushWs]);

    const setData = useCallback((next: unknown) => {
        setDataState((prev: unknown) => {
            const value = typeof next === "function" ? (next as (p: unknown) => unknown)(prev) : next;
            if (value !== prev) {
                pending.current = value;
                setDirty(true);
                clearTimeout(timer.current);
                timer.current = window.setTimeout(flush, 400);
            }
            return value;
        });
    }, [flush]);

    const open = useCallback((docId: string) => {
        setWs(w => w && ({ ...w, tabs: w.tabs.includes(docId) ? w.tabs : [...w.tabs, docId], active: docId }));
    }, []);

    const close = useCallback((docId: string) => {
        setWs(w => {
            if (!w) return w;
            const i = w.tabs.indexOf(docId);
            if (i < 0) return w;
            const tabs = w.tabs.filter(t => t !== docId);
            const active = w.active === docId ? tabs[Math.min(i, tabs.length - 1)] ?? null : w.active;
            return { ...w, tabs, active };
        });
    }, []);

    const closeMany = useCallback((ids: string[]) => {
        setWs(w => {
            if (!w) return w;
            const tabs = w.tabs.filter(t => !ids.includes(t));
            let active = w.active;
            if (active && ids.includes(active)) {
                const i = w.tabs.indexOf(active);
                active = w.tabs.slice(i + 1).find(t => !ids.includes(t)) ?? w.tabs.slice(0, i).reverse().find(t => !ids.includes(t)) ?? null;
            }
            return { ...w, tabs, active };
        });
    }, []);

    const toggle = useCallback((id: string) => {
        setWs(w => w && ({ ...w, collapsed: w.collapsed.includes(id) ? w.collapsed.filter(c => c !== id) : [...w.collapsed, id] }));
    }, []);

    const describe = useCallback((docId: string) => {
        if (docId === SETTINGS_DOC) return { title: "Settings" };
        try {
            return type?.describe(data, docId) ?? null;
        } catch {
            return null;
        }
    }, [type, data]);

    const tabs = useMemo(() => (ws?.tabs ?? []).map(id => ({ id, info: describe(id) })).filter(t => t.info), [ws?.tabs, describe]);
    const active = tabs.some(t => t.id === ws?.active) ? ws!.active : tabs[tabs.length - 1]?.id ?? null;

    useEffect(() => {
        if (!ws) return;
        if (tabs.length !== ws.tabs.length || active !== ws.active) {
            setWs({ ...ws, tabs: tabs.map(t => t.id), active });
        }
    }, [tabs, active]);

    useEffect(() => {
        shared.set("__activeDoc", active);
    }, [active]);

    const tree = useMemo(() => {
        try {
            return type?.explorer(data) ?? [];
        } catch (e) {
            showNotice("Explorer: " + errorText(e));
            return [];
        }
    }, [type, data]);

    const [search, setSearch] = useState<string | null>(null);
    const searchRef = useRef<HTMLInputElement>(null);
    const words = useMemo(() => (search ?? "").toLowerCase().split(/[\s\\]+/).filter(Boolean), [search]);
    const shown = useMemo(() => words.length ? filterTree(tree, words) : tree, [tree, words]);

    function openSearch() {
        setSearch(s => s ?? "");
        requestAnimationFrame(() => { searchRef.current?.focus(); searchRef.current?.select(); });
    }

    const [renaming, setRenaming] = useState<string | null>(null);
    const ctxRef = useRef<WorkspaceContext<unknown> | null>(null);

    const extraTools = useStore(pluginAiTools);
    useEffect(() => {
        const own = type?.aiTools ?? [];
        const names = new Set(own.map(t => t.name));
        const extra = extraTools.filter(t => (!t.projectTypes?.length || t.projectTypes.includes(project.type)) && !names.has(t.name) && (names.add(t.name), true));
        const tools = [...own, ...extra] as typeof own;
        if (!tools.length) return;
        watchMcp();
        registerMcpTools(project.id, project.name, tools.map(t => ({
            name: t.name,
            description: t.description,
            inputSchema: { type: "object", properties: t.properties ?? {}, ...(t.required?.length ? { required: t.required } : {}) }
        })));
        setMcpHandler(async (name, args) => {
            const tool = tools.find(t => t.name === name);
            const c = ctxRef.current;
            if (!tool || !c) return textResult("Unknown tool " + name, true);
            const out = await tool.run(c, args);
            return typeof out === "string" ? textResult(out) : { content: out };
        });
        return () => {
            setMcpHandler(null);
            unregisterMcpTools();
        };
    }, [type, extraTools, project.id, project.name, project.type]);
    const [treeMenu, setTreeMenu] = useState<{ x: number, y: number, items: MenuItem[] } | null>(null);
    const treeRef = useRef<{ menu: TreeHandlers["menu"], commit: TreeHandlers["commit"], move: (id: string, target: string | null) => void, canMove: () => boolean }>({ menu: () => { }, commit: () => { }, move: () => { }, canMove: () => false });
    const treeNode = useRef<string | null>(null);
    const treeHandlers = useMemo<TreeHandlers>(() => ({
        open: (doc: string) => { treeNode.current = doc; open(doc); },
        drag: (e, id, doc, name) => startTreeDrag(e, id, doc, name, { can: () => treeRef.current.canMove(), drop: t => treeRef.current.move(id, t) }),
        menu: (e, id) => { treeNode.current = id; treeRef.current.menu(e, id); },
        commit: (id, name) => treeRef.current.commit(id, name)
    }), [open]);

    const dropPanel = useCallback((id: string, target: DropTarget) => {
        setWs(w => w && movePanel(w, defs, id, target.dock, target.before));
    }, [defs]);
    const { drag, target, begin } = usePanelDrag(dropPanel);
    const keyRef = useRef<(e: KeyboardEvent) => void>(() => { });
    const bindingRef = useRef<(binding: string, code?: string) => boolean>(() => false);
    const hold = useMemo(createHold, []);
    const forwarded = useRef<string | null>(null);
    const runRef = useRef<(c: Command<unknown>) => void>(() => { });
    const togglePanelRef = useRef<(d: PanelDef) => void>(() => { });

    useEffect(() => {
        const handler = (e: KeyboardEvent) => keyRef.current(e);
        const up = (e: KeyboardEvent) => {
            hold.release(e.code);
            if (forwarded.current !== e.code) return;
            forwarded.current = null;
            emitEvent(EVENTS.keyForward, { project: project.id, binding: "", from: getCurrentWindow().label, code: e.code, up: true }).catch(() => { });
        };
        const blur = () => { hold.release(); };
        window.addEventListener("keydown", handler);
        window.addEventListener("keyup", up);
        window.addEventListener("blur", blur);
        const label = getCurrentWindow().label;
        const off = onEvent<{ project: string, binding: string, from: string, code?: string, up?: boolean }>(EVENTS.keyForward, p => {
            if (p.project !== project.id || p.from === label) return;
            if (p.up) hold.release(p.code);
            else bindingRef.current(p.binding, p.code);
        });
        return () => {
            window.removeEventListener("keydown", handler);
            window.removeEventListener("keyup", up);
            window.removeEventListener("blur", blur);
            off.then(f => f());
            hold.release();
        };
    }, [project.id]);

    async function rename() {
        const trimmed = name.trim();
        if (!trimmed || trimmed === project.name) {
            setName(project.name);
            return;
        }
        try {
            await saveProject(project.id, { name: trimmed });
            await getCurrentWindow().setTitle(trimmed + " - VMRM");
        } catch (e) {
            showNotice("Project could not be renamed: " + errorText(e));
        }
    }

    if (!type) {
        return <div className="centerMessage dangerText"><Icons.warning size={24} /><div className="small">{project.type}</div></div>;
    }

    const ctx: WorkspaceContext<unknown> = { project: info, data, setData, open, close, activeDoc: active, shared, save: flush };
    ctx.services = type.services?.(ctx);
    const settingsTabs = [
        SETTINGS_TABS[0],
        ...(type.settings ?? []).map(s => ({ id: "plugin:" + s.id, title: s.title })),
        ...SETTINGS_TABS.slice(1)
    ];
    ctxRef.current = ctx;
    const Doc = type.Document;

    function findNode(nodes: TreeNode[], id: string): TreeNode | null {
        for (const n of nodes) {
            if (n.id === id) return n;
            const c = n.children && findNode(n.children, id);
            if (c) return c;
        }
        return null;
    }

    treeRef.current.menu = (e, id) => {
        e.preventDefault();
        e.stopPropagation();
        if (!type.treeMenu) return;
        const node = id ? findNode(tree, id) : null;
        try {
            const items = type.treeMenu(ctx, node, { rename: nodeId => setRenaming(nodeId) });
            if (items.length) setTreeMenu({ x: e.clientX, y: e.clientY, items });
        } catch (err) {
            showNotice(errorText(err));
        }
    };

    treeRef.current.canMove = () => !!type.moveNode;
    treeRef.current.move = (id, target) => {
        if (!type.moveNode) return;
        const node = findNode(tree, id);
        const to = target ? findNode(tree, target) : null;
        if (!node || (target && !to)) return;
        try {
            const err = type.moveNode(ctx, node, to);
            if (err) showNotice(err);
        } catch (e) {
            showNotice(errorText(e));
        }
    };

    treeRef.current.commit = (id, name) => {
        setRenaming(null);
        const node = findNode(tree, id);
        if (!node || name === null || !type.renameNode) return;
        const v = name.trim();
        if (!v || v === (node.renameValue ?? node.name)) return;
        try {
            const err = type.renameNode(ctx, node, v);
            if (err) showNotice(err);
        } catch (e) {
            showNotice(errorText(e));
        }
    };

    function checked(command: Command<unknown>) {
        try {
            return !!command.checked?.(ctx);
        } catch {
            return false;
        }
    }

    function enabled(command: Command<unknown>) {
        try {
            return !command.enabled || command.enabled(ctx);
        } catch {
            return false;
        }
    }

    async function run(command: Command<unknown>) {
        if (!enabled(command)) return;
        try {
            await command.run(ctx);
        } catch (e) {
            showNotice(command.title + ": " + errorText(e));
        }
    }

    function applies(def: PanelDef) {
        try {
            return !def.when || def.when(data, active);
        } catch {
            return false;
        }
    }

    function inDock(side: PanelDock) {
        if (!ws) return [];
        return defs
            .filter(d => panelState(ws, defs, d.id).dock === side && !panelState(ws, defs, d.id).hidden && applies(d))
            .sort((a, b) => panelState(ws, defs, a.id).order - panelState(ws, defs, b.id).order);
    }

    function resizePanels(e: React.PointerEvent, a: PanelDef, b: PanelDef) {
        e.preventDefault();
        e.stopPropagation();
        const ea = document.querySelector(`[data-panel="${a.id}"]`) as HTMLElement | null;
        const eb = document.querySelector(`[data-panel="${b.id}"]`) as HTMLElement | null;
        if (!ea || !eb || !ws) return;
        const ha = ea.getBoundingClientRect().height, hb = eb.getBoundingClientRect().height;
        const ga = panelState(ws, defs, a.id).grow ?? 1, gb = panelState(ws, defs, b.id).grow ?? 1;
        const total = ha + hb, weight = ga + gb, sy = e.clientY, min = 60;
        const move = (m: PointerEvent) => {
            const na = Math.max(min, Math.min(total - min, ha + m.clientY - sy));
            const wa = weight * na / total;
            setWs(w => w && ({ ...w, panels: { ...w.panels, [a.id]: { ...panelState(w, defs, a.id), grow: wa }, [b.id]: { ...panelState(w, defs, b.id), grow: weight - wa } } }));
        };
        const up = () => {
            window.removeEventListener("pointermove", move);
            window.removeEventListener("pointerup", up);
            document.body.style.cursor = "";
        };
        document.body.style.cursor = "row-resize";
        window.addEventListener("pointermove", move);
        window.addEventListener("pointerup", up);
    }

    function patchPanel(id: string, patch: Partial<WorkspaceStatePanel>) {
        setWs(w => w && ({ ...w, panels: { ...w.panels, [id]: { ...panelState(w, defs, id), ...patch } } }));
    }

    async function popOut(def: PanelDef) {
        if (!ws) return;
        const s = panelState(ws, defs, def.id);
        if (s.dock === "window") return;
        try {
            await openPanelWindow(project.id, def.id, def.title, typeof def.popOut === "object" ? def.popOut : undefined);
            patchPanel(def.id, { dock: "window", prev: s.dock });
        } catch (e) {
            showNotice(def.title + ": " + errorText(e));
        }
    }

    function resize(side: keyof WorkspaceState["sizes"], size: number) {
        setWs(w => w && ({ ...w, sizes: { ...w.sizes, [side]: size } }));
    }

    const dragging = !!drag?.active;

    async function togglePanel(def: PanelDef) {
        if (!ws) return;
        const s = panelState(ws, defs, def.id);
        if (s.dock === "window") {
            await destroyPanelWindow(project.id, def.id).catch(() => { });
            patchPanel(def.id, { dock: s.prev ?? def.dock, prev: undefined, hidden: true });
            return;
        }
        patchPanel(def.id, { hidden: !s.hidden });
    }

    const keysOf = (id: string) => actionKeys(id).map(displayBinding).join(" / ") || undefined;

    function resetLayout() {
        for (const [id, s] of Object.entries(ws?.panels ?? {})) if (s.dock === "window") destroyPanelWindow(project.id, id).catch(() => { });
        setWs(w => w && ({ ...w, panels: {}, sizes: { ...DEFAULT_SIZES } }));
    }

    function cycleTab(step: number) {
        if (!tabs.length) return;
        const i = tabs.findIndex(t => t.id === active);
        setWs(w => w && ({ ...w, active: tabs[(i + step + tabs.length) % tabs.length].id }));
    }

    function tabActions(id: string | null): Record<string, () => void> {
        const ids = tabs.map(t => t.id);
        const i = id ? ids.indexOf(id) : -1;
        return {
            "vmrm.tab.close": () => { if (id) close(id); },
            "vmrm.tab.closeOthers": () => { if (id) closeMany(ids.filter(x => x !== id)); },
            "vmrm.tab.closeRight": () => { if (i >= 0) closeMany(ids.slice(i + 1)); },
            "vmrm.tab.closeAll": () => closeMany(ids)
        };
    }

    function hostActions(): Record<string, () => void> {
        return {
            ...tabActions(active),
            "vmrm.tab.next": () => cycleTab(1),
            "vmrm.tab.prev": () => cycleTab(-1),
            "vmrm.layout.reset": resetLayout,
            "vmrm.settings.open": () => open(SETTINGS_DOC),
            "vmrm.window.close": () => { getCurrentWindow().close(); },
            "vmrm.tree.search": openSearch,
            ...Object.fromEntries((["open", "new", "newFolder", "rename", "duplicate", "delete", "import", "reveal"] as const).map(k => ["vmrm.tree." + k, () => runTreeKey(k)]))
        };
    }

    function runTreeKey(key: string) {
        if (!type?.treeMenu) return;
        const id = treeNode.current && findNode(tree, treeNode.current) ? treeNode.current : active;
        const node = id ? findNode(tree, id) : null;
        try {
            const item = type.treeMenu(ctx, node, { rename: nodeId => setRenaming(nodeId) }).find(i => !i.separator && i.key === key);
            if (item && !item.separator && !item.disabled) item.run();
        } catch (err) {
            showNotice(errorText(err));
        }
    }

    function commandItems(menu: string): MenuItem[] {
        return (type!.commands ?? [])
            .filter(c => (c.menu ?? "File") === menu)
            .map(c => ({ label: c.title, shortcut: commandKeys(type!.plugin, c.id, c.shortcut).map(displayBinding).join(" / ") || undefined, disabled: !enabled(c), checked: checked(c), run: () => { run(c); } }));
    }

    const extraMenus = [...new Set((type.commands ?? []).map(c => c.menu ?? "File"))].filter(m => !["File", "Edit", "View", "Settings"].includes(m));
    const settingsItems = commandItems("Settings");
    const buildMenus = (): Menu[] => [
        { name: "File", items: [...commandItems("File"), { separator: true }, { label: "Close", shortcut: keysOf("vmrm.window.close"), run: () => { getCurrentWindow().close(); } }, { label: "Exit", run: () => { exitApp(); } }] },
        { name: "Edit", items: commandItems("Edit") },
        ...extraMenus.map(m => ({ name: m, items: commandItems(m) })),
        { name: "View", items: [
            ...commandItems("View"),
            ...(commandItems("View").length ? [{ separator: true } as MenuItem] : []),
            ...defs.map((d): MenuItem => {
                const s = ws ? panelState(ws, defs, d.id) : null;
                return { label: d.title, shortcut: keysOf(panelKeyId(type!.plugin, d.id)), checked: !!s && !s.hidden, run: () => { togglePanel(d); } };
            }),
            { separator: true },
            { label: "Reset Layout", shortcut: keysOf("vmrm.layout.reset"), run: resetLayout }
        ] },
        { name: "Settings", items: [{ label: "Preferences", shortcut: keysOf("vmrm.settings.open"), run: () => open(SETTINGS_DOC) }, ...(settingsItems.length ? [{ separator: true } as MenuItem, ...settingsItems] : [])] }
    ];
    const visibleMenus = () => buildMenus().filter(m => m.items.some(i => !i.separator));

    function tabMenuItems(id: string): MenuItem[] {
        const ids = tabs.map(t => t.id);
        const i = ids.indexOf(id);
        const a = tabActions(id);
        return [
            { label: "Close", shortcut: keysOf("vmrm.tab.close"), run: a["vmrm.tab.close"] },
            { label: "Close Others", shortcut: keysOf("vmrm.tab.closeOthers"), disabled: ids.length < 2, run: a["vmrm.tab.closeOthers"] },
            { label: "Close To The Right", shortcut: keysOf("vmrm.tab.closeRight"), disabled: i < 0 || i === ids.length - 1, run: a["vmrm.tab.closeRight"] },
            { separator: true },
            { label: "Close All", shortcut: keysOf("vmrm.tab.closeAll"), run: a["vmrm.tab.closeAll"] }
        ];
    }

    runRef.current = c => { run(c); };
    togglePanelRef.current = d => { togglePanel(d); };
    bindingRef.current = (binding: string, code?: string) => {
        const c = (type.commands ?? []).find(c => matchesBinding(commandKeys(type.plugin, c.id, c.shortcut), binding) && enabled(c));
        if (c) {
            run(c);
            if (code && c.checked && keyMode(commandKeyId(type.plugin, c.id), binding) === "hold") hold.start(code, () => runRef.current(c));
            return true;
        }
        const host = Object.entries(hostActions()).find(([id]) => matchesBinding(actionKeys(id), binding));
        if (host) { host[1](); return true; }
        const d = defs.find(d => matchesBinding(actionKeys(panelKeyId(type.plugin, d.id)), binding));
        if (d) {
            togglePanel(d);
            if (code && keyMode(panelKeyId(type.plugin, d.id), binding) === "hold") hold.start(code, () => togglePanelRef.current(d));
            return true;
        }
        return runHandlers(binding, hold, code);
    };

    keyRef.current = (e: KeyboardEvent) => {
        if (hold.repeating(e)) { e.preventDefault(); return; }
        if (typing(e)) return;
        const binding = eventBinding(e);
        if (!binding) return;
        if (bindingRef.current(binding, e.code)) { e.preventDefault(); return; }
        if (allKeyActions().some(a => !a.fixed && matchesBinding(actionKeys(a.id), binding))) {
            emitEvent(EVENTS.keyForward, { project: project.id, binding, from: getCurrentWindow().label, code: e.code }).catch(() => { });
            forwarded.current = e.code;
        }
    };

    function dock(side: PanelDock) {
        const list = inDock(side);
        return (
            <DockArea side={side} size={ws?.sizes[side] ?? 200} show={list.length > 0} dragging={dragging} target={target}>
                {list.map((def, i) => {
                    const next = list[i + 1];
                    const sizable = side !== "bottom" && next && !panelState(ws!, defs, def.id).collapsed && !panelState(ws!, defs, next.id).collapsed;
                    return (
                    <PanelFrame key={def.id} def={def} state={panelState(ws!, defs, def.id)} dock={side} ctx={ctx}
                        onResize={sizable ? e => resizePanels(e, def, next) : undefined}
                        highlight={target?.dock === side && target.before === def.id}
                        onHeaderDown={e => begin(e, def.id, def.title)}
                        onToggle={() => patchPanel(def.id, { collapsed: !panelState(ws!, defs, def.id).collapsed })}
                        onPopOut={() => popOut(def)} />
                    );
                })}
            </DockArea>
        );
    }

    const left = inDock("left").length > 0;
    const right = inDock("right").length > 0;
    const bottom = inDock("bottom").length > 0;

    return (
        <div className={"workspace" + (dragging ? " draggingPanel" : "")}>
            <MenuBar build={visibleMenus} />
            <div className="workspaceMain">
                {!type.noExplorer && <div className="explorer" style={ws ? { width: ws.sizes.explorer } : undefined}>
                    <div className="explorerHead">
                        <span className="projectIcon" data-project-icon>
                            <TypeIcon icon={(() => { try { return type.projectIcon?.(data) ?? type.icon; } catch { return type.icon; } })()} size={20} />
                        </span>
                        <input className="projectNameInput" value={name} spellCheck={false}
                            onChange={e => setName(e.target.value)} onBlur={rename}
                            onKeyDown={e => e.key === "Enter" && (e.target as HTMLInputElement).blur()} />
                    </div>
                    {(type.commands ?? []).some(c => c.icon) && (
                        <div className="commandBar">
                            {type.commands!.filter(c => c.icon).map(c => (
                                <div key={c.id} className="barButton command" title={c.title} data-command={c.id} onClick={() => run(c)}>
                                    <PluginIcon icon={c.icon!} size={13} />
                                </div>
                            ))}
                        </div>
                    )}
                    {search !== null && (
                        <div className="treeSearch">
                            <Icons.search size={11} />
                            <input ref={searchRef} value={search} spellCheck={false} data-tree-search
                                onChange={e => setSearch(e.target.value)}
                                onKeyDown={e => {
                                    if (matches(actionKeys("vmrm.tree.search"), e.nativeEvent)) { e.preventDefault(); e.currentTarget.select(); }
                                    else if (e.key === "Escape") { e.preventDefault(); setSearch(null); }
                                    else if (e.key === "Enter") { const d = firstDoc(shown); if (d) treeHandlers.open(d); }
                                }} />
                            <span className="treeSearchClose" title="Close" onClick={() => setSearch(null)}><Icons.close size={10} /></span>
                        </div>
                    )}
                    <div className="treeScroll" onContextMenu={e => treeHandlers.menu(e, null)}>
                        <Tree nodes={shown} depth={0} active={active} collapsed={words.length ? new Set() : new Set(ws?.collapsed ?? [])} toggle={toggle} renaming={renaming} h={treeHandlers} />
                        {words.length > 0 && !shown.length && <div className="treeEmpty dim small">0</div>}
                    </div>
                </div>}
                {ws && !type.noExplorer && <Splitter side="left" name="explorer"size={ws.sizes.explorer} onResize={s => resize("explorer", s)} />}
                {dock("left")}
                {left && ws && <Splitter side="left" size={ws.sizes.left} onResize={s => resize("left", s)} />}
                <div className="centerColumn">
                    <div className="editorColumn">
                        <div className="tabBar">
                            {tabs.map(t => (
                                <div key={t.id} className={"tab" + (t.id === active ? " chosen" : "")} data-tab={t.id}
                                    onClick={() => open(t.id)} onAuxClick={e => e.button === 1 && close(t.id)}
                                    onContextMenu={e => { e.preventDefault(); setTabMenu({ id: t.id, x: e.clientX, y: e.clientY }); }}>
                                    {t.info!.icon && <img className="nodeIcon" src={docIcon(t.info!.icon)} draggable={false} />}
                                    <span>{t.info!.title}</span>
                                    <span className="tabClose" title="Close" onClick={e => { e.stopPropagation(); close(t.id); }}><Icons.close size={10} /></span>
                                </div>
                            ))}
                        </div>
                        <div className="documentArea">
                            {active === SETTINGS_DOC ? (
                                <div className="settingsDoc">
                                    <div className="settingsNav">
                                        {settingsTabs.map(t => (
                                            <div key={t.id} className={"settingsNavItem" + (settingsTab === t.id ? " chosen" : "")} data-settings-nav={t.id} onClick={() => setSettingsTab(t.id)}>{t.title}</div>
                                        ))}
                                    </div>
                                    <div className="page" style={{ overflowY: "auto", height: "100%", flex: 1, width: "auto" }} data-settings-tab={settingsTab}>
                                        {(type.settings ?? []).filter(section => "plugin:" + section.id === settingsTab).map(section => (
                                            <div key={section.id} data-settings={section.id}>
                                                <div className="pageBar">{section.title}</div>
                                                <ErrorBoundary resetKey={section.id}>
                                                    <section.Component {...ctx} />
                                                </ErrorBoundary>
                                            </div>
                                        ))}
                                        {SETTINGS_TABS.some(t => t.id === settingsTab) && <SettingsSection tab={settingsTab as SettingsTab} />}
                                    </div>
                                </div>
                            ) : active ? (
                                <ErrorBoundary resetKey={active}>
                                    <Doc key={active} {...ctx} docId={active} />
                                </ErrorBoundary>
                            ) : ws && <div className="centerMessage">No open files.</div>}
                        </div>
                    </div>
                    {bottom && ws && <Splitter side="bottom" size={ws.sizes.bottom} onResize={s => resize("bottom", s)} />}
                    {dock("bottom")}
                </div>
                {right && ws && <Splitter side="right" size={ws.sizes.right} onResize={s => resize("right", s)} />}
                {dock("right")}
            </div>
            <div className="statusBar">
                <span>{[type.group, type.name].filter(Boolean).join(" · ")}</span>
                <span className="statusRight">
                    <span className={"saveDot" + (dirty ? " dirty" : "")} />
                </span>
            </div>
            {treeMenu && (
                <ContextMenu x={treeMenu.x} y={treeMenu.y} onClose={() => setTreeMenu(null)} items={treeMenu.items} />
            )}
            {tabMenu && (
                <ContextMenu x={tabMenu.x} y={tabMenu.y} onClose={() => setTabMenu(null)} items={tabMenuItems(tabMenu.id)} />
            )}
            {drag?.active && <div className="dragGhost" style={{ left: drag.x + 12, top: drag.y + 8 }}>{drag.title}</div>}
            {message && <div className={"notice " + message.kind} onClick={() => notice.set(null)}>{message.text}</div>}
        </div>
    );
}

type WorkspaceStatePanel = WorkspaceState["panels"][string];
