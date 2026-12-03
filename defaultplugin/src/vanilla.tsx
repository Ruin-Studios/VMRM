import { buildTexture, frameSize, pixelsOf, type Decoded, type Meta } from "./textureImport";
import { memo, useEffect, useMemo, useRef, useState } from "react";
import type { MinecraftJar, PanelProps } from "vmrm-sdk";
import { api } from "./runtime";
import { newLayer, uid, valueToHex, type Texture } from "./layers";
import { animationFormat } from "./anim";
import { usePalettes, useStored } from "./brushes";
import { colorsOf } from "./palettes";
import { activeLayer, DEFAULT_COLOR, findTexture, K, remember, updateTexture } from "./texture";
import { useContextMenu } from "./contextMenu";
import { Icon, IconButton } from "./icons";
import type { PackData } from "./pack";

type P = PanelProps<PackData>;
type List = { textures: string[], animated: Set<string> };

const lists = new Map<string, Promise<List>>();
const urls = new Map<string, Promise<string>>();
const decoded = new Map<string, Promise<Decoded>>();

function listOf(jar: string) {
    let p = lists.get(jar);
    if (!p) {
        p = api().minecraft.textures(jar).then(r => ({ textures: r.textures, animated: new Set(r.animated) }));
        p.catch(() => lists.delete(jar));
        lists.set(jar, p);
    }
    return p;
}

function imageUrl(jar: string, path: string) {
    const key = jar + "|" + path;
    let p = urls.get(key);
    if (!p) {
        p = api().minecraft.read(jar, path + ".png").then(b => URL.createObjectURL(new Blob([b as BlobPart], { type: "image/png" })));
        urls.set(key, p);
    }
    return p;
}

export function decode(jar: string, path: string) {
    const key = jar + "|" + path;
    let p = decoded.get(key);
    if (!p) {
        p = imageUrl(jar, path).then(async url => {
            const img = new Image();
            img.src = url;
            await img.decode();
            return pixelsOf(img, img.naturalWidth, img.naturalHeight);
        });
        decoded.set(key, p);
    }
    return p;
}

async function readMeta(jar: string, path: string): Promise<Meta> {
    try {
        const text = new TextDecoder().decode(await api().minecraft.read(jar, path + ".png.mcmeta"));
        return JSON.parse(text).animation ?? {};
    } catch {
        return {};
    }
}

async function toTexture(data: PackData, jar: MinecraftJar, path: string, list: List): Promise<Texture> {
    const img = await decode(jar.path, path);
    const bare = path.replace(/^[^:]+:/, "");
    let target = bare;
    for (let n = 2; data.textures.some(t => t.path === target); n++) target = `${bare}_${n}`;
    const meta = list.animated.has(path) && animationFormat(data.version, bare) ? await readMeta(jar.path, path) : null;
    return buildTexture(data.version, target, img, meta, (jar.mod ? "" : "Minecraft ") + jar.version);
}

const visible = new Map<Element, () => void>();
let sharedObserver: IntersectionObserver | null = null;

function watchVisible(el: Element, fn: () => void) {
    sharedObserver ??= new IntersectionObserver(entries => {
        for (const e of entries) {
            if (!e.isIntersecting) continue;
            const cb = visible.get(e.target);
            sharedObserver!.unobserve(e.target);
            visible.delete(e.target);
            cb?.();
        }
    });
    visible.set(el, fn);
    sharedObserver.observe(el);
    return () => {
        visible.delete(el);
        sharedObserver?.unobserve(el);
    };
}

const Thumb = memo(function Thumb({ jar, path, on, onClick, onMenu }: { jar: string, path: string, on: boolean, onClick: (path: string) => void, onMenu: (e: React.MouseEvent, path: string) => void }) {
    const ref = useRef<HTMLDivElement>(null);
    const [url, setUrl] = useState<string | null>(null);
    useEffect(() => {
        const el = ref.current;
        if (!el) return;
        let alive = true;
        const stop = watchVisible(el, () => { imageUrl(jar, path).then(u => alive && setUrl(u)).catch(() => { }); });
        return () => { alive = false; stop(); };
    }, [jar, path]);
    return (
        <div ref={ref} title={path} data-vanilla={path} onClick={() => onClick(path)} onContextMenu={e => onMenu(e, path)} style={{
            width: 32, height: 32, flexShrink: 0, boxSizing: "border-box", overflow: "hidden",
            border: "1px solid " + (on ? "var(--stressText)" : "var(--subBorder)"),
            backgroundColor: on ? "var(--chosenWindowButtonBackground)" : "transparent"
        }}>
            {url && <img src={url} draggable={false} style={{ width: 30, height: 30, objectFit: "cover", objectPosition: "top", imageRendering: "pixelated", display: "block" }} />}
        </div>
    );
});

function Preview({ jar, path, onPick, onMenu }: { jar: string, path: string, onPick: (hex: string) => void, onMenu: (e: React.MouseEvent) => void }) {
    const canvas = useRef<HTMLCanvasElement>(null);
    const [img, setImg] = useState<Decoded | null>(null);
    const [size, setSize] = useState<{ fw: number, fh: number } | null>(null);
    useEffect(() => {
        let alive = true;
        Promise.all([decode(jar, path), readMeta(jar, path)]).then(([d, meta]) => {
            if (!alive) return;
            setImg(d);
            setSize(d.h > d.w && d.h % d.w === 0 ? frameSize(d, meta) : { fw: d.w, fh: d.h });
        }).catch(() => { });
        return () => { alive = false; };
    }, [jar, path]);
    useEffect(() => {
        if (!img || !size || !canvas.current) return;
        const g = canvas.current.getContext("2d")!;
        const out = new ImageData(size.fw, size.fh);
        for (let i = 0; i < size.fw * size.fh; i++) {
            const v = img.px[Math.floor(i / size.fw) * img.w + (i % size.fw)];
            out.data.set([v >>> 24, (v >>> 16) & 255, (v >>> 8) & 255, v & 255], i * 4);
        }
        g.putImageData(out, 0, 0);
    }, [img, size]);
    if (!img || !size) return <div style={{ height: 160 }} />;
    function click(e: React.MouseEvent<HTMLCanvasElement>) {
        const r = e.currentTarget.getBoundingClientRect();
        const x = Math.floor((e.clientX - r.left) / r.width * size!.fw), y = Math.floor((e.clientY - r.top) / r.height * size!.fh);
        const v = img!.px[y * img!.w + x];
        if (v & 255) onPick(valueToHex(v));
    }
    return (
        <canvas ref={canvas} width={size.fw} height={size.fh} data-vanilla-preview title="Pick Color" onClick={click} onContextMenu={onMenu}
            style={{ width: "100%", maxWidth: 200, aspectRatio: `${size.fw} / ${size.fh}`, imageRendering: "pixelated", cursor: "crosshair", display: "block", margin: "0 auto",
                backgroundColor: "#ffffff", backgroundImage: "conic-gradient(#cfcfcf 25%, transparent 0 50%, #cfcfcf 0 75%, transparent 0)", backgroundSize: "16px 16px" }} />
    );
}

function firstFrame(img: Decoded, meta: Meta) {
    const { fw, fh } = img.h > img.w && img.h % img.w === 0 ? frameSize(img, meta) : { fw: img.w, fh: img.h };
    return { w: fw, h: fh, px: Array.from({ length: fw * fh }, (_, i) => img.px[Math.floor(i / fw) * img.w + (i % fw)]) };
}

function resample(src: { w: number, h: number, px: number[] }, w: number, h: number) {
    if (src.w === w && src.h === h) return src.px;
    return Array.from({ length: w * h }, (_, i) => src.px[Math.floor((Math.floor(i / w) + .5) * src.h / h) * src.w + Math.floor(((i % w) + .5) * src.w / w)] >>> 0);
}

export function Vanilla({ data, setData, open, shared, activeDoc, project }: P) {
    const ctx = useContextMenu();
    const [jars, setJars] = useState<MinecraftJar[] | null>(null);
    const [jarPath, setJarPath] = useStored<string>(shared, "img.vanillaJar", "vanillaJar", "");
    const [list, setList] = useState<List | null>(null);
    const [folder, setFolder] = useState("block");
    const [query, setQuery] = useState("");
    const [selected, setSelected] = useState<string | null>(null);
    const [, setColor] = shared.use<string>(K.color, DEFAULT_COLOR);
    const [groups, setGroups] = usePalettes(shared);
    const [, setGroupId] = shared.use<string | null>(K.palette, null);
    const jar = jars?.find(j => j.path === jarPath) ?? jars?.find(j => j.version === data.version) ?? null;
    const refresh = () => api().minecraft.jars().then(setJars).catch(e => { setJars([]); api().notify(String(e), "error"); });

    useEffect(() => {
        refresh();
        window.addEventListener("focus", refresh);
        return () => window.removeEventListener("focus", refresh);
    }, []);

    useEffect(() => {
        setList(null);
        setSelected(null);
        if (!jar) return;
        listOf(jar.path).then(l => {
            setList(l);
            const first = l.textures[0]?.split("/")[0];
            if (first && !l.textures.some(t => t.startsWith(folder + "/"))) setFolder(first);
        }).catch(e => api().notify(String(e), "error"));
    }, [jar?.path]);

    const folders = useMemo(() => [...new Set((list?.textures ?? []).map(t => t.split("/")[0]))], [list]);
    const shown = useMemo(() => {
        if (!list) return [];
        const q = query.trim().toLowerCase();
        return (q ? list.textures.filter(t => t.includes(q)) : list.textures.filter(t => t.startsWith(folder + "/"))).slice(0, 400);
    }, [list, folder, query]);

    async function pickJar() {
        try {
            const j = await api().minecraft.pickJar();
            if (!j) return;
            setJars(list => [...(list ?? []).filter(x => x.path !== j.path), j]);
            setJarPath(j.path);
        } catch (e) {
            api().notify(String(e), "error");
        }
    }

    function notice() {
        api().notify(jar?.mod ? `Copied from ${jar.version}. Check the mod's license before redistributing.` : "Copied from Minecraft. Do not redistribute Mojang's textures.");
    }

    async function toLayer(path = selected) {
        const tex = findTexture(data, activeDoc);
        if (!jar || !path || !tex) return;
        try {
            const frame = firstFrame(await decode(jar.path, path), await readMeta(jar.path, path));
            const l = { ...newLayer(tex.w, tex.h, path.split("/").pop() ?? "Layer"), px: resample(frame, tex.w, tex.h) };
            remember(project.id, tex);
            updateTexture(setData, tex.id, t => {
                const cur = activeLayer(t);
                const i = t.layers.indexOf(cur);
                const a = t.layers.slice();
                a.splice(i + 1, 0, cur.parent ? { ...l, parent: cur.parent } : l);
                return { ...t, layers: a, active: l.id };
            });
            if (frame.w !== tex.w || frame.h !== tex.h) api().notify(`Scaled ${frame.w}×${frame.h} to ${tex.w}×${tex.h}.`);
            notice();
        } catch (e) {
            api().notify(String(e), "error");
        }
    }

    function thumbMenu(e: React.MouseEvent, path: string) {
        setSelected(path);
        ctx.open(e, [
            { label: "Copy To Project", run: () => copy(path) },
            { label: "Add To Layer", disabled: !findTexture(data, activeDoc), run: () => toLayer(path) },
            { label: "New Palette From Texture", run: () => palette(path) },
            { separator: true },
            { label: "Copy Path", run: () => { navigator.clipboard.writeText(path).catch(() => { }); } }
        ]);
    }

    async function copy(path = selected) {
        if (!jar || !list || !path) return;
        try {
            const t = await toTexture(data, jar, path, list);
            setData(d => ({ ...d, textures: [...d.textures, t] }));
            open(t.id);
            notice();
        } catch (e) {
            api().notify(String(e), "error");
        }
    }

    async function palette(path = selected) {
        if (!jar || !path) return;
        const img = await decode(jar.path, path);
        const g = { id: uid(), name: path.split("/").pop() ?? "Vanilla", colors: colorsOf([img.px]).slice(0, 256) };
        setGroups([...groups, g]);
        setGroupId(g.id);
    }

    const select: React.CSSProperties = { height: 24, minWidth: 0, flex: 1, backgroundColor: "var(--subSubBackground)", border: "1px solid var(--primaryBorder)", font: "inherit", fontSize: 11, outline: "none" };

    if (jars && !jar) {
        return (
            <div style={{ padding: 12, display: "flex", flexDirection: "column", alignItems: "center", gap: 8 }} data-vanilla-missing>
                <span className="dim small">Minecraft {data.version} was not found.</span>
                <div style={{ display: "flex" }}>
                    <IconButton name="folder" title="Choose Minecraft Jar" data="vanilla-pick" onClick={pickJar} />
                </div>
            </div>
        );
    }

    return (
        <div style={{ display: "flex", flexDirection: "column", height: "100%" }}>
            <div style={{ display: "flex", alignItems: "center", gap: 4, padding: "4px 6px", borderBottom: "1px solid var(--subBorder)", flexShrink: 0 }}>
                <select value={jar?.path ?? ""} title="Minecraft Version" data-field="vanilla-jar" onChange={e => setJarPath(e.target.value)} onFocus={refresh}
                    style={{ ...select, color: jar && !jar.mod && jar.version !== data.version ? "var(--danger)" : undefined }}>
                    <optgroup label="Minecraft">
                        {(jars ?? []).filter(j => !j.mod).map(j => <option key={j.path} value={j.path}>{j.version}</option>)}
                    </optgroup>
                    {(jars ?? []).some(j => j.mod) && (
                        <optgroup label="Mods">
                            {(jars ?? []).filter(j => j.mod).map(j => <option key={j.path} value={j.path}>{j.version}</option>)}
                        </optgroup>
                    )}
                </select>
                <IconButton name="folder" title="Choose Minecraft Jar" data="vanilla-pick" size={12} onClick={pickJar} />
            </div>
            <div style={{ display: "flex", alignItems: "center", gap: 4, padding: "4px 6px", borderBottom: "1px solid var(--subBorder)", flexShrink: 0 }}>
                <select value={folder} title="Folder" data-field="vanilla-folder" onChange={e => { setFolder(e.target.value); setQuery(""); }} style={select}>
                    {folders.map(f => <option key={f} value={f}>{f}</option>)}
                </select>
                <input className="textInput" value={query} placeholder="Search" title="Search" spellCheck={false} data-field="vanilla-search"
                    onChange={e => setQuery(e.target.value)} style={{ height: 24, width: 0, flex: 1, fontSize: 11 }} />
            </div>
            {selected && jar && (
                <div style={{ padding: 6, borderBottom: "1px solid var(--subBorder)", flexShrink: 0 }} data-vanilla-selected={selected}>
                    <Preview jar={jar.path} path={selected} onPick={setColor} onMenu={e => thumbMenu(e, selected)} />
                    <div style={{ display: "flex", alignItems: "center", gap: 2, marginTop: 4 }}>
                        <span className="dim" style={{ fontSize: 11, flex: 1, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }} title={selected}>
                            {selected}
                        </span>
                        {list?.animated.has(selected) && <span title="Animated"><Icon name="film" size={10} color="var(--darkText)" /></span>}
                        <IconButton name="image" title="New Palette From Texture" data="vanilla-palette" size={12} onClick={() => palette()} />
                        <IconButton name="addLayer" title="Add To Layer" data="vanilla-layer" size={12} disabled={!findTexture(data, activeDoc)} onClick={() => toLayer()} />
                        <IconButton name="clone" title="Copy To Project" data="vanilla-copy" size={12} onClick={() => copy()} />
                    </div>
                </div>
            )}
            <div style={{ flex: 1, minHeight: 0, overflow: "auto", display: "flex", flexWrap: "wrap", alignContent: "flex-start", gap: 3, padding: 6 }} data-vanilla-list={shown.length}>
                {!list && <span className="dim small">…</span>}
                {jar && shown.map(t => <Thumb key={t} jar={jar.path} path={t} on={t === selected} onClick={setSelected} onMenu={thumbMenu} />)}
            </div>
            {ctx.menu}
        </div>
    );
}
