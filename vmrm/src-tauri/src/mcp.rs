use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use std::collections::hash_map::RandomState;
use std::collections::HashMap;
use std::fs;
use std::hash::{BuildHasher, Hasher};
use std::io::{BufRead, BufReader, Read, Write};
use std::net::{TcpListener, TcpStream};
use std::path::PathBuf;
use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};
use std::sync::{mpsc, Arc, Mutex};
use std::time::Duration;
use tauri::{AppHandle, Emitter, Manager, Window};

const DEFAULT_PORT: u16 = 39350;
const MAX_BODY: usize = 16 * 1024 * 1024;
const CALL_TIMEOUT: Duration = Duration::from_secs(120);
const PROTOCOLS: [&str; 3] = ["2025-06-18", "2025-03-26", "2024-11-05"];
const INSTRUCTIONS: &str = "VMRM is a pixel-art editor for Minecraft textures. Call list_projects first. Project tools work on projects that are open in VMRM; use open_project to open one. Pixel grids use a palette of single characters, '.' is transparent. Use analyze_style on reference textures (project paths or Minecraft/mod jar textures) before drawing in an existing style, and compare_style to check your result.";

#[derive(Serialize, Deserialize, Clone)]
struct Config {
    enabled: bool,
    port: u16,
    token: String,
}

struct Registered {
    project: String,
    name: String,
    tools: Vec<Value>,
}

#[derive(Default)]
pub struct Mcp {
    config: Mutex<Option<Config>>,
    windows: Mutex<HashMap<String, Registered>>,
    pending: Mutex<HashMap<u64, mpsc::Sender<Value>>>,
    next: AtomicU64,
    running: Mutex<Option<(u16, Arc<AtomicBool>)>>,
    error: Mutex<Option<String>>,
}

#[derive(Serialize)]
pub struct Status {
    enabled: bool,
    port: u16,
    token: String,
    running: bool,
    error: Option<String>,
    exe: String,
}

fn random_token() -> String {
    let mut out = String::new();
    for i in 0..2u64 {
        let mut h = RandomState::new().build_hasher();
        h.write_u64(i ^ std::process::id() as u64);
        h.write_u128(std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map(|d| d.as_nanos()).unwrap_or(0));
        out.push_str(&format!("{:016x}", h.finish()));
    }
    out
}

fn config_path(app: &AppHandle) -> Option<PathBuf> {
    app.path().app_config_dir().ok().map(|d| d.join("mcp.json"))
}

fn load_config(app: &AppHandle) -> Config {
    let mcp = app.state::<Mcp>();
    let mut guard = mcp.config.lock().unwrap();
    if let Some(c) = guard.as_ref() {
        return c.clone();
    }
    let read = config_path(app).and_then(|p| fs::read_to_string(p).ok()).and_then(|t| serde_json::from_str::<Config>(&t).ok());
    let c = match read {
        Some(c) if c.token.len() >= 16 => c,
        _ => {
            let c = Config { enabled: false, port: DEFAULT_PORT, token: random_token() };
            save_config(app, &c);
            c
        }
    };
    *guard = Some(c.clone());
    c
}

fn save_config(app: &AppHandle, c: &Config) {
    if let Some(p) = config_path(app) {
        if let Some(dir) = p.parent() {
            let _ = fs::create_dir_all(dir);
        }
        let _ = fs::write(p, serde_json::to_string_pretty(c).unwrap_or_default());
    }
}

fn status(app: &AppHandle) -> Status {
    let c = load_config(app);
    let mcp = app.state::<Mcp>();
    let running = mcp.running.lock().unwrap().is_some();
    let error = mcp.error.lock().unwrap().clone();
    Status {
        enabled: c.enabled,
        port: c.port,
        token: c.token,
        running,
        error,
        exe: std::env::current_exe().map(|p| p.to_string_lossy().into_owned()).unwrap_or_default(),
    }
}

fn stop_server(app: &AppHandle) {
    let mcp = app.state::<Mcp>();
    let current = mcp.running.lock().unwrap().take();
    if let Some((port, flag)) = current {
        flag.store(true, Ordering::SeqCst);
        let _ = TcpStream::connect_timeout(&([127, 0, 0, 1], port).into(), Duration::from_millis(300));
    }
}

fn start_server(app: &AppHandle) {
    stop_server(app);
    let c = load_config(app);
    let mcp = app.state::<Mcp>();
    *mcp.error.lock().unwrap() = None;
    if !c.enabled {
        return;
    }
    let listener = match TcpListener::bind(("127.0.0.1", c.port)) {
        Ok(l) => l,
        Err(e) => {
            *mcp.error.lock().unwrap() = Some(format!("Port {} is not available: {e}", c.port));
            return;
        }
    };
    let flag = Arc::new(AtomicBool::new(false));
    *mcp.running.lock().unwrap() = Some((c.port, flag.clone()));
    let app = app.clone();
    std::thread::spawn(move || {
        for stream in listener.incoming() {
            if flag.load(Ordering::SeqCst) {
                break;
            }
            if let Ok(stream) = stream {
                let app = app.clone();
                std::thread::spawn(move || {
                    let _ = serve(&app, stream);
                });
            }
        }
    });
}

pub fn init(app: &AppHandle) {
    load_config(app);
    start_server(app);
}

pub fn window_closed(app: &AppHandle, label: &str) {
    app.state::<Mcp>().windows.lock().unwrap().remove(label);
}

fn respond(stream: &mut TcpStream, code: u16, reason: &str, body: Option<&str>) -> std::io::Result<()> {
    let body = body.unwrap_or("");
    let head = format!(
        "HTTP/1.1 {code} {reason}\r\nContent-Type: application/json\r\nContent-Length: {}\r\nConnection: close\r\nCache-Control: no-store\r\n\r\n",
        body.len()
    );
    stream.write_all(head.as_bytes())?;
    stream.write_all(body.as_bytes())?;
    stream.flush()
}

fn serve(app: &AppHandle, mut stream: TcpStream) -> std::io::Result<()> {
    stream.set_read_timeout(Some(Duration::from_secs(30)))?;
    let mut reader = BufReader::new(stream.try_clone()?);
    let mut line = String::new();
    reader.read_line(&mut line)?;
    let mut parts = line.split_whitespace();
    let method = parts.next().unwrap_or("").to_string();
    let path = parts.next().unwrap_or("").split('?').next().unwrap_or("").to_string();
    let mut headers = HashMap::new();
    loop {
        let mut h = String::new();
        if reader.read_line(&mut h)? == 0 {
            break;
        }
        let h = h.trim_end();
        if h.is_empty() {
            break;
        }
        if let Some((k, v)) = h.split_once(':') {
            headers.insert(k.trim().to_ascii_lowercase(), v.trim().to_string());
        }
    }
    let c = load_config(app);
    let host_ok = headers.get("host").map(|h| {
        let h = h.to_ascii_lowercase();
        h == format!("127.0.0.1:{}", c.port) || h == format!("localhost:{}", c.port)
    }).unwrap_or(false);
    let origin_ok = headers.get("origin").map(|o| {
        let o = o.to_ascii_lowercase();
        o == format!("http://127.0.0.1:{}", c.port) || o == format!("http://localhost:{}", c.port)
    }).unwrap_or(true);
    if !host_ok || !origin_ok {
        return respond(&mut stream, 403, "Forbidden", Some(r#"{"error":"forbidden"}"#));
    }
    if headers.get("authorization").map(|a| a.trim()) != Some(format!("Bearer {}", c.token).as_str()) {
        return respond(&mut stream, 401, "Unauthorized", Some(r#"{"error":"unauthorized"}"#));
    }
    if path != "/mcp" {
        return respond(&mut stream, 404, "Not Found", Some(r#"{"error":"not found"}"#));
    }
    match method.as_str() {
        "POST" => {}
        "DELETE" => return respond(&mut stream, 200, "OK", None),
        _ => return respond(&mut stream, 405, "Method Not Allowed", None),
    }
    let len: usize = headers.get("content-length").and_then(|v| v.parse().ok()).unwrap_or(0);
    if len == 0 || len > MAX_BODY {
        return respond(&mut stream, 400, "Bad Request", Some(r#"{"error":"bad length"}"#));
    }
    let mut body = vec![0u8; len];
    reader.read_exact(&mut body)?;
    let msg: Value = match serde_json::from_slice(&body) {
        Ok(v) => v,
        Err(_) => {
            let e = json!({ "jsonrpc": "2.0", "id": null, "error": { "code": -32700, "message": "Parse error" } });
            return respond(&mut stream, 400, "Bad Request", Some(&e.to_string()));
        }
    };
    let out = match msg {
        Value::Array(list) => {
            let replies: Vec<Value> = list.iter().filter_map(|m| handle(app, m)).collect();
            if replies.is_empty() { None } else { Some(Value::Array(replies)) }
        }
        m => handle(app, &m),
    };
    match out {
        Some(v) => respond(&mut stream, 200, "OK", Some(&v.to_string())),
        None => respond(&mut stream, 202, "Accepted", None),
    }
}

fn handle(app: &AppHandle, msg: &Value) -> Option<Value> {
    let id = msg.get("id")?.clone();
    let method = msg.get("method").and_then(|m| m.as_str()).unwrap_or("");
    let params = msg.get("params").cloned().unwrap_or(Value::Null);
    let result = match method {
        "initialize" => {
            let asked = params.get("protocolVersion").and_then(|v| v.as_str()).unwrap_or("");
            let version = if PROTOCOLS.contains(&asked) { asked } else { PROTOCOLS[1] };
            Ok(json!({
                "protocolVersion": version,
                "capabilities": { "tools": { "listChanged": false } },
                "serverInfo": { "name": "vmrm", "version": app.package_info().version.to_string() },
                "instructions": INSTRUCTIONS
            }))
        }
        "ping" => Ok(json!({})),
        "tools/list" => Ok(json!({ "tools": tool_list(app) })),
        "tools/call" => Ok(call(app, &params)),
        _ => Err((-32601, format!("Method not found: {method}"))),
    };
    Some(match result {
        Ok(r) => json!({ "jsonrpc": "2.0", "id": id, "result": r }),
        Err((code, message)) => json!({ "jsonrpc": "2.0", "id": id, "error": { "code": code, "message": message } }),
    })
}

fn builtin_tools() -> Vec<Value> {
    vec![
        json!({
            "name": "list_projects",
            "description": "List VMRM projects with their id, name, type and whether they are open.",
            "inputSchema": { "type": "object", "properties": {} }
        }),
        json!({
            "name": "open_project",
            "description": "Open a VMRM project window so its tools can be used.",
            "inputSchema": { "type": "object", "properties": { "project": { "type": "string", "description": "Project id or name." } }, "required": ["project"] }
        }),
    ]
}

fn tool_list(app: &AppHandle) -> Vec<Value> {
    let mut out = builtin_tools();
    let state = app.state::<Mcp>();
    let windows = state.windows.lock().unwrap();
    let mut seen: Vec<String> = out.iter().filter_map(|t| t["name"].as_str().map(str::to_owned)).collect();
    for reg in windows.values() {
        for t in &reg.tools {
            let Some(name) = t["name"].as_str() else { continue };
            if seen.iter().any(|s| s == name) {
                continue;
            }
            seen.push(name.to_string());
            let mut t = t.clone();
            if let Some(props) = t.pointer_mut("/inputSchema/properties").and_then(|p| p.as_object_mut()) {
                props.insert("project".into(), json!({ "type": "string", "description": "Project id or name. Optional when only one project is open." }));
            }
            out.push(t);
        }
    }
    out
}

fn text_result(text: &str, error: bool) -> Value {
    json!({ "content": [{ "type": "text", "text": text }], "isError": error })
}

fn dispatch(app: &AppHandle, target: &str, name: &str, args: &Value) -> Value {
    let mcp = app.state::<Mcp>();
    let id = mcp.next.fetch_add(1, Ordering::SeqCst) + 1;
    let (tx, rx) = mpsc::channel();
    mcp.pending.lock().unwrap().insert(id, tx);
    let sent = app.emit("vmrm:mcp-call", json!({ "id": id, "target": target, "name": name, "args": args }));
    if sent.is_err() {
        mcp.pending.lock().unwrap().remove(&id);
        return text_result("VMRM could not reach the window.", true);
    }
    let out = rx.recv_timeout(CALL_TIMEOUT);
    mcp.pending.lock().unwrap().remove(&id);
    match out {
        Ok(v) => v,
        Err(_) => text_result("The VMRM window did not answer in time.", true),
    }
}

fn call(app: &AppHandle, params: &Value) -> Value {
    let name = params.get("name").and_then(|n| n.as_str()).unwrap_or("");
    let args = params.get("arguments").cloned().unwrap_or_else(|| json!({}));
    if name == "list_projects" || name == "open_project" {
        if app.get_webview_window("main").is_some() {
            return dispatch(app, "main", name, &args);
        }
        if name == "open_project" {
            return text_result("The VMRM start window is closed. Open the project in VMRM by hand.", true);
        }
        let state = app.state::<Mcp>();
    let windows = state.windows.lock().unwrap();
        let list: Vec<Value> = windows.values().map(|r| json!({ "id": r.project, "name": r.name, "open": true })).collect();
        return text_result(&serde_json::to_string_pretty(&list).unwrap_or_default(), false);
    }
    let wanted = args.get("project").and_then(|p| p.as_str()).map(|s| s.trim().to_lowercase());
    let target = {
        let state = app.state::<Mcp>();
    let windows = state.windows.lock().unwrap();
        let with_tool: Vec<(&String, &Registered)> = windows.iter().filter(|(_, r)| r.tools.iter().any(|t| t["name"].as_str() == Some(name))).collect();
        if with_tool.is_empty() {
            let open: Vec<String> = windows.values().map(|r| r.name.clone()).collect();
            return text_result(&if open.is_empty() {
                format!("No project is open. Call open_project first. ({name})")
            } else {
                format!("Unknown tool {name} for the open projects: {}", open.join(", "))
            }, true);
        }
        let matched: Vec<&(&String, &Registered)> = match &wanted {
            Some(w) => with_tool.iter().filter(|(_, r)| r.project.to_lowercase() == *w || r.name.to_lowercase() == *w).collect(),
            None => with_tool.iter().collect(),
        };
        match matched.len() {
            1 => matched[0].0.clone(),
            0 => return text_result(&format!("Project {} is not open. Open projects: {}", wanted.unwrap_or_default(), with_tool.iter().map(|(_, r)| r.name.as_str()).collect::<Vec<_>>().join(", ")), true),
            _ => return text_result(&format!("Several projects are open: {}. Pass project.", matched.iter().map(|(_, r)| r.name.as_str()).collect::<Vec<_>>().join(", ")), true),
        }
    };
    dispatch(app, &target, name, &args)
}

#[tauri::command]
pub fn mcp_status(app: AppHandle) -> Status {
    status(&app)
}

#[tauri::command]
pub fn mcp_set(app: AppHandle, enabled: bool, port: u16) -> Result<Status, String> {
    if port < 1024 {
        return Err("Use a port from 1024 to 65535.".into());
    }
    let mut c = load_config(&app);
    c.enabled = enabled;
    c.port = port;
    save_config(&app, &c);
    *app.state::<Mcp>().config.lock().unwrap() = Some(c);
    start_server(&app);
    Ok(status(&app))
}

#[tauri::command]
pub fn mcp_regen_token(app: AppHandle) -> Status {
    let mut c = load_config(&app);
    c.token = random_token();
    save_config(&app, &c);
    *app.state::<Mcp>().config.lock().unwrap() = Some(c);
    status(&app)
}

#[tauri::command]
pub fn mcp_register(window: Window, project: String, name: String, tools: Vec<Value>) {
    let app = window.app_handle();
    app.state::<Mcp>().windows.lock().unwrap().insert(window.label().to_string(), Registered { project, name, tools });
}

#[tauri::command]
pub fn mcp_unregister(window: Window) {
    window_closed(window.app_handle(), window.label());
}

#[tauri::command]
pub fn mcp_reply(app: AppHandle, id: u64, result: Value) {
    if let Some(tx) = app.state::<Mcp>().pending.lock().unwrap().remove(&id) {
        let _ = tx.send(result);
    }
}

pub fn bridge(args: &[String]) {
    let port = args.first().and_then(|p| p.parse::<u16>().ok()).unwrap_or(DEFAULT_PORT);
    let token = args.get(1).cloned().unwrap_or_default();
    let url = format!("http://127.0.0.1:{port}/mcp");
    let stdin = std::io::stdin();
    let mut stdout = std::io::stdout();
    for line in stdin.lock().lines() {
        let Ok(line) = line else { break };
        if line.trim().is_empty() {
            continue;
        }
        let id = serde_json::from_str::<Value>(&line).ok().and_then(|v| v.get("id").cloned());
        let reply = match ureq::post(&url)
            .set("Authorization", &format!("Bearer {token}"))
            .set("Content-Type", "application/json")
            .set("Accept", "application/json, text/event-stream")
            .timeout(CALL_TIMEOUT + Duration::from_secs(10))
            .send_string(&line)
        {
            Ok(r) if r.status() == 202 => None,
            Ok(r) => r.into_string().ok().filter(|s| !s.trim().is_empty()),
            Err(ureq::Error::Status(code, _)) => id.clone().map(|id| json!({ "jsonrpc": "2.0", "id": id, "error": { "code": -32000, "message": format!("VMRM refused the request ({code}). Check the token in VMRM's AI settings.") } }).to_string()),
            Err(_) => id.clone().map(|id| json!({ "jsonrpc": "2.0", "id": id, "error": { "code": -32000, "message": "VMRM is not running, or AI access is off in VMRM's settings." } }).to_string()),
        };
        if let Some(r) = reply {
            if id.is_some() || r.contains("\"id\"") {
                let _ = writeln!(stdout, "{}", r.trim());
                let _ = stdout.flush();
            }
        }
    }
}
