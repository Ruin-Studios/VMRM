import type { PluginApi } from "vmrm-sdk";

type Listener = () => void;

export const runtime = {
    api: null as PluginApi | null
};

export function api() {
    if (!runtime.api) throw new Error("plugin is not active");
    return runtime.api;
}

export type Checker = { a: string, b: string };

let checker: Checker = { a: "#cfcfcf", b: "#ffffff" };
const checkerListeners = new Set<Listener>();

export function readChecker() {
    const style = getComputedStyle(document.documentElement);
    const a = style.getPropertyValue("--subBackground").trim();
    const b = style.getPropertyValue("--subSubBackground").trim();
    if (a && b) checker = { a, b };
    checkerListeners.forEach(l => l());
}

export const checkerStore = {
    get: () => checker,
    subscribe(l: Listener) {
        checkerListeners.add(l);
        return () => { checkerListeners.delete(l); };
    }
};

export type History = { undo: unknown[], redo: unknown[] };

const histories = new Map<string, Map<string, History>>();

export function history(projectId: string, textureId: string) {
    let project = histories.get(projectId);
    if (!project) histories.set(projectId, project = new Map());
    let h = project.get(textureId);
    if (!h) project.set(textureId, h = { undo: [], redo: [] });
    return h;
}

export function clearHistory(projectId: string, textureId: string) {
    histories.get(projectId)?.delete(textureId);
}

export function forgetProject(projectId: string) {
    histories.delete(projectId);
}

let recentColors: Promise<string[]> | null = null;

export function preloadRecentColors() {
    recentColors ??= api().storage.get<string[]>("recentColors", []).then(r => r ?? []);
    return recentColors;
}

export function saveRecentColors(colors: string[]) {
    recentColors = Promise.resolve(colors);
    api().storage.set("recentColors", colors).catch(() => { });
}

const loads = new Map<string, Promise<unknown>>();
const timers = new Map<string, number>();

export function loadStored<T>(key: string, fallback: T, migrate?: () => Promise<T | undefined>): Promise<T> {
    let p = loads.get(key) as Promise<T> | undefined;
    if (!p) {
        p = api().storage.get<T>(key).then(async v => v ?? (migrate ? await migrate() : undefined) ?? fallback).catch(() => fallback);
        loads.set(key, p);
    }
    return p;
}

export function saveStored(key: string, value: unknown) {
    loads.set(key, Promise.resolve(value));
    clearTimeout(timers.get(key));
    timers.set(key, window.setTimeout(() => {
        api().storage.set(key, value).catch(() => { });
    }, 250));
}
