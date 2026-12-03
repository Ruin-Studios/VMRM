import { useEffect, type ComponentType } from "react";
import { getCurrentWindow } from "@tauri-apps/api/window";
import { emit } from "@tauri-apps/api/event";
import type { WorkspaceContext } from "vmrm-sdk";
import "../startwindow/Pages.css";
import "./Workspace.css";
import { projectTypes } from "../system/plugin/loader";
import { projectInfo, type ProjectFile } from "../system/projects";
import { notice, showNotice, useStore } from "../system/store";
import { sharedFor } from "../system/shared";
import { EVENTS, onEvent } from "../system/windows";
import { ErrorBoundary } from "../ui/common";
import { actionKeys, allKeyActions, createHold, eventBinding, matchesBinding, runHandlers, typing } from "../system/keys";

export default function PanelWindow({ project, panelId, TitleBar }: {
    project: ProjectFile | undefined,
    panelId: string,
    TitleBar: ComponentType<{ title: string }>
}) {
    const types = useStore(projectTypes);
    const message = useStore(notice);
    const type = project && types.find(t => t.key === project.type);
    const panel = type?.panels?.find(p => p.id === panelId);
    const shared = project ? sharedFor(project.id) : null;
    const [activeDoc] = shared ? shared.use<string | null>("__activeDoc", null) : [null];

    useEffect(() => {
        if (!project) return;
        const win = getCurrentWindow();
        const offClose = win.onCloseRequested(async () => {
            await emit(EVENTS.panelClosed, { project: project.id, panel: panelId });
        });
        const offDeleted = onEvent<{ id: string }>(EVENTS.projectDeleted, async ({ id }) => {
            if (id === project.id) await win.destroy();
        });
        const hold = createHold();
        let forwarded: string | null = null;
        const offKey = onEvent<{ project: string, binding: string, from: string, code?: string, up?: boolean }>(EVENTS.keyForward, p => {
            if (p.project !== project.id || p.from === win.label) return;
            if (p.up) hold.release(p.code);
            else runHandlers(p.binding, hold, p.code);
        });
        const key = (e: KeyboardEvent) => {
            if (hold.repeating(e)) { e.preventDefault(); return; }
            if (typing(e)) return;
            const binding = eventBinding(e);
            if (!binding) return;
            if (runHandlers(binding, hold, e.code)) { e.preventDefault(); return; }
            if (allKeyActions().some(a => !a.fixed && matchesBinding(actionKeys(a.id), binding))) {
                e.preventDefault();
                forwarded = e.code;
                emit(EVENTS.keyForward, { project: project.id, binding, from: win.label, code: e.code }).catch(() => { });
            }
        };
        const up = (e: KeyboardEvent) => {
            hold.release(e.code);
            if (forwarded !== e.code) return;
            forwarded = null;
            emit(EVENTS.keyForward, { project: project.id, binding: "", from: win.label, code: e.code, up: true }).catch(() => { });
        };
        const blur = () => { hold.release(); };
        window.addEventListener("keydown", key);
        window.addEventListener("keyup", up);
        window.addEventListener("blur", blur);
        return () => {
            offClose.then(f => f());
            offDeleted.then(f => f());
            offKey.then(f => f());
            window.removeEventListener("keydown", key);
            window.removeEventListener("keyup", up);
            window.removeEventListener("blur", blur);
            hold.release();
        };
    }, []);

    if (!project || !type || !panel || !shared) {
        return (
            <>
                <TitleBar title="VMRM" />
                <div className="centerMessage">Panel not found.</div>
            </>
        );
    }

    const ctx: WorkspaceContext<unknown> = {
        project: projectInfo(project),
        data: project.data,
        setData: () => showNotice("Not available in a separate window."),
        open: () => { },
        close: () => { },
        activeDoc,
        shared
    };
    const C = panel.Component;

    return (
        <>
            <TitleBar title={panel.title} />
            <div className="panelWindow">
                <ErrorBoundary resetKey={panel.id}>
                    <C {...ctx} dock="window" popOut={() => { }} />
                </ErrorBoundary>
            </div>
            {message && <div className={"notice " + message.kind} onClick={() => notice.set(null)}>{message.text}</div>}
        </>
    );
}
