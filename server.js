// Serveur local zéro dépendance : sert l'interface + proxy vers l'API TMDB + stockage local (réglages, bibliothèque)
// + recherche en langage naturel, autocomplétion, notes, séances, alertes, listes partagées, soirées, pages SEO.
import http from 'node:http';
import { readFile, writeFile, mkdir, stat, rename } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { networkInterfaces } from 'node:os';
import zlib from 'node:zlib';
import { cleanKey, loadKey, saveKey, checkKey, isLocal } from './setup.js';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createReplay } from './replay.js';
import { findArchive } from './archive.js';
import { findTitle, newTitles, leavingTitles, charts } from './justwatch.js';
import { createAsk, llmEngine } from './nlsearch.js';
import { createSuggest } from './suggest.js';
import { createAllocine } from './allocine.js';
import { createAlerts } from './alerts.js';
import { createBackup } from './backup.js';
import { createParty } from './party.js';
import { createAwards } from './awards.js';
import { createBehind } from './behind.js';
import { createMusic } from './music.js';
import { createRecap } from './recap.js';
import { createTv } from './tv.js';
import { createWatchlog } from './watchlog.js';
import { parseTitlePath, titlePath, renderTitlePage, renderListPage, renderSitemap } from './seo.js';

// Vidéos YouTube (bandes-annonces TMDB) : 1re encore en ligne et intégrable (oEmbed : 404 supprimée, 401 intégration interdite).
const ytCache = new Map();
const ytOk = (key) => {
  if (!ytCache.has(key)) {
    const u = `https://www.youtube.com/oembed?format=json&url=${encodeURIComponent(`https://www.youtube.com/watch?v=${key}`)}`;
    ytCache.set(key, fetch(u, { signal: AbortSignal.timeout(5000) }).then((r) => r.ok).catch(() => { ytCache.delete(key); return false; }));
  }
  return ytCache.get(key);
};
const firstPlayable = async (keys) => {
  const ok = await Promise.all(keys.map(ytOk));
  return keys[ok.indexOf(true)] || null;
};

const ROOT = path.dirname(fileURLToPath(import.meta.url));
const PUBLIC_DIR = path.join(ROOT, 'public');
const DATA_DIR = process.env.DATA_DIR || path.join(ROOT, 'data');
const PORT = Number(process.env.PORT) || 4321;
// 127.0.0.1 par défaut ; HOST=0.0.0.0 pour ouvrir aux autres appareils du réseau local (soirées, listes partagées).
const HOST = process.env.HOST || '127.0.0.1';
let TOKEN = (process.env.TMDB_TOKEN || '').trim() || await loadKey(DATA_DIR);
const REGION = process.env.REGION || 'FR';
const LANGUAGE = process.env.LANGUAGE || 'fr-FR';
const LANG = LANGUAGE.split('-')[0];

const TMDB_BASE = process.env.TMDB_BASE || 'https://api.themoviedb.org/3/';
const ALLOWED_PREFIXES = ['search/', 'discover/', 'movie/', 'tv/', 'genre/', 'watch/', 'person/', 'configuration', 'find/', 'trending/', 'collection/'];
const CACHE_TTL_MS = 6 * 60 * 60 * 1000;
const CACHE_MAX = 20_000;
const cache = new Map();

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.webmanifest': 'application/manifest+json',
  '.png': 'image/png',
  '.ico': 'image/x-icon',
  '.json': 'application/json; charset=utf-8',
};

// --- TMDB proxy ---------------------------------------------------------------

// Réponses gardées 6 h (en mémoire). { cache: false } pour les gros parcours ponctuels (index de recherche).
// Requêtes identiques simultanées : un seul appel réseau.
const inflight = new Map();
async function tmdb(apiPath, params, { cache: useCache = true } = {}) {
  const url = new URL(apiPath, TMDB_BASE);
  for (const [k, v] of params) url.searchParams.set(k, v);
  if (!url.searchParams.has('language')) url.searchParams.set('language', LANGUAGE);
  if (!url.searchParams.has('watch_region')) url.searchParams.set('watch_region', REGION);

  const headers = { accept: 'application/json' };
  // Accepte soit le "jeton d'accès en lecture" (v4, long JWT), soit la "clé d'API" (v3, 32 caractères).
  if (TOKEN.length > 40) headers.authorization = `Bearer ${TOKEN}`;
  else url.searchParams.set('api_key', TOKEN);

  const key = url.toString();
  const hit = cache.get(key);
  if (hit && hit.expires > Date.now()) return hit;
  if (inflight.has(key)) return inflight.get(key);

  const p = (async () => {
    const res = await fetch(url, { headers, signal: AbortSignal.timeout(15_000) });
    const body = await res.text();
    const entry = { status: res.status, body, expires: Date.now() + CACHE_TTL_MS };
    if (res.ok && useCache) {
      if (cache.size >= CACHE_MAX) cache.delete(cache.keys().next().value);
      cache.set(key, entry);
    }
    return entry;
  })().finally(() => inflight.delete(key));
  inflight.set(key, p);
  return p;
}

const tmdbJson = async (p, params = {}) => {
  const r = await tmdb(p, new URLSearchParams(params));
  return r.status === 200 ? JSON.parse(r.body) : null;
};

// --- Stockage JSON local -------------------------------------------------------

async function readJson(name, fallback) {
  const file = path.join(DATA_DIR, name);
  if (!existsSync(file)) return fallback;
  try {
    return JSON.parse(await readFile(file, 'utf8'));
  } catch {
    return fallback;
  }
}

// Écriture atomique : fichier temporaire puis renommage. Une coupure en pleine écriture ne laisse jamais un JSON tronqué.
let writeSeq = 0;
async function writeJson(name, value) {
  await mkdir(DATA_DIR, { recursive: true });
  const file = path.join(DATA_DIR, name);
  const tmp = `${file}.${process.pid}.${writeSeq += 1}.tmp`;
  await writeFile(tmp, JSON.stringify(value, null, 2));
  await rename(tmp, file);
}

async function readBody(req) {
  const chunks = [];
  let size = 0;
  for await (const chunk of req) {
    size += chunk.length;
    if (size > 5_000_000) throw Object.assign(new Error('Requête trop volumineuse'), { status: 413 });
    chunks.push(chunk);
  }
  return JSON.parse(Buffer.concat(chunks).toString('utf8') || 'null');
}

// --- HTTP ----------------------------------------------------------------------

// Compression brotli / gzip des réponses texte de plus de 1 Ko.
const COMPRESSIBLE = /^(text\/|application\/(json|javascript|xml)|image\/svg)/;
function compress(req, body, type) {
  const enc = req.headers['accept-encoding'] || '';
  if (body.length < 1024 || !COMPRESSIBLE.test(type)) return { body };
  if (/\bbr\b/.test(enc)) return { body: zlib.brotliCompressSync(body, { params: { [zlib.constants.BROTLI_PARAM_QUALITY]: 4 } }), encoding: 'br' };
  if (/\bgzip\b/.test(enc)) return { body: zlib.gzipSync(body, { level: 5 }), encoding: 'gzip' };
  return { body };
}

function send(res, status, body, type = 'application/json; charset=utf-8', headers = {}) {
  const raw = typeof body === 'string' || Buffer.isBuffer(body) ? Buffer.from(body) : Buffer.from(JSON.stringify(body));
  const out = compress(res.req, raw, type);
  res.writeHead(status, {
    'content-type': type,
    'cache-control': 'no-store',
    ...(out.encoding ? { 'content-encoding': out.encoding, vary: 'accept-encoding' } : {}),
    ...headers,
  });
  res.end(out.body);
}

// Fichiers de l'interface : revalidés à chaque chargement (ETag), compressés une fois par version du fichier.
const staticCache = new Map();
async function sendStatic(req, res, file) {
  const info = await stat(file);
  const type = MIME[path.extname(file)] || 'application/octet-stream';
  let entry = staticCache.get(file);
  if (!entry || entry.mtime !== info.mtimeMs) {
    const raw = await readFile(file);
    entry = { mtime: info.mtimeMs, raw, etag: `"${createHash('sha1').update(raw).digest('base64url').slice(0, 16)}"`, variants: {} };
    staticCache.set(file, entry);
  }
  const headers = { 'content-type': type, 'cache-control': 'no-cache', etag: entry.etag, vary: 'accept-encoding' };
  if (req.headers['if-none-match'] === entry.etag) {
    res.writeHead(304, headers);
    return res.end();
  }
  const enc = req.headers['accept-encoding'] || '';
  const want = entry.raw.length >= 1024 && COMPRESSIBLE.test(type) ? (/\bbr\b/.test(enc) ? 'br' : /\bgzip\b/.test(enc) ? 'gzip' : null) : null;
  if (want && !entry.variants[want]) {
    entry.variants[want] = want === 'br'
      ? zlib.brotliCompressSync(entry.raw, { params: { [zlib.constants.BROTLI_PARAM_QUALITY]: 11 } })
      : zlib.gzipSync(entry.raw, { level: 9 });
  }
  res.writeHead(200, { ...headers, ...(want ? { 'content-encoding': want } : {}) });
  res.end(want ? entry.variants[want] : entry.raw);
}

const replay = createReplay({ tmdb, dataDir: DATA_DIR });
const asker = createAsk({ tmdb });
const suggester = createSuggest({ tmdb, dataDir: DATA_DIR });
const allocine = createAllocine();
const awards = createAwards();
const behind = createBehind();
const music = createMusic();
const recaps = createRecap({ tmdb });
const tv = createTv({ tmdb, readJson, writeJson, region: REGION });
const alerts = createAlerts({ tmdb, findTitle, newTitles, leavingTitles, readJson, writeJson, tv, region: REGION, language: LANG });
const backup = createBackup({ dataDir: DATA_DIR });
const party = createParty({ tmdb, readJson, writeJson, region: REGION });
const watchlog = createWatchlog({ tmdbJson, readJson, writeJson, language: LANGUAGE });

const STORES = {
  '/api/settings': ['settings.json', {}],
  '/api/library': ['library.json', {}],
  '/api/lists': ['lists.json', {}],
  '/api/signals': ['signals.json', {}], // signaux implicites (fiches ouvertes, bandes-annonces, « Pas pour moi »…)
  '/api/people': ['people.json', {}], // profils (goûts d'autres personnes) : { [id]: { id, name, color, library } }
};

// « État des sources » : chaque source externe testée pour de vrai (5 min de cache). Une source cassée
// ne doit pas rendre l'appli muette : on dit laquelle, et ce que ça change.
let healthCache = null;
async function health() {
  if (healthCache && Date.now() - healthCache.at < 5 * 60_000) return healthCache.sources;
  const probe = async (id, label, effect, fn) => {
    const started = Date.now();
    try {
      const detail = await Promise.race([fn(), new Promise((_, no) => setTimeout(() => no(new Error('pas de réponse en 12 s')), 12_000).unref())]);
      return { id, label, ok: true, detail: detail || '', ms: Date.now() - started };
    } catch (err) {
      return { id, label, ok: false, detail: String(err.message || err).slice(0, 140), effect, ms: Date.now() - started };
    }
  };
  const day = (t) => new Date(t).toLocaleDateString('fr-FR', { day: 'numeric', month: 'long' });
  const sources = await Promise.all([
    probe('tmdb', 'TMDB', 'Plus de fiches, de recherche ni de disponibilités.', async () => {
      if (!TOKEN) throw new Error('clé TMDB absente');
      const r = await tmdb('movie/27205', new URLSearchParams(), { cache: false });
      if (r.status !== 200) throw new Error(`réponse ${r.status}`);
      return 'Fiches, recherche, disponibilités';
    }),
    probe('justwatch', 'JustWatch', 'Liens directs vers les plateformes, prix et départs indisponibles.', async () => {
      const r = await findTitle({ media: 'movie', id: 27205, title: 'Inception', original: 'Inception' });
      if (!r.links?.length && !r.prices?.length) throw new Error('aucune offre renvoyée pour un titre témoin');
      return 'Liens directs, prix, départs';
    }),
    probe('allocine', 'Allociné', 'Séances de cinéma et notes presse indisponibles.', async () => {
      const c = await allocine.cities('Paris');
      if (!c?.length) throw new Error('aucune ville renvoyée');
      return 'Séances, notes presse';
    }),
    probe('replay', 'Replay (france.tv, Arte…)', 'Les films en replay gratuit ne sont plus à jour.', async () => {
      const c = await replay.get();
      const n = (c?.items || []).length;
      if (!n) throw new Error('catalogue vide');
      if (Date.now() - c.updatedAt > 3 * 864e5) throw new Error(`catalogue figé depuis le ${day(c.updatedAt)}`);
      return `${n} titres, relevé du ${day(c.updatedAt)}`;
    }),
    probe('tv', 'Programme télé', 'Les films à la télé ne sont plus annoncés.', async () => {
      const g = await tv.list({ providers: [] });
      if (!g?.total) throw new Error('grille vide');
      return `${g.total} films, grille du ${day(g.updated)}`;
    }),
    probe('extension', 'Extension Chrome', 'Les lectures ne sont plus suivies. Vérifie que l\'extension est active.', async () => {
      const last = (await watchlog.list())[0];
      if (!last) return 'Aucune lecture reçue pour l\'instant';
      return `Dernière lecture reçue le ${day(last.updatedAt)}`;
    }),
    probe('backup', 'Sauvegarde', 'Aucune copie de tes données.', async () => {
      const b = await backup.status();
      if (!b.last) throw new Error('aucune sauvegarde');
      return `${b.count} ${b.count > 1 ? 'copies' : 'copie'}, dernière le ${day(b.at)}`;
    }),
  ]);
  healthCache = { at: Date.now(), sources };
  return sources;
}

const chartCache = new Map();
const query = (url) => Object.fromEntries(url.searchParams);
const titleQuery = (q) => ({ media: q.media === 'tv' ? 'tv' : 'movie', id: Number(q.id), title: q.title, original: q.original || '', year: q.year || '' });
const originOf = (req) => `http://${req.headers.host}`;

// Disponibilités en abonnement / gratuit de plusieurs titres d'un coup : { 'movie:27205': [8, 381], … }.
async function providersBatch(items) {
  const out = {};
  const list = items.slice(0, 200);
  for (let i = 0; i < list.length; i += 10) {
    await Promise.all(list.slice(i, i + 10).map(async ({ media, id }) => {
      const m = media === 'tv' ? 'tv' : 'movie';
      const wp = (await tmdbJson(`${m}/${Number(id)}/watch/providers`).catch(() => null))?.results?.[REGION] || {};
      out[`${m}:${id}`] = [...new Set(['flatrate', 'free', 'ads'].flatMap((k) => (wp[k] || []).map((p) => p.provider_id)))];
    }));
  }
  return out;
}

async function handleApi(req, res, url) {
  const p = url.pathname;

  // Premier lancement : clé TMDB collée dans l'appli. Une clé déjà en place ne se remplace pas par ici.
  if (p === '/api/setup') {
    if (req.method !== 'POST') return send(res, 405, { error: 'Méthode non autorisée' });
    if (!isLocal(req)) return send(res, 403, { error: "La clé se colle depuis l'ordinateur qui fait tourner Films." });
    if (TOKEN) return send(res, 409, { error: 'Une clé est déjà en place.' });
    const key = cleanKey((await readBody(req))?.key);
    if (!key) return send(res, 400, { error: "Ce texte ne ressemble pas à une clé TMDB. Copie-la en entier depuis la page « API »." });
    const state = await checkKey(key, TMDB_BASE);
    if (state === 'refused') return send(res, 400, { error: 'TMDB refuse cette clé. Vérifie que tu as tout copié.' });
    if (state === 'offline') return send(res, 502, { error: 'TMDB ne répond pas. Vérifie ta connexion, puis réessaie.' });
    await saveKey(DATA_DIR, key);
    TOKEN = key;
    startJobs();
    return send(res, 200, { ok: true });
  }

  if (p === '/api/status') {
    return send(res, 200, { hasToken: Boolean(TOKEN), region: REGION, language: LANGUAGE, llm: await llmEngine().catch(() => ({ engine: null })), index: suggester.size(), lan: HOST !== '127.0.0.1' });
  }

  if (p.startsWith('/api/tmdb/')) {
    const apiPath = p.slice('/api/tmdb/'.length);
    if (!ALLOWED_PREFIXES.some((x) => apiPath.startsWith(x))) return send(res, 400, { error: 'Chemin non autorisé' });
    const { status, body } = await tmdb(apiPath, url.searchParams);
    return send(res, status, body);
  }

  if (p === '/api/replay') return send(res, 200, await replay.get());

  if (p === '/api/trailer') {
    const keys = (url.searchParams.get('keys') || '').split(',').filter((k) => /^[\w-]{6,20}$/.test(k)).slice(0, 8);
    return send(res, 200, { key: await firstPlayable(keys) });
  }

  if (p === '/api/archive') return send(res, 200, { item: await findArchive(query(url)).catch(() => null) });

  // JustWatch : liens directs, prix location / achat, dates de retrait, notes IMDb / Rotten Tomatoes.
  if (p === '/api/links') {
    const data = await findTitle({ ...titleQuery(query(url)), country: REGION, language: LANG }).catch(() => ({ links: [], prices: [], leaving: [], scores: null }));
    return send(res, 200, data);
  }

  // Recherche en langage naturel (règles, puis LLM gratuit si disponible : Ollama local, Groq ou Gemini).
  if (p === '/api/ask') {
    const q = url.searchParams.get('q') || '';
    if (!q.trim()) return send(res, 400, { error: 'q requis' });
    return send(res, 200, await asker.ask(q, { fast: url.searchParams.has('fast') }));
  }

  if (p === '/api/suggest') return send(res, 200, await suggester.suggest(url.searchParams.get('q') || '', Number(url.searchParams.get('limit')) || 8));

  // Notes : IMDb et Rotten Tomatoes (JustWatch), Allociné presse et spectateurs.
  if (p === '/api/ratings') {
    const q = titleQuery(query(url));
    const [jw, allo] = await Promise.all([
      findTitle({ ...q, country: REGION, language: LANG }).catch(() => null),
      allocine.ratings(q).catch(() => null),
    ]);
    return send(res, 200, { imdb: jw?.scores?.imdb || null, rt: jw?.scores?.rt || null, imdbId: jw?.imdbId || null, allocine: allo });
  }

  // Palmarès (Wikidata) : grands festivals et cérémonies regroupés.
  if (p === '/api/awards') {
    const q = titleQuery(query(url));
    if (!q.id) return send(res, 400, { error: 'id requis' });
    return send(res, 200, await awards.get(q.media, q.id).catch(() => ({ families: [], others: 0 })));
  }

  // Coulisses (Wikipédia FR) et bande originale (Deezer) d'un titre.
  if (p === '/api/behind') {
    const q = titleQuery(query(url));
    if (!q.id) return send(res, 400, { error: 'id requis' });
    return send(res, 200, await behind.get(q.media, q.id).catch(() => ({ url: null, sections: [] })));
  }
  // « Précédemment dans… » : rappel d'une série jusqu'au dernier épisode vu.
  if (p === '/api/recap') {
    const [id, s, e] = ['id', 's', 'e'].map((k) => Number(url.searchParams.get(k)));
    if (![id, s, e].every((n) => Number.isInteger(n) && n > 0)) return send(res, 400, { error: 'id, s et e requis' });
    return send(res, 200, await recaps.recap(id, s, e).catch((err) => ({ error: err.message })));
  }

  if (p === '/api/soundtrack') {
    const raw = query(url);
    const q = titleQuery(raw);
    if (!q.id) return send(res, 400, { error: 'id requis' });
    const composers = String(raw.composers || '').split(',').map((c) => c.trim()).filter(Boolean).slice(0, 3);
    return send(res, 200, { album: await music.get({ ...q, composers }).catch(() => null) });
  }

  // Parcours cinéphiles (lauréats des grands prix) et origines d'un titre (Wikidata).
  if (p === '/api/canon') return send(res, 200, await awards.canon().catch(() => []));
  if (p === '/api/origins') {
    const q = titleQuery(query(url));
    if (!q.id) return send(res, 400, { error: 'id requis' });
    return send(res, 200, await awards.origins(q.media, q.id).catch(() => ({ sources: [], derived: [], siblings: [] })));
  }

  if (p === '/api/cities') {
    const lat = Number(url.searchParams.get('lat'));
    const lon = Number(url.searchParams.get('lon'));
    if (lat && lon) return send(res, 200, { city: await allocine.cityAt(lat.toFixed(4), lon.toFixed(4)).catch(() => null) });
    return send(res, 200, { cities: await allocine.cities(url.searchParams.get('q') || '').catch(() => []) });
  }

  if (p === '/api/theaters') {
    const city = url.searchParams.get('city') || '';
    if (!/^\d+$/.test(city)) return send(res, 400, { error: 'city requis' });
    return send(res, 200, { theaters: await allocine.theaters(city).catch(() => []) });
  }

  if (p === '/api/theater') {
    const id = url.searchParams.get('id') || '';
    const d = url.searchParams.get('date') || '';
    if (!/^[A-Z]?\d+$/.test(id)) return send(res, 400, { error: 'id requis' });
    const date = /^\d{4}-\d{2}-\d{2}$/.test(d) ? d : new Date().toISOString().slice(0, 10);
    return send(res, 200, await allocine.program(id, date).catch((err) => ({ movies: [], error: err.message })));
  }

  if (p === '/api/showtimes') {
    const q = query(url);
    const date = /^\d{4}-\d{2}-\d{2}$/.test(q.date || '') ? q.date : new Date().toISOString().slice(0, 10);
    const data = await allocine.showtimes({ ...titleQuery(q), city: q.city, date }).catch((err) => ({ theaters: [], error: err.message }));
    return send(res, 200, data);
  }

  // Classements JustWatch : France entière, ou titres qui montent sur des services (providers=8,1796). Gardés 3 h.
  if (p === '/api/charts') {
    const media = url.searchParams.get('media') === 'tv' ? 'tv' : 'movie';
    const providerIds = (url.searchParams.get('providers') || '').split(',').map(Number).filter((n) => Number.isInteger(n) && n > 0).slice(0, 8).sort((a, b) => a - b);
    const key = `${media}/${providerIds}`;
    const hit = chartCache.get(key);
    if (hit && Date.now() - hit.at < 3 * 3600e3) return send(res, 200, { items: hit.items });
    const items = await charts({ media, providerIds, country: REGION, language: LANG }).then(alerts.enrich).catch(() => []);
    if (items.length) chartCache.set(key, { at: Date.now(), items });
    return send(res, 200, { items });
  }

  if (p === '/api/new') return send(res, 200, { items: await alerts.feed(Math.min(14, Number(url.searchParams.get('days')) || 7)) });
  if (p === '/api/tv') {
    const settings = await readJson('settings.json', {});
    try {
      return send(res, 200, await tv.list({ providers: settings.providers || [] }));
    } catch (err) {
      return send(res, 502, { error: err.message });
    }
  }
  if (p === '/api/leaving') return send(res, 200, { items: await alerts.leaving(Math.min(60, Number(url.searchParams.get('days')) || 30)) });

  if (p === '/api/export' && req.method === 'GET') {
    const body = JSON.stringify(await backup.exportAll(), null, 2);
    res.writeHead(200, { 'content-type': 'application/json; charset=utf-8', 'content-disposition': `attachment; filename="films-${new Date().toISOString().slice(0, 10)}.json"`, 'cache-control': 'no-store' });
    return res.end(body);
  }
  if (p === '/api/health' && req.method === 'GET') return send(res, 200, { sources: await health(), checkedAt: healthCache?.at });
  if (p === '/api/backup' && req.method === 'GET') return send(res, 200, await backup.status());
  if (p === '/api/alerts') {
    if (req.method === 'GET') return send(res, 200, { alerts: await alerts.list() });
    if (req.method === 'POST') {
      const body = await readBody(req);
      if (body?.check) return send(res, 200, await alerts.run());
      return send(res, 200, { alerts: await alerts.markRead(body?.read === 'all' ? 'all' : body?.read || []) });
    }
    return send(res, 405, { error: 'Méthode non autorisée' });
  }

  if (p === '/api/providers' && req.method === 'POST') {
    const body = await readBody(req);
    return send(res, 200, await providersBatch(Array.isArray(body?.items) ? body.items : []));
  }

  // Soirées : POST /api/party (créer) · GET /api/party/CODE · POST /api/party/CODE/join · POST /api/party/CODE/vote
  const pm = p.match(/^\/api\/party(?:\/([A-Za-z0-9]{5}))?(?:\/(join|vote))?$/);
  if (pm) {
    const [, code, action] = pm;
    if (!code && req.method === 'POST') return send(res, 200, await party.create(await readBody(req)));
    if (code && !action && req.method === 'GET') {
      const s = await party.state(code);
      return s ? send(res, 200, s) : send(res, 404, { error: 'Soirée introuvable ou expirée' });
    }
    if (code && action && req.method === 'POST') {
      const body = await readBody(req);
      const s = action === 'join' ? await party.join(code, body) : await party.vote(code, body);
      return s ? send(res, 200, s) : send(res, 404, { error: 'Soirée introuvable ou expirée' });
    }
    return send(res, 405, { error: 'Méthode non autorisée' });
  }

  // Suivi de lecture : envois de l'extension Chrome (POST), historique lu par l'appli (GET), session appliquée ou retirée.
  // Une page web quelconque ne peut pas écrire ici : seuls l'extension et l'appli elle-même sont acceptées.
  if (p === '/api/watchlog' || p.startsWith('/api/watchlog/')) {
    const origin = req.headers.origin;
    if (req.method !== 'GET' && origin && !origin.startsWith('chrome-extension://') && origin !== originOf(req)) {
      return send(res, 403, { error: 'Origine refusée' });
    }
    if (p === '/api/watchlog' && req.method === 'GET') return send(res, 200, { sessions: await watchlog.list() });
    if (p === '/api/watchlog' && req.method === 'POST') {
      const body = await readBody(req);
      // Envoi gardé par l'extension pendant que l'appli était arrêtée : il porte son heure d'origine (30 jours au plus).
      const at = Number(body?.at);
      const now = Date.now();
      const s = await watchlog.ping(body, Number.isFinite(at) && at < now && at > now - 30 * 86400e3 ? at : now);
      if (s?.ignored) return send(res, 200, { ok: true, ignored: s.ignored }); // coupure pub
      return s ? send(res, 200, { ok: true, session: s }) : send(res, 400, { error: 'Lecture non reconnue' });
    }
    const id = p.slice('/api/watchlog/'.length);
    if (id && req.method === 'POST') {
      const s = await watchlog.update(id, await readBody(req));
      return s ? send(res, 200, s) : send(res, 404, { error: 'Session introuvable' });
    }
    return send(res, 405, { error: 'Méthode non autorisée' });
  }

  if (STORES[p]) {
    const [file, fallback] = STORES[p];
    if (req.method === 'GET') return send(res, 200, await readJson(file, fallback));
    if (req.method === 'PUT') {
      const value = await readBody(req);
      if (!value || typeof value !== 'object') return send(res, 400, { error: 'Objet JSON attendu' });
      await writeJson(file, value);
      return send(res, 200, { ok: true });
    }
    return send(res, 405, { error: 'Méthode non autorisée' });
  }

  return send(res, 404, { error: 'Route inconnue' });
}

// Pages « Où regarder X en streaming » : URL canonique avec le titre (redirection sinon).
async function handleTitlePage(req, res, t) {
  const d = await tmdbJson(`${t.media}/${t.id}`, { append_to_response: 'watch/providers,credits,external_ids' });
  if (!d) return send(res, 404, 'Titre introuvable', 'text/plain; charset=utf-8');
  const name = d.title || d.name;
  const canonical = titlePath(t.media, t.id, name);
  if (decodeURIComponent(req.url.split('?')[0]) !== canonical) {
    res.writeHead(301, { location: encodeURI(canonical) });
    return res.end();
  }
  const q = { media: t.media, id: t.id, title: name, original: d.original_title || d.original_name, year: (d.release_date || d.first_air_date || '').slice(0, 4) };
  const [jw, allo] = await Promise.all([
    findTitle({ ...q, country: REGION, language: LANG }).catch(() => ({})),
    allocine.ratings(q).catch(() => null),
  ]);
  return send(res, 200, renderTitlePage(d, { media: t.media, jw, region: REGION, origin: originOf(req), allocine: allo }), 'text/html; charset=utf-8', { 'cache-control': 'public, max-age=3600' });
}

async function handleSitemap(req, res) {
  const library = Object.values(await readJson('library.json', {})).map((e) => ({ media: e.media, id: e.id, title: e.title }));
  const lists = Object.values(await readJson('lists.json', {})).flatMap((l) => l.items || []);
  const index = suggester.entries().filter((e) => e.m !== 'person').slice(0, 5000).map((e) => ({ media: e.m, id: e.id, title: e.t }));
  const seen = new Set();
  const all = [...library, ...lists, ...index].filter((e) => e.id && e.title && !seen.has(`${e.media}:${e.id}`) && seen.add(`${e.media}:${e.id}`));
  const origin = originOf(req);
  const listUrls = Object.keys(await readJson('lists.json', {})).map((id) => `<url><loc>${origin}/liste/${id}</loc></url>`).join('');
  return send(res, 200, renderSitemap(all, origin).replace('</urlset>', `${listUrls}</urlset>`), 'application/xml; charset=utf-8');
}

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, `http://${req.headers.host}`);
  try {
    if (url.pathname.startsWith('/api/')) {
      const needsToken = !['/api/status', '/api/setup', '/api/trailer', '/api/archive', '/api/cities', '/api/theaters', '/api/theater'].includes(url.pathname) && !STORES[url.pathname];
      if (needsToken && !TOKEN) return send(res, 503, { error: 'Clé TMDB manquante' });
      return await handleApi(req, res, url);
    }

    const t = parseTitlePath(url.pathname);
    if (t) {
      if (!TOKEN) return send(res, 503, 'TMDB_TOKEN manquant', 'text/plain; charset=utf-8');
      return await handleTitlePage(req, res, t);
    }

    const lm = url.pathname.match(/^\/liste\/([\w-]{4,40})\/?$/);
    if (lm) {
      const list = (await readJson('lists.json', {}))[lm[1]];
      if (!list) return send(res, 404, 'Liste introuvable', 'text/plain; charset=utf-8');
      return send(res, 200, renderListPage(list, { origin: originOf(req) }), 'text/html; charset=utf-8');
    }

    if (url.pathname === '/sitemap.xml') return await handleSitemap(req, res);
    if (url.pathname === '/robots.txt') return send(res, 200, `User-agent: *\nAllow: /film/\nAllow: /serie/\nAllow: /liste/\nDisallow: /api/\nSitemap: ${originOf(req)}/sitemap.xml\n`, 'text/plain; charset=utf-8');

    // Fichiers statiques
    const rel = url.pathname === '/' ? 'index.html' : decodeURIComponent(url.pathname).replace(/^\/+/, '');
    const file = path.normalize(path.join(PUBLIC_DIR, rel));
    if (!file.startsWith(PUBLIC_DIR) || !existsSync(file)) return send(res, 404, 'Introuvable', 'text/plain; charset=utf-8');
    return await sendStatic(req, res, file);
  } catch (err) {
    console.error(err);
    if (!res.headersSent) return send(res, err.status || 500, { error: err.message });
    res.end();
  }
});

const lanAddress = () => Object.values(networkInterfaces()).flat().find((i) => i && i.family === 'IPv4' && !i.internal)?.address;

server.listen(PORT, HOST, () => {
  console.log(`🎬 Films → http://localhost:${PORT}`);
  if (HOST !== '127.0.0.1' && lanAddress()) console.log(`   Réseau local → http://${lanAddress()}:${PORT}`);
  // Sauvegarde quotidienne de data/ (une copie par jour, 14 gardées) : au démarrage, puis toutes les 6 h.
  const save = () => backup.run().then((r) => { if (r.created) console.log(`💾 Sauvegarde du ${r.day} (${r.files} fichiers) → data/backups/`); }).catch((err) => console.error('Sauvegarde :', err.message));
  save();
  setInterval(save, 6 * 3600_000).unref();
  if (TOKEN) startJobs();
  else console.log(`Clé TMDB absente : ouvre http://localhost:${PORT} et suis les étapes.`);
});

// Tâches de fond : dès le démarrage si la clé est là, sinon dès qu'elle est posée.
function startJobs() {
  replay.get().catch((err) => console.error('Replay :', err.message));
  suggester.load();
  // Alertes : premier relevé une minute après le démarrage, puis toutes les 6 h.
  setTimeout(() => alerts.run().catch((err) => console.error('Alertes :', err.message)), 60_000).unref();
  setTimeout(() => alerts.feed().catch(() => {}), 20_000).unref(); // fil « Nouveautés » prêt avant la 1re visite
  setInterval(() => alerts.run().catch((err) => console.error('Alertes :', err.message)), 6 * 3600_000).unref();
  llmEngine().then((l) => console.log(l.engine ? `🧠 Recherche en langage naturel : ${l.engine} (${l.model})` : '🧠 Recherche en langage naturel : règles seules (lance Ollama pour l\'IA locale gratuite)')).catch(() => {});
}
