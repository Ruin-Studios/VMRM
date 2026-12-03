import { api } from "./runtime";
import { animationFormat } from "./anim";
import { textureFolder } from "./versions";

export type Loader = "forge" | "neoforge" | "fabric" | "unknown";

export type ModInfo = {
    folder: string,
    resources: string,
    loader: Loader,
    loaderVersion: string,
    minecraft: string,
    modId: string,
    name: string,
    version: string,
    authors: string,
    description: string,
    license: string,
    group: string,
    pkg: string,
    mainClass: string,
    lang: "java" | "kotlin",
    namespaces: string[],
    manifest: string
};

export const LOADER_NAMES: Record<Loader, string> = { forge: "Forge", neoforge: "NeoForge", fabric: "Fabric", unknown: "Mod" };

export const SUPPORTED = { loader: "forge" as Loader, minecraft: "1.20.1" };

export function modLimits(version: string, loader?: Loader) {
    const out: string[] = [];
    if (!animationFormat(version, textureFolder(version, "block") + "/x")) out.push("Animation");
    if (version !== SUPPORTED.minecraft || (loader && loader !== SUPPORTED.loader)) out.push("Particle Code");
    return out;
}

export function limitNotice(version: string, loader?: Loader) {
    const miss = modLimits(version, loader);
    if (!miss.length) return null;
    return `${LOADER_NAMES[loader ?? "unknown"]} ${version || "?"} is not fully supported (${LOADER_NAMES[SUPPORTED.loader]} ${SUPPORTED.minecraft}). Unavailable: ${miss.join(", ")}.`;
}

type Table = { name: string, values: Record<string, string> };

export function properties(text: string | null) {
    const out: Record<string, string> = {};
    for (const raw of (text ?? "").split(/\r?\n/)) {
        const line = raw.trim();
        if (!line || line.startsWith("#") || line.startsWith("!")) continue;
        const m = line.match(/^([^=:\s]+)\s*[=:]\s*(.*)$/);
        if (m) out[m[1]] = m[2].trim();
    }
    return out;
}

function expand(v: string, props: Record<string, string>) {
    return v.replace(/\$\{([\w.]+)\}/g, (all, k) => props[k] ?? all);
}

export function toml(text: string | null, props: Record<string, string> = {}): Table[] {
    const tables: Table[] = [{ name: "", values: {} }];
    const lines = (text ?? "").split(/\r?\n/);
    for (let i = 0; i < lines.length; i++) {
        const line = lines[i].trim();
        if (!line || line.startsWith("#")) continue;
        const head = line.match(/^\[\[?\s*([^\]]+?)\s*\]\]?/);
        if (head) {
            tables.push({ name: head[1], values: {} });
            continue;
        }
        const kv = line.match(/^([\w.-]+|"[^"]+")\s*=\s*(.*)$/);
        if (!kv) continue;
        const key = kv[1].replace(/^"|"$/g, "");
        let value = kv[2];
        if (value.startsWith('"""') || value.startsWith("'''")) {
            const q = value.slice(0, 3);
            let body = value.slice(3);
            while (!body.includes(q) && i + 1 < lines.length) body += "\n" + lines[++i];
            value = body.slice(0, body.indexOf(q)).trim();
        } else if (value.startsWith('"')) {
            const m = value.match(/^"((?:[^"\\]|\\.)*)"/);
            value = m ? m[1].replace(/\\"/g, '"').replace(/\\n/g, "\n") : value;
        } else if (value.startsWith("'")) {
            const m = value.match(/^'([^']*)'/);
            value = m ? m[1] : value;
        } else {
            value = value.replace(/\s+#.*$/, "").trim();
        }
        tables[tables.length - 1].values[key] = expand(value, props);
    }
    return tables;
}

function lowerBound(range: string) {
    if (range.includes("${")) return "";
    const m = range.match(/[[(]?\s*([0-9][\w.-]*)/);
    return m ? m[1] : range;
}

async function walk(folder: string, root: string, limit: number) {
    const files: string[] = [];
    const queue = [root];
    while (queue.length && files.length < limit) {
        const dir = queue.shift()!;
        const list = await api().files.list(folder, dir).catch(() => null);
        if (!list) continue;
        for (const e of list) {
            const path = dir + "/" + e.name;
            if (e.dir) queue.push(path);
            else if (/\.(java|kt)$/.test(e.name)) files.push(path);
        }
    }
    return files;
}

async function findMain(folder: string, roots: string[], hint: string | null) {
    for (const root of roots) {
        const files = await walk(folder, root, 600);
        const ordered = hint ? [...files.filter(f => f.endsWith("/" + hint.split(".").pop() + ".java") || f.endsWith("/" + hint.split(".").pop() + ".kt")), ...files] : files;
        for (const f of ordered.slice(0, 300)) {
            const text = await api().files.readText(folder, f).catch(() => null);
            if (!text) continue;
            const isMain = hint ? new RegExp(`\\b(class|object)\\s+${hint.split(".").pop()}\\b`).test(text) : /@Mod\s*\(/.test(text);
            if (!isMain) continue;
            const pkg = text.match(/^\s*package\s+([\w.]+)/m)?.[1] ?? "";
            const cls = f.split("/").pop()!.replace(/\.(java|kt)$/, "");
            return { pkg, cls: pkg ? pkg + "." + cls : cls, kotlin: f.endsWith(".kt") };
        }
    }
    return null;
}

export async function scanMod(picked: string): Promise<ModInfo | string> {
    const folder = await api().files.modRoot(picked).catch(() => picked);
    const read = (p: string) => api().files.readText(folder, p).catch(() => null);
    const parent = await api().files.gradleRootProperties(folder).catch(() => null);
    const props = { ...properties(parent), ...properties(await read("gradle.properties")) };
    const build = (await read("build.gradle")) ?? (await read("build.gradle.kts")) ?? "";
    let resources = "src/main/resources/";
    const at = async (p: string) => (await read(resources + p)) ?? ((await read(p)) != null ? (resources = "", await read(p)) : null);
    const forgeToml = await at("META-INF/mods.toml");
    const neoToml = forgeToml == null ? await at("META-INF/neoforge.mods.toml") : null;
    const fabricJson = forgeToml == null && neoToml == null ? await at("fabric.mod.json") : null;
    if (forgeToml == null && neoToml == null && fabricJson == null) return "META-INF/mods.toml was not found.";

    const info: ModInfo = {
        folder, resources, loader: "unknown", loaderVersion: "", minecraft: props.minecraft_version ?? "", modId: props.mod_id ?? "",
        name: props.mod_name ?? "", version: props.mod_version ?? props.version ?? "", authors: props.mod_authors ?? "",
        description: props.mod_description ?? "", license: props.mod_license ?? "", group: props.mod_group_id ?? props.maven_group ?? props.group ?? "",
        pkg: "", mainClass: "", lang: "java", namespaces: [], manifest: ""
    };
    if (!info.group) info.group = build.match(/^\s*group\s*=\s*['"]([^'"$]+)['"]/m)?.[1] ?? "";
    let entry: string | null = null;

    if (forgeToml != null || neoToml != null) {
        info.manifest = resources + (forgeToml != null ? "META-INF/mods.toml" : "META-INF/neoforge.mods.toml");
        const tables = toml(forgeToml ?? neoToml, props);
        const top = tables[0].values;
        const mod = tables.find(t => t.name === "mods")?.values ?? {};
        info.modId = mod.modId || info.modId;
        info.name = mod.displayName || info.name;
        info.version = mod.version && !mod.version.includes("${") ? mod.version : info.version;
        info.authors = mod.authors || info.authors;
        info.description = (mod.description || info.description).trim();
        info.license = top.license || info.license;
        const deps = tables.filter(t => t.name.startsWith("dependencies"));
        const dep = (id: string) => deps.find(t => t.values.modId === id)?.values.versionRange ?? "";
        info.loader = neoToml != null || /net\.neoforged/.test(build) || deps.some(t => t.values.modId === "neoforge") ? "neoforge" : "forge";
        info.loaderVersion = (info.loader === "neoforge" ? props.neo_version : props.forge_version) || lowerBound(dep(info.loader));
        if (!info.minecraft) info.minecraft = lowerBound(dep("minecraft"));
        if (top.modLoader === "kotlinforforge") info.lang = "kotlin";
    } else {
        info.manifest = resources + "fabric.mod.json";
        info.loader = "fabric";
        try {
            const j = JSON.parse(expand(fabricJson!, props));
            info.modId = j.id ?? info.modId;
            info.name = j.name ?? info.name;
            info.version = j.version && !String(j.version).includes("${") ? j.version : info.version;
            info.authors = (j.authors ?? []).map((a: string | { name: string }) => typeof a === "string" ? a : a.name).join(", ") || info.authors;
            info.description = j.description ?? info.description;
            info.license = Array.isArray(j.license) ? j.license.join(", ") : j.license ?? info.license;
            info.minecraft ||= lowerBound(String(j.depends?.minecraft ?? "").replace(/^[~^>=<\s]+/, ""));
            const main = j.entrypoints?.main?.[0];
            entry = typeof main === "string" ? main : main?.value ?? null;
            if (j.depends?.["fabric-language-kotlin"]) info.lang = "kotlin";
        } catch {
            return "fabric.mod.json could not be read.";
        }
        info.loaderVersion = props.loader_version ?? "";
    }

    if (/org\.jetbrains\.kotlin|kotlin\s*\(/.test(build)) info.lang = "kotlin";
    const roots = ["src/main/java", "src/main/kotlin"];
    const main = await findMain(folder, roots, entry && entry.includes(".") ? entry.split("::")[0] : null);
    if (main) {
        info.pkg = main.pkg;
        info.mainClass = main.cls;
        if (main.kotlin) info.lang = "kotlin";
    }
    if (!info.pkg) info.pkg = info.group;
    const assets = await api().files.list(folder, resources + "assets").catch(() => null);
    info.namespaces = (assets ?? []).filter(e => e.dir).map(e => e.name);
    if (info.minecraft.includes("${")) info.minecraft = "";
    if (info.loaderVersion.includes("${")) info.loaderVersion = "";
    if (!info.modId) return "mod_id was not found.";
    return info;
}
