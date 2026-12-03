import type { Command, OptionValue, ProjectType, WorkspaceContext } from "vmrm-sdk";
import imageSvg from "@fortawesome/fontawesome-free/svgs/solid/image.svg";
import imagesSvg from "@fortawesome/fontawesome-free/svgs/solid/images.svg";
import { DEFAULT_ANIM, newLayer, normalize, syncFrame, texturePng, uid, type Texture } from "./layers";
import { decodePng, buildTexture } from "./textureImport";
import { openNewTexture, textureProject, type PackData } from "./pack";
import { svgs } from "./icons";
import { api } from "./runtime";

const themed = (svg: string) => svg.replace(/fill="currentColor"/g, `style="fill: var(--stressText)"`);
const SIZE = "1024|[1-9][0-9]{0,2}";
const NAME = /[^a-z0-9_.-]+/g;

function blank(path: string, w: number, h: number): Texture {
    const layer = newLayer(w, h, "Layer 1");
    return { id: crypto.randomUUID(), path, w, h, layers: [layer], active: layer.id, frames: [{ id: uid(), layers: [layer], active: layer.id }], frame: 0, anim: { ...DEFAULT_ANIM }, animated: false };
}

function emptyData(kind: string, textures: Texture[]): PackData {
    return { kind, version: "1.20.1", format: 15, description: "", namespace: kind, icon: null, textures };
}

function fileBase(path: string) {
    return (path.split(/[\\/]/).pop() ?? "image").replace(/\.png$/i, "").toLowerCase().replace(NAME, "_").replace(/^_+|_+$/g, "") || "image";
}

async function readPng(path: string, name: string) {
    const bytes = await api().files.readPicked(path);
    if (!bytes) throw new Error("The PNG could not be read.");
    return buildTexture("1.20.1", name, await decodePng(bytes), null);
}

function fail(e: unknown) {
    api().notify(e instanceof Error ? e.message : String(e), "error");
}

function current(ctx: WorkspaceContext<PackData>) {
    return ctx.data.textures.find(t => t.id === ctx.activeDoc) ?? (ctx.data.kind === "image" ? ctx.data.textures[0] : undefined);
}

async function exportPng(ctx: WorkspaceContext<PackData>) {
    const t = current(ctx);
    if (!t) return;
    const path = await api().files.saveFile({
        defaultName: (ctx.data.kind === "image" ? ctx.project.name.replace(/[\\/:*?"<>|]+/g, "_").trim() || "image" : t.path.split("/").pop()) + ".png",
        filters: [{ name: "PNG", extensions: ["png"] }],
        data: await texturePng(syncFrame(normalize(t)), [0])
    });
    if (path) api().notify("✓ " + path);
}

async function exportAll(ctx: WorkspaceContext<PackData>) {
    const folder = await api().files.pickFolder();
    if (!folder) return;
    const files = await Promise.all(ctx.data.textures.map(async t => ({ path: t.path + ".png", data: await texturePng(syncFrame(normalize(t)), [0]) })));
    const r = await api().files.writeFiles(folder, files);
    api().notify(`${r.written} files → ${folder}`);
}

async function importPng(ctx: WorkspaceContext<PackData>) {
    const path = await api().files.pickFile({ filters: [{ name: "PNG", extensions: ["png"] }] });
    if (!path) return;
    const taken = new Set(ctx.data.textures.map(t => t.path));
    let name = fileBase(path);
    for (let n = 2; taken.has(name); n++) name = fileBase(path) + "_" + n;
    const t = await readPng(path, name);
    ctx.setData(d => ({ ...d, textures: [...d.textures, t] }));
    ctx.open(t.id);
}

async function replacePng(ctx: WorkspaceContext<PackData>) {
    const old = ctx.data.textures[0];
    const path = await api().files.pickFile({ filters: [{ name: "PNG", extensions: ["png"] }] });
    if (!path) return;
    const t = await readPng(path, old?.path ?? "image");
    if (old) ctx.close(old.id);
    ctx.setData(d => ({ ...d, textures: [t] }));
    ctx.open(t.id);
}

const run = (f: (ctx: WorkspaceContext<PackData>) => Promise<void>) => (ctx: WorkspaceContext<PackData>) => { f(ctx).catch(fail); };

const imageCommands: Command<PackData>[] = [
    { id: "image-replace", icon: svgs.fileImport, title: "Open PNG", menu: "File", run: run(replacePng) },
    { id: "image-export", icon: svgs.fileExport, title: "Export PNG", menu: "File", run: run(exportPng) }
];

const artCommands: Command<PackData>[] = [
    { id: "new", icon: svgs.plus, title: "New", menu: "File", run: openNewTexture },
    { id: "art-import", icon: svgs.fileImport, title: "Import PNG", menu: "File", run: run(importPng) },
    { id: "art-export", icon: svgs.fileExport, title: "Export PNG", menu: "File", enabled: ctx => !!current(ctx), run: run(exportPng) },
    { id: "art-export-all", title: "Export All to Folder", menu: "File", enabled: ctx => ctx.data.textures.length > 0, run: run(exportAll) }
];

export function singleImage(): ProjectType<PackData> {
    return textureProject({
        id: "single-image",
        group: "Image",
        name: "Single Image",
        description: "*.png",
        icon: themed(imageSvg),
        noExplorer: true,
        noPath: true,
        hidePanels: ["vanilla"],
        kind: "image",
        root: "image",
        options: [
            { id: "source", label: "Source", choices: ["New", "PNG"], default: "New" },
            { id: "w", label: "Width", default: "64", pattern: SIZE, required: true, when: v => v.source !== "PNG" },
            { id: "h", label: "Height", default: "64", pattern: SIZE, required: true, when: v => v.source !== "PNG" },
            { id: "file", label: "PNG", kind: "file", extensions: ["png"], default: "", required: true, when: v => v.source === "PNG" }
        ],
        create: async (o: Record<string, OptionValue>) => emptyData("image", [o.source === "PNG" ? await readPng(String(o.file), "image") : blank("image", Number(o.w), Number(o.h))]),
        initialDocs: data => data.textures.length ? [data.textures[0].id] : [],
        thumbnailTexture: data => data.textures[0],
        commands: imageCommands
    });
}

export function artCollection(): ProjectType<PackData> {
    return textureProject({
        id: "art-collection",
        group: "Image",
        name: "Art Collection",
        description: "*.png",
        icon: themed(imagesSvg),
        hidePanels: ["vanilla"],
        kind: "art",
        root: "images",
        create: () => emptyData("art", []),
        initialDocs: data => data.textures.length ? [data.textures[0].id] : ["new"],
        thumbnailTexture: data => data.textures[0],
        commands: artCommands
    });
}
