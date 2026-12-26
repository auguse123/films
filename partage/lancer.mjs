// Lanceur de la version à partager : démarre Films, puis ouvre le navigateur.
// Les données vivent hors du dossier de l'appli : une mise à jour (nouveau dossier) ne perd rien.
import { spawn } from 'node:child_process';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';

const HOME = os.homedir();
const dataDir = process.platform === 'darwin' ? path.join(HOME, 'Library', 'Application Support', 'Films')
  : process.platform === 'win32' ? path.join(process.env.APPDATA || path.join(HOME, 'AppData', 'Roaming'), 'Films')
    : path.join(process.env.XDG_DATA_HOME || path.join(HOME, '.local', 'share'), 'films');

const isFilms = (port) => fetch(`http://127.0.0.1:${port}/api/status`, { signal: AbortSignal.timeout(3000) })
  .then((r) => r.json()).then((s) => typeof s.hasToken === 'boolean').catch(() => false);
const isFree = (port) => new Promise((done) => {
  const s = net.createServer().once('error', () => done(false)).once('listening', () => s.close(() => done(true)));
  s.listen(port, '127.0.0.1');
});

function openBrowser(url) {
  if (process.env.FILMS_NO_OPEN) return;
  const [cmd, args] = process.platform === 'darwin' ? ['open', [url]]
    : process.platform === 'win32' ? ['cmd', ['/c', 'start', '', url]] : ['xdg-open', [url]];
  spawn(cmd, args, { stdio: 'ignore', detached: true }).on('error', () => console.log(`Ouvre cette adresse : ${url}`)).unref();
}

const first = Number(process.env.PORT) || 4321;
let port = 0;
for (let p = first; p < first + 10 && !port; p++) {
  if (await isFree(p)) port = p;
  else if (await isFilms(p)) {
    console.log('Films tourne déjà : je l’ouvre.');
    openBrowser(`http://localhost:${p}`);
    process.exit(0);
  }
}
if (!port) {
  console.log(`Aucun port libre entre ${first} et ${first + 9}. Ferme d’autres programmes, puis relance Films.`);
  process.exit(1);
}

process.env.PORT = String(port);
process.env.DATA_DIR ||= dataDir;
await import('./server.js');
for (let i = 0; i < 50 && !(await isFilms(port)); i++) await new Promise((r) => setTimeout(r, 200));
console.log('\nLaisse cette fenêtre ouverte tant que tu utilises Films. La fermer arrête l’appli.');
if (port !== 4321) console.log(`Extension Chrome : indique le port ${port} dans sa fenêtre.`);
openBrowser(`http://localhost:${port}`);
