import { useState, type ReactNode } from "react";
import { definePlugin, type NewItemProps, type NewTextureSpec, type PluginApi, type WorkspaceContext } from "vmrm-sdk";
import cubeSvg from "./icons/cube.svg";
import continuousSvg from "./icons/border-all.svg";
import flatSvg from "./icons/note-sticky.svg";
import copySvg from "./icons/copy.svg";
import plusSvg from "./icons/plus.svg";
import checkSvg from "./icons/check.svg";

const MOD_TYPE = "vmrm.default:je-1.20.1-forge-mod";
const ID = /^[a-z0-9_]+$/;
const FOLDER = /^[a-z0-9_.-]+(\/[a-z0-9_.-]+)*$/;
const INDENT = "        ";
const PROPERTIES = ["STONE", "END_STONE", "IRON_BLOCK", "OAK_PLANKS", "SAND", "GRAVEL"];
const TAGS: [string, string | null][] = [["Pickaxe", "MINEABLE_WITH_PICKAXE"], ["Axe", "MINEABLE_WITH_AXE"], ["Shovel", "MINEABLE_WITH_SHOVEL"], ["None", null]];
const SHAPES: [string, string][] = [["Stairs", "STAIR"], ["Slab", "SLAB"], ["Wall", "WALL"], ["Fence", "FENCE"], ["Gate", "FENCE_GATE"], ["Cross", "CROSS"], ["Carpet", "CARPET"]];

let api: PluginApi;

const java = (s: string) => '"' + s.replace(/\\/g, "\\\\").replace(/"/g, '\\"') + '"';
const titleOf = (id: string) => id.split("_").filter(Boolean).map(w => w[0].toUpperCase() + w.slice(1)).join(" ");
const props = (p: string) => `BlockBehaviour.Properties.copy(Blocks.${p})`;

function Svg({ svg, size = 12 }: { svg: string, size?: number }) {
    const html = svg.replace("<svg ", `<svg width="${size}" height="${size}" style="display:block;fill:currentColor" `);
    return <span style={{ display: "flex" }} dangerouslySetInnerHTML={{ __html: html }} />;
}

function Choice<T extends string | number | null>({ value, options, onChange, data }: { value: T, options: [string, T][], onChange: (v: T) => void, data: string }) {
    return (
        <div className="choice" data-rb-choice={data}>
            {options.map(([label, v]) => (
                <div key={String(v)} className={"choiceItem" + (v === value ? " chosen" : "")} data-value={String(v)} onClick={() => onChange(v)}>{label}</div>
            ))}
        </div>
    );
}

function Toggle({ on, label, onChange, data }: { on: boolean, label: string, onChange: (v: boolean) => void, data: string }) {
    return (
        <div className="choice" data-rb-toggle={data}>
            <div className={"choiceItem" + (on ? " chosen" : "")} onClick={() => onChange(!on)}>{label}</div>
        </div>
    );
}

function Row({ label, children }: { label: string, children: ReactNode }) {
    return (
        <div className="formRow" style={{ paddingTop: 4, paddingBottom: 4 }}>
            <span className="dim small" style={{ width: 70, flexShrink: 0 }}>{label}</span>
            {children}
        </div>
    );
}

type Common = { id: string, en: string, ja: string, group: string };

function useCommon(): [Common, (patch: Partial<Common>) => void] {
    const [c, set] = useState<Common>({ id: "", en: "", ja: "", group: "" });
    return [c, patch => set(v => ({ ...v, ...patch }))];
}

function CommonRows({ c, set }: { c: Common, set: (patch: Partial<Common>) => void }) {
    const bad = !!c.id && !ID.test(c.id);
    return (
        <>
            <div className="formRow">
                <input className={"textInput" + (bad ? " invalid" : "")} value={c.id} placeholder="id" spellCheck={false} data-field="rb-id"
                    onChange={e => set({ id: e.target.value.toLowerCase().replace(/[\s-]+/g, "_") })} style={{ width: 200 }} />
                <input className="textInput" value={c.en} placeholder={titleOf(c.id) || "English"} spellCheck={false} data-field="rb-en"
                    onChange={e => set({ en: e.target.value })} style={{ width: 180 }} />
                <input className="textInput" value={c.ja} placeholder="日本語" spellCheck={false} data-field="rb-ja"
                    onChange={e => set({ ja: e.target.value })} style={{ width: 160 }} />
                <input className="textInput" value={c.group} placeholder="group" spellCheck={false} data-field="rb-group"
                    onChange={e => set({ group: e.target.value.toLowerCase().replace(/[^a-z0-9_]/g, "") })} style={{ width: 120 }} />
            </div>
        </>
    );
}

function head(method: string, c: Common, extra: string[] = []) {
    const lines = [`registry.${method}(${[java(c.id), java(c.en.trim() || titleOf(c.id)), ...extra].join(", ")})`];
    if (c.ja.trim()) lines.push(`${INDENT}.nameJa(${java(c.ja.trim())})`);
    return lines;
}

function tail(lines: string[], c: Common, tag: string | null) {
    if (tag) lines.push(`${INDENT}.blockTag(BlockTags.${tag})`);
    if (c.group) lines.push(`${INDENT}.creativeGroup(${java(c.group)})`);
    lines.push(`${INDENT}.register();`);
    return lines.join("\n");
}

function Output({ p, files, code, ok }: { p: NewItemProps } & Spec) {
    const [copied, setCopied] = useState(false);
    const exists = (f: NewTextureSpec) => p.textures.includes(f.path);
    const fresh = files.filter(f => !exists(f));

    function create() {
        if (!ok) return;
        const ids = p.createTextures(fresh);
        if (ids.length) p.open(ids[0]);
        p.done();
    }

    function copy() {
        navigator.clipboard.writeText(code).then(() => {
            setCopied(true);
            setTimeout(() => setCopied(false), 1200);
        }).catch(e => api.notify(String(e), "error"));
    }

    return (
        <>
            <div style={{ padding: "4px 10px 0" }} data-rb-files>
                {files.map(f => (
                    <div key={f.path} className="small" data-rb-file={f.path} style={{ display: "flex", gap: 10, height: 20, alignItems: "center", opacity: exists(f) ? .5 : 1 }}>
                        <span style={{ flex: 1, minWidth: 0, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{p.namespace}:{f.path}.png</span>
                        <span className="dim">{f.w}×{f.h}</span>
                        <span className="dim" style={{ width: 14 }} title={exists(f) ? "Exists" : undefined}>{exists(f) && <Svg svg={checkSvg} size={10} />}</span>
                    </div>
                ))}
            </div>
            <div style={{ position: "relative", margin: "8px 10px" }}>
                <pre data-rb-code style={{
                    margin: 0, padding: "8px 10px", fontSize: 12, fontFamily: "Consolas, monospace", userSelect: "text", whiteSpace: "pre", overflowX: "auto",
                    border: "1px solid var(--subBorder)", backgroundColor: "var(--subSubBackground)", opacity: ok ? 1 : .5
                }}>{code}</pre>
                <div className="squareButton" title="Copy" data-action="rb-copy" onClick={copy} style={{ position: "absolute", top: 4, right: 4, width: 26, height: 26, color: copied ? "var(--accent)" : undefined }}>
                    <Svg svg={copySvg} />
                </div>
            </div>
            <div className="formRow">
                <div className={"squareButton" + (ok ? "" : " disabled")} title="Create" data-action="create" onClick={create}>
                    <Svg svg={plusSvg} size={13} />
                </div>
            </div>
        </>
    );
}

function folderInput(value: string, set: (v: string) => void) {
    return (
        <input className={"textInput" + (FOLDER.test(value) ? "" : " invalid")} value={value} spellCheck={false} data-field="rb-folder"
            onChange={e => set(e.target.value.toLowerCase().replace(/\\/g, "/"))} style={{ width: 260 }} />
    );
}

type Spec = { files: NewTextureSpec[], code: string, ok: boolean };

type SimpleOpts = Common & { folder: string, faces: "all" | "sides", shapes: string[], random: boolean, prop: string, tag: string | null };

function simpleSpec(o: SimpleOpts): Spec {
    const base = o.folder + "/" + o.id;
    const files: NewTextureSpec[] = !o.id ? [] : o.faces === "all"
        ? [{ path: base, w: 16, h: 16 }]
        : ["side", "top", "bottom"].map(s => ({ path: `${base}_${s}`, w: 16, h: 16 }));
    const lines = head("simpleBlock", o);
    lines.push(o.faces === "all" ? `${INDENT}.texture(${java(base)})` : `${INDENT}.textures(${files.map(f => java(f.path)).join(", ")})`);
    lines.push(`${INDENT}.cubeProperties(${props(o.prop)})`);
    for (const [, s] of SHAPES) if (o.shapes.includes(s)) lines.push(`${INDENT}.blockShape(SimpleBlockBuilder.BlockModels.${s}, ${props(o.prop)})`);
    if (o.random) lines.push(`${INDENT}.randomRotate()`);
    return { files, code: tail(lines, o, o.tag), ok: ID.test(o.id) && FOLDER.test(o.folder) };
}

type ContinuousOpts = Common & { folder: string, size: number, variants: number, prop: string, tag: string | null };

function continuousSpec(o: ContinuousOpts): Spec {
    const base = o.folder + "/" + o.id, t = o.size;
    const files: NewTextureSpec[] = !o.id ? [] : [
        { path: base, w: 16, h: 16 },
        { path: base + "_border", w: 16 - 2 * t, h: t },
        { path: base + "_corner", w: t, h: t },
        { path: base + "_outer_corner", w: t, h: t },
        { path: base + "_flat_corner", w: t, h: t },
        ...Array.from({ length: o.variants }, (_, i) => ({ path: `${base}_${i + 1}`, w: 16, h: 16 }))
    ];
    const lines = head("continuousCube", o, [java(base), String(t)]);
    lines.push(`${INDENT}.properties(${props(o.prop)})`);
    for (let i = 1; i <= o.variants; i++) lines.push(`${INDENT}.baseTextureVariant(${java(`${base}_${i}`)})`);
    return { files, code: tail(lines, o, o.tag), ok: ID.test(o.id) && FOLDER.test(o.folder) };
}

type FlatOpts = Common & { folder: string, mode: "sheet" | "lines", w: number, h: number, count: number, family: string, level: number, oriented: boolean, noMask: boolean, emissive: boolean, item: boolean };

function flatSpec(o: FlatOpts): Spec {
    const sw = o.mode === "lines" ? 4 : o.w, sh = o.mode === "lines" ? 4 : o.h;
    const sheets = !o.id ? [] : Array.from({ length: o.count }, (_, i) => ({ path: `${o.folder}/${o.id}_${i}`, w: sw * 16, h: sh * 16 }));
    const itemPath = "item/" + (o.folder.startsWith("block/") ? o.folder.slice(6) : "flat") + "/" + o.id;
    const files: NewTextureSpec[] = [...sheets, ...(o.item && o.id ? [{ path: itemPath, w: 16, h: 16 }] : [])];
    const lines = head("flatBlock", o);
    if (o.family) lines.push(`${INDENT}.family(${java(o.family)}, ${o.level})`);
    if (o.mode === "lines") lines.push(`${INDENT}.lines(${sheets.map(s => java(s.path)).join(", ")})`);
    else sheets.forEach((s, i) => lines.push(i === 0 ? `${INDENT}.sheet(${java(s.path)}, ${o.w}, ${o.h})` : `${INDENT}.sheet(${java(s.path)})`));
    if (o.oriented) lines.push(`${INDENT}.oriented()`);
    if (o.noMask && o.mode === "sheet") lines.push(`${INDENT}.noEdgeMask()`);
    if (o.emissive) lines.push(`${INDENT}.emissive()`);
    if (o.item) lines.push(`${INDENT}.itemTexture(${java(itemPath)})`);
    return { files, code: tail(lines, o, null), ok: ID.test(o.id) && FOLDER.test(o.folder) };
}

function SimpleForm(p: NewItemProps) {
    const [c, set] = useCommon();
    const [folder, setFolder] = useState("block");
    const [faces, setFaces] = useState<"all" | "sides">("all");
    const [shapes, setShapes] = useState<string[]>([]);
    const [random, setRandom] = useState(false);
    const [prop, setProp] = useState("STONE");
    const [tag, setTag] = useState<string | null>("MINEABLE_WITH_PICKAXE");
    const spec = simpleSpec({ ...c, folder, faces, shapes, random, prop, tag });
    return (
        <div data-rb-form="simple">
            <CommonRows c={c} set={set} />
            <Row label="Folder">{folderInput(folder, setFolder)}</Row>
            <Row label="Faces"><Choice value={faces} options={[["All", "all"], ["Side / Top / Bottom", "sides"]]} onChange={setFaces} data="faces" /></Row>
            <Row label="Shapes">
                <div className="choice" data-rb-choice="shapes">
                    {SHAPES.map(([label, s]) => (
                        <div key={s} className={"choiceItem" + (shapes.includes(s) ? " chosen" : "")} data-value={s}
                            onClick={() => setShapes(v => v.includes(s) ? v.filter(x => x !== s) : [...v, s])}>{label}</div>
                    ))}
                </div>
                <Toggle on={random} label="Random Rotate" onChange={setRandom} data="random" />
            </Row>
            <Row label="Like"><Choice value={prop} options={PROPERTIES.map(x => [titleOf(x.toLowerCase()), x] as [string, string])} onChange={setProp} data="props" /></Row>
            <Row label="Tool"><Choice value={tag} options={TAGS} onChange={setTag} data="tag" /></Row>
            <Output p={p} {...spec} />
        </div>
    );
}

function ContinuousForm(p: NewItemProps) {
    const [c, set] = useCommon();
    const [folder, setFolder] = useState("block");
    const [size, setSize] = useState(4);
    const [variants, setVariants] = useState(0);
    const [prop, setProp] = useState("STONE");
    const [tag, setTag] = useState<string | null>("MINEABLE_WITH_PICKAXE");
    const spec = continuousSpec({ ...c, folder, size, variants, prop, tag });
    return (
        <div data-rb-form="continuous">
            <CommonRows c={c} set={set} />
            <Row label="Folder">{folderInput(folder, setFolder)}</Row>
            <Row label="Border"><Choice value={size} options={[2, 3, 4, 5, 6].map(n => [n + "px", n] as [string, number])} onChange={setSize} data="size" /></Row>
            <Row label="Variants"><Choice value={variants} options={[0, 1, 2, 3, 4].map(n => [String(n), n] as [string, number])} onChange={setVariants} data="variants" /></Row>
            <Row label="Like"><Choice value={prop} options={PROPERTIES.map(x => [titleOf(x.toLowerCase()), x] as [string, string])} onChange={setProp} data="props" /></Row>
            <Row label="Tool"><Choice value={tag} options={TAGS} onChange={setTag} data="tag" /></Row>
            <Output p={p} {...spec} />
        </div>
    );
}

function FlatForm(p: NewItemProps) {
    const [c, set] = useCommon();
    const [folder, setFolder] = useState("block/flat");
    const [mode, setMode] = useState<"sheet" | "lines">("sheet");
    const [w, setW] = useState(4);
    const [h, setH] = useState(4);
    const [count, setCount] = useState(2);
    const [family, setFamily] = useState("");
    const [level, setLevel] = useState(1);
    const [oriented, setOriented] = useState(false);
    const [noMask, setNoMask] = useState(false);
    const [emissive, setEmissive] = useState(false);
    const [item, setItem] = useState(true);
    const spec = flatSpec({ ...c, folder, mode, w, h, count, family, level, oriented, noMask, emissive, item });
    const sizes = [1, 2, 3, 4].map(n => [String(n), n] as [string, number]);
    return (
        <div data-rb-form="flat">
            <CommonRows c={c} set={set} />
            <Row label="Folder">{folderInput(folder, setFolder)}</Row>
            <Row label="Mode"><Choice value={mode} options={[["Sheet", "sheet"], ["Lines", "lines"]]} onChange={setMode} data="mode" /></Row>
            {mode === "sheet" && (
                <Row label="Blocks">
                    <Choice value={w} options={sizes} onChange={setW} data="w" />
                    <span className="dim">×</span>
                    <Choice value={h} options={sizes} onChange={setH} data="h" />
                </Row>
            )}
            <Row label={mode === "lines" ? "Phases" : "Sheets"}><Choice value={count} options={sizes} onChange={setCount} data="count" /></Row>
            <Row label="Family">
                <input className="textInput" value={family} placeholder="family" spellCheck={false} data-field="rb-family"
                    onChange={e => setFamily(e.target.value.toLowerCase().replace(/[^a-z0-9_:]/g, ""))} style={{ width: 140 }} />
                {family && <Choice value={level} options={[1, 2, 3].map(n => [String(n), n] as [string, number])} onChange={setLevel} data="level" />}
            </Row>
            <Row label="Options">
                <Toggle on={oriented} label="Oriented" onChange={setOriented} data="oriented" />
                {mode === "sheet" && <Toggle on={noMask} label="Sharp Edges" onChange={setNoMask} data="nomask" />}
                <Toggle on={emissive} label="Emissive" onChange={setEmissive} data="emissive" />
                <Toggle on={item} label="Item Icon" onChange={setItem} data="item" />
            </Row>
            <Output p={p} {...spec} />
        </div>
    );
}

const pick = <T,>(v: unknown, options: readonly T[], fallback: T) => options.includes(v as T) ? v as T : fallback;
const int = (v: unknown, min: number, max: number, fallback: number) => {
    const n = Math.round(Number(v));
    return v === undefined || v === null || !Number.isFinite(n) ? fallback : Math.max(min, Math.min(max, n));
};
const text = (v: unknown) => typeof v === "string" ? v.trim() : "";

function specFromArgs(a: Record<string, any>): Spec {
    const c: Common = {
        id: text(a.id).toLowerCase().replace(/[\s-]+/g, "_"),
        en: text(a.en),
        ja: text(a.ja),
        group: text(a.group).toLowerCase().replace(/[^a-z0-9_]/g, "")
    };
    const prop = pick(String(a.like ?? "").toUpperCase(), PROPERTIES, "STONE");
    const tag = a.tool === "none" ? null : pick(`MINEABLE_WITH_${String(a.tool ?? "pickaxe").toUpperCase()}`, TAGS.map(([, t]) => t).filter(Boolean), "MINEABLE_WITH_PICKAXE");
    const kind = pick(a.kind, ["simple", "continuous", "flat"] as const, "simple");
    if (kind === "continuous") return continuousSpec({ ...c, folder: text(a.folder) || "block", size: int(a.border, 2, 6, 4), variants: int(a.variants, 0, 8, 0), prop, tag });
    if (kind === "flat") return flatSpec({
        ...c, folder: text(a.folder) || "block/flat", mode: pick(a.mode, ["sheet", "lines"] as const, "sheet"),
        w: int(a.blocks_w, 1, 4, 4), h: int(a.blocks_h, 1, 4, 4), count: int(a.count, 1, 4, 2),
        family: text(a.family).toLowerCase().replace(/[^a-z0-9_:]/g, ""), level: int(a.level, 1, 3, 1),
        oriented: !!a.oriented, noMask: !!a.sharp_edges, emissive: !!a.emissive, item: a.item_icon !== false
    });
    const shapes = (Array.isArray(a.shapes) ? a.shapes : []).map((s: unknown) => String(s).toUpperCase().replace(/[\s-]+/g, "_")).filter((s: string) => SHAPES.some(([, x]) => x === s));
    return simpleSpec({ ...c, folder: text(a.folder) || "block", faces: a.faces === "sides" ? "sides" : "all", shapes, random: !!a.random_rotate, prop, tag });
}

const ruinTool = {
    id: "ruin_block",
    name: "ruin_block",
    description: "Ruin Blocks API: build the Java registration code for a block (registry.simpleBlock / continuousCube / flatBlock), list the textures it needs with exact paths and sizes, and optionally create the missing ones as empty textures. Paste the code into the mod's registry, then run ./gradlew :mod:runData.",
    projectTypes: [MOD_TYPE],
    properties: {
        kind: { type: "string", enum: ["simple", "continuous", "flat"], description: "simple = cube (+ stairs/slab/... shapes), continuous = connected cube with border and corner textures, flat = flat sheet or line pattern block." },
        id: { type: "string", description: "Block id, lowercase a-z 0-9 _." },
        en: { type: "string", description: "English name, default from the id." },
        ja: { type: "string", description: "Japanese name." },
        group: { type: "string", description: "Creative tab group." },
        folder: { type: "string", description: "Texture folder, default block (flat: block/flat)." },
        like: { type: "string", enum: PROPERTIES.map(p => p.toLowerCase()), description: "Copy block properties from this vanilla block, default stone." },
        tool: { type: "string", enum: ["pickaxe", "axe", "shovel", "none"], description: "Mineable tag, default pickaxe." },
        faces: { type: "string", enum: ["all", "sides"], description: "simple: one texture, or side/top/bottom." },
        shapes: { type: "array", items: { type: "string", enum: SHAPES.map(([, s]) => s.toLowerCase()) }, description: "simple: extra shapes." },
        random_rotate: { type: "boolean", description: "simple: random texture rotation per block." },
        border: { type: "number", description: "continuous: border thickness t in pixels, 2-6, default 4." },
        variants: { type: "number", description: "continuous: extra base texture variants, 0-8." },
        mode: { type: "string", enum: ["sheet", "lines"], description: "flat: sheet, or line pattern (64x64 phases)." },
        blocks_w: { type: "number", description: "flat sheet: width in blocks 1-4." },
        blocks_h: { type: "number", description: "flat sheet: height in blocks 1-4." },
        count: { type: "number", description: "flat: number of sheets or phases 1-4, default 2." },
        family: { type: "string", description: "flat: family id." },
        level: { type: "number", description: "flat: family level 1-3." },
        oriented: { type: "boolean", description: "flat: oriented." },
        sharp_edges: { type: "boolean", description: "flat sheet: noEdgeMask." },
        emissive: { type: "boolean", description: "flat: emissive." },
        item_icon: { type: "boolean", description: "flat: separate 16x16 item texture, default true." },
        create: { type: "boolean", description: "Create the missing textures (empty, right size). Default false." }
    },
    required: ["kind", "id"],
    run: (ctx: WorkspaceContext<unknown>, a: Record<string, any>) => {
        const spec = specFromArgs(a);
        if (!spec.ok) throw new Error("Use lowercase a-z, 0-9 and _ in the id, and a valid folder.");
        const services = ctx.services;
        const have = new Set(services?.textures?.() ?? []);
        let made: string[] = [];
        if (a.create) {
            if (!services?.createTextures) throw new Error("This project cannot create textures.");
            made = services.createTextures(spec.files.filter(f => !have.has(f.path)));
        }
        const ns = services?.namespace ? services.namespace + ":" : "";
        const list = spec.files.map(f => `${ns}${f.path} ${f.w}x${f.h} ${made.includes(f.path) ? "created" : have.has(f.path) ? "exists" : "missing"}`);
        return `Textures:\n${list.join("\n")}\n\nCode:\n${spec.code}`;
    }
};

export default definePlugin({
    registerEvents(bus, pluginApi) {
        api = pluginApi;
        bus.on("addNewItems", ({ context }) => {
            context.register({ id: "simple", title: "Ruin Block", icon: cubeSvg, projectTypes: [MOD_TYPE], Form: SimpleForm });
            context.register({ id: "continuous", title: "Ruin Continuous", icon: continuousSvg, projectTypes: [MOD_TYPE], Form: ContinuousForm });
            context.register({ id: "flat", title: "Ruin Flat", icon: flatSvg, projectTypes: [MOD_TYPE], Form: FlatForm });
        });
        bus.on("addAiTools", ({ context }) => {
            context.register(ruinTool);
        });
    }
});
