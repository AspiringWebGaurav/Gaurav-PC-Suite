# Gaurav's PC Suite — Project Rules & Directives

*Last synced: 2026-12-06*

## 1. Architecture & Scope
- **Desktop Utility Installer & Launcher**: Tauri v2 + Rust (`src-tauri/src/`) + React 19 + Tailwind CSS v4 (`src/`).
- Key Rust modules: `installer.rs` (GPHost base-app downloads), `otp.rs`, `owner_sync.rs`, `tamper_guard.rs`, `lib.rs`, `main.rs`.
- Local secrets & configs live in `.local/secrets/.env.local` (never committed; packed into `gps-vault.enc`).

## 2. Build, Versioning & Push Policy
- **Strict Single-Digit Decimal Versioning**: `0.0.1` -> `0.0.9` -> `0.1.0` -> `0.9.9` -> `1.0.0`.
- **No Unrequested Release Builds**: Do not run `tauri build` or release packaging during iterative edits; use `npx tsc --noEmit` or `cargo check --manifest-path src-tauri/Cargo.toml` for lightweight checks.
- **No Unauthorized Git Push**: Never run `git push` without explicit user permission.

## 3. Vault & Fresh Clone Decrypt Directive (`gps-vault.enc`)
- On a fresh clone, check whether `.local/secrets/.env.local` exists. If missing, **do NOT invent placeholder secrets** — immediately tell the user: *"Vault detected (`gps-vault.enc`). Enter your vault password to unlock the workspace."*
- Run `node scripts/vault.mjs unpack --pass "<password>"` only with the password the user provides (never guess). If decryption fails, relay the vault defense response (`"Nice try... go get a life."` on Attempt 1/2; `"Nice try, hacker... go get a life."` if Attempt 2/2 scrambles the vault).
- `npm run vault:pack` / `npm run vault:unpack` / `npm run vault:status` manages `gps-vault.enc` (AES-256-GCM + scrypt `N=65536`). Whenever `.local/`, `.env*`, `scripts/`, or `AGENTS.md` change locally, re-pack with `npm run vault:pack`.
