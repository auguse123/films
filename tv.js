// « À la télé » : films diffusés sur la TNT gratuite dans les prochains jours (~10 jours de programme).
// Source : guide XMLTV communautaire XML TV Fr (xmltvfr.fr, gratuit, sans clé), rafraîchi toutes les 12 h.
// Chaque film est rapproché d'une fiche TMDB par son titre (et son année quand le guide la donne) ; en cas de
// doute, il est écarté. Les chaînes Canal+ ne sont gardées que si Canal+ fait partie de mes abonnements.

import zlib from 'node:zlib';

const GUIDE_URL = 'https://xmltvfr.fr/xmltv/xmltv_tnt.xml.gz';
const GUIDE_TTL = 12 * 3600_000;
const MATCH_TTL = 30 * 864e5;
const MIN_MINUTES = 60; // en dessous : court métrage, bonus

// Chaînes payantes du bouquet TNT ; les autres sont gratuites.
const CANAL = /^CanalPlus/;
const PAID = /^(CanalPlus|ParisPremiere|PlanetePlus)/;

const ENTITIES = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" };
const decode = (s) => String(s || '').replace(/&(#x?[0-9a-f]+|\w+);/gi, (m, e) => {
  if (e[0] !== '#') return ENTITIES[e] ?? m;
  const n = e[1] === 'x' || e[1] === 'X' ? parseInt(e.slice(2), 16) : Number(e.slice(1));
  return Number.isFinite(n) ? String.fromCodePoint(n) : m;
}).trim();

// « 20261025211000 +0100 » → horodatage (ms).
export function xmltvTime(s) {
  const m = String(s || '').match(/^(\d{4})(\d\d)(\d\d)(\d\d)(\d\d)(\d\d)?\s*([+-])?(\d\d)?(\d\d)?/);
  if (!m) return NaN;
  const utc = Date.UTC(+m[1], +m[2] - 1, +m[3], +m[4], +m[5], +(m[6] || 0));
  const off = m[7] ? (m[7] === '-' ? -1 : 1) * ((+m[8] || 0) * 60 + (+m[9] || 0)) : 0;
  return utc - off * 60_000;
}

const tag = (block, name) => {
  const m = block.match(new RegExp(`<${name}\\b[^>]*>([\\s\\S]*?)</${name}>`));
  return m ? decode(m[1]) : '';
};
const tags = (block, name) => [...block.matchAll(new RegExp(`<${name}\\b[^>]*>([\\s\\S]*?)</${name}>`, 'g'))].map((m) => decode(m[1]));
const attr = (head, name) => decode(head.match(new RegExp(`\\b${name}="([^"]*)"`))?.[1] || '');

// Un film de cinéma (pas un magazine, un documentaire, un court métrage ni un téléfilm).
export function isFilm(categories = []) {
  const cats = categories.map((c) => c.trim());
  if (cats.some((c) => /court|m[ée]trage|mag\b|doc\b|documentaire|adulte|[ée]rotique|t[ée]l[ée]film/i.test(c))) return false;
  return cats.some((c) => /^cin[ée]ma$/i.test(c) || /^film\b/i.test(c));
}

// XMLTV → { channels: Map(id → { id, name, icon }), films: [{ channel, start, stop, title, year, director, desc, rating }] }.
export function parseGuide(xml) {
  const channels = new Map();
  for (const m of String(xml).matchAll(/<channel\b([^>]*)>([\s\S]*?)<\/channel>/g)) {
    const id = attr(m[1], 'id');
    if (id) channels.set(id, { id, name: tag(m[2], 'display-name') || id, icon: m[2].match(/<icon\b[^>]*src="([^"]+)"/)?.[1] || '' });
  }
  const films = [];
  for (const m of String(xml).matchAll(/<programme\b([^>]*)>([\s\S]*?)<\/programme>/g)) {
    const body = m[2];
    if (!isFilm(tags(body, 'category'))) continue;
    const start = xmltvTime(attr(m[1], 'start'));
    const stop = xmltvTime(attr(m[1], 'stop'));
    if (!Number.isFinite(start) || (Number.isFinite(stop) && stop - start < MIN_MINUTES * 60_000)) continue;
    const title = tag(body, 'title');
    if (!title) continue;
    const year = Number(tag(body, 'date').slice(0, 4)) || null;
    films.push({
      channel: attr(m[1], 'channel'),
      start,
      stop: Number.isFinite(stop) ? stop : null,
      title,
      year,
      director: tag(body, 'director'),
      desc: tag(body, 'desc'),
      rating: tag(body.match(/<star-rating\b[\s\S]*?<\/star-rating>/)?.[0] || '', 'value'),
      premiere: /<premiere\b/.test(body),
    });
  }
  return { channels, films };
}

export const normTitle = (s) => String(s || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase()
  .replace(/&/g, 'et').replace(/[’'`]/g, "'").replace(/[^a-z0-9']+/g, ' ').trim();

// Résultats de search/movie → la fiche qui correspond, ou null.
// Titre identique (français ou original) exigé ; année du guide à un an près si elle est connue,
// sinon le plus connu des homonymes (au moins quelques votes, pour écarter les inconnus).
// Avec l'année exacte, un titre qui en prolonge un autre suffit (« Silent Hill : Révélation » / « … Révélation 3D »).
export function pickMovie(results = [], { title, year } = {}) {
  const t = normTitle(title);
  const titles = (r) => [normTitle(r.title), normTitle(r.original_title)];
  const same = results.filter((r) => r?.id && titles(r).includes(t));
  const yearOf = (r) => Number(String(r.release_date || '').slice(0, 4));
  if (year) {
    const near = same.filter((r) => Math.abs(yearOf(r) - year) <= 1);
    const loose = results.filter((r) => r?.id && yearOf(r) === year && t.length >= 6
      && titles(r).some((x) => x.length >= 6 && (x.startsWith(`${t} `) || t.startsWith(`${x} `))));
    return [near, loose].map((l) => l.sort((a, b) => (b.vote_count || 0) - (a.vote_count || 0))[0]).find(Boolean) || null;
  }
  const known = same.filter((r) => (r.vote_count || 0) >= 20).sort((a, b) => (b.vote_count || 0) - (a.vote_count || 0));
  return known[0] || null;
}

// Films du guide + fiches TMDB → un élément par film, diffusions triées : [{ media, id, …fiche, airings }].
export function groupAirings(films, matches, channels, { now = Date.now(), canal = false } = {}) {
  const byId = new Map();
  for (const f of films) {
    if ((f.stop || f.start + 90 * 60_000) <= now) continue; // déjà fini
    if (PAID.test(f.channel) && !(canal && CANAL.test(f.channel))) continue;
    const movie = matches.get(`${normTitle(f.title)}|${f.year || ''}`);
    if (!movie) continue;
    const ch = channels.get(f.channel) || { id: f.channel, name: f.channel, icon: '' };
    const e = byId.get(movie.id) || { media: 'movie', ...movie, airings: [] };
    if (!e.airings.some((a) => a.channel.id === ch.id && a.start === f.start)) {
      e.airings.push({ channel: { id: ch.id, name: ch.name, icon: ch.icon }, start: f.start, stop: f.stop, free: !PAID.test(f.channel), premiere: f.premiere, rating: f.rating });
    }
    byId.set(movie.id, e);
  }
  const items = [...byId.values()];
  for (const e of items) e.airings.sort((a, b) => a.start - b.start);
  return items.sort((a, b) => a.airings[0].start - b.airings[0].start);
}

export function createTv({ tmdb, readJson, writeJson, region = 'FR' }) {
  let guide = null; // { at, channels, films }
  let loading = null;
  let matches = null; // Map clé → { at, movie|null }, persistée dans tv-matches.json

  async function loadGuide() {
    if (guide && Date.now() - guide.at < GUIDE_TTL) return guide;
    loading ||= (async () => {
      const res = await fetch(GUIDE_URL, { headers: { 'user-agent': 'Films/1.0 (application locale)' }, signal: AbortSignal.timeout(30_000) });
      if (!res.ok) throw new Error(`Programme TV indisponible (${res.status})`);
      const buf = Buffer.from(await res.arrayBuffer());
      const xml = (buf[0] === 0x1f && buf[1] === 0x8b ? zlib.gunzipSync(buf) : buf).toString('utf8');
      guide = { at: Date.now(), ...parseGuide(xml) };
      return guide;
    })().finally(() => { loading = null; });
    try {
      return await loading;
    } catch (err) {
      if (!guide) throw err;
      guide.at = Date.now() - GUIDE_TTL + 3600_000; // ancien programme gardé, nouvel essai dans 1 h
      return guide;
    }
  }

  async function search(title, year) {
    const params = new URLSearchParams({ query: title, language: 'fr-FR', region, include_adult: 'false' });
    if (year) params.set('year', String(year));
    let r = await tmdb('search/movie', params);
    let results = r.status === 200 ? JSON.parse(r.body).results || [] : null;
    if (results === null) throw new Error('TMDB');
    let movie = pickMovie(results, { title, year });
    // L'année de l'édition française diffère parfois d'un an ou deux : nouvel essai sans année.
    if (!movie && year) {
      params.delete('year');
      r = await tmdb('search/movie', params);
      results = r.status === 200 ? JSON.parse(r.body).results || [] : [];
      movie = pickMovie(results, { title, year });
    }
    return movie && {
      id: movie.id,
      title: movie.title,
      original_title: movie.original_title,
      poster_path: movie.poster_path,
      backdrop_path: movie.backdrop_path,
      release_date: movie.release_date || '',
      vote_average: movie.vote_average,
      vote_count: movie.vote_count,
      genre_ids: movie.genre_ids || [],
      popularity: movie.popularity,
      overview: movie.overview,
    };
  }

  async function resolve(films) {
    if (!matches) {
      const saved = await readJson('tv-matches.json', {});
      // Introuvable : nouvel essai au bout de 3 jours (fiche TMDB ajoutée ou traduite entre-temps).
      matches = new Map(Object.entries(saved).filter(([, v]) => Date.now() - v.at < (v.movie ? MATCH_TTL : 3 * 864e5)));
    }
    const todo = [...new Map(films.map((f) => [`${normTitle(f.title)}|${f.year || ''}`, f])).entries()].filter(([k]) => !matches.has(k));
    for (let i = 0; i < todo.length; i += 6) {
      await Promise.all(todo.slice(i, i + 6).map(async ([k, f]) => {
        try {
          matches.set(k, { at: Date.now(), movie: await search(f.title, f.year) });
        } catch { /* réessayé au prochain passage */ }
      }));
    }
    if (todo.length) await writeJson('tv-matches.json', Object.fromEntries(matches));
    return new Map([...matches].filter(([, v]) => v.movie).map(([k, v]) => [k, v.movie]));
  }

  let last = null; // { at, canal, items }
  async function list({ providers = [] } = {}) {
    const canal = providers.some((p) => /canal/i.test(p.name || ''));
    const g = await loadGuide();
    if (last && last.guideAt === g.at && last.canal === canal && Date.now() - last.at < 15 * 60_000) return last.value;
    const found = await resolve(g.films);
    const items = groupAirings(g.films, found, g.channels, { canal });
    const value = { items, updated: g.at, total: new Set(g.films.map((f) => normTitle(f.title))).size };
    last = { at: Date.now(), guideAt: g.at, canal, value };
    return value;
  }

  return { list };
}
