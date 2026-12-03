import { getAllWebviewWindows, WebviewWindow } from "@tauri-apps/api/webviewWindow";
import { getCurrentWindow } from "@tauri-apps/api/window";
import { emit, listen } from "@tauri-apps/api/event";

export const EVENTS = {
    projectsChanged: "vmrm:projects-changed",
    projectDeleted: "vmrm:project-deleted",
    settingsChanged: "vmrm:settings-changed",
    panelClosed: "vmrm:panel-closed",
    keyForward: "vmrm:key-forward",
    appExit: "vmrm:app-exit"
} as const;

const START = "main";
let exiting = false;

export function isExiting() {
    return exiting;
}

export function markExiting() {
    exiting = true;
}

export async function exitApp() {
    exiting = true;
    await emit(EVENTS.appExit, {});
}

async function projectWindows(except?: string) {
    return (await getAllWebviewWindows()).filter(w => w.label.startsWith("project-") && w.label !== except);
}

export async function showStartWindow(except?: string) {
    if (exiting || (await projectWindows(except)).length) return;
    const start = await WebviewWindow.getByLabel(START);
    if (!start) return;
    await start.show();
    await start.unminimize();
    await start.setFocus();
}

export async function hideStartWindow() {
    const me = getCurrentWindow();
    if (me.label === START) await me.hide();
}

export async function closeStartWhenDone() {
    for (let i = 0; i < 100; i++) {
        if (!(await projectWindows()).length) break;
        await new Promise(r => setTimeout(r, 100));
    }
    await getCurrentWindow().destroy();
}

export function windowLabel(projectId: string) {
    return "project-" + projectId;
}

export function parseLocation() {
    const params = new URLSearchParams(location.hash.slice(1));
    const project = params.get("project");
    return {
        project: project && /^[A-Za-z0-9-]+$/.test(project) ? project : null,
        panel: params.get("panel")
    };
}

export function panelLabel(projectId: string, panelId: string) {
    return "panel-" + projectId + "-" + panelId.replace(/[^A-Za-z0-9_-]/g, "_");
}

export async function openPanelWindow(projectId: string, panelId: string, title: string, size?: { width: number, height: number }) {
    const label = panelLabel(projectId, panelId);
    const existing = await WebviewWindow.getByLabel(label);
    if (existing) {
        await existing.setFocus();
        return;
    }
    const win = new WebviewWindow(label, {
        url: "index.html#project=" + projectId + "&panel=" + encodeURIComponent(panelId),
        title,
        width: size?.width ?? 260,
        height: size?.height ?? 460,
        minWidth: 120,
        minHeight: 160,
        decorations: false,
        resizable: true,
        alwaysOnTop: true
    });
    await new Promise<void>((resolve, reject) => {
        win.once("tauri://created", () => resolve());
        win.once("tauri://error", e => reject(new Error(String(e.payload))));
    });
}

export async function destroyPanelWindow(projectId: string, panelId: string) {
    const existing = await WebviewWindow.getByLabel(panelLabel(projectId, panelId));
    if (existing) await existing.destroy();
}

export async function openProjectWindow(project: { id: string, name: string }) {
    const label = windowLabel(project.id);
    const existing = await WebviewWindow.getByLabel(label);
    if (existing) {
        await existing.unminimize();
        await existing.setFocus();
        return;
    }
    const win = new WebviewWindow(label, {
        url: "index.html#project=" + project.id,
        title: project.name + " - VMRM",
        width: 1200,
        height: 800,
        minWidth: 800,
        minHeight: 600,
        decorations: false,
        resizable: true
    });
    await new Promise<void>((resolve, reject) => {
        win.once("tauri://created", () => resolve());
        win.once("tauri://error", e => reject(new Error(String(e.payload))));
    });
    await hideStartWindow();
}

export async function closeProjectWindow(projectId: string) {
    const existing = await WebviewWindow.getByLabel(windowLabel(projectId));
    if (!existing) return;
    await emit(EVENTS.projectDeleted, { id: projectId });
    for (let i = 0; i < 20; i++) {
        await new Promise(r => setTimeout(r, 100));
        if (!(await WebviewWindow.getByLabel(windowLabel(projectId)))) return;
    }
}

export function notifyProjectsChanged(id: string) {
    emit(EVENTS.projectsChanged, { id }).catch(() => { });
}

export function notifySettingsChanged() {
    emit(EVENTS.settingsChanged, {}).catch(() => { });
}

export function onEvent<T>(name: string, handler: (payload: T) => void) {
    return listen<T>(name, e => handler(e.payload));
}
