import { registerKeymap } from "./keymap";
import { svgs } from "./icons";
import { definePlugin } from "vmrm-sdk";
import { addModels, addPackCommands, addTextures, bedrockPack, forgeModPack, resourcePack, textureProject } from "./pack";
import { bedrockIcon, craftIcon, grassIcon } from "./packIcons";
import { builtinBrushes, pixelTools } from "./brushes";
import { brushPack } from "./brushProject";
import { artCollection, singleImage } from "./imageProjects";
import { assetSources } from "./assetSources";
import { forgetProject, preloadRecentColors, readChecker, runtime } from "./runtime";

export default definePlugin({
    registerEvents(eventBus, api) {
        runtime.api = api;
        api.icons.register(svgs);
        registerKeymap();
        api.exports.provide("pack", { textureProject, addPackCommands, addModels, addTextures });
        eventBus.on("addAssets", ({ context }) => {
            for (const a of assetSources) context.register(a);
        });
        eventBus.on("addThemes", ({ context }) => {
            context.register({
                id: "dark",
                name: "Dark",
                properties: {
                    primaryBackground: "#263238",
                    subBackground: "#2b383f",
                    subSubBackground: "#27333a",
                    decorationBackground: "#131a1d",
                    chosenWindowButtonBackground: "#607D8B",
                    accent: "#80cbc4",
                    danger: "#ef5350",

                    primaryBorder: "#35454e",
                    subBorder: "#2f3c44",

                    primaryText: "#d6d6e4",
                    subText: "#bfbfca",
                    darkText: "#9191a8",
                    stressText: "#f7f7ff",
                    windowButtonIcon: "#dbe5f8"
                }
            });
            context.register({
                id: "light",
                name: "Light",
                properties: {
                    primaryBackground: "#eceff1",
                    subBackground: "#e3e7ea",
                    subSubBackground: "#d9dee2",
                    decorationBackground: "#cfd8dc",
                    chosenWindowButtonBackground: "#b0bec5",
                    accent: "#00897b",
                    danger: "#d32f2f",

                    primaryBorder: "#c5cdd2",
                    subBorder: "#d3d9dd",

                    primaryText: "#263238",
                    subText: "#37474f",
                    darkText: "#78909c",
                    stressText: "#000000",
                    windowButtonIcon: "#37474f"
                }
            });
            context.register({
                id: "deepslate",
                name: "Deepslate",
                properties: {
                    primaryBackground: "#26272b",
                    subBackground: "#2c2d32",
                    subSubBackground: "#28292e",
                    decorationBackground: "#151619",
                    chosenWindowButtonBackground: "#4f5260",
                    accent: "#8fb4ff",
                    danger: "#ff6b6b",
                    primaryBorder: "#383a41",
                    subBorder: "#303238",
                    primaryText: "#d8d9de",
                    subText: "#b4b6bd",
                    darkText: "#81848d",
                    stressText: "#ffffff",
                    windowButtonIcon: "#d8d9de"
                }
            });
            context.register({
                id: "moss",
                name: "Moss",
                properties: {
                    primaryBackground: "#1f2a22",
                    subBackground: "#243128",
                    subSubBackground: "#212d25",
                    decorationBackground: "#121a14",
                    chosenWindowButtonBackground: "#4d6b4f",
                    accent: "#a5d66f",
                    danger: "#e8604c",
                    primaryBorder: "#314236",
                    subBorder: "#29372d",
                    primaryText: "#d6e4d0",
                    subText: "#b7c8b1",
                    darkText: "#85977f",
                    stressText: "#f4fff0",
                    windowButtonIcon: "#d6e4d0"
                }
            });
            context.register({
                id: "nether",
                name: "Nether",
                properties: {
                    primaryBackground: "#2a1c1e",
                    subBackground: "#312124",
                    subSubBackground: "#2d1e21",
                    decorationBackground: "#170f10",
                    chosenWindowButtonBackground: "#7a3b3f",
                    accent: "#ffab5e",
                    danger: "#ff5252",
                    primaryBorder: "#43292d",
                    subBorder: "#382326",
                    primaryText: "#ecd6d3",
                    subText: "#cfb3af",
                    darkText: "#9c7f7b",
                    stressText: "#fff5f2",
                    windowButtonIcon: "#ecd6d3"
                }
            });
            context.register({
                id: "end",
                name: "End",
                properties: {
                    primaryBackground: "#221d2e",
                    subBackground: "#282236",
                    subSubBackground: "#251f31",
                    decorationBackground: "#120f1a",
                    chosenWindowButtonBackground: "#5c4c80",
                    accent: "#e8e39a",
                    danger: "#ff6b8b",
                    primaryBorder: "#372f4a",
                    subBorder: "#2e273e",
                    primaryText: "#e0dcef",
                    subText: "#c0bad6",
                    darkText: "#8b84a6",
                    stressText: "#fbf8ff",
                    windowButtonIcon: "#e0dcef"
                }
            });
            context.register({
                id: "birch",
                name: "Birch",
                properties: {
                    primaryBackground: "#f3efe6",
                    subBackground: "#ebe6da",
                    subSubBackground: "#e2dccd",
                    decorationBackground: "#d6cebb",
                    chosenWindowButtonBackground: "#c2b79c",
                    accent: "#5f8a3c",
                    danger: "#c0392b",
                    primaryBorder: "#d2c9b5",
                    subBorder: "#ddd6c6",
                    primaryText: "#3a342a",
                    subText: "#4d4638",
                    darkText: "#8a8170",
                    stressText: "#000000",
                    windowButtonIcon: "#4d4638"
                }
            });
        });
        eventBus.on("addProjectTypes", async ({ context }) => {
            const [grass, craft, be] = await Promise.all([grassIcon().catch(() => null), craftIcon().catch(() => null), bedrockIcon().catch(() => null)]);
            context.register(grass ? { ...resourcePack, icon: grass } : resourcePack);
            context.register(craft ? { ...forgeModPack, icon: craft } : forgeModPack);
            context.register(be ? { ...bedrockPack, icon: be } : bedrockPack);
            context.register(singleImage());
            context.register(artCollection());
            context.register(brushPack);
        });
        eventBus.on("addPixelTools", ({ context }) => {
            for (const tool of pixelTools) context.register(tool);
        });
        eventBus.on("addBrushes", ({ context }) => {
            for (const brush of builtinBrushes) context.register(brush);
        });
        eventBus.on("themeChanged", () => {
            readChecker();
        });
        eventBus.on("projectOpened", async () => {
            await preloadRecentColors();
        });
        eventBus.on("projectClosed", ({ project }) => {
            forgetProject(project.id);
        });
    }
});
