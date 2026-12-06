use aes_gcm::aead::{Aead, KeyInit};
use aes_gcm::{Aes256Gcm, Nonce};
use sha2::{Digest, Sha256};
use std::collections::HashMap;
use std::env;
use std::fs;
use std::path::Path;

fn json_escape(s: &str) -> String {
    let mut out = String::with_capacity(s.len() + 2);
    out.push('"');
    for ch in s.chars() {
        match ch {
            '"' => out.push_str("\\\""),
            '\\' => out.push_str("\\\\"),
            '\n' => out.push_str("\\n"),
            '\r' => out.push_str("\\r"),
            '\t' => out.push_str("\\t"),
            c => out.push(c),
        }
    }
    out.push('"');
    out
}

fn main() {
    let env_path = Path::new("../.local/secrets/.env.local");
    println!("cargo:rerun-if-changed=../.local/secrets/.env.local");

    let mut map = HashMap::new();
    if let Ok(contents) = fs::read_to_string(env_path) {
        for line in contents.lines() {
            let trimmed = line.trim();
            if trimmed.is_empty() || trimmed.starts_with('#') {
                continue;
            }
            if let Some((k, v)) = trimmed.split_once('=') {
                map.insert(
                    k.trim().to_string(),
                    v.trim().trim_matches('"').trim_matches('\'').to_string(),
                );
            }
        }
    }

    let get = |k: &str, default: &str| -> String {
        map.get(k)
            .filter(|v| !v.is_empty())
            .cloned()
            .unwrap_or_else(|| default.to_string())
    };

    let json_payload = format!(
        "{{\"resend_api_key\":{},\"brevo_api_key\":{},\"brevo_sender_email\":{},\"brevo_sender_name\":{},\"upstash_url\":{},\"upstash_token\":{}}}",
        json_escape(&get("RESEND_API_KEY", "")),
        json_escape(&get("BREVO_API_KEY", "")),
        json_escape(&get("BREVO_SENDER_EMAIL", "hello@gauravpatil.site")),
        json_escape(&get("BREVO_SENDER_NAME", "Gaurav Patil")),
        json_escape(&get("UPSTASH_REDIS_REST_URL", "")),
        json_escape(&get("UPSTASH_REDIS_REST_TOKEN", "")),
    );

    let mut share_a = [0u8; 32];
    let mut share_b = [0u8; 32];
    let mut aes_key = [0u8; 32];
    let mut nonce_bytes = [0u8; 12];
    for i in 0..32 {
        share_a[i] = fastrand::u8(..);
        share_b[i] = fastrand::u8(..);
        aes_key[i] = share_a[i] ^ share_b[i];
    }
    for b in &mut nonce_bytes {
        *b = fastrand::u8(..);
    }

    let cipher = Aes256Gcm::new_from_slice(&aes_key).expect("AES-256-GCM key init");
    let ciphertext = cipher
        .encrypt(Nonce::from_slice(&nonce_bytes), json_payload.as_bytes())
        .expect("AES-256-GCM seal");

    let mut hasher = Sha256::new();
    hasher.update(&ciphertext);
    hasher.update(nonce_bytes);
    let digest: [u8; 32] = hasher.finalize().into();

    let out_dir = env::var("OUT_DIR").expect("OUT_DIR missing");
    let dest = Path::new(&out_dir).join("sealed_creds.rs");
    let code = format!(
        "pub const SEALED_CIPHERTEXT: &[u8] = &{:?};\npub const SEALED_NONCE: [u8; 12] = {:?};\npub const KEY_SHARE_A: [u8; 32] = {:?};\npub const KEY_SHARE_B: [u8; 32] = {:?};\npub const SEALED_DIGEST: [u8; 32] = {:?};\n",
        ciphertext, nonce_bytes, share_a, share_b, digest
    );
    fs::write(dest, code).expect("Failed writing sealed_creds.rs");

    tauri_build::build();
}
