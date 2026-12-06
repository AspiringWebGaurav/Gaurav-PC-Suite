use serde::Serialize;
use std::path::PathBuf;
use std::time::Duration;
use tokio::fs;
use tokio::process::Command;

#[derive(Serialize)]
pub struct SuiteLifecycleReport {
    pub permission_ok: bool,
    pub permission_error: Option<String>,
    pub installed_ids: Vec<String>,
}

fn app_metadata(app_id: &str) -> Result<(&'static str, &'static str), String> {
    match app_id {
        "downex" => Ok(("DownexSetup.exe", "https://gphost.eu.cc/raw/downex-desktop")),
        "cp" => Ok(("cpsetup.exe", "https://gphost.eu.cc/raw/cp-desktop")),
        "ble" => Ok(("BleSetup.exe", "https://gphost.eu.cc/raw/hHXVijJBwWML")),
        "scheduleme" => Ok(("SmSetup.exe", "https://gphost.eu.cc/raw/scheduleme-desktop")),
        "gpn" => Ok(("GpnSetup.exe", "https://gphost.eu.cc/raw/gpn-desktop")),
        "send2me" => Ok(("Send2MeSetup.exe", "https://gphost.eu.cc/raw/send2me-desktop")),
        _ => Err(format!("Unknown app id: {}", app_id)),
    }
}

fn app_install_candidates(app_id: &str) -> &'static [(&'static str, &'static str)] {
    match app_id {
        "downex" => &[("Downex", "downex.exe")],
        "cp" => &[("CP", "cp.exe"), ("CP Engine", "cp.exe")],
        "ble" => &[("BLE", "ble.exe"), ("Ble", "ble.exe")],
        "scheduleme" => &[("ScheduleMe", "scheduleme.exe")],
        "gpn" => &[
            ("Gaurav Personal Notes", "Gaurav Personal Notes.exe"),
            ("GPN", "GPN.exe"),
            ("GPN Notes", "GPN.exe"),
        ],
        "send2me" => &[("Send2Me", "send2me.exe")],
        _ => &[],
    }
}

fn is_app_installed_on_pc(app_id: &str) -> bool {
    let mut roots: Vec<PathBuf> = Vec::new();
    if let Ok(local) = std::env::var("LOCALAPPDATA") {
        let local_path = PathBuf::from(&local);
        roots.push(local_path.join("Programs"));
        roots.push(local_path);
    }
    for key in ["ProgramFiles", "ProgramFiles(x86)"] {
        if let Ok(val) = std::env::var(key) {
            roots.push(PathBuf::from(val));
        }
    }

    for (folder, exe) in app_install_candidates(app_id) {
        for root in &roots {
            let app_dir = root.join(folder);
            if app_dir.join(exe).exists() || app_dir.join("uninstall.exe").exists() {
                return true;
            }
        }
    }
    false
}

pub async fn inspect_suite_lifecycle() -> SuiteLifecycleReport {
    let mut permission_ok = true;
    let mut permission_error = None;

    let base_data = std::env::var("LOCALAPPDATA")
        .map(PathBuf::from)
        .unwrap_or_else(|_| std::env::temp_dir())
        .join("GauravPCSuite");

    if let Err(e) = fs::create_dir_all(&base_data).await {
        permission_ok = false;
        permission_error = Some(format!(
            "Permission denied creating suite folder in AppData ({}). Try running as Administrator or allowing access in Windows Security.",
            e
        ));
    } else {
        let probe = base_data.join(".perm_probe");
        match fs::write(&probe, b"ok").await {
            Ok(_) => {
                let _ = fs::remove_file(&probe).await;
            }
            Err(e) => {
                permission_ok = false;
                permission_error = Some(format!(
                    "Insufficient write permission in AppData ({}). Please run as Administrator or allow Gaurav's PC Suite in Windows Security.",
                    e
                ));
            }
        }
    }

    let all_ids = ["downex", "cp", "ble", "scheduleme", "gpn", "send2me"];
    let installed_ids = all_ids
        .into_iter()
        .filter(|id| is_app_installed_on_pc(id))
        .map(|id| id.to_string())
        .collect();

    SuiteLifecycleReport {
        permission_ok,
        permission_error,
        installed_ids,
    }
}

pub async fn run_silent_installer(app_id: &str) -> Result<(), String> {
    let (filename, prod_url) = app_metadata(app_id)?;

    let local_base = PathBuf::from(r"C:\GITHUB\all-base-app").join(filename);
    let installer_path = if local_base.exists() {
        local_base
    } else {
        let cache_dir = std::env::var("LOCALAPPDATA")
            .map(PathBuf::from)
            .unwrap_or_else(|_| std::env::temp_dir())
            .join("GauravPCSuite")
            .join("installers");
        let _ = fs::create_dir_all(&cache_dir).await;
        let cached_path = cache_dir.join(filename);

        let client = reqwest::Client::builder()
            .user_agent("Mozilla/5.0 (Windows NT 10.0; Win64; x64)")
            .timeout(Duration::from_secs(120))
            .build()
            .map_err(|e| format!("HTTP client error: {}", e))?;

        let resp = client
            .get(prod_url)
            .send()
            .await
            .map_err(|e| format!("Failed downloading {}: {}", filename, e))?;

        if !resp.status().is_success() {
            return Err(format!("Download {} failed (HTTP {})", filename, resp.status().as_u16()));
        }

        let bytes = resp
            .bytes()
            .await
            .map_err(|e| format!("Failed reading {} stream: {}", filename, e))?;

        if bytes.len() < 2 || &bytes[0..2] != b"MZ" {
            return Err(format!("Downloaded {} is not a valid Windows PE executable", filename));
        }

        let tmp_path = cache_dir.join(format!("{}.tmp", filename));
        fs::write(&tmp_path, &bytes)
            .await
            .map_err(|e| format!("Failed saving {}: {}", filename, e))?;
        fs::rename(&tmp_path, &cached_path)
            .await
            .map_err(|e| format!("Failed finalizing {}: {}", filename, e))?;

        cached_path
    };

    let mut cmd = Command::new(&installer_path);
    // /S = silent NSIS mode (no wizard UI); /UPDATE = suppress .onInstSuccess auto-launch windows
    cmd.args(["/S", "/UPDATE"]);

    #[cfg(windows)]
    {
        // 0x08000000 = CREATE_NO_WINDOW
        cmd.creation_flags(0x08000000);
    }

    let status = cmd
        .status()
        .await
        .map_err(|e| {
            let raw_os = e.raw_os_error();
            if e.kind() == std::io::ErrorKind::PermissionDenied || matches!(raw_os, Some(5) | Some(740)) {
                format!(
                    "PERMISSION_REQUIRED: Windows denied permission to run {} (OS error {:?}). Run as Administrator or allow it in Windows Security.",
                    filename, raw_os
                )
            } else {
                format!("Failed to execute installer {}: {}", filename, e)
            }
        })?;

    if status.success() {
        Ok(())
    } else if matches!(status.code(), Some(5) | Some(740)) {
        Err(format!(
            "PERMISSION_REQUIRED: {} exited with permission error ({:?}). Run as Administrator.",
            filename,
            status.code()
        ))
    } else {
        Err(format!("Installer {} exited with status {:?}", filename, status.code()))
    }
}
