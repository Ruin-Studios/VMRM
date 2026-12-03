import { useEffect, useRef } from "react";
import * as THREE from "three";
import { OrbitControls } from "three/examples/jsm/controls/OrbitControls.js";
import type { Out, Runner } from "./runner";

export type Sprite = { w: number, h: number, px: number[] };

const CAP = 8000;
const CELL = 32;
const COLS = 16;

const VERT = `
attribute float size;
attribute vec4 tint;
attribute vec4 rect;
attribute float roll;
varying vec4 vTint;
varying vec4 vRect;
varying float vRoll;
varying float vK;
uniform float scale;
void main() {
    vTint = tint;
    vRect = rect;
    vRoll = roll;
    vK = abs(roll) > 0.0001 ? 1.41421 : 1.0;
    vec4 mv = modelViewMatrix * vec4(position, 1.0);
    gl_PointSize = size * vK * scale / -mv.z;
    gl_Position = projectionMatrix * mv;
}`;

const FRAG = `
uniform sampler2D atlas;
varying vec4 vTint;
varying vec4 vRect;
varying float vRoll;
varying float vK;
void main() {
    vec2 c = gl_PointCoord - 0.5;
    float s = sin(vRoll), k = cos(vRoll);
    vec2 q = vec2(k * c.x - s * c.y, s * c.x + k * c.y) * vK + 0.5;
    if (q.x < 0.0 || q.x > 1.0 || q.y < 0.0 || q.y > 1.0) discard;
    vec2 uv = vRect.xy + q * vRect.zw;
    vec4 t = texture2D(atlas, uv);
    if (t.a * vTint.a < 0.1) discard;
    gl_FragColor = vec4(t.rgb * vTint.rgb, t.a * vTint.a);
}`;

type Atlas = { tex: THREE.CanvasTexture, rects: Map<string, [number, number, number, number][]> };

function buildAtlas(sets: Map<string, Sprite[]>): Atlas {
    const all = [...sets.values()].flat();
    const rows = Math.max(1, Math.ceil(all.length / COLS));
    const canvas = document.createElement("canvas");
    canvas.width = COLS * CELL;
    canvas.height = rows * CELL;
    const ctx = canvas.getContext("2d")!;
    const rects = new Map<string, [number, number, number, number][]>();
    let k = 0;
    for (const [key, list] of sets) {
        const out: [number, number, number, number][] = [];
        for (const s of list) {
            const w = Math.min(CELL, s.w), h = Math.min(CELL, s.h);
            const img = new ImageData(w, h);
            for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
                const v = s.px[y * s.w + x] >>> 0, o = (y * w + x) * 4;
                img.data[o] = v >>> 24; img.data[o + 1] = (v >>> 16) & 255; img.data[o + 2] = (v >>> 8) & 255; img.data[o + 3] = v & 255;
            }
            const cx = (k % COLS) * CELL, cy = Math.floor(k / COLS) * CELL;
            ctx.putImageData(img, cx, cy);
            out.push([cx / canvas.width, cy / canvas.height, w / canvas.width, h / canvas.height]);
            k++;
        }
        rects.set(key, out);
    }
    const tex = new THREE.CanvasTexture(canvas);
    tex.magFilter = THREE.NearestFilter;
    tex.minFilter = THREE.NearestFilter;
    tex.generateMipmaps = false;
    tex.flipY = false;
    tex.colorSpace = THREE.NoColorSpace;
    return { tex, rects };
}

function grid() {
    const g = new THREE.Group();
    const pts: number[] = [];
    for (let i = -4; i <= 4; i++) pts.push(i, 0, -4, i, 0, 4, -4, 0, i, 4, 0, i);
    const lines = new THREE.BufferGeometry();
    lines.setAttribute("position", new THREE.Float32BufferAttribute(pts, 3));
    g.add(new THREE.LineSegments(lines, new THREE.LineBasicMaterial({ color: 0x5a6068, transparent: true, opacity: .5 })));
    const box = new THREE.LineSegments(new THREE.EdgesGeometry(new THREE.BoxGeometry(1, 1, 1)), new THREE.LineBasicMaterial({ color: 0x8a9098 }));
    box.position.set(0, -.5, 0);
    g.add(box);
    const axes: [number[], number][] = [[[0, .001, 0, .6, .001, 0], 0xd9534f], [[0, .001, 0, 0, .001, .6], 0x4a90d9]];
    for (const [p, c] of axes) {
        const ge = new THREE.BufferGeometry();
        ge.setAttribute("position", new THREE.Float32BufferAttribute(p, 3));
        g.add(new THREE.LineSegments(ge, new THREE.LineBasicMaterial({ color: c })));
    }
    return g;
}

export function ParticlePreview({ runner, sprites, restart }: { runner: Runner, sprites: Map<string, Sprite[]>, restart: number }) {
    const host = useRef<HTMLDivElement>(null);
    const state = useRef({ runner, sprites, atlas: null as Atlas | null, dirty: true });
    state.current.runner = runner;
    if (state.current.sprites !== sprites) {
        state.current.sprites = sprites;
        state.current.dirty = true;
    }

    useEffect(() => {
        state.current.runner.reset();
    }, [restart, runner]);

    useEffect(() => {
        const el = host.current!;
        const renderer = new THREE.WebGLRenderer({ antialias: true });
        renderer.outputColorSpace = THREE.LinearSRGBColorSpace;
        renderer.setPixelRatio(window.devicePixelRatio);
        renderer.setClearColor(new THREE.Color().setStyle(getComputedStyle(el).getPropertyValue("--subSubBackground").trim() || "#202020", THREE.LinearSRGBColorSpace));
        renderer.domElement.style.display = "block";
        renderer.domElement.dataset.particleCanvas = "";
        el.appendChild(renderer.domElement);
        const scene = new THREE.Scene();
        scene.add(grid());
        const camera = new THREE.PerspectiveCamera(50, 1, .05, 500);
        camera.position.set(4, 3.5, 5);
        const controls = new OrbitControls(camera, renderer.domElement);
        controls.target.set(0, 1, 0);
        controls.mouseButtons = { LEFT: THREE.MOUSE.ROTATE, MIDDLE: THREE.MOUSE.DOLLY, RIGHT: THREE.MOUSE.PAN };
        controls.update();
        const geo = new THREE.BufferGeometry();
        const pos = new Float32Array(CAP * 3), size = new Float32Array(CAP), tint = new Float32Array(CAP * 4), rect = new Float32Array(CAP * 4), roll = new Float32Array(CAP);
        geo.setAttribute("position", new THREE.BufferAttribute(pos, 3).setUsage(THREE.DynamicDrawUsage));
        geo.setAttribute("size", new THREE.BufferAttribute(size, 1).setUsage(THREE.DynamicDrawUsage));
        geo.setAttribute("tint", new THREE.BufferAttribute(tint, 4).setUsage(THREE.DynamicDrawUsage));
        geo.setAttribute("rect", new THREE.BufferAttribute(rect, 4).setUsage(THREE.DynamicDrawUsage));
        geo.setAttribute("roll", new THREE.BufferAttribute(roll, 1).setUsage(THREE.DynamicDrawUsage));
        const o: Out = { x: 0, y: 0, z: 0, size: 0, r: 1, g: 1, b: 1, a: 1, kind: "", sprite: 0, roll: 0 };
        const count = (kind: string) => state.current.atlas?.rects.get(kind)?.length ?? 1;
        const mat = new THREE.ShaderMaterial({
            vertexShader: VERT, fragmentShader: FRAG, transparent: true, depthWrite: false,
            uniforms: { atlas: { value: null }, scale: { value: 1 } }
        });
        const points = new THREE.Points(geo, mat);
        points.frustumCulled = false;
        scene.add(points);
        const resize = () => {
            const w = el.clientWidth, h = el.clientHeight;
            if (!w || !h) return;
            renderer.setSize(w, h);
            camera.aspect = w / h;
            camera.updateProjectionMatrix();
            mat.uniforms.scale.value = h * renderer.getPixelRatio() / (2 * Math.tan(camera.fov * Math.PI / 360));
        };
        const ro = new ResizeObserver(resize);
        ro.observe(el);
        resize();
        let raf = 0, last = performance.now(), acc = 0;
        const frame = (now: number) => {
            raf = requestAnimationFrame(frame);
            const s = state.current;
            if (s.dirty) {
                s.atlas?.tex.dispose();
                s.atlas = buildAtlas(s.sprites);
                mat.uniforms.atlas.value = s.atlas.tex;
                s.dirty = false;
            }
            acc += Math.min(250, now - last);
            last = now;
            while (acc >= 50) {
                acc -= 50;
                s.runner.tick(count, CAP);
            }
            const t = acc / 50;
            const n = Math.min(CAP, s.runner.count());
            for (let i = 0; i < n; i++) {
                s.runner.read(i, t, o);
                pos[i * 3] = o.x;
                pos[i * 3 + 1] = o.y;
                pos[i * 3 + 2] = o.z;
                size[i] = o.size;
                tint[i * 4] = o.r; tint[i * 4 + 1] = o.g; tint[i * 4 + 2] = o.b; tint[i * 4 + 3] = o.a;
                const r = s.atlas?.rects.get(o.kind)?.[o.sprite] ?? [0, 0, 0, 0];
                rect[i * 4] = r[0]; rect[i * 4 + 1] = r[1]; rect[i * 4 + 2] = r[2]; rect[i * 4 + 3] = r[3];
                roll[i] = o.roll;
            }
            geo.setDrawRange(0, n);
            for (const k of ["position", "size", "tint", "rect", "roll"]) (geo.getAttribute(k) as THREE.BufferAttribute).needsUpdate = true;
            renderer.render(scene, camera);
            el.dataset.live = String(n);
        };
        raf = requestAnimationFrame(frame);
        return () => {
            cancelAnimationFrame(raf);
            ro.disconnect();
            controls.dispose();
            geo.dispose();
            mat.dispose();
            state.current.atlas?.tex.dispose();
            state.current.atlas = null;
            state.current.dirty = true;
            renderer.dispose();
            renderer.domElement.remove();
        };
    }, []);

    return <div ref={host} data-particle-view style={{ position: "absolute", inset: 0 }} />;
}
