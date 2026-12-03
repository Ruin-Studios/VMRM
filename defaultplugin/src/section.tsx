import { Icon, type IconName } from "./icons";

export function Section({ title, icon, actions, collapsed, toggle, vertical, grow, width, data, children }: {
    title: string, icon: IconName, actions?: React.ReactNode, collapsed: boolean, toggle: () => void,
    vertical: boolean, grow?: boolean, width?: number, data: string, children: React.ReactNode
}) {
    const head = (
        <div onClick={toggle} title={title} data-section-head={data}
            style={{
                display: "flex", alignItems: "center", gap: 6, flexShrink: 0, cursor: "pointer",
                backgroundColor: "var(--subSubBackground)", borderBottom: "1px solid var(--subBorder)",
                writingMode: !vertical && collapsed ? "vertical-rl" : undefined,
                height: !vertical && collapsed ? "100%" : 26, width: !vertical && collapsed ? 26 : undefined, padding: !vertical && collapsed ? "6px 0" : "0 4px 0 6px"
            }}>
            <Icon name={collapsed ? (vertical ? "chevronRight" : "chevronLeft") : "chevronDown"} size={9} color="var(--darkText)" />
            <Icon name={icon} size={11} color="var(--darkText)" />
            <span style={{ fontSize: 11, color: "var(--subText)", flex: 1, whiteSpace: "nowrap" }}>{title}</span>
            {!collapsed && actions && <div style={{ display: "flex", alignItems: "center" }} onClick={e => e.stopPropagation()}>{actions}</div>}
        </div>
    );
    return (
        <div data-section={data} data-collapsed={collapsed ? "1" : "0"} style={{
            display: "flex", flexDirection: "column", minWidth: 0, minHeight: 0,
            flex: !collapsed && grow ? "1 1 0" : "0 0 auto",
            width: vertical ? undefined : collapsed ? 26 : width,
            borderBottom: vertical ? "1px solid var(--subBorder)" : "none",
            borderRight: vertical ? "none" : "1px solid var(--subBorder)",
            maxHeight: vertical && !grow && !collapsed ? "45%" : undefined
        }}>
            {head}
            {!collapsed && <div style={{ flex: 1, minHeight: 0, overflow: "auto" }}>{children}</div>}
        </div>
    );
}

export const small = (name: IconName, title: string, onClick: () => void, opts: { on?: boolean, disabled?: boolean, data?: string } = {}) => (
    <div title={title} data-action={opts.data} onClick={opts.disabled ? undefined : onClick} style={{
        width: 22, height: 22, display: "flex", alignItems: "center", justifyContent: "center", opacity: opts.disabled ? .35 : 1,
        backgroundColor: opts.on ? "var(--chosenWindowButtonBackground)" : "transparent", cursor: opts.disabled ? "default" : "pointer"
    }}>
        <Icon name={name} size={11} color={opts.on ? "var(--stressText)" : "var(--darkText)"} />
    </div>
);
