// Imports d'historique : Letterboxd, IMDb, Trakt, Netflix → titres à rattacher à TMDB.
// Fonctions pures (testées avec node:test), utilisées par le navigateur via parseImport(file).
//
// Titre importé : { title, year, media ('movie' | 'tv' | null), tmdbId, imdbId,
//                   seen, watchlist, rating ('up' | 'down' | null), stars (note sur 5, demi-étoiles, ou null),
//                   follow, watchedAt (ms) }

// ─── CSV ─────────────────────────────────────────────────────────────────────

// CSV RFC 4180 : guillemets, guillemets doublés, retours à la ligne dans un champ, BOM, CRLF.
export function parseCsv(text) {
  const src = String(text).replace(/^﻿/, '');
  const rows = [];
  let row = [];
  let field = '';
  let quoted = false;
  for (let i = 0; i < src.length; i++) {
    const c = src[i];
    if (quoted) {
      if (c === '"' && src[i + 1] === '"') { field += '"'; i++; }
      else if (c === '"') quoted = false;
      else field += c;
    } else if (c === '"') quoted = true;
    else if (c === ',') { row.push(field); field = ''; }
    else if (c === '\n' || c === '\r') {
      if (c === '\r' && src[i + 1] === '\n') i++;
      row.push(field);
      rows.push(row);
      row = [];
      field = '';
    } else field += c;
  }
  if (field || row.length) { row.push(field); rows.push(row); }
  const [head = [], ...body] = rows.filter((r) => r.some((v) => v.trim()));
  const keys = head.map((h) => h.trim());
  return body.map((r) => Object.fromEntries(keys.map((k, i) => [k, (r[i] ?? '').trim()])));
}

// ─── ZIP (export Letterboxd) ─────────────────────────────────────────────────

// Lecteur ZIP minimal : répertoire central, fichiers stockés (0) ou compressés deflate (8).
export async function readZip(buffer) {
  const bytes = new Uint8Array(buffer);
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let eocd = -1;
  for (let i = bytes.length - 22; i >= Math.max(0, bytes.length - 65557); i--) {
    if (view.getUint32(i, true) === 0x06054b50) { eocd = i; break; }
  }
  if (eocd < 0) throw new Error('Archive ZIP illisible.');
  const count = view.getUint16(eocd + 10, true);
  let p = view.getUint32(eocd + 16, true);
  const dec = new TextDecoder();
  const files = {};
  for (let n = 0; n < count; n++) {
    if (view.getUint32(p, true) !== 0x02014b50) break;
    const method = view.getUint16(p + 10, true);
    const size = view.getUint32(p + 20, true);
    const nameLen = view.getUint16(p + 28, true);
    const extraLen = view.getUint16(p + 30, true);
    const commentLen = view.getUint16(p + 32, true);
    const local = view.getUint32(p + 42, true);
    const name = dec.decode(bytes.subarray(p + 46, p + 46 + nameLen));
    p += 46 + nameLen + extraLen + commentLen;
    if (!/\.csv$/i.test(name)) continue;
    const start = local + 30 + view.getUint16(local + 26, true) + view.getUint16(local + 28, true);
    const data = bytes.subarray(start, start + size);
    if (method === 0) files[name] = dec.decode(data);
    else if (method === 8) {
      const stream = new Blob([data]).stream().pipeThrough(new DecompressionStream('deflate-raw'));
      files[name] = await new Response(stream).text();
    }
  }
  return files;
}

// ─── Utilitaires ─────────────────────────────────────────────────────────────

const toYear = (v) => (/^\d{4}/.test(String(v || '')) ? Number(String(v).slice(0, 4)) : null);
const toTime = (v) => {
  const s = String(v || '').trim();
  if (!s) return 0;
  // 31/01/2024 ou 1/31/24 (Netflix selon la langue du compte).
  const m = s.match(/^(\d{1,2})[/.](\d{1,2})[/.](\d{2,4})$/);
  if (m) {
    let [, a, b, y] = m.map(Number);
    if (y < 100) y += 2000;
    const [day, month] = a > 12 ? [a, b] : b > 12 ? [b, a] : [a, b];
    return Date.UTC(y, month - 1, day) || 0;
  }
  return Date.parse(s) || 0;
};
const item = (o) => ({ title: '', year: null, media: null, tmdbId: null, imdbId: null, seen: false, watchlist: false, rating: null, stars: null, follow: false, watchedAt: 0, ...o });
const keyOf = (it) => it.imdbId || (it.tmdbId && `${it.media}:${it.tmdbId}`) || `${it.media || '?'}|${it.title.toLowerCase()}|${it.year || ''}`;

// Fusion des doublons (un titre vu, noté et aimé apparaît dans plusieurs fichiers).
export function mergeItems(list) {
  const out = new Map();
  for (const it of list) {
    if (!it.title && !it.imdbId && !it.tmdbId) continue;
    const k = keyOf(it);
    const prev = out.get(k);
    if (!prev) { out.set(k, { ...it }); continue; }
    prev.seen ||= it.seen;
    prev.watchlist ||= it.watchlist;
    prev.follow ||= it.follow;
    prev.rating = it.rating || prev.rating;
    prev.stars = it.stars ?? prev.stars ?? null;
    prev.watchedAt = Math.max(prev.watchedAt, it.watchedAt);
    prev.year ||= it.year;
    prev.media ||= it.media;
  }
  // Vu l'emporte sur « à voir ».
  return [...out.values()].map((it) => (it.seen ? { ...it, watchlist: false } : it));
}

// ─── Letterboxd ──────────────────────────────────────────────────────────────

// Notes Letterboxd sur 5 (demi-étoiles) : 3,5 et plus = j'aime, 2 et moins = je n'aime pas.
const lbRating = (v) => {
  const n = Number(v);
  if (!n) return null;
  return n >= 3.5 ? 'up' : n <= 2 ? 'down' : null;
};
// Note conservée telle quelle (sur 5) : les profils pèsent davantage les 4-5 étoiles.
const toStars = (v, scale = 5) => {
  const n = Number(v);
  return n > 0 ? Math.round((n * 5 / scale) * 2) / 2 : null;
};

// files : { 'watched.csv': texte, 'ratings.csv': …, 'watchlist.csv': …, 'diary.csv': …, 'likes/films.csv': … }
export function fromLetterboxd(files) {
  const out = [];
  for (const [path, text] of Object.entries(files)) {
    const name = path.toLowerCase().split('/').slice(-2).join('/');
    const base = name.split('/').pop();
    if (/^(reviews|comments|profile|lists?)\.csv$/.test(base) || name.startsWith('lists/') || name.includes('deleted/')) continue;
    const watchlist = base === 'watchlist.csv';
    const liked = name === 'likes/films.csv';
    for (const r of parseCsv(text)) {
      if (!r.Name) continue;
      out.push(item({
        title: r.Name,
        year: toYear(r.Year),
        media: 'movie',
        seen: !watchlist,
        watchlist,
        rating: liked ? 'up' : lbRating(r.Rating),
        stars: liked ? null : toStars(r.Rating),
        watchedAt: toTime(r['Watched Date'] || r.Date),
      }));
    }
  }
  return mergeItems(out);
}

// ─── IMDb ────────────────────────────────────────────────────────────────────

const imdbMedia = (t = '') => (/episode/i.test(t) ? 'episode' : /series|mini/i.test(t) ? 'tv' : 'movie');
const tenRating = (v) => {
  const n = Number(v);
  if (!n) return null;
  return n >= 7 ? 'up' : n <= 4 ? 'down' : null;
};

// Export « Your Ratings » (notes sur 10) ou liste / watchlist (colonne Position, sans note).
export function fromImdb(rows) {
  return mergeItems(rows.map((r) => {
    const media = imdbMedia(r['Title Type']);
    if (media === 'episode') return null;
    const rated = Boolean(Number(r['Your Rating']));
    return item({
      title: r.Title || r['Original Title'] || '',
      year: toYear(r.Year),
      media,
      imdbId: /^tt\d+$/.test(r.Const) ? r.Const : null,
      seen: rated,
      watchlist: !rated,
      rating: tenRating(r['Your Rating']),
      stars: toStars(r['Your Rating'], 10),
      watchedAt: toTime(r['Date Rated'] || r.Created),
    });
  }).filter(Boolean));
}

// ─── Trakt ───────────────────────────────────────────────────────────────────

// Exports JSON Trakt : historique (watched_at), vus (plays), notes (rating), watchlist (listed_at).
export function fromTrakt(data) {
  const list = Array.isArray(data) ? data : Object.values(data || {}).flat();
  return mergeItems(list.map((e) => {
    if (!e || typeof e !== 'object') return null;
    const tv = Boolean(e.show) || e.type === 'show' || e.type === 'episode' || e.type === 'season';
    const t = e.movie || e.show;
    if (!t) return null;
    const ids = t.ids || {};
    const watchlist = Boolean(e.listed_at) && !e.watched_at && !e.rating;
    // Série : un épisode vu ne veut pas dire la série finie → suivie.
    const watched = !watchlist && (e.watched_at || e.plays || e.last_watched_at || e.rating);
    return item({
      title: t.title || '',
      year: t.year || null,
      media: tv ? 'tv' : 'movie',
      tmdbId: Number(ids.tmdb) || null,
      imdbId: /^tt\d+$/.test(ids.imdb || '') ? ids.imdb : null,
      seen: Boolean(watched) && !tv,
      follow: Boolean(watched) && tv && e.type !== 'show',
      watchlist,
      rating: e.type === 'episode' || e.type === 'season' ? null : tenRating(e.rating),
      stars: e.type === 'episode' || e.type === 'season' ? null : toStars(e.rating, 10),
      watchedAt: toTime(e.watched_at || e.last_watched_at || e.rated_at || e.listed_at),
    });
  }).filter(Boolean)).map((it) => (it.rating && it.media === 'tv' ? { ...it, follow: false, seen: true } : it));
}

// ─── Netflix ─────────────────────────────────────────────────────────────────

// « Breaking Bad: Saison 1: Pilote », « Stranger Things: Season 2: Chapter One », « Lupin : Partie 1 : … ».
const SEASON_PART = /^(saison|season|partie|part|volume|vol\.|chapitre|chapter|livre|book|série limitée|limited series|mini-?série|miniseries|collection|episode|épisode)\b/i;

export function fromNetflix(rows) {
  return mergeItems(rows.map((r) => {
    const raw = r.Title || r.title || '';
    if (!raw) return null;
    const parts = raw.split(/\s*:\s+/);
    const at = parts.findIndex((p, i) => i > 0 && SEASON_PART.test(p));
    const watchedAt = toTime(r.Date || r.date);
    if (at > 0) return item({ title: parts.slice(0, at).join(': '), media: 'tv', follow: true, watchedAt });
    return item({ title: raw, media: parts.length > 2 ? 'tv' : 'movie', seen: parts.length <= 2, follow: parts.length > 2, watchedAt });
  }).filter(Boolean));
}

// ─── Détection ───────────────────────────────────────────────────────────────

// Reconnaît la source d'après le nom et les colonnes. Renvoie { source, items }.
export function parseText(name, text) {
  const lower = name.toLowerCase();
  if (lower.endsWith('.json') || /^\s*[[{]/.test(text)) {
    let data;
    try { data = JSON.parse(text); } catch { throw new Error('JSON illisible.'); }
    return { source: 'Trakt', items: fromTrakt(data) };
  }
  const rows = parseCsv(text);
  const cols = new Set(Object.keys(rows[0] || {}));
  if (cols.has('Letterboxd URI')) return { source: 'Letterboxd', items: fromLetterboxd({ [lower.split('/').pop()]: text }) };
  if (cols.has('Const')) return { source: 'IMDb', items: fromImdb(rows) };
  if (cols.has('Title') && cols.has('Date') && cols.size <= 3) return { source: 'Netflix', items: fromNetflix(rows) };
  throw new Error('Format non reconnu : Letterboxd (.zip ou .csv), IMDb (.csv), Trakt (.json) ou Netflix (.csv).');
}

// file : File du navigateur (ou { name, text(), arrayBuffer() }).
export async function parseImport(file) {
  if (/\.zip$/i.test(file.name)) {
    const files = await readZip(await file.arrayBuffer());
    if (!Object.keys(files).some((n) => /(watched|ratings|watchlist|diary)\.csv$/i.test(n))) throw new Error('Archive sans fichier Letterboxd reconnu.');
    return { source: 'Letterboxd', items: fromLetterboxd(files) };
  }
  return parseText(file.name, await file.text());
}
