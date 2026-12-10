use std::path::Path;
use tauri::ipc::{InvokeBody, Request};
use tauri_plugin_dialog::DialogExt;

#[tauri::command]
pub async fn save_output(app: tauri::AppHandle, request: Request<'_>) -> Result<bool, String> {
    let InvokeBody::Raw(bytes) = request.body() else { return Err("Expected file content.".into()) };
    let encoded = request.headers().get("x-output-name").and_then(|h|h.to_str().ok()).unwrap_or("Output");
    let decoded = percent_encoding::percent_decode_str(encoded).decode_utf8_lossy();
    let name = Path::new(decoded.as_ref()).file_name().and_then(|s|s.to_str()).unwrap_or("Output").to_owned();
    let bytes = bytes.clone();
    tauri::async_runtime::spawn_blocking(move || {
        let Some(file) = app.dialog().file().set_file_name(name).blocking_save_file() else { return Ok(false) };
        std::fs::write(file.into_path().map_err(|e|e.to_string())?,bytes).map_err(|e|e.to_string())?;
        Ok(true)
    }).await.map_err(|e|e.to_string())?
}
