/// <reference path="./assets.d.ts" />
import type { ComponentType } from "react";
import type { Events } from "./events";

export const SDK_VERSION: 1;

export type Permission =
    | "registerThemes"
    | "registerProjectTypes"
    | "readProjects"
    | "storage"
    | "exportFiles"
    | "registerPixelTools"
    | "registerBrushes"
    | "readMinecraft"
    | "modrinth"
    | "registerNewItems"
    | "registerAiTools"
    | "customizeUi"
    | "registerAssets";

export type Manifest = {
    id: string,
    name: string,
    version: string,
    sdk: number,
    main: string,
    icon?: string,
    description?: string,
    author?: string,
    authors?: (string | { name: string, url?: string })[],
    homepage?: string,
    source?: string,
    issues?: string,
    license?: string,
    page?: string,
    permissions: Permission[]
}

export type ThemeKey =
    | "primaryBackground"
    | "subBackground"
    | "subSubBackground"
    | "decorationBackground"
    | "chosenWindowButtonBackground"
    | "accent"
    | "danger"
    | "primaryBorder"
    | "subBorder"
    | "primaryText"
    | "subText"
    | "darkText"
    | "stressText"
    | "windowButtonIcon";

export type Theme = {
    id: string,
    name: string,
    properties: Partial<Record<ThemeKey, string>> & Record<string, string>
}

export type ProjectInfo = {
    id: string,
    name: string,
    type: string,
    created: number,
    modified: number
}

export type OptionValue = string | number;

export type ProjectFill = { name?: string, values?: Record<string, OptionValue> };

export type ProjectOption = {
    id: string,
    label?: string,
    kind?: "text" | "folder" | "file" | "image",
    step?: string,
    required?: boolean,
    choices?: OptionValue[],
    choicesFrom?: () => Promise<OptionValue[]>,
    default?: OptionValue,
    pattern?: string,
    extensions?: string[],
    when?: (values: Record<string, OptionValue>) => boolean,
    fill?: (value: string) => Promise<ProjectFill | string | null>,
    generate?: (values: Record<string, OptionValue>, name: string) => string | Promise<string>
}

export type TreeNode = {
    id: string,
    name: string,
    icon?: string,
    doc?: string,
    children?: TreeNode[],
    renameValue?: string,
    tone?: "danger"
}

export type DocumentInfo = {
    title: string,
    icon?: string
}

export type Shared = {
    get<T>(key: string): T | undefined,
    set(key: string, value: unknown): void,
    use<T>(key: string, initial: T): [T, (next: T | ((prev: T) => T)) => void]
}

export type ProjectServices = {
    namespace?: string,
    textures?: () => string[],
    createTextures?: (list: NewTextureSpec[]) => string[]
}

export type WorkspaceContext<D> = {
    project: ProjectInfo,
    data: D,
    setData: (next: D | ((prev: D) => D)) => void,
    open: (docId: string) => void,
    close: (docId: string) => void,
    activeDoc: string | null,
    shared: Shared,
    save?: () => Promise<void>,
    services?: ProjectServices
}

export type DocumentProps<D> = WorkspaceContext<D> & {
    docId: string
}

export type Dock = "left" | "right" | "bottom";

export type PanelProps<D> = WorkspaceContext<D> & {
    dock: Dock | "window",
    popOut: () => void
}

export type Panel<D> = {
    id: string,
    title: string,
    icon?: string,
    dock: Dock,
    popOut?: boolean | { width: number, height: number },
    when?: (data: D, activeDoc: string | null) => boolean,
    Component: ComponentType<PanelProps<D>>
}

export type Command<D> = {
    id: string,
    title: string,
    icon?: string,
    menu?: string,
    shortcut?: string,
    context?: string,
    enabled?: (context: WorkspaceContext<D>) => boolean,
    checked?: (context: WorkspaceContext<D>) => boolean,
    run: (context: WorkspaceContext<D>) => void | Promise<void>
}

export type SettingsSection<D> = {
    id: string,
    title: string,
    Component: ComponentType<WorkspaceContext<D>>
}

export type PixelToolInput = {
    x: number,
    y: number,
    color: number,
    strength: number
}

export type PixelTool = {
    id: string,
    name: string,
    icon: string,
    pixel: (value: number, input: PixelToolInput) => number
}

export type BrushMask = {
    w: number,
    h: number,
    data: number[]
}

export type BrushFile = {
    format: "vmrm-brush",
    version: 1,
    name: string,
    shape: "square" | "circle" | BrushMask,
    pattern?: BrushMask,
    script?: string,
    lang?: "molang" | "js" | "ts",
    group?: string,
    size?: number,
    opacity?: number,
    spacing?: number,
    overlap?: boolean
}

export type BrushBundle = {
    format: "vmrm-brushpack",
    version: 1,
    name: string,
    author?: string,
    brushes: BrushFile[]
}

export type BrushStampInput = {
    size: number,
    x: number,
    y: number,
    random: () => number
}

export type BrushDef = {
    id: string,
    name: string,
    shape?: "square" | "circle" | BrushMask,
    pattern?: BrushMask,
    size?: number,
    opacity?: number,
    spacing?: number,
    overlap?: boolean,
    stamp?: (input: BrushStampInput) => [number, number, number][]
}

export type AiContent =
    | { type: "text", text: string }
    | { type: "image", data: string, mimeType: string };

export type AiTool<D = any> = {
    name: string,
    description: string,
    properties?: Record<string, unknown>,
    required?: string[],
    run: (ctx: WorkspaceContext<D>, args: Record<string, any>) => AiContent[] | string | Promise<AiContent[] | string>
}

export type PluginAiTool = AiTool<unknown> & { projectTypes?: string[] };

export type TreeMenuItem =
    | { separator: true }
    | { separator?: false, label: string, disabled?: boolean, key?: TreeKey, run: () => void };

export type TreeKey = "open" | "new" | "newFolder" | "rename" | "duplicate" | "delete" | "import" | "reveal";

export type TreeDropDetail = { id: string, doc: string };

export type TreeActions = {
    rename: (nodeId: string) => void
}

export type ProjectType<D = any> = {
    id: string,
    name: string,
    group?: string,
    description?: string,
    icon?: string,
    options?: ProjectOption[],
    single?: boolean,
    noExplorer?: boolean,
    create: (options: Record<string, OptionValue>) => D | Promise<D>,
    explorer: (data: D) => TreeNode[],
    describe: (data: D, docId: string) => DocumentInfo | null,
    Document: ComponentType<DocumentProps<D>>,
    commands?: Command<D>[],
    panels?: Panel<D>[],
    settings?: SettingsSection<D>[],
    initialDocs?: (data: D) => string[],
    thumbnail?: (data: D) => string | undefined,
    projectIcon?: (data: D) => string | undefined,
    treeMenu?: (ctx: WorkspaceContext<D>, node: TreeNode | null, actions: TreeActions) => TreeMenuItem[],
    renameNode?: (ctx: WorkspaceContext<D>, node: TreeNode, name: string) => string | void,
    moveNode?: (ctx: WorkspaceContext<D>, node: TreeNode, target: TreeNode | null) => string | void,
    aiTools?: AiTool<D>[],
    services?: (ctx: WorkspaceContext<D>) => ProjectServices
}

export type NewTextureSpec = {
    path: string,
    w: number,
    h: number,
    px?: number[]
}

export type NewItemProps = {
    project: ProjectInfo,
    namespace: string,
    textures: string[],
    createTextures: (list: NewTextureSpec[]) => string[],
    open: (docId: string) => void,
    done: () => void,
    shared: Shared
}

export type NewItem = {
    id: string,
    title: string,
    icon?: string,
    projectTypes?: string[],
    Form: ComponentType<NewItemProps>
}

export type AssetView = {
    preview?: string,
    text?: string
}

export type AssetItem = {
    id: string,
    name: string,
    preview?: string,
    info?: string,
    view?: () => AssetView | Promise<AssetView>
}

export type AssetSource = {
    id: string,
    title: string,
    icon?: string,
    list: () => AssetItem[] | Promise<AssetItem[]>,
    remove?: (itemId: string) => void | Promise<void>,
    import?: () => number | void | Promise<number | void>
}

export type RegisterContext<T> = {
    register: (item: T) => void
}

export type EventBus = {
    on<K extends keyof Events>(eventName: K, callback: (event: Events[K]) => void | Promise<void>): void
}

export type PluginStorage = {
    get<T>(key: string, fallback?: T): Promise<T | undefined>,
    set(key: string, value: unknown): Promise<void>
}

export type FileFilter = {
    name: string,
    extensions: string[]
}

export type TreeFile = {
    path: string,
    data: Uint8Array | string
}

export type PluginFiles = {
    saveFile(options: { defaultName: string, filters?: FileFilter[], data: Uint8Array | string }): Promise<string | null>,
    pickFolder(): Promise<string | null>,
    writeFiles(folder: string, files: TreeFile[], options?: { overwrite?: boolean }): Promise<{ written: number, skipped: number }>,
    removeFiles(folder: string, paths: string[]): Promise<number>,
    readText(folder: string, path: string): Promise<string | null>,
    reveal(folder: string, path?: string): Promise<void>,
    workFolder(name: string, reset?: boolean): Promise<string>,
    readBytes(folder: string, path: string): Promise<Uint8Array | null>,
    gradleRootProperties(folder: string): Promise<string | null>,
    modRoot(folder: string): Promise<string>,
    installedPacks(): Promise<{ name: string, path: string, kind: "folder" | "zip" }[]>,
    list(folder: string, path?: string): Promise<{ name: string, dir: boolean }[] | null>,
    remember(folder: string): Promise<void>,
    openText(options?: { filters?: FileFilter[] }): Promise<{ name: string, text: string } | null>,
    pickFile(options?: { filters?: FileFilter[] }): Promise<string | null>,
    readPicked(path: string): Promise<Uint8Array | null>
}

export type MinecraftJar = {
    version: string,
    path: string,
    mod?: boolean
}

export type ModrinthFile = {
    url: string,
    sha512: string,
    file: string,
    project: string,
    title: string,
    version: string
}

export type ModJar = {
    path: string,
    project: string,
    title: string,
    version: string,
    file: string
}

export type PluginModrinth = {
    get<T = unknown>(path: string): Promise<T>,
    download(file: ModrinthFile): Promise<MinecraftJar>,
    mods(): Promise<ModJar[]>,
    remove(path: string): Promise<void>
}

export type PluginMinecraft = {
    jars(): Promise<MinecraftJar[]>,
    pickJar(): Promise<MinecraftJar | null>,
    textures(jar: string): Promise<{ textures: string[], animated: string[] }>,
    read(jar: string, path: string): Promise<Uint8Array>,
    packIcon(jar: string): Promise<Uint8Array | null>,
    download(version: string): Promise<MinecraftJar>,
    bedrockSamples(path: string): Promise<string>,
    bedrockFile(tag: string, path: string): Promise<Uint8Array>,
    bedrockDevPack(name: string, reset?: boolean): Promise<string>,
    particles(jar: string): Promise<Record<string, string[]>>,
    meta(jar: string): Promise<{ version: string | null, atlases: Record<string, string> }>
}

export type IconOverride = { url: string, w: number, h: number };

export type PluginIcons = {
    register(icons: Record<string, string>): void,
    get(name: string): IconOverride | null,
    subscribe(listener: () => void): () => void,
    list(): { name: string, svg: string, owner: string, overridden: boolean }[],
    read(name: string): Promise<Uint8Array | null>,
    write(name: string, png: Uint8Array): Promise<void>,
    remove(name: string): Promise<void>
}

export type KeyMode = "toggle" | "hold";

export type KeyAction = {
    id: string,
    title: string,
    context?: string,
    keys?: string[],
    fixed?: boolean,
    group?: string,
    section?: string,
    modes?: boolean,
    hold?: string[]
}

export type PluginKeys = {
    register(actions: KeyAction[]): void,
    get(id: string): string[],
    matches(id: string, event: KeyboardEvent): boolean,
    mode(id: string, event: KeyboardEvent): KeyMode | null,
    handle(id: string, run: () => void, enabled?: () => boolean): () => void,
    subscribe(listener: () => void): () => void
}

export type PluginExports = {
    provide(name: string, value: unknown): void,
    get<T = unknown>(plugin: string, name: string): T | undefined
}

export type PluginApi = {
    manifest: Manifest,
    storage: PluginStorage,
    icons: PluginIcons,
    keys: PluginKeys,
    exports: PluginExports,
    files: PluginFiles,
    minecraft: PluginMinecraft,
    modrinth: PluginModrinth,
    pixelTools: () => (PixelTool & { key: string, plugin: string })[],
    brushes: () => (BrushDef & { key: string, plugin: string })[],
    newItems: () => (NewItem & { key: string, plugin: string })[],
    aiTools: () => (PluginAiTool & { key: string, plugin: string })[],
    notify: (message: string, kind?: "info" | "error") => void,
    log: (...args: unknown[]) => void
}

export type VMRMPlugin = {
    registerEvents: (eventBus: EventBus, api: PluginApi) => void | Promise<void>
}

export function definePlugin(plugin: VMRMPlugin): VMRMPlugin;

export * from "./events";
