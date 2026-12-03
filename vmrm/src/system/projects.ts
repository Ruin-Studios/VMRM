import { appDataDir, join } from "@tauri-apps/api/path";
import { invoke } from "@tauri-apps/api/core";
import { exists, mkdir, readTextFile, remove, writeTextFile } from "@tauri-apps/plugin-fs";
import type { OptionValue, ProjectInfo } from "vmrm-sdk";
import { createStore } from "./store";
import { projectTypes } from "./plugin/loader";
import { closeProjectWindow, notifyProjectsChanged } from "./windows";
import { packBody } from "./binary";

export type ProjectFile = ProjectInfo & { data: unknown, thumb?: string };

export type PanelDock = "left" | "right" | "bottom";

export type PanelState = {
    dock: PanelDock | "window",
    order: number,
    prev?: PanelDock,
    collapsed?: boolean,
    hidden?: boolean,
    grow?: number
};

export type Workspace = {
    tabs: string[],
    active: string | null,
    collapsed: string[],
    panels: Record<string, PanelState>,
    sizes: { explorer: number, left: number, right: number, bottom: number }
};

export const DEFAULT_SIZES = { explorer: 240, left: 220, right: 200, bottom: 150 };

function sanitizePanels(raw: unknown): Record<string, PanelState> {
    const out: Record<string, PanelState> = {};
    if (!raw || typeof raw !== "object") return out;
    for (const [id, v] of Object.entries(raw as Record<string, Record<string, unknown>>)) {
        if (!v || typeof v !== "object") continue;
        const docks = ["left", "right", "bottom"];
        const prev = docks.includes(v.prev as string) ? v.prev as PanelDock : undefined;
        let dock = v.dock as PanelState["dock"];
        if (dock === "window") dock = prev ?? "right";
        if (!docks.includes(dock)) continue;
        const grow = typeof v.grow === "number" && v.grow > 0.05 && v.grow < 20 ? v.grow : undefined;
        out[id] = { dock, order: typeof v.order === "number" ? v.order : 0, collapsed: v.collapsed === true, hidden: v.hidden === true, ...(grow ? { grow } : {}) };
    }
    return out;
}

function sanitizeSizes(raw: unknown) {
    const r = (raw && typeof raw === "object" ? raw : {}) as Record<string, unknown>;
    const n = (k: keyof typeof DEFAULT_SIZES) => typeof r[k] === "number" ? r[k] as number : DEFAULT_SIZES[k];
    return { explorer: n("explorer"), left: n("left"), right: n("right"), bottom: n("bottom") };
}

export type ProjectEntry = ProjectInfo & { thumb?: string, blobs?: number };

export const projects = createStore<ProjectEntry[]>([]);

async function root() {
    const dir = await join(await appDataDir(), "projects");
    await mkdir(dir, { recursive: true });
    return dir;
}

export function projectInfo(p: ProjectInfo): ProjectInfo {
    return { id: p.id, name: p.name, type: p.type, created: p.created, modified: p.modified };
}

function sorted(list: ProjectEntry[]) {
    return [...list].sort((a, b) => b.modified - a.modified);
}

export async function loadProjects() {
    projects.set(sorted(await invoke<ProjectEntry[]>("project_list")));
}

export async function reloadProject(id: string) {
    const h = await invoke<ProjectEntry | null>("project_header", { id });
    projects.set(list => sorted(h ? [h, ...list.filter(p => p.id !== id)] : list.filter(p => p.id !== id)));
}

type BlobRef = { $blob: string, t: "u8" | "u32", n: number, o?: number, l?: number };
type Known = { id: string, t: BlobRef["t"], n: number, o?: number, l?: number };
type Pending = { known: Known, bytes: Uint8Array };

const MIN_BLOB = 64;
const known = new WeakMap<object, Known>();
const packs = new Map<string, string>();

function blobKind(a: unknown[]): BlobRef["t"] | null {
    if (a.length < MIN_BLOB) return null;
    let max = 0;
    for (let i = 0; i < a.length; i++) {
        const v = a[i];
        if (typeof v !== "number" || !Number.isInteger(v) || v < 0 || v > 0xffffffff) return null;
        if (v > max) max = v;
    }
    return max < 256 ? "u8" : "u32";
}

function blobBytes(a: number[], t: BlobRef["t"]) {
    if (t === "u8") return Uint8Array.from(a);
    return new Uint8Array(Uint32Array.from(a).buffer);
}

function encode(value: unknown, out: Map<string, Pending>): unknown {
    if (Array.isArray(value)) {
        let k = known.get(value);
        if (!k) {
            const t = blobKind(value);
            if (t) {
                k = { id: crypto.randomUUID().replace(/-/g, ""), t, n: value.length };
                known.set(value, k);
            }
        }
        if (k) {
            if (k.o === undefined && !out.has(k.id)) out.set(k.id, { known: k, bytes: blobBytes(value as number[], k.t) });
            const ref: BlobRef = { $blob: k.id, t: k.t, n: k.n };
            if (k.o !== undefined) {
                ref.o = k.o;
                ref.l = k.l;
            }
            return ref;
        }
        return value.map(v => encode(v, out));
    }
    if (value && typeof value === "object") {
        const o: Record<string, unknown> = {};
        for (const [key, v] of Object.entries(value)) o[key] = encode(v, out);
        return o;
    }
    return value;
}

function decode(value: unknown, blobs: Map<string, Uint8Array>, cache: Map<string, number[]>, track: boolean): unknown {
    if (Array.isArray(value)) return value.map(v => decode(v, blobs, cache, track));
    if (value && typeof value === "object") {
        const ref = value as BlobRef;
        if (typeof ref.$blob === "string") {
            const hit = cache.get(ref.$blob);
            if (hit) return hit;
            const bytes = blobs.get(ref.$blob);
            const n = typeof ref.n === "number" ? ref.n : 0;
            let arr: number[];
            if (!bytes) arr = new Array(n).fill(0);
            else if (ref.t === "u8") arr = Array.from(bytes);
            else arr = Array.from(new Uint32Array(bytes.slice().buffer));
            if (bytes && track) {
                const k: Known = { id: ref.$blob, t: ref.t === "u8" ? "u8" : "u32", n: arr.length };
                if (typeof ref.o === "number" && typeof ref.l === "number") {
                    k.o = ref.o;
                    k.l = ref.l;
                }
                known.set(arr, k);
            }
            cache.set(ref.$blob, arr);
            return arr;
        }
        const o: Record<string, unknown> = {};
        for (const [key, v] of Object.entries(value)) o[key] = decode(v, blobs, cache, track);
        return o;
    }
    return value;
}

const decoder = new TextDecoder();

export async function readProject(id: string, gc = false): Promise<ProjectFile | null> {
    let raw: ArrayBuffer;
    try {
        raw = await invoke<ArrayBuffer>("project_load", { id, gc });
    } catch {
        return null;
    }
    const bytes = new Uint8Array(raw);
    const view = new DataView(raw);
    let at = 0;
    const u32 = () => {
        const v = view.getUint32(at, true);
        at += 4;
        return v;
    };
    const jsonLen = u32();
    const json = JSON.parse(decoder.decode(bytes.subarray(at, at + jsonLen)));
    at += jsonLen;
    const blobs = new Map<string, Uint8Array>();
    const count = u32();
    for (let i = 0; i < count; i++) {
        const idLen = u32();
        const blobId = decoder.decode(bytes.subarray(at, at + idLen));
        at += idLen;
        const len = u32();
        blobs.set(blobId, bytes.subarray(at, at + len));
        at += len;
    }
    if (typeof json?.type !== "string") return null;
    const data = decode(json.data, blobs, new Map(), gc);
    if (gc && typeof json.pack === "string") packs.set(id, json.pack);
    return { id, name: json.name, type: json.type, created: json.created, modified: json.modified, thumb: json.thumb, data };
}

let current: ProjectFile | null = null;
let queue: Promise<void> = Promise.resolve();

export async function openProject(id: string, gc = true) {
    current = await readProject(id, gc);
    return current;
}

function thumbFor(p: ProjectFile) {
    try {
        return projectTypes.get().find(t => t.key === p.type)?.thumbnail?.(p.data);
    } catch {
        return undefined;
    }
}

async function write(p: ProjectFile) {
    const out = new Map<string, Pending>();
    const data = encode(p.data, out);
    const ids = [...out.keys()];
    const project = { id: p.id, name: p.name, type: p.type, created: p.created, modified: p.modified, thumb: p.thumb, blobs: 3, data };
    const meta = { id: p.id, project, pack: packs.get(p.id) ?? null, blobs: ids.map(b => [b, out.get(b)!.bytes.length]) };
    const r = await invoke<{ pack: string, offsets: Record<string, [number, number]> }>("project_save", packBody(meta, ids.map(b => out.get(b)!.bytes)));
    packs.set(p.id, r.pack);
    for (const [b, [o, l]] of Object.entries(r.offsets)) {
        const k = out.get(b)?.known;
        if (k) {
            k.o = o;
            k.l = l;
        }
    }
}

function enqueue(p: ProjectFile) {
    const run = queue.then(() => write(p));
    queue = run.catch(() => { });
    return run;
}

export async function createProject(name: string, typeKey: string, options: Record<string, OptionValue>) {
    const type = projectTypes.get().find(t => t.key === typeKey);
    if (!type) throw new Error("project type not found");
    const now = Date.now();
    const p: ProjectFile = {
        id: crypto.randomUUID(),
        name,
        type: typeKey,
        created: now,
        modified: now,
        data: await type.create(options)
    };
    p.thumb = thumbFor(p);
    await mkdir(await join(await root(), p.id), { recursive: true });
    await enqueue(p);
    projects.set(list => sorted([{ ...projectInfo(p), thumb: p.thumb }, ...list]));
    return p;
}

export async function saveProject(id: string, patch: Partial<Pick<ProjectFile, "name" | "data">>) {
    if (!current || current.id !== id) return;
    const next: ProjectFile = { ...current, ...patch, modified: Date.now() };
    if ("data" in patch) next.thumb = thumbFor(next);
    current = next;
    await enqueue(next);
    notifyProjectsChanged(id);
}

export async function deleteProject(id: string) {
    await closeProjectWindow(id);
    await remove(await join(await root(), id), { recursive: true });
    projects.set(list => list.filter(p => p.id !== id));
}

export async function loadWorkspace(id: string): Promise<Workspace> {
    const empty: Workspace = { tabs: [], active: null, collapsed: [], panels: {}, sizes: { ...DEFAULT_SIZES } };
    try {
        const file = await join(await root(), id, "workspace.json");
        if (!(await exists(file))) return empty;
        const w = JSON.parse(await readTextFile(file));
        return {
            tabs: Array.isArray(w.tabs) ? w.tabs.filter((x: unknown) => typeof x === "string") : [],
            active: typeof w.active === "string" ? w.active : null,
            collapsed: Array.isArray(w.collapsed) ? w.collapsed.filter((x: unknown) => typeof x === "string") : [],
            panels: sanitizePanels(w.panels),
            sizes: sanitizeSizes(w.sizes)
        };
    } catch {
        return empty;
    }
}

export async function saveWorkspace(id: string, w: Workspace) {
    const dir = await join(await root(), id);
    if (!(await exists(dir))) return;
    await writeTextFile(await join(dir, "workspace.json"), JSON.stringify(w));
}
