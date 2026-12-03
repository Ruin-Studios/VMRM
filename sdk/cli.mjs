#!/usr/bin/env node
import { createRequire } from "node:module";
import { existsSync, mkdirSync, readFileSync, writeFileSync, cpSync, rmSync } from "node:fs";
import { dirname, join, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { homedir } from "node:os";
import { validateManifest, SDK_VERSION, PERMISSIONS } from "./shared.mjs";

const SDK_DIR = dirname(fileURLToPath(import.meta.url));
const APP_ID = "VMRM";

const REACT_EXPORTS = [
    "Children", "Component", "Fragment", "Profiler", "PureComponent", "StrictMode", "Suspense",
    "cloneElement", "createContext", "createElement", "createRef", "forwardRef", "isValidElement",
    "lazy", "memo", "startTransition", "use", "useActionState", "useCallback", "useContext",
    "useDebugValue", "useDeferredValue", "useEffect", "useId", "useImperativeHandle",
    "useInsertionEffect", "useLayoutEffect", "useMemo", "useOptimistic", "useReducer", "useRef",
    "useState", "useSyncExternalStore", "useTransition", "version"
];

const VIRTUAL = {
    "react": `const R = globalThis.__VMRM__.React; export default R; export const { ${REACT_EXPORTS.join(", ")} } = R;`,
    "react/jsx-runtime": `const J = globalThis.__VMRM__.jsxRuntime; export const jsx = J.jsx, jsxs = J.jsxs, Fragment = J.Fragment;`,
    "react/jsx-dev-runtime": `const J = globalThis.__VMRM__.jsxRuntime; export const jsxDEV = (t, p, k) => J.jsx(t, p, k), Fragment = J.Fragment;`,
    "react-dom": `const D = globalThis.__VMRM__.ReactDOM; export default D; export const { createPortal, flushSync } = D;`,
    "vmrm-sdk": `export const SDK_VERSION = ${SDK_VERSION}; export const definePlugin = p => p;`
};

function fail(message) {
    console.error("vmrm-plugin: " + message);
    process.exit(1);
}

function loadEsbuild(dir) {
    for (const base of [dir, process.cwd(), SDK_DIR]) {
        try {
            return createRequire(join(base, "package.json"))("esbuild");
        } catch { }
    }
    fail("esbuild not found. Run: npm i -D esbuild");
}

function readManifest(dir) {
    const file = join(dir, "manifest.json");
    if (!existsSync(file)) fail("manifest.json not found in " + dir);
    let manifest;
    try {
        manifest = JSON.parse(readFileSync(file, "utf8"));
    } catch (e) {
        fail("manifest.json: " + e.message);
    }
    const errors = validateManifest(manifest);
    if (errors.length) fail("manifest.json:\n  " + errors.join("\n  "));
    return manifest;
}

function findEntry(dir) {
    const pkgFile = join(dir, "package.json");
    if (existsSync(pkgFile)) {
        const pkg = JSON.parse(readFileSync(pkgFile, "utf8"));
        if (pkg.vmrm?.entry) return join(dir, pkg.vmrm.entry);
    }
    for (const name of ["src/index.tsx", "src/index.ts", "index.tsx", "index.ts", "src/index.js", "index.js"]) {
        if (existsSync(join(dir, name))) return join(dir, name);
    }
    fail("entry not found (src/index.tsx)");
}

const virtualPlugin = {
    name: "vmrm-virtual",
    setup(build) {
        build.onResolve({ filter: /^(react|react\/jsx-runtime|react\/jsx-dev-runtime|react-dom|vmrm-sdk)$/ }, args => ({ path: args.path, namespace: "vmrm" }));
        build.onLoad({ filter: /.*/, namespace: "vmrm" }, args => ({ contents: VIRTUAL[args.path], loader: "js" }));
    }
};

function options(dir, manifest) {
    return {
        entryPoints: [findEntry(dir)],
        outfile: join(dir, "dist", manifest.main),
        bundle: true,
        format: "esm",
        platform: "browser",
        target: "es2022",
        jsx: "automatic",
        loader: { ".svg": "text", ".png": "dataurl", ".vmbrush": "json" },
        logLevel: "warning",
        plugins: [virtualPlugin]
    };
}

function copyStatic(dir, manifest) {
    const out = join(dir, "dist");
    mkdirSync(out, { recursive: true });
    writeFileSync(join(out, "manifest.json"), JSON.stringify(manifest, null, 2));
    if (manifest.icon) {
        const icon = join(dir, manifest.icon);
        if (!existsSync(icon)) fail("icon not found: " + manifest.icon);
        mkdirSync(dirname(join(out, manifest.icon)), { recursive: true });
        cpSync(icon, join(out, manifest.icon));
    }
    if (manifest.page) {
        const page = join(dir, manifest.page);
        if (!existsSync(page)) fail("page not found: " + manifest.page);
        mkdirSync(dirname(join(out, manifest.page)), { recursive: true });
        cpSync(page, join(out, manifest.page));
    }
}

function pluginsDir() {
    if (process.env.VMRM_PLUGINS_DIR) return process.env.VMRM_PLUGINS_DIR;
    if (process.platform === "win32") return join(process.env.APPDATA ?? join(homedir(), "AppData", "Roaming"), APP_ID, "plugins");
    if (process.platform === "darwin") return join(homedir(), "Library", "Application Support", APP_ID, "plugins");
    return join(process.env.XDG_DATA_HOME ?? join(homedir(), ".local", "share"), APP_ID, "plugins");
}

function install(dir, manifest) {
    const target = join(pluginsDir(), manifest.id);
    rmSync(target, { recursive: true, force: true });
    mkdirSync(target, { recursive: true });
    cpSync(join(dir, "dist"), target, { recursive: true });
    console.log("installed " + manifest.id + " -> " + target);
}

async function build(dir) {
    const manifest = readManifest(dir);
    const esbuild = loadEsbuild(dir);
    rmSync(join(dir, "dist"), { recursive: true, force: true });
    await esbuild.build(options(dir, manifest));
    copyStatic(dir, manifest);
    console.log("built " + manifest.id + "@" + manifest.version);
    return manifest;
}

async function dev(dir) {
    const manifest = readManifest(dir);
    const esbuild = loadEsbuild(dir);
    const opts = options(dir, manifest);
    opts.plugins = [...opts.plugins, {
        name: "vmrm-install",
        setup(b) {
            b.onEnd(r => {
                if (r.errors.length) return;
                copyStatic(dir, manifest);
                install(dir, manifest);
            });
        }
    }];
    const ctx = await esbuild.context(opts);
    await ctx.watch();
    console.log("watching " + manifest.id + " (reload plugins in VMRM after each build)");
}

function scaffold(dir, id) {
    if (existsSync(join(dir, "manifest.json"))) fail("manifest.json already exists in " + dir);
    id = id ?? dir.split(/[\\/]/).filter(Boolean).pop().toLowerCase().replace(/[^a-z0-9._-]/g, "-");
    const manifest = {
        id,
        name: id,
        version: "0.1.0",
        sdk: SDK_VERSION,
        main: "main.js",
        page: "README.md",
        permissions: ["registerThemes"]
    };
    const errors = validateManifest(manifest);
    if (errors.length) fail("id: " + errors.join(", "));
    const sdkRel = relative(dir, SDK_DIR).replaceAll("\\", "/") || ".";
    const files = {
        "manifest.json": JSON.stringify(manifest, null, 2) + "\n",
        "package.json": JSON.stringify({
            name: id,
            version: "0.1.0",
            private: true,
            type: "module",
            scripts: {
                build: "vmrm-plugin build",
                deploy: "vmrm-plugin install",
                dev: "vmrm-plugin dev"
            },
            devDependencies: {
                "vmrm-sdk": "file:" + sdkRel,
                "esbuild": "^0.27.0",
                "@types/react": "^19.1.8",
                "typescript": "~5.8.3"
            }
        }, null, 2) + "\n",
        "tsconfig.json": JSON.stringify({
            compilerOptions: {
                target: "ES2022",
                module: "ESNext",
                moduleResolution: "bundler",
                jsx: "react-jsx",
                strict: true,
                noEmit: true,
                skipLibCheck: true
            },
            include: ["src"]
        }, null, 2) + "\n",
        ".gitignore": "node_modules\ndist\n",
        "README.md": "# " + id + "\n",
        "src/index.tsx": [
            `import { definePlugin } from "vmrm-sdk";`,
            ``,
            `export default definePlugin({`,
            `    registerEvents(bus) {`,
            `        bus.on("addThemes", ({ context }) => {`,
            `            context.register({`,
            `                id: "main",`,
            `                name: "${id}",`,
            `                properties: {`,
            `                    primaryBackground: "#1e1e24",`,
            `                    accent: "#e0a030"`,
            `                }`,
            `            });`,
            `        });`,
            `    }`,
            `});`,
            ``
        ].join("\n")
    };
    for (const [name, content] of Object.entries(files)) {
        const file = join(dir, name);
        mkdirSync(dirname(file), { recursive: true });
        writeFileSync(file, content);
    }
    console.log("created " + id + " in " + dir + "\nnext: cd " + dir + " && npm install && npm run deploy");
}

const USAGE = `vmrm-plugin <command> [dir]

  new <dir> [id]   create a plugin project
  build [dir]      build into dir/dist
  install [dir]    build and copy into the VMRM plugins folder
  dev [dir]        rebuild and install on every change
  where            print the VMRM plugins folder

permissions: ${PERMISSIONS.join(", ")}`;

const [command, arg, arg2] = process.argv.slice(2);
const dir = resolve(arg ?? ".");

switch (command) {
    case "new": scaffold(dir, arg2); break;
    case "build": await build(dir); break;
    case "install": install(dir, await build(dir)); break;
    case "dev": await dev(dir); break;
    case "where": console.log(pluginsDir()); break;
    default: console.log(USAGE); process.exit(command ? 1 : 0);
}
