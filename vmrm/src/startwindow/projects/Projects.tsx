import { useEffect, useState } from "react";
import "../../Variables.css";
import "../StartWindow.css";
import { projectTypes } from "../../system/plugin/loader";
import { deleteProject, projects, readProject, type ProjectEntry } from "../../system/projects";
import { openProjectWindow } from "../../system/windows";
import { errorText, showNotice, useStore } from "../../system/store";
import { Icons } from "../../ui/icons";
import { TypeIcon } from "../../ui/common";

function Thumb({ project }: { project: ProjectEntry }) {
  const types = useStore(projectTypes);
  const type = types.find(t => t.key === project.type);
  const [legacy, setLegacy] = useState<string | undefined>(undefined);
  const stale = !project.thumb && !project.blobs && !!type?.thumbnail;

  useEffect(() => {
    if (!stale) return;
    let live = true;
    readProject(project.id).then(p => {
      if (!live || !p) return;
      try {
        setLegacy(type!.thumbnail!(p.data));
      } catch { }
    });
    return () => { live = false; };
  }, [stale, project.id, project.modified]);

  const src = project.thumb ?? legacy;
  if (!type) return <div className="projectThumb" title={project.type}><Icons.warning size={16} /></div>;
  return (
    <div className="projectThumb">
      {src ? <img src={src} draggable={false} /> : <TypeIcon icon={type.icon} size={24} />}
    </div>
  );
}

function date(ms: number) {
  const d = new Date(ms);
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

function Projects() {
  const list = useStore(projects);
  const types = useStore(projectTypes);
  const [armed, setArmed] = useState<string | null>(null);

  if (!list.length) {
    return (
      <div id="container" style={{
          position: "relative"
      }}>
          <div style={{
              position: "absolute",
              top: "50%",
              left: "50%",
              WebkitTransform: "translateX(-50%) translateY(-50%)",
              transform : "translateX(-50%) translateY(-50%)",
              textAlign: "center",
              color: "var(--darkText)"
          }}>No projects.</div>
      </div>
    );
  }

  async function remove(id: string) {
    if (armed !== id) {
      setArmed(id);
      return;
    }
    setArmed(null);
    try {
      await deleteProject(id);
    } catch (e) {
      showNotice("Project could not be deleted: " + errorText(e));
    }
  }

  return (
    <div className="page">
      {list.map(p => {
        const type = types.find(t => t.key === p.type);
        return (
          <div key={p.id} className={"projectRow" + (type ? "" : " missing")} data-project={p.id}
            onClick={() => type && openProjectWindow(p).catch(e => showNotice("Project could not be opened: " + errorText(e)))} onMouseLeave={() => armed === p.id && setArmed(null)}>
            <Thumb project={p} />
            <div className="projectText">
              <span className="projectName">{p.name}</span>
              <span className="dim small">{type ? [type.group, type.name].filter(Boolean).join(" · ") : p.type}</span>
            </div>
            <span className="dim small">{date(p.modified)}</span>
            <div className={"barButton" + (armed === p.id ? " armed" : "")} title="Delete"
              onClick={e => { e.stopPropagation(); remove(p.id); }}>
              {armed === p.id ? <Icons.check size={12} /> : <Icons.trash size={12} />}
            </div>
          </div>
        );
      })}
    </div>
  );
}

export default Projects;
