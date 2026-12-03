import { useSyncExternalStore } from "react";

export type CanvasView = { loop: boolean, cube: boolean, shader: boolean, rotate: boolean, seams: boolean, edges: boolean, check: boolean, seed: number };

let state: CanvasView = { loop: false, cube: false, shader: false, rotate: false, seams: false, edges: false, check: false, seed: 1 };
const listeners = new Set<() => void>();
const fitListeners = new Set<() => void>();

export const canvasView = {
    get: () => state,
    set(patch: Partial<CanvasView>) {
        state = { ...state, ...patch };
        listeners.forEach(f => f());
    },
    subscribe(fn: () => void) {
        listeners.add(fn);
        return () => { listeners.delete(fn); };
    }
};

export function useCanvasView() {
    return useSyncExternalStore(canvasView.subscribe, canvasView.get);
}

export function emitFit() {
    fitListeners.forEach(f => f());
}

export function onFit(fn: () => void) {
    fitListeners.add(fn);
    return () => { fitListeners.delete(fn); };
}

export const SHADE = { up: 1, down: .5, north: .8, south: .8, east: .6, west: .6 };
