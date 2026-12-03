import { useCallback, useSyncExternalStore } from "react";
import { emit, listen } from "@tauri-apps/api/event";
import { getCurrentWindow } from "@tauri-apps/api/window";
import type { Shared } from "vmrm-sdk";

type Bucket = {
    values: Map<string, unknown>,
    listeners: Map<string, Set<() => void>>
};

const EVENT = "vmrm:shared";
const REQUEST = "vmrm:shared-request";
const SNAPSHOT = "vmrm:shared-snapshot";

const label = getCurrentWindow().label;
const buckets = new Map<string, Bucket>();
const apis = new Map<string, Shared>();
let listening = false;

function bucket(project: string) {
    let b = buckets.get(project);
    if (!b) buckets.set(project, b = { values: new Map(), listeners: new Map() });
    return b;
}

function setLocal(project: string, key: string, value: unknown) {
    const b = bucket(project);
    if (Object.is(b.values.get(key), value)) return;
    b.values.set(key, value);
    b.listeners.get(key)?.forEach(l => l());
}

function ensureListening() {
    if (listening) return;
    listening = true;
    listen<{ project: string, key: string, value: unknown, origin: string }>(EVENT, e => {
        if (e.payload.origin !== label) setLocal(e.payload.project, e.payload.key, e.payload.value);
    });
    listen<{ project: string, origin: string }>(REQUEST, e => {
        const b = buckets.get(e.payload.project);
        if (!b || !b.values.size || e.payload.origin === label) return;
        emit(SNAPSHOT, { project: e.payload.project, target: e.payload.origin, values: Object.fromEntries(b.values) });
    });
    listen<{ project: string, target: string, values: Record<string, unknown> }>(SNAPSHOT, e => {
        if (e.payload.target !== label) return;
        const b = bucket(e.payload.project);
        for (const [k, v] of Object.entries(e.payload.values)) if (!b.values.has(k)) setLocal(e.payload.project, k, v);
    });
}

export function sharedFor(project: string): Shared {
    const existing = apis.get(project);
    if (existing) return existing;
    ensureListening();
    const b = bucket(project);

    function set(key: string, value: unknown) {
        setLocal(project, key, value);
        emit(EVENT, { project, key, value, origin: label }).catch(() => { });
    }

    function use<T>(key: string, initial: T): [T, (next: T | ((prev: T) => T)) => void] {
        const subscribe = useCallback((l: () => void) => {
            let set = b.listeners.get(key);
            if (!set) b.listeners.set(key, set = new Set());
            set.add(l);
            return () => { set!.delete(l); };
        }, [key]);
        const value = useSyncExternalStore(subscribe, () => (b.values.has(key) ? b.values.get(key) : initial) as T);
        const update = useCallback((next: T | ((prev: T) => T)) => {
            const prev = (b.values.has(key) ? b.values.get(key) : initial) as T;
            set(key, typeof next === "function" ? (next as (p: T) => T)(prev) : next);
        }, [key]);
        return [value, update];
    }

    const api: Shared = {
        get: <T,>(key: string) => b.values.get(key) as T | undefined,
        set,
        use
    };
    apis.set(project, api);
    emit(REQUEST, { project, origin: label }).catch(() => { });
    return api;
}
