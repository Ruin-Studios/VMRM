import React, { useEffect, useState } from "react";
import ReactDOM from "react-dom/client";
import { getVersion } from "@tauri-apps/api/app";
import { getCurrentWindow } from "@tauri-apps/api/window";
import { motion } from "motion/react";
import App from "./startwindow/StartWindow";
import Close from "./assets/close.svg?react";
import ToggleFull from "./assets/toggleFull.svg?react";
import ToggleLess from "./assets/toggleLess.svg?react";
import Minimize from "./assets/minimize.svg?react";
import { loadSettings, reloadSettings } from "./system/settings";
import { loadPlugins } from "./system/plugin/loader";
import { loadProjects, openProject, readProject, reloadProject } from "./system/projects";
import { EVENTS, onEvent, parseLocation } from "./system/windows";
import PanelWindow from "./workspace/PanelWindow";
import Workspace from "./workspace/Workspace";
import { watchTheme } from "./system/theme";
import { errorText, showNotice } from "./system/store";
import { iconOverrides, loadIcons, registerIcons, watchIcons } from "./system/icons";
import { useStore } from "./system/store";
import { hostIconSvgs, Icons } from "./ui/icons";
import { installUpdate, pendingUpdate } from "./system/update";
import { startWindowMcp } from "./system/mcp";
import "./Variables.css";
import "./Default.css";

const appWindow = getCurrentWindow();

const GLYPHS: Record<string, string[]> = {
  V: ["1...1", "1...1", "1...1", ".1.1.", "..1.."],
  M: ["1...1", "11.11", "1.1.1", "1...1", "1...1"],
  R: ["111.", "1..1", "111.", "1.1.", "1..1"]
};

function markCells() {
  const cells: { x: number, y: number }[] = [];
  let left = 0;
  for (const ch of "VMRM") {
    const g = GLYPHS[ch];
    g.forEach((row, y) => [...row].forEach((c, x) => { if (c === "1") cells.push({ x: left + x, y }); }));
    left += g[0].length + 1;
  }
  return { cells, w: left - 1, h: 5 };
}

const MARK = markCells();
const MARK_SVG = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${MARK.w + 1} 6">` + MARK.cells.map(c => `<rect x="${c.x}" y="${c.y}" width="1" height="1" fill="currentColor"/>`).join("") + "</svg>";
const LINES_SVG = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 4 4"><rect x="3" width="1" height="1" fill="currentColor"/><rect x="2" y="1" width="1" height="1" fill="currentColor"/><rect x="1" y="2" width="1" height="1" fill="currentColor"/><rect y="3" width="1" height="1" fill="currentColor"/></svg>`;

function PixelMark() {
  const custom = useStore(iconOverrides).titlebarMark;
  if (custom) {
    const scale = custom.h <= 12 ? 2 : 1;
    return <img src={custom.url} width={custom.w * scale} height={custom.h * scale} draggable={false} data-tauri-drag-region
      style={{ display: "block", flexShrink: 0, position: "relative", imageRendering: "pixelated" }} />;
  }
  const px = 2;
  const w = MARK.w * px, h = MARK.h * px;
  return (
    <svg width={w + 2} height={h + 2} viewBox={`-1 -1 ${w + 2} ${h + 2}`} style={{ display: "block", flexShrink: 0, position: "relative" }} data-tauri-drag-region>
      {MARK.cells.map((c, i) => <rect key={"s" + i} x={c.x * px + 1} y={c.y * px + 1} width={px} height={px} fill="#000" fillOpacity={.35} />)}
      {MARK.cells.map((c, i) => (
        <rect key={i} x={c.x * px} y={c.y * px} width={px} height={px}
          fill={c.y < 2 ? "var(--stressText)" : "var(--primaryText)"} fillOpacity={c.y < 2 ? 1 : .8} />
      ))}
    </svg>
  );
}

const DOTS = "url(\"data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='8' height='8'%3E%3Crect x='6' width='2' height='2'/%3E%3Crect x='4' y='2' width='2' height='2'/%3E%3Crect x='2' y='4' width='2' height='2'/%3E%3Crect y='6' width='2' height='2'/%3E%3C/svg%3E\")";
const FADE = "linear-gradient(to right, #000, rgba(0, 0, 0, .55) 17.5%, transparent 50%)";

function DotBand() {
  const custom = useStore(iconOverrides).titlebarLines;
  if (custom) {
    return (
      <div style={{
        position: "absolute", inset: 0, pointerEvents: "none",
        backgroundImage: `url("${custom.url}")`, backgroundSize: `${custom.w * 2}px ${custom.h * 2}px`, imageRendering: "pixelated",
        maskImage: FADE, WebkitMaskImage: FADE
      }} />
    );
  }
  const mask = `${DOTS}, ${FADE}`;
  return (
    <div style={{
      position: "absolute", inset: 0, pointerEvents: "none", opacity: .26, backgroundColor: "var(--primaryText)",
      maskImage: mask, WebkitMaskImage: mask, maskComposite: "intersect", WebkitMaskComposite: "source-in",
      maskRepeat: "repeat, no-repeat", WebkitMaskRepeat: "repeat, no-repeat", imageRendering: "pixelated"
    }} />
  );
}

function TitleBar({ title }: { title: string }) {
  const [maximized, setMaximized] = useState(false);
  const update = useStore(pendingUpdate);

  useEffect(() => {
    async function init() {
      setMaximized(await appWindow.isMaximized());
    }

    init();

    const unlisten = appWindow.onResized(async () => {
      setMaximized(await appWindow.isMaximized());
    });

    return () => {
      unlisten.then((f) => f());
    };
  }, []);
  return (
    <div style={{
      backgroundColor: "var(--decorationBackground)",
      height: "30px",
      width: "100%",
      userSelect: "none",
      color: "var(--primaryText)",
      paddingLeft: "10px",
      boxSizing: "border-box",
      fontSize: "13px",
      display: "flex",
      alignItems: "center",
      gap: "10px",
      borderBottom: "1px solid rgba(0, 0, 0, .25)",
      boxShadow: "inset 0 1px 0 rgba(255, 255, 255, .06)",
      position: "relative"
    }} data-tauri-drag-region>
      <DotBand />
      <PixelMark />
      <p style={{
        lineHeight: "30px",
        whiteSpace: "nowrap",
        position: "relative"
      }} data-tauri-drag-region>{title === "VMRM" ? "" : title.replace(/ - VMRM$/, "")}</p>
      <div style={{
        display: "flex",
        marginLeft: "auto",
        position: "relative",
        justifyContent: "center",
        alignItems: "center"
      }}>
        {update && (
          <motion.div whileHover={{
            backgroundColor: "var(--chosenWindowButtonBackground)"
          }} transition={{
            duration: 0.1
          }} title={"Update " + update.version} className="window-button" data-action="update" onClick={installUpdate}
            style={{ position: "relative", display: "flex", alignItems: "center", justifyContent: "center", color: "var(--accent)" }}>
            <Icons.update size={14} />
            {update.progress != null && (
              <span style={{ position: "absolute", left: 0, bottom: 0, height: 2, width: (update.progress * 100) + "%", backgroundColor: "var(--accent)" }} />
            )}
          </motion.div>
        )}
        <motion.div whileHover={{
          backgroundColor: "var(--chosenWindowButtonBackground)"
        }} transition={{
          duration: 0.1
        }} title="Minimize" className="window-button" onClick={() =>
          getCurrentWindow().minimize()
        }>
          <Minimize height={17} width={17} style={{
            transform: "translateY(5px)"
          }}></Minimize>
        </motion.div>

        <motion.div whileHover={{
          backgroundColor: "var(--chosenWindowButtonBackground)"
        }} transition={{
          duration: 0.1
        }} title={maximized ? "Restore" : "Maximize"} className="window-button" onClick={() =>
          getCurrentWindow().toggleMaximize()
        }>{!maximized ? (<ToggleFull height={17} width={17} style={{
          transform: "translateY(5px)"
        }}>C</ToggleFull>) : (<ToggleLess height={17} width={17} style={{
          transform: "translateY(5px)"
        }}>C</ToggleLess>)}</motion.div>

        <motion.div whileHover={{
          backgroundColor: "#c92d2d"
        }} transition={{
          duration: 0.1
        }} title="Close" className="window-button" onClick={() =>
          getCurrentWindow().close()
        }>
          <Close height={17} width={17} style={{
            transform: "translateY(5px)"
          }}>C</Close>
        </motion.div>
      </div>
    </div>
  );
}

async function boot() {
  window.addEventListener("contextmenu", e => e.preventDefault());
  const version = await getVersion().catch(() => "");
  const { project: projectId, panel: panelId } = parseLocation();
  registerIcons("vmrm", { ...hostIconSvgs, titlebarMark: MARK_SVG, titlebarLines: LINES_SVG });
  watchIcons();
  const steps: [string, () => Promise<void>][] = [
    ["Settings", loadSettings],
    ["Icons", loadIcons],
    ["Plugins", loadPlugins]
  ];
  if (!projectId) steps.push(["Projects", loadProjects]);
  for (const [name, step] of steps) {
    try {
      await step();
    } catch (e) {
      showNotice(`${name} could not be loaded: ${errorText(e)}`);
    }
  }
  watchTheme();
  onEvent(EVENTS.settingsChanged, () => { reloadSettings(); });
  const root = ReactDOM.createRoot(document.getElementById("root")!);
  if (projectId && panelId) {
    const project = await readProject(projectId) ?? undefined;
    root.render(
      <React.StrictMode>
        <PanelWindow project={project} panelId={panelId} TitleBar={TitleBar} />
      </React.StrictMode>
    );
    return;
  }
  if (projectId) {
    const project = await openProject(projectId);
    root.render(
      <React.StrictMode>
        <TitleBar title={project ? project.name + " - VMRM" : "VMRM"} />
        {project ? <Workspace project={project} /> : <div className="centerMessage">Project not found.</div>}
      </React.StrictMode>
    );
    return;
  }
  onEvent<{ id?: string }>(EVENTS.projectsChanged, p => { (p?.id ? reloadProject(p.id) : loadProjects()).catch(() => { }); });
  startWindowMcp();
  root.render(
    <React.StrictMode>
      <TitleBar title="VMRM" />
      <App version={version} />
    </React.StrictMode>
  );
}

boot();
