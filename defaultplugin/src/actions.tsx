import { useEffect, useRef } from "react";
import type { KeyAction } from "vmrm-sdk";
import { api } from "./runtime";
import type { MenuEntry } from "./contextMenu";

type Def = [id: string, title: string];

const SECTIONS: [section: string, context: string, defs: Def[]][] = [
    ["Layers", "Texture", [
        ["layers.new", "New Layer"], ["layers.newGroup", "New Group"], ["layers.filterLayer", "Add Filter Layer"],
        ["layers.duplicate", "Duplicate Layer"], ["layers.delete", "Delete Layer"], ["layers.rename", "Rename Layer"],
        ["layers.group", "Group Layer"], ["layers.ungroup", "Ungroup"], ["layers.collapse", "Expand / Collapse Group"],
        ["layers.selectAbove", "Select Layer Above"], ["layers.selectBelow", "Select Layer Below"],
        ["layers.visible", "Show / Hide Layer"], ["layers.solo", "Show Only This / Show All"], ["layers.showAll", "Show All Layers"],
        ["layers.front", "Bring To Front"], ["layers.up", "Move Layer Up"], ["layers.down", "Move Layer Down"], ["layers.back", "Send To Back"],
        ["layers.mergeDown", "Merge Down"], ["layers.mergeVisible", "Merge Visible"], ["layers.flatten", "Flatten Image"],
        ["layers.clip", "Clipping Mask"], ["layers.blendNext", "Next Blend Mode"], ["layers.blendPrev", "Previous Blend Mode"],
        ["layers.opacityUp", "Layer Opacity +10%"], ["layers.opacityDown", "Layer Opacity -10%"],
        ["layers.maskAdd", "Add Mask"], ["layers.maskFromSelection", "Mask From Selection"], ["layers.maskEdit", "Edit Mask"],
        ["layers.maskInvert", "Invert Mask"], ["layers.maskApply", "Apply Mask"], ["layers.maskDelete", "Delete Mask"],
        ["layers.selectPixels", "Select Layer Pixels"], ["layers.fill", "Fill Layer / Selection"], ["layers.clear", "Clear Layer / Selection"],
        ["layers.flipH", "Flip Layer Horizontal"], ["layers.flipV", "Flip Layer Vertical"],
        ["layers.filterAdd", "Add Filter"], ["layers.sideTab", "Properties / Filters Tab"],
        ["layers.sectionList", "Fold Layer List"], ["layers.sectionProps", "Fold Layer Properties"], ["layers.sectionFilters", "Fold Filters"]
    ]],
    ["Texture", "Texture", [
        ["texture.delete", "Delete Texture"], ["texture.path", "Edit Path"], ["texture.modelImport", "Import Model For Texture"], ["texture.modelClose", "Close Model View"]
    ]],
    ["New", "New", [
        ["new.create", "Create"], ["new.kindPrev", "Previous Kind"], ["new.kindNext", "Next Kind"]
    ]],
    ["Frames", "Texture", [
        ["frames.new", "New Frame"], ["frames.duplicate", "Duplicate Frame"], ["frames.delete", "Delete Frame"],
        ["frames.left", "Move Frame Left"], ["frames.right", "Move Frame Right"],
        ["frames.prev", "Previous Frame"], ["frames.next", "Next Frame"],
        ["frames.start", "Move Frame To Start"], ["frames.end", "Move Frame To End"], ["frames.reverse", "Reverse Frames"], ["frames.resetTime", "Reset Frame Time"],
        ["frames.play", "Play / Stop"], ["frames.onion", "Onion Skin"], ["frames.interpolate", "Interpolate"]
    ]],
    ["Brushes", "Project", [
        ["brushes.prev", "Previous Brush"], ["brushes.next", "Next Brush"], ["brushes.fromLayer", "New Brush From Layer"],
        ["brushes.import", "Import Brush"], ["brushes.export", "Export Brush"], ["brushes.delete", "Delete Brush"],
        ["brushes.overlap", "Overlap In Stroke"], ["brushes.perfect", "Pixel Perfect"], ["brushes.shapeFill", "Filled Shapes"], ["brushes.sizeUp", "Brush Size +1"], ["brushes.sizeDown", "Brush Size -1"],
        ["brushes.opacityUp", "Brush Opacity +10%"], ["brushes.opacityDown", "Brush Opacity -10%"]
    ]],
    ["Palette", "Project", [
        ["palette.prev", "Previous Palette"], ["palette.next", "Next Palette"],
        ["palette.colorPrev", "Previous Swatch"], ["palette.colorNext", "Next Swatch"], ["palette.addColor", "Add Current Color"],
        ["palette.swatchLeft", "Move Swatch Left"], ["palette.swatchRight", "Move Swatch Right"], ["palette.swatchDelete", "Delete Swatch"], ["palette.copyHex", "Copy Hex"],
        ["palette.new", "New Palette"], ["palette.fromImage", "New Palette From Image"], ["palette.import", "Import Palette"],
        ["palette.export", "Export Palette"], ["palette.delete", "Delete Palette"], ["palette.rename", "Rename Palette"],
        ["palette.larger", "Larger Swatches"], ["palette.smaller", "Smaller Swatches"]
    ]],
    ["Colors", "Project", [
        ["colors.recentPrev", "Previous Recent Color"], ["colors.recentNext", "Next Recent Color"]
    ]],
    ["Selection", "Texture", [
        ["sel.grow", "Grow Selection"], ["sel.shrink", "Shrink Selection"],
        ["sel.flipH", "Flip Selection Horizontal"], ["sel.flipV", "Flip Selection Vertical"], ["sel.rotate", "Rotate Selection 90°"],
        ["sel.fill", "Fill Selection"], ["sel.outline", "Outline Selection"], ["sel.clear", "Clear Selection"],
        ["sel.adjust", "Adjust"], ["sel.texture", "Mosaic & Noise"], ["sel.toLayer", "Selection To New Layer"], ["sel.toMask", "Selection To Mask"],
        ["sel.apply", "Apply Adjustment"], ["sel.cancel", "Cancel Adjustment"], ["sel.carry", "Carry Over Adjustment"],
        ["sel.sourceColor", "Mosaic Source: Color"], ["sel.sourcePixels", "Mosaic Source: Pixels"], ["sel.shuffle", "Shuffle Noise"],
        ["sel.barReset", "Reset Selection Bar Position"], ["sel.carryClear", "Remove Carried Adjustments"]
    ]],
    ["Model", "Model", [
        ["model.uvEditor", "UV Editor"], ["model.shader", "Shader View"], ["model.night", "Day / Night"], ["model.remove", "Remove Model"],
        ["uv.rotate", "Rotate UV"], ["uv.flip", "Flip UV"], ["uv.template", "UV Template Layer"],
        ["parts.prev", "Previous Part"], ["parts.next", "Next Part"], ["parts.visible", "Show / Hide Part"], ["parts.solo", "Solo Part"],
        ["parts.fold", "Expand / Collapse Part"], ["parts.foldAll", "Expand / Collapse All Parts"], ["parts.showAll", "Show All Parts"], ["slots.prev", "Previous Texture Slot"], ["slots.next", "Next Texture Slot"]
    ]],
    ["Particle", "Particle", [
        ["particle.restart", "Restart Preview"], ["particle.copy", "Copy Command"], ["particle.save", "Save .mcfunction"], ["particle.delete", "Delete"],
        ["emitters.add", "Add Emitter"], ["emitters.duplicate", "Duplicate Emitter"], ["emitters.delete", "Delete Emitter"],
        ["emitters.prev", "Previous Emitter"], ["emitters.next", "Next Emitter"], ["emitters.visible", "Show / Hide Emitter"], ["emitters.force", "Force"],
        ["spec.loop", "Loop"], ["spec.surface", "Surface"], ["spec.collide", "Collision"], ["spec.expire", "Expire On Contact"],
        ["spec.translucent", "Translucent"], ["spec.glow", "Fullbright"], ["spec.tabPrev", "Previous Code Tab"], ["spec.tabNext", "Next Code Tab"], ["spec.copyCode", "Copy Code"],
        ["look.vanilla", "Copy Vanilla Sprites"], ["look.newSprite", "New Sprite"], ["look.pickSprite", "Add Sprite From Texture"]
    ]]
];

const SWITCHES = new Set([
    "layers.visible", "layers.solo", "layers.clip", "layers.collapse", "layers.maskEdit", "layers.filterAdd", "layers.sideTab",
    "layers.sectionList", "layers.sectionProps", "layers.sectionFilters",
    "frames.play", "frames.onion",
    "brushes.overlap", "brushes.perfect", "brushes.shapeFill",
    "model.uvEditor", "model.shader", "model.night",
    "parts.visible", "parts.solo", "parts.fold", "parts.foldAll",
    "emitters.visible", "spec.loop", "spec.surface", "spec.collide", "spec.expire", "spec.translucent", "spec.glow"
]);

export function actionCatalog(): KeyAction[] {
    return SECTIONS.flatMap(([section, context, defs]) => defs.map(([id, title]) => ({ id, title, section, context, keys: [], ...(SWITCHES.has(id) ? { modes: true } : {}) })));
}

export type ActionMap = Record<string, (() => void) | { run: () => void, enabled?: () => boolean } | undefined | false>;

function entry(map: ActionMap, id: string) {
    const a = map[id];
    if (!a) return null;
    return typeof a === "function" ? { run: a, enabled: undefined } : a;
}

export function KeyActions({ map }: { map: ActionMap }) {
    const ref = useRef(map);
    ref.current = map;
    const ids = Object.keys(map).filter(k => map[k]).sort().join("|");
    useEffect(() => {
        const offs = ids.split("|").filter(Boolean).map(id => api().keys.handle(id,
            () => entry(ref.current, id)?.run(),
            () => { const e = entry(ref.current, id); return !!e && (!e.enabled || e.enabled()); }));
        return () => offs.forEach(f => f());
    }, [ids]);
    return null;
}

export function menuActions(items: MenuEntry[]): ActionMap {
    const map: ActionMap = {};
    for (const it of items) if (!it.separator && it.action) map[it.action] = { run: it.run, enabled: () => !it.disabled };
    return map;
}

export function cycle<T>(list: T[], current: T, step: number) {
    if (!list.length) return current;
    const i = list.indexOf(current);
    return list[((i < 0 ? 0 : i + step) % list.length + list.length) % list.length];
}

export function actionHint(id: string) {
    return api().keys.get(id).join(" / ");
}
