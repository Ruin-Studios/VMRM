import { useEffect, useMemo, useRef, useState } from "react";
import type { DocumentProps, MinecraftJar } from "vmrm-sdk";
import { api, history } from "./runtime";
import { nextSeq } from "./texture";
import { compositeLayers, normalize, type Texture } from "./layers";
import { blankTexture } from "./models";
import { decode } from "./vanilla";
import { Icon, IconButton } from "./icons";
import { Section, small } from "./section";
import { ParticlePreview, type Sprite } from "./ParticlePreview";
import { vanillaRunner } from "./particleSim";
import {
    COLOR_PARTICLES, commandText, mcVersion, modernSyntax, newEmitter, PARTICLE_PREFIX, particleFile, SHAPES, supportsTransition, UNSUPPORTED, uid,
    type Axis, type CommandEntry, type Emitter, type LookEntry, type ParticleEntry, type Shape, type V3
} from "./particles";
import type { PackData } from "./pack";
import { SpecDoc } from "./SpecDoc";
import { Popover } from "./panels";
import { cycle, KeyActions } from "./actions";

type P = DocumentProps<PackData>;
type Defs = Record<string, string[]>;

const defsCache = new Map<string, Promise<Defs>>();
let jarsCache: Promise<MinecraftJar[]> | null = null;
const last = new Map<string, { key: string, at: number }>();

function jars() {
    jarsCache ??= api().minecraft.jars().catch(() => []);
    return jarsCache;
}

function defsOf(jar: string) {
    let p = defsCache.get(jar);
    if (!p) {
        p = api().minecraft.particles(jar).then(d => {
            const out: Defs = {};
            for (const [k, v] of Object.entries(d)) out[k] = v.map(s => s.replace(/^minecraft:/, ""));
            return out;
        });
        defsCache.set(jar, p);
    }
    return p;
}

export function pickJar(all: MinecraftJar[], version: string) {
    const list = all.filter(j => !j.mod);
    return list.find(j => j.version === version) ?? list.find(j => mcVersion(j.version) === mcVersion(version))
        ?? list.find(j => modernSyntax(j.version) === modernSyntax(version)) ?? list[0] ?? null;
}

function versionKey(v: string) {
    const m = mcVersion(v).match(/^(\d+)\.(\d+)(?:\.(\d+))?/);
    return m ? +m[1] * 1e6 + +m[2] * 1e3 + +(m[3] ?? 0) : 0;
}

export function rememberParticle(projectId: string, entry: ParticleEntry, key = "") {
    const now = performance.now();
    const prev = last.get(entry.id);
    last.set(entry.id, { key, at: now });
    if (key && prev && prev.key === key && now - prev.at < 600) return;
    const h = history(projectId, PARTICLE_PREFIX + entry.id);
    h.undo.push({ entry, seq: nextSeq() });
    if (h.undo.length > 100) h.undo.shift();
    h.redo = [];
}

export function setParticle(setData: P["setData"], entry: ParticleEntry) {
    setData(d => ({ ...d, particles: (d.particles ?? []).map(p => p.id === entry.id ? entry : p) }));
}

export function undoParticle(ctx: Pick<P, "project" | "setData">, entry: ParticleEntry, redo: boolean) {
    const h = history(ctx.project.id, PARTICLE_PREFIX + entry.id);
    const from = redo ? h.redo : h.undo, to = redo ? h.undo : h.redo;
    const top = from.pop() as { entry: ParticleEntry } | undefined;
    if (!top) return;
    to.push({ entry, seq: nextSeq() });
    last.delete(entry.id);
    setParticle(ctx.setData, top.entry);
}

export function textureSprite(t: Texture): Sprite {
    const tex = normalize(t);
    const buf = compositeLayers(tex.layers, tex.w, tex.h);
    const px = new Array(tex.w * tex.h);
    for (let i = 0; i < px.length; i++) {
        const o = i * 4;
        px[i] = ((Math.round(buf[o] * 255) << 24) | (Math.round(buf[o + 1] * 255) << 16) | (Math.round(buf[o + 2] * 255) << 8) | Math.round(buf[o + 3] * 255)) >>> 0;
    }
    return { w: tex.w, h: tex.h, px };
}

function useVanillaRunner(emitters: Emitter[], interval: number) {
    const ref = useRef({ emitters, interval });
    ref.current = { emitters, interval };
    return useMemo(() => vanillaRunner(() => ref.current), []);
}

export function useJar(version: string) {
    const [list, setList] = useState<MinecraftJar[] | null>(null);
    const [defs, setDefs] = useState<Defs | null>(null);
    useEffect(() => { jars().then(setList); }, []);
    const jar = list ? pickJar(list, version) : null;
    useEffect(() => {
        setDefs(null);
        if (jar) defsOf(jar.path).then(setDefs).catch(() => setDefs({}));
    }, [jar?.path]);
    return { list, jar, defs };
}

function useVanillaSprites(jar: MinecraftJar | null, defs: Defs | null, ids: string[]) {
    const [sprites, setSprites] = useState<Map<string, Sprite[]>>(() => new Map());
    const key = [...new Set(ids)].sort().join(",");
    useEffect(() => {
        if (!jar || !defs) return;
        let alive = true;
        const wanted = key ? key.split(",") : [];
        Promise.all(wanted.map(async id => [id, await Promise.all((defs[id] ?? []).map(s => decode(jar.path, "particle/" + s).catch(() => null)))] as const))
            .then(list => {
                if (!alive) return;
                setSprites(new Map(list.map(([id, s]) => [id, s.filter((x): x is Sprite => !!x)])));
            });
        return () => { alive = false; };
    }, [jar?.path, defs, key]);
    return sprites;
}

const field: React.CSSProperties = { width: 0, flex: 1, minWidth: 0, height: 22, padding: "0 4px", fontSize: 12 };
const select: React.CSSProperties = { flex: 1, minWidth: 0, height: 22, backgroundColor: "var(--subSubBackground)", border: "1px solid var(--primaryBorder)", font: "inherit", fontSize: 12, outline: "none" };

function Row({ label, children }: { label: string, children: React.ReactNode }) {
    return (
        <div style={{ display: "flex", alignItems: "center", gap: 4, padding: "3px 8px" }}>
            <span className="dim" style={{ width: 52, flexShrink: 0, fontSize: 11 }}>{label}</span>
            {children}
        </div>
    );
}

function Num({ value, onChange, step = .1, min, data }: { value: number, onChange: (v: number) => void, step?: number, min?: number, data?: string }) {
    const [text, setText] = useState(String(value));
    useEffect(() => setText(String(value)), [value]);
    return (
        <input className="textInput" type="number" step={step} min={min} value={text} data-field={data} style={field}
            onChange={e => {
                setText(e.target.value);
                const v = parseFloat(e.target.value);
                if (Number.isFinite(v)) onChange(min !== undefined ? Math.max(min, v) : v);
            }} />
    );
}

function Vec({ value, onChange, data }: { value: V3, onChange: (v: V3) => void, data: string }) {
    return (
        <>
            {[0, 1, 2].map(i => <Num key={i} value={value[i]} data={`${data}-${i}`} onChange={v => { const n = value.slice() as V3; n[i] = v; onChange(n); }} />)}
        </>
    );
}

function Props({ e, set, particles, version, lookOnly }: { e: Emitter, set: (patch: Partial<Emitter>, key: string) => void, particles: string[], version: string | null, lookOnly?: boolean }) {
    const colored = COLOR_PARTICLES.includes(e.particle) && (e.particle !== "entity_effect" || !version || modernSyntax(version));
    return (
        <div style={{ padding: "4px 0" }} data-emitter-props>
            {!lookOnly && (
                <Row label="Particle">
                    <select style={select} value={e.particle} data-field="particle" onChange={ev => set({ particle: ev.target.value, name: ev.target.value }, "")}>
                        {[...new Set([e.particle, ...particles])].map(p => <option key={p} value={p}>{p}</option>)}
                    </select>
                </Row>
            )}
            {!lookOnly && (
                <Row label="Shape">
                    <select style={select} value={e.shape} data-field="shape" onChange={ev => set({ shape: ev.target.value as Shape }, "")}>
                        {SHAPES.map(s => <option key={s} value={s}>{s}</option>)}
                    </select>
                    {e.shape !== "point" && e.shape !== "sphere" && (
                        <select style={{ ...select, flex: "0 0 44px" }} value={e.axis} title="Axis" data-field="axis" onChange={ev => set({ axis: ev.target.value as Axis }, "")}>
                            {["x", "y", "z"].map(a => <option key={a} value={a}>{a}</option>)}
                        </select>
                    )}
                </Row>
            )}
            {!lookOnly && e.shape !== "point" && (
                <Row label="Points"><Num value={e.points} step={1} min={1} data="points" onChange={v => set({ points: Math.round(v) }, "points")} /></Row>
            )}
            {!lookOnly && (e.shape === "circle" || e.shape === "sphere" || e.shape === "helix") && (
                <Row label="Radius"><Num value={e.radius} min={0} data="radius" onChange={v => set({ radius: v }, "radius")} /></Row>
            )}
            {!lookOnly && e.shape === "line" && <Row label="Length"><Num value={e.length} data="length" onChange={v => set({ length: v }, "length")} /></Row>}
            {!lookOnly && e.shape === "helix" && (
                <>
                    <Row label="Height"><Num value={e.height} data="height" onChange={v => set({ height: v }, "height")} /></Row>
                    <Row label="Turns"><Num value={e.turns} data="turns" onChange={v => set({ turns: v }, "turns")} /></Row>
                </>
            )}
            {!lookOnly && <Row label="Offset"><Vec value={e.offset} data="offset" onChange={v => set({ offset: v }, "offset")} /></Row>}
            <Row label="Delta"><Vec value={e.delta} data="delta" onChange={v => set({ delta: v }, "delta")} /></Row>
            <Row label="Speed"><Num value={e.speed} min={0} step={.01} data="speed" onChange={v => set({ speed: v }, "speed")} /></Row>
            <Row label="Count"><Num value={e.count} min={0} step={1} data="count" onChange={v => set({ count: Math.round(v) }, "count")} /></Row>
            {colored && (
                <Row label="Color">
                    <input type="color" value={e.color} data-field="color" onChange={ev => set({ color: ev.target.value }, "color")} style={{ width: 36, height: 22, padding: 0, border: "1px solid var(--primaryBorder)", background: "none" }} />
                    {e.particle === "dust_color_transition" && (
                        <input type="color" value={e.color2} title="To" data-field="color2" onChange={ev => set({ color2: ev.target.value }, "color2")} style={{ width: 36, height: 22, padding: 0, border: "1px solid var(--primaryBorder)", background: "none" }} />
                    )}
                    {e.particle !== "entity_effect" && <Num value={e.scale} min={.01} data="scale" onChange={v => set({ scale: v }, "scale")} />}
                </Row>
            )}
            {!lookOnly && (
                <Row label="Force">
                    <div data-field="force" onClick={() => set({ force: !e.force }, "")} style={{ cursor: "pointer", display: "flex" }}>
                        <Icon name={e.force ? "check" : "selRect"} size={12} color={e.force ? "var(--stressText)" : "var(--darkText)"} />
                    </div>
                </Row>
            )}
        </div>
    );
}

export function Bar({ children }: { children: React.ReactNode }) {
    return <div style={{ display: "flex", alignItems: "center", gap: 2, height: 34, padding: "0 6px", borderBottom: "1px solid var(--subBorder)", flexShrink: 0 }}>{children}</div>;
}

export function Deleter({ onDelete }: { onDelete: () => void }) {
    const [armed, setArmed] = useState(false);
    useEffect(() => {
        if (!armed) return;
        const t = setTimeout(() => setArmed(false), 2500);
        return () => clearTimeout(t);
    }, [armed]);
    const click = () => armed ? onDelete() : setArmed(true);
    return <>
        <KeyActions map={{ "particle.delete": click }} />
        <IconButton name={armed ? "check" : "trash"} title="Delete" danger={armed} data="particle-delete" onClick={click} />
    </>;
}

function CommandDoc({ props, entry }: { props: P, entry: CommandEntry }) {
    const { project, setData, close, docId } = props;
    const { list, jar, defs } = useJar(entry.version);
    const [selected, setSelected] = useState(entry.emitters[0]?.id ?? "");
    const [restart, setRestart] = useState(0);
    const [copied, setCopied] = useState(false);
    const sprites = useVanillaSprites(jar, defs, entry.emitters.map(e => e.particle));
    const runner = useVanillaRunner(entry.emitters, entry.interval);
    const text = useMemo(() => commandText(entry), [entry]);
    const particles = useMemo(() => Object.keys(defs ?? {}).filter(p => !UNSUPPORTED.has(p) && (p !== "dust_color_transition" || supportsTransition(entry.version))).sort(), [defs, entry.version]);
    const cur = entry.emitters.find(e => e.id === selected) ?? null;
    const lines = text.trim() ? text.trim().split("\n").length : 0;

    function update(next: CommandEntry, key = "") {
        rememberParticle(project.id, entry, key);
        setParticle(setData, next);
    }

    function setEmitter(id: string, patch: Partial<Emitter>, key: string) {
        update({ ...entry, emitters: entry.emitters.map(e => e.id === id ? { ...e, ...patch } : e) }, id + ":" + key);
    }

    function add() {
        const e = newEmitter(cur?.particle ?? "flame");
        update({ ...entry, emitters: [...entry.emitters, e] });
        setSelected(e.id);
    }

    function duplicate() {
        if (!cur) return;
        const e = { ...cur, id: uid(), name: cur.name + " copy" };
        update({ ...entry, emitters: [...entry.emitters, e] });
        setSelected(e.id);
    }

    function remove() {
        if (!cur) return;
        update({ ...entry, emitters: entry.emitters.filter(e => e.id !== cur.id) });
        setSelected(entry.emitters.find(e => e.id !== cur.id)?.id ?? "");
    }

    async function save() {
        const path = await api().files.saveFile({ defaultName: entry.name + ".mcfunction", filters: [{ name: "mcfunction", extensions: ["mcfunction"] }], data: text });
        if (path) api().notify(`${lines} → ${path}`);
    }

    function copy() {
        navigator.clipboard.writeText(text).then(() => { setCopied(true); setTimeout(() => setCopied(false), 1200); });
    }

    function deleteEntry() {
        close(docId);
        setData(d => ({ ...d, particles: (d.particles ?? []).filter(p => p.id !== entry.id) }));
    }

    const versions = [...new Set([entry.version, ...(list ?? []).map(j => mcVersion(j.version))])].sort((a, b) => versionKey(b) - versionKey(a));

    return (
        <div style={{ height: "100%", display: "flex", flexDirection: "column" }} data-particle-doc="command">
            <KeyActions map={{
                "particle.restart": () => setRestart(r => r + 1),
                "particle.copy": copy,
                "particle.save": save,
                "emitters.add": add,
                "emitters.duplicate": { run: duplicate, enabled: () => !!cur },
                "emitters.delete": { run: remove, enabled: () => !!cur },
                "emitters.prev": { run: () => setSelected(cycle(entry.emitters.map(e => e.id), cur?.id ?? entry.emitters[0]?.id, -1)), enabled: () => entry.emitters.length > 0 },
                "emitters.next": { run: () => setSelected(cycle(entry.emitters.map(e => e.id), cur?.id ?? entry.emitters[0]?.id, 1)), enabled: () => entry.emitters.length > 0 },
                "emitters.visible": { run: () => setEmitter(cur!.id, { hidden: !cur!.hidden }, ""), enabled: () => !!cur },
                "emitters.force": { run: () => setEmitter(cur!.id, { force: !cur!.force }, ""), enabled: () => !!cur }
            }} />
            <Bar>
                <Icon name="terminal" size={12} color="var(--darkText)" />
                <input className="textInput" value={entry.name} spellCheck={false} data-field="particle-name" style={{ width: 160, height: 24, marginLeft: 4 }}
                    onChange={e => update({ ...entry, name: e.target.value.toLowerCase().replace(/[^a-z0-9_.-]/g, "_") }, "name")} />
                <span className="dim small" style={{ padding: "0 2px 0 6px" }}>.mcfunction</span>
                <select style={{ ...select, flex: "0 0 auto", marginLeft: 10 }} value={entry.version} title="Minecraft Version" data-field="particle-version"
                    onChange={e => update({ ...entry, version: e.target.value })}>
                    {versions.map(v => <option key={v} value={v}>{v}</option>)}
                </select>
                <span className="dim small" style={{ padding: "0 4px" }} data-syntax>{modernSyntax(entry.version) ? "1.20.5+" : "≤1.20.4"}</span>
                <div title="Interval (ticks)" style={{ display: "flex", alignItems: "center", gap: 4, marginLeft: 8, width: 70 }}>
                    <Icon name="clock" size={11} color="var(--darkText)" />
                    <Num value={entry.interval} min={1} step={1} data="particle-interval" onChange={v => update({ ...entry, interval: Math.max(1, Math.round(v)) }, "interval")} />
                </div>
                <div style={{ flex: 1 }} />
                <IconButton name="undo" title="Restart" data="particle-restart" onClick={() => setRestart(r => r + 1)} />
                <IconButton name={copied ? "check" : "copy"} title="Copy" data="particle-copy" onClick={copy} />
                <IconButton name="fileExport" title="Save .mcfunction" data="particle-save" onClick={save} />
                <Deleter onDelete={deleteEntry} />
            </Bar>
            <div style={{ flex: 1, minHeight: 0, display: "flex" }}>
                <div style={{ flex: 1, minWidth: 0, position: "relative", overflow: "hidden" }}>
                    <ParticlePreview runner={runner} sprites={sprites} restart={restart} />
                    {!jar && list && <div className="centerMessage" style={{ position: "absolute", inset: 0, pointerEvents: "none" }}>Minecraft jar was not found.</div>}
                    <span className="dim small" title="Approximate motion" style={{ position: "absolute", left: 8, bottom: 6, pointerEvents: "none" }}>≈ {jar?.version ?? ""}</span>
                </div>
                <div style={{ width: 270, flexShrink: 0, borderLeft: "1px solid var(--subBorder)", display: "flex", flexDirection: "column", minHeight: 0 }}>
                    <Section data="particle-emitters" title="Emitters" icon="burst" collapsed={false} toggle={() => { }} vertical
                        actions={<>{small("plus", "Add", add, { data: "emitter-add" })}{small("clone", "Duplicate", duplicate, { disabled: !cur, data: "emitter-dup" })}{small("trash", "Delete", remove, { disabled: !cur, data: "emitter-delete" })}</>}>
                        {entry.emitters.map(e => {
                            const on = e.id === selected;
                            return (
                                <div key={e.id} data-emitter={e.name} onClick={() => setSelected(e.id)} style={{
                                    display: "flex", alignItems: "center", height: 22, paddingLeft: 8, cursor: "pointer",
                                    backgroundColor: on ? "var(--chosenWindowButtonBackground)" : "transparent"
                                }}>
                                    <Icon name="burst" size={10} color={on ? "var(--stressText)" : "var(--darkText)"} />
                                    <span style={{ flex: 1, minWidth: 0, paddingLeft: 6, fontSize: 12, fontWeight: 100, whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis", color: on ? "var(--stressText)" : undefined, opacity: e.hidden ? .45 : 1 }}>{e.name}</span>
                                    <div data-action="emitter-visible" title={e.hidden ? "Show" : "Hide"} onClick={ev => { ev.stopPropagation(); setEmitter(e.id, { hidden: !e.hidden }, ""); }}
                                        style={{ width: 26, height: 22, display: "flex", alignItems: "center", justifyContent: "center" }}>
                                        <Icon name={e.hidden ? "eyeOff" : "eye"} size={11} color={on ? "var(--stressText)" : "var(--darkText)"} />
                                    </div>
                                </div>
                            );
                        })}
                    </Section>
                    <div style={{ flex: 1, minHeight: 0, overflow: "auto" }}>
                        {cur && <Props e={cur} set={(patch, key) => setEmitter(cur.id, patch, key)} particles={particles} version={entry.version} />}
                    </div>
                </div>
            </div>
            <div style={{ height: 120, flexShrink: 0, borderTop: "1px solid var(--subBorder)", display: "flex", flexDirection: "column" }}>
                <div className="dim small" style={{ padding: "3px 8px", flexShrink: 0 }} data-line-count>{lines}</div>
                <pre data-commands style={{ flex: 1, margin: 0, padding: "0 8px 6px", overflow: "auto", fontSize: 11, fontFamily: "Consolas, monospace", userSelect: "text", whiteSpace: "pre" }}>{text}</pre>
            </div>
        </div>
    );
}

function LookDoc({ props, entry }: { props: P, entry: LookEntry }) {
    const { project, data, setData, open, close, docId } = props;
    const { jar, defs } = useJar(data.version);
    const [restart, setRestart] = useState(0);
    const vanilla = useVanillaSprites(jar, defs, [entry.name]);
    const frames = entry.textures.map(id => data.textures.find(t => t.id === id)).filter((t): t is Texture => !!t);
    const own = useMemo(() => frames.map(textureSprite), [entry.textures, data.textures]);
    const sprites = useMemo(() => new Map([[entry.name, own.length ? own : vanilla.get(entry.name) ?? []]]), [own, vanilla, entry.name]);
    const names = useMemo(() => Object.keys(defs ?? {}).sort(), [defs]);
    const emitter = useMemo(() => ({ ...entry.preview, particle: entry.name }), [entry.preview, entry.name]);
    const runner = useVanillaRunner([emitter], 2);

    function update(next: LookEntry, key = "") {
        rememberParticle(project.id, entry, key);
        setParticle(setData, next);
    }

    function addBlank() {
        let n = entry.textures.length;
        let path = `particle/${entry.name}_${n}`;
        while (data.textures.some(t => t.path === path)) path = `particle/${entry.name}_${++n}`;
        const t = blankTexture(path, 8, 8);
        setData(d => ({ ...d, textures: [...d.textures, t], particles: (d.particles ?? []).map(p => p.id === entry.id && p.kind === "look" ? { ...p, textures: [...p.textures, t.id] } : p) }));
        rememberParticle(project.id, entry);
    }

    async function copyVanilla() {
        if (!jar || !defs) return;
        const names = defs[entry.name] ?? [];
        const made: Texture[] = [];
        const ids: string[] = [];
        for (const s of names) {
            const path = "particle/" + s;
            const found = data.textures.find(t => t.path === path) ?? made.find(t => t.path === path);
            if (found) { ids.push(found.id); continue; }
            const img = await decode(jar.path, path).catch(() => null);
            if (!img) continue;
            const t = blankTexture(path, img.w, img.h);
            t.layers[0].px = img.px.slice();
            t.origin = "Minecraft " + jar.version;
            made.push(t);
            ids.push(t.id);
        }
        rememberParticle(project.id, entry);
        setData(d => ({ ...d, textures: [...d.textures, ...made], particles: (d.particles ?? []).map(p => p.id === entry.id && p.kind === "look" ? { ...p, textures: ids } : p) }));
        api().notify(`${ids.length} sprites`);
    }

    function move(i: number, d: number) {
        const j = i + d;
        if (j < 0 || j >= entry.textures.length) return;
        const list = entry.textures.slice();
        [list[i], list[j]] = [list[j], list[i]];
        update({ ...entry, textures: list });
    }

    function deleteEntry() {
        close(docId);
        setData(d => ({ ...d, particles: (d.particles ?? []).filter(p => p.id !== entry.id) }));
    }

    const taken = new Set((data.particles ?? []).filter(p => p.kind === "look" && p.id !== entry.id).map(p => p.name));

    return (
        <div style={{ height: "100%", display: "flex", flexDirection: "column" }} data-particle-doc="look">
            <KeyActions map={{
                "particle.restart": () => setRestart(r => r + 1),
                "look.vanilla": { run: copyVanilla, enabled: () => !!jar && !!(defs?.[entry.name]?.length) },
                "look.newSprite": addBlank
            }} />
            <Bar>
                <Icon name="image" size={12} color="var(--darkText)" />
                <span className="dim small" style={{ padding: "0 4px 0 6px" }}>particles/</span>
                <select style={{ ...select, flex: "0 0 180px" }} value={entry.name} data-field="look-name" onChange={e => update({ ...entry, name: e.target.value })}>
                    {[...new Set([entry.name, ...names])].map(n => <option key={n} value={n} disabled={taken.has(n)}>{n}</option>)}
                </select>
                <span className="dim small" style={{ padding: "0 4px" }}>.json</span>
                <div style={{ flex: 1 }} />
                <IconButton name="undo" title="Restart" data="particle-restart" onClick={() => setRestart(r => r + 1)} />
                <IconButton name="down" title="Copy Vanilla Sprites" disabled={!jar || !(defs?.[entry.name]?.length)} data="look-vanilla" onClick={copyVanilla} />
                <SpritePicker data={data} exclude={entry.textures} onPick={t => { rememberParticle(project.id, entry); attachSprite(props, entry.id, t); }} />
                <IconButton name="plus" title="New Sprite" data="look-add" onClick={addBlank} />
                <Deleter onDelete={deleteEntry} />
            </Bar>
            <div style={{ flex: 1, minHeight: 0, display: "flex" }}>
                <div style={{ flex: 1, minWidth: 0, position: "relative", overflow: "hidden" }}>
                    <ParticlePreview runner={runner} sprites={sprites} restart={restart} />
                    <span className="dim small" title="Approximate motion" style={{ position: "absolute", left: 8, bottom: 6, pointerEvents: "none" }}>≈ {own.length ? "" : "vanilla"}</span>
                </div>
                <div style={{ width: 250, flexShrink: 0, borderLeft: "1px solid var(--subBorder)", display: "flex", flexDirection: "column", minHeight: 0 }}>
                    <Section data="look-sprites" title="Sprites" icon="image" collapsed={false} toggle={() => { }} vertical grow>
                        {frames.map((t, i) => (
                            <div key={t.id} data-sprite={t.path} onDoubleClick={() => open(t.id)} title={t.path}
                                style={{ display: "flex", alignItems: "center", height: 28, padding: "0 4px 0 8px", gap: 6 }}>
                                <span className="dim" style={{ width: 14, fontSize: 10 }}>{i}</span>
                                <SpriteThumb t={t} />
                                <span style={{ flex: 1, minWidth: 0, fontSize: 12, fontWeight: 100, whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis", color: t.path.startsWith("particle/") ? undefined : "var(--danger)" }}>{t.path.replace(/^particle\//, "")}</span>
                                {small("pen", "Open", () => open(t.id), { data: "sprite-open" })}
                                {small("up", "Up", () => move(i, -1), { disabled: i === 0, data: "sprite-up" })}
                                {small("down", "Down", () => move(i, 1), { disabled: i === frames.length - 1, data: "sprite-down" })}
                                {small("xmark", "Remove", () => update({ ...entry, textures: entry.textures.filter(x => x !== t.id) }), { data: "sprite-remove" })}
                            </div>
                        ))}
                    </Section>
                    <Section data="look-preview" title="Preview" icon="burst" collapsed={false} toggle={() => { }} vertical>
                        <Props e={emitter} lookOnly particles={[]} version={data.version} set={(patch, key) => update({ ...entry, preview: { ...entry.preview, ...patch } }, key)} />
                    </Section>
                </div>
            </div>
        </div>
    );
}

export function attachSprite(props: P, entryId: string, t: Texture) {
    const { data, setData } = props;
    const add = (id: string) => (list: PackData["particles"]) => (list ?? []).map(p => p.id === entryId && p.kind !== "command" ? { ...p, textures: [...p.textures, id] } : p);
    if (t.path.startsWith("particle/")) {
        setData(d => ({ ...d, particles: add(t.id)(d.particles) }));
        return;
    }
    const base = t.path.split("/").pop() || "sprite";
    let path = "particle/" + base, n = 1;
    while (data.textures.some(x => x.path === path)) path = `particle/${base}_${++n}`;
    const copy: Texture = { ...t, id: crypto.randomUUID(), path, synced: undefined };
    setData(d => ({ ...d, textures: [...d.textures, copy], particles: add(copy.id)(d.particles) }));
    api().notify(t.path + " → " + path);
}

export function SpritePicker({ data, exclude, onPick }: { data: PackData, exclude: string[], onPick: (t: Texture) => void }) {
    const [at, setAt] = useState<DOMRect | null>(null);
    const [q, setQ] = useState("");
    const inParticle = (t: Texture) => t.path.startsWith("particle/");
    const list = data.textures
        .filter(t => !exclude.includes(t.id) && t.path.toLowerCase().includes(q.toLowerCase()))
        .sort((a, b) => Number(inParticle(b)) - Number(inParticle(a)) || a.path.localeCompare(b.path));
    return (
        <>
            <KeyActions map={{ "look.pickSprite": { run: () => setAt(at ? null : (document.querySelector('[data-action="sprite-existing"]') as HTMLElement | null)?.getBoundingClientRect() ?? new DOMRect(200, 120, 0, 0)), enabled: () => data.textures.length > 0 } }} />
            <span style={{ display: "flex" }} onClick={e => setAt(at ? null : e.currentTarget.getBoundingClientRect())}>
                <IconButton name="image" title="Add Texture" data="sprite-existing" disabled={!data.textures.length} />
            </span>
            {at && (
                <Popover anchor={at} onClose={() => { setAt(null); setQ(""); }} width={260}>
                    <input className="textInput" autoFocus value={q} spellCheck={false} data-field="sprite-search" onChange={e => setQ(e.target.value)}
                        style={{ width: "100%", height: 24, boxSizing: "border-box" }} />
                    {list.map(t => (
                        <div key={t.id} data-sprite-choice={t.path} title={inParticle(t) ? t.path : t.path + " → particle/"}
                            onClick={() => { onPick(t); setAt(null); setQ(""); }}
                            className="listElement" style={{ display: "flex", alignItems: "center", gap: 6, height: 28, padding: "0 8px", cursor: "pointer" }}>
                            <SpriteThumb t={t} />
                            <span style={{ flex: 1, minWidth: 0, fontSize: 12, fontWeight: 100, whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" }}>{t.path.replace(/^particle\//, "")}</span>
                            {!inParticle(t) && <Icon name="copy" size={10} color="var(--darkText)" />}
                        </div>
                    ))}
                </Popover>
            )}
        </>
    );
}

export function SpriteThumb({ t }: { t: Texture }) {
    const url = useMemo(() => {
        const s = textureSprite(t);
        const c = document.createElement("canvas");
        c.width = s.w;
        c.height = s.h;
        const img = new ImageData(s.w, s.h);
        s.px.forEach((v, i) => { img.data[i * 4] = v >>> 24; img.data[i * 4 + 1] = (v >>> 16) & 255; img.data[i * 4 + 2] = (v >>> 8) & 255; img.data[i * 4 + 3] = v & 255; });
        c.getContext("2d")!.putImageData(img, 0, 0);
        return c.toDataURL();
    }, [t]);
    return <img src={url} style={{ width: 20, height: 20, imageRendering: "pixelated", flexShrink: 0 }} />;
}

export function ParticleDoc({ props, entry }: { props: P, entry: ParticleEntry }) {
    if (entry.kind === "spec") return <SpecDoc props={props} entry={entry} />;
    return entry.kind === "command" ? <CommandDoc props={props} entry={entry} /> : <LookDoc props={props} entry={entry} />;
}

export function newCommandEntry(data: PackData): CommandEntry {
    const names = new Set((data.particles ?? []).map(p => p.name));
    let name = "effect", n = 1;
    while (names.has(name)) name = "effect_" + ++n;
    return { kind: "command", id: uid(), name, version: data.version, interval: 5, emitters: [newEmitter("flame")] };
}

export function newLookEntry(data: PackData): LookEntry {
    const taken = new Set((data.particles ?? []).filter(p => p.kind === "look").map(p => p.name));
    const name = ["flame", "end_rod", "heart", "happy_villager", "smoke"].find(n => !taken.has(n)) ?? "flame";
    const preview: Emitter = { ...newEmitter(name), shape: "point", offset: [0, 1, 0], delta: [.3, .3, .3], speed: .02, count: 1 };
    return { kind: "look", id: uid(), name, textures: [], preview };
}

export { particleFile };
