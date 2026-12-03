import type { MinecraftJar } from "vmrm-sdk";
import { api } from "./runtime";
import { askDialog } from "./dialog";
import { JAVA_VERSIONS, packFormat, versionKey } from "./versions";
import { zip } from "./zip";
import { decodePng } from "./textureImport";
import type { Texture } from "./layers";

type OutFile = { path: string, data: Uint8Array | string };
export type MigrateTarget = { version: string, namespace: string, textures: Texture[] };
export type MigrateResult = { version: string, format: number, textures: Texture[] };
export type MigratePlan = { renames: Map<string, string>, removed: Texture[] };

const PREFIXES: [string, string][] = [["blocks/", "block/"], ["items/", "item/"]];
const NAMES: [string, string][] = [
    ["block/grass_path_top", "block/dirt_path_top"],
    ["block/grass_path_side", "block/dirt_path_side"],
    ["block/grass", "block/short_grass"],
    ["item/fish_cod_raw", "item/cod"],
    ["item/fish_cod_cooked", "item/cooked_cod"],
    ["item/fish_salmon_raw", "item/salmon"],
    ["item/fish_salmon_cooked", "item/cooked_salmon"],
    ["item/fish_clownfish_raw", "item/tropical_fish"],
    ["item/fish_pufferfish_raw", "item/pufferfish"],
    ["block/stone_slab_side", "block/smooth_stone_slab_side"],
    ["block/stone_slab_top", "block/smooth_stone"],
    ["item/cactus_green", "item/green_dye"],
    ["item/dandelion_yellow", "item/yellow_dye"],
    ["item/rose_red", "item/red_dye"],
    ["item/sign", "item/oak_sign"]
];
const BEFORE_FLAT = ["1.12.2", "1.12.1", "1.12", "1.11.2", "1.11.1", "1.11"];
const AFTER_FLAT = ["1.13", "1.13.1", "1.13.2"];
const FLAT = versionKey("1.13");

async function allJars() {
    return (await api().minecraft.jars().catch(() => [] as MinecraftJar[])).filter(j => !j.mod);
}

function pickJar(jars: MinecraftJar[], version: string, accept: string[] | undefined, loose: boolean) {
    const exact = (accept ?? [version]).map(v => jars.find(j => j.version === v)).find(Boolean);
    if (exact || !loose || accept) return exact ?? null;
    return jars.find(j => packFormat(j.version) === packFormat(version)) ?? null;
}

function accepted(version: string) {
    return version === BEFORE_FLAT[0] ? BEFORE_FLAT : version === AFTER_FLAT[0] ? AFTER_FLAT : undefined;
}

function route(from: string, to: string) {
    const a = versionKey(from) < FLAT, b = versionKey(to) < FLAT;
    const mid = a === b ? [] : a ? [BEFORE_FLAT[0], AFTER_FLAT[0]] : [AFTER_FLAT[0], BEFORE_FLAT[0]];
    return [from, ...mid, to].filter((v, i, all) => i === 0 || v !== all[i - 1]);
}

async function resolveJars(versions: string[]): Promise<MinecraftJar[] | null> {
    let jars = await allJars();
    let loose = false;
    const missing = versions.filter(v => !pickJar(jars, v, accepted(v), false));
    if (missing.length) {
        const near = versions.every(v => pickJar(jars, v, accepted(v), true));
        const ok = await askDialog({
            text: `Download Minecraft ${missing.join(", ")} from Mojang? (~30 MB each)`,
            buttons: [{ id: "download", label: "Download", primary: true }, ...(near ? [{ id: "near", label: "Use Installed" }] : [])]
        });
        if (ok?.button === "near") loose = true;
        else if (ok?.button !== "download") return null;
        else for (const v of missing) {
            api().notify(`↓ ${v}`);
            try {
                await api().minecraft.download(v);
            } catch (e) {
                api().notify(`${v}: ${e}`, "error");
                return null;
            }
        }
        jars = await allJars();
    }
    const out = versions.map(v => pickJar(jars, v, accepted(v), loose));
    return out.every(Boolean) ? out as MinecraftJar[] : null;
}

async function pixelHash(jar: string, path: string) {
    const b = await api().minecraft.read(jar, path + ".png").catch(() => null);
    if (!b) return null;
    const img = await decodePng(b).catch(() => null);
    if (!img) return null;
    let h = 2166136261;
    for (const p of img.px) { h ^= p; h = Math.imul(h, 16777619); }
    return `${(h >>> 0).toString(36)}:${img.w}x${img.h}`;
}

function candidates(p: string, back: boolean) {
    const out: string[] = [];
    for (const [a, b] of PREFIXES) {
        const [from, to] = back ? [b, a] : [a, b];
        if (p.startsWith(from)) out.push(to + p.slice(from.length));
    }
    for (const [a, b] of NAMES) {
        const [from, to] = back ? [b, a] : [a, b];
        for (const q of [p, ...out]) if (q === from) out.push(to);
    }
    return out;
}

async function step(paths: Map<string, string>, src: string, dst: string, back: boolean) {
    const [sl, tl] = await Promise.all([api().minecraft.textures(src), api().minecraft.textures(dst)]);
    const S = new Set(sl.textures), T = new Set(tl.textures);
    const taken = new Set(paths.values());
    const missing: string[] = [];
    const gone: string[] = [];
    for (const [id, p] of paths) {
        if (T.has(p)) continue;
        const q = candidates(p, back).find(c => T.has(c) && !taken.has(c));
        if (q) { paths.set(id, q); taken.add(q); continue; }
        if (S.has(p)) missing.push(id);
    }
    if (missing.length) {
        const added = [...T].filter(p => !S.has(p) && !taken.has(p));
        const byHash = new Map<string, string>();
        for (let i = 0; i < added.length; i += 24) {
            const part = await Promise.all(added.slice(i, i + 24).map(async p => [p, await pixelHash(dst, p)] as const));
            for (const [p, h] of part) if (h && !byHash.has(h)) byHash.set(h, p);
        }
        for (const id of missing) {
            const h = await pixelHash(src, paths.get(id)!);
            const q = h ? byHash.get(h) : undefined;
            if (q && !taken.has(q)) { paths.set(id, q); taken.add(q); }
            else { gone.push(id); paths.delete(id); }
        }
    }
    return gone;
}

export async function pickVersion(current: string, options: string[]) {
    const pick = await askDialog({
        text: `${current} →`,
        select: { options, value: current },
        buttons: [{ id: "next", label: "Next", primary: true }]
    });
    const to = pick?.value;
    return to && to !== current ? to : null;
}

export async function applyPlan(d: MigrateTarget, to: string, plan: MigratePlan, projectName: string, output: (t: Texture) => Promise<OutFile[]>): Promise<Texture[] | null> {
    const { renames, removed } = plan;
    const lines = [
        ...d.textures.filter(t => renames.has(t.id)).map(t => `${t.path} → ${renames.get(t.id)}`),
        ...removed.map(t => `- ${t.path}`)
    ];
    const count = d.textures.filter(t => !t.iconOnly).length;
    const share = count ? removed.length / count : 0;
    const confirm = await askDialog({
        text: `${d.version} → ${to} · ${renames.size} renamed · ${removed.length} removed` + (share >= .3 ? ` ⚠ ${Math.round(share * 100)}%` : ""),
        list: lines,
        checks: removed.length ? [{ id: "backup", label: "Backup removed (A)", value: true }, { id: "delete", label: "Delete removed (B)", value: true }] : [],
        buttons: [{ id: "apply", label: "Apply", primary: true }]
    });
    if (!confirm) return null;
    const backup = removed.length > 0 && confirm.checks.backup;
    const drop = removed.length > 0 && confirm.checks.delete;
    if (backup) {
        const files: OutFile[] = [];
        for (const t of removed) files.push(...await output(t));
        const saved = await api().files.saveFile({
            defaultName: `${projectName.replace(/[\\/:*?"<>|]+/g, "_")}_${d.version}_removed.zip`,
            filters: [{ name: "Backup", extensions: ["zip"] }],
            data: zip(files)
        });
        if (!saved) return null;
        api().notify(`${files.length} files → ${saved}`);
    }
    const gone = new Set(drop ? removed.map(t => t.id) : []);
    api().notify(`${d.version} → ${to}`);
    return d.textures.filter(t => !gone.has(t.id)).map(t => renames.has(t.id) ? { ...t, path: renames.get(t.id)! } : t);
}

export async function migratePack(d: MigrateTarget, projectName: string, output: (t: Texture) => Promise<OutFile[]>): Promise<MigrateResult | null> {
    const to = await pickVersion(d.version, JAVA_VERSIONS);
    if (!to) return null;
    const plan: MigratePlan = { renames: new Map(), removed: [] };
    if (d.namespace === "minecraft") {
        const versions = route(d.version, to);
        const jars = await resolveJars(versions);
        if (!jars) return null;
        const paths = new Map(d.textures.filter(t => !t.iconOnly).map(t => [t.id, t.path]));
        const gone = new Set<string>();
        for (let i = 0; i + 1 < jars.length; i++) {
            const back = versionKey(versions[i + 1]) < versionKey(versions[i]);
            for (const id of await step(paths, jars[i].path, jars[i + 1].path, back)) gone.add(id);
        }
        for (const t of d.textures) {
            const p = paths.get(t.id);
            if (p && p !== t.path) plan.renames.set(t.id, p);
        }
        plan.removed = d.textures.filter(t => gone.has(t.id));
    }
    const textures = await applyPlan(d, to, plan, projectName, output);
    return textures ? { version: to, format: packFormat(to), textures } : null;
}
