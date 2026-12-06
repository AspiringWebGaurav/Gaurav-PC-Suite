use aes_gcm::aead::{Aead, KeyInit};
use aes_gcm::{Aes256Gcm, Nonce};
use serde::{Deserialize, Serialize};
use std::path::PathBuf;
use std::time::{Duration, SystemTime, UNIX_EPOCH};
use tokio::fs;
use zeroize::{Zeroize, Zeroizing};

mod sealed_creds {
    include!(concat!(env!("OUT_DIR"), "/sealed_creds.rs"));
}

#[derive(Deserialize)]
struct SealedCreds {
    resend_api_key: String,
    brevo_api_key: String,
    brevo_sender_email: String,
    brevo_sender_name: String,
    upstash_url: String,
    upstash_token: String,
}

impl Drop for SealedCreds {
    fn drop(&mut self) {
        self.resend_api_key.zeroize();
        self.brevo_api_key.zeroize();
        self.brevo_sender_email.zeroize();
        self.brevo_sender_name.zeroize();
        self.upstash_url.zeroize();
        self.upstash_token.zeroize();
    }
}

pub fn verify_sealed_bundle() {
    crate::tamper_guard::verify_runtime_integrity(
        sealed_creds::SEALED_CIPHERTEXT,
        &sealed_creds::SEALED_NONCE,
        &sealed_creds::SEALED_DIGEST,
    );
}

fn unseal_credentials() -> Result<SealedCreds, String> {
    verify_sealed_bundle();

    let mut key = Zeroizing::new([0u8; 32]);
    for i in 0..32 {
        key[i] = sealed_creds::KEY_SHARE_A[i] ^ sealed_creds::KEY_SHARE_B[i];
    }

    let cipher = Aes256Gcm::new_from_slice(&*key)
        .map_err(|_| "Sealed credential key initialization failed".to_string())?;
    let nonce = Nonce::from_slice(&sealed_creds::SEALED_NONCE);

    let plaintext = match cipher.decrypt(nonce, sealed_creds::SEALED_CIPHERTEXT) {
        Ok(pt) => Zeroizing::new(pt),
        Err(_) => {
            crate::tamper_guard::trigger_self_destruct("Sealed credential decryption failed");
        }
    };

    serde_json::from_slice::<SealedCreds>(&plaintext)
        .map_err(|_| "Sealed credential payload parse failed".to_string())
}

#[derive(Serialize, Deserialize, Clone, Debug)]
pub struct SessionState {
    pub authenticated: bool,
    pub email: String,
    pub user_name: String,
    pub login_timestamp: u64,
}

#[derive(Serialize)]
pub struct SendOtpResponse {
    pub ok: bool,
    pub message: String,
    pub email: String,
    pub expires_in_seconds: u32,
}

fn get_session_file_path() -> PathBuf {
    let base = dirs_sys_or_local();
    base.join("GauravPCSuite").join("session.json")
}

fn dirs_sys_or_local() -> PathBuf {
    if let Ok(local_app_data) = std::env::var("LOCALAPPDATA") {
        PathBuf::from(local_app_data)
    } else {
        std::env::temp_dir()
    }
}

pub async fn check_session() -> SessionState {
    let session_path = get_session_file_path();
    if let Ok(contents) = fs::read_to_string(&session_path).await {
        if let Ok(state) = serde_json::from_str::<SessionState>(&contents) {
            let now = SystemTime::now()
                .duration_since(UNIX_EPOCH)
                .unwrap_or_default()
                .as_secs();
            // Session valid for 14 days
            if now.saturating_sub(state.login_timestamp) < 14 * 86400 && state.authenticated {
                return state;
            }
        }
    }

    SessionState {
        authenticated: false,
        email: String::new(),
        user_name: String::new(),
        login_timestamp: 0,
    }
}

pub async fn save_session(email: &str, user_name: &str) {
    let session_path = get_session_file_path();
    if let Some(parent) = session_path.parent() {
        let _ = fs::create_dir_all(parent).await;
    }

    let now = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .unwrap_or_default()
        .as_secs();

    let state = SessionState {
        authenticated: true,
        email: email.to_string(),
        user_name: user_name.to_string(),
        login_timestamp: now,
    };

    if let Ok(json) = serde_json::to_string(&state) {
        let _ = fs::write(&session_path, json).await;
    }
}

pub async fn clear_session() {
    let session_path = get_session_file_path();
    let _ = fs::remove_file(&session_path).await;
}

fn validate_strict_email(email: &str) -> Result<(), String> {
    if email.is_empty() || email.len() > 254 || email.chars().any(|c| c.is_whitespace()) || email.contains("..") {
        return Err("Please enter a valid email address.".to_string());
    }
    let parts: Vec<&str> = email.split('@').collect();
    if parts.len() != 2 {
        return Err("Please enter a valid email address.".to_string());
    }
    let (local, domain) = (parts[0], parts[1]);
    if local.is_empty() || local.len() > 64 || local.starts_with('.') || local.ends_with('.') {
        return Err("Please enter a valid email address.".to_string());
    }
    if !local.chars().all(|c| c.is_ascii_alphanumeric() || ".!#$%&'*+/=?^_`{|}~-".contains(c)) {
        return Err("Email contains invalid characters.".to_string());
    }
    let labels: Vec<&str> = domain.split('.').collect();
    if labels.len() < 2
        || labels.iter().any(|l| {
            l.is_empty()
                || l.len() > 63
                || l.starts_with('-')
                || l.ends_with('-')
                || !l.chars().all(|c| c.is_ascii_alphanumeric() || c == '-')
        })
    {
        return Err("Please enter a valid email domain.".to_string());
    }
    let tld = labels.last().copied().unwrap_or("");
    if tld.len() < 2 || !tld.chars().all(|c| c.is_ascii_alphabetic()) {
        return Err("Email domain must end with a valid extension.".to_string());
    }
    if matches!(
        domain,
        "example.com" | "test.com" | "mailinator.com" | "tempmail.com" | "10minutemail.com" | "yopmail.com"
    ) {
        return Err("Disposable or placeholder email addresses are not allowed.".to_string());
    }
    Ok(())
}

pub async fn send_otp(email: String) -> Result<SendOtpResponse, String> {
    let trimmed_email = email.trim().to_lowercase();
    validate_strict_email(&trimmed_email)?;

    // Generate random 6-digit numeric OTP code
    let code: u32 = fastrand::u32(100_000..=999_999);
    let code_str = code.to_string();

    let client = reqwest::Client::builder()
        .timeout(Duration::from_secs(8))
        .build()
        .map_err(|e| format!("Network error: {}", e))?;

    let creds = unseal_credentials()?;

    // 1. Store in Upstash Redis (5-minute TTL = 300s)
    let redis_key = format!("gps_otp:{}", trimmed_email);
    let set_url = format!("{}/set/{}/{}?EX=300", creds.upstash_url, redis_key, code_str);

    let redis_res = client
        .post(&set_url)
        .header("Authorization", format!("Bearer {}", creds.upstash_token))
        .send()
        .await;

    match redis_res {
        Ok(r) if r.status().is_success() => {
            println!("[OTP] Stored 6-digit code in Redis for {} (TTL 300s)", trimmed_email);
        }
        Ok(r) => {
            let status = r.status().as_u16();
            println!("[OTP] Redis SET returned HTTP {}", status);
            return Err(format!("Security service error (HTTP {})", status));
        }
        Err(e) => {
            println!("[OTP] Redis connection failed: {}", e);
            return Err(format!("Security service unavailable: {}", e));
        }
    }

    // 2. Dispatch Clean, Consistent Zero-Scroll OTP Email
    let html_body = format!(
        r#"<!DOCTYPE html>
<html>
<head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1.0"></head>
<body style="margin:0;padding:18px 16px;background:#ffffff;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif;color:#374151;">
  <div style="max-width:540px;margin:0 auto;font-size:14px;line-height:1.55;">
    <p style="margin:0 0 12px 0;color:#111827;">
      Your verification code for <strong>Gaurav's PC Suite</strong>:
    </p>
    <div style="margin:0 0 14px 0;display:inline-block;background:#f9fafb;border:1px solid #e5e7eb;border-radius:8px;padding:10px 18px;">
      <span style="font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif;font-variant-numeric:tabular-nums;font-size:26px;font-weight:700;letter-spacing:4px;color:#111827;">{}</span>
    </div>
    <p style="margin:0 0 16px 0;font-size:13px;color:#4b5563;">
      This code expires in 5 minutes. If you didn&rsquo;t request this, you can safely ignore this email.
    </p>
    <div style="padding-top:12px;border-top:1px solid #e5e7eb;font-size:12px;color:#6b7280;">
      Gaurav Patil &middot;
      <a href="https://gauravpatil.site" target="_blank" rel="noopener noreferrer" style="color:#4b5563;text-decoration:none;">Portfolio</a> &middot;
      <a href="https://apps.gauravpatil.site" target="_blank" rel="noopener noreferrer" style="color:#4b5563;text-decoration:none;">Apps</a> &middot;
      <a href="https://gauravpatil.site/privacy" target="_blank" rel="noopener noreferrer" style="color:#4b5563;text-decoration:none;">Privacy</a> &middot;
      <a href="https://contact.services.gauravpatil.site" target="_blank" rel="noopener noreferrer" style="color:#4b5563;text-decoration:none;">Contact</a>
    </div>
  </div>
</body>
</html>"#,
        code_str
    );

    let subject = format!("{} is your Gaurav's PC Suite code", code_str);
    send_email_html(&client, &trimmed_email, &subject, &html_body).await?;

    Ok(SendOtpResponse {
        ok: true,
        message: format!("Verification code sent to {}", trimmed_email),
        email: trimmed_email,
        expires_in_seconds: 300,
    })
}

async fn send_email_html(
    client: &reqwest::Client,
    to_email: &str,
    subject: &str,
    html_body: &str,
) -> Result<(), String> {
    let creds = unseal_credentials()?;

    if creds.resend_api_key.is_empty() && creds.brevo_api_key.is_empty() {
        return Err("Email delivery service is not configured.".to_string());
    }

    if !creds.resend_api_key.is_empty() {
        let from_addr = format!("{} <{}>", creds.brevo_sender_name, creds.brevo_sender_email);
        let payload = serde_json::json!({
            "from": from_addr,
            "to": [to_email],
            "subject": subject,
            "html": html_body
        });
        let res = client
            .post("https://api.resend.com/emails")
            .header("Authorization", format!("Bearer {}", creds.resend_api_key))
            .header("Content-Type", "application/json")
            .json(&payload)
            .send()
            .await
            .map_err(|e| {
                println!("[OTP] Resend network error: {}", e);
                format!("Failed to deliver access code: {}", e)
            })?;
        if !res.status().is_success() {
            let status = res.status().as_u16();
            let err_text = res.text().await.unwrap_or_default();
            println!("[OTP] Resend delivery failed HTTP {}: {}", status, err_text);
            return Err(format!("Email delivery failed: {}", err_text));
        }
        println!("[OTP] Email delivered via Resend to {}", to_email);
        return Ok(());
    }

    let brevo_payload = serde_json::json!({
        "sender": {
            "name": creds.brevo_sender_name,
            "email": creds.brevo_sender_email
        },
        "to": [
            {
                "email": to_email,
                "name": "Gaurav"
            }
        ],
        "subject": subject,
        "htmlContent": html_body
    });

    let email_res = client
        .post("https://api.brevo.com/v3/smtp/email")
        .header("api-key", &creds.brevo_api_key)
        .header("Content-Type", "application/json")
        .json(&brevo_payload)
        .send()
        .await
        .map_err(|e| {
            println!("[OTP] Brevo network error: {}", e);
            format!("Failed to deliver access code: {}", e)
        })?;

    if !email_res.status().is_success() {
        let status = email_res.status().as_u16();
        let err_text = email_res.text().await.unwrap_or_default();
        println!("[OTP] Brevo delivery failed HTTP {}: {}", status, err_text);
        return Err(format!("Email delivery failed: {}", err_text));
    }

    println!("[OTP] Email delivered via Brevo to {}", to_email);
    Ok(())
}

// Background enterprise welcome & security terms notice email
async fn dispatch_welcome_security_email(user_email: &str) {
    let client = match reqwest::Client::builder().timeout(Duration::from_secs(8)).build() {
        Ok(c) => c,
        Err(_) => return,
    };

    let device_name = std::env::var("COMPUTERNAME").unwrap_or_else(|_| "Windows PC".to_string());

    let html_body = format!(
        r#"<!DOCTYPE html>
<html>
<head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1.0"></head>
<body style="margin:0;padding:18px 16px;background:#ffffff;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif;color:#374151;">
  <div style="max-width:540px;margin:0 auto;font-size:14px;line-height:1.55;">
    <p style="margin:0 0 12px 0;color:#111827;">
      Thanks for signing in to <strong>Gaurav's PC Suite</strong> on <strong>{}</strong>.
    </p>
    <p style="margin:0 0 12px 0;">
      All 6 native Windows apps—<strong>Downex</strong>, <strong>CP Engine</strong>, <strong>BLE</strong>, <strong>ScheduleMe</strong>, <strong>GPN Notes</strong>, and <strong>Send2Me</strong>—are now unlocked and ready to install silently with automatic background updates.
    </p>
    <p style="margin:0 0 12px 0;">
      Everything runs locally on your PC with zero telemetry. You can review our <a href="https://gauravpatil.site/terms" target="_blank" rel="noopener noreferrer" style="color:#2563eb;text-decoration:underline;">Terms of Service</a>, <a href="https://gauravpatil.site/privacy" target="_blank" rel="noopener noreferrer" style="color:#2563eb;text-decoration:underline;">Privacy Policy</a>, or explore <a href="https://apps.gauravpatil.site" target="_blank" rel="noopener noreferrer" style="color:#2563eb;text-decoration:underline;">All Apps</a> anytime.
    </p>
    <p style="margin:0 0 16px 0;color:#4b5563;font-size:13px;">
      Didn&rsquo;t recognize this sign-in? Reach out immediately via <a href="https://contact.services.gauravpatil.site" target="_blank" rel="noopener noreferrer" style="color:#2563eb;text-decoration:underline;">Contact Support</a>.
    </p>
    <div style="padding-top:12px;border-top:1px solid #e5e7eb;font-size:12px;color:#6b7280;">
      Gaurav Patil &middot;
      <a href="https://gauravpatil.site" target="_blank" rel="noopener noreferrer" style="color:#4b5563;text-decoration:none;">Portfolio</a> &middot;
      <a href="https://apps.gauravpatil.site" target="_blank" rel="noopener noreferrer" style="color:#4b5563;text-decoration:none;">Apps</a> &middot;
      <a href="https://gauravpatil.site/privacy" target="_blank" rel="noopener noreferrer" style="color:#4b5563;text-decoration:none;">Privacy</a> &middot;
      <a href="https://contact.services.gauravpatil.site" target="_blank" rel="noopener noreferrer" style="color:#4b5563;text-decoration:none;">Contact</a>
    </div>
  </div>
</body>
</html>"#,
        device_name
    );

    let subject = format!("Welcome to Gaurav's PC Suite ({})", device_name);
    let _ = send_email_html(&client, user_email, &subject, &html_body).await;
}

pub async fn verify_otp(email: String, code: String) -> Result<SessionState, String> {
    let trimmed_email = email.trim().to_lowercase();
    let trimmed_code = code.trim().to_string();

    if trimmed_code.len() != 6 || !trimmed_code.chars().all(|c| c.is_ascii_digit()) {
        return Err("Access code must be exactly 6 digits.".to_string());
    }

    let client = reqwest::Client::builder()
        .timeout(Duration::from_secs(8))
        .build()
        .map_err(|e| format!("Network error: {}", e))?;

    let creds = unseal_credentials()?;

    let redis_key = format!("gps_otp:{}", trimmed_email);
    let get_url = format!("{}/get/{}", creds.upstash_url, redis_key);

    let res = client
        .get(&get_url)
        .header("Authorization", format!("Bearer {}", creds.upstash_token))
        .send()
        .await
        .map_err(|e| format!("Verification service error: {}", e))?;

    if !res.status().is_success() {
        return Err(format!("Verification service error (HTTP {})", res.status().as_u16()));
    }

    #[derive(Deserialize)]
    struct UpstashGetResponse {
        result: Option<String>,
    }

    let upstash_data: UpstashGetResponse = res
        .json()
        .await
        .map_err(|_| "Invalid response from verification service.".to_string())?;

    match upstash_data.result {
        Some(stored_code) if stored_code == trimmed_code => {
            // Delete used code from Redis
            let del_url = format!("{}/del/{}", creds.upstash_url, redis_key);
            let _ = client
                .post(&del_url)
                .header("Authorization", format!("Bearer {}", creds.upstash_token))
                .send()
                .await;

            println!("[OTP] Verified successfully for {} — session saved", trimmed_email);
            save_session(&trimmed_email, "Gaurav").await;

            // Send enterprise welcome & security terms notice email
            let email_for_notice = trimmed_email.clone();
            tokio::spawn(async move {
                dispatch_welcome_security_email(&email_for_notice).await;
            });

            Ok(SessionState {
                authenticated: true,
                email: trimmed_email,
                user_name: "Gaurav".to_string(),
                login_timestamp: SystemTime::now()
                    .duration_since(UNIX_EPOCH)
                    .unwrap_or_default()
                    .as_secs(),
            })
        }
        _ => {
            println!("[OTP] Verification failed (invalid or expired) for {}", trimmed_email);
            Err("Invalid or expired verification code. Please check and try again.".to_string())
        }
    }
}
