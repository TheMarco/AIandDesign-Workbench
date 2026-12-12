mod updates;
mod credential;
mod blender;
mod export;
mod capture;
use std::{io::{BufRead, BufReader}, process::{Child, Command, Stdio}, sync::Mutex, time::{Duration, Instant}};
use tauri::Manager;
use std::os::fd::AsRawFd;
extern "C" { fn wb_set_dock_icon(); fn wb_power_listen(input:i32); fn wb_power_stop(); }
#[derive(serde::Serialize,serde::Deserialize,Clone)]
struct Connection { endpoint: String, token: String }
struct Service { connection: Connection, process: Mutex<Child> }
#[tauri::command]
fn bootstrap(state: tauri::State<Service>) -> Connection { state.connection.clone() }

#[tauri::command]
fn open_publisher(url: String) -> Result<(), String> {
    if !["https://huggingface.co/", "https://github.com/"].iter().any(|prefix| url.starts_with(prefix))
        || url.chars().any(char::is_control) {
        return Err("Choose a publisher link from setup.".into());
    }
    Command::new("/usr/bin/open").arg(url).spawn().map(|_| ()).map_err(|e| e.to_string())
}

#[tauri::command]
fn install_mesh_prerequisite() -> Result<(), String> {
    Command::new("/usr/bin/xcode-select").arg("--install").status()
        .map_err(|e| e.to_string())?.success().then_some(())
        .ok_or_else(|| "Check Software Update for Apple's Command Line Tools.".to_string())
}

fn main() {
    let app = tauri::Builder::default().plugin(tauri_plugin_dialog::init())
        .setup(|app| {
            capture::clean(app.handle());
            let mut tray=tauri::tray::TrayIconBuilder::new().tooltip("Open Local AI Workbench").show_menu_on_left_click(false);
            if let Some(icon)=app.default_window_icon(){tray=tray.icon(icon.clone());}
            tray.on_tray_icon_event(|tray,event|{
                if matches!(event,tauri::tray::TrayIconEvent::Click{button_state:tauri::tray::MouseButtonState::Up,..}) {
                    if let Some(w)=tray.app_handle().get_webview_window("main"){let _=w.show();let _=w.set_focus();}
                }
            }).build(app)?;
            let dir = app.path().resource_dir()?.join("workbench");
            let mut child = Command::new(dir.join("node")).arg(dir.join("service.cjs"))
                .arg("--desktop").env("WB_RESOURCES",&dir).env("WB_PARENT",std::process::id().to_string())
                .stdin(Stdio::piped()).stdout(Stdio::piped()).stderr(Stdio::inherit()).spawn()?;
            let mut first = String::new();
            BufReader::new(child.stdout.take().unwrap()).read_line(&mut first)?;
            let connection: Connection = serde_json::from_str(&first).map_err(|_| "Local coordinator failed to start. Check disk space and whether another workbench is already running.")?;
            if let Some(pipe)=child.stdin.as_ref() {unsafe {wb_power_listen(pipe.as_raw_fd());}}
            app.manage(Service { connection, process: Mutex::new(child) });
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![bootstrap, install_mesh_prerequisite, updates::check_update, updates::download_update, open_publisher, blender::open_blender_reference, export::save_output, credential::configure_lm_token,capture::start_capture,capture::stop_capture])
        .build(tauri::generate_context!()).expect("Could not open Local AI Workbench");
    app.run(|handle,event| if let tauri::RunEvent::Ready = event {
        // AppKit dispatches Ready on the main thread after native initialization.
        unsafe { wb_set_dock_icon(); }
    } else if let tauri::RunEvent::Exit = event {
        unsafe {wb_power_stop();}
        capture::clean(handle);
        if let Some(service) = handle.try_state::<Service>() {
            if let Ok(mut child) = service.process.lock() {
                drop(child.stdin.take());
                let deadline = Instant::now() + Duration::from_secs(8);
                while matches!(child.try_wait(),Ok(None)) && Instant::now() < deadline {
                    std::thread::sleep(Duration::from_millis(75));
                }
                if matches!(child.try_wait(),Ok(None)) { let _ = child.kill(); }
                let _ = child.wait();
            }
        }
    });
}
