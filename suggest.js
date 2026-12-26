// Autocomplétion tolérante aux fautes : index local des ~8 000 films et séries les plus vus et des personnalités
// populaires (data/titles-index.json, reconstruit chaque semaine en arrière-plan), fusionné avec la recherche TMDB.
// « interstelar », « brakin bad », « tarentino » trouvent quand même.

import { readFile, writeFile, mkdir, stat } from 'node:fs/promises';
import path from 'node:path';

export const strip = (s) => String(s || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase()
  .replace(/[’'`:,.!?&-]/g, ' ').replace(/\s+/g, ' ').trim();

// Distance d'édition avec transpositions (« optimal string alignment »), arrêt anticipé au-delà de `max`.
export function editDistance(a, b, max = 3) {
  if (Math.abs(a.length - b.length) > max) return max + 1;
  let prev2 = null;
  let prev = Array.from({ length: b.length + 1 }, (_, j) => j);
  for (let i = 1; i <= a.length; i++) {
    const cur = [i];
    let best = i;
    for (let j = 1; j <= b.length; j++) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      let v = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + cost);
      if (prev2 && i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) v = Math.min(v, prev2[j - 2] + 1);
      cur[j] = v;
      if (v < best) best = v;
    }
    if (best > max) return max + 1;
    prev2 = prev;
    prev = cur;
  }
  return prev[b.length];
}

// Pertinence d'un nom normalisé pour la saisie `q` (0 = rien). `typo` = trouvé seulement grâce à la tolérance.
export function matchScore(q, n) {
  if (!n) return { score: 0 };
  if (n === q) return { score: 1000 };
  if (n.startsWith(q)) return { score: 800 };
  if (n.split(' ').some((w) => w.startsWith(q))) return { score: 600 };
  if (q.length >= 3 && n.includes(q)) return { score: 400 };
  if (q.length < 4) return { score: 0 };
  const max = q.length <= 5 ? 1 : 2;
  let d = max + 1;
  // Début du titre ou d'un de ses mots (« tarentino » → « Quentin Tarantino »), saisie en cours comprise.
  const starts = [0];
  for (let i = n.indexOf(' '); i >= 0; i = n.indexOf(' ', i + 1)) starts.push(i + 1);
  for (const s of starts) {
    const rest = n.slice(s);
    if (rest[0] !== q[0] && rest[1] !== q[1]) continue;
    for (let len = q.length - 2; len <= q.length + 2; len++) {
      if (len < 3 || len > rest.length) continue;
      d = Math.min(d, editDistance(q, rest.slice(0, len), max));
    }
  }
  return d <= max ? { score: 300 - d * 100, typo: true } : { score: 0 };
}

const fame = (e) => Math.log10((e.v || 0) + 1) * 40 + (e.m === 'person' ? Math.log10((e.pop || 0) + 1) * 60 : 0);

export function searchIndex(entries, query, limit = 8) {
  const q = strip(query);
  if (q.length < 2) return [];
  const hits = [];
  for (const e of entries) {
    const a = matchScore(q, e.n);
    const b = e.no && e.no !== e.n ? matchScore(q, e.no) : { score: 0 };
    const best = a.score >= b.score ? a : b;
    if (best.score > 0) hits.push({ e, score: best.score + fame(e), typo: !!best.typo });
  }
  return hits.sort((x, y) => y.score - x.score).slice(0, limit);
}

const WEEK = 7 * 864e5;

export function createSuggest({ tmdb, dataDir }) {
  const file = path.join(dataDir, 'titles-index.json');
  let entries = [];
  let building = null;

  const get = async (p, params) => {
    const r = await tmdb(p, new URLSearchParams(params), { cache: false });
    return r.status === 200 ? JSON.parse(r.body) : { results: [] };
  };

  const prepare = (rows) => rows.map(([m, id, t, o, y, p, v, a, pop, d, k]) => ({ m, id, t, o, y, p, v, a, pop, d, k, n: strip(t), no: strip(o) }));

  async function pages(p, params, count) {
    const out = [];
    const list = Array.from({ length: count }, (_, i) => i + 1);
    for (let i = 0; i < list.length; i += 5) {
      const batch = await Promise.all(list.slice(i, i + 5).map((page) => get(p, { ...params, page }).catch(() => ({ results: [] }))));
      for (const d of batch) out.push(...(d.results || []));
      if (batch.every((d) => !(d.results || []).length)) break;
    }
    return out;
  }

  async function build() {
    const [movies, french, shows, people] = await Promise.all([
      pages('discover/movie', { sort_by: 'vote_count.desc', include_adult: 'false' }, 250),
      pages('discover/movie', { sort_by: 'vote_count.desc', with_original_language: 'fr' }, 25),
      pages('discover/tv', { sort_by: 'vote_count.desc', without_genres: '10767,10763,10764' }, 150),
      pages('person/popular', {}, 100),
    ]);
    const seen = new Set();
    const rows = [];
    const add = (row) => {
      const key = `${row[0]}:${row[1]}`;
      if (!seen.has(key)) { seen.add(key); rows.push(row); }
    };
    for (const r of [...movies, ...french]) {
      add(['movie', r.id, r.title, r.original_title !== r.title ? r.original_title : '', (r.release_date || '').slice(0, 4), r.poster_path, r.vote_count, r.vote_average]);
    }
    for (const r of shows) {
      add(['tv', r.id, r.name, r.original_name !== r.name ? r.original_name : '', (r.first_air_date || '').slice(0, 4), r.poster_path, r.vote_count, r.vote_average]);
    }
    for (const r of people) {
      if (r.adult) continue;
      const known = (r.known_for || []).map((k) => k.title || k.name).filter(Boolean).slice(0, 2).join(', ');
      const v = Math.max(0, ...(r.known_for || []).map((k) => k.vote_count || 0));
      add(['person', r.id, r.name, '', '', r.profile_path, v, 0, r.popularity, r.known_for_department, known]);
    }
    await mkdir(dataDir, { recursive: true });
    await writeFile(file, JSON.stringify(rows));
    entries = prepare(rows);
    console.log(`Index de recherche : ${rows.length} titres et personnes`);
  }

  async function load() {
    try {
      const info = await stat(file);
      entries = prepare(JSON.parse(await readFile(file, 'utf8')));
      if (Date.now() - info.mtimeMs < WEEK) return;
    } catch { /* pas encore construit */ }
    if (!building) building = build().catch((err) => console.error('Index de recherche :', err.message)).finally(() => { building = null; });
  }

  const asItem = (e) => (e.m === 'person'
    ? { media_type: 'person', id: e.id, name: e.t, profile_path: e.p, known_for_department: e.d, known_for: e.k ? e.k.split(', ').map((title) => ({ title })) : [] }
    : { media_type: e.m, id: e.id, title: e.t, name: e.t, original_title: e.o, release_date: e.y ? `${e.y}-01-01` : '', first_air_date: e.y ? `${e.y}-01-01` : '', poster_path: e.p, vote_count: e.v, vote_average: e.a });

  // Mêmes règles que la barre de recherche : les plus connus d'abord, les inconnus écartés.
  const remoteFame = (r) => (r.media_type === 'person'
    ? Math.max(0, ...(r.known_for || []).map((k) => k.vote_count || 0)) * Math.min(1, (r.popularity || 0) / 3)
    : (r.poster_path ? (r.vote_count || 0) * (r.media_type === 'tv' ? 5 : 1) : 0));

  async function suggest(query, limit = 8) {
    const q = strip(query);
    if (q.length < 2) return { items: [], didYouMean: null };
    const local = searchIndex(entries, q, limit);
    const remote = await get('search/multi', { query, include_adult: 'false' })
      .then((d) => (d.results || []).filter((r) => ['movie', 'tv', 'person'].includes(r.media_type))
        .map((r) => ({ r, fame: remoteFame(r) })).filter((x) => x.fame >= 10).sort((a, b) => b.fame - a.fame).map((x) => x.r))
      .catch(() => []);
    // Saisie juste (TMDB trouve un titre qui commence pareil) : ordre TMDB ; sinon l'index tolérant passe devant.
    const remoteGood = remote.some((r) => strip(r.title || r.name).startsWith(q) || strip(r.original_title || r.original_name).startsWith(q));
    const localItems = local.map((h) => asItem(h.e));
    const ordered = remoteGood ? [...remote, ...localItems] : [...localItems, ...remote];
    const seen = new Set();
    const items = ordered.filter((r) => {
      const key = `${r.media_type}:${r.id}`;
      if (seen.has(key)) return false;
      seen.add(key);
      return true;
    }).slice(0, limit);
    const best = local[0];
    const didYouMean = best && best.typo && !remoteGood ? (best.e.t) : null;
    return { items, didYouMean };
  }

  return { load, suggest, size: () => entries.length, entries: () => entries };
}
