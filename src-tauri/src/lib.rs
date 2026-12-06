pub mod installer;
pub mod otp;
pub mod owner_sync;
pub mod tamper_guard;

use tauri::{Manager, WebviewUrl, WebviewWindowBuilder};

#[tauri::command]
async fn check_auth_session() -> otp::SessionState {
    let sess = otp::check_session().await;
    if sess.authenticated {
        println!("[AUTH] Restored active session for {}", sess.email);
    } else {
        println!("[AUTH] No active session — showing Auth Gate");
    }
    sess
}

#[tauri::command]
async fn request_otp(email: String) -> Result<otp::SendOtpResponse, String> {
    println!("[AUTH] Requesting OTP for {}", email.trim());
    otp::send_otp(email).await
}

#[tauri::command]
async fn verify_access_code(email: String, code: String) -> Result<otp::SessionState, String> {
    println!("[AUTH] Verifying 6-digit OTP for {}", email.trim());
    otp::verify_otp(email, code).await
}

#[tauri::command]
async fn logout_user() -> Result<(), String> {
    otp::clear_session().await;
    println!("[AUTH] Signed out — cleared local session");
    Ok(())
}

#[tauri::command]
async fn check_owner_build() -> owner_sync::OwnerBuildStatus {
    owner_sync::verify_owner_build().await
}

#[tauri::command]
async fn check_suite_lifecycle() -> installer::SuiteLifecycleReport {
    installer::inspect_suite_lifecycle().await
}

#[tauri::command]
async fn install_single_app(app_id: String) -> Result<(), String> {
    installer::run_silent_installer(&app_id).await
}

#[tauri::command]
fn open_external_url(url: String) -> Result<(), String> {
    #[cfg(windows)]
    {
        use std::process::Command;
        Command::new("rundll32")
            .args(["url.dll,FileProtocolHandler", &url])
            .spawn()
            .map_err(|e| format!("Failed to open URL: {}", e))?;
        Ok(())
    }
    #[cfg(not(windows))]
    {
        let _ = url;
        Ok(())
    }
}

pub fn run() {
    otp::verify_sealed_bundle();

    tauri::Builder::default()
        .plugin(tauri_plugin_single_instance::init(|app, _args, _cwd| {
            if let Some(win) = app.get_webview_window("main") {
                let _ = win.unminimize();
                let _ = win.center();
                let _ = win.set_focus();
            }
        }))
        .setup(|app| {
            // Build the main window fixed centrally on the display (780x540)
            let win = WebviewWindowBuilder::new(app, "main", WebviewUrl::App("index.html".into()))
                .title("Gaurav's PC Suite")
                .inner_size(780.0, 540.0)
                .min_inner_size(780.0, 540.0)
                .max_inner_size(780.0, 540.0)
                .resizable(false)
                .maximizable(false)
                .minimizable(false)
                .decorations(false)
                .shadow(true)
                .center()
                .build()?;

            let _ = win.center();

            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            check_auth_session,
            request_otp,
            verify_access_code,
            logout_user,
            check_owner_build,
            check_suite_lifecycle,
            install_single_app,
            open_external_url
        ])
        .run(tauri::generate_context!())
        .expect("error while running Gaurav's PC Suite");
}
