use serde::{Deserialize, Serialize};
use std::collections::{HashMap, HashSet};
use std::io::Read;
use std::fs;
use std::path::{Component, Path, PathBuf};
use std::sync::Mutex;
use tauri::{AppHandle, Manager, State};
use tauri_plugin_dialog::DialogExt;
use tauri_plugin_opener::OpenerExt;

mod icons;
mod mcp;
mod store;

pub fn mcp_bridge(args: &[String]) {
    mcp::bridge(args);
}

#[derive(Default)]
struct Granted {
    files: Mutex<HashSet<PathBuf>>,
    picked: Mutex<HashSet<PathBuf>>,
    folders: Mutex<HashSet<PathBuf>>,
}

#[derive(Deserialize)]
struct Filter {
    name: String,
    extensions: Vec<String>,
}

#[derive(Serialize)]
struct WriteResult {
    written: usize,
    skipped: usize,
}

pub(crate) fn test_pick() -> Option<PathBuf> {
    if cfg!(debug_assertions) {
        std::env::var_os("VMRM_TEST_PICK").map(PathBuf::from)
    } else {
        None
    }
}

#[tauri::command]
async fn pick_save_path(
    app: AppHandle,
    granted: State<'_, Granted>,
    default_name: String,
    filters: Vec<Filter>,
) -> Result<Option<String>, String> {
    let path = match test_pick() {
        Some(dir) => Some(dir.join(&default_name)),
        None => {
            let mut dialog = app.dialog().file().set_file_name(&default_name);
            for f in &filters {
                let ext: Vec<&str> = f.extensions.iter().map(String::as_str).collect();
                dialog = dialog.add_filter(&f.name, &ext);
            }
            dialog
                .blocking_save_file()
                .map(|p| p.into_path().map_err(|e| e.to_string()))
                .transpose()?
        }
    };
    Ok(path.map(|p| {
        let text = p.to_string_lossy().into_owned();
        granted.files.lock().unwrap().insert(p);
        text
    }))
}

#[tauri::command]
async fn pick_folder(app: AppHandle, granted: State<'_, Granted>) -> Result<Option<String>, String> {
    let path = match test_pick() {
        Some(dir) => Some(dir),
        None => app
            .dialog()
            .file()
            .blocking_pick_folder()
            .map(|p| p.into_path().map_err(|e| e.to_string()))
            .transpose()?,
    };
    Ok(path.map(|p| {
        let text = p.to_string_lossy().into_owned();
        granted.folders.lock().unwrap().insert(p);
        text
    }))
}

fn granted_folder(granted: &Granted, root: &str) -> Result<PathBuf, String> {
    let root = PathBuf::from(root);
    if granted.folders.lock().unwrap().contains(&root) {
        Ok(root)
    } else {
        Err("folder was not picked by the user".into())
    }
}

fn folders_file(app: &AppHandle) -> Result<PathBuf, String> {
    app.path().app_config_dir().map(|d| d.join("folders.json")).map_err(|e| e.to_string())
}

fn saved_folders(app: &AppHandle) -> Vec<PathBuf> {
    folders_file(app)
        .ok()
        .and_then(|p| fs::read_to_string(p).ok())
        .and_then(|t| serde_json::from_str::<Vec<String>>(&t).ok())
        .unwrap_or_default()
        .into_iter()
        .map(PathBuf::from)
        .collect()
}

#[tauri::command]
fn remember_folder(app: AppHandle, granted: State<'_, Granted>, root: String) -> Result<(), String> {
    let root = granted_folder(&granted, &root)?;
    let mut list: Vec<String> = saved_folders(&app).into_iter().map(|p| p.to_string_lossy().into_owned()).collect();
    let text = root.to_string_lossy().into_owned();
    if !list.contains(&text) {
        list.push(text);
        let file = folders_file(&app)?;
        if let Some(parent) = file.parent() {
            fs::create_dir_all(parent).map_err(|e| e.to_string())?;
        }
        fs::write(file, serde_json::to_string(&list).map_err(|e| e.to_string())?).map_err(|e| e.to_string())?;
    }
    Ok(())
}

#[derive(Serialize)]
struct DirEntry {
    name: String,
    dir: bool,
}

#[tauri::command]
fn list_dir(granted: State<'_, Granted>, root: String, path: String) -> Result<Option<Vec<DirEntry>>, String> {
    let root = granted_folder(&granted, &root)?;
    let target = if path.is_empty() { root } else { safe_join(&root, &path).ok_or(format!("invalid path: {path}"))? };
    let Ok(entries) = fs::read_dir(&target) else { return Ok(None) };
    let mut out: Vec<DirEntry> = entries
        .flatten()
        .take(5000)
        .map(|e| DirEntry { name: e.file_name().to_string_lossy().into_owned(), dir: e.file_type().map(|t| t.is_dir()).unwrap_or(false) })
        .collect();
    out.sort_by(|a, b| a.name.cmp(&b.name));
    Ok(Some(out))
}

#[derive(Deserialize)]
struct WriteMeta {
    path: Option<String>,
    root: Option<String>,
    overwrite: Option<bool>,
    files: Option<Vec<(String, usize)>>,
}

fn split_body<'a>(request: &'a tauri::ipc::Request<'_>) -> Result<(WriteMeta, &'a [u8]), String> {
    let tauri::ipc::InvokeBody::Raw(body) = request.body() else {
        return Err("expected binary body".into());
    };
    let len = body.get(0..4).map(|b| u32::from_le_bytes([b[0], b[1], b[2], b[3]]) as usize).ok_or("truncated body")?;
    let meta = serde_json::from_slice(body.get(4..4 + len).ok_or("truncated body")?).map_err(|e| e.to_string())?;
    Ok((meta, &body[4 + len..]))
}

#[tauri::command]
async fn write_file(granted: State<'_, Granted>, request: tauri::ipc::Request<'_>) -> Result<(), String> {
    let (meta, data) = split_body(&request)?;
    let path = PathBuf::from(meta.path.ok_or("path is missing")?);
    if !granted.files.lock().unwrap().contains(&path) {
        return Err("file was not picked by the user".into());
    }
    fs::write(path, data).map_err(|e| e.to_string())
}

#[tauri::command]
async fn write_tree(granted: State<'_, Granted>, request: tauri::ipc::Request<'_>) -> Result<WriteResult, String> {
    let (meta, data) = split_body(&request)?;
    let root = granted_folder(&granted, &meta.root.ok_or("root is missing")?)?;
    let overwrite = meta.overwrite.unwrap_or(true);
    let mut result = WriteResult { written: 0, skipped: 0 };
    let mut at = 0;
    for (path, len) in meta.files.unwrap_or_default() {
        let bytes = data.get(at..at + len).ok_or("truncated body")?;
        at += len;
        let target = safe_join(&root, &path).ok_or(format!("invalid path: {path}"))?;
        if !overwrite && target.exists() {
            result.skipped += 1;
            continue;
        }
        if let Some(parent) = target.parent() {
            fs::create_dir_all(parent).map_err(|e| e.to_string())?;
        }
        fs::write(&target, bytes).map_err(|e| e.to_string())?;
        result.written += 1;
    }
    Ok(result)
}

fn bedrock_dev_root() -> Option<PathBuf> {
    if cfg!(debug_assertions) {
        if let Some(dir) = std::env::var_os("VMRM_TEST_BEDROCK") {
            return Some(PathBuf::from(dir));
        }
    }
    let roaming = std::env::var_os("APPDATA").map(|a| PathBuf::from(a).join("Minecraft Bedrock").join("Users").join("Shared").join("games").join("com.mojang"));
    let uwp = std::env::var_os("LOCALAPPDATA").map(|a| PathBuf::from(a).join("Packages").join("Microsoft.MinecraftUWP_8wekyb3d8bbwe").join("LocalState").join("games").join("com.mojang"));
    [roaming, uwp].into_iter().flatten().find(|p| p.is_dir()).map(|p| p.join("development_resource_packs"))
}

fn in_bedrock_dev(path: &Path) -> bool {
    bedrock_dev_root().is_some_and(|base| path.starts_with(&base) && path != base)
}

#[tauri::command]
fn bedrock_dev_pack(granted: State<'_, Granted>, name: String, reset: bool) -> Result<String, String> {
    if name.is_empty() || name.len() > 64 || !name.chars().all(|c| c.is_ascii_alphanumeric() || c == '_' || c == '-') {
        return Err("invalid name".into());
    }
    let base = bedrock_dev_root().ok_or("Minecraft Bedrock was not found.")?;
    let dir = base.join(&name);
    if reset && dir.is_dir() {
        fs::remove_dir_all(&dir).map_err(|e| e.to_string())?;
    }
    fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
    granted.folders.lock().unwrap().insert(dir.clone());
    Ok(dir.to_string_lossy().into_owned())
}

#[tauri::command]
fn work_folder(app: AppHandle, granted: State<'_, Granted>, name: String, reset: bool) -> Result<String, String> {
    if name.is_empty() || name.len() > 64 || !name.chars().all(|c| c.is_ascii_alphanumeric() || c == '_' || c == '-') {
        return Err("invalid name".into());
    }
    let dir = app.path().app_local_data_dir().map_err(|e| e.to_string())?.join("files").join(&name);
    if reset && dir.is_dir() {
        fs::remove_dir_all(&dir).map_err(|e| e.to_string())?;
    }
    fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
    granted.folders.lock().unwrap().insert(dir.clone());
    Ok(dir.to_string_lossy().into_owned())
}

#[tauri::command]
fn remove_files(granted: State<'_, Granted>, root: String, paths: Vec<String>) -> Result<u32, String> {
    let root = granted_folder(&granted, &root)?;
    let dev = in_bedrock_dev(&root);
    let mut removed = 0;
    for path in paths {
        let target = safe_join(&root, &path).ok_or(format!("invalid path: {path}"))?;
        let ext = target.extension().and_then(|e| e.to_str());
        if !matches!(ext, Some("java" | "kt")) && !(dev && matches!(ext, Some("png" | "tga" | "json"))) {
            return Err(format!("invalid path: {path}"));
        }
        if target.is_file() && fs::remove_file(&target).is_ok() {
            removed += 1;
            let mut dir = target.parent().map(Path::to_path_buf);
            while let Some(d) = dir {
                if d == root || fs::remove_dir(&d).is_err() {
                    break;
                }
                dir = d.parent().map(Path::to_path_buf);
            }
        }
    }
    Ok(removed)
}

#[tauri::command]
fn reveal_path(app: AppHandle, granted: State<'_, Granted>, root: String, path: String) -> Result<(), String> {
    let root = granted_folder(&granted, &root)?;
    let joined = if path.is_empty() { root.clone() } else { safe_join(&root, &path).ok_or(format!("invalid path: {path}"))? };
    let mut target: PathBuf = joined.components().collect();
    if target.is_file() {
        return app.opener().reveal_item_in_dir(&target).map_err(|e| e.to_string());
    }
    while !target.is_dir() && target != root {
        match target.parent() {
            Some(p) => target = p.to_path_buf(),
            None => break,
        }
    }
    app.opener().open_path(target.to_string_lossy(), None::<&str>).map_err(|e| e.to_string())
}

#[tauri::command]
fn read_text(granted: State<'_, Granted>, root: String, path: String) -> Result<Option<String>, String> {
    let root = granted_folder(&granted, &root)?;
    let target = safe_join(&root, &path).ok_or(format!("invalid path: {path}"))?;
    Ok(fs::read_to_string(target).ok())
}

#[tauri::command]
fn mod_root(granted: State<'_, Granted>, root: String) -> Result<String, String> {
    let picked = granted_folder(&granted, &root)?;
    let manifest = |res: &Path| ["META-INF/mods.toml", "META-INF/neoforge.mods.toml", "fabric.mod.json"].iter().any(|m| res.join(m).is_file());
    let below = ["", "src", "src/main", "src/main/resources", "src/main/resources/META-INF"];
    let mut found: Option<PathBuf> = None;
    for dir in picked.ancestors().take(5) {
        if !manifest(&dir.join("src/main/resources")) {
            continue;
        }
        let rel = picked.strip_prefix(dir).map(|r| r.components().map(|c| c.as_os_str().to_string_lossy().into_owned()).collect::<Vec<_>>().join("/")).unwrap_or_default();
        if below.contains(&rel.as_str()) {
            found = Some(dir.to_path_buf());
        }
    }
    if found.is_none() && picked.file_name().map(|n| n == "META-INF").unwrap_or(false) {
        if let Some(parent) = picked.parent() {
            if manifest(parent) {
                found = Some(parent.to_path_buf());
            }
        }
    }
    let root = found.unwrap_or(picked);
    let text = root.to_string_lossy().into_owned();
    granted.folders.lock().unwrap().insert(root);
    Ok(text)
}

#[tauri::command]
fn gradle_root_properties(granted: State<'_, Granted>, root: String) -> Result<Option<String>, String> {
    let root = granted_folder(&granted, &root)?;
    let is_root = |d: &Path| d.join("settings.gradle").is_file() || d.join("settings.gradle.kts").is_file();
    if is_root(&root) {
        return Ok(None);
    }
    for dir in root.ancestors().skip(1).take(4) {
        if is_root(dir) {
            return Ok(fs::read_to_string(dir.join("gradle.properties")).ok());
        }
    }
    Ok(None)
}

#[tauri::command]
fn read_bytes(granted: State<'_, Granted>, root: String, path: String) -> Result<tauri::ipc::Response, String> {
    let root = granted_folder(&granted, &root)?;
    let target = safe_join(&root, &path).ok_or(format!("invalid path: {path}"))?;
    fs::read(target).map(tauri::ipc::Response::new).map_err(|e| e.to_string())
}

#[tauri::command]
async fn pick_file(app: AppHandle, granted: State<'_, Granted>, filters: Vec<Filter>) -> Result<Option<String>, String> {
    let path = match test_pick() {
        Some(p) if p.is_file() => Some(p),
        Some(_) => None,
        None => {
            let mut dialog = app.dialog().file();
            for f in &filters {
                let ext: Vec<&str> = f.extensions.iter().map(String::as_str).collect();
                dialog = dialog.add_filter(&f.name, &ext);
            }
            dialog
                .blocking_pick_file()
                .map(|p| p.into_path().map_err(|e| e.to_string()))
                .transpose()?
        }
    };
    Ok(path.map(|p| {
        let text = p.to_string_lossy().into_owned();
        granted.picked.lock().unwrap().insert(p);
        text
    }))
}

#[tauri::command]
fn read_picked(granted: State<'_, Granted>, path: String) -> Result<tauri::ipc::Response, String> {
    let path = PathBuf::from(path);
    if !granted.picked.lock().unwrap().contains(&path) {
        return Err("file was not picked by the user".into());
    }
    let size = fs::metadata(&path).map_err(|e| e.to_string())?.len();
    if size > 512 * 1024 * 1024 {
        return Err("file is too large".into());
    }
    fs::read(path).map(tauri::ipc::Response::new).map_err(|e| e.to_string())
}

#[derive(Serialize)]
struct OpenedText {
    name: String,
    text: String,
}

#[tauri::command]
async fn open_text_file(app: AppHandle, filters: Vec<Filter>) -> Result<Option<OpenedText>, String> {
    let path = match test_pick() {
        Some(p) if p.is_file() => Some(p),
        Some(_) => None,
        None => {
            let mut dialog = app.dialog().file();
            for f in &filters {
                let ext: Vec<&str> = f.extensions.iter().map(String::as_str).collect();
                dialog = dialog.add_filter(&f.name, &ext);
            }
            dialog
                .blocking_pick_file()
                .map(|p| p.into_path().map_err(|e| e.to_string()))
                .transpose()?
        }
    };
    let Some(path) = path else { return Ok(None) };
    let size = fs::metadata(&path).map_err(|e| e.to_string())?.len();
    if size > 4 * 1024 * 1024 {
        return Err("file is too large".into());
    }
    let text = fs::read_to_string(&path).map_err(|e| e.to_string())?;
    let name = path.file_name().map(|n| n.to_string_lossy().into_owned()).unwrap_or_default();
    Ok(Some(OpenedText { name, text }))
}

#[derive(Serialize)]
struct PluginFiles {
    dir: String,
    manifest: Option<String>,
    main: Option<String>,
    icon: Option<Vec<u8>>,
    page: Option<String>,
}

fn plugins_root(app: &AppHandle) -> Result<PathBuf, String> {
    let dir = app
        .path()
        .app_data_dir()
        .map_err(|e| e.to_string())?
        .join("plugins");
    fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
    Ok(dir)
}

fn safe_join(base: &Path, rel: &str) -> Option<PathBuf> {
    let rel = Path::new(rel);
    if rel.is_absolute() {
        return None;
    }
    if rel
        .components()
        .any(|c| !matches!(c, Component::Normal(_) | Component::CurDir))
    {
        return None;
    }
    Some(base.join(rel))
}

fn valid_id(id: &str) -> bool {
    let bytes = id.as_bytes();
    (2..=64).contains(&bytes.len())
        && (bytes[0].is_ascii_lowercase() || bytes[0].is_ascii_digit())
        && bytes
            .iter()
            .all(|b| b.is_ascii_lowercase() || b.is_ascii_digit() || b"._-".contains(b))
}

fn read_plugin(dir: &Path) -> PluginFiles {
    let manifest = fs::read_to_string(dir.join("manifest.json")).ok();
    let value = manifest
        .as_deref()
        .and_then(|m| serde_json::from_str::<serde_json::Value>(m).ok());
    let file = |key: &str| {
        value
            .as_ref()
            .and_then(|v| v.get(key))
            .and_then(|v| v.as_str())
            .and_then(|rel| safe_join(dir, rel))
    };
    PluginFiles {
        dir: dir
            .file_name()
            .map(|n| n.to_string_lossy().into_owned())
            .unwrap_or_default(),
        main: file("main").and_then(|p| fs::read_to_string(p).ok()),
        icon: file("icon").and_then(|p| fs::read(p).ok()),
        page: file("page")
            .filter(|p| p.extension().is_some_and(|e| e.eq_ignore_ascii_case("md")))
            .filter(|p| fs::metadata(p).is_ok_and(|m| m.len() <= 512 * 1024))
            .and_then(|p| fs::read_to_string(p).ok()),
        manifest,
    }
}

#[tauri::command]
fn scan_plugins(app: AppHandle) -> Result<Vec<PluginFiles>, String> {
    let root = plugins_root(&app)?;
    let mut out: Vec<PluginFiles> = fs::read_dir(&root)
        .map_err(|e| e.to_string())?
        .filter_map(|e| e.ok())
        .filter(|e| e.path().is_dir())
        .map(|e| read_plugin(&e.path()))
        .collect();
    out.sort_by(|a, b| a.dir.cmp(&b.dir));
    Ok(out)
}

fn copy_dir(from: &Path, to: &Path) -> std::io::Result<()> {
    fs::create_dir_all(to)?;
    for entry in fs::read_dir(from)? {
        let entry = entry?;
        let target = to.join(entry.file_name());
        if entry.file_type()?.is_dir() {
            if entry.file_name() != "node_modules" {
                copy_dir(&entry.path(), &target)?;
            }
        } else {
            fs::copy(entry.path(), target)?;
        }
    }
    Ok(())
}

#[tauri::command]
fn install_plugin(app: AppHandle, path: String) -> Result<String, String> {
    let mut source = PathBuf::from(path);
    if source.is_file() {
        source = source.parent().ok_or("invalid path")?.to_path_buf();
    }
    if source.join("dist").join("manifest.json").is_file() {
        source = source.join("dist");
    }
    let text = fs::read_to_string(source.join("manifest.json")).map_err(|_| "manifest.json not found")?;
    let value: serde_json::Value = serde_json::from_str(&text).map_err(|e| e.to_string())?;
    let id = value
        .get("id")
        .and_then(|v| v.as_str())
        .filter(|id| valid_id(id))
        .ok_or("invalid id in manifest.json")?
        .to_string();
    let main = value
        .get("main")
        .and_then(|v| v.as_str())
        .and_then(|m| safe_join(&source, m))
        .ok_or("invalid main in manifest.json")?;
    if !main.is_file() {
        return Err("main file not found. Build the plugin first".into());
    }
    let target = plugins_root(&app)?.join(&id);
    if target.exists() {
        fs::remove_dir_all(&target).map_err(|e| e.to_string())?;
    }
    copy_dir(&source, &target).map_err(|e| e.to_string())?;
    Ok(id)
}

#[tauri::command]
fn remove_plugin(app: AppHandle, dir: String) -> Result<(), String> {
    if dir.is_empty() || dir.contains(['/', '\\']) || dir == "." || dir == ".." {
        return Err("invalid plugin folder".into());
    }
    let target = plugins_root(&app)?.join(dir);
    fs::remove_dir_all(target).map_err(|e| e.to_string())
}

#[tauri::command]
fn open_plugins_dir(app: AppHandle) -> Result<(), String> {
    let dir = plugins_root(&app)?;
    app.opener()
        .open_path(dir.to_string_lossy(), None::<&str>)
        .map_err(|e| e.to_string())
}

#[derive(Default)]
struct Jars {
    allowed: Mutex<HashSet<PathBuf>>,
    open: Mutex<HashMap<PathBuf, zip::ZipArchive<fs::File>>>,
}

#[derive(Serialize)]
struct JarInfo {
    version: String,
    path: String,
    #[serde(rename = "mod")]
    modded: bool,
}

#[derive(Serialize)]
struct JarTextures {
    textures: Vec<String>,
    animated: Vec<String>,
}

const TEXTURES: &str = "assets/minecraft/textures/";

#[derive(Serialize)]
struct InstalledPack {
    name: String,
    path: String,
    kind: &'static str,
}

#[tauri::command]
fn installed_packs(granted: State<'_, Granted>) -> Vec<InstalledPack> {
    let Some(dir) = std::env::var_os("APPDATA").map(|a| PathBuf::from(a).join(".minecraft").join("resourcepacks")) else { return vec![] };
    let Ok(entries) = fs::read_dir(&dir) else { return vec![] };
    let mut out = vec![];
    for e in entries.flatten() {
        let path = e.path();
        let name = e.file_name().to_string_lossy().into_owned();
        if path.is_dir() && path.join("pack.mcmeta").is_file() {
            granted.folders.lock().unwrap().insert(path.clone());
            out.push(InstalledPack { name, path: path.to_string_lossy().into_owned(), kind: "folder" });
        } else if path.is_file() && name.to_lowercase().ends_with(".zip") {
            granted.picked.lock().unwrap().insert(path.clone());
            out.push(InstalledPack { name, path: path.to_string_lossy().into_owned(), kind: "zip" });
        }
    }
    out.sort_by(|a, b| a.name.to_lowercase().cmp(&b.name.to_lowercase()));
    out
}

fn versions_dir() -> Option<PathBuf> {
    std::env::var_os("APPDATA").map(|a| PathBuf::from(a).join(".minecraft").join("versions"))
}

fn saved_jars(app: &AppHandle) -> Result<PathBuf, String> {
    app.path().app_config_dir().map(|d| d.join("jars.json")).map_err(|e| e.to_string())
}

fn read_saved(app: &AppHandle) -> Vec<PathBuf> {
    saved_jars(app)
        .ok()
        .and_then(|p| fs::read_to_string(p).ok())
        .and_then(|t| serde_json::from_str::<Vec<String>>(&t).ok())
        .unwrap_or_default()
        .into_iter()
        .map(PathBuf::from)
        .collect()
}

fn jar_version(path: &Path) -> Option<String> {
    let mut zip = zip::ZipArchive::new(fs::File::open(path).ok()?).ok()?;
    if zip.by_name(&format!("{TEXTURES}block/stone.png")).is_err() {
        zip.by_name(&format!("{TEXTURES}blocks/stone.png")).ok()?;
    }
    let mut text = String::new();
    zip.by_name("version.json").ok()?.read_to_string(&mut text).ok()?;
    let v: serde_json::Value = serde_json::from_str(&text).ok()?;
    v.get("id")?.as_str().map(String::from)
}

#[tauri::command]
fn minecraft_jars(app: AppHandle, jars: State<'_, Jars>) -> Result<Vec<JarInfo>, String> {
    let mut found: Vec<(String, PathBuf)> = Vec::new();
    if let Some(dir) = versions_dir() {
        if let Ok(entries) = fs::read_dir(&dir) {
            for e in entries.flatten() {
                let name = e.file_name().to_string_lossy().into_owned();
                let jar = e.path().join(format!("{name}.jar"));
                if jar.is_file() {
                    found.push((name, jar));
                }
            }
        }
    }
    if let Ok(entries) = downloaded_dir(&app).and_then(|d| fs::read_dir(d).map_err(|e| e.to_string())) {
        for e in entries.flatten() {
            let p = e.path();
            let Some(stem) = p.file_stem().and_then(|s| s.to_str()).map(String::from) else { continue };
            if p.extension().is_some_and(|x| x == "jar") && valid_version(&stem) && !found.iter().any(|(v, _)| v == &stem) {
                found.push((stem, p));
            }
        }
    }
    for p in read_saved(&app) {
        if p.is_file() && !found.iter().any(|(_, f)| f == &p) {
            if let Some(v) = jar_version(&p) {
                found.push((v, p));
            }
        }
    }
    let mut allowed = jars.allowed.lock().unwrap();
    let mut out: Vec<JarInfo> = Vec::new();
    for (version, p) in found {
        out.push(JarInfo { version, path: p.to_string_lossy().into_owned(), modded: false });
        allowed.insert(p);
    }
    for m in read_mods(&app).into_iter().filter(|m| Path::new(&m.path).is_file()) {
        allowed.insert(PathBuf::from(&m.path));
        out.push(JarInfo { version: format!("{} {}", m.title, m.version), path: m.path, modded: true });
    }
    Ok(out)
}

#[tauri::command]
async fn pick_jar(app: AppHandle, jars: State<'_, Jars>) -> Result<Option<JarInfo>, String> {
    let picked = match test_pick() {
        Some(p) if p.extension().is_some_and(|e| e == "jar") => Some(p),
        Some(_) => None,
        None => app
            .dialog()
            .file()
            .add_filter("Minecraft", &["jar"])
            .blocking_pick_file()
            .map(|p| p.into_path().map_err(|e| e.to_string()))
            .transpose()?,
    };
    let Some(path) = picked else { return Ok(None) };
    let version = jar_version(&path).ok_or("this jar has no Minecraft textures")?;
    let mut saved: Vec<String> = read_saved(&app).into_iter().map(|p| p.to_string_lossy().into_owned()).collect();
    let text = path.to_string_lossy().into_owned();
    if !saved.contains(&text) {
        saved.push(text.clone());
        let file = saved_jars(&app)?;
        if let Some(parent) = file.parent() {
            fs::create_dir_all(parent).map_err(|e| e.to_string())?;
        }
        fs::write(file, serde_json::to_string(&saved).map_err(|e| e.to_string())?).map_err(|e| e.to_string())?;
    }
    jars.allowed.lock().unwrap().insert(path);
    Ok(Some(JarInfo { version, path: text, modded: false }))
}

fn with_jar<T>(jars: &Jars, jar: &str, f: impl FnOnce(&mut zip::ZipArchive<fs::File>) -> Result<T, String>) -> Result<T, String> {
    let path = PathBuf::from(jar);
    if !jars.allowed.lock().unwrap().contains(&path) {
        return Err("jar was not found or picked".into());
    }
    let mut open = jars.open.lock().unwrap();
    if !open.contains_key(&path) {
        let zip = zip::ZipArchive::new(fs::File::open(&path).map_err(|e| e.to_string())?).map_err(|e| e.to_string())?;
        open.insert(path.clone(), zip);
    }
    f(open.get_mut(&path).unwrap())
}

#[tauri::command]
fn jar_textures(jars: State<'_, Jars>, jar: String) -> Result<JarTextures, String> {
    with_jar(&jars, &jar, |zip| {
        let mut textures = Vec::new();
        let mut animated = Vec::new();
        for name in zip.file_names() {
            let Some(rest) = name.strip_prefix("assets/") else { continue };
            let Some((ns, rel)) = rest.split_once('/') else { continue };
            let Some(rel) = rel.strip_prefix("textures/") else { continue };
            if !valid_namespace(ns) {
                continue;
            }
            let id = |t: &str| if ns == "minecraft" { t.to_string() } else { format!("{ns}:{t}") };
            if let Some(t) = rel.strip_suffix(".png.mcmeta") {
                animated.push(id(t));
            } else if let Some(t) = rel.strip_suffix(".png") {
                textures.push(id(t));
            }
        }
        textures.sort();
        animated.sort();
        Ok(JarTextures { textures, animated })
    })
}

#[tauri::command]
fn jar_read(jars: State<'_, Jars>, jar: String, path: String) -> Result<tauri::ipc::Response, String> {
    let (ns, rel) = path.split_once(':').unwrap_or(("minecraft", path.as_str()));
    let ok = !rel.contains("..")
        && valid_namespace(ns)
        && rel.chars().all(|c| c.is_ascii_alphanumeric() || "_-./".contains(c))
        && (rel.ends_with(".png") || rel.ends_with(".png.mcmeta"));
    if !ok {
        return Err(format!("invalid path: {path}"));
    }
    let full = format!("assets/{ns}/textures/{rel}");
    with_jar(&jars, &jar, |zip| {
        let mut entry = zip.by_name(&full).map_err(|e| e.to_string())?;
        if entry.size() > 16 * 1024 * 1024 {
            return Err("file is too large".into());
        }
        let mut bytes = Vec::with_capacity(entry.size() as usize);
        entry.read_to_end(&mut bytes).map_err(|e| e.to_string())?;
        Ok(tauri::ipc::Response::new(bytes))
    })
}

#[tauri::command]
fn jar_pack_icon(jars: State<'_, Jars>, jar: String) -> Result<tauri::ipc::Response, String> {
    with_jar(&jars, &jar, |zip| {
        let Ok(mut entry) = zip.by_name("pack.png") else { return Ok(tauri::ipc::Response::new(Vec::new())) };
        if entry.size() > 4 * 1024 * 1024 {
            return Err("file is too large".into());
        }
        let mut bytes = Vec::with_capacity(entry.size() as usize);
        entry.read_to_end(&mut bytes).map_err(|e| e.to_string())?;
        Ok(tauri::ipc::Response::new(bytes))
    })
}

#[tauri::command]
fn open_notices(app: AppHandle) -> Result<(), String> {
    let path = app.path().resolve("THIRD_PARTY_NOTICES.txt", tauri::path::BaseDirectory::Resource).map_err(|e| e.to_string())?;
    if !path.is_file() {
        return Err("THIRD_PARTY_NOTICES.txt was not found".into());
    }
    app.opener().open_path(path.to_string_lossy(), None::<&str>).map_err(|e| e.to_string())
}

fn valid_namespace(ns: &str) -> bool {
    !ns.is_empty() && ns.len() <= 64 && ns.chars().all(|c| c.is_ascii_lowercase() || c.is_ascii_digit() || "_-.".contains(c))
}

const MODRINTH_API: &str = "https://api.modrinth.com/v2/";
const MODRINTH_CDN: &str = "https://cdn.modrinth.com/";

#[derive(Serialize, Deserialize, Clone)]
struct ModJar {
    path: String,
    project: String,
    title: String,
    version: String,
    file: String,
}

#[derive(Deserialize)]
struct ModFile {
    url: String,
    sha512: String,
    file: String,
    project: String,
    title: String,
    version: String,
}

fn mods_file(app: &AppHandle) -> Result<PathBuf, String> {
    app.path().app_config_dir().map(|d| d.join("mods.json")).map_err(|e| e.to_string())
}

fn mods_dir(app: &AppHandle) -> Result<PathBuf, String> {
    app.path().app_local_data_dir().map(|d| d.join("mods")).map_err(|e| e.to_string())
}

fn read_mods(app: &AppHandle) -> Vec<ModJar> {
    mods_file(app)
        .ok()
        .and_then(|p| fs::read_to_string(p).ok())
        .and_then(|t| serde_json::from_str::<Vec<ModJar>>(&t).ok())
        .unwrap_or_default()
}

fn write_mods(app: &AppHandle, list: &[ModJar]) -> Result<(), String> {
    let file = mods_file(app)?;
    if let Some(parent) = file.parent() {
        fs::create_dir_all(parent).map_err(|e| e.to_string())?;
    }
    fs::write(file, serde_json::to_string(list).map_err(|e| e.to_string())?).map_err(|e| e.to_string())
}

fn agent() -> ureq::Agent {
    ureq::AgentBuilder::new()
        .user_agent(concat!("VMRM/", env!("CARGO_PKG_VERSION")))
        .timeout(std::time::Duration::from_secs(120))
        .build()
}

#[tauri::command]
async fn modrinth_get(path: String) -> Result<String, String> {
    let ok = !path.is_empty()
        && path.len() <= 200
        && !path.contains("..")
        && !path.starts_with('/')
        && path.chars().all(|c| c.is_ascii_alphanumeric() || "-_./".contains(c));
    if !ok {
        return Err(format!("invalid path: {path}"));
    }
    tauri::async_runtime::spawn_blocking(move || {
        let resp = agent().get(&format!("{MODRINTH_API}{path}")).call().map_err(|e| match e {
            ureq::Error::Status(404, _) => "not found".to_string(),
            e => e.to_string(),
        })?;
        let mut text = String::new();
        resp.into_reader().take(32 * 1024 * 1024).read_to_string(&mut text).map_err(|e| e.to_string())?;
        Ok(text)
    })
    .await
    .map_err(|e| e.to_string())?
}

#[tauri::command]
async fn modrinth_download(app: AppHandle, jars: State<'_, Jars>, file: ModFile) -> Result<JarInfo, String> {
    let ok = file.url.starts_with(MODRINTH_CDN)
        && !file.url.contains("..")
        && file.file.ends_with(".jar")
        && file.file.len() <= 200
        && !file.file.contains("..")
        && file.file.chars().all(|c| c.is_ascii_alphanumeric() || "._+-".contains(c))
        && !file.project.is_empty()
        && file.project.len() <= 64
        && file.project.chars().all(|c| c.is_ascii_alphanumeric())
        && file.sha512.len() == 128
        && file.sha512.chars().all(|c| c.is_ascii_hexdigit());
    if !ok {
        return Err("invalid file".into());
    }
    let url = file.url.clone();
    let bytes = tauri::async_runtime::spawn_blocking(move || -> Result<Vec<u8>, String> {
        let resp = agent().get(&url).call().map_err(|e| e.to_string())?;
        let mut bytes = Vec::new();
        resp.into_reader().take(512 * 1024 * 1024 + 1).read_to_end(&mut bytes).map_err(|e| e.to_string())?;
        if bytes.len() > 512 * 1024 * 1024 {
            return Err("file is too large".into());
        }
        Ok(bytes)
    })
    .await
    .map_err(|e| e.to_string())??;
    use sha2::Digest;
    let hash: String = sha2::Sha512::digest(&bytes).iter().map(|b| format!("{b:02x}")).collect();
    if hash != file.sha512.to_ascii_lowercase() {
        return Err("hash mismatch".into());
    }
    zip::ZipArchive::new(std::io::Cursor::new(&bytes)).map_err(|_| "not a jar".to_string())?;
    let dir = mods_dir(&app)?.join(&file.project);
    fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
    let target = dir.join(&file.file);
    jars.open.lock().unwrap().remove(&target);
    fs::write(&target, &bytes).map_err(|e| e.to_string())?;
    let path = target.to_string_lossy().into_owned();
    let mut list: Vec<ModJar> = read_mods(&app).into_iter().filter(|m| m.path != path).collect();
    list.push(ModJar { path: path.clone(), project: file.project, title: file.title.clone(), version: file.version.clone(), file: file.file });
    write_mods(&app, &list)?;
    jars.allowed.lock().unwrap().insert(target);
    Ok(JarInfo { version: format!("{} {}", file.title, file.version), path, modded: true })
}

const MOJANG_MANIFEST: &str = "https://piston-meta.mojang.com/mc/game/version_manifest_v2.json";
const MOJANG_META: &str = "https://piston-meta.mojang.com/";
const MOJANG_DATA: &str = "https://piston-data.mojang.com/";
const BEDROCK_API: &str = "https://api.github.com/repos/Mojang/bedrock-samples/";
const BEDROCK_RAW: &str = "https://raw.githubusercontent.com/Mojang/bedrock-samples/";

fn valid_version(v: &str) -> bool {
    !v.is_empty() && v.len() <= 40 && !v.contains("..") && v.chars().all(|c| c.is_ascii_alphanumeric() || "._-".contains(c))
}

fn downloaded_dir(app: &AppHandle) -> Result<PathBuf, String> {
    app.path().app_data_dir().map(|d| d.join("minecraft")).map_err(|e| e.to_string())
}

fn get_json(url: &str) -> Result<serde_json::Value, String> {
    let resp = agent().get(url).call().map_err(|e| e.to_string())?;
    let mut text = String::new();
    resp.into_reader().take(64 * 1024 * 1024).read_to_string(&mut text).map_err(|e| e.to_string())?;
    serde_json::from_str(&text).map_err(|e| e.to_string())
}

#[tauri::command]
async fn minecraft_download(app: AppHandle, jars: State<'_, Jars>, version: String) -> Result<JarInfo, String> {
    if !valid_version(&version) {
        return Err(format!("invalid version: {version}"));
    }
    let id = version.clone();
    let bytes = tauri::async_runtime::spawn_blocking(move || -> Result<Vec<u8>, String> {
        let manifest = get_json(MOJANG_MANIFEST)?;
        let url = manifest["versions"]
            .as_array()
            .and_then(|vs| vs.iter().find(|v| v["id"].as_str() == Some(id.as_str())))
            .and_then(|v| v["url"].as_str())
            .ok_or(format!("Minecraft {id} was not found."))?
            .to_string();
        if !url.starts_with(MOJANG_META) {
            return Err("invalid url".into());
        }
        let meta = get_json(&url)?;
        let client = &meta["downloads"]["client"];
        let (Some(jar), Some(sha1), Some(size)) = (client["url"].as_str(), client["sha1"].as_str(), client["size"].as_u64()) else {
            return Err("client jar was not found".into());
        };
        if !jar.starts_with(MOJANG_DATA) || size > 256 * 1024 * 1024 {
            return Err("invalid url".into());
        }
        let resp = agent().get(jar).call().map_err(|e| e.to_string())?;
        let mut bytes = Vec::new();
        resp.into_reader().take(size + 1).read_to_end(&mut bytes).map_err(|e| e.to_string())?;
        use sha1::Digest;
        let hash: String = sha1::Sha1::digest(&bytes).iter().map(|b| format!("{b:02x}")).collect();
        if bytes.len() as u64 != size || hash != sha1.to_ascii_lowercase() {
            return Err("hash mismatch".into());
        }
        Ok(bytes)
    })
    .await
    .map_err(|e| e.to_string())??;
    zip::ZipArchive::new(std::io::Cursor::new(&bytes)).map_err(|_| "not a jar".to_string())?;
    let dir = downloaded_dir(&app)?;
    fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
    let target = dir.join(format!("{version}.jar"));
    jars.open.lock().unwrap().remove(&target);
    fs::write(&target, &bytes).map_err(|e| e.to_string())?;
    jars.allowed.lock().unwrap().insert(target.clone());
    Ok(JarInfo { version, path: target.to_string_lossy().into_owned(), modded: false })
}

#[tauri::command]
async fn bedrock_get(path: String) -> Result<String, String> {
    let ok = !path.is_empty()
        && path.len() <= 200
        && !path.contains("..")
        && !path.starts_with('/')
        && path.chars().all(|c| c.is_ascii_alphanumeric() || "-_./?=&".contains(c));
    if !ok {
        return Err(format!("invalid path: {path}"));
    }
    tauri::async_runtime::spawn_blocking(move || {
        let resp = agent().get(&format!("{BEDROCK_API}{path}")).set("Accept", "application/vnd.github+json").call().map_err(|e| match e {
            ureq::Error::Status(403 | 429, _) => "GitHub rate limit. Try again later.".to_string(),
            e => e.to_string(),
        })?;
        let mut text = String::new();
        resp.into_reader().take(64 * 1024 * 1024).read_to_string(&mut text).map_err(|e| e.to_string())?;
        Ok(text)
    })
    .await
    .map_err(|e| e.to_string())?
}

#[tauri::command]
async fn bedrock_raw(tag: String, path: String) -> Result<tauri::ipc::Response, String> {
    let ok = valid_version(&tag)
        && path.starts_with("resource_pack/")
        && path.len() <= 300
        && !path.contains("..")
        && path.chars().all(|c| c.is_ascii_alphanumeric() || "-_./".contains(c))
        && (path.ends_with(".png") || path.ends_with(".json") || path.ends_with(".tga"));
    if !ok {
        return Err(format!("invalid path: {path}"));
    }
    tauri::async_runtime::spawn_blocking(move || {
        let resp = agent().get(&format!("{BEDROCK_RAW}{tag}/{path}")).call().map_err(|e| e.to_string())?;
        let mut bytes = Vec::new();
        resp.into_reader().take(32 * 1024 * 1024).read_to_end(&mut bytes).map_err(|e| e.to_string())?;
        Ok(tauri::ipc::Response::new(bytes))
    })
    .await
    .map_err(|e| e.to_string())?
}

#[tauri::command]
fn mod_jars(app: AppHandle) -> Vec<ModJar> {
    read_mods(&app).into_iter().filter(|m| Path::new(&m.path).is_file()).collect()
}

#[tauri::command]
fn mod_remove(app: AppHandle, jars: State<'_, Jars>, path: String) -> Result<(), String> {
    let list = read_mods(&app);
    if !list.iter().any(|m| m.path == path) {
        return Err("not a downloaded mod".into());
    }
    let target = PathBuf::from(&path);
    let dir = mods_dir(&app)?;
    if !target.starts_with(&dir) || target.components().any(|c| matches!(c, Component::ParentDir)) {
        return Err("not a downloaded mod".into());
    }
    jars.open.lock().unwrap().remove(&target);
    jars.allowed.lock().unwrap().remove(&target);
    if target.is_file() {
        fs::remove_file(&target).map_err(|e| e.to_string())?;
    }
    if let Some(parent) = target.parent() {
        let _ = fs::remove_dir(parent);
    }
    write_mods(&app, &list.into_iter().filter(|m| m.path != path).collect::<Vec<_>>())
}

const PARTICLES: &str = "assets/minecraft/particles/";

#[derive(Deserialize)]
struct ParticleFile {
    textures: Option<Vec<String>>,
}

#[tauri::command]
fn jar_particles(jars: State<'_, Jars>, jar: String) -> Result<HashMap<String, Vec<String>>, String> {
    with_jar(&jars, &jar, |zip| {
        let names: Vec<String> = zip
            .file_names()
            .filter(|n| n.starts_with(PARTICLES) && n.ends_with(".json"))
            .map(String::from)
            .collect();
        let mut out = HashMap::new();
        for name in names {
            let mut entry = zip.by_name(&name).map_err(|e| e.to_string())?;
            if entry.size() > 64 * 1024 {
                continue;
            }
            let mut text = String::new();
            if entry.read_to_string(&mut text).is_err() {
                continue;
            }
            let id = name[PARTICLES.len()..name.len() - 5].to_string();
            if let Ok(file) = serde_json::from_str::<ParticleFile>(&text) {
                out.insert(id, file.textures.unwrap_or_default());
            }
        }
        Ok(out)
    })
}

const ATLASES: &str = "assets/minecraft/atlases/";

#[derive(Serialize)]
struct JarMeta {
    version: Option<String>,
    atlases: HashMap<String, String>,
}

#[tauri::command]
fn jar_meta(jars: State<'_, Jars>, jar: String) -> Result<JarMeta, String> {
    with_jar(&jars, &jar, |zip| {
        let read = |zip: &mut zip::ZipArchive<std::fs::File>, name: &str| -> Option<String> {
            let mut entry = zip.by_name(name).ok()?;
            if entry.size() > 256 * 1024 {
                return None;
            }
            let mut text = String::new();
            entry.read_to_string(&mut text).ok()?;
            Some(text)
        };
        let version = read(zip, "version.json");
        let names: Vec<String> = zip
            .file_names()
            .filter(|n| n.starts_with(ATLASES) && n.ends_with(".json"))
            .map(String::from)
            .collect();
        let mut atlases = HashMap::new();
        for name in names {
            if let Some(text) = read(zip, &name) {
                atlases.insert(name[ATLASES.len()..name.len() - 5].to_string(), text);
            }
        }
        Ok(JarMeta { version, atlases })
    })
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_opener::init())
        .plugin(tauri_plugin_fs::init())
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_process::init())
        .manage(Granted::default())
        .manage(Jars::default())
        .manage(mcp::Mcp::default())
        .on_window_event(|w, e| {
            if let tauri::WindowEvent::Destroyed = e {
                mcp::window_closed(w.app_handle(), w.label());
            }
        })
        .setup(|app| {
            let saved = saved_folders(app.handle());
            app.state::<Granted>().folders.lock().unwrap().extend(saved.into_iter().filter(|p| p.is_dir()));
            mcp::init(app.handle());
            if app.config().plugins.0.contains_key("updater") {
                app.handle().plugin(tauri_plugin_updater::Builder::new().build())?;
            }
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            pick_save_path,
            pick_folder,
            remember_folder,
            list_dir,
            write_file,
            write_tree,
            remove_files,
            bedrock_dev_pack,
            work_folder,
            minecraft_download,
            bedrock_get,
            bedrock_raw,
            read_text,
            reveal_path,
            read_bytes,
            gradle_root_properties,
            mod_root,
            installed_packs,
            icons::icon_overrides,
            icons::icon_pick,
            icons::icon_remove,
            icons::icon_write,
            icons::icon_templates,
            icons::icons_open_dir,
            open_text_file,
            pick_file,
            read_picked,
            minecraft_jars,
            pick_jar,
            jar_textures,
            jar_read,
            jar_pack_icon,
            open_notices,
            jar_particles,
            jar_meta,
            modrinth_get,
            modrinth_download,
            mod_jars,
            mod_remove,
            scan_plugins,
            install_plugin,
            remove_plugin,
            open_plugins_dir,
            store::project_list,
            store::project_header,
            store::project_load,
            store::project_save,
            mcp::mcp_status,
            mcp::mcp_set,
            mcp::mcp_regen_token,
            mcp::mcp_register,
            mcp::mcp_unregister,
            mcp::mcp_reply
        ])
        .run(tauri::generate_context!())
        .expect("error while running tauri application");
}
