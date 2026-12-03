import { execSync } from "node:child_process";
import { copyFileSync, existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const TAURI = join(ROOT, "src-tauri");

function fail(message) {
    console.error("release: " + message);
    process.exit(1);
}

function args() {
    const out = {};
    const list = process.argv.slice(2);
    for (let i = 0; i < list.length; i++) {
        const m = /^--([a-z-]+)$/.exec(list[i]);
        if (!m) fail("unknown argument " + list[i]);
        out[m[1]] = list[i + 1];
        i++;
    }
    return out;
}

function deepMerge(a, b) {
    if (!b || typeof b !== "object" || Array.isArray(b)) return b;
    const out = { ...(a ?? {}) };
    for (const [k, v] of Object.entries(b)) out[k] = deepMerge(out[k], v);
    return out;
}

const opt = args();
const settingsFile = join(ROOT, "release.json");
if (!existsSync(settingsFile) && !opt["pubkey"]) fail("release.json not found. Create it with { \"repo\": \"<owner>/<public repo>\", \"pubkey\": \"<contents of the .pub key>\" }");
const release = existsSync(settingsFile) ? JSON.parse(readFileSync(settingsFile, "utf8")) : {};
const pubkey = opt["pubkey"] ?? release.pubkey;
const repo = release.repo;
if (!pubkey) fail("pubkey is empty in release.json");
if (!repo && !opt["endpoint"]) fail("repo is empty in release.json");
if (!process.env.TAURI_SIGNING_PRIVATE_KEY) fail("set TAURI_SIGNING_PRIVATE_KEY (path to the private key) and TAURI_SIGNING_PRIVATE_KEY_PASSWORD");

const conf = JSON.parse(readFileSync(join(TAURI, "tauri.conf.json"), "utf8"));
const cargo = /^version\s*=\s*"([^"]+)"/m.exec(readFileSync(join(TAURI, "Cargo.toml"), "utf8"))?.[1];
const pkg = JSON.parse(readFileSync(join(ROOT, "package.json"), "utf8")).version;
const extraFile = opt["extra-config"] ? JSON.parse(readFileSync(opt["extra-config"], "utf8")) : {};
const version = extraFile.version ?? conf.version;
if (!extraFile.version && (cargo !== version || pkg !== version)) fail(`versions differ: tauri.conf.json ${version}, Cargo.toml ${cargo}, package.json ${pkg}`);

const endpoint = opt["endpoint"] ?? `https://github.com/${repo}/releases/latest/download/latest.json`;
const downloadBase = opt["download-base"] ?? `https://github.com/${repo}/releases/download/v${version}`;
let extra = {
    bundle: { createUpdaterArtifacts: true },
    plugins: { updater: { pubkey, endpoints: [endpoint], windows: { installMode: "passive" } } }
};
extra = deepMerge(extra, extraFile);
const confFile = join(tmpdir(), `vmrm-release-${process.pid}.json`);
writeFileSync(confFile, JSON.stringify(extra, null, 2));

const run = (cmd, cwd = ROOT) => execSync(cmd, { cwd, stdio: "inherit", env: process.env });
run("node scripts/notices.mjs");
run("npx vmrm-plugin build ../defaultplugin");
run(`npx tauri build --config "${confFile}"`);

const target = process.env.CARGO_TARGET_DIR ? resolve(process.env.CARGO_TARGET_DIR) : join(TAURI, "target");
const nsis = join(target, "release", "bundle", "nsis");
const setup = readdirSync(nsis).find(f => f.endsWith("-setup.exe") && f.includes(`_${version}_`));
if (!setup || !existsSync(join(nsis, setup + ".sig"))) fail("installer or signature not found in " + nsis);
const signature = readFileSync(join(nsis, setup + ".sig"), "utf8").trim();

const out = opt["out"] ? resolve(opt["out"]) : join(ROOT, "release", version);
mkdirSync(out, { recursive: true });
copyFileSync(join(nsis, setup), join(out, setup));
const latest = {
    version,
    notes: opt["notes"] ?? "",
    pub_date: new Date().toISOString(),
    platforms: { "windows-x86_64": { signature, url: `${downloadBase}/${encodeURIComponent(setup)}` } }
};
writeFileSync(join(out, "latest.json"), JSON.stringify(latest, null, 2) + "\n");

console.log(`\nrelease files: ${out}`);
for (const f of readdirSync(out)) console.log("  " + f);
if (repo) console.log(`\nupload to https://github.com/${repo}/releases/new with tag v${version}:\n  ${setup}\n  latest.json`);
