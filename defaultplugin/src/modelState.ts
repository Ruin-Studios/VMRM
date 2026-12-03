import { useSyncExternalStore } from "react";
import type { Geometry } from "./models";

const selections = new Map<string, number[]>();
const listeners = new Set<() => void>();
let version = 0;
const EMPTY: number[] = [];

export const modelSelection = {
    get(id: string) {
        return selections.get(id) ?? EMPTY;
    },
    set(id: string, list: number[]) {
        selections.set(id, list);
        version++;
        listeners.forEach(l => l());
    },
    subscribe(fn: () => void) {
        listeners.add(fn);
        return () => { listeners.delete(fn); };
    }
};

export function useModelSelection(id: string): [number[], (list: number[]) => void] {
    useSyncExternalStore(modelSelection.subscribe, () => version);
    return [modelSelection.get(id), list => modelSelection.set(id, list)];
}

export type ViewCommand = "center" | "front" | "back" | "right" | "left" | "top" | "bottom" | "reset";
const viewListeners = new Set<(cmd: ViewCommand) => void>();

export function emitView(cmd: ViewCommand) {
    viewListeners.forEach(l => l(cmd));
}

export function onView(fn: (cmd: ViewCommand) => void) {
    viewListeners.add(fn);
    return () => { viewListeners.delete(fn); };
}

export function hiddenParts(geo: Geometry, hidden: string[] | undefined) {
    const out = new Uint8Array(geo.parts.length);
    if (!hidden?.length) return out;
    const set = new Set(hidden);
    geo.parts.forEach((_, i) => {
        let k = i, guard = 0;
        while (k >= 0 && guard++ < 64) {
            if (set.has(geo.parts[k].id)) { out[i] = 1; break; }
            k = geo.parts[k].parent;
        }
    });
    return out;
}

export function partFaces(geo: Geometry, part: number) {
    const inside = (i: number) => {
        let k = i, guard = 0;
        while (k >= 0 && guard++ < 64) {
            if (k === part) return true;
            k = geo.parts[k].parent;
        }
        return false;
    };
    return geo.faces.map((f, i) => inside(f.part) ? i : -1).filter(i => i >= 0);
}
