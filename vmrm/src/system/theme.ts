import type { Theme, ThemeKey } from "vmrm-sdk";
import { emit, themes, type Owned } from "./plugin/loader";
import { settings } from "./settings";
import { createStore } from "./store";

export const THEME_KEYS: ThemeKey[] = [
    "primaryBackground", "subBackground", "subSubBackground", "decorationBackground",
    "chosenWindowButtonBackground", "accent", "danger", "primaryBorder", "subBorder",
    "primaryText", "subText", "darkText", "stressText", "windowButtonIcon"
];

const KEYS = THEME_KEYS;
export const CUSTOM = "custom:";
export const themeDraft = createStore<Record<string, string> | null>(null);

export function allThemes(): Owned<Theme>[] {
    const custom = settings.get().customThemes.map(t => ({ id: t.id, key: CUSTOM + t.id, plugin: "custom", name: t.name, properties: t.properties }));
    return [...themes.get(), ...custom];
}

export function fullTheme(properties: Record<string, string>) {
    return Object.fromEntries(KEYS.map(k => [k, properties[k] || base[k] || ""]));
}

let base: Record<string, string> = {};
let applied: string[] = [];
let current: string | null = null;

export function themePreview(properties: Record<string, string>) {
    return { ...base, ...properties };
}

function isLight(color: string | undefined) {
    if (!color) return false;
    const probe = document.createElement("div");
    probe.style.color = color;
    document.body.appendChild(probe);
    const m = getComputedStyle(probe).color.match(/[\d.]+/g);
    probe.remove();
    if (!m || m.length < 3) return false;
    const [r, g, b] = m.map(Number);
    return (0.299 * r + 0.587 * g + 0.114 * b) / 255 > 0.5;
}

export function applyTheme() {
    const list = allThemes();
    const found = list.find(t => t.key === settings.get().theme) ?? list[0];
    const root = document.documentElement.style;
    applied.forEach(k => root.removeProperty(k));
    applied = [];
    if (!found) return;
    const draft = themeDraft.get();
    const theme = draft ? { ...found, properties: { ...found.properties, ...draft } } : found;
    for (const [k, v] of Object.entries(theme.properties)) {
        if (typeof v !== "string" || !/^[a-zA-Z][\w-]*$/.test(k)) continue;
        root.setProperty("--" + k, v);
        applied.push("--" + k);
    }
    document.documentElement.toggleAttribute("data-light", isLight(theme.properties.primaryBackground));
    if (current !== theme.key) {
        current = theme.key;
        emit("themeChanged", { theme: theme.key });
    }
}

export function watchTheme() {
    const style = getComputedStyle(document.documentElement);
    base = Object.fromEntries(KEYS.map(k => [k, style.getPropertyValue("--" + k).trim()]));
    applyTheme();
    settings.subscribe(applyTheme);
    themes.subscribe(applyTheme);
    themeDraft.subscribe(applyTheme);
}
