import { definePlugin, type Command, type ProjectType, type WorkspaceContext } from "vmrm-sdk";
import { runtime } from "../../defaultplugin/src/runtime";
import type { PackData, TextureProjectSpec } from "../../defaultplugin/src/pack";
import type { Texture } from "../../defaultplugin/src/layers";
import { SAMPLE_MODELS } from "./samples";
import { shaderSamples } from "./pbrSamples";
import { uiIconsSpec } from "./uiIcons";

type PackExports = {
    textureProject(spec: TextureProjectSpec): ProjectType<PackData>,
    addPackCommands(list: Command<PackData>[]): void,
    addModels(ctx: WorkspaceContext<PackData>, list: { name: string, text: string }[]): { models: number, textures: number },
    addTextures(ctx: WorkspaceContext<PackData>, list: Texture[], options?: { open?: (t: Texture) => boolean, shader?: boolean }): number
};

export default definePlugin({
    registerEvents(eventBus, api) {
        runtime.api = api;
        const pack = api.exports.get<PackExports>("vmrm.default", "pack");
        if (!pack) return;
        pack.addPackCommands([
            {
                id: "sample-models", title: "Add Sample Models", menu: "File", run: ctx => {
                    const r = pack.addModels(ctx, SAMPLE_MODELS);
                    if (r.models) api.notify(`${r.models} sample models, ${r.textures} textures`);
                }
            },
            {
                id: "sample-shader", title: "Add Shader Samples", menu: "File", run: ctx => {
                    const n = pack.addTextures(ctx, shaderSamples(), { open: t => !/_[sn]$/.test(t.path), shader: true });
                    if (n) api.notify(`${n} Textures`);
                }
            }
        ]);
        eventBus.on("addProjectTypes", ({ context }) => {
            context.register(pack.textureProject(uiIconsSpec()));
        });
    }
});
