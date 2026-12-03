import type { Runner } from "./runner";
import { rgb, shapePoints, type Emitter, type V3 } from "./particles";

type Init = "direct" | "base" | "base01" | "heart" | "portal" | "enchant" | "crit" | "spell";

type Behavior = {
    life: () => number,
    init: Init,
    gravity: number,
    friction: number,
    size: number,
    byAge: boolean,
    color?: () => V3,
    shrink?: boolean,
    fade?: boolean,
    rise?: number
};

const R = Math.random;

const base = (o: Partial<Behavior>): Behavior => ({
    life: () => 20 + R() * 20, init: "base", gravity: 0, friction: .98, size: 1, byAge: false, ...o
});

const flame = base({ life: () => 8 / (R() * .8 + .2) + 4, init: "direct", friction: .96, shrink: true });
const smoke = base({ life: () => 8 / (R() * .8 + .2), init: "base01", friction: .96, gravity: -.1, byAge: true, color: () => { const g = R() * .3; return [g, g, g]; } });
const spell = base({ life: () => 8 / (R() * .8 + .2), init: "spell", friction: .96, byAge: true });
const spark = base({ life: () => 60 + R() * 12, init: "direct", friction: .91, gravity: .0125, byAge: true, fade: true, size: .75 });

const TABLE: Record<string, Behavior> = {
    flame, soul_fire_flame: flame, copper_fire_flame: flame, small_flame: { ...flame, size: .5 },
    end_rod: spark,
    firework: { ...spark, life: () => 48 + R() * 12, gravity: .1 },
    totem_of_undying: { ...spark, friction: .6, gravity: 1.25, color: () => R() < .5 ? [.6 + R() * .2, .7 + R() * .3, .1] : [.1 + R() * .2, .4 + R() * .3, R() * .1] },
    dust: base({ life: () => 8 / (R() * .8 + .2), init: "base01", friction: .96, byAge: true, size: .75 }),
    dust_color_transition: base({ life: () => 8 / (R() * .8 + .2), init: "base01", friction: .96, byAge: true, size: .75 }),
    smoke, white_smoke: { ...smoke, color: () => [1, 1, 1] }, large_smoke: { ...smoke, size: 2.5 },
    cloud: base({ life: () => 8 / (R() * .8 + .3), init: "base01", friction: .96, gravity: -.1, byAge: true, size: 2.5, color: () => { const g = 1 - R() * .3; return [g, g, g]; } }),
    campfire_cosy_smoke: base({ life: () => 200 + R() * 80, init: "direct", friction: 1, gravity: -.0035, size: 3, fade: true }),
    campfire_signal_smoke: base({ life: () => 400 + R() * 80, init: "direct", friction: 1, gravity: -.0035, size: 3, fade: true }),
    happy_villager: base({ life: () => 20 / (R() * .8 + .2), init: "direct", friction: 1 }),
    composter: base({ life: () => 20 / (R() * .8 + .2), init: "direct", friction: 1 }),
    heart: base({ life: () => 16, init: "heart", friction: .86, size: 1.5 }),
    angry_villager: base({ life: () => 16, init: "heart", friction: .86, size: 1.5 }),
    note: base({ life: () => 6, init: "heart", friction: .66, size: 1.5 }),
    crit: base({ life: () => 6 / (R() * .8 + .6), init: "crit", friction: .7, gravity: .5, size: .75 }),
    enchanted_hit: base({ life: () => 6 / (R() * .8 + .6), init: "crit", friction: .7, gravity: .5, size: .75, color: () => [.4, .4, 1] }),
    portal: base({ life: () => 40 + R() * 10, init: "portal", friction: 1, color: () => { const k = R() * .6 + .4; return [k * .9, k * .3, k]; } }),
    reverse_portal: base({ life: () => 40 + R() * 10, init: "direct", friction: 1, color: () => { const k = R() * .6 + .4; return [k * .9, k * .3, k]; } }),
    enchant: base({ life: () => 30 + R() * 10, init: "enchant", friction: 1, color: () => { const k = R() * .6 + .4; return [k * .9, k * .9, k]; } }),
    witch: { ...spell, color: () => { const k = R() * .5 + .35; return [k, 0, k]; } },
    entity_effect: spell, effect: spell, instant_effect: spell,
    bubble: base({ life: () => 8 / (R() * .8 + .2), init: "base01", friction: .85, gravity: -.002 }),
    glow: base({ life: () => 8 / (R() * .8 + .2) + 10, init: "direct", friction: .96 }),
    electric_spark: base({ life: () => 8 / (R() * .8 + .2) + 10, init: "direct", friction: .96 }),
    snowflake: base({ life: () => 20 + R() * 20, init: "base01", friction: 1, gravity: .225 }),
    poof: { ...smoke, color: () => [1, 1, 1] },
    explosion: base({ life: () => 6 + R() * 4, init: "direct", friction: 1, byAge: true, size: 4 })
};

export function behavior(id: string) {
    return TABLE[id] ?? base({});
}

export type Live = {
    x: number, y: number, z: number, px: number, py: number, pz: number,
    vx: number, vy: number, vz: number, sx: number, sy: number, sz: number,
    age: number, life: number, size: number, b: Behavior, sprites: number, pick: number,
    c: V3, c2: V3 | null, alpha: number, kind: string
};

function gauss() {
    let u = 0, v = 0;
    while (u === 0) u = R();
    while (v === 0) v = R();
    return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * v);
}

function noteColor(f: number): V3 {
    const k = (o: number) => Math.max(0, Math.sin((f + o) * Math.PI * 2) * .65 + .35);
    return [k(0), k(1 / 3), k(2 / 3)];
}

function spawnOne(e: Emitter, at: V3, a: V3, sprites: number): Live {
    const b = behavior(e.particle);
    let vx = a[0], vy = a[1], vz = a[2];
    if (b.init === "base" || b.init === "base01" || b.init === "crit" || b.init === "spell") {
        let bx = a[0] + (R() * 2 - 1) * .4, by = a[1] + (R() * 2 - 1) * .4, bz = a[2] + (R() * 2 - 1) * .4;
        const d = (R() + R() + 1) * .15, l = Math.hypot(bx, by, bz) || 1;
        bx = bx / l * d * .4; by = by / l * d * .4 + .1; bz = bz / l * d * .4;
        if (b.init === "base") { vx = bx; vy = by; vz = bz; }
        else if (b.init === "base01") { vx = bx * .1 + a[0]; vy = by * .1 + a[1]; vz = bz * .1 + a[2]; }
        else if (b.init === "crit") { vx = bx * .1 + a[0] * .4; vy = by * .1 + a[1] * .4; vz = bz * .1 + a[2] * .4; }
        else { vx = bx; vy = by * .2; vz = bz; if (a[0] === 0 && a[2] === 0) { vx *= .1; vz *= .1; } }
    } else if (b.init === "heart") {
        vx = (R() * 2 - 1) * .004; vy = (R() * 2 - 1) * .004 + .1; vz = (R() * 2 - 1) * .004;
    } else if (b.init === "direct") {
        vx = a[0] + (R() * 2 - 1) * .001; vy = a[1] + (R() * 2 - 1) * .001; vz = a[2] + (R() * 2 - 1) * .001;
    }
    let c: V3 = b.color ? b.color() : [1, 1, 1];
    let c2: V3 | null = null;
    let scale = 1;
    if (e.particle === "dust" || e.particle === "dust_color_transition") {
        const k = R() * .4 + .6;
        c = rgb(e.color).map(v => v * k) as V3;
        if (e.particle === "dust_color_transition") c2 = rgb(e.color2).map(v => v * k) as V3;
        scale = Math.max(.01, Math.min(4, e.scale));
    } else if (e.particle === "entity_effect") c = rgb(e.color);
    else if (e.particle === "note") c = noteColor(a[0]);
    const life = Math.max(1, Math.floor(b.life() * (c2 || e.particle === "dust" ? Math.max(1, scale) : 1)));
    const size = .1 * (R() * .5 + .5) * 2 * b.size * scale;
    return {
        x: at[0], y: at[1], z: at[2], px: at[0], py: at[1], pz: at[2], vx, vy, vz, sx: at[0], sy: at[1], sz: at[2],
        age: 0, life, size, b, sprites, pick: Math.floor(R() * Math.max(1, sprites)), c, c2, alpha: 1, kind: e.particle
    };
}

export function emit(e: Emitter, sprites: number, out: Live[], cap: number) {
    for (const p of shapePoints(e)) {
        const at: V3 = [e.offset[0] + p[0], e.offset[1] + p[1], e.offset[2] + p[2]];
        const count = Math.max(0, Math.round(e.count));
        if (count === 0) {
            if (out.length < cap) out.push(spawnOne(e, at, [e.delta[0] * e.speed, e.delta[1] * e.speed, e.delta[2] * e.speed], sprites));
            continue;
        }
        for (let i = 0; i < count && out.length < cap; i++) {
            const pos: V3 = [at[0] + gauss() * e.delta[0], at[1] + gauss() * e.delta[1], at[2] + gauss() * e.delta[2]];
            out.push(spawnOne(e, pos, [gauss() * e.speed, gauss() * e.speed, gauss() * e.speed], sprites));
        }
    }
}

export function tick(list: Live[]) {
    let w = 0;
    for (const p of list) {
        p.px = p.x; p.py = p.y; p.pz = p.z;
        if (++p.age >= p.life) continue;
        const b = p.b;
        if (b.init === "portal") {
            let f = p.age / p.life;
            f = 1 - (-f + f * f * 2);
            p.x = p.sx + p.vx * f; p.y = p.sy + p.vy * f + (1 - f); p.z = p.sz + p.vz * f;
        } else if (b.init === "enchant") {
            let f = 1 - p.age / p.life;
            f = 1 - f; f *= f;
            p.x = p.sx + p.vx * (1 - f); p.y = p.sy + p.vy * (1 - f) - f * 1.2; p.z = p.sz + p.vz * (1 - f);
        } else {
            p.vy -= .04 * b.gravity;
            p.x += p.vx; p.y += p.vy; p.z += p.vz;
            if (p.y < 0) { p.y = 0; p.vy = 0; p.vx *= .7; p.vz *= .7; }
            p.vx *= b.friction; p.vy *= b.friction; p.vz *= b.friction;
        }
        list[w++] = p;
    }
    list.length = w;
}

export function spriteIndex(p: Live) {
    if (p.sprites <= 1) return 0;
    if (p.b.byAge) return Math.min(p.sprites - 1, Math.floor(p.age * (p.sprites - 1) / Math.max(1, p.life)));
    return p.pick % p.sprites;
}

export function visual(p: Live, t: number) {
    const k = Math.min(1, (p.age + t) / p.life);
    let size = p.size;
    if (p.b.shrink) size *= 1 - k * k * .5;
    let alpha = 1;
    if (p.b.fade && k > .5) alpha = 1 - (k - .5) * 2;
    const c = p.c2 ? [p.c[0] + (p.c2[0] - p.c[0]) * k, p.c[1] + (p.c2[1] - p.c[1]) * k, p.c[2] + (p.c2[2] - p.c[2]) * k] : p.c;
    return { size, alpha, c };
}

export function vanillaRunner(get: () => { emitters: Emitter[], interval: number }): Runner {
    let live: Live[] = [], clock = 0;
    return {
        reset() { live = []; clock = 0; },
        tick(sprites, cap) {
            tick(live);
            const { emitters, interval } = get();
            if (clock % Math.max(1, Math.round(interval)) === 0) {
                for (const e of emitters) if (!e.hidden) emit(e, sprites(e.particle), live, cap);
            }
            clock++;
        },
        count: () => live.length,
        read(i, t, o) {
            const p = live[i];
            o.x = p.px + (p.x - p.px) * t;
            o.y = p.py + (p.y - p.py) * t;
            o.z = p.pz + (p.z - p.pz) * t;
            const v = visual(p, t);
            o.size = v.size * 2;
            o.r = v.c[0]; o.g = v.c[1]; o.b = v.c[2]; o.a = v.alpha;
            o.kind = p.kind;
            o.sprite = spriteIndex(p);
            o.roll = 0;
        }
    };
}
