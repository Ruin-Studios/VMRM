import { useEffect, useState } from "react";
import { checkForUpdate } from "../system/update";
import "../Variables.css";
import "./StartWindow.css";
import "./Pages.css";
import NewProject from "./newproject/NewProject";
import Projects from "./projects/Projects";
import Settings, { SETTINGS_TABS, type SettingsTab } from "../settings/Settings";
import Plugins from "./plugins/Plugins";
import Assets from "./assets/Assets";
import { notice, useStore } from "../system/store";
import { projectTypes } from "../system/plugin/loader";
import { TypeIcon } from "../ui/common";
import { closeStartWhenDone, EVENTS, onEvent } from "../system/windows";

type ViewType =
  | "newproject"
  | "projects"
  | "settings"
  | "plugins"
  | "assets";

type Props = {
  children: React.ReactNode;
  viewType: ViewType;
};

function App({ version }: { version: string }) {
  const [page, setPage] = useState<ViewType>("projects");
  useEffect(() => { checkForUpdate(); }, []);
  useEffect(() => {
    const off = onEvent(EVENTS.appExit, () => { closeStartWhenDone(); });
    return () => { off.then(f => f()); };
  }, []);
  const message = useStore(notice);
  const [tab, setTab] = useState<SettingsTab>("theme");
  const types = useStore(projectTypes);
  const [newType, setNewType] = useState<string | null>(null);
  const chosenType = types.find(t => t.key === newType)?.key ?? types[0]?.key ?? null;

  function SideBarButton({ children, viewType }: Props) {
    return (<div className={"sideMenuElement" + (page == viewType ? " chosen" : "")} data-view={viewType} onClick={() => {
      setPage(viewType);
    }}>
      {children}
    </div>)
  }

  return (
    <div id="container">
      <div id="sideMenu">
        <div className="sideMenuAppInfo">
          VMRM v{version}
        </div>
        <SideBarButton viewType="newproject">New Project</SideBarButton>
        <SideBarButton viewType="projects">Projects</SideBarButton>
        <SideBarButton viewType="assets">Assets</SideBarButton>
        <SideBarButton viewType="plugins">Plugins</SideBarButton>
        <SideBarButton viewType="settings">Settings</SideBarButton>
      </div>
      <div id="content">
        {page === "newproject" ? (
          <div className="withSubSide">
            <div className="subSideMenu">
              {[...new Set(types.map(t => t.group ?? ""))].map(g => (
                <div key={g}>
                  {g && <div className="subSideGroup">{g}</div>}
                  {types.filter(t => (t.group ?? "") === g).map(t => (
                    <div key={t.key} className={"subSideItem" + (chosenType === t.key ? " chosen" : "")} data-new-type={t.key} title={t.name} onClick={() => setNewType(t.key)}>
                      <TypeIcon icon={t.icon} size={20} />
                      <span>{t.name}</span>
                    </div>
                  ))}
                </div>
              ))}
            </div>
            <div className="subSideContent">
              <NewProject key={chosenType ?? ""} typeKey={chosenType} onCreated={() => setPage("projects")} />
            </div>
          </div>
        )
            : page === "projects" ? <Projects />
              : page === "plugins" ? <Plugins />
              : page === "assets" ? <Assets />
                : (
                  <div className="withSubSide">
                    <div className="subSideMenu">
                      {SETTINGS_TABS.map(t => (
                        <div key={t.id} className={"subSideItem" + (tab === t.id ? " chosen" : "")} data-settings-nav={t.id} onClick={() => setTab(t.id)}>
                          <span>{t.title}</span>
                        </div>
                      ))}
                    </div>
                    <div className="subSideContent">
                      <Settings version={version} tab={tab} />
                    </div>
                  </div>
                )}
      </div>
      {message && <div className={"notice " + message.kind} onClick={() => notice.set(null)}>{message.text}</div>}
    </div>
  );
}

export default App;
