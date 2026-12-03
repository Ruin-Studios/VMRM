// Prevents additional console window on Windows in release, DO NOT REMOVE!!
#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

fn main() {
    let args: Vec<String> = std::env::args().skip(1).collect();
    if args.first().map(|a| a == "--mcp").unwrap_or(false) {
        vmrm_lib::mcp_bridge(&args[1..]);
        return;
    }
    vmrm_lib::run()
}