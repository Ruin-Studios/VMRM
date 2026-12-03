import { invoke } from "@tauri-apps/api/core";
import { iconOverride, iconOverrides, iconRegistry, iconsChanged, registerIcons } from "../icons";
import { appDataDir, join } from "@tauri-apps/api/path";
import { exists, mkdir, readTextFile, writeTextFile } from "@tauri-apps/plugin-fs";
import type { AssetSource, BrushDef, BrushMask, EventBus, Events, Manifest, NewItem, PixelTool, PluginAiTool, PluginApi, ProjectType, RegisterContext, Theme, VMRMPlugin } from "vmrm-sdk";
import { actionKeys, eventMode, handleKey, matches, registerKeyActions, subscribeKeys } from "../keys";
import { EVENT_PERMISSIONS, validateManifest } from "vmrm-sdk/shared";
import { createStore, errorText, showNotice } from "../store";
import { packBody, toBytes } from "../binary";
import { settings } from "../settings";
import builtinManifest from "../../../../defaultplugin/dist/manifest.json?raw";
import builtinMain from "../../../../defaultplugin/dist/main.js?raw";
import builtinIcon from "../../../../defaultplugin/dist/vmrm.png";
import builtinPage from "../../../../defaultplugin/dist/page.md?raw";
import "./host";

export type PluginRecord = {
    key: string,
    dir?: string,
    builtin: boolean,
    manifest?: Manifest,
    iconUrl?: string,
    page?: string,
    enabled: boolean,
    errors: string[]
};

export type Owned<T> = T & { key: string, plugin: string };

export const plugins = createStore<PluginRecord[]>([]);
export const themes = createStore<Owned<Theme>[]>([]);
export const projectTypes = createStore<Owned<ProjectType>[]>([]);
export const pixelTools = createStore<Owned<PixelTool>[]>([]);
export const brushes = createStore<Owned<BrushDef>[]>([]);
export const newItems = createStore<Owned<NewItem>[]>([]);
export const pluginAiTools = createStore<Owned<PluginAiTool & { id: string }>[]>([]);
export const assetSources = createStore<Owned<AssetSource>[]>([]);

type Handler = [string, (event: never) => void | Promise<void>];
const handlers: Record<string, Handler[]> = {};
const exported = new Map<string, Map<string, unknown>>();

function addError(key: string, message: string) {
    plugins.set(list => list.map(p => p.key === key ? { ...p, errors: [...p.errors, message] } : p));
}

export async function emit<K extends keyof Events>(name: K, event: Events[K]) {
    for (const [key, callback] of handlers[name] ?? []) {
        try {
            await (callback as (e: Events[K]) => void | Promise<void>)(event);
        } catch (e) {
            addError(key, `${name}: ${errorText(e)}`);
        }
    }
}

async function emitRegistry<K extends "addThemes" | "addProjectTypes" | "addPixelTools" | "addBrushes" | "addNewItems" | "addAiTools" | "addAssets", T extends { id: string }>(
    name: K, check: (item: T) => string | null, add: (item: Owned<T>) => void, taken: Set<string>
) {
    for (const [key, callback] of handlers[name] ?? []) {
        const context: RegisterContext<T> = {
            register(raw) {
                const item = name === "addAiTools" && raw && typeof raw === "object" && !(raw as { id?: unknown }).id ? { ...raw, id: (raw as unknown as { name: string }).name } as T : raw;
                const problem = !item || typeof item.id !== "string" || !item.id ? "id is required" : check(item);
                if (problem) {
                    addError(key, `${name}: ${problem}`);
                    return;
                }
                const full = `${key}:${item.id}`;
                if (taken.has(full)) {
                    addError(key, `${name}: duplicate id "${item.id}"`);
                    return;
                }
                taken.add(full);
                add({ ...item, key: full, plugin: key });
            }
        };
        try {
            await (callback as (e: { context: RegisterContext<T> }) => void | Promise<void>)({ context });
        } catch (e) {
            addError(key, `${name}: ${errorText(e)}`);
        }
    }
}

function checkTheme(t: Theme) {
    if (typeof t.name !== "string") return "theme name is required";
    if (!t.properties || typeof t.properties !== "object") return "theme properties must be an object";
    return null;
}

function checkProjectType(t: ProjectType) {
    if (typeof t.name !== "string") return "project type name is required";
    if (typeof t.create !== "function") return "project type create() is required";
    if (typeof t.explorer !== "function") return "project type explorer() is required";
    if (typeof t.describe !== "function") return "project type describe() is required";
    if (typeof t.Document !== "function" && (typeof t.Document !== "object" || t.Document === null)) return "project type Document is required";
    if (t.commands !== undefined && !Array.isArray(t.commands)) return "project type commands must be an array";
    if (t.panels !== undefined && (!Array.isArray(t.panels) || t.panels.some(p => !p || typeof p.id !== "string" || !["left", "right", "bottom"].includes(p.dock) || !p.Component))) return "project type panels are invalid";
    return null;
}

function checkAiTool(t: PluginAiTool) {
    if (typeof t.name !== "string" || !/^[a-zA-Z0-9_-]{1,64}$/.test(t.name)) return "ai tool name must match [a-zA-Z0-9_-]{1,64}";
    if (typeof t.description !== "string" || !t.description) return "ai tool description is required";
    if (typeof t.run !== "function") return "ai tool run() is required";
    if (t.projectTypes !== undefined && (!Array.isArray(t.projectTypes) || t.projectTypes.some(x => typeof x !== "string"))) return "ai tool projectTypes must be a string array";
    return null;
}

function checkAsset(a: AssetSource) {
    if (typeof a.title !== "string" || !a.title) return "asset source title is required";
    if (typeof a.list !== "function") return "asset source list() is required";
    if (a.remove !== undefined && typeof a.remove !== "function") return "asset source remove must be a function";
    if (a.import !== undefined && typeof a.import !== "function") return "asset source import must be a function";
    return null;
}

function checkNewItem(n: NewItem) {
    if (typeof n.title !== "string" || !n.title) return "new item title is required";
    if (n.icon !== undefined && typeof n.icon !== "string") return "new item icon must be a string";
    if (n.projectTypes !== undefined && (!Array.isArray(n.projectTypes) || n.projectTypes.some(t => typeof t !== "string"))) return "new item projectTypes must be a string array";
    if (typeof n.Form !== "function") return "new item Form is required";
    return null;
}

function checkPixelTool(t: PixelTool) {
    if (typeof t.name !== "string") return "pixel tool name is required";
    if (typeof t.icon !== "string") return "pixel tool icon is required";
    if (typeof t.pixel !== "function") return "pixel tool pixel() is required";
    return null;
}

function badMask(m: BrushMask | undefined) {
    if (m === undefined) return false;
    return !m || !Number.isInteger(m.w) || !Number.isInteger(m.h) || m.w < 1 || m.h < 1 || m.w > 64 || m.h > 64
        || !Array.isArray(m.data) || m.data.length !== m.w * m.h || m.data.some(v => typeof v !== "number");
}

function checkBrush(b: BrushDef) {
    if (typeof b.name !== "string") return "brush name is required";
    if (b.stamp !== undefined && typeof b.stamp !== "function") return "brush stamp must be a function";
    if (b.stamp === undefined && b.shape === undefined) return "brush needs shape or stamp";
    if (b.shape !== undefined && b.shape !== "square" && b.shape !== "circle" && badMask(b.shape)) return "brush shape is invalid";
    if (badMask(b.pattern)) return "brush pattern is invalid";
    return null;
}

function makeFiles(manifest: Manifest): PluginApi["files"] {
    function guard() {
        if (!manifest.permissions.includes("exportFiles")) throw new Error(`files needs permission "exportFiles"`);
    }
    return {
        async saveFile({ defaultName, filters, data }) {
            guard();
            const path = await invoke<string | null>("pick_save_path", { defaultName, filters: filters ?? [] });
            if (path) await invoke("write_file", packBody({ path }, [toBytes(data)]));
            return path;
        },
        async pickFolder() {
            guard();
            return invoke<string | null>("pick_folder");
        },
        async writeFiles(folder, files, options) {
            guard();
            const chunks = files.map(f => toBytes(f.data));
            return invoke<{ written: number, skipped: number }>("write_tree", packBody({
                root: folder,
                files: files.map((f, i) => [f.path, chunks[i].length]),
                overwrite: options?.overwrite ?? true
            }, chunks));
        },
        async removeFiles(folder, paths) {
            guard();
            return invoke<number>("remove_files", { root: folder, paths });
        },
        async reveal(folder, path = "") {
            guard();
            await invoke("reveal_path", { root: folder, path });
        },
        async workFolder(name, reset = false) {
            guard();
            return invoke<string>("work_folder", { name, reset });
        },
        async readText(folder, path) {
            guard();
            return invoke<string | null>("read_text", { root: folder, path });
        },
        async readBytes(folder, path) {
            guard();
            try {
                return new Uint8Array(await invoke<ArrayBuffer>("read_bytes", { root: folder, path }));
            } catch {
                return null;
            }
        },
        async installedPacks() {
            guard();
            return invoke<{ name: string, path: string, kind: "folder" | "zip" }[]>("installed_packs");
        },
        async modRoot(folder) {
            guard();
            return invoke<string>("mod_root", { root: folder });
        },
        async gradleRootProperties(folder) {
            guard();
            return invoke<string | null>("gradle_root_properties", { root: folder });
        },
        async list(folder, path = "") {
            guard();
            return invoke<{ name: string, dir: boolean }[] | null>("list_dir", { root: folder, path });
        },
        async remember(folder) {
            guard();
            await invoke("remember_folder", { root: folder });
        },
        async openText(options) {
            guard();
            return invoke<{ name: string, text: string } | null>("open_text_file", { filters: options?.filters ?? [] });
        },
        async pickFile(options) {
            guard();
            return invoke<string | null>("pick_file", { filters: options?.filters ?? [] });
        },
        async readPicked(path) {
            guard();
            try {
                return new Uint8Array(await invoke<ArrayBuffer>("read_picked", { path }));
            } catch {
                return null;
            }
        }
    };
}

function makeMinecraft(manifest: Manifest): PluginApi["minecraft"] {
    function guard() {
        if (!manifest.permissions.includes("readMinecraft")) throw new Error(`minecraft needs permission "readMinecraft"`);
    }
    return {
        async jars() {
            guard();
            return invoke<{ version: string, path: string, mod: boolean }[]>("minecraft_jars");
        },
        async pickJar() {
            guard();
            return invoke<{ version: string, path: string } | null>("pick_jar");
        },
        async textures(jar) {
            guard();
            return invoke<{ textures: string[], animated: string[] }>("jar_textures", { jar });
        },
        async read(jar, path) {
            guard();
            return new Uint8Array(await invoke<ArrayBuffer>("jar_read", { jar, path }));
        },
        async packIcon(jar) {
            guard();
            const r = await invoke<ArrayBuffer>("jar_pack_icon", { jar });
            return r.byteLength ? new Uint8Array(r) : null;
        },
        async download(version) {
            guard();
            return invoke<{ version: string, path: string, mod: boolean }>("minecraft_download", { version });
        },
        async bedrockSamples(path) {
            guard();
            return invoke<string>("bedrock_get", { path });
        },
        async bedrockFile(tag, path) {
            guard();
            return new Uint8Array(await invoke<ArrayBuffer>("bedrock_raw", { tag, path }));
        },
        async bedrockDevPack(name, reset = false) {
            guard();
            return invoke<string>("bedrock_dev_pack", { name, reset });
        },
        async particles(jar) {
            guard();
            return invoke<Record<string, string[]>>("jar_particles", { jar });
        },
        async meta(jar) {
            guard();
            return invoke<{ version: string | null, atlases: Record<string, string> }>("jar_meta", { jar });
        }
    };
}

function makeModrinth(manifest: Manifest): PluginApi["modrinth"] {
    function guard() {
        if (!manifest.permissions.includes("modrinth")) throw new Error(`modrinth needs permission "modrinth"`);
    }
    return {
        async get<T>(path: string) {
            guard();
            return JSON.parse(await invoke<string>("modrinth_get", { path })) as T;
        },
        async download(file) {
            guard();
            return invoke<{ version: string, path: string, mod: boolean }>("modrinth_download", { file });
        },
        async mods() {
            guard();
            return invoke<{ path: string, project: string, title: string, version: string, file: string }[]>("mod_jars");
        },
        async remove(path) {
            guard();
            await invoke("mod_remove", { path });
        }
    };
}

function makeApi(manifest: Manifest): PluginApi {
    const allowed = manifest.permissions.includes("storage");
    let queue: Promise<unknown> = Promise.resolve();
    async function file() {
        const dir = await join(await appDataDir(), "plugindata");
        await mkdir(dir, { recursive: true });
        return join(dir, manifest.id + ".json");
    }
    async function load() {
        const path = await file();
        if (!(await exists(path))) return {} as Record<string, unknown>;
        try {
            return JSON.parse(await readTextFile(path)) as Record<string, unknown>;
        } catch {
            return {} as Record<string, unknown>;
        }
    }
    function guard() {
        if (!allowed) throw new Error(`storage needs permission "storage"`);
    }
    return {
        manifest: structuredClone(manifest),
        storage: {
            async get<T>(key: string, fallback?: T) {
                guard();
                const data = await load();
                return (key in data ? data[key] : fallback) as T | undefined;
            },
            async set(key, value) {
                guard();
                const job = queue.then(async () => {
                    const data = await load();
                    data[key] = structuredClone(value);
                    await writeTextFile(await file(), JSON.stringify(data));
                });
                queue = job.catch(() => { });
                await job;
            }
        },
        icons: {
            register: icons => registerIcons(manifest.id, icons, manifest.id + "."),
            get: name => { const o = iconOverride(manifest.id + "." + name); return o ? { ...o } : null; },
            subscribe: listener => iconOverrides.subscribe(listener),
            list: () => iconRegistry.get().map(it => ({ ...it, overridden: !!iconOverrides.get()[it.name] })),
            read: async name => {
                const o = iconOverrides.get()[name];
                if (!o) return null;
                return new Uint8Array(await (await fetch(o.url)).arrayBuffer());
            },
            write: async (name, png) => {
                if (!manifest.permissions.includes("customizeUi")) throw new Error(`icons.write needs permission "customizeUi"`);
                await invoke("icon_write", { name, data: Array.from(png) });
                await iconsChanged();
            },
            remove: async name => {
                if (!manifest.permissions.includes("customizeUi")) throw new Error(`icons.remove needs permission "customizeUi"`);
                await invoke("icon_remove", { name });
                await iconsChanged();
            }
        },
        exports: {
            provide: (name, value) => {
                const own = exported.get(manifest.id) ?? new Map<string, unknown>();
                own.set(String(name), value);
                exported.set(manifest.id, own);
            },
            get: <T,>(plugin: string, name: string) => exported.get(plugin)?.get(name) as T | undefined
        },
        keys: {
            register: list => registerKeyActions(manifest.id, Array.isArray(list) ? list : []),
            get: id => [...actionKeys(manifest.id + "." + id)],
            matches: (id, e) => matches(actionKeys(manifest.id + "." + id), e),
            mode: (id, e) => eventMode(manifest.id + "." + id, e),
            handle: (id, run, enabled) => handleKey(manifest.id + "." + id, run, enabled),
            subscribe: listener => subscribeKeys(listener)
        },
        files: makeFiles(manifest),
        minecraft: makeMinecraft(manifest),
        modrinth: makeModrinth(manifest),
        pixelTools: () => pixelTools.get().map(t => ({ ...t })),
        brushes: () => brushes.get().map(b => ({ ...b })),
        newItems: () => newItems.get().map(n => ({ ...n })),
        aiTools: () => pluginAiTools.get().map(t => ({ ...t })),
        notify: (message, kind = "info") => showNotice(String(message), kind === "error" ? "error" : "info"),
        log: (...args) => console.log(`[${manifest.id}]`, ...args)
    };
}

async function activate(record: PluginRecord, code: string) {
    const manifest = record.manifest!;
    const url = URL.createObjectURL(new Blob([code], { type: "text/javascript" }));
    try {
        const mod = await import(/* @vite-ignore */ url);
        const plugin = mod.default as VMRMPlugin | undefined;
        if (!plugin || typeof plugin.registerEvents !== "function") {
            throw new Error("main.js must export default { registerEvents }");
        }
        const bus: EventBus = {
            on(eventName, callback) {
                if (!(eventName in EVENT_PERMISSIONS)) {
                    addError(record.key, `unknown event "${String(eventName)}"`);
                    return;
                }
                const need = EVENT_PERMISSIONS[eventName];
                if (need && !manifest.permissions.includes(need)) {
                    addError(record.key, `"${eventName}" needs permission "${need}"`);
                    return;
                }
                (handlers[eventName] ??= []).push([record.key, callback as Handler[1]]);
            }
        };
        await plugin.registerEvents(bus, makeApi(manifest));
    } catch (e) {
        addError(record.key, errorText(e));
    } finally {
        URL.revokeObjectURL(url);
    }
}

type PluginFiles = {
    dir: string,
    manifest: string | null,
    main: string | null,
    icon: number[] | null,
    page: string | null
};

function iconUrl(bytes: number[] | null, name?: string) {
    if (!bytes || !name) return undefined;
    const ext = name.split(".").pop()?.toLowerCase();
    const type = ext === "svg" ? "image/svg+xml" : ext === "jpg" || ext === "jpeg" ? "image/jpeg" : ext === "webp" ? "image/webp" : "image/png";
    return URL.createObjectURL(new Blob([new Uint8Array(bytes)], { type }));
}

function parseManifest(text: string | null): { manifest?: Manifest, errors: string[] } {
    if (text == null) return { errors: ["manifest.json not found"] };
    let raw: unknown;
    try {
        raw = JSON.parse(text);
    } catch (e) {
        return { errors: ["manifest.json: " + errorText(e)] };
    }
    const errors = validateManifest(raw);
    return errors.length ? { errors } : { manifest: raw as Manifest, errors };
}

export async function loadPlugins() {
    const disabled = new Set(settings.get().disabledPlugins);
    const jobs: [PluginRecord, string | null][] = [];
    const seen = new Set<string>();

    const builtin = parseManifest(builtinManifest);
    const builtinRecord: PluginRecord = {
        key: builtin.manifest?.id ?? "vmrm.default",
        builtin: true,
        manifest: builtin.manifest,
        iconUrl: builtinIcon,
        page: builtinPage,
        enabled: true,
        errors: builtin.errors
    };
    seen.add(builtinRecord.key);
    jobs.push([builtinRecord, builtinMain]);

    let files: PluginFiles[] = [];
    let scanError: string | null = null;
    try {
        files = await invoke<PluginFiles[]>("scan_plugins");
    } catch (e) {
        scanError = errorText(e);
    }

    for (const f of files) {
        const { manifest, errors } = parseManifest(f.manifest);
        let key = manifest?.id ?? "folder:" + f.dir;
        if (manifest && seen.has(manifest.id)) {
            errors.push(`id "${manifest.id}" is already used by another plugin`);
            key = "folder:" + f.dir;
        }
        if (manifest && !errors.length && f.main == null) errors.push(`main file "${manifest.main}" not found`);
        seen.add(key);
        jobs.push([{
            key,
            dir: f.dir,
            builtin: false,
            manifest,
            iconUrl: iconUrl(f.icon, manifest?.icon),
            page: manifest?.page ? f.page ?? undefined : undefined,
            enabled: !disabled.has(key),
            errors
        }, f.main]);
    }

    plugins.set(jobs.map(([r]) => r));
    if (scanError) addError(builtinRecord.key, "plugin folder could not be read: " + scanError);

    for (const [record, code] of jobs) {
        if (record.enabled && record.manifest && !record.errors.length && code != null) {
            await activate(record, code);
        }
    }

    const taken = new Set<string>();
    const themeList: Owned<Theme>[] = [];
    const typeList: Owned<ProjectType>[] = [];
    await emitRegistry<"addThemes", Theme>("addThemes", checkTheme, t => themeList.push(t), taken);
    await emitRegistry<"addProjectTypes", ProjectType>("addProjectTypes", checkProjectType, t => typeList.push(t), taken);
    const toolList: Owned<PixelTool>[] = [];
    await emitRegistry<"addPixelTools", PixelTool>("addPixelTools", checkPixelTool, t => toolList.push(t), taken);
    const brushList: Owned<BrushDef>[] = [];
    await emitRegistry<"addBrushes", BrushDef>("addBrushes", checkBrush, b => brushList.push(b), taken);
    const newList: Owned<NewItem>[] = [];
    await emitRegistry<"addNewItems", NewItem>("addNewItems", checkNewItem, n => newList.push(n), taken);
    const aiList: Owned<PluginAiTool & { id: string }>[] = [];
    await emitRegistry<"addAiTools", PluginAiTool & { id: string }>("addAiTools", checkAiTool, t => aiList.push(t), taken);
    const assetList: Owned<AssetSource>[] = [];
    await emitRegistry<"addAssets", AssetSource>("addAssets", checkAsset, a => assetList.push(a), taken);
    themes.set(themeList);
    projectTypes.set(typeList);
    pixelTools.set(toolList);
    brushes.set(brushList);
    newItems.set(newList);
    pluginAiTools.set(aiList);
    assetSources.set(assetList);
}

export async function installPlugin(path: string) {
    return invoke<string>("install_plugin", { path });
}

export async function removePlugin(dir: string) {
    await invoke("remove_plugin", { dir });
}

export async function openPluginsDir() {
    await invoke("open_plugins_dir");
}
