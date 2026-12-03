import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import { getCurrentWindow } from "@tauri-apps/api/window";
import { WebviewWindow } from "@tauri-apps/api/webviewWindow";
import type { AiContent } from "vmrm-sdk";
import { errorText } from "./store";
import { projects, loadProjects } from "./projects";
import { openProjectWindow, windowLabel } from "./windows";
import { projectTypes } from "./plugin/loader";

export type McpResult = { content: AiContent[], isError?: boolean };
type Handler = (name: string, args: Record<string, unknown>) => Promise<McpResult>;
type Call = { id: number, target: string, name: string, args?: Record<string, unknown> };

export type McpStatus = { enabled: boolean, port: number, token: string, running: boolean, error: string | null, exe: string };

let handler: Handler | null = null;
let watching = false;

export function textResult(text: string, isError = false): McpResult {
    return { content: [{ type: "text", text }], isError };
}

export function setMcpHandler(h: Handler | null) {
    handler = h;
}

export function watchMcp() {
    if (watching) return;
    watching = true;
    const label = getCurrentWindow().label;
    listen<Call>("vmrm:mcp-call", async e => {
        const call = e.payload;
        if (call.target !== label) return;
        let result: McpResult;
        try {
            result = handler ? await handler(call.name, call.args ?? {}) : textResult("This window is not ready.", true);
        } catch (err) {
            result = textResult(errorText(err), true);
        }
        invoke("mcp_reply", { id: call.id, result }).catch(() => { });
    }).catch(() => { });
}

export function registerMcpTools(project: string, name: string, tools: unknown[]) {
    return invoke("mcp_register", { project, name, tools }).catch(() => { });
}

export function unregisterMcpTools() {
    return invoke("mcp_unregister").catch(() => { });
}

export function mcpStatus() {
    return invoke<McpStatus>("mcp_status");
}

export function mcpSet(enabled: boolean, port: number) {
    return invoke<McpStatus>("mcp_set", { enabled, port });
}

export function mcpRegenToken() {
    return invoke<McpStatus>("mcp_regen_token");
}

function findProject(key: string) {
    const k = key.trim().toLowerCase();
    const list = projects.get();
    return list.find(p => p.id.toLowerCase() === k) ?? list.find(p => p.name.toLowerCase() === k) ?? null;
}

export function startWindowMcp() {
    watchMcp();
    setMcpHandler(async (name, args) => {
        if (name === "list_projects") {
            await loadProjects().catch(() => { });
            const types = projectTypes.get();
            const list = await Promise.all(projects.get().map(async p => {
                const t = types.find(x => x.key === p.type);
                return {
                    id: p.id,
                    name: p.name,
                    type: t ? [t.group, t.name].filter(Boolean).join(" · ") : p.type,
                    open: !!(await WebviewWindow.getByLabel(windowLabel(p.id)))
                };
            }));
            return textResult(JSON.stringify(list, null, 2));
        }
        if (name === "open_project") {
            const p = findProject(String(args.project ?? ""));
            if (!p) return textResult("No project with that id or name.", true);
            await openProjectWindow(p);
            for (let i = 0; i < 50; i++) {
                await new Promise(r => setTimeout(r, 200));
                const s = await mcpStatus().catch(() => null);
                if (!s) break;
                if (await WebviewWindow.getByLabel(windowLabel(p.id))) {
                    await new Promise(r => setTimeout(r, 1200));
                    break;
                }
            }
            return textResult(`Opened ${p.name}. Its tools are available now.`);
        }
        return textResult("Unknown tool " + name, true);
    });
}
