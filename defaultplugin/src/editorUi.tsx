import { useEffect, useRef, useState } from "react";
import type { Shared } from "vmrm-sdk";
import { IconButton } from "./icons";
import {
    brushPreview, brushTitle, PICKER, settingFor, SHAPE_TOOLS, toolIcon, toolKeys, toolName,
    useBrushes, usePaintOptions, usePalettes, useRadialPages
} from "./brushes";
import { Radial, type RadialPage } from "./Radial";
import { DEFAULT_COLOR, K } from "./texture";
import { api } from "./runtime";
import { registerExtraTools, toolHint, toolKeyId, type Screen } from "./keymap";
import { cycle, KeyActions, type ActionMap } from "./actions";
import { normalizeHex } from "./layers";

function useKeysVersion() {
    const [, setV] = useState(0);
    useEffect(() => api().keys.subscribe(() => setV(v => v + 1)), []);
}

const toolTitle = (screen: Screen, k: string) => toolName(k) + (toolHint(screen, k) ? ` (${toolHint(screen, k)})` : "");

function ToolGroup({ shared, screen, group, id }: { shared: Shared, screen: Screen, group: string[], id: string }) {
    const { tool, setTool } = useBrushes(shared);
    const [last, setLast] = shared.use<string>("img.group." + id, group[0]);
    const [open, setOpen] = useState<{ x: number, y: number } | null>(null);
    const box = useRef<HTMLDivElement>(null);
    const active = group.includes(tool);
    const shown = active ? tool : group.includes(last) ? last : group[0];
    useEffect(() => { if (active && tool !== last) setLast(tool); }, [active, tool, last]);
    useEffect(() => {
        if (!open) return;
        const close = (e: PointerEvent) => { if (!(e.target as Element).closest?.("[data-tool-menu], [data-tool-group]")) setOpen(null); };
        window.addEventListener("pointerdown", close, true);
        return () => window.removeEventListener("pointerdown", close, true);
    }, [open]);
    function show() {
        const r = box.current!.getBoundingClientRect();
        setOpen({ x: r.right, y: r.top });
    }
    return (
        <div ref={box} data-tool-group={id} onContextMenu={e => { e.preventDefault(); show(); }} style={{ position: "relative", flexShrink: 0 }}>
            <IconButton svg={toolIcon(shown)} title={toolTitle(screen, shown)} on={active} data={"tool-" + shown} onClick={() => active ? (open ? setOpen(null) : show()) : setTool(shown)} />
            <span style={{ position: "absolute", right: 3, bottom: 3, width: 0, height: 0, borderLeft: "4px solid transparent", borderBottom: "4px solid var(--darkText)", pointerEvents: "none" }} />
            {open && (
                <div data-tool-menu={id} style={{
                    position: "fixed", left: open.x + 2, top: open.y, zIndex: 50, display: "flex",
                    backgroundColor: "var(--subBackground)", border: "1px solid var(--primaryBorder)", boxShadow: "0 4px 12px rgba(0, 0, 0, .35)"
                }}>
                    {group.map(k => (
                        <IconButton key={k} svg={toolIcon(k)} title={toolTitle(screen, k)} on={k === tool} data={"tool-" + k} onClick={() => { setTool(k); setOpen(null); }} />
                    ))}
                </div>
            )}
        </div>
    );
}

export function ToolStrip({ shared, hide = [], screen }: { shared: Shared, hide?: string[], screen: Screen }) {
    const { tool, setTool } = useBrushes(shared);
    useKeysVersion();
    const keys = toolKeys().filter(k => !hide.includes(k));
    const shapes = keys.filter(k => SHAPE_TOOLS.includes(k));
    return (
        <div data-tools style={{
            display: "flex", flexDirection: "column", flexShrink: 0, overflowY: "auto", overflowX: "hidden",
            backgroundColor: "var(--subBackground)", borderRight: "1px solid var(--subBorder)"
        }}>
            {keys.map(k => shapes.length > 1 && shapes.includes(k)
                ? k === shapes[0] && <ToolGroup key="shapes" id="shapes" shared={shared} screen={screen} group={shapes} />
                : <IconButton key={k} svg={toolIcon(k)} title={toolTitle(screen, k)} on={k === tool} data={"tool-" + k} onClick={() => setTool(k)} />
            )}
        </div>
    );
}

let holding = false;

export function toolHeld() {
    return holding;
}

const LONE_CODE = /^(Control|Shift|Alt|Meta)(Left|Right)$/;

export function useToolKeys(shared: Shared, screen: Screen, hide: string[] = []) {
    const { tool, setTool } = useBrushes(shared);
    const live = useRef({ tool, setTool });
    live.current = { tool, setTool };
    const trail = useRef<[string, string]>([tool, tool]);
    if (trail.current[1] !== tool) trail.current = trail.current[1] === PICKER ? [trail.current[0], tool] : [trail.current[1], tool];
    const hold = useRef<{ code: string, back: string, lone: boolean, trail: [string, string] } | null>(null);
    const hidden = hide.join("|");
    useEffect(() => { registerExtraTools(toolKeys()); }, []);
    useEffect(() => {
        const skip = hidden ? hidden.split("|") : [];
        function release() {
            const h = hold.current;
            if (!h) return;
            hold.current = null;
            holding = false;
            trail.current = h.trail;
            live.current.setTool(h.back);
        }
        function down(e: KeyboardEvent) {
            if (hold.current?.lone && !LONE_CODE.test(e.code)) release();
            const tag = (e.target as HTMLElement)?.tagName;
            if (e.repeat || e.defaultPrevented || tag === "INPUT" || tag === "SELECT" || tag === "TEXTAREA") return;
            const hits = toolKeys().filter(t => !skip.includes(t))
                .map(t => [t, api().keys.mode(toolKeyId(screen, t), e)] as const)
                .filter(([, m]) => m);
            if (!hits.length) return;
            const { tool, setTool } = live.current;
            const held = hits.find(([, m]) => m === "hold");
            if (held) {
                if (hold.current || held[0] === tool) return;
                hold.current = { code: e.code, back: tool, lone: LONE_CODE.test(e.code), trail: trail.current };
                holding = true;
                setTool(held[0]);
                return;
            }
            release();
            const list = hits.map(([t]) => t);
            if (list.length === 1 && list[0] === tool) {
                const back = trail.current[0];
                if (back !== tool) setTool(back);
                return;
            }
            setTool(list[(list.indexOf(tool) + 1) % list.length]);
        }
        function up(e: KeyboardEvent) {
            if (hold.current && e.code === hold.current.code) release();
        }
        window.addEventListener("keydown", down);
        window.addEventListener("keyup", up);
        window.addEventListener("blur", release);
        return () => {
            window.removeEventListener("keydown", down);
            window.removeEventListener("keyup", up);
            window.removeEventListener("blur", release);
            release();
        };
    }, [screen, hidden]);
}

export function useBrushWheel(shared: Shared) {
    const { setting, updateSetting } = useBrushes(shared);
    const live = useRef({ setting, updateSetting });
    live.current = { setting, updateSetting };
    const [hud, setHud] = useState<{ text: string, x: number, y: number } | null>(null);
    const timer = useRef<number | undefined>(undefined);
    const [el, setEl] = useState<HTMLElement | null>(null);

    useEffect(() => {
        if (!el) return;
        function wheel(e: WheelEvent) {
            if (!e.shiftKey && !e.ctrlKey) return;
            e.preventDefault();
            e.stopPropagation();
            const d = (e.deltaY || e.deltaX) < 0 ? 1 : -1;
            const { setting, updateSetting } = live.current;
            let text: string;
            if (e.ctrlKey) {
                const opacity = Math.max(1, Math.min(100, setting.opacity === 1 && d > 0 ? 5 : setting.opacity + d * 5));
                updateSetting({ opacity });
                text = opacity + "%";
            } else {
                const size = Math.max(1, Math.min(64, setting.size + d));
                updateSetting({ size });
                text = size + "px";
            }
            const r = el!.getBoundingClientRect();
            setHud({ text, x: e.clientX - r.left, y: e.clientY - r.top });
            clearTimeout(timer.current);
            timer.current = window.setTimeout(() => setHud(null), 800);
        }
        el.addEventListener("wheel", wheel, { passive: false, capture: true });
        return () => el.removeEventListener("wheel", wheel, { capture: true });
    }, [el]);

    const view = hud && (
        <div data-hud style={{
            position: "absolute", left: hud.x + 14, top: hud.y - 30, pointerEvents: "none", padding: "2px 8px", fontSize: 12,
            backgroundColor: "var(--decorationBackground)", border: "1px solid var(--primaryBorder)", color: "var(--stressText)"
        }}>{hud.text}</div>
    );
    return { ref: setEl, hud: view };
}

export type RadialMode = "tools" | "colors" | "recent";

export function ToolRadial({ shared, x, y, mode, onClose, hide = [] }: { shared: Shared, x: number, y: number, mode: RadialMode, onClose: () => void, hide?: string[] }) {
    const { brushes, brush, setBrushKey, tool, setTool, settings } = useBrushes(shared);
    const [pagesDef] = useRadialPages(shared);
    const [palettes] = usePalettes(shared);
    const [paletteId, setPaletteId] = shared.use<string | null>(K.palette, null);
    const [toolPage, setToolPage] = shared.use<number>(K.toolPage, 0);
    const [color, setColor] = shared.use<string>(K.color, DEFAULT_COLOR);
    const [recent] = shared.use<string[]>(K.recent, []);

    const pages: RadialPage[] = mode === "tools"
        ? pagesDef.map(p => ({
            name: p.name,
            items: p.items.flatMap(item => {
                if (item.startsWith("tool:")) {
                    const key = item.slice(5);
                    if (!toolKeys().includes(key) || hide.includes(key)) return [];
                    return [{ id: item, title: toolName(key), icon: toolIcon(key), on: key === tool }];
                }
                const b = brushes.find(x => "brush:" + x.key === item);
                if (!b) return [];
                return [{ id: item, title: brushTitle(b, settingFor(b, settings, b.key)), icon: brushPreview(b), on: b.key === brush.key }];
            })
        })).filter(p => p.items.length)
        : mode === "colors"
            ? palettes.map(g => ({ name: g.name, items: g.colors.map((c, i) => ({ id: i + ":" + c, title: c, color: c, on: c === color })) }))
            : [{ name: "Recent", items: recent.map((c, i) => ({ id: i + ":" + c, title: c, color: c, on: c === color })) }];
    const colorPage = Math.max(0, palettes.findIndex(g => g.id === paletteId));

    return (
        <Radial x={x} y={y} pages={pages} dragButton
            page={mode === "tools" ? Math.min(toolPage, Math.max(0, pages.length - 1)) : mode === "colors" ? colorPage : 0}
            setPage={p => mode === "tools" ? setToolPage(p) : mode === "colors" ? setPaletteId(palettes[p]?.id ?? null) : undefined}
            onPick={item => {
                if (mode !== "tools") return setColor(item.color!);
                if (item.id.startsWith("tool:")) setTool(item.id.slice(5));
                else setBrushKey(item.id.slice(6));
            }}
            onClose={onClose} />
    );
}

export function EditorKeys({ shared }: { shared: Shared }) {
    const { brushes, brush, setBrushKey, setting, updateSetting } = useBrushes(shared);
    const { perfect, setPerfect, filled, setFilled } = usePaintOptions(shared);
    const [color, setColor] = shared.use<string>(K.color, DEFAULT_COLOR);
    const [recent] = shared.use<string[]>(K.recent, []);
    const [groups, setGroups] = usePalettes(shared);
    const [groupId, setGroupId] = shared.use<string | null>(K.palette, null);
    const group = groups.find(g => g.id === groupId) ?? groups[0];
    const colors = group?.colors ?? [];
    const at = colors.indexOf(normalizeHex(color) ?? color);
    const setColors = (c: string[]) => setGroups(groups.map(g => g.id === group!.id ? { ...g, colors: c } : g));
    const swap = (d: number) => { const a = colors.slice(); [a[at], a[at + d]] = [a[at + d], a[at]]; setColors(a); };
    const recentList = [color, ...recent.filter(c => c !== color)];
    const map: ActionMap = {
        "brushes.prev": () => setBrushKey(cycle(brushes.map(b => b.key), brush.key, -1)),
        "brushes.next": () => setBrushKey(cycle(brushes.map(b => b.key), brush.key, 1)),
        "brushes.overlap": () => updateSetting({ overlap: !setting.overlap }),
        "brushes.perfect": () => setPerfect(!perfect),
        "brushes.shapeFill": () => setFilled(!filled),
        "brushes.sizeUp": () => updateSetting({ size: Math.min(64, setting.size + 1) }),
        "brushes.sizeDown": () => updateSetting({ size: Math.max(1, setting.size - 1) }),
        "brushes.opacityUp": () => updateSetting({ opacity: Math.min(100, setting.opacity + 10) }),
        "brushes.opacityDown": () => updateSetting({ opacity: Math.max(1, setting.opacity - 10) }),
        "colors.recentNext": { run: () => setColor(recentList[1]), enabled: () => recentList.length > 1 },
        "colors.recentPrev": { run: () => setColor(recentList[recentList.length - 1]), enabled: () => recentList.length > 1 },
        "palette.prev": { run: () => setGroupId(cycle(groups.map(g => g.id), group!.id, -1)), enabled: () => groups.length > 1 },
        "palette.next": { run: () => setGroupId(cycle(groups.map(g => g.id), group!.id, 1)), enabled: () => groups.length > 1 },
        "palette.colorPrev": { run: () => setColor(colors[at < 0 ? colors.length - 1 : (at - 1 + colors.length) % colors.length]), enabled: () => colors.length > 0 },
        "palette.colorNext": { run: () => setColor(colors[at < 0 ? 0 : (at + 1) % colors.length]), enabled: () => colors.length > 0 },
        "palette.addColor": { run: () => { const c = normalizeHex(color); if (c) setColors([...colors, c]); }, enabled: () => !!group && at < 0 },
        "palette.swatchLeft": { run: () => swap(-1), enabled: () => at > 0 },
        "palette.swatchRight": { run: () => swap(1), enabled: () => at >= 0 && at < colors.length - 1 },
        "palette.swatchDelete": { run: () => setColors(colors.filter((_, j) => j !== at)), enabled: () => at >= 0 },
        "palette.copyHex": () => { navigator.clipboard.writeText(normalizeHex(color) ?? color).catch(() => { }); }
    };
    return <KeyActions map={map} />;
}
