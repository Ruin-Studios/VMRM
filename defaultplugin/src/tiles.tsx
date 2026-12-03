import { useEffect, useRef } from "react";
import type { Stamp } from "./CubePreview";
import type { PairCheck } from "./seams";

export function tileRotation(tx: number, ty: number, seed: number, square: boolean) {
    if (tx === 0 && ty === 0) return 0;
    let h = (Math.imul(tx, 374761393) + Math.imul(ty, 668265263) + Math.imul(seed, 2246822519)) >>> 0;
    h = Math.imul(h ^ (h >>> 13), 1274126177) >>> 0;
    h = (h ^ (h >>> 16)) >>> 0;
    return square ? h & 3 : (h & 1) * 2;
}

export function unrotate(k: number, x: number, y: number, w: number, h: number): [number, number] {
    switch (k & 3) {
        case 1: return [y, w - 1 - x];
        case 2: return [w - 1 - x, h - 1 - y];
        case 3: return [h - 1 - y, x];
        default: return [x, y];
    }
}

export function rotated(src: HTMLCanvasElement, k: number) {
    const c = document.createElement("canvas");
    const odd = k & 1;
    c.width = odd ? src.height : src.width;
    c.height = odd ? src.width : src.height;
    const g = c.getContext("2d")!;
    g.imageSmoothingEnabled = false;
    g.translate(c.width / 2, c.height / 2);
    g.rotate(k * Math.PI / 2);
    g.drawImage(src, -src.width / 2, -src.height / 2);
    return c;
}

export type TileLayout = { left: number, top: number, cols: number, rows: number, tx0: number, ty0: number };

export function tileLayout(areaW: number, areaH: number, x0: number, y0: number, sw: number, sh: number): TileLayout {
    const tx0 = -Math.ceil(x0 / sw), ty0 = -Math.ceil(y0 / sh);
    const tx1 = Math.ceil((areaW - x0) / sw), ty1 = Math.ceil((areaH - y0) / sh);
    return { left: x0 + tx0 * sw, top: y0 + ty0 * sh, cols: Math.max(1, tx1 - tx0), rows: Math.max(1, ty1 - ty0), tx0, ty0 };
}

export function drawTiles(target: HTMLCanvasElement, src: HTMLCanvasElement, L: TileLayout, rotate: boolean, seed: number) {
    const w = src.width, h = src.height;
    if (target.width !== L.cols * w || target.height !== L.rows * h) {
        target.width = L.cols * w;
        target.height = L.rows * h;
    }
    const g = target.getContext("2d")!;
    g.imageSmoothingEnabled = false;
    g.clearRect(0, 0, target.width, target.height);
    if (!rotate) {
        const pat = g.createPattern(src, "repeat");
        if (!pat) return;
        g.fillStyle = pat;
        g.fillRect(0, 0, target.width, target.height);
        return;
    }
    const square = w === h;
    const turns = [src, rotated(src, 1), rotated(src, 2), rotated(src, 3)];
    for (let y = 0; y < L.rows; y++) for (let x = 0; x < L.cols; x++) {
        const k = tileRotation(L.tx0 + x, L.ty0 + y, seed, square);
        g.drawImage(turns[k], x * w, y * h);
    }
}

const EDGE = ["Top", "Right", "Bottom", "Left"];

export function EdgePreview({ source, stamp, w, h, shift, limit, pairs }: { source: HTMLCanvasElement | null, stamp: Stamp, w: number, h: number, shift: number, limit: number, pairs?: PairCheck[] }) {
    const canvas = useRef<HTMLCanvasElement>(null);
    const gap = Math.max(1, Math.round(w / 8));
    const cw = 4 * 2 * w + 3 * gap, ch = 4 * h + 3 * gap;
    const scale = Math.max(1, Math.floor(Math.min(260, limit) / cw));

    useEffect(() => {
        if (!source) return;
        let raf = 0, seen = -1;
        const draw = () => {
            raf = requestAnimationFrame(draw);
            if (seen === stamp.v) return;
            seen = stamp.v;
            const c = canvas.current;
            if (!c) return;
            const g = c.getContext("2d")!;
            g.imageSmoothingEnabled = false;
            g.clearRect(0, 0, c.width, c.height);
            const turns = [0, 1, 2, 3].map(k => k ? rotated(source, k) : source);
            for (let i = 0; i < 4; i++) for (let j = 0; j < 4; j++) {
                const x = j * (2 * w + gap), y = i * (h + gap);
                g.drawImage(turns[(1 - i + 4) % 4], x, y);
                g.drawImage(turns[(3 - j + 4) % 4], x + w, y);
                const p = pairs?.find(p => p.right === i && p.left === j);
                if (p?.bad) {
                    g.strokeStyle = "#ef5350";
                    g.lineWidth = 1;
                    g.strokeRect(x - .5, y - .5, 2 * w + 1, h + 1);
                    g.fillStyle = "rgba(239,83,80,.8)";
                    g.fillRect(x + w - .5, y, 1, h);
                }
            }
        };
        raf = requestAnimationFrame(draw);
        return () => cancelAnimationFrame(raf);
    }, [source, w, h, pairs]);

    return (
        <div data-edges onWheel={e => e.stopPropagation()} onPointerDown={e => e.stopPropagation()} style={{
            position: "absolute", right: 12 + shift, bottom: 30, zIndex: 2, padding: 6, display: "grid",
            gridTemplateColumns: `auto ${cw * scale}px`, gridTemplateRows: `auto ${ch * scale}px`, gap: 2,
            border: "1px solid var(--subBorder)", backgroundColor: "var(--subSubBackground)"
        }}>
            <span />
            <div style={{ display: "flex" }}>
                {EDGE.map(e => <span key={e} className="dim" style={{ fontSize: 10, width: (2 * w + gap) * scale, textAlign: "center", paddingLeft: w * scale }} title={"Right Tile: " + e}>{e[0]}</span>)}
            </div>
            <div style={{ display: "flex", flexDirection: "column" }}>
                {EDGE.map(e => <span key={e} className="dim" style={{ fontSize: 10, height: (h + gap) * scale, display: "flex", alignItems: "center", paddingRight: 4 }} title={"Left Tile: " + e}>{e[0]}</span>)}
            </div>
            <canvas ref={canvas} width={cw} height={ch} style={{ width: cw * scale, height: ch * scale, imageRendering: "pixelated", display: "block" }} />
        </div>
    );
}
