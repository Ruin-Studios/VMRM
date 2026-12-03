import { line } from "./paint";

export type Cell = [number, number];

export function constrain(tool: "line" | "rect" | "ellipse", a: Cell, b: Cell): Cell {
    const dx = b[0] - a[0], dy = b[1] - a[1];
    const ax = Math.abs(dx), ay = Math.abs(dy);
    const sx = dx < 0 ? -1 : 1, sy = dy < 0 ? -1 : 1;
    if (tool === "line") {
        if (ax > ay * 2.414) return [b[0], a[1]];
        if (ay > ax * 2.414) return [a[0], b[1]];
    }
    const m = Math.max(ax, ay);
    return [a[0] + sx * m, a[1] + sy * m];
}

function box(a: Cell, b: Cell) {
    return { x0: Math.min(a[0], b[0]), y0: Math.min(a[1], b[1]), x1: Math.max(a[0], b[0]), y1: Math.max(a[1], b[1]) };
}

function rectCells(a: Cell, b: Cell, filled: boolean) {
    const { x0, y0, x1, y1 } = box(a, b);
    const out: Cell[] = [];
    for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) {
        if (filled || x === x0 || x === x1 || y === y0 || y === y1) out.push([x, y]);
    }
    return out;
}

export function ellipseSpans(a: Cell, b: Cell) {
    const { x0, y0, x1, y1 } = box(a, b);
    const w = x1 - x0 + 1, h = y1 - y0 + 1;
    const cx = (x0 + x1) / 2, cy = (y0 + y1) / 2;
    const rx = w / 2, ry = h / 2;
    const spans: [number, number, number][] = [];
    for (let y = y0; y <= y1; y++) {
        const t = (y - cy) / ry;
        let hw = rx * Math.sqrt(Math.max(0, 1 - t * t)) - .25;
        hw = Math.max(hw, w % 2 ? 0 : .5);
        spans.push([y, Math.ceil(cx - hw - 1e-9), Math.floor(cx + hw + 1e-9)]);
    }
    return spans;
}

function ellipseCells(a: Cell, b: Cell, filled: boolean) {
    const spans = ellipseSpans(a, b);
    const inside = (x: number, y: number) => {
        const s = spans[y - spans[0][0]];
        return !!s && x >= s[1] && x <= s[2];
    };
    const out: Cell[] = [];
    for (const [y, l, r] of spans) for (let x = l; x <= r; x++) {
        if (filled || !inside(x - 1, y) || !inside(x + 1, y) || !inside(x, y - 1) || !inside(x, y + 1)) out.push([x, y]);
    }
    return out;
}

export function shapeCells(tool: "line" | "rect" | "ellipse", a: Cell, b: Cell, filled: boolean): Cell[] {
    if (tool === "line") return line(a[0], a[1], b[0], b[1]);
    if (tool === "rect") return rectCells(a, b, filled);
    return ellipseCells(a, b, filled);
}
