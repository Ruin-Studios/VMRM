import { useEffect, useState } from "react";
import type { OptionValue, ProjectOption } from "vmrm-sdk";
import { invoke } from "@tauri-apps/api/core";
import "../../Variables.css";
import "../StartWindow.css";
import { projectTypes } from "../../system/plugin/loader";
import { createProject, projects } from "../../system/projects";
import { openProjectWindow } from "../../system/windows";
import { errorText, showNotice, useStore } from "../../system/store";
import { Icons } from "../../ui/icons";
import { SquareButton, TypeIcon } from "../../ui/common";

function valid(pattern: string | undefined, value: OptionValue) {
  if (!pattern) return true;
  try {
    return new RegExp("^(?:" + pattern + ")$").test(String(value));
  } catch {
    return true;
  }
}

const NAME_STEP = "";

function bytesToDataUrl(bytes: Uint8Array, type: string) {
  return new Promise<string>((resolve, reject) => {
    const r = new FileReader();
    r.onload = () => resolve(String(r.result));
    r.onerror = () => reject(r.error);
    r.readAsDataURL(new Blob([bytes as BlobPart], { type }));
  });
}

function NewProject({ typeKey, onCreated }: { typeKey: string | null, onCreated: () => void }) {
  const types = useStore(projectTypes);
  const type = types.find(t => t.key === typeKey) ?? types[0];
  const [values, setValues] = useState<Record<string, OptionValue>>({});
  const [name, setName] = useState("");
  const [busy, setBusy] = useState(false);
  const [step, setStep] = useState(0);
  const [loaded, setLoaded] = useState<Record<string, OptionValue[]>>({});

  useEffect(() => {
    let live = true;
    setLoaded({});
    for (const o of type?.options ?? []) {
      if (!o.choicesFrom) continue;
      o.choicesFrom().then(list => { if (live && Array.isArray(list)) setLoaded(l => ({ ...l, [o.id]: list })); }).catch(e => { if (live) showNotice(errorText(e)); });
    }
    return () => { live = false; };
  }, [type?.key]);

  if (!type) {
    return <div className="centerMessage">No project types.</div>;
  }

  const opts = (type.options ?? []).map(o => o.choicesFrom ? { ...o, choices: loaded[o.id] ?? [] } : o);
  const options = Object.fromEntries(opts.map(o => [o.id, values[o.id] ?? (o.default === "" && !o.fill && o.choices?.length ? o.choices[0] : o.default ?? o.choices?.[0] ?? "")]));
  const shown = (o: ProjectOption) => {
    try {
      return !o.when || o.when(options);
    } catch {
      return true;
    }
  };
  const visible = opts.filter(shown);
  const fine = (o: ProjectOption) => valid(o.pattern, options[o.id]) && (!o.required || String(options[o.id]).trim() !== "");
  const ok = visible.every(fine);

  const keys: string[] = [];
  for (const o of opts) if (!keys.includes(o.step ?? NAME_STEP)) keys.push(o.step ?? NAME_STEP);
  if (!keys.includes(NAME_STEP)) keys.unshift(NAME_STEP);
  const steps = keys.map(k => ({ key: k, title: k || "Project", options: visible.filter(o => (o.step ?? NAME_STEP) === k) }))
    .filter(s => s.key === NAME_STEP || s.options.length);
  const current = Math.min(step, steps.length - 1);
  const page = steps[current];
  const stepOk = (i: number) => steps[i].options.every(fine);
  const reachable = (i: number) => steps.slice(0, i).every((_, j) => stepOk(j));

  async function applyFill(o: ProjectOption, value: string) {
    if (!o.fill) return;
    try {
      const r = await o.fill(value);
      if (typeof r === "string") {
        setValues(v => ({ ...v, [o.id]: "" }));
        showNotice(r);
        return;
      }
      if (r?.values) setValues(v => ({ ...v, ...r.values, [o.id]: value }));
      if (r?.name) setName(n => n.trim() ? n : r.name!);
    } catch (e) {
      showNotice(errorText(e));
    }
  }

  async function pick(o: ProjectOption) {
    const filters = o.extensions?.length ? [{ name: o.label ?? o.id, extensions: o.extensions }] : [];
    const path = await invoke<string | null>(o.kind === "folder" ? "pick_folder" : "pick_file", o.kind === "folder" ? {} : { filters })
      .catch(e => { showNotice(errorText(e)); return null; });
    if (!path) return;
    setValues(v => ({ ...v, [o.id]: path }));
    await applyFill(o, path);
  }

  async function pickImage(o: ProjectOption) {
    try {
      const path = await invoke<string | null>("pick_file", { filters: [{ name: "PNG", extensions: ["png"] }] });
      if (!path) return;
      const bytes = new Uint8Array(await invoke<ArrayBuffer>("read_picked", { path }));
      setValues(v => ({ ...v, [o.id]: "" }));
      const url = await bytesToDataUrl(bytes, "image/png");
      setValues(v => ({ ...v, [o.id]: url }));
    } catch (e) {
      showNotice(errorText(e));
    }
  }

  async function generate(o: ProjectOption) {
    if (!o.generate) return;
    try {
      const url = await o.generate(options, name.trim() || type.name);
      setValues(v => ({ ...v, [o.id]: url }));
    } catch (e) {
      showNotice(errorText(e));
    }
  }

  async function create() {
    if (busy || !ok) return;
    setBusy(true);
    try {
      const existing = type.single ? projects.get().find(p => p.type === type.key) : undefined;
      if (existing) {
        onCreated();
        await openProjectWindow(existing);
        return;
      }
      const p = await createProject(name.trim() || type.name, type.key, options);
      setName("");
      onCreated();
      await openProjectWindow(p);
    } catch (e) {
      showNotice("Project could not be created: " + errorText(e));
    } finally {
      setBusy(false);
    }
  }

  function enter(e: React.KeyboardEvent) {
    if (e.key !== "Enter") return;
    if (current < steps.length - 1) { if (stepOk(current)) setStep(current + 1); }
    else create();
  }

  function control(o: ProjectOption) {
    const value = options[o.id];
    const set = (v: OptionValue) => setValues(s => ({ ...s, [o.id]: v }));
    if (o.kind === "folder" || o.kind === "file") return (
      <div className="wizardControl">
        <SquareButton onClick={() => pick(o)} title={o.label ?? o.id}>
          {o.kind === "folder" ? (value ? <Icons.folderOpen size={14} /> : <Icons.folder size={14} />) : <Icons.file size={13} />}
        </SquareButton>
        {value !== "" && (
          <>
            <span className="wizardPath" title={String(value)}>{String(value).split(/[\\/]/).filter(Boolean).pop()}</span>
            <SquareButton onClick={() => set("")} title="Clear"><Icons.close size={11} /></SquareButton>
          </>
        )}
      </div>
    );
    if (o.kind === "image") return (
      <div className="wizardControl">
        <div className="wizardImage">{value !== "" && <img src={String(value)} draggable={false} />}</div>
        <div className="wizardButtons">
          <SquareButton onClick={() => pickImage(o)} title="PNG"><Icons.folderOpen size={14} /></SquareButton>
          {o.generate && <SquareButton onClick={() => generate(o)} title="Generate"><Icons.reload size={13} /></SquareButton>}
          {value !== "" && <SquareButton onClick={() => set("")} title="Clear"><Icons.close size={11} /></SquareButton>}
        </div>
      </div>
    );
    if (o.choices && o.choices.length > 8) return (
      <select className="wizardSelect" data-option={o.id} title={o.label ?? o.id} value={String(value)}
        onChange={e => { const c = o.choices!.find(x => String(x) === e.target.value); set(c ?? e.target.value); }}>
        {o.choices.map(c => <option key={String(c)} value={String(c)}>{String(c)}</option>)}
      </select>
    );
    if (o.choices) return (
      <div className="choice" title={o.label ?? o.id}>
        {o.choices.map(c => (
          <div key={String(c)} className={"choiceItem" + (value === c ? " chosen" : "")} data-choice={String(c)} onClick={() => set(c)}>{c}</div>
        ))}
      </div>
    );
    return (
      <input className={"textInput wizardText" + (valid(o.pattern, value) ? "" : " invalid")} data-option={o.id}
        value={String(value)} placeholder={o.label ?? o.id} spellCheck={false}
        onChange={e => set(e.target.value)} onKeyDown={enter} />
    );
  }

  return (
    <div className="page wizard" data-type={type.key}>
      <div className="wizardHead">
        <TypeIcon icon={type.icon} size={32} />
        <div>
          <div className="wizardTitle">{type.name}</div>
          {type.description && <div className="dim small">{type.description}</div>}
        </div>
      </div>
      {steps.length > 1 && (
        <div className="wizardSteps">
          {steps.map((s, i) => (
            <div key={s.key} data-step={s.title} className={"wizardStep" + (i === current ? " chosen" : "") + (i < current ? " done" : "") + (reachable(i) ? "" : " disabled")}
              onClick={() => reachable(i) && setStep(i)}>
              <span className="wizardNumber">{i < current ? <Icons.check size={9} /> : i + 1}</span>
              <span>{s.title}</span>
            </div>
          ))}
        </div>
      )}
      <div className="wizardBody">
        {page.key === NAME_STEP && (
          <div className="wizardRow">
            <span className="wizardLabel">Name</span>
            <input className="textInput wizardText" value={name} placeholder={type.name} spellCheck={false} data-field="name"
              onChange={e => setName(e.target.value)} onKeyDown={enter} />
          </div>
        )}
        {page.options.map(o => (
          <div key={o.id} className="wizardRow" data-option-row={o.id}>
            <span className="wizardLabel">{o.label ?? o.id}</span>
            {control(o)}
          </div>
        ))}
      </div>
      <div className="wizardFoot">
        {current > 0 && <SquareButton onClick={() => setStep(current - 1)} title="Back"><Icons.back size={13} /></SquareButton>}
        <span style={{ flex: 1 }} />
        {current < steps.length - 1 ? (
          <SquareButton onClick={() => setStep(current + 1)} disabled={!stepOk(current)} title="Next"><Icons.chevronRight size={12} /></SquareButton>
        ) : (
          <div className={"wizardCreate" + (busy || !ok ? " disabled" : "")} data-action="create" title="Create" onClick={create}>
            <Icons.plus size={13} />
          </div>
        )}
      </div>
    </div>
  );
}

export default NewProject;
