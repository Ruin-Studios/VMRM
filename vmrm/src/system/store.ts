import { useSyncExternalStore } from "react";

export type Store<T> = {
    get: () => T,
    set: (next: T | ((prev: T) => T)) => void,
    subscribe: (listener: () => void) => () => void
};

export function createStore<T>(initial: T): Store<T> {
    let state = initial;
    const listeners = new Set<() => void>();
    return {
        get: () => state,
        set(next) {
            state = typeof next === "function" ? (next as (prev: T) => T)(state) : next;
            listeners.forEach(l => l());
        },
        subscribe(listener) {
            listeners.add(listener);
            return () => listeners.delete(listener);
        }
    };
}

export function useStore<T>(store: Store<T>) {
    return useSyncExternalStore(store.subscribe, store.get);
}

export function errorText(e: unknown) {
    return e instanceof Error ? e.message : String(e);
}

export type Notice = { text: string, kind: "info" | "error" };

export const notice = createStore<Notice | null>(null);

let noticeTimer: number | undefined;

export function showNotice(message: string, kind: Notice["kind"] = "error") {
    notice.set({ text: message, kind });
    clearTimeout(noticeTimer);
    noticeTimer = window.setTimeout(() => notice.set(null), 6000);
}
