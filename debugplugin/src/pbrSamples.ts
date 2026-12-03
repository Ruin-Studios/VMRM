import { blankTexture } from "../../defaultplugin/src/models";
import type { Texture } from "../../defaultplugin/src/layers";

const S = 16;

type Cell = { c: [number, number, number], a?: number, smooth: number, f0: number, b?: number, glow?: number, h: number, ao?: number };

function hash(x: number, y: number, seed: number) {
    let h = (Math.imul(x, 73856093) ^ Math.imul(y, 19349663) ^ Math.imul(seed, 83492791)) >>> 0;
    h = Math.imul(h ^ (h >>> 13), 1274126177);
    h ^= h >>> 16;
    return (h >>> 0) / 4294967296;
}

function noise(x: number, y: number, cell: number, seed: number) {
    const n = S / cell;
    const gx = x / cell, gy = y / cell;
    const x0 = Math.floor(gx), y0 = Math.floor(gy);
    const sx = (gx - x0) ** 2 * (3 - 2 * (gx - x0)), sy = (gy - y0) ** 2 * (3 - 2 * (gy - y0));
    const v = (i: number, j: number) => hash(((i % n) + n) % n, ((j % n) + n) % n, seed);
    const top = v(x0, y0) + (v(x0 + 1, y0) - v(x0, y0)) * sx;
    const bottom = v(x0, y0 + 1) + (v(x0 + 1, y0 + 1) - v(x0, y0 + 1)) * sx;
    return top + (bottom - top) * sy;
}

const tint = (c: [number, number, number], k: number): [number, number, number] => [c[0] * k, c[1] * k, c[2] * k];

function iron(x: number, y: number): Cell {
    const n = noise(x, y, 4, 1) * .6 + hash(x, y, 2) * .4;
    if (x === 0 || y === 0) return { c: tint([70, 74, 80], .9 + .2 * n), smooth: 80, f0: 230, h: .12, ao: .55 };
    const rivet = [[3, 3], [12, 3], [3, 12], [12, 12]].some(([rx, ry]) => Math.abs(x - rx) + Math.abs(y - ry) <= 1);
    const core = [[3, 3], [12, 3], [3, 12], [12, 12]].some(([rx, ry]) => x === rx && y === ry);
    if (rivet) return { c: core ? [176, 180, 186] : [140, 145, 152], smooth: 140, f0: 230, h: core ? 1 : .8 };
    const scratch = (x + 2 * y) % 11 === 0 && hash(x, y, 3) > .35;
    const edge = x === 15 || y === 15 ? .44 : x === 1 || y === 1 ? .5 : .55;
    return { c: tint(scratch ? [150, 154, 160] : [108, 112, 118], .9 + .2 * n), smooth: scratch ? 150 : 70 + 40 * n, f0: 230, h: edge + .03 * n };
}

function gold(x: number, y: number): Cell {
    const n = noise(x, y, 4, 5) * .5 + hash(x, y, 6) * .5;
    if (x % 8 === 0 || y % 8 === 0) return { c: tint([92, 84, 70], .9 + .2 * n), smooth: 30, f0: 10, b: 40, h: .1, ao: .5 };
    const lx = x % 8, ly = y % 8;
    const e = Math.min(lx - 1, ly - 1, 7 - lx, 7 - ly);
    const odd = (Math.floor(x / 8) + Math.floor(y / 8)) % 2 === 1;
    return { c: tint(odd ? [214, 152, 54] : [228, 180, 70], .88 + .22 * n), smooth: 175 - 40 * n, f0: 231, h: .5 + .12 * Math.min(e, 2) / 2 };
}

const CRYSTALS = new Set([
    [3, 4], [4, 4], [4, 5], [5, 5], [4, 6], [3, 5], [5, 6],
    [10, 9], [11, 9], [11, 10], [12, 10], [11, 11], [10, 10], [12, 11], [11, 12],
    [13, 2], [14, 2], [13, 3], [5, 13], [6, 13], [6, 12]
].map(([x, y]) => x + y * S));

function ore(x: number, y: number): Cell {
    const n = noise(x, y, 4, 9) * .6 + hash(x, y, 10) * .4;
    const at = (i: number, j: number) => CRYSTALS.has(((i + S) % S) + ((j + S) % S) * S);
    if (at(x, y)) {
        const around = [[1, 0], [-1, 0], [0, 1], [0, -1]].filter(([dx, dy]) => at(x + dx, y + dy)).length;
        const core = around >= 3;
        return { c: core ? [170, 255, 245] : around === 2 ? [70, 220, 210] : [36, 160, 168], smooth: 235, f0: 40, glow: core ? 230 : 150, h: core ? .95 : .78 };
    }
    const near = [[1, 0], [-1, 0], [0, 1], [0, -1]].some(([dx, dy]) => at(x + dx, y + dy));
    return { c: tint([118, 118, 124], .8 + .32 * n), smooth: 30 + 40 * n, f0: 12, b: 20, h: .35 + .25 * n, ao: near ? .7 : 1 };
}

function bricks(x: number, y: number): Cell {
    const n = noise(x, y, 4, 13) * .5 + hash(x, y, 14) * .5;
    const row = y >> 2;
    const off = row % 2 ? 4 : 0;
    if (y % 4 === 3 || (x + off) % 8 === 7) return { c: tint([168, 160, 148], .9 + .2 * n), smooth: 25, f0: 10, b: 60, h: .15, ao: .6 };
    const brick = Math.floor((x + off) / 8) + row * 3;
    const wet = noise(x, y, 8, 15) > .55;
    const k = (.82 + .3 * n) * (.9 + .2 * hash(brick, row, 16)) * (wet ? .78 : 1);
    const lx = (x + off) % 8, ly = y % 4;
    const edge = lx === 0 || ly === 0 ? .52 : lx === 6 || ly === 2 ? .5 : .6;
    return { c: tint([150, 72, 58], k), smooth: wet ? 215 : 60 + 30 * n, f0: 10, b: wet ? 10 : 45, h: edge + .05 * n };
}

function leaves(x: number, y: number): Cell {
    const n = noise(x, y, 4, 21);
    const solid = n + .35 * hash(x, y, 22) > .55;
    if (!solid) return { c: [0, 0, 0], a: 0, smooth: 0, f0: 0, h: 0 };
    const k = .72 + .5 * noise(x, y, 2, 23);
    return { c: tint([58, 122, 40], k), smooth: 120, f0: 15, b: 200, h: .4 + .4 * n };
}

const SAMPLES: [string, (x: number, y: number) => Cell][] = [
    ["riveted_iron", iron], ["gold_tiles", gold], ["glow_ore", ore], ["wet_bricks", bricks], ["leaves", leaves]
];

export const PBR_FOLDER = "block/pbr_sample/";

const rgba = (r: number, g: number, b: number, a: number) => {
    const c = (v: number) => Math.max(0, Math.min(255, Math.round(v)));
    return ((c(r) << 24) | (c(g) << 16) | (c(b) << 8) | c(a)) >>> 0;
};

function texture(path: string, px: number[]): Texture {
    const t = blankTexture(path, S, S);
    const layer = { ...t.layers[0], px };
    return { ...t, layers: [layer], frames: [{ ...t.frames[0], layers: [layer] }] };
}

export function shaderSamples(): Texture[] {
    const out: Texture[] = [];
    for (const [name, make] of SAMPLES) {
        const cells: Cell[] = [];
        for (let y = 0; y < S; y++) for (let x = 0; x < S; x++) cells.push(make(x, y));
        const h = (x: number, y: number) => cells[((x + S) % S) + ((y + S) % S) * S].h;
        const albedo: number[] = [], spec: number[] = [], normal: number[] = [];
        for (let y = 0; y < S; y++) for (let x = 0; x < S; x++) {
            const p = cells[x + y * S];
            const a = p.a ?? 255;
            albedo.push(rgba(p.c[0], p.c[1], p.c[2], a));
            if (!a) {
                spec.push(0);
                normal.push(0);
                continue;
            }
            spec.push(rgba(p.smooth, p.f0, p.b ?? 0, p.glow ?? 255));
            const k = 2.5;
            const nx = -(h(x + 1, y) - h(x - 1, y)) / 2 * k, ny = -(h(x, y + 1) - h(x, y - 1)) / 2 * k;
            const len = Math.hypot(nx, ny, 1);
            normal.push(rgba((nx / len * .5 + .5) * 255, (ny / len * .5 + .5) * 255, (p.ao ?? 1) * 255, Math.max(8, p.h * 255)));
        }
        out.push(texture(PBR_FOLDER + name, albedo), texture(PBR_FOLDER + name + "_s", spec), texture(PBR_FOLDER + name + "_n", normal));
    }
    return out;
}
