import { IconSettings } from "./IconSettings";
import { AiSettings } from "./AiSettings";
import { KeySettings } from "./KeySettings";
import { openUrl } from "@tauri-apps/plugin-opener";
import { invoke } from "@tauri-apps/api/core";
import { errorText, showNotice } from "../system/store";
import { useEffect, useState } from "react";
import { packBody, toBytes } from "../system/binary";
import { themes } from "../system/plugin/loader";
import { settings, updateSettings, type CustomTheme } from "../system/settings";
import { useStore } from "../system/store";
import { allThemes, CUSTOM, fullTheme, THEME_KEYS, themeDraft, themePreview } from "../system/theme";
import { Icons } from "../ui/icons";

const LABELS: Record<string, string> = {
    primaryBackground: "Background", subBackground: "Panel", subSubBackground: "Bar", decorationBackground: "Frame",
    chosenWindowButtonBackground: "Selection", accent: "Accent", danger: "Danger", primaryBorder: "Border", subBorder: "Line",
    primaryText: "Text", subText: "Sub Text", darkText: "Dim Text", stressText: "Bright Text", windowButtonIcon: "Window Icon"
};

function hex6(c: string) {
    const probe = document.createElement("div");
    probe.style.color = c;
    document.body.appendChild(probe);
    const m = getComputedStyle(probe).color.match(/[\d.]+/g);
    probe.remove();
    if (!m || m.length < 3) return "#000000";
    return "#" + m.slice(0, 3).map(n => Math.round(+n).toString(16).padStart(2, "0")).join("");
}

function newId() {
    return Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
}

const THEME_FILTER = [{ name: "VMRM Theme", extensions: ["json"] }];

async function exportTheme(name: string, properties: Record<string, string>) {
    try {
        const file = (name.replace(/[\\/:*?"<>|]+/g, "_").trim() || "theme") + ".vmrmtheme.json";
        const path = await invoke<string | null>("pick_save_path", { defaultName: file, filters: THEME_FILTER });
        if (!path) return;
        const text = JSON.stringify({ vmrmTheme: 1, name, properties: fullTheme(properties) }, null, 2) + "\n";
        await invoke("write_file", packBody({ path }, [toBytes(text)]));
        showNotice("✓ " + path);
    } catch (e) {
        showNotice(errorText(e));
    }
}

async function importTheme() {
    try {
        const f = await invoke<{ name: string, text: string } | null>("open_text_file", { filters: THEME_FILTER });
        if (!f) return;
        const raw = JSON.parse(f.text);
        const src = raw && typeof raw === "object" && raw.properties && typeof raw.properties === "object" ? raw.properties : null;
        const properties: Record<string, string> = {};
        for (const k of THEME_KEYS) if (src && typeof src[k] === "string" && src[k].length < 64 && CSS.supports("color", src[k])) properties[k] = src[k];
        if (!Object.keys(properties).length) { showNotice("This file is not a VMRM theme."); return; }
        const id = newId();
        const name = typeof raw.name === "string" && raw.name.trim() ? raw.name.trim().slice(0, 40) : f.name.replace(/\.(vmrmtheme\.)?json$/i, "");
        const s = settings.get();
        await updateSettings({ customThemes: [...s.customThemes, { id, name, properties: fullTheme(properties) }], theme: CUSTOM + id });
    } catch (e) {
        showNotice(errorText(e));
    }
}

export function ThemeList({ onEdit }: { onEdit?: (t: CustomTheme) => void }) {
    useStore(themes);
    const s = useStore(settings);
    const list = allThemes();
    const current = list.find(t => t.key === s.theme) ?? list[0];

    function duplicate(name: string, properties: Record<string, string>) {
        onEdit?.({ id: newId(), name: name + " 2", properties: fullTheme(properties) });
    }

    function remove(key: string) {
        const id = key.slice(CUSTOM.length);
        updateSettings({ customThemes: s.customThemes.filter(t => t.id !== id), ...(s.theme === key ? { theme: list[0]?.key ?? s.theme } : {}) });
    }

    return (
        <>
            {list.map(t => {
                const p = themePreview(t.properties);
                const custom = t.key.startsWith(CUSTOM);
                return (
                    <div key={t.key} className={"listElement themeRow" + (current?.key === t.key ? " chosen" : "")} title={t.key} data-theme={t.key}
                        onClick={() => updateSettings({ theme: t.key })}>
                        <div className="swatches">
                            {[p.primaryBackground, p.subBackground, p.decorationBackground, p.accent, p.primaryText].map((c, i) => (
                                <span key={i} style={{ backgroundColor: c }} />
                            ))}
                        </div>
                        <span>{t.name}</span>
                        {onEdit && <div className="rowButtons" onClick={e => e.stopPropagation()}>
                            {custom && <div className="barButton" title="Edit" data-action="theme-edit" onClick={() => { const c = s.customThemes.find(x => CUSTOM + x.id === t.key); if (c) onEdit({ ...c, properties: fullTheme(c.properties) }); }}><Icons.pen size={13} /></div>}
                            <div className="barButton" title="Duplicate" data-action="theme-copy" onClick={() => duplicate(t.name, t.properties)}><Icons.copy size={13} /></div>
                            {custom && <div className="barButton" title="Export" data-action="theme-export" onClick={() => exportTheme(t.name, t.properties)}><Icons.export size={13} /></div>}
                            {custom && <div className="barButton" title="Delete" data-action="theme-delete" onClick={() => remove(t.key)}><Icons.trash size={13} /></div>}
                        </div>}
                    </div>
                );
            })}
        </>
    );
}

export function ThemeEditor({ theme, onClose }: { theme: CustomTheme, onClose: () => void }) {
    const [name, setName] = useState(theme.name);
    const [props, setProps] = useState(theme.properties);
    const [text, setText] = useState(theme.properties);

    useEffect(() => {
        themeDraft.set(props);
    }, [props]);
    useEffect(() => () => themeDraft.set(null), []);

    function set(k: string, v: string) {
        setText(t => ({ ...t, [k]: v }));
        if (CSS.supports("color", v)) setProps(p => ({ ...p, [k]: v }));
    }

    async function save() {
        const s = settings.get();
        const entry = { id: theme.id, name: name.trim() || "Theme", properties: props };
        const exists = s.customThemes.some(t => t.id === theme.id);
        themeDraft.set(null);
        await updateSettings({ customThemes: exists ? s.customThemes.map(t => t.id === theme.id ? entry : t) : [...s.customThemes, entry], theme: CUSTOM + theme.id });
        onClose();
    }

    return (
        <div className="themeEditor" data-theme-editor={theme.id}>
            <div className="themeHead">
                <div className="pageBar">
                    <div className="barButton" title="Back" data-action="theme-back" onClick={onClose}><Icons.back size={14} /></div>
                    <input className="textInput" value={name} data-field="theme-name" onChange={e => setName(e.target.value)} />
                    <div className="barRight">
                        <div className="barButton" title="Export" data-action="theme-export" onClick={() => exportTheme(name.trim() || "Theme", props)}><Icons.export size={14} /></div>
                        <div className="barButton" title="Save" data-action="theme-save" onClick={save}><Icons.check size={14} /></div>
                    </div>
                </div>
                <ThemePreview />
            </div>
            <div className="themeKeys">
                {THEME_KEYS.map(k => (
                    <label key={k} className="themeKey" title={k} data-theme-key={k}>
                        <input type="color" value={hex6(props[k] ?? "")} onChange={e => set(k, e.target.value)} />
                        <input className="textInput" value={text[k] ?? ""} spellCheck={false} onChange={e => set(k, e.target.value)}
                            style={{ borderColor: CSS.supports("color", text[k] ?? "") ? undefined : "var(--danger)" }} />
                        <span>{LABELS[k] ?? k}</span>
                    </label>
                ))}
            </div>
        </div>
    );
}

function ThemePreview() {
    const [choice, setChoice] = useState(0);
    const [row, setRow] = useState(1);
    const [level, setLevel] = useState(62);
    return (
        <div className="themePreview" data-theme-preview>
            <div className="tpTitle">
                <span className="tpMark">VMRM</span>
                <span className="tpName">Preview</span>
                <span className="tpWin"><i className="tpMin" /><i className="tpMax" /><Icons.close size={11} /></span>
            </div>
            <div className="tpBody">
                <div className="tpSide">
                    {["Projects", "Assets", "Plugins"].map((n, i) => (
                        <div key={n} className={"listElement" + (row === i ? " chosen" : "")} onClick={() => setRow(i)}><Icons.folder size={12} /><span>{n}</span></div>
                    ))}
                    <div className="listElement dim"><Icons.lock size={12} /><span>Locked</span></div>
                </div>
                <div className="tpMain">
                    <div className="pageBar">Page
                        <div className="barRight">
                            <div className="barButton"><Icons.plus size={13} /></div>
                            <div className="barButton"><Icons.gear size={13} /></div>
                        </div>
                    </div>
                    <div className="formRow">
                        <input className="textInput" defaultValue="Text" style={{ width: 110 }} />
                        <div className="choice">
                            {["A", "B", "C"].map((n, i) => <div key={n} className={"choiceItem" + (choice === i ? " chosen" : "")} onClick={() => setChoice(i)}>{n}</div>)}
                        </div>
                        <div className="squareButton"><Icons.check size={13} /></div>
                    </div>
                    <div className="formRow tpText">
                        <span>Text</span>
                        <span className="tpSub">Sub</span>
                        <span className="dim">Dim</span>
                        <span className="tpStress">Bright</span>
                        <span className="tpAccent">Accent</span>
                        <span className="dangerText">Danger</span>
                    </div>
                    <div className="tpPanel">
                        <div className="tpPanelHead"><Icons.palette size={12} /><span>Panel</span></div>
                        <div className="tpSlider">
                            <input type="range" min={0} max={100} value={level} onChange={e => setLevel(+e.target.value)} />
                            <span>{level}%</span>
                        </div>
                    </div>
                </div>
            </div>
        </div>
    );
}

function ThemeSection() {
    const [editing, setEditing] = useState<CustomTheme | null>(null);
    if (editing) return <ThemeEditor key={editing.id} theme={editing} onClose={() => setEditing(null)} />;
    return (
        <>
            <div className="pageBar">Theme
                <div className="barRight">
                    <div className="barButton" title="Import" data-action="theme-import" onClick={importTheme}><Icons.import size={14} /></div>
                    <div className="barButton" title="New Theme" data-action="theme-new" onClick={() => {
                        const s = settings.get();
                        const list = allThemes();
                        const cur = list.find(t => t.key === s.theme) ?? list[0];
                        setEditing({ id: newId(), name: (cur?.name ?? "Theme") + " 2", properties: fullTheme(cur?.properties ?? {}) });
                    }}><Icons.plus size={14} /></div>
                </div>
            </div>
            <ThemeList onEdit={setEditing} />
        </>
    );
}

export type SettingsTab = "theme" | "keys" | "ai" | "icons";

export const SETTINGS_TABS: { id: SettingsTab, title: string }[] = [
    { id: "theme", title: "Theme" },
    { id: "keys", title: "Keys" },
    { id: "ai", title: "AI" },
    { id: "icons", title: "Icons" }
];

export function SettingsSection({ tab }: { tab: SettingsTab }) {
    return tab === "keys" ? <KeySettings />
        : tab === "ai" ? <AiSettings />
            : tab === "icons" ? <IconSettings />
                : <ThemeSection />;
}

export function About({ version }: { version: string }) {
    return (
        <div className="about">
            <span>VMRM v{version}</span>
            <span className="link" onClick={() => openUrl("https://fontawesome.com/license/free")}>
                <Icons.fontAwesome size={12} /> Font Awesome Free · CC BY 4.0
            </span>
            <span className="link" data-action="notices" title="Third-Party Notices" onClick={() => invoke("open_notices").catch(e => showNotice(errorText(e)))}>
                <Icons.file size={12} /> Licenses
            </span>
        </div>
    );
}

export default function Settings({ version, tab }: { version: string, tab: SettingsTab }) {
    return (
        <div className="page" data-settings-tab={tab}>
            <SettingsSection tab={tab} />
            {tab === "theme" && <About version={version} />}
        </div>
    );
}
