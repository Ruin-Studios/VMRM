import * as THREE from "three";
import { compositeLayers, compositeRegion, normalize, type Layer, type Region, type Texture } from "./layers";
import type { PackData } from "./pack";

const VERT = `
attribute vec3 tangent3;
attribute vec3 down3;
uniform float tile;
varying vec2 vUv;
varying vec3 vN;
varying vec3 vT;
varying vec3 vD;
varying vec3 vPos;
void main() {
    vUv = uv;
    mat3 m = mat3(modelMatrix);
    vN = normalize(m * normal);
    vT = normalize(m * tangent3);
    vD = normalize(m * down3);
    vec4 p = modelMatrix * vec4(position, 1.0);
    vPos = p.xyz;
    gl_Position = projectionMatrix * viewMatrix * p;
}`;

const FRAG = `
uniform sampler2D albedoMap;
uniform sampler2D specMap;
uniform sampler2D normalMap;
uniform float hasSpec;
uniform float hasNormal;
uniform float tile;
uniform vec3 sunDir;
uniform vec3 sunColor;
uniform vec3 skyColor;
uniform vec3 groundColor;
uniform float emissionGain;
uniform float missing;
uniform sampler2D hlMap;
uniform float hasHl;
varying vec2 vUv;
varying vec3 vN;
varying vec3 vT;
varying vec3 vD;
varying vec3 vPos;
const float PI = 3.14159265;

vec3 lin(vec3 c) { return pow(c, vec3(2.2)); }

vec3 metalF0(float g, vec3 albedo) {
    if (g < 230.5) return vec3(0.56, 0.57, 0.58);
    if (g < 231.5) return vec3(1.00, 0.71, 0.29);
    if (g < 232.5) return vec3(0.91, 0.92, 0.92);
    if (g < 233.5) return vec3(0.55, 0.56, 0.55);
    if (g < 234.5) return vec3(0.95, 0.64, 0.54);
    if (g < 235.5) return vec3(0.63, 0.63, 0.64);
    if (g < 236.5) return vec3(0.67, 0.64, 0.59);
    if (g < 237.5) return vec3(0.95, 0.93, 0.88);
    return albedo;
}

vec3 aces(vec3 x) {
    return clamp((x * (2.51 * x + 0.03)) / (x * (2.43 * x + 0.59) + 0.14), 0.0, 1.0);
}

void main() {
    vec2 uv = tile > 0.5 ? fract(vUv) : clamp(vUv, 0.0, 0.9999);
    vec4 a = texture2D(albedoMap, uv);
    if (missing > 0.5) a = vec4(0.6, 0.25, 0.25, 1.0);
    if (a.a < 0.1) discard;
    vec3 albedo = lin(a.rgb);
    vec4 s = hasSpec > 0.5 ? texture2D(specMap, uv) : vec4(0.0, 10.0 / 255.0, 0.0, 1.0);
    vec4 nm = hasNormal > 0.5 ? texture2D(normalMap, uv) : vec4(0.5, 0.5, 1.0, 1.0);
    vec3 N = normalize(vN);
    if (hasNormal > 0.5) {
        vec2 xy = nm.rg * 2.0 - 1.0;
        float z = sqrt(max(0.0, 1.0 - dot(xy, xy)));
        N = normalize(normalize(vT) * xy.x + normalize(vD) * xy.y + N * z);
    }
    float ao = hasNormal > 0.5 ? nm.b : 1.0;
    float rough = max(0.03, pow(1.0 - s.r, 2.0));
    float g = floor(s.g * 255.0 + 0.5);
    bool metal = g > 229.5;
    vec3 F0 = metal ? metalF0(g, albedo) : vec3(g / 255.0);
    float b = floor(s.b * 255.0 + 0.5);
    float sss = b > 64.5 ? (b - 65.0) / 190.0 : 0.0;
    float ea = floor(s.a * 255.0 + 0.5);
    float emission = ea < 254.5 ? ea / 254.0 : 0.0;

    vec3 V = normalize(cameraPosition - vPos);
    vec3 L = normalize(sunDir);
    vec3 H = normalize(L + V);
    float NdL = max(dot(N, L), 0.0);
    float NdV = max(dot(N, V), 0.001);
    float NdH = max(dot(N, H), 0.0);
    float VdH = max(dot(V, H), 0.0);
    float a2 = rough * rough;
    float dd = NdH * NdH * (a2 - 1.0) + 1.0;
    float D = a2 / (PI * dd * dd);
    float k = (rough + 1.0) * (rough + 1.0) / 8.0;
    float G = NdL / (NdL * (1.0 - k) + k) * NdV / (NdV * (1.0 - k) + k);
    vec3 F = F0 + (1.0 - F0) * pow(1.0 - VdH, 5.0);
    vec3 specular = D * G * F / max(4.0 * NdL * NdV, 0.001);
    vec3 kd = metal ? vec3(0.0) : (1.0 - F);
    float wrap = clamp((dot(N, L) + sss * 0.6) / (1.0 + sss * 0.6), 0.0, 1.0);
    float diffuseTerm = mix(NdL, wrap, sss);
    vec3 direct = (kd * albedo / PI * diffuseTerm + specular * NdL) * sunColor;
    vec3 hemi = mix(groundColor, skyColor, N.y * 0.5 + 0.5);
    vec3 ambient = kd * albedo * hemi * ao;
    vec3 R = reflect(-V, N);
    vec3 env = mix(groundColor, skyColor, smoothstep(-0.2, 0.6, R.y));
    vec3 Fe = F0 + (max(vec3(1.0 - rough), F0) - F0) * pow(1.0 - NdV, 5.0);
    vec3 reflection = env * Fe * (1.0 - rough * 0.8) * ao;
    vec3 emissive = albedo * emission * emissionGain;
    vec3 c = direct + ambient + reflection + emissive;
    vec3 outc = pow(aces(c), vec3(1.0 / 2.2));
    if (hasHl > 0.5) outc = mix(outc, vec3(1.0), texture2D(hlMap, uv).a * 0.55);
    gl_FragColor = vec4(outc, 1.0);
}`;

export type PbrMaps = { albedo: THREE.DataTexture, spec: THREE.DataTexture, normal: THREE.DataTexture };

export function dataTexture(w: number, h: number, wrap = false) {
    const t = new THREE.DataTexture(new Uint8Array(w * h * 4), w, h, THREE.RGBAFormat);
    t.magFilter = THREE.NearestFilter;
    t.minFilter = THREE.NearestFilter;
    t.generateMipmaps = false;
    t.flipY = false;
    t.colorSpace = THREE.NoColorSpace;
    if (wrap) t.wrapS = t.wrapT = THREE.RepeatWrapping;
    t.needsUpdate = true;
    return t;
}

export function fillLayers(t: THREE.DataTexture, layers: Layer[], w: number, h: number) {
    const buf = compositeLayers(layers, w, h);
    const out = t.image.data as Uint8Array;
    for (let i = 0; i < out.length; i++) out[i] = Math.round(buf[i] * 255);
    t.needsUpdate = true;
}

export function fillLayersRegion(t: THREE.DataTexture, layers: Layer[], w: number, r: Region) {
    const buf = compositeRegion(layers, w, r);
    const out = t.image.data as Uint8Array;
    for (let j = 0; j < r.h; j++) {
        const o = ((r.y + j) * w + r.x) * 4, b = j * r.w * 4;
        for (let k = 0; k < r.w * 4; k++) out[o + k] = Math.round(buf[b + k] * 255);
    }
    t.needsUpdate = true;
}

export function pbrMaterial(tile: boolean) {
    return new THREE.ShaderMaterial({
        vertexShader: VERT, fragmentShader: FRAG, side: THREE.DoubleSide,
        uniforms: {
            albedoMap: { value: null }, specMap: { value: null }, normalMap: { value: null },
            hasSpec: { value: 0 }, hasNormal: { value: 0 }, tile: { value: tile ? 1 : 0 }, missing: { value: 0 }, hlMap: { value: null }, hasHl: { value: 0 },
            sunDir: { value: new THREE.Vector3(.4, 1, .6) }, sunColor: { value: new THREE.Vector3(3, 3, 3) },
            skyColor: { value: new THREE.Vector3(.5, .6, .8) }, groundColor: { value: new THREE.Vector3(.2, .18, .15) },
            emissionGain: { value: 2 }
        }
    });
}

export function addTangents(g: THREE.BufferGeometry) {
    const pos = g.getAttribute("position"), uv = g.getAttribute("uv");
    const n = pos.count;
    const t = new Float32Array(n * 3), d = new Float32Array(n * 3);
    const p = [new THREE.Vector3(), new THREE.Vector3(), new THREE.Vector3()];
    const e1 = new THREE.Vector3(), e2 = new THREE.Vector3(), tv = new THREE.Vector3(), dv = new THREE.Vector3();
    for (let i = 0; i + 2 < n; i += 3) {
        for (let k = 0; k < 3; k++) p[k].fromBufferAttribute(pos, i + k);
        const du1 = uv.getX(i + 1) - uv.getX(i), dv1 = uv.getY(i + 1) - uv.getY(i);
        const du2 = uv.getX(i + 2) - uv.getX(i), dv2 = uv.getY(i + 2) - uv.getY(i);
        const det = du1 * dv2 - du2 * dv1;
        e1.subVectors(p[1], p[0]);
        e2.subVectors(p[2], p[0]);
        if (Math.abs(det) < 1e-12) {
            tv.copy(e1).normalize();
            dv.crossVectors(e1, e2).cross(e1).normalize();
        } else {
            const r = 1 / det;
            tv.copy(e1).multiplyScalar(dv2).addScaledVector(e2, -dv1).multiplyScalar(r).normalize();
            dv.copy(e2).multiplyScalar(du1).addScaledVector(e1, -du2).multiplyScalar(r).normalize();
        }
        for (let k = 0; k < 3; k++) {
            t.set([tv.x, tv.y, tv.z], (i + k) * 3);
            d.set([dv.x, dv.y, dv.z], (i + k) * 3);
        }
    }
    g.setAttribute("tangent3", new THREE.BufferAttribute(t, 3));
    g.setAttribute("down3", new THREE.BufferAttribute(d, 3));
}

export type Sky = { sunDir: THREE.Vector3, sunColor: THREE.Vector3, skyColor: THREE.Vector3, groundColor: THREE.Vector3, clear: THREE.Color };

export function skyAt(time: number, azimuth: number): Sky {
    const ang = time * Math.PI * 2;
    const h = Math.sin(ang);
    const day = THREE.MathUtils.smoothstep(h, -.12, .25);
    const dusk = Math.max(0, 1 - Math.abs(h) / .3) * (h > -.15 ? 1 : 0);
    const az = azimuth * Math.PI / 180;
    const up = h >= -.05 ? Math.max(h, .02) : Math.max(-h, .05);
    const across = Math.cos(ang) * (h >= -.05 ? 1 : -1);
    const dir = new THREE.Vector3(across * Math.cos(az), up, across * Math.sin(az)).normalize();
    const sunLight = new THREE.Vector3(2.6, 2.45, 2.2).multiplyScalar(day).add(new THREE.Vector3(1.6, .7, .3).multiplyScalar(dusk * .8));
    const moon = new THREE.Vector3(.10, .12, .2).multiplyScalar(1 - day);
    const sky = new THREE.Vector3(.45, .6, .85).multiplyScalar(day).add(new THREE.Vector3(.5, .3, .25).multiplyScalar(dusk * .4)).add(new THREE.Vector3(.015, .02, .04).multiplyScalar(1 - day));
    const ground = new THREE.Vector3(.2, .18, .15).multiplyScalar(day).add(new THREE.Vector3(.008, .008, .012).multiplyScalar(1 - day));
    const clear = new THREE.Color(sky.x * .6, sky.y * .6, sky.z * .6);
    return { sunDir: dir, sunColor: sunLight.add(moon), skyColor: sky, groundColor: ground, clear };
}

export function applySky(mat: THREE.ShaderMaterial, sky: Sky) {
    mat.uniforms.sunDir.value.copy(sky.sunDir);
    mat.uniforms.sunColor.value.copy(sky.sunColor);
    mat.uniforms.skyColor.value.copy(sky.skyColor);
    mat.uniforms.groundColor.value.copy(sky.groundColor);
}

export function baseTexturePath(path: string) {
    return path.replace(/_(s|n)$/, "");
}

export function materialSet(data: PackData, path: string) {
    const base = baseTexturePath(path);
    const find = (p: string) => { const raw = data.textures.find(t => t.path === p); return raw ? normalize(raw) : null; };
    return { albedo: find(base), spec: find(base + "_s"), normal: find(base + "_n") } as { albedo: Texture | null, spec: Texture | null, normal: Texture | null };
}
