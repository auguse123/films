// Sauvegarde quotidienne des données personnelles : data/backups/AAAA-MM-JJ/.
// Une copie par jour, les 14 dernières gardées. Les caches (index des titres, replay) ne sont pas copiés :
// ils se reconstruisent seuls. Un fichier illisible n'est jamais copié (la sauvegarde de la veille reste la bonne).
import { copyFile, mkdir, readdir, readFile, rm, stat } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import path from 'node:path';

export const USER_FILES = ['library.json', 'lists.json', 'settings.json', 'signals.json', 'people.json', 'watchlog.json', 'alerts.json', 'alerts-state.json'];
const DAY = /^\d{4}-\d{2}-\d{2}$/;
const localDay = (t) => new Date(t - new Date(t).getTimezoneOffset() * 60000).toISOString().slice(0, 10);

export function createBackup({ dataDir, keep = 14 }) {
  const root = path.join(dataDir, 'backups');

  async function valid(file) {
    try {
      JSON.parse(await readFile(file, 'utf8'));
      return true;
    } catch {
      return false;
    }
  }

  const days = async () => (existsSync(root) ? (await readdir(root)).filter((d) => DAY.test(d)).sort() : []);

  // Copie du jour si elle n'existe pas encore. Renvoie { day, files, created }.
  async function run(now = Date.now()) {
    const day = localDay(now);
    const dir = path.join(root, day);
    if (existsSync(dir)) return { day, files: (await readdir(dir)).length, created: false };
    const ok = [];
    for (const name of USER_FILES) {
      const src = path.join(dataDir, name);
      if (existsSync(src) && await valid(src)) ok.push(name);
    }
    if (!ok.length) return { day, files: 0, created: false };
    await mkdir(dir, { recursive: true });
    for (const name of ok) await copyFile(path.join(dataDir, name), path.join(dir, name));
    for (const old of (await days()).slice(0, -keep)) await rm(path.join(root, old), { recursive: true, force: true });
    return { day, files: ok.length, created: true };
  }

  async function status() {
    const list = await days();
    const last = list.at(-1) || null;
    return { count: list.length, last, at: last ? (await stat(path.join(root, last))).mtimeMs : null, dir: root };
  }

  // Tout dans un seul objet, pour le bouton « Exporter mes données ».
  async function exportAll(now = Date.now()) {
    const files = {};
    for (const name of USER_FILES) {
      const src = path.join(dataDir, name);
      if (!existsSync(src)) continue;
      try {
        files[name] = JSON.parse(await readFile(src, 'utf8'));
      } catch { /* illisible : absent de l'export */ }
    }
    return { app: 'films', exportedAt: new Date(now).toISOString(), files };
  }

  return { run, status, exportAll };
}
