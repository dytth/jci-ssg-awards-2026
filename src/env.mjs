import fs from 'node:fs';
import path from 'node:path';

/**
 * Load key=value pairs from a .env file without overriding existing process.env vars.
 */
export function loadEnv(envPath) {
  if (!fs.existsSync(envPath)) return;
  const content = fs.readFileSync(envPath, 'utf8');
  for (const rawLine of content.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || line.startsWith('#')) continue;
    const eq = line.indexOf('=');
    if (eq === -1) continue;
    const key = line.slice(0, eq).trim();
    let val = line.slice(eq + 1).trim();
    if ((val.startsWith('"') && val.endsWith('"')) || (val.startsWith("'") && val.endsWith("'"))) {
      val = val.slice(1, -1);
    }
    if (!(key in process.env)) {
      process.env[key] = val;
    }
  }
}

export function getConfig(rootDir) {
  loadEnv(path.join(rootDir, '.env'));
  return {
    port: Number(process.env.PORT || 3001),
    adminPassword: process.env.ADMIN_PASSWORD || '',
    secureCookies: String(process.env.COOKIE_SECURE || process.env.NODE_ENV === 'production').toLowerCase() === 'true'
  };
}
