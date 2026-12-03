import type { SpecEntry } from "./particleSpec";

export type Shape = "point" | "line" | "circle" | "sphere" | "helix";
export type Axis = "x" | "y" | "z";
export type V3 = [number, number, number];

export type Emitter = {
    id: string,
    name: string,
    particle: string,
    shape: Shape,
    axis: Axis,
    radius: number,
    length: number,
    height: number,
    turns: number,
    points: number,
    offset: V3,
    delta: V3,
    speed: number,
    count: number,
    force: boolean,
    color: string,
    color2: string,
    scale: number,
    hidden?: boolean
};

export type CommandEntry = { kind: "command", id: string, name: string, version: string, interval: number, emitters: Emitter[] };
export type LookEntry = { kind: "look", id: string, name: string, textures: string[], preview: Emitter };
export type ParticleEntry = CommandEntry | LookEntry | SpecEntry;

export const PARTICLE_PREFIX = "particle:";
export const SHAPES: Shape[] = ["point", "line", "circle", "sphere", "helix"];
export const COLOR_PARTICLES = ["dust", "dust_color_transition", "entity_effect"];
export const UNSUPPORTED = new Set(["vibration", "sculk_charge", "shriek", "trail", "flash", "tinted_leaves", "block_crumble", "dust_pillar", "block", "block_marker", "falling_dust", "item"]);

export function uid() {
    return Math.random().toString(36).slice(2, 10);
}

export function newEmitter(particle = "flame"): Emitter {
    return {
        id: uid(), name: particle, particle, shape: "circle", axis: "y", radius: 1, length: 2, height: 2, turns: 2, points: 16,
        offset: [0, 1, 0], delta: [0, 0, 0], speed: 0, count: 1, force: false, color: "#ff3030", color2: "#3070ff", scale: 1
    };
}

export function findParticle(data: { particles?: ParticleEntry[] }, docId: string | null) {
    return docId?.startsWith(PARTICLE_PREFIX) ? (data.particles ?? []).find(p => PARTICLE_PREFIX + p.id === docId) ?? null : null;
}

export function particleFile(e: ParticleEntry) {
    return e.kind === "command" ? e.name + ".mcfunction" : e.name + ".json";
}

export function particleIcon(e: ParticleEntry) {
    return e.kind === "command" ? "terminal" : e.kind === "spec" ? "atom" : "burst";
}

export function mcVersion(v: string) {
    if (/^\d\dw\d\d/.test(v)) return v;
    const m = v.match(/(?:^|[^\d.])((?:1|[2-9]\d)\.\d+(?:\.\d+)?)(?![\d.])/);
    return m ? m[1] : v;
}

function parts(raw: string): number[] | null {
    const v = mcVersion(raw);
    const m = v.match(/^(\d+)\.(\d+)(?:\.(\d+))?/);
    if (m) return [+m[1], +m[2], +(m[3] ?? 0)];
    const s = v.match(/^(\d\d)w(\d\d)/);
    if (s) return +s[1] >= 24 ? [1, 99, 0] : [1, 0, 0];
    return null;
}

export function modernSyntax(version: string) {
    const p = parts(version);
    if (!p) return true;
    if (p[0] > 1) return true;
    if (p[1] !== 20) return p[1] > 20;
    return p[2] >= 5;
}

export function supportsTransition(version: string) {
    const p = parts(version);
    return !p || p[0] > 1 || p[1] >= 17;
}

function num(v: number) {
    const r = Math.round(v * 1000) / 1000;
    return Object.is(r, -0) ? "0" : String(r);
}

function rel(v: number) {
    const r = Math.round(v * 1000) / 1000;
    return r === 0 ? "~" : "~" + num(r);
}

export function rgb(hex: string): V3 {
    const h = hex.replace("#", "");
    return [parseInt(h.slice(0, 2), 16) / 255, parseInt(h.slice(2, 4), 16) / 255, parseInt(h.slice(4, 6), 16) / 255];
}

function dec(v: number) {
    const t = num(v);
    return t.includes(".") ? t : t + ".0";
}

function list(c: V3) {
    return "[" + c.map(dec).join(",") + "]";
}

export function particleArg(e: Emitter, version: string) {
    const id = "minecraft:" + e.particle;
    const modern = modernSyntax(version);
    const c = rgb(e.color), c2 = rgb(e.color2), s = num(e.scale);
    if (e.particle === "dust") return modern ? `${id}{color:${list(c)},scale:${dec(e.scale)}}` : `${id} ${c.map(num).join(" ")} ${s}`;
    if (e.particle === "dust_color_transition") return modern ? `${id}{from_color:${list(c)},scale:${dec(e.scale)},to_color:${list(c2)}}` : `${id} ${c.map(num).join(" ")} ${s} ${c2.map(num).join(" ")}`;
    if (e.particle === "entity_effect" && modern) return `${id}{color:${list([...c, 1] as unknown as V3)}}`;
    return id;
}

function rotate(p: V3, axis: Axis): V3 {
    if (axis === "y") return p;
    if (axis === "x") return [p[1], p[0], p[2]];
    return [p[0], p[2], p[1]];
}

export function shapePoints(e: Emitter): V3[] {
    const n = Math.max(1, Math.min(512, Math.round(e.points)));
    const out: V3[] = [];
    if (e.shape === "point") return [[0, 0, 0]];
    if (e.shape === "line") {
        for (let i = 0; i < n; i++) out.push(rotate([0, n === 1 ? 0 : e.length * i / (n - 1), 0], e.axis));
        return out;
    }
    if (e.shape === "circle") {
        for (let i = 0; i < n; i++) {
            const a = i / n * Math.PI * 2;
            out.push(rotate([Math.cos(a) * e.radius, 0, Math.sin(a) * e.radius], e.axis));
        }
        return out;
    }
    if (e.shape === "sphere") {
        const g = Math.PI * (3 - Math.sqrt(5));
        for (let i = 0; i < n; i++) {
            const y = n === 1 ? 0 : 1 - i / (n - 1) * 2;
            const r = Math.sqrt(Math.max(0, 1 - y * y));
            out.push([Math.cos(g * i) * r * e.radius, y * e.radius, Math.sin(g * i) * r * e.radius]);
        }
        return out;
    }
    for (let i = 0; i < n; i++) {
        const t = n === 1 ? 0 : i / (n - 1);
        const a = t * e.turns * Math.PI * 2;
        out.push(rotate([Math.cos(a) * e.radius, t * e.height, Math.sin(a) * e.radius], e.axis));
    }
    return out;
}

export function emitterCommands(e: Emitter, version: string) {
    const arg = particleArg(e, version);
    const tail = `${e.delta.map(num).join(" ")} ${num(Math.max(0, e.speed))} ${Math.max(0, Math.round(e.count))}${e.force ? " force" : ""}`;
    return shapePoints(e).map(p => `particle ${arg} ${rel(e.offset[0] + p[0])} ${rel(e.offset[1] + p[1])} ${rel(e.offset[2] + p[2])} ${tail}`);
}

export function commandText(entry: CommandEntry) {
    return entry.emitters.filter(e => !e.hidden).flatMap(e => emitterCommands(e, entry.version)).join("\n") + "\n";
}

export function lookJson(entry: LookEntry, texturePath: (id: string) => string | null, namespace: string) {
    const textures = entry.textures.map(texturePath).filter((p): p is string => !!p && p.startsWith("particle/")).map(p => namespace + ":" + p.slice("particle/".length));
    return JSON.stringify({ textures }, null, 2) + "\n";
}
