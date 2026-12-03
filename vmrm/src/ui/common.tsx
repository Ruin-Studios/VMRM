import { Component, useState, type ReactNode } from "react";
import { Icons } from "./icons";
import { useStore } from "../system/store";
import { iconNameOf, iconOverrides, overrideSize } from "../system/icons";

type ButtonProps = {
    children: ReactNode,
    onClick?: () => void,
    title?: string,
    armed?: boolean,
    disabled?: boolean,
    "data-action"?: string
};

function button(base: string) {
    return function Button({ children, onClick, title, armed, disabled, "data-action": action }: ButtonProps) {
        return (
            <div className={base + (armed ? " armed" : "") + (disabled ? " disabled" : "")}
                title={title} aria-label={title} role="button" onClick={onClick} data-action={action}>
                {children}
            </div>
        );
    };
}

export const BarButton = button("barButton");
export const SquareButton = button("squareButton");

export function TypeIcon({ icon, size = 24 }: { icon?: string, size?: number }) {
    const [smooth, setSmooth] = useState(false);
    if (!icon) return <Icons.folder size={size} />;
    if (icon.trim().startsWith("<svg")) return <span style={{ display: "flex", width: size, height: size }} dangerouslySetInnerHTML={{ __html: icon.replace("<svg", `<svg width="${size}" height="${size}"`) }} />;
    const src = icon.trim().startsWith("<svg") ? "data:image/svg+xml;charset=utf-8," + encodeURIComponent(icon) : icon;
    return <img src={src} width={size} height={size} style={{ imageRendering: smooth ? "auto" : "pixelated", display: "block" }} draggable={false}
        onLoad={e => setSmooth(!src.startsWith("data:image/svg") && e.currentTarget.naturalWidth > size * 2)} />;
}

export function PluginIcon({ icon, size = 14, className }: { icon?: string, size?: number, className?: string }) {
    const overrides = useStore(iconOverrides);
    if (!icon) return null;
    const o = icon.trim().startsWith("<svg") ? overrides[iconNameOf(icon) ?? ""] : undefined;
    if (o) return <img src={o.url} data-icon-override {...overrideSize(o, size)} className={className} style={{ imageRendering: "pixelated", display: "block" }} draggable={false} />;
    if (icon.trim().startsWith("<svg")) {
        const html = icon.replace("<svg", `<svg width="${size}" height="${size}"`);
        return <span className={"pluginSvg " + (className ?? "")} style={{ display: "flex" }} dangerouslySetInnerHTML={{ __html: html }} />;
    }
    return <img src={icon} width={size} height={size} style={{ imageRendering: "pixelated", display: "block" }} draggable={false} />;
}

type BoundaryState = { error: Error | null, key?: unknown };

export class ErrorBoundary extends Component<{ children: ReactNode, resetKey?: unknown }, BoundaryState> {
    state: BoundaryState = { error: null };

    static getDerivedStateFromError(error: Error) {
        return { error };
    }

    static getDerivedStateFromProps(props: { resetKey?: unknown }, state: BoundaryState) {
        return props.resetKey !== state.key ? { error: null, key: props.resetKey } : null;
    }

    render() {
        if (!this.state.error) return this.props.children;
        return (
            <div className="centerMessage dangerText">
                <Icons.warning size={24} />
                <div className="small">{this.state.error.message}</div>
            </div>
        );
    }
}
