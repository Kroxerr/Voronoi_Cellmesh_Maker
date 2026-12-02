use base64::{engine::general_purpose::STANDARD, Engine};

/// Writes a UTF-8 text file (SVG, project JSON) to a path chosen in a native dialog.
#[tauri::command]
fn write_text(path: String, contents: String) -> Result<(), String> {
    std::fs::write(&path, contents).map_err(|e| e.to_string())
}

/// Writes binary data (PNG) sent from the frontend as base64.
#[tauri::command]
fn write_base64(path: String, data: String) -> Result<(), String> {
    let bytes = STANDARD.decode(data).map_err(|e| e.to_string())?;
    std::fs::write(&path, bytes).map_err(|e| e.to_string())
}

/// Reads a text file (project JSON, SVG shape) from a path chosen in a native dialog.
#[tauri::command]
fn read_text(path: String) -> Result<String, String> {
    std::fs::read_to_string(&path).map_err(|e| e.to_string())
}

/// Reads a binary file (image shape) and returns it as base64.
#[tauri::command]
fn read_base64(path: String) -> Result<String, String> {
    std::fs::read(&path)
        .map(|b| STANDARD.encode(b))
        .map_err(|e| e.to_string())
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        .invoke_handler(tauri::generate_handler![write_text, write_base64, read_text, read_base64])
        .run(tauri::generate_context!())
        .expect("error while running Cellmesh");
}
