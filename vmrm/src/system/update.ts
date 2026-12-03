import { check, type Update } from "@tauri-apps/plugin-updater";
import { relaunch } from "@tauri-apps/plugin-process";
import { createStore, errorText, showNotice } from "./store";

export type PendingUpdate = { version: string, progress: number | null };

export const pendingUpdate = createStore<PendingUpdate | null>(null);

let found: Update | null = null;
let checked = false;

export async function checkForUpdate() {
    if (checked) return;
    checked = true;
    try {
        const u = await check();
        if (!u) return;
        found = u;
        pendingUpdate.set({ version: u.version, progress: null });
    } catch {
        found = null;
    }
}

export async function installUpdate() {
    const u = found;
    if (!u || pendingUpdate.get()?.progress != null) return;
    let total = 0, got = 0;
    pendingUpdate.set({ version: u.version, progress: 0 });
    try {
        await u.downloadAndInstall(e => {
            if (e.event === "Started") total = e.data.contentLength ?? 0;
            else if (e.event === "Progress") {
                got += e.data.chunkLength;
                pendingUpdate.set({ version: u.version, progress: total ? Math.min(1, got / total) : 0 });
            } else pendingUpdate.set({ version: u.version, progress: 1 });
        });
        await relaunch();
    } catch (e) {
        pendingUpdate.set({ version: u.version, progress: null });
        showNotice("Update failed: " + errorText(e));
    }
}
