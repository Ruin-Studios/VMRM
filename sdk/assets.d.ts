declare module "*.svg" {
    const text: string;
    export default text;
}

declare module "*.vmbrush" {
    const brush: import("./vmrm").BrushFile;
    export default brush;
}

declare module "*.png" {
    const dataUrl: string;
    export default dataUrl;
}
