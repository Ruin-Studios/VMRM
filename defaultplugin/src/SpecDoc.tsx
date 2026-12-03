import { useEffect, useMemo, useRef, useState } from "react";
import type { DocumentProps } from "vmrm-sdk";
import type { Texture } from "./layers";
import { blankTexture } from "./models";
import { Icon, IconButton, type IconName } from "./icons";
import { Section, small } from "./section";
import { KeyActions } from "./actions";
import { ParticlePreview, type Sprite } from "./ParticlePreview";
import { attachSprite, Bar, Deleter, rememberParticle, setParticle, SpritePicker, SpriteThumb, textureSprite } from "./ParticleDoc";
import { specRunner } from "./specSim";
import {
    EMITTER_VARS, generate, hookLine, newSpec, PARTICLE_VARS, SPEC_SHAPES, specErrors,
    pascal, type Ex, type GenFile, type SpecAxis, type SpecEntry, type SpecShape, type Stop, type V3x
} from "./particleSpec";
import { uid } from "./particles";
import type { PackData } from "./pack";

type P = DocumentProps<PackData>;

const NAME = /^[a-z0-9_]+$/;
const select: React.CSSProperties = { flex: 1, minWidth: 0, height: 22, backgroundColor: "var(--subSubBackground)", border: "1px solid var(--primaryBorder)", font: "inherit", fontSize: 12, outline: "none" };
const mono: React.CSSProperties = { width: 0, flex: 1, minWidth: 0, height: 22, padding: "0 4px", fontSize: 11, fontFamily: "Consolas, monospace" };

const DOT: Sprite = (() => {
    const px: number[] = [];
    for (let y = 0; y < 8; y++) for (let x = 0; x < 8; x++) {
        const d = Math.hypot(x - 3.5, y - 3.5);
        px.push(((255 << 24) | (255 << 16) | (255 << 8) | Math.max(0, Math.min(255, Math.round((4 - d) * 90)))) >>> 0);
    }
    return { w: 8, h: 8, px };
})();

const PKG = /^[a-z_][a-z0-9_]*(\.[a-z_][a-z0-9_]*)*$/;

function defaultParticlePkg(data: PackData) {
    return (data.code?.pkg || "com.example." + data.namespace) + ".particle";
}

export function codeOptions(data: PackData) {
    const lang = data.code?.lang ?? "java";
    const pkg = data.particlePkg && PKG.test(data.particlePkg) ? data.particlePkg : defaultParticlePkg(data);
    return { lang, pkg, modid: data.namespace };
}

export function ParticlePackage({ data, setData }: { data: PackData, setData: P["setData"] }) {
    const [v, setV] = useState(data.particlePkg ?? "");
    useEffect(() => setV(data.particlePkg ?? ""), [data.particlePkg]);
    const ok = !v || PKG.test(v);
    function commit() {
        if (!ok) return setV(data.particlePkg ?? "");
        if (v !== (data.particlePkg ?? "")) setData(d => ({ ...d, particlePkg: v || undefined }));
    }
    return (
        <div style={{ display: "flex", alignItems: "center", gap: 6 }} data-particle-package>
            <Icon name="code" size={12} color="var(--darkText)" />
            <span className="dim small">Particle Package</span>
            <input className={"textInput" + (ok ? "" : " invalid")} style={{ width: 280, height: 24 }} value={v} spellCheck={false} data-field="particle-package"
                placeholder={defaultParticlePkg(data)}
                onChange={e => setV(e.target.value.trim())} onBlur={commit} onKeyDown={e => e.key === "Enter" && (e.target as HTMLInputElement).blur()} />
        </div>
    );
}

export function specFiles(data: PackData) {
    const specs = (data.particles ?? []).filter((p): p is SpecEntry => p.kind === "spec" && NAME.test(p.name) && specErrors(p).size === 0);
    const o = codeOptions(data);
    return specs.length ? generate(specs, o, id => data.textures.find(t => t.id === id)?.path ?? null) : [];
}

function Row({ label, icon, children }: { label?: string, icon?: IconName, children: React.ReactNode }) {
    return (
        <div style={{ display: "flex", alignItems: "center", gap: 3, padding: "2px 8px" }}>
            <span className="dim" title={label} style={{ width: 44, flexShrink: 0, fontSize: 11, display: "flex", alignItems: "center" }}>
                {icon ? <Icon name={icon} size={11} color="var(--darkText)" /> : label}
            </span>
            {children}
        </div>
    );
}

function Expr({ value, onChange, vars, error, data }: { value: Ex, onChange: (v: Ex) => void, vars: string[], error?: string, data: string }) {
    return (
        <input className={"textInput" + (error ? " invalid" : "")} value={value} spellCheck={false} data-field={data} style={mono}
            title={error ?? vars.map(v => "v." + v).join("\n")} onChange={e => onChange(e.target.value)} />
    );
}

function Num({ value, onChange, step = .1, min, max, data, width }: { value: number, onChange: (v: number) => void, step?: number, min?: number, max?: number, data?: string, width?: number }) {
    const [text, setText] = useState(String(value));
    useEffect(() => setText(String(value)), [value]);
    return (
        <input className="textInput" type="number" step={step} min={min} max={max} value={text} data-field={data}
            style={{ width: width ?? 0, flex: width ? "0 0 auto" : 1, minWidth: 0, height: 22, padding: "0 4px", fontSize: 12 }}
            onChange={e => {
                setText(e.target.value);
                const v = parseFloat(e.target.value);
                if (Number.isFinite(v)) onChange(Math.min(max ?? Infinity, Math.max(min ?? -Infinity, v)));
            }} />
    );
}

function Color({ value, onChange, data }: { value: string, onChange: (v: string) => void, data: string }) {
    return <input type="color" value={value} data-field={data} onChange={e => onChange(e.target.value)} style={{ width: 30, height: 22, padding: 0, border: "1px solid var(--primaryBorder)", background: "none", flexShrink: 0 }} />;
}

function Choice<T extends string>({ value, options, onChange, data, width }: { value: T, options: T[], onChange: (v: T) => void, data: string, width?: number }) {
    return (
        <select style={width ? { ...select, flex: `0 0 ${width}px` } : select} value={value} data-field={data} onChange={e => onChange(e.target.value as T)}>
            {options.map(o => <option key={o} value={o}>{o}</option>)}
        </select>
    );
}

function Toggle({ on, icon, title, onClick, data }: { on: boolean, icon: IconName, title: string, onClick: () => void, data: string }) {
    return small(icon, title, onClick, { on, data });
}

export function SpecDoc({ props, entry }: { props: P, entry: SpecEntry }) {
    const { project, data, setData, open, close, docId } = props;
    const [restart, setRestart] = useState(0);
    const [tab, setTab] = useState(0);
    const [copied, setCopied] = useState(false);
    const [shut, setShut] = useState<Record<string, boolean>>({});
    const ref = useRef(entry);
    ref.current = entry;
    const runner = useMemo(() => specRunner(() => ref.current), []);
    const errors = useMemo(() => specErrors(entry), [entry]);
    const frames = entry.textures.map(id => data.textures.find(t => t.id === id)).filter((t): t is Texture => !!t);
    const own = useMemo(() => frames.map(textureSprite), [entry.textures, data.textures]);
    const sprites = useMemo(() => new Map([[entry.id, own.length ? own : [DOT]]]), [own, entry.id]);
    const others = (data.particles ?? []).filter(p => p.kind === "spec" && p.id !== entry.id).flatMap(p => [p.name, p.name + "_emitter"]);
    const nameOk = NAME.test(entry.name) && !others.includes(entry.name) && !others.includes(entry.name + "_emitter");
    const opts = codeOptions(data);
    const files: GenFile[] = useMemo(() => {
        if (errors.size || !nameOk) return [];
        const mine = specFiles(data);
        return [{ path: "register", text: hookLine(opts.lang, opts.pkg) + "\n" }, ...mine.filter(f => {
            const base = f.path.split("/").pop()!;
            return !/(Particle|Emitter)\.(java|kt)$/.test(base) || base.startsWith(pascal(entry.name));
        })];
    }, [entry, data.particles, data.textures, data.code, data.particlePkg, data.namespace, errors, nameOk]);
    const shown = files[Math.min(tab, files.length - 1)] ?? null;

    function update(patch: Partial<SpecEntry>, key = "") {
        rememberParticle(project.id, entry, key);
        setParticle(setData, { ...entry, ...patch });
    }

    const vec = (key: "offset" | "box" | "dir" | "accel", vars: string[]) => (
        <>
            {[0, 1, 2].map(i => (
                <Expr key={i} value={entry[key][i]} vars={vars} error={errors.get(`${key}-${i}`)} data={`${key}-${i}`}
                    onChange={v => { const n = entry[key].slice() as V3x; n[i] = v; update({ [key]: n }, key + i); }} />
            ))}
        </>
    );
    const ex = (key: "rate" | "lifetime" | "speed" | "radius" | "life" | "drag" | "rotation" | "spin" | "size", vars: string[]) => (
        <Expr value={entry[key]} vars={vars} error={errors.get(key)} data={key} onChange={v => update({ [key]: v }, key)} />
    );

    function setStop(i: number, patch: Partial<Stop>, key: string) {
        update({ gradient: entry.gradient.map((s, j) => j === i ? { ...s, ...patch } : s) }, "stop" + i + key);
    }

    function addSprite() {
        let n = entry.textures.length;
        let path = `particle/${entry.name}${n ? "_" + n : ""}`;
        while (data.textures.some(t => t.path === path)) path = `particle/${entry.name}_${++n}`;
        const t = blankTexture(path, 8, 8);
        t.layers[0].px = DOT.px.slice();
        rememberParticle(project.id, entry);
        setData(d => ({ ...d, textures: [...d.textures, t], particles: (d.particles ?? []).map(p => p.id === entry.id && p.kind === "spec" ? { ...p, textures: [...p.textures, t.id] } : p) }));
    }

    function copy() {
        if (!shown) return;
        navigator.clipboard.writeText(shown.text).then(() => { setCopied(true); setTimeout(() => setCopied(false), 1200); });
    }

    function deleteEntry() {
        close(docId);
        setData(d => ({ ...d, particles: (d.particles ?? []).filter(p => p.id !== entry.id) }));
    }

    const sec = (id: string, title: string, icon: IconName, body: React.ReactNode, actions?: React.ReactNode) => (
        <Section data={"spec-" + id} title={title} icon={icon} collapsed={!!shut[id]} toggle={() => setShut(s => ({ ...s, [id]: !s[id] }))} vertical actions={actions}>
            <div style={{ padding: "3px 0" }}>{body}</div>
        </Section>
    );

    return (
        <div style={{ height: "100%", display: "flex", flexDirection: "column" }} data-particle-doc="spec">
            <KeyActions map={{
                "particle.restart": () => setRestart(r => r + 1),
                "spec.loop": () => update({ loop: !entry.loop }),
                "spec.surface": { run: () => update({ surface: !entry.surface }), enabled: () => entry.shape !== "point" },
                "spec.collide": () => update({ collide: !entry.collide }),
                "spec.expire": { run: () => update({ expire: !entry.expire }), enabled: () => entry.collide },
                "spec.translucent": () => update({ translucent: !entry.translucent }),
                "spec.glow": () => update({ glow: !entry.glow }),
                "spec.tabPrev": { run: () => setTab((Math.min(tab, files.length - 1) - 1 + files.length) % files.length), enabled: () => files.length > 1 },
                "spec.tabNext": { run: () => setTab((Math.min(tab, files.length - 1) + 1) % files.length), enabled: () => files.length > 1 },
                "spec.copyCode": { run: copy, enabled: () => !!shown }
            }} />
            <Bar>
                <Icon name="atom" size={12} color="var(--darkText)" />
                <span className="dim small" style={{ padding: "0 2px 0 6px" }}>{data.namespace}:</span>
                <input className={"textInput" + (nameOk ? "" : " invalid")} value={entry.name} spellCheck={false} data-field="spec-name" style={{ width: 150, height: 24 }}
                    onChange={e => update({ name: e.target.value.toLowerCase().replace(/[^a-z0-9_]/g, "_") }, "name")} />
                <div style={{ flex: 1 }} />
                <IconButton name="undo" title="Restart" data="particle-restart" onClick={() => setRestart(r => r + 1)} />
                <Deleter onDelete={deleteEntry} />
            </Bar>
            <div style={{ padding: "4px 8px", borderBottom: "1px solid var(--subBorder)" }}><ParticlePackage data={data} setData={setData} /></div>
            <div style={{ flex: 1, minHeight: 0, display: "flex" }}>
                <div style={{ flex: 1, minWidth: 0, display: "flex", flexDirection: "column" }}>
                    <div style={{ flex: 1, minHeight: 0, position: "relative", overflow: "hidden" }}>
                        <ParticlePreview runner={runner} sprites={sprites} restart={restart} />
                    </div>
                    <div style={{ height: 200, flexShrink: 0, borderTop: "1px solid var(--subBorder)", display: "flex", flexDirection: "column" }} data-spec-code>
                        <div style={{ display: "flex", alignItems: "center", height: 26, flexShrink: 0, borderBottom: "1px solid var(--subBorder)", backgroundColor: "var(--subSubBackground)", overflowX: "auto" }}>
                            <div style={{ padding: "0 6px", display: "flex" }}><Icon name="code" size={11} color="var(--darkText)" /></div>
                            {files.map((f, i) => {
                                const on = f === shown;
                                return (
                                    <div key={f.path} data-code-tab={f.path.split("/").pop()} title={f.path} onClick={() => setTab(i)} style={{
                                        height: 26, display: "flex", alignItems: "center", padding: "0 8px", cursor: "pointer", fontSize: 11, whiteSpace: "nowrap",
                                        color: on ? "var(--stressText)" : "var(--subText)", backgroundColor: on ? "var(--chosenWindowButtonBackground)" : "transparent"
                                    }}>{f.path.split("/").pop()}</div>
                                );
                            })}
                            <div style={{ flex: 1 }} />
                            {small(copied ? "check" : "copy", "Copy", copy, { disabled: !shown, data: "code-copy" })}
                        </div>
                        {shown ? (
                            <pre data-code style={{ flex: 1, margin: 0, padding: "4px 8px", overflow: "auto", fontSize: 11, fontFamily: "Consolas, monospace", userSelect: "text", whiteSpace: "pre" }}>{shown.text}</pre>
                        ) : (
                            <div data-code-errors style={{ flex: 1, overflow: "auto", padding: "4px 8px", fontSize: 11, fontFamily: "Consolas, monospace", color: "var(--danger)" }}>
                                {!nameOk && <div>name</div>}
                                {[...errors].map(([k, v]) => <div key={k}>{k}: {v}</div>)}
                            </div>
                        )}
                    </div>
                </div>
                <div style={{ width: 300, flexShrink: 0, borderLeft: "1px solid var(--subBorder)", overflow: "auto" }} data-spec-props>
                    {sec("emitter", "Emitter", "atom", <>
                        <Row label="Rate" icon="clock">
                            <Choice value={entry.rateMode} options={["steady", "instant"]} width={70} data="rate-mode" onChange={v => update({ rateMode: v })} />
                            {ex("rate", EMITTER_VARS)}
                        </Row>
                        <Row label="Life">
                            {ex("lifetime", EMITTER_VARS)}
                            <Toggle on={entry.loop} icon="repeat" title="Loop" data="loop" onClick={() => update({ loop: !entry.loop })} />
                        </Row>
                        <Row label="Shape" icon="mesh">
                            <Choice value={entry.shape} options={SPEC_SHAPES} data="shape" onChange={v => update({ shape: v as SpecShape })} />
                            {entry.shape === "disc" && <Choice value={entry.axis} options={["x", "y", "z"] as SpecAxis[]} width={40} data="axis" onChange={v => update({ axis: v })} />}
                            {entry.shape !== "point" && <Toggle on={entry.surface} icon="outline" title="Surface" data="surface" onClick={() => update({ surface: !entry.surface })} />}
                        </Row>
                        {(entry.shape === "sphere" || entry.shape === "disc") && <Row label="Radius">{ex("radius", EMITTER_VARS)}</Row>}
                        {entry.shape === "box" && <Row label="Size">{vec("box", EMITTER_VARS)}</Row>}
                        <Row label="Offset" icon="crosshairs">{vec("offset", EMITTER_VARS)}</Row>
                        <Row label="Dir">
                            <Choice value={entry.direction} options={["outwards", "inwards", "custom"]} data="direction" onChange={v => update({ direction: v })} />
                        </Row>
                        {entry.direction === "custom" && <Row label="">{vec("dir", EMITTER_VARS)}</Row>}
                        <Row label="Speed">{ex("speed", EMITTER_VARS)}</Row>
                    </>)}
                    {sec("particle", "Particle", "burst", <>
                        <Row label="Life" icon="clock">{ex("life", PARTICLE_VARS)}</Row>
                        <Row label="Accel" icon="wind">{vec("accel", PARTICLE_VARS)}</Row>
                        <Row label="Drag">{ex("drag", PARTICLE_VARS)}</Row>
                        <Row label="Rotation" icon="redo">{ex("rotation", PARTICLE_VARS)}{ex("spin", PARTICLE_VARS)}</Row>
                        <Row label="Size" icon="ruler">{ex("size", PARTICLE_VARS)}</Row>
                        <Row label="">
                            <Toggle on={entry.collide} icon="cube" title="Collision" data="collide" onClick={() => update({ collide: !entry.collide })} />
                            {entry.collide && <Toggle on={entry.expire} icon="xmark" title="Expire on Contact" data="expire" onClick={() => update({ expire: !entry.expire })} />}
                            <Toggle on={entry.translucent} icon="droplet" title="Translucent" data="translucent" onClick={() => update({ translucent: !entry.translucent })} />
                            <Toggle on={entry.glow} icon="lightbulb" title="Fullbright" data="glow" onClick={() => update({ glow: !entry.glow })} />
                        </Row>
                    </>)}
                    {sec("color", "Color", "palette", <>
                        <Row label="Mode">
                            <Choice value={entry.colorMode} options={["constant", "gradient", "expression"]} data="color-mode" onChange={v => update({ colorMode: v })} />
                        </Row>
                        {entry.colorMode === "constant" && (
                            <Row label="">
                                <Color value={entry.color} data="color" onChange={v => update({ color: v }, "color")} />
                                <Num value={entry.alpha} min={0} max={1} step={.05} data="alpha" onChange={v => update({ alpha: v }, "alpha")} />
                            </Row>
                        )}
                        {entry.colorMode === "gradient" && entry.gradient.map((s, i) => (
                            <Row key={i} label="">
                                <Num value={s.t} min={0} max={1} step={.05} width={52} data={`stop-t-${i}`} onChange={v => setStop(i, { t: v }, "t")} />
                                <Color value={s.color} data={`stop-color-${i}`} onChange={v => setStop(i, { color: v }, "c")} />
                                <Num value={s.alpha} min={0} max={1} step={.05} data={`stop-alpha-${i}`} onChange={v => setStop(i, { alpha: v }, "a")} />
                                {small("xmark", "Remove", () => update({ gradient: entry.gradient.filter((_, j) => j !== i) }), { disabled: entry.gradient.length <= 1, data: "stop-remove" })}
                            </Row>
                        ))}
                        {entry.colorMode === "gradient" && (
                            <Row label="">{small("plus", "Add", () => update({ gradient: [...entry.gradient, { t: 1, color: entry.gradient[entry.gradient.length - 1]?.color ?? "#ffffff", alpha: 1 }] }), { data: "stop-add" })}</Row>
                        )}
                        {entry.colorMode === "expression" && ["R", "G", "B", "A"].map((c, i) => (
                            <Row key={c} label={c}>
                                <Expr value={entry.rgba[i]} vars={PARTICLE_VARS} error={errors.get("rgba-" + i)} data={"rgba-" + i}
                                    onChange={v => { const n = entry.rgba.slice() as SpecEntry["rgba"]; n[i] = v; update({ rgba: n }, "rgba" + i); }} />
                            </Row>
                        ))}
                    </>)}
                    {sec("sprites", "Sprites", "image", <>
                        <Row label="Frames">
                            <Choice value={entry.frames} options={["random", "age"]} data="frames" onChange={v => update({ frames: v })} />
                        </Row>
                        {frames.map((t, i) => (
                            <div key={t.id} data-sprite={t.path} title={t.path} onDoubleClick={() => open(t.id)} style={{ display: "flex", alignItems: "center", height: 26, padding: "0 4px 0 8px", gap: 6 }}>
                                <span className="dim" style={{ width: 14, fontSize: 10 }}>{i}</span>
                                <SpriteThumb t={t} />
                                <span style={{ flex: 1, minWidth: 0, fontSize: 12, fontWeight: 100, whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" }}>{t.path.replace(/^particle\//, "")}</span>
                                {small("pen", "Open", () => open(t.id), { data: "sprite-open" })}
                                {small("xmark", "Remove", () => update({ textures: entry.textures.filter(x => x !== t.id) }), { data: "sprite-remove" })}
                            </div>
                        ))}
                    </>, <>
                        <SpritePicker data={data} exclude={entry.textures} onPick={t => { rememberParticle(project.id, entry); attachSprite(props, entry.id, t); }} />
                        {small("plus", "New Sprite", addSprite, { data: "sprite-add" })}
                    </>)}
                </div>
            </div>
        </div>
    );
}

export function newSpecEntry(data: PackData): { entry: SpecEntry, texture: Texture } {
    const names = new Set((data.particles ?? []).flatMap(p => [p.name, p.name + "_emitter"]));
    let name = "spark", n = 1;
    while (names.has(name)) name = "spark_" + ++n;
    let path = "particle/" + name, k = 1;
    while (data.textures.some(t => t.path === path)) path = `particle/${name}_${k++}`;
    const texture = blankTexture(path, 8, 8);
    texture.layers[0].px = DOT.px.slice();
    return { entry: newSpec(uid(), name, texture.id), texture };
}
