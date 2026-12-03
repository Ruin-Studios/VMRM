import { useEffect, useMemo, useState } from "react";
import type { DocumentProps, ModJar } from "vmrm-sdk";
import { api } from "./runtime";
import { Icon, IconButton } from "./icons";
import { small } from "./section";
import type { PackData } from "./pack";

export const MODRINTH = "modrinth";

type Project = { id: string, slug: string, title: string, description: string, icon_url: string | null, downloads: number, game_versions: string[], loaders: string[], project_type: string };
type File = { url: string, filename: string, primary: boolean, size: number, hashes: { sha512: string } };
type Version = { id: string, name: string, version_number: string, game_versions: string[], loaders: string[], version_type: "release" | "beta" | "alpha", date_published: string, downloads: number, files: File[] };
type Tag = { version: string, version_type: string };

const CHANNELS = ["release", "beta", "alpha"] as const;
const CHANNEL_COLOR: Record<string, string> = { release: "#1bd96a", beta: "#ffa347", alpha: "#ff496e" };
let tagsCache: Promise<Tag[]> | null = null;

function tags() {
    tagsCache ??= api().modrinth.get<Tag[]>("tag/game_version").catch(() => { tagsCache = null; return []; });
    return tagsCache;
}

function count(n: number) {
    return n >= 1e6 ? (n / 1e6).toFixed(1) + "M" : n >= 1e3 ? (n / 1e3).toFixed(1) + "k" : String(n);
}

function span(list: string[], order: Map<string, number>) {
    const sorted = [...list].sort((a, b) => (order.get(a) ?? 1e9) - (order.get(b) ?? 1e9));
    if (sorted.length <= 2) return sorted.join(", ");
    return `${sorted[sorted.length - 1]}–${sorted[0]}`;
}

function Chip({ on, label, color, onClick, data }: { on: boolean, label: string, color?: string, onClick: () => void, data: string }) {
    return (
        <div data-chip={data} onClick={onClick} style={{
            height: 22, display: "flex", alignItems: "center", gap: 5, padding: "0 8px", cursor: "pointer", fontSize: 11, whiteSpace: "nowrap",
            border: "1px solid " + (on ? "var(--stressText)" : "var(--subBorder)"),
            backgroundColor: on ? "var(--chosenWindowButtonBackground)" : "transparent", color: on ? "var(--stressText)" : "var(--subText)"
        }}>
            {color && <span style={{ width: 6, height: 6, backgroundColor: color, flexShrink: 0 }} />}
            {label}
        </div>
    );
}

export function ModrinthDoc({ data }: DocumentProps<PackData>) {
    const [query, setQuery] = useState("");
    const [project, setProject] = useState<Project | null>(null);
    const [versions, setVersions] = useState<Version[] | null>(null);
    const [order, setOrder] = useState<Map<string, number>>(new Map());
    const [game, setGame] = useState("");
    const [loaders, setLoaders] = useState<string[]>([]);
    const [channels, setChannels] = useState<string[]>([]);
    const [busy, setBusy] = useState<string | null>(null);
    const [error, setError] = useState<string | null>(null);
    const [mods, setMods] = useState<ModJar[]>([]);

    useEffect(() => {
        api().modrinth.mods().then(setMods).catch(() => { });
        api().storage.get<string>("modrinthId", "").then(v => { if (v) load(v); });
        tags().then(t => setOrder(new Map(t.map((x, i) => [x.version, i]))));
    }, []);

    async function load(raw: string) {
        const id = raw.trim().replace(/^https?:\/\/modrinth\.com\/[a-z]+\//, "").split(/[/?#]/)[0];
        setQuery(id);
        if (!/^[A-Za-z0-9_.-]+$/.test(id)) return;
        setError(null);
        setBusy("load");
        try {
            const p = await api().modrinth.get<Project>(`project/${id}`);
            const v = await api().modrinth.get<Version[]>(`project/${p.id}/version`);
            setProject(p);
            setVersions(v);
            setGame(p.game_versions.includes(data.version) ? data.version : "");
            const preferred = data.kind === "forge-mod" ? (data.mod?.loader && data.mod.loader !== "unknown" ? data.mod.loader : "forge") : "";
            setLoaders(p.loaders.includes(preferred) ? [preferred] : []);
            setChannels([]);
            api().storage.set("modrinthId", p.slug).catch(() => { });
        } catch (e) {
            setProject(null);
            setVersions(null);
            setError(String(e));
        } finally {
            setBusy(null);
        }
    }

    const games = useMemo(() => [...new Set((versions ?? []).flatMap(v => v.game_versions))].sort((a, b) => (order.get(a) ?? 1e9) - (order.get(b) ?? 1e9)), [versions, order]);
    const allLoaders = useMemo(() => [...new Set((versions ?? []).flatMap(v => v.loaders))].sort(), [versions]);
    const shown = useMemo(() => (versions ?? []).filter(v =>
        (!game || v.game_versions.includes(game)) &&
        (!loaders.length || v.loaders.some(l => loaders.includes(l))) &&
        (!channels.length || channels.includes(v.version_type))
    ), [versions, game, loaders, channels]);

    async function download(v: Version) {
        if (!project) return;
        const f = v.files.find(x => x.primary && x.filename.endsWith(".jar")) ?? v.files.find(x => x.filename.endsWith(".jar"));
        if (!f) return api().notify("No jar in this version.", "error");
        setBusy(v.id);
        try {
            await api().modrinth.download({ url: f.url, sha512: f.hashes.sha512, file: f.filename, project: project.id, title: project.title, version: v.version_number });
            setMods(await api().modrinth.mods());
            api().notify(`${project.title} ${v.version_number}`);
        } catch (e) {
            api().notify(String(e), "error");
        } finally {
            setBusy(null);
        }
    }

    async function remove(m: ModJar) {
        try {
            await api().modrinth.remove(m.path);
            setMods(await api().modrinth.mods());
        } catch (e) {
            api().notify(String(e), "error");
        }
    }

    const have = new Set(mods.map(m => m.file));
    const toggle = (list: string[], set: (v: string[]) => void, v: string) => set(list.includes(v) ? list.filter(x => x !== v) : [...list, v]);
    const select: React.CSSProperties = { height: 24, backgroundColor: "var(--subSubBackground)", border: "1px solid var(--primaryBorder)", font: "inherit", fontSize: 12, outline: "none", minWidth: 110 };
    const cell: React.CSSProperties = { padding: "0 10px", whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis", fontSize: 12, fontWeight: 100 };

    return (
        <div style={{ height: "100%", display: "flex", flexDirection: "column" }} data-modrinth>
            <div style={{ display: "flex", alignItems: "center", gap: 6, height: 38, padding: "0 10px", borderBottom: "1px solid var(--subBorder)", flexShrink: 0 }}>
                <Icon name="box" size={13} color="var(--darkText)" />
                <input className={"textInput" + (error ? " invalid" : "")} value={query} spellCheck={false} placeholder="ID / slug" title={error ?? "Project ID / Slug / URL"} data-field="modrinth-id"
                    style={{ width: 280, height: 26 }} onChange={e => setQuery(e.target.value)} onKeyDown={e => e.key === "Enter" && load(query)} />
                <IconButton name="search" title="Open" data="modrinth-open" disabled={busy === "load"} onClick={() => load(query)} />
                {busy === "load" && <span className="dim small">…</span>}
            </div>
            <div style={{ flex: 1, minHeight: 0, display: "flex" }}>
                <div style={{ flex: 1, minWidth: 0, display: "flex", flexDirection: "column" }}>
                    {project && (
                        <div style={{ display: "flex", alignItems: "center", gap: 12, padding: "12px 14px", borderBottom: "1px solid var(--subBorder)", flexShrink: 0 }} data-modrinth-project={project.slug}>
                            {project.icon_url ? <img src={project.icon_url} width={48} height={48} style={{ flexShrink: 0, imageRendering: "auto" }} /> : <Icon name="box" size={40} color="var(--darkText)" />}
                            <div style={{ minWidth: 0, flex: 1 }}>
                                <div style={{ fontSize: 17, fontWeight: 100, color: "var(--stressText)" }}>{project.title}</div>
                                <div className="dim small" style={{ whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" }} title={project.description}>{project.description}</div>
                            </div>
                            <div className="dim small" title="Downloads" style={{ display: "flex", alignItems: "center", gap: 4 }}><Icon name="down" size={10} color="var(--darkText)" />{count(project.downloads)}</div>
                        </div>
                    )}
                    {project && (
                        <div style={{ display: "flex", alignItems: "center", flexWrap: "wrap", gap: 6, padding: "8px 14px", borderBottom: "1px solid var(--subBorder)", flexShrink: 0 }}>
                            <select style={select} value={game} title="Game Version" data-field="modrinth-game" onChange={e => setGame(e.target.value)}>
                                <option value="">*</option>
                                {games.map(g => <option key={g} value={g}>{g}</option>)}
                            </select>
                            <span style={{ width: 8 }} />
                            {allLoaders.map(l => <Chip key={l} on={loaders.includes(l)} label={l} data={"loader-" + l} onClick={() => toggle(loaders, setLoaders, l)} />)}
                            <span style={{ width: 8 }} />
                            {CHANNELS.map(c => <Chip key={c} on={channels.includes(c)} label={c} color={CHANNEL_COLOR[c]} data={"channel-" + c} onClick={() => toggle(channels, setChannels, c)} />)}
                            <div style={{ flex: 1 }} />
                            <span className="dim small" data-modrinth-count>{shown.length}</span>
                        </div>
                    )}
                    <div style={{ flex: 1, minHeight: 0, overflow: "auto" }} data-modrinth-versions={shown.length}>
                        {shown.map(v => {
                            const f = v.files.find(x => x.primary) ?? v.files[0];
                            const got = !!f && have.has(f.filename);
                            return (
                                <div key={v.id} data-version={v.version_number} style={{ display: "flex", alignItems: "center", height: 40, borderBottom: "1px solid var(--subBorder)", paddingLeft: 8 }}>
                                    {busy === v.id
                                        ? <div style={{ width: 30, textAlign: "center" }} className="dim">…</div>
                                        : <IconButton name={got ? "check" : "down"} title={f?.filename ?? ""} data="modrinth-download" disabled={!f || !!busy} onClick={() => download(v)} />}
                                    <span title={v.version_type} style={{ width: 6, height: 6, marginLeft: 6, backgroundColor: CHANNEL_COLOR[v.version_type], flexShrink: 0 }} />
                                    <div style={{ ...cell, flex: 2, minWidth: 0 }}>
                                        <div style={{ color: "var(--stressText)", overflow: "hidden", textOverflow: "ellipsis" }} title={v.name}>{v.name}</div>
                                        <div className="dim" style={{ fontSize: 11 }}>{v.version_number}</div>
                                    </div>
                                    <div style={{ ...cell, flex: 1, minWidth: 0 }} title={v.loaders.join(", ")}>{v.loaders.join(", ")}</div>
                                    <div style={{ ...cell, flex: 1, minWidth: 0 }} title={v.game_versions.join(", ")}>{span(v.game_versions, order)}</div>
                                    <div className="dim" style={{ ...cell, width: 90, flexShrink: 0 }}>{v.date_published.slice(0, 10)}</div>
                                    <div className="dim" style={{ ...cell, width: 70, flexShrink: 0, display: "flex", alignItems: "center", gap: 4 }}><Icon name="down" size={9} color="var(--darkText)" />{count(v.downloads)}</div>
                                </div>
                            );
                        })}
                    </div>
                </div>
                <div style={{ width: 260, flexShrink: 0, borderLeft: "1px solid var(--subBorder)", display: "flex", flexDirection: "column" }} data-modrinth-mods={mods.length}>
                    <div style={{ display: "flex", alignItems: "center", gap: 6, height: 26, padding: "0 6px", backgroundColor: "var(--subSubBackground)", borderBottom: "1px solid var(--subBorder)", flexShrink: 0 }}>
                        <Icon name="folder" size={11} color="var(--darkText)" />
                        <span style={{ fontSize: 11, color: "var(--subText)" }}>Mods</span>
                    </div>
                    <div style={{ flex: 1, minHeight: 0, overflow: "auto" }}>
                        {mods.map(m => (
                            <div key={m.path} data-mod={m.file} title={m.file} style={{ display: "flex", alignItems: "center", height: 34, padding: "0 4px 0 8px", gap: 6 }}>
                                <div style={{ flex: 1, minWidth: 0 }}>
                                    <div style={{ fontSize: 12, fontWeight: 100, whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" }}>{m.title}</div>
                                    <div className="dim" style={{ fontSize: 10, whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" }}>{m.version}</div>
                                </div>
                                {small("trash", "Delete", () => remove(m), { data: "mod-remove" })}
                            </div>
                        ))}
                    </div>
                </div>
            </div>
        </div>
    );
}
