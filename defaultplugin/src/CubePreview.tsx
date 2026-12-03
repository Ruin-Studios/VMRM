import { useEffect, useRef } from "react";
import * as THREE from "three";
import { OrbitControls } from "three/examples/jsm/controls/OrbitControls.js";
import { SHADE } from "./canvasView";

export type Stamp = { v: number };

export function CubePreview({ source, stamp, w, h }: { source: HTMLCanvasElement | null, stamp: Stamp, w: number, h: number }) {
    const host = useRef<HTMLDivElement>(null);

    useEffect(() => {
        const el = host.current;
        if (!el || !source) return;
        const renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true });
        renderer.outputColorSpace = THREE.LinearSRGBColorSpace;
        renderer.setPixelRatio(window.devicePixelRatio);
        renderer.setClearColor(0x000000, 0);
        renderer.domElement.style.display = "block";
        renderer.domElement.dataset.cubeCanvas = "";
        el.appendChild(renderer.domElement);
        const scene = new THREE.Scene();
        const camera = new THREE.PerspectiveCamera(30, 1, .1, 100);
        camera.position.set(2.2, 1.8, 2.6);
        const controls = new OrbitControls(camera, renderer.domElement);
        controls.enablePan = false;
        controls.minDistance = 1.6;
        controls.maxDistance = 8;
        controls.mouseButtons = { LEFT: THREE.MOUSE.ROTATE, MIDDLE: THREE.MOUSE.DOLLY, RIGHT: THREE.MOUSE.ROTATE };
        controls.update();
        const tex = new THREE.CanvasTexture(source);
        tex.magFilter = THREE.NearestFilter;
        tex.minFilter = THREE.NearestFilter;
        tex.generateMipmaps = false;
        tex.colorSpace = THREE.NoColorSpace;
        const shades = [SHADE.east, SHADE.west, SHADE.up, SHADE.down, SHADE.south, SHADE.north];
        const mats = shades.map(s => new THREE.MeshBasicMaterial({ map: tex, color: new THREE.Color(s, s, s), alphaTest: .1, side: THREE.DoubleSide }));
        const geo = new THREE.BoxGeometry(1, 1, 1);
        const square = Math.min(1, w / h);
        const uv = geo.getAttribute("uv") as THREE.BufferAttribute;
        for (let i = 0; i < uv.count; i++) uv.setY(i, 1 - (1 - uv.getY(i)) * square);
        const cube = new THREE.Mesh(geo, mats);
        scene.add(cube);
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
        let raf = 0, seen = -1;
        const frame = () => {
            raf = requestAnimationFrame(frame);
            if (seen !== stamp.v) {
                seen = stamp.v;
                tex.needsUpdate = true;
            }
            renderer.render(scene, camera);
        };
        raf = requestAnimationFrame(frame);
        return () => {
            cancelAnimationFrame(raf);
            ro.disconnect();
            controls.dispose();
            geo.dispose();
            mats.forEach(m => m.dispose());
            tex.dispose();
            renderer.dispose();
            renderer.domElement.remove();
        };
    }, [source, w, h]);

    return (
        <div ref={host} data-cube onWheel={e => e.stopPropagation()} onPointerDown={e => e.stopPropagation()} style={{
            position: "absolute", right: 12, bottom: 30, width: 220, height: 220, zIndex: 2,
            border: "1px solid var(--subBorder)", backgroundColor: "var(--subSubBackground)", cursor: "grab"
        }} />
    );
}
