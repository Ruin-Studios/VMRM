import type { Texture } from "./layers";
import { api } from "./runtime";
import { baseName, blankTexture, detectFormat, EmptyModel, parseModel, type ModelEntry } from "./models";
import { templatePixels } from "./UvView";

const PATH = /^[a-z0-9_.-]+(\/[a-z0-9_.-]+)*$/;

export function prepareModel(textures: Texture[], name: string, text: string, template: boolean, create = true) {
    const created: Texture[] = [];
    const format = detectFormat(name, text);
    const geo = parseModel(format, text);
    if (!geo.slots.length) throw new EmptyModel("The model is empty.");
    const base = baseName(name);
    const bind: Record<string, string | null> = {};
    geo.slots.forEach((slot, i) => {
        let path = slot.ref ?? (format === "java" ? `block/${base}_${slot.key.replace(/^#/, "")}` : geo.slots.length > 1 ? `entity/${base}_${slot.key}` : `entity/${base}`);
        path = path.toLowerCase().replace(/[^a-z0-9_./-]+/g, "_");
        const found = textures.find(t => t.path === path) ?? created.find(t => t.path === path);
        if (found) bind[slot.key] = found.id;
        else if (create && PATH.test(path)) {
            const t = blankTexture(path, slot.w, slot.h);
            if (template) {
                const px = templatePixels(geo, i, slot.w, slot.h);
                t.layers = [{ ...t.layers[0], px }];
                t.frames = [{ ...t.frames[0], layers: t.layers }];
            }
            created.push(t);
            bind[slot.key] = t.id;
        } else bind[slot.key] = null;
    });
    const entry: ModelEntry = { id: crypto.randomUUID(), name, format, source: text, bind, slot: geo.slots[0].key };
    return { entry, created };
}

export function sourceKey(text: string) {
    let h = 0x811c9dc5;
    for (let i = 0; i < text.length; i++) h = Math.imul(h ^ text.charCodeAt(i), 0x01000193) >>> 0;
    return h.toString(36) + ":" + text.length;
}

export function modelEdited(m: ModelEntry) {
    return !!m.file && sourceKey(m.source) !== m.synced;
}

async function walk(folder: string, dir: string, out: string[]) {
    const list = await api().files.list(folder, dir);
    for (const e of list ?? []) {
        const p = dir + "/" + e.name;
        if (e.dir) await walk(folder, p, out);
        else out.push(p);
    }
}

function location(ref: string) {
    const m = /^(?:([a-z0-9_.-]+):)?(.+)$/.exec(ref.trim());
    return m ? { ns: m[1] ?? "minecraft", path: m[2] } : null;
}

function materials(text: string) {
    const out = new Map<string, string>();
    let current = "";
    for (const raw of text.split(/\r?\n/)) {
        const line = raw.trim();
        const m = /^(newmtl|map_Kd)\s+(.+)$/.exec(line);
        if (!m) continue;
        if (m[1] === "newmtl") current = m[2].trim();
        else out.set(current, m[2].trim());
    }
    return out;
}

export async function readModModels(namespace: string, textures: Texture[], info: { folder: string, resources: string }) {
    const root = `${info.resources}assets/${namespace}/models`;
    const files: string[] = [];
    await walk(info.folder, root, files);
    const read = (p: string) => api().files.readText(info.folder, p);
    const rel = (f: string) => f.slice(root.length + 1);
    const idOf = (path: string | null) => path ? textures.find(t => t.path === path)?.id ?? null : null;
    const models: ModelEntry[] = [];
    const used = new Set<string>();
    let failed = 0;

    async function objEntry(file: string, name: string, jtex: Record<string, unknown>) {
        const text = await read(file);
        if (text === null) throw new Error("missing " + file);
        const dir = file.slice(0, file.lastIndexOf("/") + 1);
        const lib = /^mtllib\s+(.+)$/m.exec(text)?.[1].trim();
        const mtl = lib ? materials(await read(dir + lib) ?? "") : new Map<string, string>();
        const { entry } = prepareModel(textures, file.split("/").pop()!, text, false, false);
        const resolve = (v: unknown) => {
            let ref = typeof v === "string" ? v : "", guard = 0;
            while (ref.startsWith("#") && guard++ < 16) ref = typeof jtex[ref.slice(1)] === "string" ? jtex[ref.slice(1)] as string : "";
            const loc = ref ? location(ref.replace(/\.png$/i, "")) : null;
            return loc ? loc.path.replace(/^textures\//, "") : null;
        };
        const own = file.startsWith(root + "/") ? rel(file).replace(/\.obj$/i, "") : null;
        for (const key of Object.keys(entry.bind)) {
            entry.bind[key] = idOf(resolve(mtl.get(key))) ?? idOf(resolve(jtex[key])) ?? idOf(own) ?? idOf(resolve(jtex.texture)) ?? idOf(resolve(jtex.particle));
        }
        return { ...entry, name, file, synced: sourceKey(text) };
    }

    for (const f of files.filter(f => /\.json$/i.test(f))) {
        try {
            const text = await read(f);
            if (text === null) throw new Error("missing " + f);
            const j = JSON.parse(text);
            if (typeof j.loader === "string" && /obj/.test(j.loader) && typeof j.model === "string") {
                const loc = location(j.model);
                if (!loc) throw new Error("bad model " + j.model);
                const file = `${info.resources}assets/${loc.ns}/${loc.path}`;
                used.add(file);
                models.push(await objEntry(file, rel(f), typeof j.textures === "object" && j.textures ? j.textures : {}));
            } else {
                const { entry } = prepareModel(textures, rel(f), text, false, false);
                models.push({ ...entry, file: f, synced: sourceKey(text) });
            }
        } catch (e) {
            if (!(e instanceof EmptyModel)) failed++;
        }
    }
    for (const f of files.filter(f => /\.obj$/i.test(f) && !used.has(f))) {
        try {
            models.push(await objEntry(f, rel(f), {}));
        } catch (e) {
            if (!(e instanceof EmptyModel)) failed++;
        }
    }
    return { models, failed };
}
