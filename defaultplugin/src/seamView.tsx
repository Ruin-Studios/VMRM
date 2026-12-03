import { useEffect, useRef, useState } from "react";
import { checkTiling, describeReport, drawMarks, stripes, type SeamReport } from "./seams";
import { compositeLayers, type Layer } from "./layers";
import { toPx } from "./layerOps";
import { tileRotation, type TileLayout } from "./tiles";
import { Icon } from "./icons";

const LIMIT = 256 * 256;

export function useSeamReport(on: boolean, layers: Layer[], w: number, h: number, rotate: boolean) {
    const [report, setReport] = useState<SeamReport | null>(null);
    useEffect(() => {
        if (!on || w * h > LIMIT) { setReport(null); return; }
        const t = setTimeout(() => setReport(checkTiling({ w, h, px: toPx(compositeLayers(layers, w, h)) }, rotate)), 250);
        return () => clearTimeout(t);
    }, [on, layers, w, h, rotate]);
    return report;
}

export function SeamOverlay({ report, area, x0, y0, scale, layout, rotate, seed }: {
    report: SeamReport, area: { w: number, h: number }, x0: number, y0: number, scale: number, layout: TileLayout | null, rotate: boolean, seed: number
}) {
    const canvas = useRef<HTMLCanvasElement>(null);
    useEffect(() => {
        const c = canvas.current;
        if (!c) return;
        c.width = area.w;
        c.height = area.h;
        const g = c.getContext("2d")!;
        g.clearRect(0, 0, c.width, c.height);
        const tw = report.w * scale, th = report.h * scale;
        const square = report.w === report.h;
        const tiles: [number, number][] = [];
        if (layout) {
            for (let y = 0; y < layout.rows; y++) for (let x = 0; x < layout.cols; x++) tiles.push([layout.tx0 + x, layout.ty0 + y]);
        } else tiles.push([0, 0]);
        for (const [tx, ty] of tiles) {
            const k = layout && rotate ? tileRotation(tx, ty, seed, square) : 0;
            g.save();
            g.translate(x0 + tx * tw + tw / 2, y0 + ty * th + th / 2);
            g.rotate(k * Math.PI / 2);
            g.translate(-tw / 2, -th / 2);
            drawMarks(g, report, scale, { seams: !!layout });
            g.restore();
        }
    }, [report, area.w, area.h, x0, y0, scale, layout?.cols, layout?.rows, layout?.tx0, layout?.ty0, !!layout, rotate, seed]);
    return <canvas ref={canvas} data-seam-marks style={{ position: "absolute", inset: 0, pointerEvents: "none", width: area.w, height: area.h }} />;
}

export function SeamBadge({ report, rotate }: { report: SeamReport, rotate: boolean }) {
    const color = report.score >= 80 ? "#66bb6a" : report.score >= 50 ? "#ffca28" : "#ef5350";
    const shown = stripes(report, 3);
    const counts: [string, number][] = [
        ["#ef5350", report.lines.length],
        ["#00dcff", shown.filter(b => b.channel === "lightness").length],
        ["#ffe600", shown.filter(b => b.channel === "chroma").length],
        ["#e040fb", report.seams.filter(s => s.bad).length + report.pairs.filter(p => p.bad).length]
    ];
    return (
        <div data-seam-badge title={describeReport(report, rotate)} onPointerDown={e => e.stopPropagation()} style={{
            position: "absolute", right: 10, top: 6, zIndex: 5, display: "flex", alignItems: "center", gap: 6, padding: "2px 6px",
            backgroundColor: "var(--subBackground)", border: "1px solid var(--subBorder)", fontSize: 12
        }}>
            <Icon name="scan" size={12} color={color} />
            <span data-score style={{ color, minWidth: 18 }}>{report.score}</span>
            {report.structure > .6 && <span style={{ width: 8, height: 8, background: "radial-gradient(#ffffff, #1e3a6e)" }} />}
            {counts.filter(([, n]) => n).map(([c, n]) => (
                <span key={c} style={{ display: "flex", alignItems: "center", gap: 2 }}>
                    <span style={c === "#00dcff" || c === "#ffe600" ? { width: 4, height: 10, backgroundColor: c, opacity: .7 } : { width: 8, height: 2, backgroundColor: c }} />
                    <span className="dim">{n}</span>
                </span>
            ))}
        </div>
    );
}
