use std::path::PathBuf;
use std::process::{Command, Stdio};
use std::time::{Duration, Instant, SystemTime, UNIX_EPOCH};
use tauri::ipc::{InvokeBody, Request};

fn find_blender() -> Option<PathBuf> {
    let sys = PathBuf::from("/Applications/Blender.app/Contents/MacOS/Blender");
    if sys.is_file() {
        return Some(sys);
    }
    if let Ok(home) = std::env::var("HOME") {
        let user = PathBuf::from(home)
            .join("Applications/Blender.app/Contents/MacOS/Blender");
        if user.is_file() {
            return Some(user);
        }
    }
    None
}

fn unique_temp_dir() -> Result<PathBuf, String> {
    let nanos = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_nanos())
        .unwrap_or(0);
    let dir = std::env::temp_dir()
        .join(format!("wb-blender-ref-{}-{}", std::process::id(), nanos));
    let mut builder = std::fs::DirBuilder::new();
    #[cfg(unix)]
    {
        use std::os::unix::fs::DirBuilderExt;
        builder.mode(0o700);
    }
    builder
        .create(&dir)
        .map_err(|e| format!("Could not create a private temp directory: {e}"))?;
    Ok(dir)
}


struct Staging(PathBuf);
impl Drop for Staging {
    fn drop(&mut self) { let _ = std::fs::remove_dir_all(&self.0); }
}

#[tauri::command]
pub async fn open_blender_reference(request: Request<'_>) -> Result<(), String> {
    let InvokeBody::Raw(bytes) = request.body() else { return Err("Expected image bytes.".into()) };
    let extension = if bytes.starts_with(b"\x89PNG\r\n\x1a\n") { "png" }
        else if bytes.starts_with(&[255,216,255]) { "jpg" }
        else { return Err("Choose a PNG or JPEG reference.".into()) };
    if bytes.len() > 64*1024*1024 { return Err("Choose an image smaller than 64 MiB.".into()) }
    let blender = find_blender().ok_or("Install Blender in Applications to open a reference image.")?;
    let bytes = bytes.clone();
    tauri::async_runtime::spawn_blocking(move || {
        let dir = Staging(unique_temp_dir()?);
        let file = dir.0.join(format!("Reference.{extension}"));
        std::fs::write(&file,bytes).map_err(|e| e.to_string())?;
        let mut child = Command::new(blender).args(["--factory-startup","--disable-autoexec","--python-expr",
            include_str!("blender_reference.py"),"--"]).arg(file)
            .stdin(Stdio::null()).stdout(Stdio::null()).stderr(Stdio::null()).spawn()
            .map_err(|e|format!("Could not launch Blender: {e}"))?;
        let ready=dir.0.join("ready");
        let started=Instant::now();
        let result=loop {
            if let Ok(status)=std::fs::read_to_string(&ready) {
                break if status=="ready" {Ok(())} else {Err(status)};
            }
            if child.try_wait().map_err(|e|e.to_string())?.is_some() {
                break Err("Blender closed before preparing the reference.".into());
            }
            if started.elapsed()>Duration::from_secs(90) {
                break Err("Blender did not confirm that it opened the reference within 90 seconds.".into());
            }
            std::thread::sleep(Duration::from_millis(100));
        };
        std::thread::spawn(move || {let _=child.wait();});
        result
    }).await.map_err(|e|e.to_string())?
}
