import type { AssetSource, BrushDef, NewItem, PixelTool, PluginAiTool, ProjectInfo, ProjectType, RegisterContext, Theme } from "./vmrm";

export type Events = {
    "addThemes": {
        context: RegisterContext<Theme>
    },
    "addProjectTypes": {
        context: RegisterContext<ProjectType>
    },
    "addPixelTools": {
        context: RegisterContext<PixelTool>
    },
    "addBrushes": {
        context: RegisterContext<BrushDef>
    },
    "addNewItems": {
        context: RegisterContext<NewItem>
    },
    "addAiTools": {
        context: RegisterContext<PluginAiTool>
    },
    "addAssets": {
        context: RegisterContext<AssetSource>
    },
    "projectOpened": {
        project: ProjectInfo
    },
    "projectClosed": {
        project: ProjectInfo
    },
    "themeChanged": {
        theme: string
    }
}
