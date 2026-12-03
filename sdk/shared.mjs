export const SDK_VERSION = 1;

export const PERMISSIONS = ["registerThemes", "registerProjectTypes", "readProjects", "storage", "exportFiles", "registerPixelTools", "registerBrushes", "readMinecraft", "modrinth", "registerNewItems", "registerAiTools", "customizeUi", "registerAssets"];

export const EVENT_PERMISSIONS = {
    addThemes: "registerThemes",
    addProjectTypes: "registerProjectTypes",
    addPixelTools: "registerPixelTools",
    addBrushes: "registerBrushes",
    addNewItems: "registerNewItems",
    addAiTools: "registerAiTools",
    addAssets: "registerAssets",
    projectOpened: "readProjects",
    projectClosed: "readProjects",
    themeChanged: null
};

const ID = /^[a-z0-9][a-z0-9._-]{1,63}$/;
const URL_RE = /^https?:\/\/\S+$/i;

function text(v, max) {
    return typeof v === "string" && v.trim().length > 0 && v.length <= max;
}

const REL = /^(?!\/)(?![a-zA-Z]:)(?!.*(^|[\\/])\.\.([\\/]|$))[^\0]+$/;

export function validateManifest(m) {
    const errors = [];
    if (!m || typeof m !== "object" || Array.isArray(m)) return ["manifest.json is not an object"];
    if (typeof m.id !== "string" || !ID.test(m.id)) errors.push("id must match " + ID.source);
    if (typeof m.name !== "string" || !m.name.trim()) errors.push("name is required");
    if (typeof m.version !== "string" || !m.version.trim()) errors.push("version is required");
    if (m.sdk !== SDK_VERSION) errors.push("sdk must be " + SDK_VERSION);
    if (typeof m.main !== "string" || !REL.test(m.main)) errors.push("main must be a relative path");
    if (m.icon !== undefined && (typeof m.icon !== "string" || !REL.test(m.icon))) errors.push("icon must be a relative path");
    if (m.description !== undefined && !text(m.description, 500)) errors.push("description must be a string (500 chars max)");
    if (m.author !== undefined && !text(m.author, 100)) errors.push("author must be a string");
    if (m.authors !== undefined) {
        if (!Array.isArray(m.authors) || m.authors.length > 50) errors.push("authors must be an array");
        else for (const a of m.authors) {
            const ok = text(a, 100) || (!!a && typeof a === "object" && !Array.isArray(a) && text(a.name, 100) && (a.url === undefined || (typeof a.url === "string" && URL_RE.test(a.url))));
            if (!ok) errors.push("authors: each entry is a name or { name, url? } with an http(s) url");
        }
    }
    for (const k of ["homepage", "source", "issues"]) {
        if (m[k] !== undefined && !(typeof m[k] === "string" && URL_RE.test(m[k]))) errors.push(k + " must be an http(s) url");
    }
    if (m.license !== undefined && !text(m.license, 100)) errors.push("license must be a string");
    if (m.page !== undefined && (typeof m.page !== "string" || !REL.test(m.page) || !/\.md$/i.test(m.page))) errors.push("page must be a relative .md path");
    if (!Array.isArray(m.permissions)) errors.push("permissions must be an array");
    else for (const p of m.permissions) if (!PERMISSIONS.includes(p)) errors.push("unknown permission: " + p);
    return errors;
}
