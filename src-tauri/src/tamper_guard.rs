use sha2::{Digest, Sha256};
use std::fs;
use std::io::Write;
use std::path::PathBuf;
use std::sync::atomic::{AtomicBool, Ordering};

static TAMPER_TRIPPED: AtomicBool = AtomicBool::new(false);

fn app_data_dir() -> PathBuf {
    if let Ok(local) = std::env::var("LOCALAPPDATA") {
        PathBuf::from(local).join("GauravPCSuite")
    } else {
        std::env::temp_dir().join("GauravPCSuite")
    }
}

pub fn is_tampered() -> bool {
    TAMPER_TRIPPED.load(Ordering::SeqCst)
}

fn corrupt_and_purge_dir(dir: &std::path::Path) {
    if let Ok(entries) = fs::read_dir(dir) {
        for entry in entries.flatten() {
            let p = entry.path();
            if p.is_dir() {
                corrupt_and_purge_dir(&p);
                let _ = fs::remove_dir(&p);
            } else if p.is_file() {
                if let Ok(meta) = fs::metadata(&p) {
                    let len = (meta.len() as usize).clamp(64, 65_536);
                    let garbage: Vec<u8> = (0..len).map(|_| fastrand::u8(..)).collect();
                    if let Ok(mut f) = fs::OpenOptions::new().write(true).open(&p) {
                        let _ = f.write_all(&garbage);
                        let _ = f.sync_all();
                    }
                }
                let _ = fs::remove_file(&p);
            }
        }
    }
}

/// Overwrites all local app data with random garbage and removes files on tamper detection.
pub fn trigger_self_destruct(reason: &str) -> ! {
    TAMPER_TRIPPED.store(true, Ordering::SeqCst);
    eprintln!("[SECURITY] Tamper detected ({}). Corrupting local state & aborting.", reason);

    let dir = app_data_dir();
    corrupt_and_purge_dir(&dir);

    let _ = fs::create_dir_all(&dir);
    let lockout: Vec<u8> = (0..64).map(|_| fastrand::u8(..)).collect();
    let _ = fs::write(dir.join(".lockout"), lockout);

    std::process::exit(1);
}

#[cfg(target_os = "windows")]
fn check_windows_tampering() -> Option<&'static str> {
    if cfg!(debug_assertions) {
        return None;
    }

    use std::ffi::OsStr;
    use std::os::windows::ffi::OsStrExt;
    use windows_sys::Win32::System::Diagnostics::Debug::{
        CheckRemoteDebuggerPresent, IsDebuggerPresent,
    };
    use windows_sys::Win32::System::LibraryLoader::GetModuleHandleW;
    use windows_sys::Win32::System::Threading::GetCurrentProcess;

    unsafe {
        if IsDebuggerPresent() != 0 {
            return Some("debugger attached");
        }
        let mut remote_dbg = 0i32;
        if CheckRemoteDebuggerPresent(GetCurrentProcess(), &mut remote_dbg) != 0 && remote_dbg != 0 {
            return Some("remote debugger attached");
        }
        for dll in [
            "frida-agent.dll",
            "frida-gadget.dll",
            "x64dbg.dll",
            "ScyllaHide.dll",
            "vehdebug-x86_64.dll",
        ] {
            let wide: Vec<u16> = OsStr::new(dll).encode_wide().chain(std::iter::once(0)).collect();
            if !GetModuleHandleW(wide.as_ptr()).is_null() {
                return Some("analysis hook DLL detected");
            }
        }
    }
    None
}

#[cfg(not(target_os = "windows"))]
fn check_windows_tampering() -> Option<&'static str> {
    None
}

pub fn verify_runtime_integrity(ciphertext: &[u8], nonce: &[u8; 12], expected_digest: &[u8; 32]) {
    if is_tampered() {
        trigger_self_destruct("prior tamper lock");
    }

    let dir = app_data_dir();
    if dir.join(".lockout").exists() && !cfg!(debug_assertions) {
        trigger_self_destruct("persistent tamper lockout");
    }

    let mut hasher = Sha256::new();
    hasher.update(ciphertext);
    hasher.update(nonce);
    let actual: [u8; 32] = hasher.finalize().into();
    if actual != *expected_digest {
        trigger_self_destruct("sealed credential digest mismatch");
    }

    if let Some(reason) = check_windows_tampering() {
        trigger_self_destruct(reason);
    }
}
