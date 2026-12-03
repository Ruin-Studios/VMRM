import { useEffect, useState } from "react";
import { newQuickJSWASMModuleFromVariant, type QuickJSContext, type QuickJSHandle, type QuickJSRuntime, type QuickJSWASMModule } from "quickjs-emscripten-core";
import variant from "@jitl/quickjs-singlefile-browser-release-sync";
import { transform } from "sucrase";

export type ScriptLang = "molang" | "js" | "ts";
type Cells = [number, number, number][];
type Compiled = { run: (size: number, x: number, y: number, seed: number) => Cells } | { error: string };

const TIME_MS = 200;
const MEMORY = 32 * 1024 * 1024;
const MAX_CACHE = 48;

let engine: QuickJSWASMModule | null = null;
const waiting = new Set<() => void>();

export const jsEngine = newQuickJSWASMModuleFromVariant(variant).then(m => {
    engine = m;
    for (const f of waiting) f();
    waiting.clear();
    return m;
}).catch(() => null);

export function jsReady() {
    return !!engine;
}

export function onJsReady(f: () => void) {
    if (engine) f();
    else waiting.add(f);
    return () => { waiting.delete(f); };
}

const PRELUDE = `(() => {
const clamp = (v, lo = 0, hi = 1) => Math.min(hi, Math.max(lo, v));
const lerp = (a, b, t) => a + (b - a) * t;
const smoothstep = (a, b, v) => { const t = clamp((v - a) / (b - a)); return t * t * (3 - 2 * t); };
const hash = (x, y, s = 0) => { let h = Math.imul(x | 0, 374761393) ^ Math.imul(y | 0, 668265263) ^ Math.imul(s | 0, 2147483647); h = Math.imul(h ^ (h >>> 13), 1274126177); h ^= h >>> 16; return (h >>> 0) / 4294967296; };
const noise = (x, y, s = 0) => { const xi = Math.floor(x), yi = Math.floor(y), fx = x - xi, fy = y - yi; const u = fx * fx * (3 - 2 * fx), v = fy * fy * (3 - 2 * fy); return lerp(lerp(hash(xi, yi, s), hash(xi + 1, yi, s), u), lerp(hash(xi, yi + 1, s), hash(xi + 1, yi + 1, s), u), v); };
const fbm = (x, y, octaves = 4, s = 0) => { let a = 0, w = .5, t = 0; for (let i = 0; i < octaves; i++) { a += noise(x, y, s + i) * w; t += w; x *= 2; y *= 2; w *= .5; } return a / t; };
globalThis.clamp = clamp; globalThis.lerp = lerp; globalThis.smoothstep = smoothstep; globalThis.hash = hash; globalThis.noise = noise; globalThis.fbm = fbm;
})();
`;

const RUNNER = `
(() => {
    const brush = typeof globalThis.__brush === "function" ? globalThis.__brush : typeof globalThis.brush === "function" ? globalThis.brush : null;
    if (!brush) throw new Error("export default function (v) { ... } is missing.");
    globalThis.__run = (size, x, y, seed) => {
        let s = seed;
        const rand = () => (s = (s * 16807) % 2147483647) / 2147483647;
        const r = (size - 1) / 2, off = Math.floor(r), out = [];
        for (let j = 0; j < size; j++) for (let i = 0; i < size; i++) {
            const dx = i - off, dy = j - off;
            const v = +brush({ x: dx, y: dy, px: x + dx, py: y + dy, size, r, d: Math.hypot(i - r, j - r), rand: rand(), seed });
            if (v > 0 && isFinite(v)) out.push(dx, dy, Math.round(Math.min(1, v) * 1000) / 1000);
        }
        return out.join(",");
    };
})();
`;

function toScript(src: string, lang: ScriptLang) {
    const code = lang === "ts" ? transform(src, { transforms: ["typescript"], disableESTransforms: true }).code : src;
    return code.replace(/\bexport\s+default\s+/, "globalThis.__brush = ").replace(/^\s*export\s+(?=(function|const|let|var)\b)/gm, "");
}

function errorText(ctx: QuickJSContext, h: QuickJSHandle) {
    const e = ctx.dump(h);
    h.dispose();
    if (e && typeof e === "object") return String(e.message ?? e.name ?? "Error");
    return String(e);
}

const cache = new Map<string, Compiled>();
const owned = new Map<string, { rt: QuickJSRuntime, ctx: QuickJSContext }>();

function compile(src: string, lang: ScriptLang): Compiled {
    let code: string;
    try {
        code = toScript(src, lang);
    } catch (e) {
        return { error: e instanceof Error ? e.message.split("\n")[0] : String(e) };
    }
    const rt = engine!.newRuntime();
    rt.setMemoryLimit(MEMORY);
    rt.setMaxStackSize(512 * 1024);
    let deadline = Date.now() + TIME_MS;
    rt.setInterruptHandler(() => Date.now() > deadline);
    const ctx = rt.newContext();
    const dispose = () => { ctx.dispose(); rt.dispose(); };
    for (const part of [PRELUDE, code, RUNNER]) {
        deadline = Date.now() + TIME_MS;
        const r = ctx.evalCode(part, "brush.js");
        if (r.error) {
            const message = errorText(ctx, r.error);
            dispose();
            return { error: message };
        }
        r.value.dispose();
    }
    const fn = ctx.getProp(ctx.global, "__run");
    let broken = false;
    const run = (size: number, x: number, y: number, seed: number): Cells => {
        if (broken) return [];
        deadline = Date.now() + TIME_MS;
        const args = [ctx.newNumber(size), ctx.newNumber(x), ctx.newNumber(y), ctx.newNumber(seed)];
        const r = ctx.callFunction(fn, ctx.undefined, ...args);
        args.forEach(a => a.dispose());
        if (r.error) {
            if (/interrupted/i.test(errorText(ctx, r.error))) broken = true;
            return [];
        }
        const text = ctx.getString(r.value);
        r.value.dispose();
        if (!text) return [];
        const n = text.split(",").map(Number);
        const out: Cells = [];
        for (let i = 0; i + 2 < n.length; i += 3) out.push([n[i], n[i + 1], n[i + 2]]);
        return out;
    };
    const key = lang + "\u0000" + src;
    owned.set(key, { rt, ctx });
    return { run };
}

function compiled(src: string, lang: ScriptLang): Compiled | null {
    if (!engine) return null;
    const key = lang + "\u0000" + src;
    const hit = cache.get(key);
    if (hit) return hit;
    if (cache.size >= MAX_CACHE) {
        const old = cache.keys().next().value!;
        cache.delete(old);
        const o = owned.get(old);
        if (o) { owned.delete(old); try { o.ctx.dispose(); o.rt.dispose(); } catch { } }
    }
    const c = compile(src, lang);
    cache.set(key, c);
    return c;
}

export function jsError(src: string, lang: ScriptLang): string | null {
    if (!src.trim()) return "Script is empty.";
    const c = compiled(src, lang);
    if (!c) return null;
    return "error" in c ? c.error : null;
}

export function jsStamp(src: string, lang: ScriptLang) {
    return ({ size, x, y, random }: { size: number, x: number, y: number, random: () => number }): Cells => {
        const c = compiled(src, lang);
        if (!c || "error" in c) return [];
        return c.run(Math.max(1, Math.min(64, Math.round(size))), x, y, 1 + Math.floor(random() * 2147483645));
    };
}

export function useJsReady() {
    const [ready, setReady] = useState(jsReady());
    useEffect(() => onJsReady(() => setReady(true)), []);
    return ready;
}

export const JS_TEMPLATES: Record<"js" | "ts", string> = {
    js: `export default (v) => {
    if (v.d > v.r + 0.5) return 0;
    return 1 - v.d / (v.r + 1);
};
`,
    ts: `type Cell = { x: number, y: number, px: number, py: number, size: number, r: number, d: number, rand: number, seed: number };

export default function (v: Cell): number {
    if (v.d > v.r + 0.5) return 0;
    return 1 - v.d / (v.r + 1);
}
`
};
