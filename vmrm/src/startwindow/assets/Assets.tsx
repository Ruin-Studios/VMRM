import { useEffect, useState } from "react";
import type { AssetItem, AssetView } from "vmrm-sdk";
import { assetSources, type Owned } from "../../system/plugin/loader";
import type { AssetSource } from "vmrm-sdk";
import { errorText, showNotice, useStore } from "../../system/store";
import { Icons } from "../../ui/icons";
import { BarButton, PluginIcon, TypeIcon } from "../../ui/common";

function Row({ item, source, onView, onRemoved }: { item: AssetItem, source: Owned<AssetSource>, onView: () => void, onRemoved: () => void }) {
    const [armed, setArmed] = useState(false);

    async function remove() {
        if (!armed) return setArmed(true);
        try {
            await source.remove!(item.id);
            onRemoved();
        } catch (e) {
            setArmed(false);
            showNotice(errorText(e));
        }
    }

    return (
        <div className="pluginRow" data-asset={item.id} onMouseLeave={() => setArmed(false)}
            onClick={e => { if (!(e.target as HTMLElement).closest(".pluginActions")) onView(); }}>
            <div className="pluginIcon">{item.preview ? <TypeIcon icon={item.preview} size={32} /> : <Icons.file size={22} />}</div>
            <div className="pluginMain">
                <div>{item.name}</div>
                {item.info && <div className="dim small">{item.info}</div>}
            </div>
            <div className="pluginActions">
                {item.view && <BarButton onClick={onView} title="View"><Icons.eye size={13} /></BarButton>}
                {source.remove && (
                    <BarButton onClick={remove} armed={armed} title="Delete">
                        {armed ? <Icons.check size={13} /> : <Icons.trash size={13} />}
                    </BarButton>
                )}
            </div>
        </div>
    );
}

function Viewer({ item, onBack }: { item: AssetItem, onBack: () => void }) {
    const [view, setView] = useState<AssetView | null>(null);
    useEffect(() => {
        let live = true;
        Promise.resolve(item.view?.() ?? { preview: item.preview }).then(v => { if (live) setView(v); }).catch(e => showNotice(errorText(e)));
        return () => { live = false; };
    }, [item]);
    const preview = view?.preview ?? item.preview;
    return (
        <div className="page" data-asset-view={item.id}>
            <div className="pageBar" style={{ paddingLeft: 0 }}>
                <BarButton onClick={onBack} title="Back"><Icons.back size={14} /></BarButton>
                <span style={{ color: "var(--stressText)" }}>{item.name}</span>
                {item.info && <span className="dim small">{item.info}</span>}
            </div>
            {preview && (
                <div style={{ padding: 16, display: "flex", justifyContent: "center", borderBottom: "1px solid var(--subBorder)" }}>
                    <TypeIcon icon={preview} size={160} />
                </div>
            )}
            {view?.text && <pre className="small" data-asset-text style={{ margin: 0, padding: "12px 16px", whiteSpace: "pre-wrap", wordBreak: "break-all", userSelect: "text" }}>{view.text}</pre>}
        </div>
    );
}

export default function Assets() {
    const sources = useStore(assetSources);
    const [chosen, setChosen] = useState<string | null>(null);
    const source = sources.find(s => s.key === chosen) ?? sources[0];
    const [items, setItems] = useState<AssetItem[] | null>(null);
    const [viewing, setViewing] = useState<string | null>(null);
    const [tick, setTick] = useState(0);

    useEffect(() => {
        if (!source) return;
        let live = true;
        setItems(null);
        Promise.resolve(source.list()).then(list => { if (live) setItems(list); }).catch(e => { if (live) setItems([]); showNotice(errorText(e)); });
        return () => { live = false; };
    }, [source?.key, tick]);

    async function importFiles() {
        try {
            const n = await source!.import!();
            if (n !== 0) setTick(t => t + 1);
        } catch (e) {
            showNotice(errorText(e));
        }
    }

    const opened = viewing ? items?.find(i => i.id === viewing) : undefined;

    return (
        <div className="withSubSide">
            <div className="subSideMenu">
                {sources.map(s => (
                    <div key={s.key} className={"subSideItem" + (source?.key === s.key ? " chosen" : "")} data-asset-source={s.key}
                        onClick={() => { setChosen(s.key); setViewing(null); }}>
                        {s.icon && <PluginIcon icon={s.icon} size={16} />}
                        <span>{s.title}</span>
                    </div>
                ))}
            </div>
            <div className="subSideContent">
                {!source ? <div className="centerMessage dim">0</div>
                    : opened ? <Viewer item={opened} onBack={() => setViewing(null)} />
                        : (
                            <div className="page">
                                <div className="pageBar">
                                    <span className="dim">{items?.length ?? ""}</span>
                                    <div className="barRight">
                                        <BarButton onClick={() => setTick(t => t + 1)} title="Reload"><Icons.reload size={14} /></BarButton>
                                        {source.import && <BarButton onClick={importFiles} title="Import"><Icons.import size={14} /></BarButton>}
                                    </div>
                                </div>
                                {items?.map(i => <Row key={i.id} item={i} source={source} onView={() => setViewing(i.id)} onRemoved={() => setTick(t => t + 1)} />)}
                            </div>
                        )}
            </div>
        </div>
    );
}
