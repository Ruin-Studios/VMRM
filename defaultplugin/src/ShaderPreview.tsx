import { useEffect, useMemo, useRef, useState } from "react";
import * as THREE from "three";
import { OrbitControls } from "three/examples/jsm/controls/OrbitControls.js";
import { addTangents, applySky, dataTexture, fillLayers, fillLayersRegion, materialSet, pbrMaterial, skyAt } from "./pbr";
import { onLiveStroke } from "./paint";
import { Icon } from "./icons";
import type { PackData } from "./pack";
import { DEFAULT_ANIM, newLayer, uid, type Texture } from "./layers";
import { newLight } from "./light";
import type { DocumentProps } from "vmrm-sdk";

type Slot = { id: string | null, w: number, h: number, tex: THREE.DataTexture };
const KEYS = ["albedo", "spec", "normal"] as const;
type Key = typeof KEYS[number];

function geometry(kind: "cube" | "floor") {
    const g = (kind === "cube" ? new THREE.BoxGeometry(1, 1, 1) : new THREE.PlaneGeometry(3, 3).rotateX(-Math.PI / 2).translate(0, -.5, 0)).toNonIndexed();
    const uv = g.getAttribute("uv") as THREE.BufferAttribute;
    for (let i = 0; i < uv.count; i++) {
        const s = kind === "cube" ? 1 : 3;
        uv.setXY(i, uv.getX(i) * s, (1 - uv.getY(i)) * s);
    }
    g.computeVertexNormals();
    addTangents(g);
    return g;
}

function flatNormal(tex: Texture): Texture {
    const layer = { ...newLayer(tex.w, tex.h, "Layer 1"), px: new Array(tex.w * tex.h).fill(0x8080ffff) };
    return {
        id: crypto.randomUUID(), path: tex.path + "_n", w: tex.w, h: tex.h, layers: [layer], active: layer.id,
        frames: [{ id: uid(), layers: [layer], active: layer.id }], frame: 0, anim: { ...DEFAULT_ANIM }, animated: false
    };
}

export function ShaderPreview({ data, setData, path, bottom }: { data: PackData, setData: DocumentProps<PackData>["setData"], path: string, bottom: number }) {
    const host = useRef<HTMLDivElement>(null);
    const [time, setTime] = useState(.3);
    const set = useMemo(() => materialSet(data, path), [data.textures, path]);
    const slots = useRef<Record<Key, Slot> | null>(null);
    const mats = useRef<THREE.ShaderMaterial[]>([]);
    const scene = useRef<{ renderer: THREE.WebGLRenderer } | null>(null);
    const timeRef = useRef(time);
    timeRef.current = time;

    useEffect(() => {
        const el = host.current!;
        const renderer = new THREE.WebGLRenderer({ antialias: true });
        renderer.outputColorSpace = THREE.LinearSRGBColorSpace;
        renderer.setPixelRatio(window.devicePixelRatio);
        renderer.domElement.style.display = "block";
        renderer.domElement.dataset.shaderCanvas = "";
        el.appendChild(renderer.domElement);
        const sc = new THREE.Scene();
        const camera = new THREE.PerspectiveCamera(35, 1, .1, 100);
        camera.position.set(2.6, 1.9, 3.1);
        const controls = new OrbitControls(camera, renderer.domElement);
        controls.enablePan = false;
        controls.minDistance = 1.6;
        controls.maxDistance = 9;
        controls.target.set(0, -.1, 0);
        controls.mouseButtons = { LEFT: THREE.MOUSE.ROTATE, MIDDLE: THREE.MOUSE.DOLLY, RIGHT: THREE.MOUSE.ROTATE };
        controls.update();
        const make = (): Slot => ({ id: null, w: 1, h: 1, tex: dataTexture(1, 1) });
        slots.current = { albedo: make(), spec: make(), normal: make() };
        const cubeMat = pbrMaterial(false), floorMat = pbrMaterial(true);
        mats.current = [cubeMat, floorMat];
        const cube = new THREE.Mesh(geometry("cube"), cubeMat);
        const floor = new THREE.Mesh(geometry("floor"), floorMat);
        sc.add(cube, floor);
        const resize = () => {
            const cw = el.clientWidth, ch = el.clientHeight;
            if (!cw || !ch) return;
            renderer.setSize(cw, ch);
            camera.aspect = cw / ch;
            camera.updateProjectionMatrix();
        };
        const ro = new ResizeObserver(resize);
        ro.observe(el);
        resize();
        scene.current = { renderer };
        let raf = 0;
        const frame = () => {
            raf = requestAnimationFrame(frame);
            const sky = skyAt(timeRef.current, 35);
            mats.current.forEach(m => applySky(m, sky));
            renderer.setClearColor(sky.clear);
            renderer.render(sc, camera);
        };
        raf = requestAnimationFrame(frame);
        return () => {
            cancelAnimationFrame(raf);
            ro.disconnect();
            controls.dispose();
            cube.geometry.dispose();
            floor.geometry.dispose();
            mats.current.forEach(m => m.dispose());
            Object.values(slots.current ?? {}).forEach(s => s.tex.dispose());
            renderer.dispose();
            renderer.domElement.remove();
            scene.current = null;
        };
    }, []);

    useEffect(() => {
        const ss = slots.current;
        if (!ss) return;
        for (const key of KEYS) {
            const t: Texture | null = set[key];
            const s = ss[key];
            if (t && (s.w !== t.w || s.h !== t.h)) {
                s.tex.dispose();
                s.tex = dataTexture(t.w, t.h);
                s.w = t.w;
                s.h = t.h;
            }
            s.id = t?.id ?? null;
            if (t) fillLayers(s.tex, t.layers, t.w, t.h);
        }
        for (const m of mats.current) {
            m.uniforms.albedoMap.value = ss.albedo.tex;
            m.uniforms.specMap.value = ss.spec.tex;
            m.uniforms.normalMap.value = ss.normal.tex;
            m.uniforms.missing.value = set.albedo ? 0 : 1;
            m.uniforms.hasSpec.value = set.spec ? 1 : 0;
            m.uniforms.hasNormal.value = set.normal ? 1 : 0;
        }
    }, [set.albedo?.layers, set.spec?.layers, set.normal?.layers, set.albedo?.id, set.spec?.id, set.normal?.id]);

    useEffect(() => onLiveStroke((st, r) => {
        const ss = slots.current;
        if (!ss) return;
        for (const key of KEYS) {
            const s = ss[key];
            if (s.id === st.texId && s.w === st.w && s.h === st.h) fillLayersRegion(s.tex, st.layers, st.w, r);
        }
    }), []);

    const mapButton = (name: "lightbulb" | "mesh", suffix: string, have: Texture | null, make: (t: Texture) => Texture) => (
        <div className="barButton" data-action={"shader-map" + suffix} title={(have ? "" : "+ ") + suffix}
            onClick={() => {
                const base = set.albedo;
                if (have || !base) return;
                const made = make(base);
                setData(d => d.textures.some(t => t.path === made.path) ? d : { ...d, textures: [...d.textures, made] });
            }}
            style={{ width: 22, height: 22, display: "flex", alignItems: "center", justifyContent: "center", cursor: have ? "default" : "pointer" }}>
            <Icon name={name} size={11} color={have ? "var(--stressText)" : "var(--darkText)"} />
        </div>
    );
    const button = (name: "sun" | "moon", t: number) => (
        <div className="barButton" data-action={"shader-" + name} title={name === "sun" ? "Day" : "Night"} onClick={() => setTime(t)}
            style={{ width: 22, height: 22, display: "flex", alignItems: "center", justifyContent: "center", cursor: "pointer" }}>
            <Icon name={name} size={12} color={(name === "sun") === (Math.sin(time * Math.PI * 2) > -.05) ? "var(--stressText)" : "var(--darkText)"} />
        </div>
    );

    return (
        <div data-shader-preview onWheel={e => e.stopPropagation()} onPointerDown={e => e.stopPropagation()} style={{
            position: "absolute", right: 12, bottom, width: 280, height: 300, zIndex: 2, display: "flex", flexDirection: "column",
            border: "1px solid var(--subBorder)", backgroundColor: "var(--subSubBackground)"
        }}>
            <div ref={host} style={{ flex: 1, minHeight: 0, cursor: "grab" }} />
            <div style={{ display: "flex", alignItems: "center", gap: 4, height: 26, padding: "0 4px", borderTop: "1px solid var(--subBorder)" }}>
                {button("sun", .3)}
                {button("moon", .75)}
                <input type="range" min={0} max={1000} value={Math.round(time * 1000)} data-field="shader-time" title="Time"
                    onChange={e => setTime(+e.target.value / 1000)} style={{ flex: 1, minWidth: 0 }} />
                {mapButton("lightbulb", "_s", set.spec, newLight)}
                {mapButton("mesh", "_n", set.normal, flatNormal)}
            </div>
        </div>
    );
}
