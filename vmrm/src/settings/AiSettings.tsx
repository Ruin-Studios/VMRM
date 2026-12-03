import { useEffect, useState } from "react";
import { mcpRegenToken, mcpSet, mcpStatus, type McpStatus } from "../system/mcp";
import { errorText, showNotice } from "../system/store";
import { Icons } from "../ui/icons";
import { BarButton } from "../ui/common";

function copy(text: string) {
    navigator.clipboard.writeText(text).then(() => showNotice("Copied.")).catch(e => showNotice(errorText(e)));
}

export function AiSettings() {
    const [s, setS] = useState<McpStatus | null>(null);
    const [port, setPort] = useState("");
    const [shown, setShown] = useState(false);

    useEffect(() => {
        mcpStatus().then(v => { setS(v); setPort(String(v.port)); }).catch(e => showNotice(errorText(e)));
    }, []);

    if (!s) return null;

    async function apply(enabled: boolean, p = Number(port)) {
        try {
            const v = await mcpSet(enabled, Number.isInteger(p) ? p : s!.port);
            setS(v);
            setPort(String(v.port));
        } catch (e) {
            showNotice(errorText(e));
            setPort(String(s!.port));
        }
    }

    const url = `http://127.0.0.1:${s.port}/mcp`;
    const code = `claude mcp add --transport http vmrm ${url} --header "Authorization: Bearer ${s.token}"`;
    const desktop = JSON.stringify({ mcpServers: { vmrm: { command: s.exe, args: ["--mcp", String(s.port), s.token] } } }, null, 2);
    const state = s.error ? "var(--danger)" : s.running ? "var(--accent)" : "var(--darkText)";
    const row: React.CSSProperties = { display: "flex", alignItems: "center", gap: 8, minHeight: 34, padding: "0 12px", borderBottom: "1px solid var(--subBorder)" };
    const label: React.CSSProperties = { width: 110, flexShrink: 0, fontWeight: 100 };

    return (
        <div data-ai-settings>
            <div className="pageBar" style={{ display: "flex", alignItems: "center", paddingRight: 0 }}>
                <span style={{ flex: 1 }}>AI</span>
                <span title={s.error ?? (s.running ? "Running" : "Off")} data-ai-state={s.error ? "error" : s.running ? "on" : "off"}
                    style={{ width: 8, height: 8, marginRight: 8, backgroundColor: state }} />
                <BarButton title={s.enabled ? "Turn Off" : "Turn On"} onClick={() => apply(!s.enabled)}>
                    <span data-ai-toggle={s.enabled ? "on" : "off"} style={{ display: "flex", width: 26, height: 12, padding: 2, boxSizing: "border-box", backgroundColor: s.enabled ? "var(--chosenWindowButtonBackground)" : "var(--subSubBackground)", border: "1px solid var(--primaryBorder)", justifyContent: s.enabled ? "flex-end" : "flex-start" }}>
                        <span style={{ width: 8, height: 6, backgroundColor: s.enabled ? "var(--stressText)" : "var(--darkText)" }} />
                    </span>
                </BarButton>
            </div>
            {s.error && <div className="small" style={{ ...row, color: "var(--danger)" }}>{s.error}</div>}
            <div style={row}>
                <span className="dim" style={label}>Port</span>
                <input className="textInput" value={port} spellCheck={false} data-field="ai-port" inputMode="numeric"
                    onChange={e => setPort(e.target.value.replace(/[^0-9]/g, ""))}
                    onBlur={() => Number(port) !== s.port && apply(s.enabled)}
                    onKeyDown={e => e.key === "Enter" && (e.target as HTMLInputElement).blur()}
                    style={{ width: 80, height: 24 }} />
            </div>
            <div style={row}>
                <span className="dim" style={label}>Token</span>
                <span data-ai-token style={{ fontFamily: "monospace", fontSize: 12, flex: 1, minWidth: 0, overflow: "hidden", textOverflow: "ellipsis", cursor: "pointer" }}
                    title={shown ? "Hide" : "Show"} onClick={() => setShown(!shown)}>{shown ? s.token : "•".repeat(16)}</span>
                <BarButton title="Copy" onClick={() => copy(s.token)}><Icons.copy size={12} /></BarButton>
                <BarButton title="New Token" onClick={() => mcpRegenToken().then(setS).catch(e => showNotice(errorText(e)))}><Icons.reload size={12} /></BarButton>
            </div>
            <div style={row}>
                <span className="dim" style={label}>Claude Code</span>
                <span className="dim small" style={{ flex: 1, minWidth: 0, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{url}</span>
                <BarButton title="Copy Command" onClick={() => copy(code)}><Icons.copy size={12} /></BarButton>
            </div>
            <div style={row}>
                <span className="dim" style={label}>Claude Desktop</span>
                <span className="dim small" style={{ flex: 1, minWidth: 0, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>claude_desktop_config.json</span>
                <BarButton title="Copy Config" onClick={() => copy(desktop)}><Icons.copy size={12} /></BarButton>
            </div>
        </div>
    );
}
