// Films et séries en replay absents ou mal suivis par TMDB/JustWatch (france.tv, arte.tv), rapprochés de leur fiche TMDB.
// Le catalogue est reconstruit toutes les 12 h ; les correspondances titre → TMDB sont gardées sur disque.
import { readFile, writeFile, mkdir } from 'node:fs/promises';
import path from 'node:path';

const TTL_MS = 12 * 60 * 60 * 1000;
const VERSION = 3; // format du catalogue (replays = une offre par source, media = 'movie' | 'tv')
const MIN_DURATION_S = 50 * 60; // écarte courts métrages et bonus

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

// GET JSON avec nouvelles tentatives : l'API Arte limite le débit (429, parfois au milieu d'une réponse 200).
async function getJson(url, tries = 5) {
  for (let i = 1; ; i++) {
    const res = await fetch(url);
    const text = await res.text();
    if (res.ok) {
      try { return JSON.parse(text); } catch { /* réponse tronquée : on réessaie */ }
    } else if (res.status !== 429 && res.status < 500) {
      throw new Error(`${url} → ${res.status}`);
    }
    if (i >= tries) throw new Error(`${url} → ${res.status} (après ${tries} essais)`);
    await sleep(5000 * i);
  }
}

// Arte : toutes les vidéos d'une rubrique (10 par page, l'API limite le débit).
async function arteZone(pageCode, pickZone) {
  const page = await getJson(`https://api.arte.tv/api/emac/v4/fr/web/pages/${pageCode}/`);
  const zones = page.zones || page.value?.zones || [];
  const zone = zones.find(pickZone) || zones.find((z) => z.content?.pagination) || zones[0];
  const items = [...(zone?.content?.data || [])];
  let next = zone?.content?.pagination?.links?.next;
  while (next) {
    await sleep(1500);
    const j = await getJson(next);
    const v = j.value || j;
    items.push(...(v.data || []));
    next = v.pagination?.links?.next;
  }
  return items;
}

// Sources de replay. Pour en ajouter une :
//   { id, name, media: 'movie' | 'tv', providerId, logo?, fetch: async () => [{ title, year?, runtime?, hint?, url, until? }] }
// providerId : id TMDB du service s'il existe (Arte = 234, coché comme les autres), sinon id négatif "virtuel".
// Sans année, le rapprochement TMDB se fait sur titre exact + noms cités dans `hint` (acteurs, réalisateur) + durée.
const SOURCES = [
  {
    id: 'francetv',
    name: 'france.tv',
    media: 'movie',
    providerId: -1,
    logo: '/francetv.svg',
    async fetch() {
      const api = 'https://api-front.yatta.francetv.fr/standard/publish/taxonomies/films/contents/';
      const now = Date.now() / 1000;
      const out = [];
      for (let page = 0; page < 150; page++) {
        const res = await fetch(`${api}?size=100&page=${page}&sort=begin_date:desc&platform=apps`);
        if (!res.ok) break;
        const { result = [] } = await res.json();
        if (!result.length) break;
        for (const x of result) {
          const rights = x.sorted_by_fields || {};
          if (x.type !== 'integrale' || !(rights.by_right_begin_date_min <= now && now <= rights.by_right_end_date_max)) continue;
          const duration = x.content_has_medias?.find((m) => m.type === 'main')?.media?.duration || 0;
          if ((duration && duration < MIN_DURATION_S) || /court/.test(x.path)) continue;
          out.push({
            sourceId: x.id,
            title: x.title,
            year: x.production_year,
            runtime: duration ? Math.round(duration / 60) : null,
            url: `https://www.france.tv/${x.path}/${x.id}-${x.url_page}.html`,
            until: new Date(rights.by_right_end_date_max * 1000).toISOString(),
          });
        }
      }
      return out;
    },
  },
  {
    id: 'francetv',
    name: 'france.tv',
    media: 'tv',
    providerId: -1,
    logo: '/francetv.svg',
    async fetch() {
      // Rubrique « Séries & fictions », par programme (~1 200, dont ~la moitié avec des épisodes en ligne).
      const api = 'https://api-front.yatta.francetv.fr/standard/publish/categories/series-et-fictions/programs';
      const out = new Map();
      for (let page = 0; page < 30; page++) {
        const res = await fetch(`${api}?size=100&page=${page}&platform=apps`);
        if (!res.ok) break;
        const { result = [], cursor } = await res.json();
        for (const x of result) {
          const title = x.title || x.label;
          const online = (x.version_counters || []).some((c) => c.target === 'web' && c.integral_counter > 0);
          if (!title || !online || x.url_complete.startsWith('films/') || out.has(norm(title))) continue;
          out.set(norm(title), {
            title,
            hint: [x.director, x.scenarists, x.casting, x.production_countries].filter(Boolean).join(', '),
            url: `https://www.france.tv/${x.url_complete}/`,
          });
        }
        if (!result.length || page >= cursor?.last) break;
      }
      return [...out.values()];
    },
  },
  {
    id: 'arte',
    name: 'Arte',
    media: 'movie',
    providerId: 234,
    async fetch() {
      // Rubrique Cinéma > Films > « Toutes les vidéos » (~90 films).
      const items = await arteZone('FLM', (z) => z.content?.pagination);
      const now = new Date().toISOString();
      return items
        .filter((x) => x.kind?.code === 'SHOW' && x.duration >= MIN_DURATION_S)
        .filter((x) => x.availability?.start <= now && now <= x.availability?.end)
        .map((x) => ({
          title: x.title,
          runtime: Math.round(x.duration / 60),
          hint: [x.subtitle, x.shortDescription].filter(Boolean).join(' '), // « Avec Yves Montand et… », « Par le cinéaste… »
          url: x.url,
          until: x.availability.end,
        }));
    },
  },
  {
    id: 'arte',
    name: 'Arte',
    media: 'tv',
    providerId: 234,
    async fetch() {
      // Rubrique Séries > « Toutes les séries » (~65).
      const items = await arteZone('SER', (z) => /toutes les s/i.test(z.title || ''));
      return items
        .filter((x) => x.kind?.code === 'TV_SERIES')
        .map((x) => ({ title: x.title, hint: [x.subtitle, x.shortDescription].filter(Boolean).join(' '), url: x.url }));
    },
  },
];

const norm = (s = '') => s.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();

async function pool(items, size, fn) {
  const queue = [...items];
  await Promise.all(Array.from({ length: size }, async () => { while (queue.length) await fn(queue.shift()); }));
}

export function createReplay({ tmdb, dataDir }) {
  const matchesFile = path.join(dataDir, 'replay-matches.json');
  const catalogFile = path.join(dataDir, 'replay.json');
  let catalog = null;
  let building = null;

  async function search(query, year, media = 'movie') {
    const params = new URLSearchParams({ query, include_adult: 'false', ...(year ? { year } : {}) });
    const { status, body } = await tmdb(`search/${media}`, params);
    if (status !== 200) throw new Error(`TMDB ${status}`);
    return JSON.parse(body).results || [];
  }

  // Sans année : parmi les titres exacts, celui qui cite les mêmes noms (acteurs, réalisateur), à défaut celui
  // dont la durée colle (diffusion TV ≈ ±12 %), puis le plus connu.
  async function matchWithoutYear(candidates, { runtime, hint = '' }) {
    const text = ` ${norm(hint)} `;
    let best = null;
    const ranked = [...candidates].sort((x, y) => (y.vote_count || 0) - (x.vote_count || 0)).slice(0, 5);
    for (const c of ranked) {
      const { status, body } = await tmdb(`movie/${c.id}`, new URLSearchParams({ append_to_response: 'credits' }));
      if (status !== 200) continue;
      const d = JSON.parse(body);
      const names = [...(d.credits?.cast || []).slice(0, 10), ...(d.credits?.crew || []).filter((p) => p.job === 'Director')];
      const hits = names.filter((p) => norm(p.name).length > 3 && text.includes(` ${norm(p.name)} `)).length;
      const runtimeOk = !runtime || (d.runtime > 0 && Math.abs(d.runtime - runtime) <= Math.max(10, runtime * 0.12));
      if (!hits && !runtimeOk) continue;
      const score = hits * 10 + (runtimeOk ? 5 : 0) + Math.log10((c.vote_count || 0) + 1);
      if (!best || score > best.score) best = { c, score };
    }
    return best?.c || null;
  }

  // Titre + année de production → fiche TMDB (tolérance ±1 an, titre exact préféré) ; sans année → durée.
  async function match(entry) {
    let results = await search(entry.title);
    const t = norm(entry.title);
    const exact = (list) => list.filter((r) => norm(r.title) === t || norm(r.original_title) === t);
    if (!entry.year) return pick(await matchWithoutYear(exact(results), entry));
    if (!results.length) results = await search(entry.title, entry.year);
    const close = results.filter((m) => {
      const y = Number((m.release_date || '').slice(0, 4));
      return y && Math.abs(y - entry.year) <= 1;
    });
    let m = exact(close)[0] || close[0];
    // Titre très courant (« Home », « Passion »…) : la bonne fiche n'est pas toujours en 1re page.
    if (!m) m = exact(await search(entry.title, entry.year))[0];
    return pick(m);
  }

  // Série : titre exact, puis celle qui cite les mêmes noms (créateurs, acteurs), puis française, puis la plus connue.
  async function matchTv(entry) {
    const t = norm(entry.title);
    const exact = (await search(entry.title, null, 'tv')).filter((r) => norm(r.name) === t || norm(r.original_name) === t);
    const text = ` ${norm(entry.hint)} `;
    let best = null;
    for (const c of exact.sort((x, y) => (y.vote_count || 0) - (x.vote_count || 0)).slice(0, 4)) {
      let hits = 0;
      if (entry.hint && exact.length > 1) {
        const { status, body } = await tmdb(`tv/${c.id}`, new URLSearchParams({ append_to_response: 'aggregate_credits' }));
        if (status === 200) {
          const d = JSON.parse(body);
          const names = [...(d.created_by || []), ...(d.aggregate_credits?.cast || []).slice(0, 12)];
          hits = names.filter((p) => norm(p.name).length > 3 && text.includes(` ${norm(p.name)} `)).length;
        }
      }
      const score = hits * 10 + (c.original_language === 'fr' ? 3 : 0) + Math.log10((c.vote_count || 0) + 1);
      if (!best || score > best.score) best = { c, score };
    }
    return pickTv(best?.c);
  }

  function pick(m) {
    if (!m) return null;
    const { id, title, poster_path, release_date, vote_average, vote_count, genre_ids, original_language, popularity } = m;
    return { media: 'movie', id, title, poster_path, release_date, vote_average, vote_count, genre_ids, original_language, popularity };
  }

  function pickTv(m) {
    if (!m) return null;
    const { id, name, poster_path, first_air_date, vote_average, vote_count, genre_ids, original_language, popularity } = m;
    return { media: 'tv', id, title: name, poster_path, release_date: first_air_date, vote_average, vote_count, genre_ids, original_language, popularity };
  }

  // Logos TMDB des services réels (Arte…) pour que le replay s'affiche comme les autres offres.
  async function providerLogos() {
    const { status, body } = await tmdb('watch/providers/movie', new URLSearchParams());
    if (status !== 200) return {};
    return Object.fromEntries(JSON.parse(body).results.map((p) => [p.provider_id, p.logo_path]));
  }

  async function build() {
    const matches = JSON.parse(await readFile(matchesFile, 'utf8').catch(() => '{}'));
    const previous = catalog?.items || [];
    const now = new Date().toISOString();
    const logos = await providerLogos();
    const byId = new Map();
    const add = (movie, offer, runtime) => {
      const key = `${movie.media}:${movie.id}`;
      if (!byId.has(key)) byId.set(key, { ...movie, runtime, replays: [] });
      const item = byId.get(key);
      if (!item.replays.some((o) => o.source === offer.source)) item.replays.push(offer);
    };
    for (const source of SOURCES) {
      let entries;
      try {
        entries = await source.fetch();
      } catch (err) {
        // Source momentanément indisponible : on garde ses films encore valides du catalogue précédent.
        console.error(`Replay ${source.name} (${source.media}) :`, err.message);
        for (const { replays = [], ...movie } of previous) {
          if (movie.media !== source.media) continue;
          const offer = replays.find((o) => o.source === source.id && (!o.until || o.until > now));
          if (offer) add(movie, offer, movie.runtime);
        }
        continue;
      }
      await pool(entries, 8, async (e) => {
        const tv = source.media === 'tv';
        const key = tv ? `${source.id}:tv:${norm(e.title)}` : `${source.id}:${norm(e.title)}:${e.year || ''}`;
        // Échecs retentés à chaque reconstruction pour les films (peu nombreux) ; séries : `false` mémorisé (téléfilms, inconnus…).
        if (!matches[key] && !(tv && matches[key] === false)) {
          try { matches[key] = tv ? (await matchTv(e)) || false : await match(e); } catch { return; }
        }
        const movie = matches[key] && { media: 'movie', ...matches[key] };
        if (!movie) return;
        add(movie, {
          source: source.id, provider_id: source.providerId, provider_name: source.name, url: e.url, until: e.until,
          ...(source.logo ? { logo_url: source.logo } : { logo_path: logos[source.providerId] }),
        }, e.runtime);
      });
    }
    await mkdir(dataDir, { recursive: true });
    await writeFile(matchesFile, JSON.stringify(matches));
    catalog = { version: VERSION, updatedAt: Date.now(), items: [...byId.values()] };
    await writeFile(catalogFile, JSON.stringify(catalog));
    const count = (s) => catalog.items.filter((m) => m.media === s.media && m.replays.some((o) => o.source === s.id)).length;
    const label = (s) => `${s.name} ${count(s)} ${s.media === 'tv' ? 'séries' : 'films'}`;
    console.log(`📺 Replay : ${catalog.items.length} titres (${SOURCES.map(label).join(', ')})`);
    return catalog;
  }

  function refresh() {
    building ||= build().finally(() => { building = null; });
    return building;
  }

  return {
    // Renvoie le catalogue en cache (même périmé, rafraîchi en arrière-plan) ; attend seulement au tout premier lancement.
    async get() {
      if (!catalog) catalog = JSON.parse(await readFile(catalogFile, 'utf8').catch(() => 'null'));
      if (catalog?.version !== VERSION) catalog = null;
      if (!catalog) return refresh();
      if (Date.now() - catalog.updatedAt > TTL_MS) refresh().catch((err) => console.error('Replay :', err.message));
      return catalog;
    },
  };
}
