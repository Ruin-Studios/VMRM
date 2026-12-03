import { memo, useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import type { Panel, PanelProps, SettingsSection, WorkspaceContext } from "vmrm-sdk";
import { Icon, IconButton, SvgIcon, svgs, type IconName } from "./icons";
import { Section, small } from "./section";
import { ModelPanel } from "./modelPanel";
import {
    alphaOf, blockRange, BLENDS, depthOf, FILTERS, groupThumb, hexToValue, hiddenByCollapse, imageToUrl, isInside, layersUrl, layerThumb, maskThumb, moveBlock, newFilter, newFilterLayer, newGroup, newLayer, normalizeHex, rgbHex, selectFrame, uid, withAlpha,
    type BlendMode, type FilterType, type Layer, type Texture
} from "./layers";
import { activeLayer, DEFAULT_COLOR, docTextureId, findModel, findTexture, K, remember, updateLayer, updateTexture } from "./texture";
import { api } from "./runtime";
import {
    brushJson, brushPreview, brushTitle, parseBrushes, settingFor, SQUARE, toBrushFile, toolIcon, toolKeys, toolName,
    addUserBrushes, GROUPS_KEY, NO_GROUPS, useBrushes, usePaintOptions, type BrushGroup, type BrushGroups, usePalettes, useRadialPages, useStored, type BrushSetting, type RadialPageDef, type UserBrush
} from "./brushes";
import { checkerBg } from "./Radial";
import { useJsReady } from "./jsBrush";
import { formatPalette, imageColors, MIN_PANEL, parsePalette, PALETTE_FORMATS } from "./palettes";
import type { PackData } from "./pack";
import { Vanilla } from "./vanilla";
import { useContextMenu, type MenuEntry } from "./contextMenu";
import { cycle, KeyActions, menuActions, type ActionMap } from "./actions";
import { alphaSelection, applyMask, canMergeDown, fillLayer, flatten, flipLayer, mergeDown, mergeVisible } from "./layerOps";
import { selectionStore, useSelection } from "./selection";

type P = PanelProps<PackData>;

const GAP = 3;
const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);
const BLEND_NAMES: Record<BlendMode, string> = { normal: "Normal", multiply: "Multiply", screen: "Screen", overlay: "Overlay", add: "Add", darken: "Darken", lighten: "Lighten" };

function Range({ label, value, min, max, onChange, field, unit = "" }: { label: string, value: number, min: number, max: number, onChange: (v: number) => void, field?: string, unit?: string }) {
    return (
        <div style={{ display: "flex", alignItems: "center", gap: 6, padding: "2px 8px" }} title={label}>
            <span className="dim" style={{ fontSize: 11, width: 58, flexShrink: 0, overflow: "hidden", textOverflow: "ellipsis" }}>{label}</span>
            <input type="range" min={min} max={max} value={value} data-field={field}
                onChange={e => onChange(Number(e.target.value))}
                style={{ flex: 1, minWidth: 30, accentColor: "var(--chosenWindowButtonBackground)" }} />
            <span style={{ fontSize: 11, width: 34, textAlign: "right" }}>{value}{unit}</span>
        </div>
    );
}

export function Popover({ anchor, onClose, children, width = 240 }: { anchor: DOMRect, onClose: () => void, children: React.ReactNode, width?: number }) {
    const ref = useRef<HTMLDivElement>(null);
    useEffect(() => {
        function down(e: PointerEvent) {
            if (!ref.current?.contains(e.target as Node)) onClose();
        }
        function key(e: KeyboardEvent) {
            if (e.key === "Escape") onClose();
        }
        const t = setTimeout(() => window.addEventListener("pointerdown", down), 0);
        window.addEventListener("keydown", key);
        return () => {
            clearTimeout(t);
            window.removeEventListener("pointerdown", down);
            window.removeEventListener("keydown", key);
        };
    }, []);
    const left = Math.max(4, Math.min(window.innerWidth - width - 4, anchor.left));
    const below = anchor.bottom + 4;
    const up = below + 200 > window.innerHeight;
    const place = up ? { bottom: window.innerHeight - anchor.top + 4 } : { top: below };
    return createPortal(
        <div ref={ref} data-popover style={{
            position: "fixed", left, ...place, width, maxHeight: Math.min(360, up ? anchor.top - 8 : window.innerHeight - below - 4), overflowY: "auto", zIndex: 900,
            backgroundColor: "var(--subSubBackground)", border: "1px solid var(--primaryBorder)", boxShadow: "0 4px 16px rgba(0,0,0,.3)"
        }}>{children}</div>,
        document.body
    );
}

function ColorEditor({ color, setColor }: { color: string, setColor: (c: string) => void }) {
    const [text, setText] = useState(color);
    useEffect(() => setText(color), [color]);
    function commit() {
        const c = normalizeHex(text);
        if (c) setColor(c);
        else setText(color);
    }
    return (
        <div>
            <div style={{ display: "flex", alignItems: "center", gap: 6, padding: "6px 8px 2px" }}>
                <div title="Color" style={{ position: "relative", width: 28, height: 28, flexShrink: 0, border: "1px solid var(--primaryBorder)", ...checkerBg(color) }}>
                    <input type="color" value={rgbHex(color)} data-color onChange={e => setColor(withAlpha(e.target.value, alphaOf(color)))}
                        style={{ position: "absolute", inset: 0, width: "100%", height: "100%", opacity: 0, cursor: "pointer" }} />
                </div>
                <input className="textInput" value={text} spellCheck={false} data-field="hex" title="Hex"
                    onChange={e => setText(e.target.value)} onBlur={commit} onKeyDown={e => e.key === "Enter" && (e.target as HTMLInputElement).blur()}
                    style={{ height: 24, width: 0, flex: 1, fontFamily: "monospace", fontSize: 11 }} />
            </div>
            <Range label="Alpha" min={0} max={255} value={alphaOf(color)} field="alpha" onChange={v => setColor(withAlpha(color, v))} />
        </div>
    );
}

function BrushSettingEditor({ setting, update, children }: { setting: BrushSetting, update: (patch: Partial<BrushSetting>) => void, children?: React.ReactNode }) {
    return (
        <div>
            <Range label="Size" min={1} max={64} value={setting.size} field="brush-size" unit="px" onChange={v => update({ size: v })} />
            <Range label="Opacity" min={1} max={100} value={setting.opacity} field="brush-opacity" unit="%" onChange={v => update({ opacity: v })} />
            <div style={{ display: "flex", padding: "0 4px" }}>
                <IconButton name="overlap" title={setting.overlap ? "Overlap In Stroke: On" : "Overlap In Stroke: Off"} on={setting.overlap} data="brush-overlap" onClick={() => update({ overlap: !setting.overlap })} />
                {children}
            </div>
        </div>
    );
}

function PaintOptions({ shared }: { shared: P["shared"] }) {
    const { perfect, setPerfect, filled, setFilled } = usePaintOptions(shared);
    return (
        <>
            <IconButton name="stairs" title={perfect ? "Pixel Perfect: On" : "Pixel Perfect: Off"} on={perfect} data="pixel-perfect" onClick={() => setPerfect(!perfect)} />
            <IconButton name="roller" title={filled ? "Filled Shapes: On" : "Filled Shapes: Off"} on={filled} data="shape-fill" onClick={() => setFilled(!filled)} />
        </>
    );
}

const Tools = memo(function Tools({ shared }: P) {
    const { brush, setting, updateSetting } = useBrushes(shared);
    const [color, setColor] = shared.use<string>(K.color, DEFAULT_COLOR);
    const [recent] = shared.use<string[]>(K.recent, []);

    return (
        <div style={{ display: "flex", height: "100%" }}>
            <div style={{ flex: 1, minWidth: 0, overflowY: "auto" }}>
                <div style={{ display: "flex", alignItems: "center", gap: 6, padding: "6px 8px 2px" }} title={brush.name} data-current-brush={brush.key}>
                    <div style={{ width: 24, height: 24, display: "flex", alignItems: "center", justifyContent: "center", border: "1px solid var(--subBorder)" }}>
                        <SvgIcon svg={brushPreview(brush)} size={18} color="var(--stressText)" />
                    </div>
                    <span style={{ fontSize: 12, fontWeight: 100, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{brush.name}</span>
                </div>
                <BrushSettingEditor setting={setting} update={updateSetting}><PaintOptions shared={shared} /></BrushSettingEditor>
                <div style={{ borderTop: "1px solid var(--subBorder)", marginTop: 4 }}>
                    <ColorEditor color={color} setColor={setColor} />
                </div>
                <div style={{ display: "flex", flexWrap: "wrap", gap: 2, padding: "4px 8px" }} data-recent>
                    {recent.filter(c => c !== color).slice(0, 15).map(c => (
                        <div key={c} title={c} onClick={() => setColor(c)} style={{ width: 16, height: 16, border: "1px solid var(--primaryBorder)", ...checkerBg(c) }} />
                    ))}
                </div>
            </div>
        </div>
    );
}, (a, b) => a.shared === b.shared);

function brushFromLayer(t: Texture, name: string): UserBrush | null {
    const l = activeLayer(t);
    if (!l.px) return null;
    let x0 = t.w, y0 = t.h, x1 = -1, y1 = -1;
    l.px.forEach((v, i) => {
        if (!(v & 255)) return;
        const x = i % t.w, y = (i / t.w) | 0;
        x0 = Math.min(x0, x); y0 = Math.min(y0, y); x1 = Math.max(x1, x); y1 = Math.max(y1, y);
    });
    if (x1 < 0) return null;
    const w = Math.min(64, x1 - x0 + 1), h = Math.min(64, y1 - y0 + 1);
    const data: number[] = [];
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) data.push(l.px[(y0 + y) * t.w + x0 + x] & 255);
    return { id: uid(), format: "vmrm-brush", version: 1, name, shape: { w, h, data }, size: Math.max(w, h), opacity: 100, overlap: false };
}

function Brushes({ shared, data, activeDoc, headless }: P & { headless?: boolean }) {
    const { brushes, brush, setBrushKey, user, setUser, settings, setSettings } = useBrushes(shared);
    const [armed, setArmed] = useState(false);
    const tex = findTexture(data, activeDoc);
    const exportable = toBrushFile(brush);
    useJsReady();
    const [grouping, setGrouping] = useStored<BrushGroups>(shared, GROUPS_KEY, "brushGroups", NO_GROUPS);
    const [renaming, setRenaming] = useState<string | null>(null);
    const menu = useContextMenu();
    const groups = grouping.groups;
    const groupOf = (key: string) => { const g = grouping.of[key]; return g && groups.some(x => x.id === g) ? g : null; };

    function addGroup(key?: string) {
        const g = { id: uid(), name: "Group " + (groups.length + 1) };
        setGrouping({ groups: [...groups, g], of: key ? { ...grouping.of, [key]: g.id } : grouping.of });
        setRenaming(g.id);
    }

    function renameGroup(id: string, name: string) {
        setRenaming(null);
        const v = name.trim().slice(0, 40);
        if (v) setGrouping({ ...grouping, groups: groups.map(g => g.id === id ? { ...g, name: v } : g) });
    }

    function moveGroup(id: string, by: number) {
        const i = groups.findIndex(g => g.id === id), j = i + by;
        if (i < 0 || j < 0 || j >= groups.length) return;
        const next = [...groups];
        [next[i], next[j]] = [next[j], next[i]];
        setGrouping({ ...grouping, groups: next });
    }

    function deleteGroup(id: string) {
        setGrouping({ groups: groups.filter(g => g.id !== id), of: Object.fromEntries(Object.entries(grouping.of).filter(([, g]) => g !== id)) });
    }

    function toggleGroup(id: string) {
        setGrouping({ ...grouping, groups: groups.map(g => g.id === id ? { ...g, collapsed: !g.collapsed || undefined } : g) });
    }

    function setGroup(key: string, id: string | null) {
        const { [key]: _, ...of } = grouping.of;
        setGrouping({ ...grouping, of: id ? { ...of, [key]: id } : of });
    }

    function removeKey(key: string) {
        setUser(user.filter(u => "user:" + u.id !== key));
        const { [key]: _, ...rest } = settings;
        setSettings(rest);
        if (grouping.of[key]) setGroup(key, null);
        if (brush.key === key) setBrushKey(SQUARE);
    }

    function addUser(b: UserBrush) {
        setUser([...user, b]);
        setBrushKey("user:" + b.id);
    }

    function fromLayer() {
        if (!tex) return;
        const b = brushFromLayer(tex, "Brush " + (user.length + 1));
        if (!b) return api().notify("The layer is empty.", "error");
        addUser(b);
    }

    async function importFile() {
        try {
            const file = await api().files.openText({ filters: [{ name: "VMRM Brush", extensions: ["vmbrush", "vmbrushpack"] }] });
            if (!file) return;
            const list = parseBrushes(file.text).brushes;
            if (!list.length) return;
            const r = await addUserBrushes(list, shared);
            if (r.keys[0]) setBrushKey(r.keys[0]);
        } catch (e) {
            api().notify(String(e instanceof Error ? e.message : e), "error");
        }
    }

    async function exportFile() {
        if (!exportable) return;
        const s = settingFor(brush, settings, brush.key);
        const file = { ...exportable, size: s.size, opacity: s.opacity, overlap: s.overlap };
        const path = await api().files.saveFile({
            defaultName: (brush.name.replace(/[\\/:*?"<>|]+/g, "_").trim() || "brush") + ".vmbrush",
            filters: [{ name: "VMRM Brush", extensions: ["vmbrush"] }],
            data: brushJson(file)
        });
        if (path) api().notify(path);
    }

    function remove() {
        if (!brush.user) return;
        if (!armed) return setArmed(true);
        setArmed(false);
        removeKey(brush.key);
    }

    const brushMenu = (b: typeof brush): MenuEntry[] => [
        { label: "No Group", checked: !groupOf(b.key), run: () => setGroup(b.key, null) },
        ...groups.map(g => ({ label: g.name, checked: groupOf(b.key) === g.id, run: () => setGroup(b.key, g.id) })),
        { separator: true },
        { label: "New Group", run: () => addGroup(b.key) },
        ...(b.user ? [{ separator: true } as MenuEntry, { label: "Delete", danger: true, run: () => removeKey(b.key) }] : [])
    ];

    const groupMenu = (g: BrushGroup, i: number): MenuEntry[] => [
        { label: "Rename", run: () => setRenaming(g.id) },
        { label: "New Group", run: () => addGroup() },
        { separator: true },
        { label: "Move Up", disabled: i === 0, run: () => moveGroup(g.id, -1) },
        { label: "Move Down", disabled: i === groups.length - 1, run: () => moveGroup(g.id, 1) },
        { separator: true },
        { label: "Delete Group", danger: true, run: () => deleteGroup(g.id) }
    ];

    const tile = (b: typeof brush) => {
        const on = b.key === brush.key;
        return (
            <div key={b.key} title={brushTitle(b, settingFor(b, settings, b.key))} data-brush={b.key} onClick={() => setBrushKey(b.key)}
                onContextMenu={e => menu.open(e, brushMenu(b))}
                style={{
                    width: 36, height: 36, display: "flex", alignItems: "center", justifyContent: "center", boxSizing: "border-box",
                    border: "1px solid " + (on ? "var(--stressText)" : "var(--subBorder)"),
                    backgroundColor: on ? "var(--subSubBackground)" : "transparent"
                }}>
                <SvgIcon svg={brushPreview(b)} size={24} color={on ? "var(--stressText)" : "var(--subText)"} />
            </div>
        );
    };

    if (headless) return <KeyActions map={{
        "brushes.fromLayer": { run: fromLayer, enabled: () => !!tex },
        "brushes.import": importFile,
        "brushes.export": { run: exportFile, enabled: () => !!exportable },
        "brushes.delete": { run: remove, enabled: () => !!brush.user }
    }} />;
    return (
        <div style={{ display: "flex", flexDirection: "column", height: "100%" }}>
            <div style={{ display: "flex", alignItems: "center", borderBottom: "1px solid var(--subBorder)", flexShrink: 0, flexWrap: "wrap" }}>
                <IconButton name="plus" title="New Brush From Layer" data="brush-from-layer" size={12} disabled={!tex} onClick={fromLayer} />
                <IconButton name="fileImport" title="Import Brush" data="brush-import" size={12} onClick={importFile} />
                <IconButton name="fileExport" title={exportable ? "Export Brush" : "Script brushes cannot be exported"} data="brush-export" size={12} disabled={!exportable} onClick={exportFile} />
                <div onMouseLeave={() => setArmed(false)}>
                    <IconButton name={armed ? "check" : "trash"} danger={armed} title="Delete Brush" data="brush-delete" size={12} disabled={!brush.user} onClick={remove} />
                </div>
                <IconButton name="folderClosed" title="New Group" data="brush-group-new" size={12} onClick={() => addGroup()} />
            </div>
            <div data-brush-list onContextMenu={e => menu.open(e, [{ label: "New Group", run: () => addGroup() }])}
                style={{ flex: 1, minHeight: 0, overflow: "auto", display: "flex", flexWrap: "wrap", alignContent: "flex-start", gap: GAP, padding: 6 }}>
                {brushes.filter(b => !groupOf(b.key)).map(tile)}
                {groups.map((g, i) => {
                    const members = brushes.filter(b => groupOf(b.key) === g.id);
                    return [
                        <div key={"group:" + g.id} data-brush-group={g.id} onClick={() => renaming !== g.id && toggleGroup(g.id)} onDoubleClick={() => setRenaming(g.id)}
                            onContextMenu={e => menu.open(e, groupMenu(g, i))}
                            style={{ flexBasis: "100%", minWidth: 0, maxWidth: "100%", boxSizing: "border-box", display: "flex", alignItems: "center", gap: 6, height: 24, marginTop: 4, borderBottom: "1px solid var(--subBorder)", cursor: "pointer", userSelect: "none" }}>
                            <Icon name={g.collapsed ? "chevronRight" : "chevronDown"} size={9} color="var(--darkText)" />
                            {renaming === g.id ? (
                                <input autoFocus className="textInput" defaultValue={g.name} spellCheck={false} data-field="group-name"
                                    style={{ height: 20, flex: 1, width: 0, minWidth: 0, boxSizing: "border-box", padding: "0 4px", fontSize: 12 }} onClick={e => e.stopPropagation()}
                                    onFocus={e => e.currentTarget.select()} onBlur={e => renameGroup(g.id, e.currentTarget.value)}
                                    onKeyDown={e => { if (e.key === "Enter") e.currentTarget.blur(); else if (e.key === "Escape") setRenaming(null); }} />
                            ) : (
                                <span style={{ flex: 1, minWidth: 0, fontSize: 12, color: "var(--subText)", overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{g.name}</span>
                            )}
                            <span className="small dim">{members.length}</span>
                        </div>,
                        ...(g.collapsed ? [] : members.map(tile))
                    ];
                })}
            </div>
            {menu.menu}
        </div>
    );
}

function useBox(): [(el: HTMLElement | null) => void, { w: number, h: number }] {
    const [el, setEl] = useState<HTMLElement | null>(null);
    const [box, setBox] = useState({ w: 0, h: 0 });
    useEffect(() => {
        if (!el) return;
        const ro = new ResizeObserver(() => setBox({ w: el.clientWidth, h: el.clientHeight }));
        ro.observe(el);
        return () => ro.disconnect();
    }, [el]);
    return [setEl, box];
}

function Palette({ shared, dock, data, activeDoc, headless }: P & { headless?: boolean }) {
    const [groups, setGroups, ready] = usePalettes(shared);
    const [groupId, setGroupId] = shared.use<string | null>(K.palette, null);
    const [color, setColor] = shared.use<string>(K.color, DEFAULT_COLOR);
    const [columns, setColumns] = useStored<number>(shared, "img.paletteColumns", "paletteColumns", 2);
    const [renaming, setRenaming] = useState<string | null>(null);
    const swatchCtx = useContextMenu();
    const [armed, setArmed] = useState(false);
    const [exportAt, setExportAt] = useState<DOMRect | null>(null);
    const [grid, box] = useBox();
    const group = groups.find(g => g.id === groupId) ?? groups[0];
    const bottom = dock === "bottom";
    const [swatchDrop, setSwatchDrop] = useState<number | null>(null);
    const swatchDragged = useRef(false);

    function dragSwatch(e: React.PointerEvent, from: number) {
        if (e.button !== 0) return;
        const x0 = e.clientX, y0 = e.clientY;
        let on = false, to: number | null = null;
        swatchDragged.current = false;
        const move = (ev: PointerEvent) => {
            if (!on && Math.hypot(ev.clientX - x0, ev.clientY - y0) < 5) return;
            on = true;
            swatchDragged.current = true;
            const el = (document.elementFromPoint(ev.clientX, ev.clientY) as HTMLElement | null)?.closest("[data-swatch-index]") as HTMLElement | null;
            if (!el) { to = null; setSwatchDrop(null); return; }
            const i = Number(el.dataset.swatchIndex);
            const r = el.getBoundingClientRect();
            const after = bottom ? ev.clientY > r.top + r.height / 2 : ev.clientX > r.left + r.width / 2;
            to = Math.min(group.colors.length, i + (after && i < group.colors.length ? 1 : 0));
            setSwatchDrop(to);
        };
        const up = () => {
            window.removeEventListener("pointermove", move);
            window.removeEventListener("pointerup", up);
            setSwatchDrop(null);
            if (on && to !== null && to !== from && to !== from + 1) {
                const a = group.colors.slice();
                const [c] = a.splice(from, 1);
                a.splice(to > from ? to - 1 : to, 0, c);
                setGroup(a);
            }
            setTimeout(() => { swatchDragged.current = false; }, 0);
        };
        window.addEventListener("pointermove", move);
        window.addEventListener("pointerup", up);
    }

    function dropLine(i: number) {
        if (swatchDrop === null) return null;
        if (swatchDrop === i) return bottom ? "inset 0 3px 0 var(--stressText)" : "inset 3px 0 0 var(--stressText)";
        if (swatchDrop === i + 1 && i === group.colors.length - 1) return bottom ? "inset 0 -3px 0 var(--stressText)" : "inset -3px 0 0 var(--stressText)";
        return null;
    }

    function setGroup(colors: string[]) {
        setGroups(groups.map(g => g.id === group.id ? { ...g, colors } : g));
    }

    function add() {
        const c = normalizeHex(color);
        if (c && !group.colors.includes(c)) setGroup([...group.colors, c]);
    }

    function fromImage() {
        const t = findTexture(data, activeDoc);
        if (!t) return;
        const colors = imageColors(t);
        if (!colors.length) return api().notify("The image has no colors.", "error");
        const g = { id: uid(), name: t.path.split("/").pop() || "Image", colors: colors.slice(0, 256) };
        setGroups([...groups, g]);
        setGroupId(g.id);
        if (colors.length > 256) api().notify("Only the first 256 colors were saved.");
    }

    function newGroup() {
        const g = { id: uid(), name: "Palette " + (groups.length + 1), colors: [] };
        setGroups([...groups, g]);
        setGroupId(g.id);
        setRenaming(g.id);
    }

    function removeGroup() {
        if (!armed) return setArmed(true);
        setArmed(false);
        const next = groups.filter(g => g.id !== group.id);
        setGroups(next);
        setGroupId(next[0]?.id ?? null);
    }

    async function importFile() {
        try {
            const file = await api().files.openText({ filters: [{ name: "Palette", extensions: PALETTE_FORMATS.map(f => f.ext) }] });
            if (!file) return;
            const parsed = parsePalette(file.name, file.text);
            if (!parsed.colors.length) return api().notify("No colors found.", "error");
            const g = { id: uid(), name: parsed.name, colors: parsed.colors };
            setGroups([...groups, g]);
            setGroupId(g.id);
        } catch (e) {
            api().notify(String(e instanceof Error ? e.message : e), "error");
        }
    }

    async function exportFile(format: string) {
        setExportAt(null);
        const f = PALETTE_FORMATS.find(x => x.id === format)!;
        const path = await api().files.saveFile({
            defaultName: (group.name.replace(/[\\/:*?"<>|]+/g, "_").trim() || "palette") + "." + f.ext,
            filters: [{ name: f.name, extensions: [f.ext] }],
            data: formatPalette(format, group)
        });
        if (path) api().notify(path);
    }

    if (!ready || !group) return null;
    const count = group.colors.length;
    const cell = Math.max(10, Math.floor((MIN_PANEL - 1 - 6 - 12 - (columns - 1) * GAP) / columns));
    const fit = (n: number) => Math.max(1, Math.floor((n - 12 + GAP) / (cell + GAP)));
    const lines = fit(bottom ? box.h : box.w);
    const along = fit(bottom ? box.w : box.h);
    const total = Math.ceil(Math.max(count + 1, lines * along) / lines) * lines;
    if (headless) return <KeyActions map={{
        "palette.new": newGroup,
        "palette.fromImage": { run: fromImage, enabled: () => !!findTexture(data, activeDoc) },
        "palette.import": importFile,
        "palette.delete": { run: removeGroup, enabled: () => groups.length > 1 },
        "palette.larger": { run: () => setColumns(columns - 1), enabled: () => columns > 1 },
        "palette.smaller": { run: () => setColumns(columns + 1), enabled: () => columns < 8 }
    }} />;
    return (
        <div style={{ display: "flex", flexDirection: "column", height: "100%" }}>
            <KeyActions map={{
                "palette.export": () => setExportAt(exportAt ? null : (document.querySelector('[data-action="palette-export"]') as HTMLElement | null)?.getBoundingClientRect() ?? new DOMRect(200, 200, 0, 0)),
                "palette.rename": () => setRenaming(group.id)
            }} />
            {swatchCtx.menu}
            <div style={{ display: "flex", alignItems: "stretch", borderBottom: "1px solid var(--subBorder)", flexShrink: 0, overflowX: "auto" }} data-palette-tabs>
                {groups.map(g => renaming === g.id ? (
                    <input key={g.id} className="textInput" autoFocus defaultValue={g.name} spellCheck={false} data-field="palette-name"
                        style={{ height: 24, width: 90, fontSize: 11 }}
                        onBlur={e => { const n = e.target.value.trim(); if (n) setGroups(groups.map(x => x.id === g.id ? { ...x, name: n } : x)); setRenaming(null); }}
                        onKeyDown={e => e.key === "Enter" && (e.target as HTMLInputElement).blur()} />
                ) : (
                    <div key={g.id} title={g.name} data-palette-tab={g.name}
                        onClick={() => setGroupId(g.id)} onDoubleClick={() => setRenaming(g.id)}
                        style={{
                            padding: "0 8px", display: "flex", alignItems: "center", fontSize: 11, fontWeight: 100, whiteSpace: "nowrap", cursor: "default",
                            color: g.id === group.id ? "var(--stressText)" : "var(--darkText)",
                            boxShadow: g.id === group.id ? "inset 0 -2px 0 var(--chosenWindowButtonBackground)" : "none",
                            backgroundColor: g.id === group.id ? "var(--subSubBackground)" : "transparent"
                        }}>{g.name}</div>
                ))}
                <IconButton name="plus" title="New Palette" data="palette-new" size={10} onClick={newGroup} />
            </div>
            <div style={{ display: "flex", alignItems: "center", borderBottom: "1px solid var(--subBorder)", flexShrink: 0, flexWrap: "wrap" }}>
                <IconButton name="image" title="New Palette From Image" data="palette-from-image" size={12} disabled={!findTexture(data, activeDoc)} onClick={fromImage} />
                <IconButton name="fileImport" title="Import" data="palette-import" size={12} onClick={importFile} />
                <div onClick={e => setExportAt((e.currentTarget as HTMLElement).getBoundingClientRect())}>
                    <IconButton name="fileExport" title="Export" data="palette-export" size={12} on={!!exportAt} />
                </div>
                <div onMouseLeave={() => setArmed(false)}>
                    <IconButton name={armed ? "check" : "trash"} danger={armed} title="Delete Palette" data="palette-delete" size={12} disabled={groups.length <= 1} onClick={removeGroup} />
                </div>
                <span style={{ marginLeft: "auto" }} />
                <IconButton name="minus" title="Larger Swatches" data="palette-cols-minus" size={11} disabled={columns <= 1} onClick={() => setColumns(columns - 1)} />
                <span className="dim small" data-columns={columns} title="Columns At Minimum Width" style={{ width: 14, textAlign: "center" }}>{columns}</span>
                <IconButton name="plus" title="Smaller Swatches" data="palette-cols-plus" size={11} disabled={columns >= 8} onClick={() => setColumns(columns + 1)} />
            </div>
            <div ref={grid} style={{ flex: "1 1 auto", minHeight: 0, overflow: "auto", scrollbarGutter: "stable" }}>
                <div data-palette style={{
                    display: "grid", gap: GAP, padding: 6, boxSizing: "border-box",
                    ...(bottom
                        ? { gridTemplateRows: `repeat(${lines}, ${cell}px)`, gridAutoFlow: "column" as const, gridAutoColumns: `${cell}px` }
                        : { gridTemplateColumns: `repeat(${lines}, ${cell}px)`, gridAutoRows: `${cell}px` })
                }}>
                    {Array.from({ length: total }, (_, i) => {
                        if (i < count) {
                            const c = group.colors[i];
                            return (
                                <div key={i} title={c} data-swatch={c} data-swatch-index={i}
                                    onPointerDown={e => dragSwatch(e, i)}
                                    onClick={() => { if (!swatchDragged.current) setColor(c); }}
                                    onContextMenu={e => swatchCtx.open(e, [
                                        { label: "Use Color", run: () => setColor(c) },
                                        { label: "Replace With Current", disabled: c === color, run: () => setGroup(group.colors.map((x, j) => j === i ? color : x)) },
                                        { label: "Insert Current Before", run: () => { const a = group.colors.slice(); a.splice(i, 0, color); setGroup(a); } },
                                        { label: "Copy Hex", run: () => { navigator.clipboard.writeText(c).catch(() => { }); } },
                                        { separator: true },
                                        { label: "Move Left", disabled: i === 0, run: () => { const a = group.colors.slice(); [a[i - 1], a[i]] = [a[i], a[i - 1]]; setGroup(a); } },
                                        { label: "Move Right", disabled: i >= count - 1, run: () => { const a = group.colors.slice(); [a[i + 1], a[i]] = [a[i], a[i + 1]]; setGroup(a); } },
                                        { separator: true },
                                        { label: "Delete", danger: true, run: () => setGroup(group.colors.filter((_, j) => j !== i)) }
                                    ])}
                                    style={{ boxSizing: "border-box", border: "1px solid var(--primaryBorder)", ...checkerBg(c), boxShadow: [dropLine(i), c === color ? "0 0 0 2px var(--stressText)" : null].filter(Boolean).join(", ") || "none" }} />
                            );
                        }
                        return (
                            <div key={i} title="Add" data-empty={i === count ? "plus" : "empty"} data-swatch-index={i === count ? count : undefined} onClick={add}
                                style={{ boxSizing: "border-box", border: "1px dashed var(--primaryBorder)", display: "flex", alignItems: "center", justifyContent: "center" }}>
                                {i === count && <Icon name="plus" size={9} color="var(--darkText)" />}
                            </div>
                        );
                    })}
                </div>
            </div>
            {exportAt && (
                <Popover anchor={exportAt} onClose={() => setExportAt(null)} width={160}>
                    {PALETTE_FORMATS.map(f => (
                        <div key={f.id} className="listElement" data-export-format={f.id} style={{ minHeight: 26, fontSize: 12 }} onClick={() => exportFile(f.id)}>{f.name} (.{f.ext})</div>
                    ))}
                </Popover>
            )}
        </div>
    );
}

const thumbCache = new WeakMap<object, string>();

function LayerThumb({ layer, all, w, h, mask, chosen, onClick, title }: { layer: Layer, all?: Layer[], w: number, h: number, mask?: boolean, chosen: boolean, onClick: (e: React.MouseEvent) => void, title: string }) {
    const group = !mask && layer.kind === "group" && all;
    const key = mask ? layer.mask : group ? all : layer.px;
    const url = useMemo(() => {
        if (!key) return null;
        if (group) return imageToUrl(groupThumb(all, layer.id, w, h));
        let u = thumbCache.get(key);
        if (!u) {
            const img = mask ? maskThumb(key as number[], w, h) : layerThumb(layer, w, h);
            if (img) thumbCache.set(key, u = imageToUrl(img));
        }
        return u ?? null;
    }, [key, layer.filters]);
    return (
        <div onClick={onClick} title={title} data-thumb={mask ? "mask" : url ? "layer" : "filter"} style={{
            width: 30, height: 30, flexShrink: 0, display: "flex", alignItems: "center", justifyContent: "center",
            backgroundColor: "var(--subSubBackground)",
            border: "1px solid " + (chosen ? "var(--stressText)" : "var(--subBorder)")
        }}>
            {url ? <img src={url} style={{ width: 28, height: 28, imageRendering: "pixelated", objectFit: "contain" }} /> : <Icon name={layer.kind === "group" ? "folderClosed" : "filter"} size={12} color="var(--subText)" />}
        </div>
    );
}

function FilterEditor({ f, onChange, onRemove, onMove }: {
    f: Layer["filters"][number],
    onChange: (f: Layer["filters"][number]) => void,
    onRemove?: () => void,
    onMove?: (d: number) => void
}) {
    const def = FILTERS[f.type];
    return (
        <div style={{ borderBottom: "1px solid var(--subBorder)", paddingBottom: 4 }} data-filter={f.type}>
            <div style={{ display: "flex", alignItems: "center", paddingLeft: 8 }}>
                <span style={{ fontSize: 12, flex: 1, color: f.enabled ? "var(--subText)" : "var(--darkText)" }}>{def.name}</span>
                <IconButton name={f.enabled ? "eye" : "eyeOff"} title={f.enabled ? "Disable" : "Enable"} size={11} onClick={() => onChange({ ...f, enabled: !f.enabled })} />
                {onMove && <IconButton name="up" title="Move Up" size={11} onClick={() => onMove(-1)} />}
                {onMove && <IconButton name="down" title="Move Down" size={11} onClick={() => onMove(1)} />}
                {onRemove && <IconButton name="trash" title="Remove" size={11} data="filter-remove" onClick={onRemove} />}
            </div>
            {def.params.map(p => p.kind === "range" ? (
                <Range key={p.id} label={cap(p.id)} min={p.min} max={p.max} value={Number(f.params[p.id] ?? p.default)} field={f.type + "." + p.id}
                    onChange={v => onChange({ ...f, params: { ...f.params, [p.id]: v } })} />
            ) : (
                <div key={p.id} style={{ display: "flex", alignItems: "center", gap: 6, padding: "2px 8px" }}>
                    <span className="dim" style={{ fontSize: 11, width: 58 }}>{cap(p.id)}</span>
                    <input type="color" title={cap(p.id)} value={String(f.params[p.id] ?? p.default)} onChange={e => onChange({ ...f, params: { ...f.params, [p.id]: e.target.value } })}
                        style={{ width: 28, height: 20, padding: 0, border: "1px solid var(--primaryBorder)", background: "none" }} />
                </div>
            ))}
        </div>
    );
}

function FilterList({ tex, layer, setData, adding, setAdding }: { tex: Texture, layer: Layer, setData: P["setData"], adding: boolean, setAdding: (v: boolean) => void }) {
    const set = (fn: (l: Layer) => Layer) => updateLayer(setData, tex.id, layer.id, fn);
    return (
        <div data-filter-list={layer.name}>
            {adding && layer.kind === "normal" && (
                <div style={{ borderBottom: "1px solid var(--subBorder)" }}>
                    {(Object.keys(FILTERS) as FilterType[]).map(f => (
                        <div key={f} className="listElement" data-add-filter={f} style={{ minHeight: 26, fontSize: 12 }}
                            onClick={() => { set(l => ({ ...l, filters: [...l.filters, newFilter(f)] })); setAdding(false); }}>{FILTERS[f].name}</div>
                    ))}
                </div>
            )}
            {layer.filters.map((f, i) => (
                <FilterEditor key={f.id} f={f}
                    onChange={nf => set(l => ({ ...l, filters: l.filters.map(x => x.id === f.id ? nf : x) }))}
                    onRemove={layer.kind === "normal" ? () => set(l => ({ ...l, filters: l.filters.filter(x => x.id !== f.id) })) : undefined}
                    onMove={layer.kind === "normal" && layer.filters.length > 1 ? d => set(l => {
                        const a = l.filters.slice(), j = i + d;
                        if (j < 0 || j >= a.length) return l;
                        [a[i], a[j]] = [a[j], a[i]];
                        return { ...l, filters: a };
                    }) : undefined} />
            ))}
        </div>
    );
}

function Layers(props: P & { headless?: boolean }) {
    const { data, setData, activeDoc, dock, shared, project } = props;
    const tex = findTexture(data, activeDoc);
    const [maskEdit, setMaskEdit] = shared.use<boolean>(K.maskEdit, false);
    const [color] = shared.use<string>(K.color, DEFAULT_COLOR);
    const sel = useSelection(tex?.id);
    const ctx = useContextMenu();
    const [menu, setMenu] = useState<DOMRect | null>(null);
    const [drop, setDrop] = useState<{ id: string, at: "above" | "below" | "into" } | null>(null);
    const dragged = useRef(false);
    const [adding, setAdding] = useState(false);
    const [renaming, setRenaming] = useState<string | null>(null);
    const [sections, setSections] = useStored<Record<string, boolean>>(shared, "img.layerSections", "layerSections", {});
    if (!tex) return null;
    const layer = activeLayer(tex);
    const index = tex.layers.indexOf(layer);
    const vertical = dock !== "bottom";
    const shown = tex.layers.filter(l => !hiddenByCollapse(tex.layers, l));
    const ordered = vertical ? [...shown].reverse() : shown;
    const toggle = (id: string) => setSections({ ...sections, [id]: !sections[id] });
    const set = (fn: (l: Layer) => Layer) => updateLayer(setData, tex.id, layer.id, fn);

    function edit(fn: (layers: Layer[]) => { layers: Layer[], active?: string }) {
        remember(project.id, tex!);
        updateTexture(setData, tex!.id, t => {
            const r = fn(t.layers);
            return { ...t, layers: r.layers, active: r.active ?? t.active };
        });
    }

    function placeNew(ls: Layer[], l: Layer) {
        const cur = ls.find(x => x.id === layer.id) ?? ls[ls.length - 1];
        const i = ls.indexOf(cur);
        const a = ls.slice();
        if (cur.kind === "group" && !cur.collapsed) a.splice(i, 0, { ...l, parent: cur.id });
        else a.splice(i + 1, 0, cur.parent ? { ...l, parent: cur.parent } : l);
        return a;
    }

    function insertAbove(l: Layer) {
        edit(ls => ({ layers: placeNew(ls, l), active: l.id }));
        setMaskEdit(false);
    }

    function select(id: string, mask: boolean) {
        updateTexture(setData, tex!.id, t => ({ ...t, active: id }));
        setMaskEdit(mask);
    }

    function siblings(ls: Layer[], l: Layer) {
        return ls.filter(x => x.parent === l.parent || (!x.parent && !l.parent));
    }

    function moveSibling(l: Layer, d: number) {
        edit(ls => {
            const sib = siblings(ls, l);
            const k = sib.findIndex(x => x.id === l.id), other = sib[k + d];
            if (!other) return { layers: ls };
            const [s0, e0] = blockRange(ls, other.id);
            return { layers: moveBlock(ls, l.id, d > 0 ? e0 + 1 : s0, l.parent) };
        });
    }

    function moveEnd(l: Layer, front: boolean) {
        edit(ls => {
            const sib = siblings(ls, l);
            const edge = front ? sib[sib.length - 1] : sib[0];
            if (!edge || edge.id === l.id) return { layers: ls };
            const [s0, e0] = blockRange(ls, edge.id);
            return { layers: moveBlock(ls, l.id, front ? e0 + 1 : s0, l.parent) };
        });
    }

    function canMove(l: Layer, d: number) {
        const sib = siblings(tex!.layers, l);
        const k = sib.findIndex(x => x.id === l.id);
        return k + d >= 0 && k + d < sib.length;
    }

    function moveBy(d: number) {
        moveSibling(layer, d);
    }

    function newPlain() {
        insertAbove(newLayer(tex!.w, tex!.h, "Layer " + (tex!.layers.filter(l => l.kind === "normal").length + 1)));
    }

    function newGroupLayer() {
        insertAbove(newGroup("Group " + (tex!.layers.filter(l => l.kind === "group").length + 1)));
    }

    function groupThis(l: Layer) {
        const g = newGroup("Group " + (tex!.layers.filter(x => x.kind === "group").length + 1));
        edit(ls => {
            const [, e0] = blockRange(ls, l.id);
            const a = ls.slice();
            a.splice(e0 + 1, 0, l.parent ? { ...g, parent: l.parent } : g);
            return { layers: a.map(x => x.id === l.id ? { ...x, parent: g.id } : x), active: g.id };
        });
    }

    function ungroup(g: Layer) {
        edit(ls => ({
            layers: ls.filter(x => x.id !== g.id).map(x => x.parent === g.id ? (g.parent ? { ...x, parent: g.parent } : (({ parent, ...r }) => r as Layer)(x)) : x),
            active: ls.find(x => x.parent === g.id)?.id ?? ls.find(x => x.id !== g.id)?.id
        }));
    }

    function duplicate(l: Layer) {
        edit(ls => {
            const [s0, e0] = blockRange(ls, l.id);
            const ids = new Map(ls.slice(s0, e0 + 1).map(x => [x.id, uid()]));
            const copies = ls.slice(s0, e0 + 1).map(x => ({
                ...x, id: ids.get(x.id)!, from: x.id, name: x.id === l.id ? x.name + " Copy" : x.name,
                parent: x.parent && ids.has(x.parent) ? ids.get(x.parent) : x.parent,
                filters: x.filters.map(f => ({ ...f, id: uid() }))
            }));
            const a = ls.slice();
            a.splice(e0 + 1, 0, ...copies);
            return { layers: a, active: ids.get(l.id) };
        });
        setMaskEdit(false);
    }

    function remove(l: Layer) {
        edit(ls => {
            const [s0, e0] = blockRange(ls, l.id);
            const a = [...ls.slice(0, s0), ...ls.slice(e0 + 1)];
            if (!a.length) return { layers: ls };
            return { layers: a, active: a.some(x => x.id === layer.id) ? layer.id : a[Math.max(0, Math.min(a.length - 1, s0 - 1))].id };
        });
        setMaskEdit(false);
    }

    function dropOn(drag: string, id: string, at: "above" | "below" | "into") {
        const target = tex!.layers.find(x => x.id === id);
        if (!target || id === drag || isInside(tex!.layers, target, drag)) return;
        edit(ls => {
            const t = ls.find(x => x.id === id)!;
            const [s0, e0] = blockRange(ls, id);
            if (at === "into") return { layers: moveBlock(ls, drag, e0, t.id), active: drag };
            return { layers: moveBlock(ls, drag, at === "above" ? e0 + 1 : s0, t.parent), active: drag };
        });
    }

    function startDrag(e: React.PointerEvent, l: Layer) {
        if (e.button !== 0 || (e.target as HTMLElement).closest("input,[data-action]")) return;
        const x0 = e.clientX, y0 = e.clientY;
        let on = false, target: { id: string, at: "above" | "below" | "into" } | null = null;
        dragged.current = false;
        const move = (ev: PointerEvent) => {
            if (!on && Math.hypot(ev.clientX - x0, ev.clientY - y0) < 5) return;
            if (!on) {
                on = true;
                dragged.current = true;
                select(l.id, false);
            }
            const el = (document.elementFromPoint(ev.clientX, ev.clientY) as HTMLElement | null)?.closest("[data-layer-id]") as HTMLElement | null;
            const id = el?.dataset.layerId;
            const t = id ? tex!.layers.find(x => x.id === id) : undefined;
            if (!el || !t || t.id === l.id || isInside(tex!.layers, t, l.id)) {
                target = null;
                setDrop(null);
                return;
            }
            const r = el.getBoundingClientRect();
            const f = vertical ? (ev.clientY - r.top) / r.height : (ev.clientX - r.left) / r.width;
            const high = vertical ? f < .5 : f > .5;
            const at = t.kind === "group" && f > .25 && f < .75 ? "into" : high ? "above" : "below";
            target = { id: t.id, at };
            setDrop(target);
        };
        const up = () => {
            window.removeEventListener("pointermove", move);
            window.removeEventListener("pointerup", up);
            setDrop(null);
            if (on && target) dropOn(l.id, target.id, target.at);
            setTimeout(() => { dragged.current = false; }, 0);
        };
        window.addEventListener("pointermove", move);
        window.addEventListener("pointerup", up);
    }

    function moveTo(l: Layer, front: boolean) {
        moveEnd(l, front);
    }

    function patch(l: Layer, fn: (x: Layer) => Layer) {
        edit(ls => ({ layers: ls.map(x => x.id === l.id ? fn(x) : x) }));
    }

    function layerItems(l: Layer, anchor: () => DOMRect): MenuEntry[] {
        const i = tex!.layers.findIndex(x => x.id === l.id);
        const n = tex!.layers.length;
        const size = tex!.w * tex!.h;
        const g = l.kind === "group";
        const others = tex!.layers.filter(x => x.id !== l.id);
        const solo = others.length > 0 && l.visible && others.every(x => !x.visible);
        return [
            { label: "New Layer", action: "layers.new", run: newPlain },
            { label: "New Group", action: "layers.newGroup", run: newGroupLayer },
            { label: "Duplicate Layer", action: "layers.duplicate", run: () => duplicate(l) },
            { label: "Delete Layer", action: "layers.delete", danger: true, disabled: blockRange(tex!.layers, l.id)[1] - blockRange(tex!.layers, l.id)[0] + 1 >= n, run: () => remove(l) },
            { separator: true },
            { label: "Group Layer", action: "layers.group", run: () => groupThis(l) },
            ...(g ? [{ label: "Ungroup", action: "layers.ungroup", run: () => ungroup(l) }, { label: l.collapsed ? "Expand" : "Collapse", action: "layers.collapse", run: () => patch(l, x => ({ ...x, collapsed: !x.collapsed })) }] : []),
            { separator: true },
            { label: "Rename", action: "layers.rename", run: () => setRenaming(l.id) },
            { label: l.visible ? "Hide" : "Show", action: "layers.visible", run: () => patch(l, x => ({ ...x, visible: !x.visible })) },
            { label: solo ? "Show All" : "Show Only This", action: "layers.solo", run: () => edit(ls => ({ layers: ls.map(x => ({ ...x, visible: solo ? true : x.id === l.id })) })) },
            { separator: true },
            { label: "Bring To Front", action: "layers.front", disabled: !canMove(l, 1), run: () => moveTo(l, true) },
            { label: "Move Up", action: "layers.up", disabled: !canMove(l, 1), run: () => moveSibling(l, 1) },
            { label: "Move Down", action: "layers.down", disabled: !canMove(l, -1), run: () => moveSibling(l, -1) },
            { label: "Send To Back", action: "layers.back", disabled: !canMove(l, -1), run: () => moveTo(l, false) },
            { separator: true },
            { label: "Merge Down", action: "layers.mergeDown", disabled: !canMergeDown(tex!.layers, i), run: () => edit(ls => mergeDown(ls, i, tex!.w, tex!.h)) },
            { label: "Merge Visible", action: "layers.mergeVisible", disabled: tex!.layers.filter(x => x.visible).length < 2, run: () => edit(ls => mergeVisible(ls, tex!.w, tex!.h) ?? { layers: ls }) },
            { label: "Flatten Image", action: "layers.flatten", disabled: n < 2, run: () => edit(ls => flatten(ls, tex!.w, tex!.h)) },
            { separator: true },
            { label: "Clipping Mask", action: "layers.clip", checked: l.clip, disabled: i === 0, run: () => patch(l, x => ({ ...x, clip: !x.clip })) },
            ...(l.mask ? [
                { label: "Edit Mask", action: "layers.maskEdit", checked: maskEdit, run: () => { select(l.id, !maskEdit); } },
                { label: "Invert Mask", action: "layers.maskInvert", run: () => patch(l, x => ({ ...x, mask: x.mask!.map(v => 255 - v) })) },
                { label: "Apply Mask", action: "layers.maskApply", disabled: l.kind !== "normal", run: () => { patch(l, applyMask); setMaskEdit(false); } },
                { label: "Delete Mask", action: "layers.maskDelete", run: () => { patch(l, x => ({ ...x, mask: null })); setMaskEdit(false); } }
            ] : [
                { label: "Add Mask", action: "layers.maskAdd", run: () => { patch(l, x => ({ ...x, mask: new Array(size).fill(255) })); select(l.id, true); } },
                { label: "Mask From Selection", action: "layers.maskFromSelection", disabled: !sel, run: () => { patch(l, x => ({ ...x, mask: Array.from(sel!, v => v ? 255 : 0) })); select(l.id, true); } }
            ]),
            { separator: true },
            { label: "Select Pixels", action: "layers.selectPixels", disabled: g, run: () => selectionStore.set(tex!.id, alphaSelection(l, size)) },
            { label: sel ? "Fill Selection" : "Fill Layer", action: "layers.fill", disabled: l.kind !== "normal", run: () => patch(l, x => fillLayer(x, hexToValue(color), sel)) },
            { label: sel ? "Clear Selection" : "Clear Layer", action: "layers.clear", disabled: l.kind !== "normal", run: () => patch(l, x => fillLayer(x, 0, sel)) },
            { label: "Flip Horizontal", action: "layers.flipH", disabled: g, run: () => patch(l, x => flipLayer(x, tex!.w, tex!.h, false)) },
            { label: "Flip Vertical", action: "layers.flipV", disabled: g, run: () => patch(l, x => flipLayer(x, tex!.w, tex!.h, true)) },
            { separator: true },
            { label: "Add Filter Layer", action: "layers.filterLayer", run: () => setMenu(anchor()) }
        ];
    }

    function layerMenu(e: React.MouseEvent, l: Layer) {
        select(l.id, false);
        ctx.open(e, layerItems(l, () => new DOMRect(e.clientX, e.clientY, 0, 0)));
    }

    function listMenu(e: React.MouseEvent) {
        ctx.open(e, [
            { label: "New Layer", run: newPlain },
            { label: "New Group", run: newGroupLayer },
            { label: "Add Filter Layer", run: () => setMenu(new DOMRect(e.clientX, e.clientY, 0, 0)) },
            { separator: true },
            { label: "Merge Visible", disabled: tex!.layers.filter(x => x.visible).length < 2, run: () => edit(ls => mergeVisible(ls, tex!.w, tex!.h) ?? { layers: ls }) },
            { label: "Flatten Image", disabled: tex!.layers.length < 2, run: () => edit(ls => flatten(ls, tex!.w, tex!.h)) },
            { label: "Show All", action: "layers.showAll", run: () => edit(ls => ({ layers: ls.map(x => ({ ...x, visible: true })) })) }
        ]);
    }

    function selectStep(d: number) {
        const list = shown.map(l => l.id);
        const i = list.indexOf(layer.id);
        const next = list[i + d];
        if (next) select(next, false);
    }

    const addAnchor = () => (document.querySelector('[data-action="layer-add"]') as HTMLElement | null)?.getBoundingClientRect() ?? new DOMRect(200, 200, 0, 0);
    const layerKeys: ActionMap = {
        ...menuActions(layerItems(layer, addAnchor)),
        "layers.showAll": () => edit(ls => ({ layers: ls.map(x => ({ ...x, visible: true })) })),
        "layers.selectAbove": { run: () => selectStep(1), enabled: () => shown.indexOf(layer) < shown.length - 1 },
        "layers.selectBelow": { run: () => selectStep(-1), enabled: () => shown.indexOf(layer) > 0 },
        "layers.blendNext": { run: () => set(l => ({ ...l, blend: cycle(BLENDS, l.blend, 1) })), enabled: () => layer.kind !== "filter" },
        "layers.blendPrev": { run: () => set(l => ({ ...l, blend: cycle(BLENDS, l.blend, -1) })), enabled: () => layer.kind !== "filter" },
        "layers.opacityUp": () => set(l => ({ ...l, opacity: Math.min(100, l.opacity + 10) })),
        "layers.opacityDown": () => set(l => ({ ...l, opacity: Math.max(0, l.opacity - 10) })),
        "layers.maskEdit": { run: () => setMaskEdit(!maskEdit), enabled: () => !!layer.mask },
        "layers.filterAdd": { run: () => setAdding(a => !a), enabled: () => layer.kind === "normal" },
        "layers.sideTab": { run: () => setSections({ ...sections, filtersTab: !sections.filtersTab }), enabled: () => !vertical },
        "layers.sectionList": () => toggle("list"),
        "layers.sectionProps": { run: () => toggle("props"), enabled: () => vertical },
        "layers.sectionFilters": { run: () => toggle("filters"), enabled: () => vertical }
    };
    const uiOnly = ["layers.rename", "layers.filterLayer", "layers.filterAdd", "layers.sideTab", "layers.sectionList", "layers.sectionProps", "layers.sectionFilters"];
    const pick = (ui: boolean) => Object.fromEntries(Object.entries(layerKeys).filter(([k]) => uiOnly.includes(k) === ui));
    if (props.headless) return <KeyActions map={pick(false)} />;

    const listActions = (
        <>
            <div onClick={e => setMenu(menu ? null : (e.currentTarget as HTMLElement).getBoundingClientRect())}>
                {small("addLayer", "New Layer", () => { }, { on: !!menu, data: "layer-add" })}
            </div>
            {small("clone", "Duplicate Layer", () => duplicate(layer), { data: "layer-dup" })}
            {small(vertical ? "up" : "right", "Move Up", () => moveBy(1), { disabled: !canMove(layer, 1), data: "layer-up" })}
            {small(vertical ? "down" : "left", "Move Down", () => moveBy(-1), { disabled: !canMove(layer, -1), data: "layer-down" })}
            {small("trash", "Delete Layer", () => remove(layer), { disabled: blockRange(tex.layers, layer.id)[1] - blockRange(tex.layers, layer.id)[0] + 1 >= tex.layers.length, data: "layer-delete" })}
        </>
    );

    const list = (
        <div onContextMenu={listMenu} data-layer-list style={{ display: "flex", flexDirection: vertical ? "column" : "row", height: vertical ? undefined : "100%", minHeight: vertical ? "100%" : undefined, overflowX: vertical ? "hidden" : "auto" }}>
            {ordered.map(l => {
                const on = l.id === layer.id;
                const depth = depthOf(tex.layers, l);
                const mark = drop?.id === l.id ? drop.at : null;
                const line = mark === "into" ? "inset 0 0 0 1px var(--stressText)"
                    : mark === "above" ? (vertical ? "inset 0 2px 0 var(--stressText)" : "inset -2px 0 0 var(--stressText)")
                        : mark === "below" ? (vertical ? "inset 0 -2px 0 var(--stressText)" : "inset 2px 0 0 var(--stressText)") : null;
                const chosen = on ? (vertical ? "inset 2px 0 0 var(--chosenWindowButtonBackground)" : "inset 0 -2px 0 var(--chosenWindowButtonBackground)") : null;
                return (
                    <div key={l.id} data-layer={l.name} data-layer-id={l.id}
                        onPointerDown={e => startDrag(e, l)}
                        onClick={() => { if (!dragged.current) select(l.id, false); }}
                        onContextMenu={e => layerMenu(e, l)}
                        style={{
                            display: "flex", alignItems: "center", gap: 6, flexShrink: 0,
                            padding: vertical ? "4px 6px" : "6px",
                            flexDirection: vertical ? "row" : "column",
                            width: vertical ? undefined : 92,
                            borderBottom: vertical ? "1px solid var(--subBorder)" : "none",
                            borderRight: vertical ? "none" : "1px solid var(--subBorder)",
                            backgroundColor: on ? "var(--subSubBackground)" : "transparent",
                            boxShadow: [line, chosen].filter(Boolean).join(", ") || "none",
                            transition: "background-color .2s",
                            opacity: l.visible ? 1 : .5,
                            paddingLeft: vertical ? 6 + depth * 14 + (l.clip ? 12 : 0) : undefined,
                            borderTop: !vertical && depth ? Math.min(depth, 4) * 2 + "px solid var(--decorationBackground)" : undefined,
                            cursor: "default"
                        }}>
                        <div style={vertical ? { display: "flex", alignItems: "center", gap: 4 } : { display: "grid", gridTemplateColumns: "1fr auto 1fr", alignItems: "center", gap: 4, width: "100%" }}>
                            <div style={{ display: "flex", alignItems: "center", gap: 4, justifyContent: "flex-end" }}>
                            {l.kind === "group" && (
                                <div data-action="layer-collapse" title={l.collapsed ? "Expand" : "Collapse"} onClick={e => { e.stopPropagation(); updateLayer(setData, tex.id, l.id, x => ({ ...x, collapsed: !x.collapsed })); }}>
                                    <Icon name={l.collapsed ? (vertical ? "chevronRight" : "chevronLeft") : "chevronDown"} size={9} color="var(--darkText)" />
                                </div>
                            )}
                            <div data-action="layer-visible" title={l.visible ? "Hide" : "Show"} onClick={e => { e.stopPropagation(); edit(ls => ({ layers: ls.map(x => x.id === l.id ? { ...x, visible: !x.visible } : x) })); }}>
                                <Icon name={l.visible ? "eye" : "eyeOff"} size={12} color="var(--darkText)" />
                            </div>
                            {l.clip && <span title="Clipped"><Icon name="clip" size={10} color="var(--subText)" /></span>}
                            </div>
                            <div style={{ display: "flex", alignItems: "center", gap: 4 }}>
                            <LayerThumb layer={l} all={tex.layers} w={tex.w} h={tex.h} title={l.kind === "filter" ? "Filter Layer" : l.kind === "group" ? "Group" : "Layer"}
                                chosen={on && !(maskEdit || l.kind === "filter")}
                                onClick={e => { e.stopPropagation(); select(l.id, false); }} />
                            {l.mask && <LayerThumb layer={l} w={tex.w} h={tex.h} mask title="Mask" chosen={on && (maskEdit || l.kind === "filter")} onClick={e => { e.stopPropagation(); select(l.id, true); }} />}
                            </div>
                            <div style={{ display: "flex", alignItems: "center" }}>
                            {l.kind === "normal" && l.filters.length > 0 && <span title="Filters"><Icon name="filter" size={10} color="var(--subText)" /></span>}
                            </div>
                        </div>
                        <div style={{ minWidth: 0, display: "flex", flexDirection: "column", alignItems: vertical ? "flex-start" : "center", width: vertical ? undefined : "100%" }}>
                            {renaming === l.id ? (
                                <input className="textInput" autoFocus defaultValue={l.name} spellCheck={false} data-field="layer-name"
                                    style={{ height: 20, width: vertical ? 120 : 80, fontSize: 12 }}
                                    onClick={e => e.stopPropagation()}
                                    onBlur={e => { const v = e.target.value.trim(); if (v && v !== l.name) updateLayer(setData, tex.id, l.id, x => ({ ...x, name: v })); setRenaming(null); }}
                                    onKeyDown={e => { if (e.key === "Enter") (e.target as HTMLInputElement).blur(); if (e.key === "Escape") setRenaming(null); }} />
                            ) : (
                                <span title="Double-Click To Rename" onDoubleClick={e => { e.stopPropagation(); setRenaming(l.id); }}
                                    style={{ fontSize: 12, fontWeight: 100, whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis", maxWidth: "100%", color: on ? "var(--stressText)" : undefined }}>{l.name}</span>
                            )}
                            <span className="dim" style={{ fontSize: 10 }}>{l.blend === "normal" ? "" : BLEND_NAMES[l.blend] + " "}{l.opacity}%</span>
                        </div>
                    </div>
                );
            })}
        </div>
    );

    const row: React.CSSProperties = { display: "flex", alignItems: "center", gap: 6, padding: "2px 8px" };
    const label: React.CSSProperties = { fontSize: 11, width: 58, flexShrink: 0 };
    const properties = (
        <div data-properties={layer.name} style={{ padding: "4px 0" }}>
            {layer.kind !== "filter" && (
                <div style={row}>
                    <span className="dim" style={label}>Blend</span>
                    <select value={layer.blend} data-field="blend" title="Blend" onChange={e => set(l => ({ ...l, blend: e.target.value as BlendMode }))}
                        style={{ flex: 1, minWidth: 0, height: 22, backgroundColor: "var(--subSubBackground)", border: "1px solid var(--primaryBorder)", font: "inherit", fontSize: 12, outline: "none" }}>
                        {BLENDS.map(b => <option key={b} value={b}>{BLEND_NAMES[b]}</option>)}
                    </select>
                </div>
            )}
            <Range label="Opacity" min={0} max={100} value={layer.opacity} field="opacity" unit="%" onChange={v => set(l => ({ ...l, opacity: v }))} />
            <div style={row}>
                <span className="dim" style={label}>Clipping</span>
                {small("clip", "Clipping", () => edit(ls => ({ layers: ls.map(l => l.id === layer.id ? { ...l, clip: !l.clip } : l) })), { on: layer.clip, disabled: index === 0, data: "layer-clip" })}
            </div>
            <div style={row}>
                <span className="dim" style={label}>Mask</span>
                {layer.mask ? (
                    <>
                        {small("pen", "Edit Mask", () => setMaskEdit(!maskEdit), { on: maskEdit || layer.kind === "filter", data: "mask-edit" })}
                        {small("invert", "Invert Mask", () => set(l => ({ ...l, mask: l.mask!.map(v => 255 - v) })), { data: "mask-invert" })}
                        {small("trash", "Delete Mask", () => { edit(ls => ({ layers: ls.map(l => l.id === layer.id ? { ...l, mask: null } : l) })); setMaskEdit(false); }, { data: "mask-remove" })}
                    </>
                ) : small("plus", "Add Mask", () => { edit(ls => ({ layers: ls.map(l => l.id === layer.id ? { ...l, mask: new Array(tex.w * tex.h).fill(255) } : l) })); setMaskEdit(true); }, { data: "mask-add" })}
            </div>
        </div>
    );

    const filterActions = layer.kind === "normal" ? small("plus", "Add Filter", () => setAdding(a => !a), { on: adding, data: "filter-add" }) : null;

    return (
        <div style={{ display: "flex", flexDirection: vertical ? "column" : "row", height: "100%" }} data-layers={vertical ? "vertical" : "horizontal"}>
            <KeyActions map={pick(true)} />
            <Section data="list" title="Layers" icon="layers" actions={listActions} collapsed={!!sections.list} toggle={() => toggle("list")} vertical={vertical} grow>
                {list}
            </Section>
            {vertical ? (
                <>
                    <Section data="props" title={layer.name} icon="sliders" collapsed={!!sections.props} toggle={() => toggle("props")} vertical>
                        {properties}
                    </Section>
                    <Section data="filters" title={layer.kind === "filter" ? "Filter Layer" : "Filters"} icon="filter" actions={filterActions}
                        collapsed={!!sections.filters} toggle={() => toggle("filters")} vertical>
                        <FilterList tex={tex} layer={layer} setData={setData} adding={adding} setAdding={setAdding} />
                    </Section>
                </>
            ) : (
                <div style={{ display: "flex", flexDirection: "column", width: 240, flexShrink: 0, minHeight: 0 }} data-layer-side>
                    <div style={{ display: "flex", alignItems: "stretch", height: 26, flexShrink: 0, backgroundColor: "var(--subSubBackground)", borderBottom: "1px solid var(--subBorder)" }}>
                        {([["props", "sliders", layer.name], ["filters", "filter", layer.kind === "filter" ? "Filter Layer" : "Filters"]] as [string, IconName, string][]).map(([id, icon, title]) => {
                            const on = (id === "filters") === !!sections.filtersTab;
                            return (
                                <div key={id} data-section-tab={id} title={title} onClick={() => setSections({ ...sections, filtersTab: id === "filters" })}
                                    style={{
                                        display: "flex", alignItems: "center", gap: 5, padding: "0 8px", cursor: "pointer", minWidth: 0, flex: id === "props" ? "0 1 auto" : "0 0 auto",
                                        boxShadow: on ? "inset 0 -2px 0 var(--chosenWindowButtonBackground)" : "none"
                                    }}>
                                    <Icon name={icon} size={11} color={on ? "var(--stressText)" : "var(--darkText)"} />
                                    <span style={{ fontSize: 11, color: on ? "var(--stressText)" : "var(--subText)", whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" }}>{title}</span>
                                    {id === "filters" && layer.filters.length > 0 && <span className="dim" style={{ fontSize: 10 }}>{layer.filters.length}</span>}
                                </div>
                            );
                        })}
                        <div style={{ marginLeft: "auto", display: "flex", alignItems: "center", paddingRight: 2 }}>{sections.filtersTab && filterActions}</div>
                    </div>
                    <div style={{ flex: 1, minHeight: 0, overflow: "auto" }}>
                        {sections.filtersTab ? <FilterList tex={tex} layer={layer} setData={setData} adding={adding} setAdding={setAdding} /> : properties}
                    </div>
                </div>
            )}
            {ctx.menu}
            {menu && (
                <Popover anchor={menu} onClose={() => setMenu(null)} width={180}>
                    <div className="listElement" data-new-layer="layer" style={{ minHeight: 28, fontSize: 13, display: "flex", alignItems: "center", gap: 8 }}
                        onClick={() => { newPlain(); setMenu(null); }}><Icon name="addLayer" size={11} color="var(--darkText)" />Layer</div>
                    <div className="listElement" data-new-layer="group" style={{ minHeight: 28, fontSize: 13, display: "flex", alignItems: "center", gap: 8 }}
                        onClick={() => { newGroupLayer(); setMenu(null); }}><Icon name="folderClosed" size={11} color="var(--darkText)" />Group</div>
                    <div className="dim" style={{ fontSize: 11, padding: "6px 10px 2px", borderTop: "1px solid var(--subBorder)", display: "flex", alignItems: "center", gap: 6 }}>
                        <Icon name="filter" size={10} color="var(--darkText)" />Filter Layer
                    </div>
                    {(Object.keys(FILTERS) as FilterType[]).map(f => (
                        <div key={f} className="listElement" data-filter-layer={f} style={{ minHeight: 28, fontSize: 13 }}
                            onClick={() => { insertAbove(newFilterLayer(f)); setMenu(null); }}>{FILTERS[f].name}</div>
                    ))}
                </Popover>
            )}
        </div>
    );
}

function Frames(props: P & { headless?: boolean }) {
    const { data, setData, activeDoc, project, shared, dock } = props;
    const tex = findTexture(data, activeDoc);
    const [onion, setOnion] = shared.use<boolean>(K.onion, false);
    const [play, setPlay] = shared.use<boolean>(K.play, false);
    const [tick, setTick] = useState(0);
    const vertical = dock !== "bottom";
    const ctx = useContextMenu();

    useEffect(() => {
        if (!play || !tex || props.headless) return;
        const f = tex.frames[tick % tex.frames.length];
        const ms = Math.max(1, f?.time ?? tex.anim.frametime) * 50;
        const t = setTimeout(() => setTick(x => (x + 1) % tex.frames.length), ms);
        return () => clearTimeout(t);
    }, [play, tick, tex?.frames, tex?.anim.frametime]);

    if (!tex) return null;
    const n = tex.frames.length;
    const current = tex.frames[tex.frame];

    function edit(fn: (t: Texture) => Texture) {
        remember(project.id, tex!);
        updateTexture(setData, tex!.id, fn);
    }

    function insert(blank: boolean) {
        edit(t => {
            const s = selectFrame(t, t.frame);
            const src = s.frames[s.frame];
            const layers = blank ? src.layers.map(l => ({ ...l, px: l.px ? new Array(t.w * t.h).fill(0) : null, mask: null })) : src.layers;
            const frames = s.frames.slice();
            frames.splice(s.frame + 1, 0, { id: uid(), layers, active: s.active });
            return selectFrame({ ...s, frames }, s.frame + 1);
        });
    }

    function remove() {
        edit(t => {
            const s = selectFrame(t, t.frame);
            const frames = s.frames.filter((_, i) => i !== s.frame);
            const next = { ...s, frames, frame: Math.min(s.frame, frames.length - 1) };
            const f = frames[next.frame];
            return { ...next, layers: f.layers, active: f.active };
        });
    }

    function moveBy(d: number) {
        const j = tex!.frame + d;
        if (j < 0 || j >= n) return;
        edit(t => {
            const s = selectFrame(t, t.frame);
            const frames = s.frames.slice();
            [frames[s.frame], frames[j]] = [frames[j], frames[s.frame]];
            return { ...s, frames, frame: j };
        });
    }

    function moveFrame(from: number, to: number) {
        edit(t => {
            const s = selectFrame(t, t.frame);
            const frames = s.frames.slice();
            const [f] = frames.splice(from, 1);
            frames.splice(to, 0, f);
            const f2 = frames[to];
            return { ...s, frames, frame: to, layers: f2.layers, active: f2.active };
        });
    }

    function frameMenu(e: React.MouseEvent, i: number) {
        updateTexture(setData, tex!.id, t => selectFrame(t, i));
        ctx.open(e, [
            { label: "New Frame", run: () => insert(true) },
            { label: "Duplicate Frame", run: () => insert(false) },
            { label: "Delete Frame", danger: true, disabled: n <= 1, run: remove },
            { separator: true },
            { label: "Move To Start", disabled: i <= 0, run: () => moveFrame(i, 0) },
            { label: "Move Left", disabled: i <= 0, run: () => moveFrame(i, i - 1) },
            { label: "Move Right", disabled: i >= n - 1, run: () => moveFrame(i, i + 1) },
            { label: "Move To End", disabled: i >= n - 1, run: () => moveFrame(i, n - 1) },
            { label: "Reverse Frames", disabled: n <= 1, run: () => edit(t => { const s = selectFrame(t, t.frame); const frames = s.frames.slice().reverse(); const j = n - 1 - s.frame; return { ...s, frames, frame: j, layers: frames[j].layers, active: frames[j].active }; }) },
            { separator: true },
            { label: "Reset Frame Time", disabled: !tex!.frames[i].time, run: () => updateTexture(setData, tex!.id, t => ({ ...t, frames: t.frames.map((f, k) => k === i ? { ...f, time: undefined } : f) })) },
            { label: play ? "Stop" : "Play", disabled: n <= 1, run: () => { setTick(i); setPlay(!play); } },
            { label: "Onion Skin", checked: onion, disabled: n <= 1, run: () => setOnion(!onion) },
            { label: "Interpolate", checked: tex!.anim.interpolate, run: () => edit(t => ({ ...t, anim: { ...t.anim, interpolate: !t.anim.interpolate } })) }
        ]);
    }

    const shown = play ? tick % n : tex.frame;
    const f0 = tex.frame;
    const goto = (i: number) => updateTexture(setData, tex!.id, t => selectFrame(t, (i + n) % n));
    const frameKeys: ActionMap = {
        "frames.new": () => insert(true),
        "frames.duplicate": () => insert(false),
        "frames.delete": { run: remove, enabled: () => n > 1 },
        "frames.left": { run: () => moveBy(-1), enabled: () => f0 > 0 },
        "frames.right": { run: () => moveBy(1), enabled: () => f0 < n - 1 },
        "frames.start": { run: () => moveFrame(f0, 0), enabled: () => f0 > 0 },
        "frames.end": { run: () => moveFrame(f0, n - 1), enabled: () => f0 < n - 1 },
        "frames.reverse": { run: () => edit(t => { const s = selectFrame(t, t.frame); const frames = s.frames.slice().reverse(); const j = n - 1 - s.frame; return { ...s, frames, frame: j, layers: frames[j].layers, active: frames[j].active }; }), enabled: () => n > 1 },
        "frames.resetTime": { run: () => updateTexture(setData, tex!.id, t => ({ ...t, frames: t.frames.map((f, k) => k === f0 ? { ...f, time: undefined } : f) })), enabled: () => !!tex!.frames[f0].time },
        "frames.prev": { run: () => goto(f0 - 1), enabled: () => n > 1 && !play },
        "frames.next": { run: () => goto(f0 + 1), enabled: () => n > 1 && !play },
        "frames.play": { run: () => { setTick(f0); setPlay(!play); }, enabled: () => n > 1 },
        "frames.onion": { run: () => setOnion(!onion), enabled: () => n > 1 },
        "frames.interpolate": () => edit(t => ({ ...t, anim: { ...t.anim, interpolate: !t.anim.interpolate } }))
    };
    if (props.headless) return <KeyActions map={frameKeys} />;
    const bar: React.CSSProperties = { display: "flex", flexWrap: "wrap", alignItems: "center", flexShrink: 0, flexDirection: vertical ? "row" : "column", borderBottom: vertical ? "1px solid var(--subBorder)" : "none", borderRight: vertical ? "none" : "1px solid var(--subBorder)" };
    const num: React.CSSProperties = { width: 42, height: 22, fontSize: 11, textAlign: "center" };

    return (
        <div style={{ display: "flex", flexDirection: vertical ? "column" : "row", height: "100%" }} data-frames={n}>
            <div style={bar}>
                <IconButton name="plus" title="New Frame" data="frame-add" onClick={() => insert(true)} />
                <IconButton name="clone" title="Duplicate Frame" data="frame-dup" onClick={() => insert(false)} />
                <IconButton name="left" title="Move Left" data="frame-left" disabled={tex.frame <= 0} onClick={() => moveBy(-1)} />
                <IconButton name="right" title="Move Right" data="frame-right" disabled={tex.frame >= n - 1} onClick={() => moveBy(1)} />
                <IconButton name="trash" title="Delete Frame" data="frame-delete" disabled={n <= 1} onClick={remove} />
                <IconButton name={play ? "stop" : "play"} title={play ? "Stop" : "Play"} data="frame-play" on={play} disabled={n <= 1} onClick={() => { setTick(tex.frame); setPlay(!play); }} />
                <IconButton name="ghost" title="Onion Skin" data="frame-onion" on={onion} disabled={n <= 1} onClick={() => setOnion(!onion)} />
                <IconButton name="wave" title="Interpolate" data="frame-interpolate" on={tex.anim.interpolate} onClick={() => edit(t => ({ ...t, anim: { ...t.anim, interpolate: !t.anim.interpolate } }))} />
                <div title="Frame Time (Ticks)" style={{ display: "flex", alignItems: "center", gap: 3, padding: "0 4px" }}>
                    <Icon name="film" size={10} color="var(--darkText)" />
                    <input className="textInput" type="number" min={1} max={200} value={tex.anim.frametime} data-field="frametime" style={num}
                        onChange={e => { const v = Math.max(1, Math.min(200, Number(e.target.value) || 1)); updateTexture(setData, tex.id, t => ({ ...t, anim: { ...t.anim, frametime: v } })); }} />
                </div>
                <div title="This Frame (Ticks)" style={{ display: "flex", alignItems: "center", gap: 3, padding: "0 4px" }}>
                    <span className="dim" style={{ fontSize: 10 }}>#{tex.frame + 1}</span>
                    <input className="textInput" type="number" min={0} max={200} value={current.time ?? ""} placeholder={String(tex.anim.frametime)} data-field="frame-time" style={num}
                        onChange={e => { const v = Number(e.target.value); updateTexture(setData, tex.id, t => ({ ...t, frames: t.frames.map((f, i) => i === t.frame ? { ...f, time: v > 0 ? Math.min(200, v) : undefined } : f) })); }} />
                </div>
            </div>
            <div style={{ display: "flex", flexDirection: vertical ? "column" : "row", overflow: "auto", flex: 1, minWidth: 0, minHeight: 0, gap: 4, padding: 6 }}>
                {tex.frames.map((f, i) => {
                    const layers = i === tex.frame ? tex.layers : f.layers;
                    return (
                        <div key={f.id} data-frame={i} title={`Frame ${i + 1} · ${f.time ?? tex.anim.frametime} Ticks`}
                            onClick={() => updateTexture(setData, tex.id, t => selectFrame(t, i))}
                            onContextMenu={e => frameMenu(e, i)}
                            style={{
                                flexShrink: 0, display: "flex", flexDirection: "column", alignItems: "center", gap: 2, padding: 3,
                                backgroundColor: i === tex.frame ? "var(--subSubBackground)" : "transparent",
                                outline: i === shown && play ? "1px solid var(--accent)" : "none",
                                boxShadow: i === tex.frame ? "inset 0 -2px 0 var(--chosenWindowButtonBackground)" : "none"
                            }}>
                            <img src={layersUrl(layers, tex.w, tex.h)} style={{ width: 32, height: 32, imageRendering: "pixelated", objectFit: "contain", ...checkerBg("transparent") }} />
                            <span style={{ fontSize: 10, color: i === tex.frame ? "var(--stressText)" : "var(--darkText)" }}>{i + 1}{f.time ? " · " + f.time : ""}</span>
                        </div>
                    );
                })}
            </div>
            {ctx.menu}
            {n > 1 && (
                <div title="Preview" style={{ flexShrink: 0, padding: 6, display: "flex", alignItems: "center", borderLeft: vertical ? "none" : "1px solid var(--subBorder)", borderTop: vertical ? "1px solid var(--subBorder)" : "none" }}>
                    <img data-preview src={layersUrl(shown === tex.frame ? tex.layers : tex.frames[shown].layers, tex.w, tex.h)} style={{ width: 48, height: 48, imageRendering: "pixelated", objectFit: "contain", ...checkerBg("transparent") }} />
                </div>
            )}
        </div>
    );
}

function RadialSettings({ shared }: WorkspaceContext<PackData>) {
    const [pages, setPages] = useRadialPages(shared);
    const { brushes, settings } = useBrushes(shared);
    const [chosen, setChosen] = useState<string | null>(null);
    const page = pages.find(p => p.id === chosen) ?? pages[0];

    function patch(id: string, fn: (p: RadialPageDef) => RadialPageDef) {
        setPages(pages.map(p => p.id === id ? fn(p) : p));
    }

    const candidates = [
        ...toolKeys().map(k => ({ id: "tool:" + k, name: toolName(k), icon: toolIcon(k) })),
        ...brushes.map(b => ({ id: "brush:" + b.key, name: brushTitle(b, settingFor(b, settings, b.key)), icon: brushPreview(b) }))
    ];

    return (
        <div data-radial-settings>
            <div style={{ display: "flex", flexWrap: "wrap", alignItems: "center", gap: 2, padding: "6px 10px", borderBottom: "1px solid var(--subBorder)" }}>
                <div className="choice">
                    {pages.map(p => (
                        <div key={p.id} className={"choiceItem" + (p.id === page?.id ? " chosen" : "")} data-preset={p.name} title={p.name} onClick={() => setChosen(p.id)}>{p.name}</div>
                    ))}
                </div>
                <IconButton name="plus" title="New Page" data="preset-add" onClick={() => {
                    const p = { id: uid(), name: "Page " + (pages.length + 1), items: [] };
                    setPages([...pages, p]);
                    setChosen(p.id);
                }} />
            </div>
            {page && (
                <>
                    <div style={{ display: "flex", alignItems: "center", gap: 6, padding: "6px 10px" }}>
                        <input className="textInput" value={page.name} spellCheck={false} title="Name" data-field="preset-name" style={{ height: 26, width: 200 }}
                            onChange={e => patch(page.id, p => ({ ...p, name: e.target.value }))} />
                        <IconButton name="left" title="Move Left" disabled={pages.indexOf(page) <= 0} onClick={() => {
                            const i = pages.indexOf(page), a = pages.slice();
                            [a[i - 1], a[i]] = [a[i], a[i - 1]];
                            setPages(a);
                        }} />
                        <IconButton name="right" title="Move Right" disabled={pages.indexOf(page) >= pages.length - 1} onClick={() => {
                            const i = pages.indexOf(page), a = pages.slice();
                            [a[i + 1], a[i]] = [a[i], a[i + 1]];
                            setPages(a);
                        }} />
                        <IconButton name="trash" title="Delete Page" disabled={pages.length <= 1} onClick={() => setPages(pages.filter(p => p.id !== page.id))} />
                    </div>
                    <div style={{ display: "flex", flexWrap: "wrap", gap: 2, padding: "0 10px 10px" }}>
                        {candidates.map(c => {
                            const on = page.items.includes(c.id);
                            return (
                                <div key={c.id} title={c.name} data-preset-item={c.id}
                                    onClick={() => patch(page.id, p => ({ ...p, items: on ? p.items.filter(x => x !== c.id) : [...p.items, c.id] }))}
                                    style={{ display: "flex", alignItems: "center", gap: 6, height: 28, padding: "0 8px", fontSize: 12, fontWeight: 100,
                                        backgroundColor: on ? "var(--chosenWindowButtonBackground)" : "transparent",
                                        color: on ? "var(--stressText)" : "var(--darkText)", opacity: on ? 1 : .7 }}>
                                    <SvgIcon svg={c.icon} size={12} color={on ? "var(--stressText)" : "var(--darkText)"} />
                                    {c.name}
                                </div>
                            );
                        })}
                    </div>
                </>
            )}
        </div>
    );
}

function BrushSettings({ shared }: WorkspaceContext<PackData>) {
    const { brushes, settings, setSettings } = useBrushes(shared);
    return (
        <div data-brush-settings>
            {brushes.map(b => {
                const s = settingFor(b, settings, b.key);
                return (
                    <div key={b.key} style={{ display: "flex", alignItems: "center", borderBottom: "1px solid var(--subBorder)" }}>
                        <div style={{ width: 150, display: "flex", alignItems: "center", gap: 8, padding: "0 10px", flexShrink: 0 }} title={b.key}>
                            <SvgIcon svg={brushPreview(b)} size={18} color="var(--subText)" />
                            <span style={{ fontSize: 12, fontWeight: 100, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{b.name}</span>
                        </div>
                        <div style={{ flex: 1, maxWidth: 380 }}>
                            <BrushSettingEditor setting={s} update={patch => setSettings({ ...settings, [b.key]: { ...s, ...patch } })} />
                        </div>
                    </div>
                );
            })}
        </div>
    );
}

const isTexture = (data: PackData, doc: string | null) => !!findTexture(data, doc);
const isAnimated = (data: PackData, doc: string | null) => {
    const id = docTextureId(data, doc);
    const t = id ? data.textures.find(x => x.id === id) : undefined;
    return !!t && (t.animated ?? (t.frames?.length ?? 1) > 1);
};

export const imagePanels: Panel<PackData>[] = [
    { id: "tools", title: "Brush & Color", icon: svgs.brush, dock: "left", popOut: { width: 240, height: 420 }, when: isTexture, Component: Tools },
    { id: "brushes", title: "Brushes", icon: svgs.spray, dock: "left", popOut: { width: 240, height: 360 }, when: isTexture, Component: Brushes },
    { id: "palette", title: "Palette", icon: svgs.palette, dock: "right", popOut: { width: 200, height: 460 }, when: isTexture, Component: Palette },
    { id: "model", title: "Model", icon: svgs.cube, dock: "right", popOut: { width: 280, height: 520 }, when: (data, doc) => !!findModel(data, doc), Component: ModelPanel },
    { id: "vanilla", title: "Vanilla & Mods", icon: svgs.cube, dock: "right", popOut: { width: 320, height: 600 }, when: isTexture, Component: Vanilla },
    { id: "layers", title: "Layers", icon: svgs.layers, dock: "bottom", when: isTexture, Component: Layers },
    { id: "frames", title: "Frames", icon: svgs.film, dock: "bottom", when: isAnimated, Component: Frames }
];

export const imageSettings: SettingsSection<PackData>[] = [
    { id: "radial", title: "Radial Menu", Component: RadialSettings },
    { id: "brushes", title: "Brushes", Component: BrushSettings }
];

export function TextureKeys(props: WorkspaceContext<PackData>) {
    const p = { ...props, dock: "right" as const, popOut: () => { }, headless: true };
    return <>
        <Layers {...p} />
        <Frames {...p} />
        <PaintKeys {...props} />
    </>;
}

export function PaintKeys(props: WorkspaceContext<PackData>) {
    const p = { ...props, dock: "right" as const, popOut: () => { }, headless: true };
    return <>
        <Brushes {...p} />
        <Palette {...p} />
    </>;
}
