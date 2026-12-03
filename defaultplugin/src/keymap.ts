import type { KeyAction } from "vmrm-sdk";
import { api } from "./runtime";
import { actionCatalog } from "./actions";
import { DARKEN, ELLIPSE, EMISSION, ERASER, FILL, LIGHTEN, LINE, MOVE, PEN, PICKER, RECT, SEL_ELLIPSE, SEL_LASSO, SEL_RECT, SEL_WAND, SELECT_TOOLS, SHAPE_TOOLS, SMUDGE, toolName } from "./brushes";

export type Screen = "texture" | "model";

const SCREEN: Record<Screen, string> = { texture: "Texture", model: "Model" };

const TOOLS: [string, string, string[]][] = [
    [PEN, "Pen", ["B"]], [ERASER, "Eraser", ["E"]], [FILL, "Fill", ["G"]], [PICKER, "Picker", ["I"]],
    [LIGHTEN, "Lighten", []], [DARKEN, "Darken", []], [SMUDGE, "Smudge", []], [EMISSION, "Emission", []],
    [LINE, "Line", ["U"]], [RECT, "Rectangle", ["U"]], [ELLIPSE, "Ellipse", ["U"]],
    [SEL_RECT, "Rectangle Select", ["M"]], [SEL_ELLIPSE, "Ellipse Select", ["M"]], [SEL_LASSO, "Lasso Select", ["L"]],
    [SEL_WAND, "Magic Wand", ["W"]], [MOVE, "Move", ["V"]]
];

const MOUSE: Record<Screen, [string, string, string][]> = {
    texture: [
        ["paint", "Paint", "Left"], ["pick", "Pick Color", "Alt+Left"], ["lineTo", "Line From Last Point", "Shift+Left"], ["pan", "Pan (Drag)", "Middle"], ["zoom", "Zoom", "Wheel"],
        ["size", "Brush Size", "Shift+Wheel"], ["opacity", "Opacity", "Ctrl+Wheel"],
        ["radial", "Tool Wheel", "Right"], ["recent", "Recent Colors", "Shift+Right"], ["palettes", "Palettes", "Ctrl+Right"]
    ],
    model: [
        ["paint", "Paint", "Left"], ["pick", "Pick Color", "Alt+Left"], ["orbit", "Rotate View (Drag)", "Right"], ["pan", "Pan (Drag)", "Middle"],
        ["zoom", "Zoom", "Wheel"], ["size", "Brush Size", "Shift+Wheel"], ["opacity", "Opacity", "Ctrl+Wheel"],
        ["face", "Select Face", "Ctrl+Left"], ["faces", "Toggle Face", "Ctrl+Shift+Left"],
        ["radial", "Tool Wheel", "Right"], ["recent", "Recent Colors", "Shift+Right"], ["palettes", "Palettes", "Ctrl+Right"]
    ]
};

export function toolKeyId(screen: Screen, tool: string) {
    return `${screen}.tool.${tool.replace(/[^a-z0-9_-]/gi, "_")}`;
}

const HOLD: Record<Screen, Record<string, string[]>> = { texture: { [PICKER]: ["Ctrl"] }, model: {} };

function toolActions(screen: Screen, tools: [string, string, string[]][]): KeyAction[] {
    return tools
        .filter(([t]) => screen === "texture" ? t !== EMISSION : !SELECT_TOOLS.includes(t) && !SHAPE_TOOLS.includes(t))
        .map(([t, title, keys]) => {
            const hold = HOLD[screen][t] ?? [];
            return { id: toolKeyId(screen, t), title, context: SCREEN[screen], keys: [...keys, ...hold], hold, modes: true, group: "tools" } as KeyAction;
        });
}

export function registerKeymap() {
    const list: KeyAction[] = [];
    for (const s of ["texture", "model"] as Screen[]) {
        list.push(...toolActions(s, TOOLS));
        list.push(...MOUSE[s].map(([id, title, key]) => ({ id: `${s}.mouse.${id}`, title, context: SCREEN[s], keys: [key], fixed: true })));
    }
    list.push(...actionCatalog());
    api().keys.register(list);
}

const extra = new Set<string>();

export function registerExtraTools(tools: string[]) {
    const known = new Set(TOOLS.map(t => t[0]));
    const fresh = tools.filter(t => !known.has(t) && !extra.has(t));
    if (!fresh.length) return;
    fresh.forEach(t => extra.add(t));
    api().keys.register((["texture", "model"] as Screen[]).flatMap(s => fresh.map(t => ({ id: toolKeyId(s, t), title: toolName(t), context: SCREEN[s], keys: [], modes: true, group: "tools" }) as KeyAction)));
}

export function toolHint(screen: Screen, tool: string) {
    return api().keys.get(toolKeyId(screen, tool)).join(" / ");
}
