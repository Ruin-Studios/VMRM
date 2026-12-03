use serde::Serialize;
use std::fs;
use std::path::PathBuf;
use tauri::{AppHandle, Manager};
use tauri_plugin_dialog::DialogExt;
use tauri_plugin_opener::OpenerExt;

const PNG: &[u8] = &[0x89, b'P', b'N', b'G', 0x0d, 0x0a, 0x1a, 0x0a];
const MAX_BYTES: u64 = 256 * 1024;

#[derive(Serialize)]
pub struct IconFile {
    name: String,
    data: Vec<u8>,
}

fn icons_dir(app: &AppHandle) -> Result<PathBuf, String> {
    let dir = app.path().app_config_dir().map_err(|e| e.to_string())?.join("icons");
    fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
    Ok(dir)
}

fn valid_name(name: &str) -> bool {
    !name.is_empty() && name.len() <= 64 && name.chars().all(|c| c.is_ascii_alphanumeric() || c == '_' || c == '-' || c == '.') && !name.starts_with('.')
}

fn read_png(path: &std::path::Path) -> Option<Vec<u8>> {
    let meta = fs::metadata(path).ok()?;
    if !meta.is_file() || meta.len() > MAX_BYTES {
        return None;
    }
    let data = fs::read(path).ok()?;
    data.starts_with(PNG).then_some(data)
}

#[tauri::command]
pub fn icon_overrides(app: AppHandle) -> Result<Vec<IconFile>, String> {
    let dir = icons_dir(&app)?;
    let mut out = Vec::new();
    for entry in fs::read_dir(&dir).map_err(|e| e.to_string())?.flatten() {
        let path = entry.path();
        if path.extension().and_then(|e| e.to_str()).map(|e| e.eq_ignore_ascii_case("png")) != Some(true) {
            continue;
        }
        let Some(name) = path.file_stem().and_then(|s| s.to_str()).map(str::to_owned) else { continue };
        if !valid_name(&name) {
            continue;
        }
        if let Some(data) = read_png(&path) {
            out.push(IconFile { name, data });
        }
    }
    Ok(out)
}

#[tauri::command]
pub async fn icon_pick(app: AppHandle, name: String) -> Result<bool, String> {
    if !valid_name(&name) {
        return Err(format!("invalid icon name: {name}"));
    }
    let picked = match super::test_pick() {
        Some(p) => Some(p),
        None => app
            .dialog()
            .file()
            .add_filter("PNG", &["png"])
            .blocking_pick_file()
            .map(|p| p.into_path().map_err(|e| e.to_string()))
            .transpose()?,
    };
    let Some(path) = picked else { return Ok(false) };
    let data = read_png(&path).ok_or("not a PNG image (256 KB max)")?;
    fs::write(icons_dir(&app)?.join(format!("{name}.png")), data).map_err(|e| e.to_string())?;
    Ok(true)
}

#[tauri::command]
pub fn icon_write(app: AppHandle, name: String, data: Vec<u8>) -> Result<(), String> {
    if !valid_name(&name) {
        return Err(format!("invalid icon name: {name}"));
    }
    if !data.starts_with(PNG) || data.len() as u64 > MAX_BYTES {
        return Err("not a PNG image (256 KB max)".into());
    }
    fs::write(icons_dir(&app)?.join(format!("{name}.png")), data).map_err(|e| e.to_string())
}

#[tauri::command]
pub fn icon_remove(app: AppHandle, name: String) -> Result<(), String> {
    if !valid_name(&name) {
        return Err(format!("invalid icon name: {name}"));
    }
    let path = icons_dir(&app)?.join(format!("{name}.png"));
    if path.exists() {
        fs::remove_file(path).map_err(|e| e.to_string())?;
    }
    Ok(())
}

#[tauri::command]
pub fn icon_templates(app: AppHandle, files: Vec<IconTemplate>) -> Result<String, String> {
    let dir = icons_dir(&app)?.join("template");
    fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
    for f in files {
        if valid_name(&f.name) && f.data.starts_with(PNG) && f.data.len() as u64 <= MAX_BYTES {
            fs::write(dir.join(format!("{}.png", f.name)), f.data).map_err(|e| e.to_string())?;
        }
    }
    Ok(dir.to_string_lossy().into_owned())
}

#[derive(serde::Deserialize)]
pub struct IconTemplate {
    name: String,
    data: Vec<u8>,
}

#[tauri::command]
pub fn icons_open_dir(app: AppHandle, sub: Option<String>) -> Result<(), String> {
    let mut dir = icons_dir(&app)?;
    if sub.as_deref() == Some("template") {
        dir = dir.join("template");
        fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
    }
    app.opener().open_path(dir.to_string_lossy(), None::<&str>).map_err(|e| e.to_string())
}
