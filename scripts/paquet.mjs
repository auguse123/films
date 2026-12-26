// Fabrique dist/Films.zip, la version à envoyer à un ami : npm run paquet
// Liste blanche de fichiers : ni .env, ni data/, ni tests. Le contenu est ensuite relu, et le script s'arrête s'il
// trouve une clé ou un chemin personnel.
import { execFileSync } from 'node:child_process';
import { chmod, cp, mkdir, mkdtemp, readdir, readFile, rm, stat, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const work = await mkdtemp(path.join(os.tmpdir(), 'films-paquet-'));
const out = path.join(work, 'Films');
const clean = (src) => !path.basename(src).startsWith('.');

try {
  await mkdir(path.join(out, 'app'), { recursive: true });
  // app.js à la racine est une ancienne copie non servie : seul public/app.js compte.
  const modules = (await readdir(ROOT)).filter((f) => f.endsWith('.js') && f !== 'app.js');
  for (const f of [...modules, 'package.json']) await cp(path.join(ROOT, f), path.join(out, 'app', f));
  await cp(path.join(ROOT, 'public'), path.join(out, 'app', 'public'), { recursive: true, filter: clean });
  await cp(path.join(ROOT, 'extension'), path.join(out, 'extension'), { recursive: true, filter: clean });
  await cp(path.join(ROOT, 'partage', 'lancer.mjs'), path.join(out, 'app', 'lancer.mjs'));
  await cp(path.join(ROOT, 'partage', 'Films.command'), path.join(out, 'Films.command'));
  await chmod(path.join(out, 'Films.command'), 0o755);
  // Windows : fins de ligne CRLF, sinon l'invite de commandes et le Bloc-notes lisent mal.
  for (const f of ['Films.bat', 'LISEZ-MOI.txt']) {
    await writeFile(path.join(out, f), (await readFile(path.join(ROOT, 'partage', f), 'utf8')).replace(/\r?\n/g, '\r\n'));
  }

  // Dernier contrôle : aucune valeur de .env, aucune clé, aucun chemin de cet ordinateur.
  const env = await readFile(path.join(ROOT, '.env'), 'utf8').catch(() => '');
  const secrets = [...env.matchAll(/^\s*\w*(?:TOKEN|KEY|SECRET)\w*\s*=\s*["']?([^\s"'#]{8,})/gm)].map((m) => m[1]);
  const forbidden = [...secrets, os.homedir(), os.userInfo().username].filter((s) => s.length > 3);
  const files = (await readdir(out, { recursive: true, withFileTypes: true })).filter((f) => f.isFile());
  for (const f of files) {
    const file = path.join(f.parentPath, f.name);
    const text = await readFile(file, 'latin1');
    if (f.name.startsWith('.env') || f.name.endsWith('-key.json') || /eyJ[\w-]{20,}\.[\w-]{20,}\.[\w-]{20,}/.test(text) || forbidden.some((s) => text.includes(s))) {
      throw new Error(`Donnée personnelle dans ${path.relative(out, file)} : paquet annulé.`);
    }
  }

  const zip = path.join(ROOT, 'dist', 'Films.zip');
  await mkdir(path.dirname(zip), { recursive: true });
  await rm(zip, { force: true });
  execFileSync('zip', ['-rqX', zip, 'Films'], { cwd: work });
  console.log(`dist/Films.zip : ${files.length} fichiers, ${Math.round((await stat(zip)).size / 1024)} Ko. Contrôle : ni clé, ni données personnelles.`);
} catch (err) {
  console.error(err.message);
  process.exitCode = 1;
} finally {
  await rm(work, { recursive: true, force: true });
}
