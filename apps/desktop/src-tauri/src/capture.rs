use std::{ffi::CString, fs, path::PathBuf};
use tauri::Manager;
extern "C" {
    fn wb_capture_start(turn: *const i8, file: *const i8) -> i32;
    fn wb_capture_stop(turn: *const i8, save: i32) -> i32;
}
fn capture_path(app: &tauri::AppHandle, turn: &str) -> Result<PathBuf, String> {
    if turn.len() != 36 || !turn.bytes().all(|b| b.is_ascii_hexdigit() || b == b'-') {
        return Err("Invalid voice turn.".into());
    }
    let dir = app.path().app_cache_dir().map_err(|e|e.to_string())?.join("voice-input");
    fs::create_dir_all(&dir).map_err(|e|e.to_string())?;
    Ok(dir.join(format!("{}.wav", turn)))
}
pub fn clean(app: &tauri::AppHandle) {
    if let Ok(dir)=app.path().app_cache_dir() {
        if let Ok(entries)=fs::read_dir(dir.join("voice-input")) {
            for entry in entries.flatten(){if entry.path().extension().is_some_and(|v|v=="wav"){let _=fs::remove_file(entry.path());}}
        }
    }
}
#[tauri::command]
pub async fn start_capture(app: tauri::AppHandle, turn: String) -> Result<(), String> {
    let path=capture_path(&app,&turn)?;
    tauri::async_runtime::spawn_blocking(move || {
        let id=CString::new(turn).unwrap();
        let file=CString::new(path.to_string_lossy().as_bytes()).map_err(|e|e.to_string())?;
        match unsafe {wb_capture_start(id.as_ptr(),file.as_ptr())} {
            0=>Ok(()), 1=>Err("A voice capture is already active.".into()),
            2=>Err("Microphone permission is required. Open System Settings → Privacy & Security → Microphone.".into()),
            3=>Err("Voice capture was interrupted.".into()), _=>Err("The input device could not start.".into())
        }
    }).await.map_err(|e|e.to_string())?
}
#[tauri::command]
pub fn stop_capture(app: tauri::AppHandle, turn: String, save: bool) -> Result<tauri::ipc::Response,String>{
    let file=capture_path(&app,&turn)?;
    let id=CString::new(turn).unwrap();
    let code=unsafe {wb_capture_stop(id.as_ptr(), save as i32)};
    let bytes=if save && code==0 {fs::read(&file).map_err(|e|e.to_string())} else {Ok(Vec::new())};
    let _=fs::remove_file(file);
    if save && code!=0{return Err("The recording was interrupted or already discarded.".into())}
    Ok(tauri::ipc::Response::new(bytes?))
}
