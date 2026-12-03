import { execFileSync } from "node:child_process";
import { existsSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const OUT = join(ROOT, "src-tauri", "THIRD_PARTY_NOTICES.txt");
const LICENSE_FILE = /^(licen[cs]e|copying|notice)([-_.].*)?(\.(md|txt))?$/i;

function licenseTexts(dir) {
    if (!existsSync(dir)) return [];
    return readdirSync(dir)
        .filter(f => LICENSE_FILE.test(f))
        .sort()
        .map(f => readFileSync(join(dir, f), "utf8").replace(/\r\n/g, "\n").trim())
        .filter(Boolean);
}

function npmPackages() {
    const roots = [
        [join(ROOT, "package.json"), join(ROOT, "node_modules")],
        [join(ROOT, "..", "defaultplugin", "package.json"), join(ROOT, "..", "defaultplugin", "node_modules")]
    ];
    const seen = new Map();
    function visit(name, modules) {
        let dir = join(modules, name);
        let base = modules;
        while (!existsSync(join(dir, "package.json"))) {
            const up = dirname(dirname(base));
            const next = join(up, "node_modules");
            if (next === base) return;
            base = next;
            dir = join(base, name);
        }
        const pkg = JSON.parse(readFileSync(join(dir, "package.json"), "utf8"));
        const key = pkg.name + "@" + pkg.version;
        if (seen.has(key)) return;
        const license = typeof pkg.license === "string" ? pkg.license : pkg.license?.type ?? (pkg.licenses ?? []).map(l => l.type ?? l).join(" OR ");
        const repo = typeof pkg.repository === "string" ? pkg.repository : pkg.repository?.url ?? pkg.homepage ?? "";
        seen.set(key, { name: pkg.name, version: pkg.version, license: license || "UNKNOWN", source: repo.replace(/^git\+/, ""), texts: licenseTexts(dir) });
        for (const dep of Object.keys(pkg.dependencies ?? {})) visit(dep, join(dir, "node_modules"));
    }
    for (const [file, modules] of roots) {
        const pkg = JSON.parse(readFileSync(file, "utf8"));
        for (const dep of Object.keys(pkg.dependencies ?? {})) if (dep !== "vmrm-sdk") visit(dep, modules);
    }
    visit("@fortawesome/fontawesome-free", join(ROOT, "node_modules"));
    return [...seen.values()];
}

function cratePackages() {
    const cwd = join(ROOT, "src-tauri");
    const tree = execFileSync("cargo", ["tree", "-e", "normal", "--prefix", "none", "--target", "x86_64-pc-windows-msvc", "-f", "{p}"], { cwd, encoding: "utf8", maxBuffer: 64 << 20 });
    const wanted = new Set(tree.split("\n").map(l => l.replace(/\s*\(.*$/, "").trim()).filter(Boolean).map(l => l.replace(/ v/, "@")));
    const meta = JSON.parse(execFileSync("cargo", ["metadata", "--format-version", "1"], { cwd, encoding: "utf8", maxBuffer: 256 << 20 }));
    return meta.packages
        .filter(p => wanted.has(p.name + "@" + p.version) && p.name !== "vmrm")
        .map(p => ({ name: p.name, version: p.version, license: p.license ?? (p.license_file ? "see file" : "UNKNOWN"), source: p.repository ?? p.homepage ?? "", texts: licenseTexts(dirname(p.manifest_path)) }));
}

function render(groups) {
    const lines = [
        "VMRM uses the following third-party software.",
        "Icons: Font Awesome Free by Fonticons, Inc. (https://fontawesome.com), icons licensed under CC BY 4.0.",
        "Minecraft textures shown in VMRM are read at runtime from your own Minecraft installation and are not distributed with VMRM.",
        "VMRM is not an official Minecraft product and is not approved by or associated with Mojang or Microsoft.",
        ""
    ];
    for (const [title, list] of groups) {
        lines.push("=".repeat(72), title, "=".repeat(72), "");
        const byText = new Map();
        for (const p of list.sort((a, b) => a.name.localeCompare(b.name) || a.version.localeCompare(b.version))) {
            const text = p.texts.join("\n\n---\n\n");
            const k = p.license + "\u0000" + text;
            if (!byText.has(k)) byText.set(k, { license: p.license, text, names: [], sources: [] });
            byText.get(k).names.push(p.name + " " + p.version);
            if (!text && p.source) byText.get(k).sources.push(p.source);
        }
        for (const g of byText.values()) {
            lines.push("-".repeat(72), g.names.join(", "), "License: " + g.license, ...[...new Set(g.sources)].map(s => "Source: " + s), "");
            if (g.text) lines.push(g.text, "");
        }
    }
    return lines.join("\n") + "\n";
}

const npm = npmPackages();
const crates = cratePackages();
writeFileSync(OUT, render([["JavaScript packages", npm], ["Rust crates", crates]]));
const missing = [...npm, ...crates].filter(p => !p.texts.length).map(p => p.name + "@" + p.version + " (" + p.license + ")");
console.log(`notices: ${npm.length} npm, ${crates.length} crates -> ${OUT}`);
if (missing.length) console.log(`no license file (${missing.length}): ` + missing.join(", "));
