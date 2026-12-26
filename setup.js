// Premier lancement : la clé TMDB collée dans l'appli est vérifiée puis gardée sur cet ordinateur.
// Celle de .env (TMDB_TOKEN) reste prioritaire. La clé n'est jamais renvoyée par l'API, ni exportée, ni sauvegardée ailleurs.
import { chmod, mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import path from 'node:path';

const FILE = 'tmdb-key.json';

// Clé d'API v3 (32 caractères hexadécimaux) ou jeton de lecture v4 (JWT). Le collage embarque souvent espaces et retours à la ligne.
export function cleanKey(raw) {
  const key = String(raw ?? '').replace(/^\s*Bearer\s+/i, '').replace(/\s+/g, '');
  return /^[0-9a-f]{32}$/i.test(key) || /^eyJ[\w-]+\.[\w-]+\.[\w-]+$/.test(key) ? key : null;
}

export async function loadKey(dataDir) {
  try {
    return cleanKey(JSON.parse(await readFile(path.join(dataDir, FILE), 'utf8')).key) || '';
  } catch {
    return '';
  }
}

export async function saveKey(dataDir, key) {
  await mkdir(dataDir, { recursive: true });
  const file = path.join(dataDir, FILE);
  const tmp = `${file}.${process.pid}.tmp`;
  await writeFile(tmp, JSON.stringify({ key }), { mode: 0o600 });
  await rename(tmp, file);
  await chmod(file, 0o600).catch(() => {}); // sans effet sous Windows
}

// 'ok', 'refused' (TMDB ne reconnaît pas la clé) ou 'offline'.
export async function checkKey(key, base, fetchFn = fetch) {
  const url = new URL('configuration', base);
  const headers = { accept: 'application/json' };
  if (key.length > 40) headers.authorization = `Bearer ${key}`;
  else url.searchParams.set('api_key', key);
  try {
    const r = await fetchFn(url, { headers, signal: AbortSignal.timeout(10_000) });
    return r.ok ? 'ok' : r.status === 401 || r.status === 403 ? 'refused' : 'offline';
  } catch {
    return 'offline';
  }
}

// Seul l'ordinateur qui fait tourner l'appli peut poser la clé : connexion locale, adresse locale, page de l'appli elle-même.
export function isLocal(req) {
  const ip = req.socket?.remoteAddress || '';
  const host = String(req.headers.host || '').replace(/:\d+$/, '');
  return ['127.0.0.1', '::1', '::ffff:127.0.0.1'].includes(ip) && ['localhost', '127.0.0.1', '[::1]'].includes(host)
    && (!req.headers.origin || req.headers.origin === `http://${req.headers.host}`);
}
