#!/usr/bin/env node
import { spawn } from 'node:child_process';
import path from 'node:path';
import process from 'node:process';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const rootDir = path.resolve(__dirname, '..');

console.log('\n===============================================================');
console.log("  Gaurav's PC Suite — Local Dev Supervisor (Auth & Hub)");
console.log('===============================================================');
console.log('  Frontend : http://127.0.0.1:1421 (Vite + React 19)');
console.log('  Backend  : Tauri v2 + Rust (Live Auth / OTP Logs Active)');
console.log('===============================================================\n');

const tauriBin = path.join(rootDir, 'node_modules', '@tauri-apps', 'cli', 'tauri.js');
const child = spawn(process.execPath, [tauriBin, 'dev'], {
  cwd: rootDir,
  stdio: 'inherit',
  shell: false,
  env: { ...process.env, NODE_NO_WARNINGS: '1' },
});

const cleanup = () => {
  try {
    child.kill('SIGTERM');
  } catch {}
};

process.on('SIGINT', () => {
  cleanup();
  process.exit(0);
});
process.on('SIGTERM', () => {
  cleanup();
  process.exit(0);
});

child.on('exit', (code) => process.exit(code ?? 0));
