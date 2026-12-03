import { useEffect, useMemo, useRef, useState } from "react";
import * as THREE from "three";
import { OrbitControls } from "three/examples/jsm/controls/OrbitControls.js";
import type { DocumentProps } from "vmrm-sdk";
import { activeLayer, DEFAULT_COLOR, K, MODEL_PREFIX, nextSeq, remember } from "./texture";
import { history } from "./runtime";
import { EMISSION, FILL, outlineCells, PEN, PICKER, SELECT_TOOLS, SHAPE_TOOLS, toolName, useBrushes } from "./brushes";
import { commitPixels, fillStroke, finishStroke, line, onLiveStroke, pickColor, startStroke, strokeCells, type Stroke } from "./paint";
import { selectionStore } from "./selection";
import { EditorKeys, ToolRadial, ToolStrip, toolHeld, useBrushWheel, useToolKeys, type RadialMode } from "./editorUi";
import { KeyActions } from "./actions";
import { useRecentColor } from "./CanvasDoc";
import { parseModel, type Geometry, type ModelEntry } from "./models";
import { groupOf, UvView } from "./UvView";
import { emitView, hiddenParts, modelSelection, onView, useModelSelection, type ViewCommand } from "./modelState";
import { polygonMask } from "./selection";
import { compositeLayers, compositeRegion, hexToValue, normalize, normalizeHex, sameLook, type Region, type Texture } from "./layers";
import { Icon, type IconName } from "./icons";
import type { PackData } from "./pack";
import { addTangents, applySky, materialSet, pbrMaterial, skyAt } from "./pbr";

const VERT = `
varying vec2 vUv;
varying vec3 vN;
void main() {
    vUv = uv;
    vN = normalize(normalMatrix * normal);
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
}`;

const FRAG = `
uniform sampler2D map;
uniform sampler2D hl;
uniform vec2 size;
uniform float missing;
varying vec2 vUv;
varying vec3 vN;
void main() {
    vec4 t = texture2D(map, vUv);
    float ck = mod(floor(vUv.x * size.x * 2.0) + floor(vUv.y * size.y * 2.0), 2.0);
    vec3 base = mix(vec3(0.42), vec3(0.52), ck);
    if (missing > 0.5) base = vec3(0.6, 0.25, 0.25);
    float l = 0.72 + 0.28 * abs(dot(normalize(vN), normalize(vec3(0.4, 1.0, 0.7))));
    vec3 c = mix(base, t.rgb, t.a) * l;
    float h = texture2D(hl, vUv).a;
    c = mix(c, vec3(1.0), h * 0.55);
    gl_FragColor = vec4(c, 1.0);
}`;

const D2 = Math.PI / 180;

type MapGl = { tex: THREE.DataTexture, w: number, h: number, layers: unknown, id: string | null };
type SlotGl = { tex: THREE.DataTexture, hl: THREE.DataTexture, mat: THREE.ShaderMaterial, pbr: THREE.ShaderMaterial, maps: Record<"spec" | "normal", MapGl>, w: number, h: number, layers: unknown, under: unknown };
type Gl = {
    renderer: THREE.WebGLRenderer, scene: THREE.Scene, camera: THREE.PerspectiveCamera, controls: OrbitControls,
    mesh: THREE.Mesh | null, slots: SlotGl[], triSlot: number[], triFace: number[], render: () => void, fitted: boolean, bg: THREE.Color
};

function disposeSlot(s: SlotGl) {
    s.tex.dispose();
    s.hl.dispose();
    s.mat.dispose();
    s.pbr.dispose();
    s.maps.spec.tex.dispose();
    s.maps.normal.tex.dispose();
}
type Hit = { slot: number, face: number, x: number, y: number };
type Painting = { strokes: Map<string, Stroke>, last: Hit | null, screen: [number, number] };

function dataTexture(w: number, h: number) {
    const t = new THREE.DataTexture(new Uint8Array(w * h * 4), w, h, THREE.RGBAFormat);
    t.magFilter = THREE.NearestFilter;
    t.minFilter = THREE.NearestFilter;
    t.generateMipmaps = false;
    t.flipY = false;
    t.colorSpace = THREE.NoColorSpace;
    t.needsUpdate = true;
    return t;
}

function frame(g: Gl, pos: number[], tris: number[] | null, dir: THREE.Vector3) {
    const box = new THREE.Box3();
    const v = new THREE.Vector3();
    const list = tris ?? Array.from({ length: pos.length / 9 }, (_, i) => i);
    for (const t of list) for (let k = 0; k < 3; k++) box.expandByPoint(v.set(pos[t * 9 + k * 3], pos[t * 9 + k * 3 + 1], pos[t * 9 + k * 3 + 2]));
    const sphere = box.getBoundingSphere(new THREE.Sphere());
    const radius = Math.max(sphere.radius, .01);
    const dist = radius / Math.sin(g.camera.fov * D2 / 2) * 1.15;
    g.controls.target.copy(sphere.center);
    g.camera.position.copy(sphere.center).add(dir.clone().normalize().multiplyScalar(dist));
    g.camera.near = Math.max(.001, dist / 200);
    g.camera.far = dist * 20;
    g.camera.updateProjectionMatrix();
    g.controls.update();
    g.render();
}

function fillRegion(t: THREE.DataTexture, st: Stroke, r: Region) {
    const buf = compositeRegion(st.layers, st.w, r);
    const out = t.image.data as Uint8Array;
    for (let j = 0; j < r.h; j++) {
        const o = ((r.y + j) * st.w + r.x) * 4, b = j * r.w * 4;
        for (let k = 0; k < r.w * 4; k++) out[o + k] = Math.round(buf[b + k] * 255);
    }
    t.needsUpdate = true;
}

function fillTexture(t: THREE.DataTexture, tex: Texture) {
    const buf = compositeLayers(tex.layers, tex.w, tex.h);
    const out = t.image.data as Uint8Array;
    for (let i = 0; i < out.length; i++) out[i] = Math.round(buf[i] * 255);
    t.needsUpdate = true;
}

export function ModelDoc(props: DocumentProps<PackData>) {
    const { data, setData, docId, shared, project } = props;
    const entry = (data.models ?? []).find(m => "model:" + m.id === docId)!;
    const parsed = useMemo<{ geo?: Geometry, error?: string }>(() => {
        try {
            return { geo: parseModel(entry.format, entry.source) };
        } catch (e) {
            return { error: e instanceof Error ? e.message : String(e) };
        }
    }, [entry.format, entry.source]);
    const geo = parsed.geo;
    const textures = useMemo(() => (geo?.slots ?? []).map(s => {
        const id = entry.bind[s.key];
        const raw = id ? data.textures.find(t => t.id === id) : undefined;
        return raw ? normalize(raw) : null;
    }), [geo, entry.bind, data.textures]);
    const pbrSets = useMemo(() => textures.map(t => t ? materialSet(data, t.path) : null), [textures, data.textures]);
    const [shader] = shared.use<boolean>(K.modelShader, false);
    const [night] = shared.use<boolean>(K.modelNight, false);
    const look = useRef({ shader, night });
    look.current = { shader, night };

    function applyLook(g: Gl) {
        const sky = skyAt(look.current.night ? .75 : .3, 35);
        g.slots.forEach(s => applySky(s.pbr, sky));
        if (g.mesh) g.mesh.material = g.slots.map(s => look.current.shader ? s.pbr : s.mat);
        g.renderer.setClearColor(look.current.shader ? sky.clear : g.bg);
    }

    const host = useRef<HTMLDivElement>(null);
    const gl = useRef<Gl | null>(null);
    const texRef = useRef(textures);
    texRef.current = textures;
    useEffect(() => onLiveStroke((st, r) => {
        const g = gl.current;
        if (!g) return;
        let hit = false;
        g.slots.forEach((s, i) => {
            for (const m of [s.maps.spec, s.maps.normal]) {
                if (m.id !== st.texId || m.w !== st.w || m.h !== st.h) continue;
                fillRegion(m.tex, st, r);
                hit = true;
            }
            if (texRef.current[i]?.id !== st.texId || s.w !== st.w || s.h !== st.h) return;
            fillRegion(s.tex, st, r);
            s.layers = st.layers;
            s.under = texRef.current[i]?.layers;
            hit = true;
        });
        if (hit) g.render();
    }), []);
    const painting = useRef<Painting | null>(null);
    const rightDown = useRef<[number, number] | null>(null);
    const prevTool = useRef(PEN);
    const [hover, setHover] = useState<Hit | null>(null);
    const [selected, setSelected] = useModelSelection(entry.id);
    const hiddenKey = (entry.hidden ?? []).join("\n");
    const hiddenMask = useMemo(() => geo ? hiddenParts(geo, entry.hidden) : new Uint8Array(0), [geo, hiddenKey]);
    const [uvOpen] = shared.use<boolean>(K.uvView, false);
    const [radial, setRadial] = useState<{ x: number, y: number, mode: RadialMode } | null>(null);
    const { brush, setting, tool, setTool } = useBrushes(shared);
    const [color, setColor] = shared.use<string>(K.color, DEFAULT_COLOR);
    const [maskEdit] = shared.use<boolean>(K.maskEdit, false);
    const rememberColor = useRecentColor(shared);
    const wheel = useBrushWheel(shared);
    useToolKeys(shared, "model", [...SELECT_TOOLS, ...SHAPE_TOOLS]);

    useEffect(() => {
        if (SELECT_TOOLS.includes(tool) || SHAPE_TOOLS.includes(tool) || tool === EMISSION) setTool(PEN);
        else if (tool !== PICKER) prevTool.current = tool;
    }, [tool]);

    useEffect(() => {
        const el = host.current!;
        const renderer = new THREE.WebGLRenderer({ antialias: true });
        renderer.outputColorSpace = THREE.LinearSRGBColorSpace;
        renderer.setPixelRatio(window.devicePixelRatio);
        const bg = new THREE.Color().setStyle(getComputedStyle(el).getPropertyValue("--subSubBackground").trim() || "#202020", THREE.LinearSRGBColorSpace);
        renderer.setClearColor(bg);
        renderer.domElement.style.display = "block";
        renderer.domElement.dataset.modelCanvas = "";
        el.appendChild(renderer.domElement);
        const scene = new THREE.Scene();
        const camera = new THREE.PerspectiveCamera(40, 1, .05, 2000);
        const controls = new OrbitControls(camera, renderer.domElement);
        controls.mouseButtons = { LEFT: null as unknown as THREE.MOUSE, MIDDLE: THREE.MOUSE.PAN, RIGHT: THREE.MOUSE.ROTATE };
        controls.enableDamping = false;
        let frame = 0;
        const render = () => {
            cancelAnimationFrame(frame);
            frame = requestAnimationFrame(() => renderer.render(scene, camera));
        };
        controls.addEventListener("change", render);
        const resize = () => {
            const w = el.clientWidth, h = el.clientHeight;
            if (!w || !h) return;
            renderer.setSize(w, h);
            camera.aspect = w / h;
            camera.updateProjectionMatrix();
            render();
        };
        const ro = new ResizeObserver(resize);
        ro.observe(el);
        gl.current = { renderer, scene, camera, controls, mesh: null, slots: [], triSlot: [], triFace: [], render, fitted: false, bg };
        resize();
        return () => {
            ro.disconnect();
            cancelAnimationFrame(frame);
            controls.dispose();
            gl.current?.mesh?.geometry.dispose();
            gl.current?.slots.forEach(disposeSlot);
            renderer.dispose();
            renderer.domElement.remove();
            gl.current = null;
        };
    }, []);

    useEffect(() => {
        const g = gl.current;
        if (!g) return;
        if (g.mesh) {
            g.scene.remove(g.mesh);
            g.mesh.geometry.dispose();
            g.mesh = null;
        }
        g.slots.forEach(disposeSlot);
        g.slots = [];
        if (!geo) return g.render();
        const order = geo.triSlot.map((_, i) => i).filter(t => !hiddenMask[geo.faces[geo.triFace[t]].part]).sort((a, b) => geo.triSlot[a] - geo.triSlot[b]);
        const pos = new Float32Array(order.length * 9), uv = new Float32Array(order.length * 6);
        order.forEach((t, k) => {
            pos.set(geo.pos.slice(t * 9, t * 9 + 9), k * 9);
            uv.set(geo.uv.slice(t * 6, t * 6 + 6), k * 6);
        });
        const bg = new THREE.BufferGeometry();
        bg.setAttribute("position", new THREE.BufferAttribute(pos, 3));
        bg.setAttribute("uv", new THREE.BufferAttribute(uv, 2));
        bg.computeVertexNormals();
        addTangents(bg);
        g.triSlot = order.map(t => geo.triSlot[t]);
        g.triFace = order.map(t => geo.triFace[t]);
        let start = 0;
        for (let s = 0; s < geo.slots.length; s++) {
            const count = g.triSlot.filter(x => x === s).length;
            if (count) bg.addGroup(start * 3, count * 3, s);
            start += count;
        }
        g.slots = geo.slots.map(() => {
            const tex = dataTexture(1, 1), hl = dataTexture(1, 1);
            const mat = new THREE.ShaderMaterial({
                vertexShader: VERT, fragmentShader: FRAG, side: THREE.DoubleSide,
                uniforms: { map: { value: tex }, hl: { value: hl }, size: { value: new THREE.Vector2(1, 1) }, missing: { value: 1 } }
            });
            const pbr = pbrMaterial(false);
            pbr.uniforms.albedoMap.value = tex;
            pbr.uniforms.hlMap.value = hl;
            pbr.uniforms.hasHl.value = 1;
            pbr.uniforms.missing.value = 1;
            const map = (): MapGl => ({ tex: dataTexture(1, 1), w: 1, h: 1, layers: null, id: null });
            return { tex, hl, mat, pbr, maps: { spec: map(), normal: map() }, w: 1, h: 1, layers: null, under: null };
        });
        g.mesh = new THREE.Mesh(bg, g.slots.map(s => s.mat));
        g.scene.add(g.mesh);
        applyLook(g);
        if (!g.fitted && order.length) {
            frame(g, geo.pos, null, new THREE.Vector3(.8, .55, 1));
            g.fitted = true;
        }
        g.render();
    }, [geo, hiddenMask]);

    useEffect(() => onView(cmd => {
        const g = gl.current;
        if (!g || !geo) return;
        const tris = geo.triFace.map((_, t) => t).filter(t => !hiddenMask[geo.faces[geo.triFace[t]].part]);
        const sel = new Set(modelSelection.get(entry.id));
        const picked = sel.size ? tris.filter(t => sel.has(geo.triFace[t])) : [];
        const use = picked.length ? picked : tris;
        if (!use.length) return;
        const dirs: Record<string, THREE.Vector3> = {
            front: new THREE.Vector3(0, 0, -1), back: new THREE.Vector3(0, 0, 1), right: new THREE.Vector3(1, 0, 0), left: new THREE.Vector3(-1, 0, 0),
            top: new THREE.Vector3(0, 1, .0001), bottom: new THREE.Vector3(0, -1, .0001), reset: new THREE.Vector3(.8, .55, 1)
        };
        const dir = cmd === "center" ? g.camera.position.clone().sub(g.controls.target) : dirs[cmd];
        frame(g, geo.pos, use, dir);
    }), [geo, hiddenMask, entry.id]);

    useEffect(() => {
        const g = gl.current;
        if (!g || !geo) return;
        let changed = false;
        textures.forEach((tex, i) => {
            const s = g.slots[i];
            if (!s) return;
            const set = pbrSets[i];
            for (const key of ["spec", "normal"] as const) {
                const t = set?.[key] ?? null;
                const m = s.maps[key];
                if (t && (m.w !== t.w || m.h !== t.h)) {
                    m.tex.dispose();
                    m.tex = dataTexture(t.w, t.h);
                    m.w = t.w;
                    m.h = t.h;
                    m.layers = null;
                }
                m.id = t?.id ?? null;
                if (t && m.layers !== t.layers) {
                    if (!(Array.isArray(m.layers) && sameLook(m.layers, t.layers))) fillTexture(m.tex, t);
                    m.layers = t.layers;
                    changed = true;
                }
                const u = key === "spec" ? s.pbr.uniforms.specMap : s.pbr.uniforms.normalMap;
                const has = key === "spec" ? s.pbr.uniforms.hasSpec : s.pbr.uniforms.hasNormal;
                if (u.value !== m.tex) { u.value = m.tex; changed = true; }
                if (has.value !== (t ? 1 : 0)) { has.value = t ? 1 : 0; changed = true; }
            }
            if (!tex) {
                if (s.layers !== null || s.mat.uniforms.missing.value !== 1) {
                    s.mat.uniforms.missing.value = 1;
                    s.pbr.uniforms.missing.value = 1;
                    s.layers = null;
                    changed = true;
                }
                return;
            }
            if (s.w !== tex.w || s.h !== tex.h) {
                s.tex.dispose();
                s.hl.dispose();
                s.tex = dataTexture(tex.w, tex.h);
                s.hl = dataTexture(tex.w, tex.h);
                s.w = tex.w;
                s.h = tex.h;
                s.layers = null;
                s.mat.uniforms.map.value = s.tex;
                s.mat.uniforms.hl.value = s.hl;
                s.pbr.uniforms.albedoMap.value = s.tex;
                s.pbr.uniforms.hlMap.value = s.hl;
                s.mat.uniforms.size.value.set(tex.w, tex.h);
            }
            s.mat.uniforms.missing.value = 0;
            s.pbr.uniforms.missing.value = 0;
            if (s.layers !== tex.layers && s.under !== tex.layers) {
                if (!(Array.isArray(s.layers) && sameLook(s.layers, tex.layers))) fillTexture(s.tex, tex);
                s.layers = tex.layers;
                s.under = null;
                changed = true;
            }
        });
        if (changed) g.render();
    });

    useEffect(() => {
        const g = gl.current;
        if (!g) return;
        applyLook(g);
        g.render();
    }, [shader, night]);

    const single = tool === FILL || tool === PICKER;
    useEffect(() => {
        const g = gl.current;
        if (!g) return;
        g.slots.forEach(s => {
            const d = s.hl.image.data as Uint8Array;
            if (d.some(v => v)) {
                d.fill(0);
                s.hl.needsUpdate = true;
            }
        });
        if (uvOpen && geo) {
            for (const i of selected) {
                const f = geo.faces[i];
                const s = f && g.slots[f.slot];
                if (!s || s.w <= 1) continue;
                const d = s.hl.image.data as Uint8Array;
                const m = polygonMask(s.w, s.h, f.poly.map(([u, v]) => [u * s.w, v * s.h] as [number, number]));
                for (let k = 0; k < m.length; k++) if (m[k]) d[k * 4 + 3] = Math.max(d[k * 4 + 3], 110);
                s.hl.needsUpdate = true;
            }
        }
        if (hover) {
            const s = g.slots[hover.slot];
            if (s && s.w > 1) {
                const d = s.hl.image.data as Uint8Array;
                const cells = single ? [[0, 0] as [number, number]] : outlineCells(brush, setting.size);
                for (const [dx, dy] of cells) {
                    const x = hover.x + dx, y = hover.y + dy;
                    if (x >= 0 && y >= 0 && x < s.w && y < s.h) d[(y * s.w + x) * 4 + 3] = 255;
                }
                s.hl.needsUpdate = true;
            }
        }
        g.render();
    }, [hover, brush, setting.size, single, geo, selected, uvOpen, textures]);

    function hitAt(clientX: number, clientY: number): Hit | null {
        const g = gl.current;
        if (!g?.mesh) return null;
        const r = g.renderer.domElement.getBoundingClientRect();
        const ndc = new THREE.Vector2((clientX - r.left) / r.width * 2 - 1, -((clientY - r.top) / r.height) * 2 + 1);
        const ray = new THREE.Raycaster();
        ray.setFromCamera(ndc, g.camera);
        const hit = ray.intersectObject(g.mesh, false)[0];
        if (!hit || hit.faceIndex == null || !hit.uv) return null;
        const slot = g.triSlot[hit.faceIndex];
        const s = g.slots[slot];
        const tex = textures[slot];
        if (!s || !tex) return { slot, face: g.triFace[hit.faceIndex], x: -1, y: -1 };
        const uvAttr = g.mesh.geometry.getAttribute("uv");
        let cu = 0, cv = 0;
        for (let k = 0; k < 3; k++) {
            cu += uvAttr.getX(hit.faceIndex * 3 + k) / 3;
            cv += uvAttr.getY(hit.faceIndex * 3 + k) / 3;
        }
        const u = hit.uv.x + (cu - hit.uv.x) * 1e-3, v = hit.uv.y + (cv - hit.uv.y) * 1e-3;
        const x = Math.max(0, Math.min(tex.w - 1, Math.floor(u * tex.w)));
        const y = Math.max(0, Math.min(tex.h - 1, Math.floor(v * tex.h)));
        return { slot, face: g.triFace[hit.faceIndex], x, y };
    }

    function strokeFor(p: Painting, slot: number) {
        const tex = textures[slot];
        if (!tex) return null;
        let st = p.strokes.get(tex.id);
        if (!st) {
            const layer = activeLayer(tex);
            remember(project.id, tex);
            st = startStroke({ brush, setting, tool, color: hexToValue(color), mask: layer.kind !== "normal" || maskEdit, layerId: layer.id, sel: selectionStore.get(tex.id) }, tex, layer);
            p.strokes.set(tex.id, st);
        }
        return st;
    }

    function selectSlot(slot: number) {
        const key = geo?.slots[slot]?.key;
        if (key && entry.slot !== key) setData(d => ({ ...d, models: (d.models ?? []).map(m => m.id === entry.id ? { ...m, slot: key } : m) }));
    }

    function stamp(p: Painting, h: Hit) {
        if (h.x < 0) return;
        const st = strokeFor(p, h.slot);
        if (!st) return;
        const prev = p.last;
        if (prev && prev.x === h.x && prev.y === h.y && prev.slot === h.slot) return;
        const connected = prev && prev.slot === h.slot && prev.face === h.face && Math.abs(prev.x - h.x) <= 4 && Math.abs(prev.y - h.y) <= 4;
        if (connected) strokeCells(st, line(prev!.x, prev!.y, h.x, h.y), true);
        else strokeCells(st, [[h.x, h.y]], false);
        p.last = h;
    }

    function down(e: React.PointerEvent<HTMLDivElement>) {
        if (e.button === 2) {
            rightDown.current = [e.clientX, e.clientY];
            return;
        }
        if (e.button !== 0) return;
        if (SELECT_TOOLS.includes(tool) || SHAPE_TOOLS.includes(tool) || tool === EMISSION) return;
        const h = hitAt(e.clientX, e.clientY);
        if (uvOpen && e.ctrlKey && geo) {
            if (!h) return setSelected([]);
            const group = groupOf(geo, h.face);
            selectSlot(h.slot);
            setSelected(e.shiftKey ? [...selected.filter(i => !group.includes(i)), ...(selected.includes(h.face) ? [] : group)] : group);
            return;
        }
        if (!h || h.x < 0) return;
        const tex = textures[h.slot]!;
        selectSlot(h.slot);
        if (tool === PICKER || e.altKey) {
            const picked = pickColor(tex, h.x, h.y);
            if (picked) setColor(picked);
            if (tool === PICKER && !toolHeld()) setTool(prevTool.current);
            return;
        }
        if (tool === PEN || tool === FILL) rememberColor();
        const p: Painting = { strokes: new Map(), last: null, screen: [e.clientX, e.clientY] };
        if (tool === FILL) {
            const st = strokeFor(p, h.slot);
            const out = st && fillStroke(st, h.x, h.y);
            if (st && out) commitPixels(setData, st.texId, st.layerId, st.mask, out);
            return;
        }
        (e.target as HTMLElement).setPointerCapture?.(e.pointerId);
        painting.current = p;
        stamp(p, h);
    }

    function move(e: React.PointerEvent<HTMLDivElement>) {
        const p = painting.current;
        if (p && e.buttons & 1) {
            const [sx, sy] = p.screen;
            const dist = Math.hypot(e.clientX - sx, e.clientY - sy);
            const steps = Math.max(1, Math.ceil(dist / 2));
            for (let k = 1; k <= steps; k++) {
                const h = hitAt(sx + (e.clientX - sx) * k / steps, sy + (e.clientY - sy) * k / steps);
                if (h) stamp(p, h);
                else p.last = null;
            }
            p.screen = [e.clientX, e.clientY];
        }
        const h = hitAt(e.clientX, e.clientY);
        const next = h && h.x >= 0 ? h : null;
        if (next?.x !== hover?.x || next?.y !== hover?.y || next?.slot !== hover?.slot) setHover(next);
    }

    function up(e: React.PointerEvent<HTMLDivElement>) {
        if (e.button === 2 && rightDown.current) {
            const [x, y] = rightDown.current;
            rightDown.current = null;
            if (Math.hypot(e.clientX - x, e.clientY - y) < 4) setRadial({ x: e.clientX, y: e.clientY, mode: e.ctrlKey ? "colors" : e.shiftKey ? "recent" : "tools" });
            return;
        }
        finishPainting();
    }

    function finishPainting() {
        const p = painting.current;
        painting.current = null;
        p?.strokes.forEach(st => finishStroke(setData, st));
    }

    const slotIndex = geo ? Math.max(0, geo.slots.findIndex(s => s.key === entry.slot)) : 0;
    const slotTex = geo ? textures[slotIndex] : null;
    const layer = slotTex ? activeLayer(slotTex) : null;

    return (
        <div style={{ height: "100%", width: "100%", display: "flex" }}>
            <ToolStrip shared={shared} screen="model" hide={[...SELECT_TOOLS, ...SHAPE_TOOLS, EMISSION]} />
            <div ref={wheel.ref} style={{ flex: 1, minWidth: 0, height: "100%", position: "relative", overflow: "hidden" }}>
                <div ref={host} data-model-view style={{ position: "absolute", inset: 0, cursor: "crosshair" }}
                    onPointerDown={down} onPointerMove={move} onPointerUp={up} onLostPointerCapture={finishPainting} onPointerLeave={() => setHover(null)} />
                {parsed.error && <div className="centerMessage" style={{ position: "absolute", inset: 0, color: "var(--danger)" }} data-model-error>{parsed.error}</div>}
                {wheel.hud}
                <EditorKeys shared={shared} />
                <div className="dim small" data-status style={{ position: "absolute", left: 10, bottom: 6, pointerEvents: "none" }}>
                    {toolName(tool)} · {brush.name} · {setting.size}px · {setting.opacity}%{layer ? " · " + layer.name : ""}{slotTex ? ` · ${slotTex.w}×${slotTex.h}` : ""} · {normalizeHex(color)}
                </div>
                {radial && <ToolRadial shared={shared} x={radial.x} y={radial.y} mode={radial.mode} hide={[...SELECT_TOOLS, ...SHAPE_TOOLS, EMISSION]} onClose={() => setRadial(null)} />}
            </div>
            {uvOpen && geo && (
                <div style={{ flex: 1, minWidth: 0, height: "100%" }}>
                    <UvView ctx={props} geo={geo} entry={entry} slot={slotIndex} tex={slotTex} selected={selected} setSelected={setSelected} hidden={hiddenMask} />
                </div>
            )}
        </div>
    );
}


export function ModelBar({ entry, remove, armed, shared }: {
    entry: ModelEntry, remove: () => void, armed: boolean, shared: DocumentProps<PackData>["shared"]
}) {
    const [uvOpen, setUvOpen] = shared.use<boolean>(K.uvView, false);
    const [shader, setShader] = shared.use<boolean>(K.modelShader, false);
    const [night, setNight] = shared.use<boolean>(K.modelNight, false);
    const toggle = (name: IconName, title: string, on: boolean, run: () => void, data: string) => (
        <div className={"barButton" + (on ? " chosen" : "")} title={title} onClick={run} data-action={data}
            style={on ? { backgroundColor: "var(--chosenWindowButtonBackground)" } : undefined}>
            <Icon name={name} size={12} color={on ? "var(--stressText)" : "var(--darkText)"} />
        </div>
    );
    const view = (name: IconName, title: string, cmd: ViewCommand) => (
        <div className="barButton" title={title} onClick={() => emitView(cmd)} data-action={"view-" + cmd}>
            <Icon name={name} size={12} color="var(--darkText)" />
        </div>
    );
    return (
        <div className="pageBar" style={{ paddingRight: 0, gap: 8 }}>
            <KeyActions map={{ "model.uvEditor": () => setUvOpen(!uvOpen), "model.shader": () => setShader(!shader), "model.night": { run: () => setNight(!night), enabled: () => shader }, "model.remove": remove }} />
            <Icon name="cube" size={12} color="var(--darkText)" />
            <span style={{ flex: 1, minWidth: 0, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{entry.name}</span>
            <div className="barRight" style={{ flexShrink: 0 }}>
                {view("crosshairs", "Center View (F)", "center")}
                {view("home", "Reset View (Home)", "reset")}
                {shader && toggle(night ? "moon" : "sun", night ? "Night" : "Day", false, () => setNight(!night), "model-night")}
                {toggle("lightbulb", "Shader View", shader, () => setShader(!shader), "model-shader")}
                <div className={"barButton" + (uvOpen ? " chosen" : "")} title="UV Editor" onClick={() => setUvOpen(!uvOpen)} data-action="uv-toggle"
                    style={uvOpen ? { backgroundColor: "var(--chosenWindowButtonBackground)" } : undefined}>
                    <Icon name="uvMap" size={12} color={uvOpen ? "var(--stressText)" : "var(--darkText)"} />
                </div>
                <div className={"barButton" + (armed ? " armed" : "")} title="Remove Model" onClick={remove} data-action="delete-model">
                    <Icon name={armed ? "check" : "trash"} size={12} color={armed ? "var(--danger)" : "var(--darkText)"} />
                </div>
            </div>
        </div>
    );
}

export function rememberModel(projectId: string, entry: ModelEntry) {
    const h = history(projectId, MODEL_PREFIX + entry.id);
    h.undo.push({ source: entry.source, seq: nextSeq() });
    if (h.undo.length > 100) h.undo.shift();
    h.redo = [];
}

export function setModelSource(setData: DocumentProps<PackData>["setData"], id: string, source: string) {
    setData(d => ({ ...d, models: (d.models ?? []).map(m => m.id === id ? { ...m, source } : m) }));
}

export function undoModel(ctx: Pick<DocumentProps<PackData>, "project" | "setData">, entry: ModelEntry, redo: boolean) {
    const h = history(ctx.project.id, MODEL_PREFIX + entry.id);
    const from = redo ? h.redo : h.undo, to = redo ? h.undo : h.redo;
    const top = from.pop() as { source: string } | undefined;
    if (!top) return;
    to.push({ source: entry.source, seq: nextSeq() });
    setModelSource(ctx.setData, entry.id, top.source);
}

export function useModelGeometry(entry: ModelEntry) {
    return useMemo(() => {
        try {
            return parseModel(entry.format, entry.source);
        } catch {
            return null;
        }
    }, [entry.format, entry.source]);
}

