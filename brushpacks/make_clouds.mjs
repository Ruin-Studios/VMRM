import { writeFileSync } from "node:fs";

const TYPE = `type Cell = { x: number, y: number, px: number, py: number, size: number, r: number, d: number, rand: number, seed: number };

`;
const BAYER = `const BAYER = [0, 8, 2, 10, 12, 4, 14, 6, 3, 11, 1, 9, 15, 7, 13, 5];
const bayer = (x: number, y: number) => (BAYER[(y & 3) * 4 + (x & 3)] + 0.5) / 16;

`;

const brushes = [
    {
        group: "Cloud", name: "Puff", lang: "js", size: 12, spacing: 35,
        script: `export default (v) => {
    const a = Math.atan2(v.y, v.x);
    const lump = noise(Math.cos(a) * 1.8 + (v.seed % 97), Math.sin(a) * 1.8, 1);
    const edge = v.r * (0.74 + 0.3 * lump);
    return v.d <= edge + 0.5 ? 1 : 0;
};
`
    },
    {
        group: "Cloud", name: "Cumulus", lang: "js", size: 18, spacing: 60,
        script: `export default (v) => {
    if (v.y > v.r * 0.45) return 0;
    for (let i = 0; i < 5; i++) {
        const cx = (hash(v.seed, i, 1) - 0.5) * v.r * 1.2;
        const cy = (hash(v.seed, i, 2) - 0.65) * v.r * 0.7;
        const cr = v.r * (0.32 + 0.3 * hash(v.seed, i, 3));
        if (Math.hypot(v.x - cx, v.y - cy) <= cr + 0.3) return 1;
    }
    return 0;
};
`
    },
    {
        group: "Cloud", name: "Fluff Edge", lang: "ts", size: 14,
        script: TYPE + BAYER + `export default function (v: Cell): number {
    const t = 1 - v.d / (v.r + 0.5);
    if (t <= 0) return 0;
    const soft = smoothstep(0, 0.65, t) + (fbm(v.px / 3, v.py / 3, 3) - 0.5) * 0.35;
    return soft > bayer(v.px, v.py) ? 1 : 0;
}
`
    },
    {
        group: "Cloud", name: "Wisp", lang: "js", size: 16, spacing: 25,
        script: `export default (v) => {
    const e = (v.x / (v.r + 0.5)) ** 2 + (v.y / (v.r * 0.3 + 0.5)) ** 2;
    if (e > 1) return 0;
    return noise(v.px / 2.5, v.py * 1.6, 3) > 0.24 + e * 0.4 ? 1 : 0;
};
`
    },
    {
        group: "Cloud", name: "Highlight", lang: "ts", size: 12, spacing: 50,
        script: TYPE + `export default function (v: Cell): number {
    if (v.d > v.r + 0.5) return 0;
    const inner = Math.hypot(v.x - v.r * 0.3, v.y - v.r * 0.4) <= v.r * 0.92;
    return inner ? 0 : 1;
}
`
    },
    {
        group: "Cloud", name: "Underside", lang: "ts", size: 12, spacing: 50,
        script: TYPE + `export default function (v: Cell): number {
    if (v.d > v.r + 0.5 || v.y < 0) return 0;
    const inner = Math.hypot(v.x + v.r * 0.15, v.y + v.r * 0.45) <= v.r * 0.95;
    return inner ? 0 : 1;
}
`
    },
    {
        group: "Carve", name: "Scallop Bite", lang: "js", size: 14, spacing: 60,
        script: `export default (v) => {
    const a = Math.atan2(v.y, v.x);
    const lobes = 5 + (v.seed % 3);
    const edge = v.r * (0.68 + 0.32 * Math.abs(Math.sin(a * lobes / 2 + v.seed)));
    return v.d <= edge + 0.5 ? 1 : 0;
};
`
    },
    {
        group: "Carve", name: "Nibble", lang: "js", size: 10, spacing: 30,
        script: `export default (v) => {
    if (v.d > v.r + 0.5) return 0;
    const edge = v.d / (v.r + 0.5);
    return hash(v.px, v.py, v.seed) < 0.12 + 0.55 * edge * edge ? 1 : 0;
};
`
    },
    {
        group: "Carve", name: "Dither Fade", lang: "ts", size: 16,
        script: TYPE + BAYER + `export default function (v: Cell): number {
    if (Math.abs(v.x) > v.r + 0.5 || Math.abs(v.y) > v.r + 0.5) return 0;
    const t = (v.y + v.r) / (2 * v.r + 1);
    return t > bayer(v.px, v.py) ? 1 : 0;
}
`
    },
    {
        group: "Carve", name: "Flat Cut", lang: "js", size: 16,
        script: `export default (v) => v.y >= 0 && Math.abs(v.x) <= v.r + 0.5 ? 1 : 0;
`
    },
    {
        group: "Carve", name: "Soft Erode", lang: "ts", size: 12, opacity: 60,
        script: TYPE + `export default function (v: Cell): number {
    const t = 1 - v.d / (v.r + 0.5);
    if (t <= 0) return 0;
    return clamp(t * 1.4 * (0.6 + 0.4 * fbm(v.px / 2, v.py / 2, 2)));
}
`
    }
];

const pack = {
    format: "vmrm-brushpack",
    version: 1,
    name: "Clouds",
    brushes: brushes.map(b => ({
        format: "vmrm-brush", version: 1, name: b.name, shape: "circle", script: b.script, lang: b.lang,
        size: b.size, opacity: b.opacity ?? 100, ...(b.spacing ? { spacing: b.spacing } : {}), overlap: false, group: b.group
    }))
};

writeFileSync(process.argv[2], JSON.stringify(pack, null, 2) + "\n");
console.log("brushes", pack.brushes.length);
