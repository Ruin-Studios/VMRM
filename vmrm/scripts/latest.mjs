import { existsSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");

function fail(message) {
    console.error("latest: " + message);
    process.exit(1);
}

const opt = {};
const list = process.argv.slice(2);
for (let i = 0; i < list.length; i += 2) {
    const m = /^--([a-z-]+)$/.exec(list[i]);
    if (!m || list[i + 1] === undefined) fail("usage: node scripts/latest.mjs --url <installer url> [--notes <text>] [--version <x.y.z>] [--out <file>]");
    opt[m[1]] = list[i + 1];
}
if (!opt.url) fail("--url is required");
if (!/^https:\/\//.test(opt.url)) fail("--url must start with https://");

const version = opt.version ?? JSON.parse(readFileSync(join(ROOT, "src-tauri", "tauri.conf.json"), "utf8")).version;
const dir = join(ROOT, "release", version);
if (!existsSync(dir)) fail(`${dir} not found. Run scripts/release.mjs first`);
const sig = readdirSync(dir).find(f => f.endsWith("-setup.exe.sig"));
if (!sig) fail("signature not found in " + dir);

const latest = {
    version,
    notes: opt.notes ?? "",
    pub_date: new Date().toISOString(),
    platforms: { "windows-x86_64": { signature: readFileSync(join(dir, sig), "utf8").trim(), url: opt.url } }
};
const out = opt.out ? resolve(opt.out) : join(ROOT, "..", "latest.json");
writeFileSync(out, JSON.stringify(latest, null, 2) + "\n");
console.log("wrote " + out);
