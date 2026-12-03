import { compile, parse, type Ctx, type Fn } from "./molang";
import { hexRgb, sortedStops, type Ex, type SpecEntry, type Stop } from "./particleSpec";
import type { Runner } from "./runner";

const R = Math.random;
const RAD = Math.PI / 180;

type Compiled = {
    spec: SpecEntry,
    rate: Fn, lifetime: Fn, speed: Fn, offset: Fn[], radius: Fn, box: Fn[], dir: Fn[],
    life: Fn, accel: Fn[], drag: Fn, rotation: Fn, spin: Fn, size: Fn, rgba: Fn[],
    stops: Stop[], constant: [number, number, number]
};

type Particle = {
    x: number, y: number, z: number, px: number, py: number, pz: number,
    vx: number, vy: number, vz: number, age: number, lifetime: number,
    roll: number, oroll: number, size: number, r: number, g: number, b: number, a: number,
    sprite: number, stopped: boolean, ctx: Ctx
};

type EmitterState = { x: number, y: number, z: number, age: number, lifetime: number, pending: number, ctx: Ctx };

function fn(src: Ex): Fn {
    try {
        return compile(parse(src));
    } catch {
        return () => 0;
    }
}

function build(spec: SpecEntry): Compiled {
    return {
        spec,
        rate: fn(spec.rate), lifetime: fn(spec.lifetime), speed: fn(spec.speed), offset: spec.offset.map(fn), radius: fn(spec.radius),
        box: spec.box.map(fn), dir: spec.dir.map(fn), life: fn(spec.life), accel: spec.accel.map(fn), drag: fn(spec.drag),
        rotation: fn(spec.rotation), spin: fn(spec.spin), size: fn(spec.size), rgba: spec.rgba.map(fn),
        stops: sortedStops(spec.gradient.length ? spec.gradient : [{ t: 0, color: "#ffffff", alpha: 1 }]),
        constant: hexRgb(spec.color)
    };
}

function round(v: number) {
    return Number.isFinite(v) ? Math.floor(v + .5) : 0;
}

function gradient(c: Compiled, p: Particle) {
    const s = c.stops;
    const t = p.age / p.lifetime;
    const set = (x: Stop) => { const [r, g, b] = hexRgb(x.color); p.r = r; p.g = g; p.b = b; p.a = x.alpha; };
    if (s.length === 1 || t <= s[0].t) return set(s[0]);
    for (let i = 1; i < s.length; i++) {
        if (t <= s[i].t) {
            const A = s[i - 1], B = s[i];
            const span = B.t - A.t;
            const k = span > 0 ? (t - A.t) / span : 1;
            const ca = hexRgb(A.color), cb = hexRgb(B.color);
            p.r = ca[0] + (cb[0] - ca[0]) * k;
            p.g = ca[1] + (cb[1] - ca[1]) * k;
            p.b = ca[2] + (cb[2] - ca[2]) * k;
            p.a = A.alpha + (B.alpha - A.alpha) * k;
            return;
        }
    }
    set(s[s.length - 1]);
}

function update(c: Compiled, p: Particle) {
    p.ctx.particle_age = p.age / 20;
    p.ctx.particle_lifetime = p.lifetime / 20;
    p.size = c.size(p.ctx) / 2;
    if (c.spec.colorMode === "expression") {
        p.r = c.rgba[0](p.ctx); p.g = c.rgba[1](p.ctx); p.b = c.rgba[2](p.ctx); p.a = c.rgba[3](p.ctx);
    } else if (c.spec.colorMode === "gradient") gradient(c, p);
}

function fromAge(p: Particle, n: number) {
    p.sprite = n > 1 ? Math.min(n - 1, Math.floor(p.age * (n - 1) / p.lifetime)) : 0;
}

function create(c: Compiled, x: number, y: number, z: number, vx: number, vy: number, vz: number, sprites: number): Particle {
    const ctx: Ctx = { particle_age: 0, particle_lifetime: 0, particle_random_1: R(), particle_random_2: R(), particle_random_3: R(), particle_random_4: R() };
    const p: Particle = { x, y, z, px: x, py: y, pz: z, vx, vy, vz, age: 0, lifetime: 0, roll: 0, oroll: 0, size: 0, r: 1, g: 1, b: 1, a: 1, sprite: 0, stopped: false, ctx };
    p.lifetime = Math.max(1, round(c.life(ctx) * 20));
    p.ctx.particle_lifetime = p.lifetime / 20;
    p.roll = c.rotation(ctx) * RAD;
    p.oroll = p.roll;
    if (c.spec.colorMode === "constant") {
        [p.r, p.g, p.b] = c.constant;
        p.a = c.spec.alpha;
    }
    if (c.spec.frames === "age") fromAge(p, sprites);
    else p.sprite = Math.floor(R() * Math.max(1, sprites));
    update(c, p);
    return p;
}

function move(c: Compiled, p: Particle) {
    if (p.stopped) return;
    const d1 = p.vy;
    let dy = p.vy;
    if (c.spec.collide && (p.vx !== 0 || dy !== 0 || p.vz !== 0) && p.vx * p.vx + dy * dy + p.vz * p.vz < 10000 && p.y >= 0 && p.y + dy < 0) dy = -p.y;
    p.x += p.vx;
    p.y += dy;
    p.z += p.vz;
    if (Math.abs(d1) >= 1e-5 && Math.abs(dy) < 1e-5) p.stopped = true;
}

function step(c: Compiled, p: Particle, sprites: number) {
    p.px = p.x; p.py = p.y; p.pz = p.z;
    p.oroll = p.roll;
    if (p.age++ >= p.lifetime) return false;
    p.ctx.particle_age = p.age / 20;
    const drag = c.drag(p.ctx);
    p.vx += c.accel[0](p.ctx) / 400 - p.vx * drag / 20;
    p.vy += c.accel[1](p.ctx) / 400 - p.vy * drag / 20;
    p.vz += c.accel[2](p.ctx) / 400 - p.vz * drag / 20;
    const dx = p.vx, dy = p.vy, dz = p.vz;
    move(c, p);
    if (c.spec.collide && c.spec.expire && (Math.abs(p.x - p.px - dx) > 1e-5 || Math.abs(p.y - p.py - dy) > 1e-5 || Math.abs(p.z - p.pz - dz) > 1e-5)) return false;
    p.roll += c.spin(p.ctx) / 20 * RAD;
    if (c.spec.frames === "age") fromAge(p, sprites);
    update(c, p);
    return true;
}

function randomDir(): [number, number, number] {
    const u = R() * 2 - 1, a = R() * Math.PI * 2, w = Math.sqrt(1 - u * u);
    return [w * Math.cos(a), u, w * Math.sin(a)];
}

function spawn(c: Compiled, e: EmitterState, out: Particle[], sprites: number) {
    const s = c.spec, ctx = e.ctx;
    let px = 0, py = 0, pz = 0;
    if (s.shape === "sphere") {
        const [x, y, z] = randomDir();
        const d = s.surface ? c.radius(ctx) : c.radius(ctx) * Math.cbrt(R());
        px = x * d; py = y * d; pz = z * d;
    } else if (s.shape === "box") {
        const h = c.box.map(f => f(ctx));
        px = (R() * 2 - 1) * h[0]; py = (R() * 2 - 1) * h[1]; pz = (R() * 2 - 1) * h[2];
        if (s.surface) {
            const face = Math.floor(R() * 6), sign = face % 2 === 0 ? 1 : -1;
            if (face >> 1 === 0) px = sign * h[0];
            else if (face >> 1 === 1) py = sign * h[1];
            else pz = sign * h[2];
        }
    } else if (s.shape === "disc") {
        const a = R() * Math.PI * 2;
        const d = s.surface ? c.radius(ctx) : c.radius(ctx) * Math.sqrt(R());
        const u = Math.cos(a) * d, v = Math.sin(a) * d;
        if (s.axis === "x") { py = u; pz = v; } else if (s.axis === "z") { px = u; py = v; } else { px = u; pz = v; }
    }
    let dx = s.direction === "custom" ? c.dir[0](ctx) : px;
    let dy = s.direction === "custom" ? c.dir[1](ctx) : py;
    let dz = s.direction === "custom" ? c.dir[2](ctx) : pz;
    const len = Math.sqrt(dx * dx + dy * dy + dz * dz);
    if (len > 1e-9) { dx /= len; dy /= len; dz /= len; }
    else if (s.direction !== "custom") [dx, dy, dz] = randomDir();
    const speed = (s.direction === "inwards" ? -c.speed(ctx) : c.speed(ctx)) / 20;
    out.push(create(c, e.x + c.offset[0](ctx) + px, e.y + c.offset[1](ctx) + py, e.z + c.offset[2](ctx) + pz, dx * speed, dy * speed, dz * speed, sprites));
}

function newEmitter(c: Compiled): EmitterState {
    const ctx: Ctx = { emitter_age: 0, emitter_lifetime: 0, emitter_random_1: R(), emitter_random_2: R(), emitter_random_3: R(), emitter_random_4: R() };
    const e: EmitterState = { x: 0, y: 1, z: 0, age: 0, lifetime: 0, pending: 0, ctx };
    e.lifetime = Math.max(1, round(c.lifetime(ctx) * 20));
    return e;
}

function emitterTick(c: Compiled, e: EmitterState, out: Particle[], sprites: number, cap: number) {
    e.ctx.emitter_age = e.age / 20;
    e.ctx.emitter_lifetime = e.lifetime / 20;
    if (c.spec.rateMode === "instant") {
        if (e.age === 0) {
            const n = round(c.rate(e.ctx));
            for (let i = 0; i < n && out.length < cap; i++) spawn(c, e, out, sprites);
        }
    } else {
        const r = c.rate(e.ctx) / 20;
        e.pending += Number.isFinite(r) ? r : 0;
        while (e.pending >= 1) {
            e.pending -= 1;
            if (out.length < cap) spawn(c, e, out, sprites);
        }
    }
    if (++e.age >= e.lifetime) {
        if (!c.spec.loop) return false;
        e.age = 0;
    }
    return true;
}

export function specRunner(get: () => SpecEntry | null): Runner {
    let live: Particle[] = [];
    let emitter: EmitterState | null = null;
    let idle = 0;
    let compiled: Compiled | null = null;
    const current = () => {
        const s = get();
        if (!s) return null;
        if (!compiled || compiled.spec !== s) compiled = build(s);
        return compiled;
    };
    return {
        reset() { live = []; emitter = null; idle = 0; },
        tick(sprites, cap) {
            const c = current();
            if (!c) return;
            const n = sprites(c.spec.id);
            let w = 0;
            for (const p of live) if (step(c, p, n)) live[w++] = p;
            live.length = w;
            if (!emitter && idle-- <= 0) emitter = newEmitter(c);
            if (emitter && !emitterTick(c, emitter, live, n, cap)) {
                emitter = null;
                idle = 20;
            }
        },
        count: () => live.length,
        read(i, t, o) {
            const p = live[i];
            o.x = p.px + (p.x - p.px) * t;
            o.y = p.py + (p.y - p.py) * t;
            o.z = p.pz + (p.z - p.pz) * t;
            o.size = p.size * 2;
            o.r = p.r; o.g = p.g; o.b = p.b; o.a = Math.max(0, Math.min(1, p.a));
            o.kind = compiled?.spec.id ?? "";
            o.sprite = p.sprite;
            o.roll = p.oroll + (p.roll - p.oroll) * t;
        }
    };
}
