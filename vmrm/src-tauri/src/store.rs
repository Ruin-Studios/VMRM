use serde::de::IgnoredAny;
use serde::{Deserialize, Serialize};
use serde_json::Value;
use std::collections::{HashMap, HashSet};
use std::fs::{self, OpenOptions};
use std::io::{Read, Write};
use std::path::{Path, PathBuf};
use tauri::ipc::{InvokeBody, Request, Response};
use tauri::{AppHandle, Manager};

const FIRST_PACK: &str = "pixels-1.pack";
const COMPACT_MIN: u64 = 1 << 20;

fn valid_id(id: &str) -> bool {
    !id.is_empty() && id.len() <= 64 && id.chars().all(|c| c.is_ascii_alphanumeric() || c == '-')
}

fn pack_gen(name: &str) -> Option<u64> {
    name.strip_prefix("pixels-")?.strip_suffix(".pack")?.parse().ok()
}

fn root(app: &AppHandle) -> Result<PathBuf, String> {
    let dir = app.path().app_data_dir().map_err(|e| e.to_string())?.join("projects");
    fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
    Ok(dir)
}

fn project_dir(app: &AppHandle, id: &str) -> Result<PathBuf, String> {
    if !valid_id(id) {
        return Err(format!("invalid project id: {id}"));
    }
    Ok(root(app)?.join(id))
}

#[derive(Deserialize, Serialize)]
pub struct Header {
    #[serde(default)]
    id: String,
    #[serde(default)]
    name: String,
    #[serde(rename = "type", default)]
    kind: String,
    #[serde(default)]
    created: f64,
    #[serde(default)]
    modified: f64,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    thumb: Option<String>,
    #[serde(default, skip_serializing)]
    data: Option<IgnoredAny>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    blobs: Option<u32>,
}

fn read_header(dir: &Path, id: &str) -> Option<Header> {
    let bytes = fs::read(dir.join("project.json")).ok()?;
    let mut h: Header = serde_json::from_slice(&bytes).ok()?;
    if h.kind.is_empty() {
        return None;
    }
    h.id = id.to_string();
    h.data = None;
    Some(h)
}

#[tauri::command]
pub async fn project_list(app: AppHandle) -> Result<Vec<Header>, String> {
    let root = root(&app)?;
    let dirs: Vec<_> = fs::read_dir(&root).map_err(|e| e.to_string())?.flatten().filter(|e| e.path().is_dir()).collect();
    let size = dirs.len().div_ceil(workers(dirs.len())).max(1);
    Ok(std::thread::scope(|s| {
        let jobs: Vec<_> = dirs
            .chunks(size)
            .map(|part| s.spawn(move || part.iter().filter_map(|e| read_header(&e.path(), &e.file_name().to_string_lossy())).collect::<Vec<_>>()))
            .collect();
        jobs.into_iter().flat_map(|j| j.join().unwrap_or_default()).collect()
    }))
}

#[tauri::command]
pub async fn project_header(app: AppHandle, id: String) -> Result<Option<Header>, String> {
    let dir = project_dir(&app, &id)?;
    Ok(read_header(&dir, &id))
}

struct Ref {
    id: String,
    at: Option<(u64, u64)>,
}

fn collect_refs(v: &Value, out: &mut Vec<Ref>, seen: &mut HashSet<String>) {
    match v {
        Value::Array(list) => list.iter().for_each(|x| collect_refs(x, out, seen)),
        Value::Object(map) => {
            if let Some(Value::String(id)) = map.get("$blob") {
                if valid_id(id) && seen.insert(id.clone()) {
                    let at = match (map.get("o").and_then(Value::as_u64), map.get("l").and_then(Value::as_u64)) {
                        (Some(o), Some(l)) => Some((o, l)),
                        _ => None,
                    };
                    out.push(Ref { id: id.clone(), at });
                }
                return;
            }
            map.values().for_each(|x| collect_refs(x, out, seen));
        }
        _ => {}
    }
}

fn patch_refs(v: &mut Value, offsets: &HashMap<String, (u64, u64)>) {
    match v {
        Value::Array(list) => list.iter_mut().for_each(|x| patch_refs(x, offsets)),
        Value::Object(map) => {
            if let Some(Value::String(id)) = map.get("$blob") {
                if let Some(&(o, l)) = offsets.get(id) {
                    map.insert("o".into(), o.into());
                    map.insert("l".into(), l.into());
                }
                return;
            }
            map.values_mut().for_each(|x| patch_refs(x, offsets));
        }
        _ => {}
    }
}

fn workers(n: usize) -> usize {
    std::thread::available_parallelism().map(|p| p.get()).unwrap_or(4).clamp(1, 8).min(n.max(1))
}

fn read_loose(dir: &Path, ids: &[String]) -> Vec<(String, Vec<u8>)> {
    let size = ids.len().div_ceil(workers(ids.len())).max(1);
    std::thread::scope(|s| {
        let jobs: Vec<_> = ids
            .chunks(size)
            .map(|part| s.spawn(move || part.iter().filter_map(|r| fs::read(dir.join(format!("{r}.bin"))).ok().map(|b| (r.clone(), b))).collect::<Vec<_>>()))
            .collect();
        jobs.into_iter().flat_map(|j| j.join().unwrap_or_default()).collect()
    })
}

fn push_u32(buf: &mut Vec<u8>, n: usize) {
    buf.extend_from_slice(&(n as u32).to_le_bytes());
}

fn backup_legacy(dir: &Path) {
    let current = dir.join("project.json");
    let backup = dir.join("project.legacy.json");
    if backup.exists() {
        return;
    }
    let Ok(mut file) = fs::File::open(&current) else { return };
    let mut head = [0u8; 10];
    let n = file.read(&mut head).unwrap_or(0);
    if n > 0 && !head[..n].starts_with(b"{\"blobs\":") {
        let _ = fs::copy(&current, &backup);
    }
}

fn write_json(dir: &Path, value: &Value) -> Result<Vec<u8>, String> {
    backup_legacy(dir);
    let json = serde_json::to_vec(value).map_err(|e| e.to_string())?;
    let tmp = dir.join("project.json.tmp");
    fs::write(&tmp, &json).map_err(|e| e.to_string())?;
    fs::rename(&tmp, dir.join("project.json")).map_err(|e| e.to_string())?;
    Ok(json)
}

fn slice(pack: &[u8], at: (u64, u64)) -> Option<&[u8]> {
    let (o, l) = (at.0 as usize, at.1 as usize);
    pack.get(o..o.checked_add(l)?)
}

#[tauri::command]
pub async fn project_load(app: AppHandle, id: String, gc: bool) -> Result<Response, String> {
    let dir = project_dir(&app, &id)?;
    let mut json = fs::read(dir.join("project.json")).map_err(|e| e.to_string())?;
    let mut value: Value = serde_json::from_slice(&json).map_err(|e| e.to_string())?;
    let mut refs = Vec::new();
    let mut seen = HashSet::new();
    collect_refs(&value, &mut refs, &mut seen);
    let pack_name = value.get("pack").and_then(Value::as_str).filter(|p| pack_gen(p).is_some()).map(str::to_string);
    let mut pack = match &pack_name {
        Some(p) if refs.iter().any(|r| r.at.is_some()) => fs::read(dir.join(p)).unwrap_or_default(),
        _ => Vec::new(),
    };
    let blob_dir = dir.join("blobs");
    let loose_ids: Vec<String> = refs.iter().filter(|r| r.at.is_none()).map(|r| r.id.clone()).collect();
    let loose = if loose_ids.is_empty() { Vec::new() } else { read_loose(&blob_dir, &loose_ids) };

    if gc {
        let _ = fs::remove_file(dir.join("project.json.tmp"));
        let live: u64 = refs.iter().filter_map(|r| r.at.map(|a| a.1)).sum();
        if let Some(name) = &pack_name {
            let total = pack.len() as u64;
            if total > COMPACT_MIN && total > live * 2 {
                let next = format!("pixels-{}.pack", pack_gen(name).unwrap_or(1) + 1);
                let mut fresh = Vec::with_capacity(live as usize);
                let mut offsets = HashMap::new();
                for r in &refs {
                    if let Some(bytes) = r.at.and_then(|a| slice(&pack, a)) {
                        offsets.insert(r.id.clone(), (fresh.len() as u64, bytes.len() as u64));
                        fresh.extend_from_slice(bytes);
                    }
                }
                fs::write(dir.join(&next), &fresh).map_err(|e| e.to_string())?;
                patch_refs(&mut value, &offsets);
                if let Value::Object(map) = &mut value {
                    map.insert("pack".into(), Value::String(next.clone()));
                }
                json = write_json(&dir, &value)?;
                pack = fresh;
                refs.clear();
                seen.clear();
                collect_refs(&value, &mut refs, &mut seen);
                let _ = fs::remove_file(dir.join(name));
            }
        }
        let current = value.get("pack").and_then(Value::as_str).map(str::to_string);
        if let Ok(entries) = fs::read_dir(&dir) {
            for e in entries.flatten() {
                let name = e.file_name().to_string_lossy().into_owned();
                if pack_gen(&name).is_some() && Some(&name) != current.as_ref() {
                    let _ = fs::remove_file(e.path());
                }
            }
        }
        if let Ok(entries) = fs::read_dir(&blob_dir) {
            let keep: HashSet<&str> = loose_ids.iter().map(|s| s.as_str()).collect();
            for e in entries.flatten() {
                let name = e.file_name().to_string_lossy().into_owned();
                if !name.strip_suffix(".bin").is_some_and(|stem| keep.contains(stem)) {
                    let _ = fs::remove_file(e.path());
                }
            }
            if keep.is_empty() {
                let _ = fs::remove_dir(&blob_dir);
            }
        }
    }

    let mut buf = Vec::with_capacity(json.len() + pack.len() + refs.len() * 48 + 8);
    push_u32(&mut buf, json.len());
    buf.extend_from_slice(&json);
    let packed: Vec<(&String, &[u8])> = refs.iter().filter_map(|r| r.at.and_then(|a| slice(&pack, a)).map(|b| (&r.id, b))).collect();
    push_u32(&mut buf, packed.len() + loose.len());
    for (r, bytes) in packed.into_iter().chain(loose.iter().map(|(r, b)| (r, b.as_slice()))) {
        push_u32(&mut buf, r.len());
        buf.extend_from_slice(r.as_bytes());
        push_u32(&mut buf, bytes.len());
        buf.extend_from_slice(bytes);
    }
    Ok(Response::new(buf))
}

#[derive(Deserialize)]
struct SaveMeta {
    id: String,
    project: Value,
    blobs: Vec<(String, usize)>,
    pack: Option<String>,
}

#[derive(Serialize)]
pub struct SaveResult {
    pack: String,
    offsets: HashMap<String, (u64, u64)>,
}

fn read_u32(bytes: &[u8], at: usize) -> Result<usize, String> {
    bytes
        .get(at..at + 4)
        .map(|b| u32::from_le_bytes([b[0], b[1], b[2], b[3]]) as usize)
        .ok_or_else(|| "truncated body".to_string())
}

#[tauri::command]
pub async fn project_save(app: AppHandle, request: Request<'_>) -> Result<SaveResult, String> {
    let InvokeBody::Raw(body) = request.body() else {
        return Err("expected binary body".into());
    };
    let meta_len = read_u32(body, 0)?;
    let meta_end = 4 + meta_len;
    let mut meta: SaveMeta = serde_json::from_slice(body.get(4..meta_end).ok_or("truncated body")?).map_err(|e| e.to_string())?;
    let dir = project_dir(&app, &meta.id)?;
    fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
    let pack = meta.pack.take().filter(|p| pack_gen(p).is_some()).unwrap_or_else(|| FIRST_PACK.to_string());
    let mut offsets = HashMap::new();
    if !meta.blobs.is_empty() {
        let mut file = OpenOptions::new().create(true).append(true).open(dir.join(&pack)).map_err(|e| e.to_string())?;
        let start = file.metadata().map_err(|e| e.to_string())?.len();
        let mut at = meta_end;
        let mut pos = start;
        for (blob, len) in &meta.blobs {
            if !valid_id(blob) {
                return Err(format!("invalid blob id: {blob}"));
            }
            body.get(at..at + len).ok_or("truncated body")?;
            offsets.insert(blob.clone(), (pos, *len as u64));
            at += len;
            pos += *len as u64;
        }
        file.write_all(&body[meta_end..at]).map_err(|e| e.to_string())?;
        file.flush().map_err(|e| e.to_string())?;
    }
    patch_refs(&mut meta.project, &offsets);
    let Value::Object(map) = &mut meta.project else {
        return Err("project must be an object".into());
    };
    map.insert("pack".into(), Value::String(pack.clone()));
    write_json(&dir, &meta.project)?;
    Ok(SaveResult { pack, offsets })
}
