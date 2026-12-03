import { emit as emitExpr, constant, parse, check, type Lang, usesMth } from "./molang";

export type Ex = string;
export type V3x = [Ex, Ex, Ex];
export type SpecShape = "point" | "sphere" | "box" | "disc";
export type SpecAxis = "x" | "y" | "z";
export type Stop = { t: number, color: string, alpha: number };

export type SpecEntry = {
    kind: "spec", id: string, name: string,
    rateMode: "instant" | "steady", rate: Ex, lifetime: Ex, loop: boolean,
    shape: SpecShape, offset: V3x, radius: Ex, box: V3x, axis: SpecAxis, surface: boolean,
    direction: "outwards" | "inwards" | "custom", dir: V3x, speed: Ex,
    life: Ex, accel: V3x, drag: Ex, rotation: Ex, spin: Ex, size: Ex,
    colorMode: "constant" | "gradient" | "expression", color: string, alpha: number, gradient: Stop[], rgba: [Ex, Ex, Ex, Ex],
    textures: string[], frames: "random" | "age",
    collide: boolean, expire: boolean, translucent: boolean, glow: boolean
};

export const EMITTER_VARS = ["emitter_age", "emitter_lifetime", "emitter_random_1", "emitter_random_2", "emitter_random_3", "emitter_random_4"];
export const PARTICLE_VARS = ["particle_age", "particle_lifetime", "particle_random_1", "particle_random_2", "particle_random_3", "particle_random_4"];
export const SPEC_SHAPES: SpecShape[] = ["point", "sphere", "box", "disc"];

export function newSpec(id: string, name: string, texture: string | null): SpecEntry {
    return {
        kind: "spec", id, name,
        rateMode: "steady", rate: "20", lifetime: "2", loop: true,
        shape: "sphere", offset: ["0", "0", "0"], radius: "0.3", box: ["0.5", "0.5", "0.5"], axis: "y", surface: false,
        direction: "outwards", dir: ["0", "1", "0"], speed: "1.5",
        life: "math.random(0.8, 1.4)", accel: ["0", "2", "0"], drag: "1", rotation: "math.random(0, 360)", spin: "90",
        size: "0.2 * (1 - v.particle_age / v.particle_lifetime)",
        colorMode: "gradient", color: "#ffd27a", alpha: 1,
        gradient: [{ t: 0, color: "#fff3b0", alpha: 1 }, { t: .5, color: "#ff8a2a", alpha: 1 }, { t: 1, color: "#7a1a10", alpha: 0 }],
        rgba: ["1", "1", "1", "1"],
        textures: texture ? [texture] : [], frames: "random",
        collide: false, expire: false, translucent: true, glow: true
    };
}

export type SpecField = { key: string, src: Ex, scope: "emitter" | "particle" };

export function specFields(s: SpecEntry): SpecField[] {
    const e = (key: string, src: Ex): SpecField => ({ key, src, scope: "emitter" });
    const p = (key: string, src: Ex): SpecField => ({ key, src, scope: "particle" });
    const out = [e("rate", s.rate), e("lifetime", s.lifetime), e("speed", s.speed), ...s.offset.map((v, i) => e("offset-" + i, v))];
    if (s.shape === "sphere" || s.shape === "disc") out.push(e("radius", s.radius));
    if (s.shape === "box") out.push(...s.box.map((v, i) => e("box-" + i, v)));
    if (s.direction === "custom") out.push(...s.dir.map((v, i) => e("dir-" + i, v)));
    out.push(p("life", s.life), ...s.accel.map((v, i) => p("accel-" + i, v)), p("drag", s.drag), p("rotation", s.rotation), p("spin", s.spin), p("size", s.size));
    if (s.colorMode === "expression") out.push(...s.rgba.map((v, i) => p("rgba-" + i, v)));
    return out;
}

export function specErrors(s: SpecEntry) {
    const out = new Map<string, string>();
    for (const f of specFields(s)) {
        const err = check(f.src, f.scope === "emitter" ? EMITTER_VARS : PARTICLE_VARS);
        if (err) out.set(f.key, err);
    }
    return out;
}

export function pascal(name: string) {
    const p = name.split(/[^a-zA-Z0-9]+/).filter(Boolean).map(w => w[0].toUpperCase() + w.slice(1)).join("");
    return /^[0-9]/.test(p) ? "P" + p : p || "Particle";
}

export function constName(name: string) {
    const c = name.toUpperCase().replace(/[^A-Z0-9]+/g, "_").replace(/^_+|_+$/g, "");
    return /^[0-9]/.test(c) ? "P_" + c : c || "PARTICLE";
}

export function hexRgb(hex: string): [number, number, number] {
    const h = hex.replace("#", "");
    return [parseInt(h.slice(0, 2), 16) / 255, parseInt(h.slice(2, 4), 16) / 255, parseInt(h.slice(4, 6), 16) / 255];
}

export function sortedStops(stops: Stop[]) {
    return [...stops].sort((a, b) => a.t - b.t);
}

export type GenOptions = { lang: Lang, pkg: string, modid: string };
export type GenFile = { path: string, text: string };

const fmt = (v: number) => {
    const r = Math.round(v * 10000) / 10000;
    const s = String(Object.is(r, -0) ? 0 : r);
    return s.includes(".") ? s : s + ".0";
};

class Code {
    lines: string[] = [];
    depth = 0;
    line(s = "") {
        this.lines.push(s ? "    ".repeat(this.depth) + s : "");
        return this;
    }
    open(s: string) { this.line(s + " {"); this.depth++; return this; }
    close(s = "}") { this.depth--; this.line(s); return this; }
    text() { return this.lines.join("\n") + "\n"; }
}

function exprCode(src: Ex, lang: Lang, ref: (n: string) => string) {
    const n = parse(src);
    const c = constant(n);
    if (c !== null) return { code: fmt(c), node: n };
    return { code: emitExpr(n, lang, ref), node: n };
}

function particleRef() {
    return (n: string) => {
        if (n === "particle_age") return "(age / 20.0)";
        if (n === "particle_lifetime") return "(lifetime / 20.0)";
        const m = n.match(/^particle_random_(\d)$/);
        return m ? "r" + m[1] : "0.0";
    };
}

function emitterRef() {
    return (n: string) => {
        if (n === "emitter_age") return "(age / 20.0)";
        if (n === "emitter_lifetime") return "(lifetime / 20.0)";
        const m = n.match(/^emitter_random_(\d)$/);
        return m ? "r" + m[1] : "0.0";
    };
}

function f(lang: Lang, e: string) {
    if (/^-?\d+(\.\d+)?$/.test(e)) return lang === "kotlin" ? e + "f" : e + "F";
    return lang === "kotlin" ? `(${e}).toFloat()` : `(float) (${e})`;
}

function decl(lang: Lang, name: string, e: string, mutable = false) {
    return lang === "kotlin" ? `${mutable ? "var" : "val"} ${name} = ${e}` : `double ${name} = ${e};`;
}

function stmt(lang: Lang, s: string) {
    return lang === "kotlin" ? s : s + ";";
}

function imports(lang: Lang, list: string[]) {
    return [...new Set(list)].sort().map(i => lang === "kotlin" ? `import ${i}` : `import ${i};`);
}

function particleClass(s: SpecEntry, o: GenOptions, mth: { used: boolean }): string {
    const { lang } = o;
    const kt = lang === "kotlin";
    const cls = pascal(s.name) + "Particle";
    const ref = particleRef();
    const ex = (src: Ex) => {
        const r = exprCode(src, lang, ref);
        if (usesMth(r.node)) mth.used = true;
        return r.code;
    };
    const c = new Code();
    const imp = [
        "net.minecraft.client.multiplayer.ClientLevel", "net.minecraft.client.particle.Particle", "net.minecraft.client.particle.ParticleProvider",
        "net.minecraft.client.particle.ParticleRenderType", "net.minecraft.client.particle.SpriteSet", "net.minecraft.client.particle.TextureSheetParticle",
        "net.minecraft.core.particles.SimpleParticleType"
    ];
    const body = new Code();
    body.depth = 1;
    const st = (x: string) => body.line(stmt(lang, x));
    const tint = (r: string, g: string, b: string, a: string) => {
        st(`rCol = ${f(lang, r)}`);
        st(`gCol = ${f(lang, g)}`);
        st(`bCol = ${f(lang, b)}`);
        st(`alpha = ${f(lang, a)}`);
    };

    if (kt) {
        body.line(`private val r1 = random.nextDouble()`);
        body.line(`private val r2 = random.nextDouble()`);
        body.line(`private val r3 = random.nextDouble()`);
        body.line(`private val r4 = random.nextDouble()`);
        body.line();
        body.open("init");
        st("this.xd = xd");
        st("this.yd = yd");
        st("this.zd = zd");
    } else {
        body.line("private final SpriteSet sprites;");
        body.line("private final double r1 = random.nextDouble();");
        body.line("private final double r2 = random.nextDouble();");
        body.line("private final double r3 = random.nextDouble();");
        body.line("private final double r4 = random.nextDouble();");
        body.line();
        body.open(`public ${cls}(ClientLevel level, double x, double y, double z, double xd, double yd, double zd, SpriteSet sprites)`);
        st("super(level, x, y, z)");
        st("this.sprites = sprites");
        st("this.xd = xd");
        st("this.yd = yd");
        st("this.zd = zd");
    }
    st("lifetime = 0");
    st(kt ? `lifetime = Math.max(1, Math.round(${ex(s.life)} * 20.0).toInt())` : `lifetime = Math.max(1, (int) Math.round(${ex(s.life)} * 20.0))`);
    st(`hasPhysics = ${s.collide}`);
    st(`roll = ${f(lang, `Math.toRadians(${ex(s.rotation)})`)}`);
    st("oRoll = roll");
    if (s.colorMode === "constant") {
        const [r, g, b] = hexRgb(s.color);
        tint(fmt(r), fmt(g), fmt(b), fmt(s.alpha));
    }
    st(s.frames === "age" ? "setSpriteFromAge(sprites)" : "pickSprite(sprites)");
    st("update()");
    body.close();
    body.line();

    body.line(kt ? "override fun tick() {" : "@Override");
    if (!kt) body.line("public void tick() {");
    body.depth++;
    st("xo = x");
    st("yo = y");
    st("zo = z");
    st("oRoll = roll");
    body.open("if (age++ >= lifetime)");
    st("remove()");
    st("return");
    body.close();
    body.line(decl(lang, "drag", ex(s.drag)));
    st(`xd += ${ex(s.accel[0])} / 400.0 - xd * drag / 20.0`);
    st(`yd += ${ex(s.accel[1])} / 400.0 - yd * drag / 20.0`);
    st(`zd += ${ex(s.accel[2])} / 400.0 - zd * drag / 20.0`);
    if (s.collide && s.expire) {
        body.line(decl(lang, "dx", "xd"));
        body.line(decl(lang, "dy", "yd"));
        body.line(decl(lang, "dz", "zd"));
        st("move(xd, yd, zd)");
        body.open("if (Math.abs(x - xo - dx) > 1.0E-5 || Math.abs(y - yo - dy) > 1.0E-5 || Math.abs(z - zo - dz) > 1.0E-5)");
        st("remove()");
        st("return");
        body.close();
    } else {
        st("move(xd, yd, zd)");
    }
    st(`roll += ${f(lang, `Math.toRadians(${ex(s.spin)} / 20.0)`)}`);
    if (s.frames === "age") st("setSpriteFromAge(sprites)");
    st("update()");
    body.close();
    body.line();

    body.open(kt ? "private fun update()" : "private void update()");
    st(`quadSize = ${f(lang, `${ex(s.size)} / 2.0`)}`);
    if (s.colorMode === "expression") {
        tint(ex(s.rgba[0]), ex(s.rgba[1]), ex(s.rgba[2]), ex(s.rgba[3]));
    } else if (s.colorMode === "gradient") {
        const stops = sortedStops(s.gradient.length ? s.gradient : [{ t: 0, color: "#ffffff", alpha: 1 }]);
        const col = (x: Stop) => [...hexRgb(x.color), x.alpha].map(fmt);
        body.line(decl(lang, "t", kt ? "age.toDouble() / lifetime" : "(double) age / lifetime"));
        if (stops.length === 1) {
            const [r, g, b, a] = col(stops[0]);
            tint(r, g, b, a);
        } else {
            for (let i = 0; i <= stops.length; i++) {
                const head = i === 0 ? `if (t <= ${fmt(stops[0].t)})` : i === stops.length ? "else" : `else if (t <= ${fmt(stops[i].t)})`;
                if (i === 0) body.open(head); else { body.depth--; body.line(`} ${head} {`); body.depth++; }
                if (i === 0 || i === stops.length) {
                    const [r, g, b, a] = col(stops[i === 0 ? 0 : stops.length - 1]);
                    tint(r, g, b, a);
                } else {
                    const A = stops[i - 1], B = stops[i];
                    const ca = col(A), cb = col(B);
                    const span = B.t - A.t;
                    body.line(decl(lang, "k", span > 0 ? `(t - ${fmt(A.t)}) / ${fmt(span)}` : "1.0"));
                    const lerp = (j: number) => ca[j] === cb[j] ? ca[j] : `${ca[j]} + ${fmt(+cb[j] - +ca[j])} * k`;
                    tint(lerp(0), lerp(1), lerp(2), lerp(3));
                }
            }
            body.close();
        }
    }
    body.close();
    body.line();

    const render = s.translucent ? "PARTICLE_SHEET_TRANSLUCENT" : "PARTICLE_SHEET_OPAQUE";
    if (kt) {
        body.line(`override fun getRenderType(): ParticleRenderType = ParticleRenderType.${render}`);
        if (s.glow) {
            body.line();
            body.line("override fun getLightColor(partialTick: Float): Int = 15728880");
        }
        body.line();
        body.open("class Provider(private val sprites: SpriteSet) : ParticleProvider<SimpleParticleType>");
        body.line("override fun createParticle(type: SimpleParticleType, level: ClientLevel, x: Double, y: Double, z: Double, xd: Double, yd: Double, zd: Double): Particle =");
        body.line(`    ${cls}(level, x, y, z, xd, yd, zd, sprites)`);
        body.close();
    } else {
        body.line("@Override");
        body.open("public ParticleRenderType getRenderType()");
        st(`return ParticleRenderType.${render}`);
        body.close();
        if (s.glow) {
            body.line();
            body.line("@Override");
            body.open("protected int getLightColor(float partialTick)");
            st("return 15728880");
            body.close();
        }
        body.line();
        body.open("public static class Provider implements ParticleProvider<SimpleParticleType>");
        body.line("private final SpriteSet sprites;");
        body.line();
        body.open("public Provider(SpriteSet sprites)");
        st("this.sprites = sprites");
        body.close();
        body.line();
        body.line("@Override");
        body.open("public Particle createParticle(SimpleParticleType type, ClientLevel level, double x, double y, double z, double xd, double yd, double zd)");
        st(`return new ${cls}(level, x, y, z, xd, yd, zd, sprites)`);
        body.close();
        body.close();
    }

    if (mth.used) imp.push("net.minecraft.util.Mth");
    c.line(stmt(lang, `package ${o.pkg}`));
    c.line();
    imports(lang, imp).forEach(l => c.line(l));
    c.line();
    if (kt) c.line(`class ${cls}(level: ClientLevel, x: Double, y: Double, z: Double, xd: Double, yd: Double, zd: Double, private val sprites: SpriteSet) : TextureSheetParticle(level, x, y, z) {`);
    else c.line(`public class ${cls} extends TextureSheetParticle {`);
    c.lines.push(...body.lines);
    c.line("}");
    return c.text();
}

function emitterClass(s: SpecEntry, o: GenOptions): string {
    const { lang } = o;
    const kt = lang === "kotlin";
    const cls = pascal(s.name) + "Emitter";
    const mth = { used: false };
    const ref = emitterRef();
    const ex = (src: Ex) => {
        const r = exprCode(src, lang, ref);
        if (usesMth(r.node)) mth.used = true;
        return r.code;
    };
    const body = new Code();
    body.depth = 1;
    const st = (x: string) => body.line(stmt(lang, x));
    const v = (name: string, e: string, mutable = false) => body.line(decl(lang, name, e, mutable));

    if (kt) {
        ["r1", "r2", "r3", "r4"].forEach(r => body.line(`private val ${r} = random.nextDouble()`));
        if (s.rateMode === "steady") body.line("private var pending = 0.0");
        body.line();
        body.open("init");
    } else {
        ["r1", "r2", "r3", "r4"].forEach(r => body.line(`private final double ${r} = random.nextDouble();`));
        if (s.rateMode === "steady") body.line("private double pending;");
        body.line();
        body.open(`public ${cls}(ClientLevel level, double x, double y, double z)`);
        st("super(level, x, y, z)");
    }
    st("lifetime = 0");
    st(kt ? `lifetime = Math.max(1, Math.round(${ex(s.lifetime)} * 20.0).toInt())` : `lifetime = Math.max(1, (int) Math.round(${ex(s.lifetime)} * 20.0))`);
    body.close();
    body.line();

    body.line(kt ? "override fun tick() {" : "@Override");
    if (!kt) body.line("public void tick() {");
    body.depth++;
    if (s.rateMode === "instant") {
        body.open("if (age == 0)");
        v("count", ex(s.rate));
        body.open(kt ? "for (i in 0 until Math.round(count).toInt())" : "for (int i = 0; i < Math.round(count); i++)");
        st("spawn()");
        body.close();
        body.close();
    } else {
        st(`pending += ${ex(s.rate)} / 20.0`);
        body.open("while (pending >= 1.0)");
        st("pending -= 1.0");
        st("spawn()");
        body.close();
    }
    body.open("if (++age >= lifetime)");
    if (s.loop) st("age = 0");
    else st("remove()");
    body.close();
    body.close();
    body.line();

    body.open(kt ? "private fun spawn()" : "private void spawn()");
    v("px", "0.0", true);
    v("py", "0.0", true);
    v("pz", "0.0", true);
    const randomDir = () => {
        v("u", "random.nextDouble() * 2.0 - 1.0");
        v("a", "random.nextDouble() * Math.PI * 2.0");
        v("w", "Math.sqrt(1.0 - u * u)");
    };
    if (s.shape === "sphere") {
        randomDir();
        v("d", s.surface ? ex(s.radius) : `${ex(s.radius)} * Math.cbrt(random.nextDouble())`);
        st("px = w * Math.cos(a) * d");
        st("py = u * d");
        st("pz = w * Math.sin(a) * d");
    } else if (s.shape === "box") {
        v("hx", ex(s.box[0]));
        v("hy", ex(s.box[1]));
        v("hz", ex(s.box[2]));
        st("px = (random.nextDouble() * 2.0 - 1.0) * hx");
        st("py = (random.nextDouble() * 2.0 - 1.0) * hy");
        st("pz = (random.nextDouble() * 2.0 - 1.0) * hz");
        if (s.surface) {
            v("face", "random.nextInt(6)");
            v("sign", kt ? "if (face % 2 == 0) 1.0 else -1.0" : "face % 2 == 0 ? 1.0 : -1.0");
            if (kt) {
                body.open("when (face / 2)");
                body.line("0 -> px = sign * hx");
                body.line("1 -> py = sign * hy");
                body.line("else -> pz = sign * hz");
                body.close();
            } else {
                body.open("if (face / 2 == 0)");
                st("px = sign * hx");
                body.depth--; body.line("} else if (face / 2 == 1) {"); body.depth++;
                st("py = sign * hy");
                body.depth--; body.line("} else {"); body.depth++;
                st("pz = sign * hz");
                body.close();
            }
        }
    } else if (s.shape === "disc") {
        v("a", "random.nextDouble() * Math.PI * 2.0");
        v("d", s.surface ? ex(s.radius) : `${ex(s.radius)} * Math.sqrt(random.nextDouble())`);
        const [p, q] = s.axis === "x" ? ["py", "pz"] : s.axis === "z" ? ["px", "py"] : ["px", "pz"];
        st(`${p} = Math.cos(a) * d`);
        st(`${q} = Math.sin(a) * d`);
    }
    const custom = s.direction === "custom";
    v("dx", custom ? ex(s.dir[0]) : "px", true);
    v("dy", custom ? ex(s.dir[1]) : "py", true);
    v("dz", custom ? ex(s.dir[2]) : "pz", true);
    v("len", "Math.sqrt(dx * dx + dy * dy + dz * dz)");
    if (s.direction === "custom") {
        body.open("if (len > 1.0E-9)");
        st("dx /= len");
        st("dy /= len");
        st("dz /= len");
        body.close();
    } else {
        body.open("if (len > 1.0E-9)");
        st("dx /= len");
        st("dy /= len");
        st("dz /= len");
        body.depth--; body.line("} else {"); body.depth++;
        v("ru", "random.nextDouble() * 2.0 - 1.0");
        v("ra", "random.nextDouble() * Math.PI * 2.0");
        v("rw", "Math.sqrt(1.0 - ru * ru)");
        st("dx = rw * Math.cos(ra)");
        st("dy = ru");
        st("dz = rw * Math.sin(ra)");
        body.close();
    }
    v("speed", `${s.direction === "inwards" ? "-" : ""}${ex(s.speed)} / 20.0`);
    const at = (axis: string, i: number) => {
        const o = ex(s.offset[i]);
        return o === "0.0" ? `${axis} + p${axis}` : `${axis} + ${o} + p${axis}`;
    };
    st(`level.addParticle(ModParticles.${constName(s.name)}.get(), ${at("x", 0)}, ${at("y", 1)}, ${at("z", 2)}, dx * speed, dy * speed, dz * speed)`);
    body.close();
    body.line();

    if (kt) {
        body.open("class Provider : ParticleProvider<SimpleParticleType>");
        body.line("override fun createParticle(type: SimpleParticleType, level: ClientLevel, x: Double, y: Double, z: Double, xd: Double, yd: Double, zd: Double): Particle =");
        body.line(`    ${cls}(level, x, y, z)`);
        body.close();
    } else {
        body.open("public static class Provider implements ParticleProvider<SimpleParticleType>");
        body.line("@Override");
        body.open("public Particle createParticle(SimpleParticleType type, ClientLevel level, double x, double y, double z, double xd, double yd, double zd)");
        st(`return new ${cls}(level, x, y, z)`);
        body.close();
        body.close();
    }

    const imp = ["net.minecraft.client.multiplayer.ClientLevel", "net.minecraft.client.particle.NoRenderParticle", "net.minecraft.client.particle.Particle",
        "net.minecraft.client.particle.ParticleProvider", "net.minecraft.core.particles.SimpleParticleType"];
    if (mth.used) imp.push("net.minecraft.util.Mth");
    const c = new Code();
    c.line(stmt(lang, `package ${o.pkg}`));
    c.line();
    imports(lang, imp).forEach(l => c.line(l));
    c.line();
    c.line(kt ? `class ${cls}(level: ClientLevel, x: Double, y: Double, z: Double) : NoRenderParticle(level, x, y, z) {` : `public class ${cls} extends NoRenderParticle {`);
    c.lines.push(...body.lines);
    c.line("}");
    return c.text();
}

function registry(specs: SpecEntry[], o: GenOptions): string {
    const kt = o.lang === "kotlin";
    const c = new Code();
    c.line(stmt(o.lang, `package ${o.pkg}`));
    c.line();
    imports(o.lang, [
        "net.minecraft.core.particles.ParticleType", "net.minecraft.core.particles.SimpleParticleType", "net.minecraftforge.api.distmarker.Dist",
        "net.minecraftforge.eventbus.api.IEventBus", "net.minecraftforge.fml.loading.FMLEnvironment", "net.minecraftforge.registries.DeferredRegister",
        "net.minecraftforge.registries.ForgeRegistries", "net.minecraftforge.registries.RegistryObject"
    ]).forEach(l => c.line(l));
    c.line();
    if (kt) {
        c.open("object ModParticles");
        c.line(`const val MODID = "${o.modid}"`);
        c.line();
        c.line("@JvmField");
        c.line("val PARTICLE_TYPES: DeferredRegister<ParticleType<*>> = DeferredRegister.create(ForgeRegistries.PARTICLE_TYPES, MODID)");
        for (const s of specs) {
            c.line();
            c.line("@JvmField");
            c.line(`val ${constName(s.name)}: RegistryObject<SimpleParticleType> = PARTICLE_TYPES.register("${s.name}") { SimpleParticleType(false) }`);
            c.line();
            c.line("@JvmField");
            c.line(`val ${constName(s.name)}_EMITTER: RegistryObject<SimpleParticleType> = PARTICLE_TYPES.register("${s.name}_emitter") { SimpleParticleType(true) }`);
        }
        c.line();
        c.line("@JvmStatic");
        c.open("fun register(modBus: IEventBus)");
        c.line("PARTICLE_TYPES.register(modBus)");
        c.line("if (FMLEnvironment.dist == Dist.CLIENT) ModParticleProviders.register(modBus)");
        c.close();
        c.close();
    } else {
        c.open("public final class ModParticles");
        c.line(`public static final String MODID = "${o.modid}";`);
        c.line("public static final DeferredRegister<ParticleType<?>> PARTICLE_TYPES = DeferredRegister.create(ForgeRegistries.PARTICLE_TYPES, MODID);");
        for (const s of specs) {
            c.line(`public static final RegistryObject<SimpleParticleType> ${constName(s.name)} = PARTICLE_TYPES.register("${s.name}", () -> new SimpleParticleType(false));`);
            c.line(`public static final RegistryObject<SimpleParticleType> ${constName(s.name)}_EMITTER = PARTICLE_TYPES.register("${s.name}_emitter", () -> new SimpleParticleType(true));`);
        }
        c.line();
        c.open("private ModParticles()");
        c.close();
        c.line();
        c.open("public static void register(IEventBus modBus)");
        c.line("PARTICLE_TYPES.register(modBus);");
        c.line("if (FMLEnvironment.dist == Dist.CLIENT) ModParticleProviders.register(modBus);");
        c.close();
        c.close();
    }
    return c.text();
}

function providers(specs: SpecEntry[], o: GenOptions): string {
    const kt = o.lang === "kotlin";
    const c = new Code();
    c.line(stmt(o.lang, `package ${o.pkg}`));
    c.line();
    imports(o.lang, ["net.minecraftforge.client.event.RegisterParticleProvidersEvent", "net.minecraftforge.eventbus.api.EventPriority", "net.minecraftforge.eventbus.api.IEventBus"]).forEach(l => c.line(l));
    c.line();
    if (kt) {
        c.open("object ModParticleProviders");
        c.open("fun register(modBus: IEventBus)");
        c.line("modBus.addListener(EventPriority.NORMAL, false, RegisterParticleProvidersEvent::class.java) { onRegister(it) }");
        c.close();
        c.line();
        c.open("private fun onRegister(event: RegisterParticleProvidersEvent)");
        for (const s of specs) {
            const n = pascal(s.name), k = constName(s.name);
            c.line(`event.registerSpriteSet(ModParticles.${k}.get()) { sprites -> ${n}Particle.Provider(sprites) }`);
            c.line(`event.registerSpecial(ModParticles.${k}_EMITTER.get(), ${n}Emitter.Provider())`);
        }
        c.close();
        c.close();
    } else {
        c.open("public final class ModParticleProviders");
        c.open("private ModParticleProviders()");
        c.close();
        c.line();
        c.open("public static void register(IEventBus modBus)");
        c.line("modBus.addListener(EventPriority.NORMAL, false, RegisterParticleProvidersEvent.class, ModParticleProviders::onRegister);");
        c.close();
        c.line();
        c.open("private static void onRegister(RegisterParticleProvidersEvent event)");
        for (const s of specs) {
            const n = pascal(s.name), k = constName(s.name);
            c.line(`event.registerSpriteSet(ModParticles.${k}.get(), ${n}Particle.Provider::new);`);
            c.line(`event.registerSpecial(ModParticles.${k}_EMITTER.get(), new ${n}Emitter.Provider());`);
        }
        c.close();
        c.close();
    }
    return c.text();
}

export function specJson(s: SpecEntry, texturePath: (id: string) => string | null, modid: string) {
    const textures = s.textures.map(texturePath).filter((p): p is string => !!p && p.startsWith("particle/")).map(p => modid + ":" + p.slice("particle/".length));
    return JSON.stringify({ textures }, null, 2) + "\n";
}

export function generate(specs: SpecEntry[], o: GenOptions, texturePath: (id: string) => string | null): GenFile[] {
    const dir = `src/main/${o.lang}/${o.pkg.replaceAll(".", "/")}/`;
    const ext = o.lang === "kotlin" ? ".kt" : ".java";
    const out: GenFile[] = [];
    for (const s of specs) {
        out.push({ path: dir + pascal(s.name) + "Particle" + ext, text: particleClass(s, o, { used: false }) });
        out.push({ path: dir + pascal(s.name) + "Emitter" + ext, text: emitterClass(s, o) });
    }
    out.push({ path: dir + "ModParticles" + ext, text: registry(specs, o) });
    out.push({ path: dir + "ModParticleProviders" + ext, text: providers(specs, o) });
    for (const s of specs) out.push({ path: `src/main/resources/assets/${o.modid}/particles/${s.name}.json`, text: specJson(s, texturePath, o.modid) });
    return out;
}

export function hookLine(lang: Lang, pkg: string) {
    return lang === "kotlin" ? `${pkg}.ModParticles.register(MOD_BUS)` : `${pkg}.ModParticles.register(modEventBus);`;
}
