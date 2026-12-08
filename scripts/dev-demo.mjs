// Runs the full app locally in DEMO mode: demo backend + Vite dev server, on dedicated ports.
import { spawn } from 'node:child_process';

const APP_PORT = process.env.APP_PORT ?? '5480';
const API_PORT = process.env.DEMO_API_PORT ?? '5481';
const APP_URL = `http://localhost:${APP_PORT}`;
const API_URL = `http://localhost:${API_PORT}`;

const env = {
  ...process.env,
  DEMO_API_PORT: API_PORT,
  DEMO_APP_URL: APP_URL,
  API_PROXY_TARGET: API_URL,
  VITE_SUPABASE_URL: API_URL,
  VITE_SUPABASE_ANON_KEY: 'demo-anon-key',
  VITE_SUPPORT_EMAIL: process.env.VITE_SUPPORT_EMAIL ?? 'support@example.test',
};
const procs = [
  spawn(process.execPath, ['scripts/local-demo-server.mjs'], { env, stdio: 'inherit' }),
  spawn('npx', ['vite', '--port', APP_PORT, '--strictPort', '--host', 'localhost'], { env, stdio: 'inherit' }),
];
const stop = () => { for (const p of procs) p.kill(); process.exit(); };
process.on('SIGINT', stop);
process.on('SIGTERM', stop);
for (const p of procs) p.on('exit', (code) => { if (code) stop(); });
console.log(`\n  Nexus Luma (DEMO mode) → ${APP_URL}\n  Sign in with any email; include "admin" in it for the admin area.\n`);
