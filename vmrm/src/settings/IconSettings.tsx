import { invoke } from "@tauri-apps/api/core";
import { useState } from "react";
import { iconOverrides, iconRegistry, iconsChanged, overrideSize } from "../system/icons";
import { errorText, showNotice, useStore } from "../system/store";
import { Icons } from "../ui/icons";
import { BarButton } from "../ui/common";

const TEMPLATE = 16;

function svgUrl(svg: string, size: number, color: string) {
    const sized = svg.replace(/currentColor/g, color).replace("<svg", `<svg width="${size}" height="${size}" fill="${color}" style="color:${color};fill:${color}"`);
    return "data:image/svg+xml;charset=utf-8," + encodeURIComponent(sized);
}

async function templatePng(svg: string) {
    const img = new Image();
    img.src = svgUrl(svg, TEMPLATE, "#d8d8d8");
    await img.decode();
    const c = document.createElement("canvas");
    c.width = c.height = TEMPLATE;
    c.getContext("2d")!.drawImage(img, 0, 0, TEMPLATE, TEMPLATE);
    const blob = await new Promise<Blob | null>(r => c.toBlob(r, "image/png"));
    return blob ? Array.from(new Uint8Array(await blob.arrayBuffer())) : null;
}

export function IconSettings() {
    const list = useStore(iconRegistry);
    const overrides = useStore(iconOverrides);
    const [busy, setBusy] = useState(false);
    const closeSvg = list.find(it => it.owner === "vmrm" && it.name === "xmark")?.svg ?? "";

    async function run(job: () => Promise<unknown>) {
        if (busy) return;
        setBusy(true);
        try {
            await job();
        } catch (e) {
            showNotice(errorText(e));
        } finally {
            setBusy(false);
        }
    }

    const pick = (name: string) => run(async () => { if (await invoke<boolean>("icon_pick", { name })) await iconsChanged(); });
    const reset = (name: string) => run(async () => { await invoke("icon_remove", { name }); await iconsChanged(); });
    const templates = () => run(async () => {
        const files = [];
        for (const it of list) {
            const data = await templatePng(it.svg).catch(() => null);
            if (data) files.push({ name: it.name, data });
        }
        await invoke("icon_templates", { files });
        await invoke("icons_open_dir", { sub: "template" });
    });

    return (
        <>
            <div className="pageBar" style={{ display: "flex", alignItems: "center", paddingRight: 0 }}>
                <span style={{ flex: 1 }}>Icons</span>
                <span className="dim small" style={{ padding: "0 8px" }} data-icon-count>{list.filter(it => overrides[it.name]).length}/{list.length}</span>
                <BarButton title="Export Templates" onClick={templates} disabled={busy}><Icons.import size={12} /></BarButton>
                <BarButton title="Open Folder" onClick={() => run(() => invoke("icons_open_dir", {}))}><Icons.folderOpen size={12} /></BarButton>
                <BarButton title="Reload" onClick={() => run(iconsChanged)}><Icons.reload size={12} /></BarButton>
            </div>
            {[...new Set(list.map(it => it.owner))].map(owner => (
                <div key={owner} data-icon-group={owner}>
                    <div className="dim small" style={{ padding: "8px 8px 0" }}>{owner}</div>
                    <div data-icon-grid style={{ display: "flex", flexWrap: "wrap", gap: 2, padding: 8 }}>
                        {list.filter(it => it.owner === owner).map(it => {
                            const o = overrides[it.name];
                            return (
                                <div key={it.name} title={it.name.startsWith(owner + ".") ? it.name.slice(owner.length + 1) : it.name} data-icon={it.name} data-overridden={o ? "yes" : undefined}
                                    onClick={() => pick(it.name)}
                                    onContextMenu={e => { e.preventDefault(); if (o) reset(it.name); }}
                                    style={{
                                        width: 36, height: 36, display: "flex", alignItems: "center", justifyContent: "center", position: "relative", cursor: "pointer",
                                        border: "1px solid var(--subBorder)", backgroundColor: o ? "var(--subSubBackground)" : undefined
                                    }}>
                                    {o
                                        ? <img src={o.url} data-icon-override {...overrideSize(o, 16)} draggable={false} style={{ imageRendering: "pixelated", display: "block" }} />
                                        : <img src={svgUrl(it.svg, 14, "#9aa0a6")} width={14} height={14} draggable={false} style={{ display: "block" }} />}
                                    {o && (
                                        <span title="Reset" data-icon-reset={it.name} onClick={e => { e.stopPropagation(); reset(it.name); }}
                                            style={{ position: "absolute", right: 1, top: 1, opacity: .7 }}>
                                            <img src={svgUrl(closeSvg, 8, "#9aa0a6")} width={8} height={8} draggable={false} style={{ display: "block" }} />
                                        </span>
                                    )}
                                </div>
                            );
                        })}
                    </div>
                </div>
            ))}
        </>
    );
}
