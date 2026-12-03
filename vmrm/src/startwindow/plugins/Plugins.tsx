import { useEffect, useState } from "react";
import { getCurrentWebview } from "@tauri-apps/api/webview";
import { installPlugin, openPluginsDir, plugins, removePlugin, type PluginRecord } from "../../system/plugin/loader";
import { settings, updateSettings } from "../../system/settings";
import { errorText, showNotice, useStore } from "../../system/store";
import { Icons } from "../../ui/icons";
import { BarButton } from "../../ui/common";
import { Markdown } from "../../ui/Markdown";
import { openUrl } from "@tauri-apps/plugin-opener";

const SAFE_URL = /^https?:\/\/\S+$/i;

function Link({ url, children }: { url: string, children: React.ReactNode }) {
    if (!SAFE_URL.test(url)) return <>{children}</>;
    return <span className="pageLink" title={url} role="link" onClick={() => { openUrl(url).catch(e => showNotice(errorText(e))); }}>{children}</span>;
}

function authorsOf(plugin: PluginRecord) {
    const m = plugin.manifest;
    const list = (m?.authors ?? []).map(a => typeof a === "string" ? { name: a } : a);
    if (m?.author && !list.some(a => a.name === m.author)) list.unshift({ name: m.author });
    return list;
}

function PluginPage({ plugin, onBack }: { plugin: PluginRecord, onBack: () => void }) {
    const m = plugin.manifest;
    const authors = authorsOf(plugin);
    const links = ([["Homepage", m?.homepage], ["Source", m?.source], ["Issues", m?.issues]] as [string, string | undefined][]).filter((l): l is [string, string] => !!l[1]);
    const row = (label: string, value: React.ReactNode) => (
        <div className="pluginMetaRow"><span className="dim">{label}</span><div>{value}</div></div>
    );
    return (
        <div className="page" data-plugin-page={plugin.key}>
            <div className="pageBar" style={{ paddingLeft: 0 }}>
                <BarButton onClick={onBack} title="Back"><Icons.back size={14} /></BarButton>
                <span style={{ color: "var(--stressText)" }}>{m?.name ?? plugin.dir}</span>
                <span className="dim small">{m?.version}</span>
            </div>
            <div className="pluginHead">
                <div className="pluginIcon" style={{ width: 48, height: 48 }}>
                    {plugin.iconUrl ? <img src={plugin.iconUrl} draggable={false} style={{ width: 48, height: 48 }} /> : <Icons.plugin size={32} />}
                </div>
                <div className="pluginMeta">
                    {m?.description && <div style={{ marginBottom: 4 }}>{m.description}</div>}
                    {authors.length > 0 && row(authors.length > 1 ? "Authors" : "Author", authors.map((a, i) => (
                        <span key={i} data-plugin-author>{i > 0 && ", "}{a.url ? <Link url={a.url}>{a.name}</Link> : a.name}</span>
                    )))}
                    {m?.license && row("License", m.license)}
                    {links.length > 0 && row("Links", links.map(([label, url], i) => <span key={label}>{i > 0 && " · "}<Link url={url}>{label}</Link></span>))}
                    {row("ID", <span style={{ userSelect: "text" }}>{m?.id ?? plugin.dir}</span>)}
                    {m && m.permissions.length > 0 && row("Permissions", m.permissions.join(", "))}
                    {plugin.errors.map((e, i) => <div key={i} className="small dangerText pluginError">{e}</div>)}
                </div>
            </div>
            {plugin.page && <Markdown text={plugin.page} />}
        </div>
    );
}

function reload() {
    location.reload();
}

function PluginElement({ plugin, onOpen }: { plugin: PluginRecord, onOpen: () => void }) {
    const s = useStore(settings);
    const [armed, setArmed] = useState(false);
    const m = plugin.manifest;
    const enabled = !s.disabledPlugins.includes(plugin.key);

    async function toggle() {
        const disabled = enabled ? [...s.disabledPlugins, plugin.key] : s.disabledPlugins.filter(k => k !== plugin.key);
        await updateSettings({ disabledPlugins: disabled });
        reload();
    }

    async function remove() {
        if (!armed) {
            setArmed(true);
            return;
        }
        try {
            await removePlugin(plugin.dir!);
            await updateSettings({ disabledPlugins: s.disabledPlugins.filter(k => k !== plugin.key) });
            reload();
        } catch (e) {
            setArmed(false);
            showNotice("Plugin could not be removed: " + errorText(e));
        }
    }

    return (
        <div className={"pluginRow" + (enabled ? "" : " off")} data-plugin={plugin.key} onMouseLeave={() => setArmed(false)}
            onClick={e => { if (!(e.target as HTMLElement).closest(".pluginActions")) onOpen(); }}>
            <div className="pluginIcon">
                {plugin.iconUrl ? <img src={plugin.iconUrl} draggable={false} /> : <Icons.plugin size={22} />}
            </div>
            <div className="pluginMain">
                <div>{m?.name ?? plugin.dir} <span className="dim small">{m?.version}</span></div>
                <div className="dim small">{[authorsOf(plugin).map(a => a.name).join(", "), m?.id ?? plugin.dir].filter(Boolean).join(" · ")}</div>
                {plugin.errors.map((e, i) => <div key={i} className="small dangerText pluginError">{e}</div>)}
            </div>
            <div className="pluginActions">
                {!plugin.builtin && <>
                    <div className={"switch" + (enabled ? " on" : "")} title={enabled ? "Disable" : "Enable"} onClick={toggle} role="switch" aria-checked={enabled} />
                    {plugin.dir && (
                        <BarButton onClick={remove} armed={armed} title="Delete">
                            {armed ? <Icons.check size={13} /> : <Icons.trash size={13} />}
                        </BarButton>
                    )}
                </>}
                <span className="pluginOpen"><Icons.chevronRight size={10} /></span>
            </div>
        </div>
    );
}

export default function Plugins() {
    const list = useStore(plugins);
    const [hover, setHover] = useState(false);
    const [openKey, setOpenKey] = useState<string | null>(null);

    useEffect(() => {
        const off = getCurrentWebview().onDragDropEvent(async e => {
            const p = e.payload;
            if (p.type === "enter" || p.type === "over") setHover(true);
            else if (p.type === "leave") setHover(false);
            else if (p.type === "drop") {
                setHover(false);
                let installed = 0;
                for (const path of p.paths) {
                    try {
                        await installPlugin(path);
                        installed++;
                    } catch (err) {
                        showNotice(errorText(err));
                    }
                }
                if (installed) reload();
            }
        });
        return () => { off.then(f => f()); };
    }, []);

    const opened = list.find(p => p.key === openKey);
    if (opened) return <PluginPage plugin={opened} onBack={() => setOpenKey(null)} />;

    return (
        <div className="page">
            <div className="pageBar">
                <span className="dim">{list.length}</span>
                <div className="barRight">
                    <BarButton onClick={reload} title="Reload"><Icons.reload size={14} /></BarButton>
                    <BarButton onClick={() => openPluginsDir().catch(e => showNotice(errorText(e)))} title="Open Folder"><Icons.folderOpen size={14} /></BarButton>
                </div>
            </div>
            {list.map(p => <PluginElement key={p.key} plugin={p} onOpen={() => setOpenKey(p.key)} />)}
            {hover && <div className="dropHint"><Icons.import size={28} /></div>}
        </div>
    );
}
