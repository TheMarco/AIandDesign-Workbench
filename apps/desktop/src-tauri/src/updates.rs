//! Explicit checks only. Never accept a download location from the renderer.
use serde_json::Value;
use std::{path::Path, process::Command};

const RELEASE: &str = "https://api.github.com/repos/TheMarco/AIandDesign-Workbench/releases/latest";
const DOWNLOAD: &str = "https://github.com/TheMarco/AIandDesign-Workbench/releases/download";
const DMG: &str = "Local-AI-Workbench-Apple-Silicon.dmg";
const REQUIREMENT: &str = r#"=anchor apple generic and certificate leaf[subject.OU] = "3ML6V62AF5" and identifier "studio.localai.workbench.installer""#;

#[derive(serde::Serialize)]
pub struct Update {
    version: String,
    available: bool,
    #[serde(skip)]
    checksum: String,
}

fn version(v: &str) -> Option<[u32; 3]> {
    let parts: Vec<u32> = v
        .split('.')
        .map(str::parse)
        .collect::<Result<_, _>>()
        .ok()?;
    let n: [u32; 3] = parts.try_into().ok()?;
    (v == format!("{}.{}.{}", n[0], n[1], n[2])).then_some(n)
}

fn release(data: &Value, installed: &str) -> Result<Update, String> {
    let invalid = "GitHub did not return a complete, stable Workbench release.";
    let tag = data["tag_name"]
        .as_str()
        .and_then(|t| t.strip_prefix('v'))
        .ok_or(invalid)?;
    let newer = version(tag).ok_or(invalid)? > version(installed).ok_or(invalid)?;
    if data["draft"] != false || data["prerelease"] != false {
        return Err(invalid.into());
    }
    let asset = data["assets"]
        .as_array()
        .and_then(|a| a.iter().find(|v| v["name"] == DMG))
        .ok_or(invalid)?;
    let sha = asset["digest"]
        .as_str()
        .and_then(|s| s.strip_prefix("sha256:"))
        .ok_or(invalid)?;
    if sha.len() != 64 || !sha.bytes().all(|c| c.is_ascii_hexdigit()) {
        return Err(invalid.into());
    }
    Ok(Update {
        version: tag.into(),
        available: newer,
        checksum: sha.into(),
    })
}

fn latest() -> Result<Update, String> {
    let result = Command::new("/usr/bin/curl")
        .args([
            "-q",
            "-fsS",
            "--max-time",
            "18",
            "--max-filesize",
            "1048576",
            "--proto",
            "=https",
            RELEASE,
        ])
        .output()
        .map_err(|e| e.to_string())?;
    if !result.status.success() {
        return Err("Could not check GitHub. Check your connection or try again later.".into());
    }
    let data =
        serde_json::from_slice(&result.stdout).map_err(|_| "Invalid release data from GitHub.")?;
    release(&data, env!("CARGO_PKG_VERSION"))
}

#[tauri::command]
pub async fn check_update() -> Result<Update, String> {
    tauri::async_runtime::spawn_blocking(latest)
        .await
        .map_err(|e| e.to_string())?
}

fn verified(path: &Path, checksum: &str) -> bool {
    let hash = Command::new("/usr/bin/shasum")
        .args(["-a", "256"])
        .arg(path)
        .output();
    let matches = hash.is_ok_and(|o| {
        o.status.success()
            && String::from_utf8_lossy(&o.stdout).split_whitespace().next() == Some(checksum)
    });
    matches
        && Command::new("/usr/bin/codesign")
            .args(["--verify", "--strict", "-R", REQUIREMENT])
            .arg(path)
            .status()
            .is_ok_and(|s| s.success())
        && Command::new("/usr/sbin/spctl")
            .args([
                "--assess",
                "--type",
                "open",
                "--context",
                "context:primary-signature",
            ])
            .arg(path)
            .status()
            .is_ok_and(|s| s.success())
}

#[tauri::command]
pub async fn download_update(expected: String) -> Result<(), String> {
    tauri::async_runtime::spawn_blocking(move || {
        let update = latest()?;
        if !update.available || update.version != expected {
            return Err("The release changed. Check for updates again.".into());
        }
        let tmp = Command::new("/usr/bin/mktemp")
            .args(["-d", "-t", "workbench-update"])
            .output()
            .map_err(|e| e.to_string())?;
        if !tmp.status.success() {
            return Err("Could not create a private download folder.".into());
        }
        let dir = String::from_utf8(tmp.stdout).map_err(|_| "Invalid temporary folder.")?;
        let path = Path::new(dir.trim()).join(DMG);
        let url = format!("{DOWNLOAD}/v{}/{DMG}", update.version);
        let ok = Command::new("/usr/bin/curl")
            .args([
                "-q",
                "-fsSL",
                "--proto",
                "=https",
                "--proto-redir",
                "=https",
                "--max-time",
                "900",
                "--max-filesize",
                "536870912",
                "-o",
            ])
            .arg(&path)
            .arg(url)
            .status()
            .is_ok_and(|s| s.success());
        if !ok || !verified(&path, &update.checksum) {
            let _ = std::fs::remove_file(&path);
            let _ = std::fs::remove_dir(dir.trim());
            return Err(
                "The installer could not be downloaded or verified. Your app is unchanged.".into(),
            );
        }
        if !Command::new("/usr/bin/open")
            .arg(path)
            .status()
            .is_ok_and(|s| s.success())
        {
            return Err("Could not open the verified disk image.".into());
        }
        Ok(())
    })
    .await
    .map_err(|e| e.to_string())?
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn require_newer_stable_release_and_digest() {
        let mut release_data = serde_json::json!({"tag_name":"v0.10.0","prerelease":false,"draft":false,
            "assets":[{"name":DMG,"digest":format!("sha256:{}","a".repeat(64))}]});
        assert!(release(&release_data, "0.9.9").unwrap().available);
        assert!(!release(&release_data, "0.10.0").unwrap().available);
        assert!(!release(&release_data, "1.0.0").unwrap().available);
        release_data["tag_name"] = "v0.11.0/../other".into();
        assert!(release(&release_data, "0.2.0").is_err());
        release_data["tag_name"] = "v0.11.0".into();
        release_data["assets"][0]["digest"] = Value::Null;
        assert!(release(&release_data, "0.2.0").is_err());
    }
}
