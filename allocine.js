// Allociné : notes presse et spectateurs, villes, séances près de chez soi.
// Pas d'API publique : identifiant Allociné via Wikidata (lien TMDB → Allociné), sinon via l'autocomplétion du site,
// puis lecture de la page du titre et des points d'accès JSON utilisés par le site lui-même. Tout est en cache.

const UA = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130 Safari/537.36';
const BASE = 'https://www.allocine.fr';
const DAY = 864e5;

const strip = (s) => String(s || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();

function memo(ttl, max = 2000) {
  const map = new Map();
  return async (key, fn) => {
    const hit = map.get(key);
    if (hit && Date.now() - hit.at < ttl) return hit.value;
    const value = await fn();
    if (map.size >= max) map.delete(map.keys().next().value);
    map.set(key, { at: Date.now(), value });
    return value;
  };
}

async function get(url, type = 'json') {
  const res = await fetch(url, { headers: { 'user-agent': UA, accept: type === 'json' ? 'application/json' : 'text/html' }, signal: AbortSignal.timeout(8000) });
  if (!res.ok) throw new Error(`Allociné ${res.status}`);
  return type === 'json' ? res.json() : res.text();
}

// Identifiant Allociné d'un titre TMDB : Wikidata (P4947 film / P4983 série → P1265 / P1267).
async function fromWikidata(media, id) {
  const [tmdbProp, alloProp] = media === 'tv' ? ['P4983', 'P1267'] : ['P4947', 'P1265'];
  const query = `SELECT ?a WHERE { ?i wdt:${tmdbProp} "${Number(id)}". ?i wdt:${alloProp} ?a }`;
  const res = await fetch(`https://query.wikidata.org/sparql?format=json&query=${encodeURIComponent(query)}`, {
    headers: { 'user-agent': 'Films/1.0 (application locale)', accept: 'application/sparql-results+json' },
    signal: AbortSignal.timeout(6000),
  });
  if (!res.ok) return null;
  return (await res.json()).results?.bindings?.[0]?.a?.value || null;
}

// Sinon : autocomplétion Allociné, même titre et année à ±1 près.
async function fromSearch(media, titles, year) {
  const type = media === 'tv' ? 'series' : 'movie';
  for (const title of titles) {
    const d = await get(`${BASE}/_/autocomplete/${encodeURIComponent(title).replace(/%20/g, '+')}`);
    const hit = (d.results || []).find((r) => r.entity_type === type
      && [r.label, r.original_label].some((l) => strip(l) === strip(title))
      && (!year || !r.data?.year || Math.abs(Number(r.data.year) - Number(year)) <= 1));
    if (hit) return String(hit.entity_id);
  }
  return null;
}

// Page du titre → { press, users } (notes sur 5) et nombres de critiques / notes.
export function parseRatings(html) {
  const text = html.replace(/<script[\s\S]*?<\/script>|<style[\s\S]*?<\/style>/g, ' ').replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ');
  const num = (s) => Number(String(s).replace(',', '.'));
  const press = text.match(/\bPresse (\d,\d)(?: (\d[\d ]*) critiques?)?/);
  const users = text.match(/\bSpectateurs (\d,\d)(?: (\d[\d ]*) notes?)?/);
  const out = {};
  if (press) out.press = { score: num(press[1]), count: press[2] ? Number(press[2].replace(/ /g, '')) : null };
  if (users) out.users = { score: num(users[1]), count: users[2] ? Number(users[2].replace(/ /g, '')) : null };
  return out;
}

const VERSIONS = { DUBBED: 'VF', LOCAL: 'VF', ORIGINAL: 'VO' };

// Réponse /_/showtimes → [{ theater, times: [{ at, version, format, url }] }].
// Horaires d'un résultat Allociné (VF, VOST…, format de projection, lien de réservation), triés.
function parseTimes(showtimes = {}) {
  const times = [];
  for (const [key, list] of Object.entries(showtimes || {})) {
      for (const s of list || []) {
        const st = /_st$/.test(key) ? 'VOST' : /_sme$/.test(key) ? 'VOST SME' : null;
        const format = (s.tags || []).map((t) => t.match(/^Format\.Projection\.(\w+)$/)?.[1]).find((f) => f && f !== 'Digital') || null;
        times.push({
          at: s.startsAt,
          version: st || VERSIONS[s.diffusionVersion] || 'VO',
          format: format === 'ThreeD' ? '3D' : format,
          url: s.data?.ticketing?.find((t) => t.type === 'DESKTOP')?.urls?.[0] || s.data?.ticketing?.[0]?.urls?.[0] || null,
        });
      }
  }
  return times.sort((a, b) => a.at.localeCompare(b.at));
}

export function parseShowtimes(results = []) {
  return results.map((r) => {
    const times = parseTimes(r.showtimes);
    const t = r.theater || {};
    return {
      theater: { id: t.internalId, name: (t.name || '').trim(), address: t.location?.address || '', city: t.location?.city || '', zip: t.location?.zip || '' },
      times,
    };
  }).filter((x) => x.times.length);
}

// Programme d'une salle : un élément par film, avec ses horaires.
export function parseProgram(results = []) {
  return results.map((r) => {
    const m = r.movie || {};
    const year = m.releases?.map((x) => x.releaseDate?.date).find(Boolean)?.slice(0, 4) || m.data?.productionYear || null;
    return {
      title: m.title || '',
      original: m.originalTitle || '',
      year: year ? Number(year) : null,
      runtime: m.runtime || '',
      genres: (m.genres || []).map((g) => g.translate).filter(Boolean).slice(0, 2),
      poster: m.poster?.url || null,
      times: parseTimes(r.showtimes),
    };
  }).filter((x) => x.title && x.times.length);
}

// Liste des cinémas d'une page « cinémas près de » : identifiant, nom, adresse.
export function parseTheaters(html) {
  const unescape = (v) => v.replace(/&quot;/g, '"').replace(/&#0?39;/g, "'").replace(/&amp;/g, '&');
  return String(html).split('class="theater-card').slice(1).map((card) => {
    const data = card.match(/data-theater="([^"]+)"/);
    let info = null;
    try { info = data && JSON.parse(unescape(data[1])); } catch { /* carte illisible */ }
    const address = unescape(card.match(/<address[^>]*>([^<]*)<\/address>/)?.[1] || '').replace(/\s+/g, ' ').trim();
    return info?.id ? { id: info.id, name: String(info.name).trim(), address } : null;
  }).filter(Boolean);
}

export function createAllocine() {
  const idCache = memo(30 * DAY, 5000);
  const ratingCache = memo(DAY);
  const showCache = memo(3 * 3600_000, 500);
  const cityCache = memo(30 * DAY, 500);
  const theaterCache = memo(7 * DAY, 200);
  const programCache = memo(3 * 3600_000, 300);

  const allocineId = ({ media = 'movie', id, title, original, year }) => idCache(`${media}/${id}`, async () => {
    const titles = [...new Set([title, original].filter(Boolean))];
    return (await fromWikidata(media, id).catch(() => null)) || (await fromSearch(media, titles, year).catch(() => null));
  });

  async function ratings(q) {
    const aid = await allocineId(q);
    if (!aid) return null;
    const url = q.media === 'tv' ? `${BASE}/series/ficheserie_gen_cserie=${aid}.html` : `${BASE}/film/fichefilm_gen_cfilm=${aid}.html`;
    return ratingCache(url, async () => {
      const r = parseRatings(await get(url, 'html'));
      return r.press || r.users ? { ...r, url, id: aid } : { url, id: aid };
    });
  }

  const cities = (q) => cityCache(strip(q), async () => {
    const d = await get(`${BASE}/_/localization_city/${encodeURIComponent(q)}`);
    return (d.values?.cities || []).map((c) => c.node).filter(Boolean).slice(0, 8).map((c) => ({ id: c.id, name: c.name, zip: c.zip }));
  });

  // Ville Allociné la plus proche d'une position (commune via geo.api.gouv.fr, service public gratuit sans clé).
  async function cityAt(lat, lon) {
    const res = await fetch(`https://geo.api.gouv.fr/communes?lat=${lat}&lon=${lon}&fields=nom,codesPostaux&format=json`, { signal: AbortSignal.timeout(6000) });
    if (!res.ok) throw new Error(`geo.api.gouv.fr ${res.status}`);
    const [commune] = await res.json();
    if (!commune) return null;
    const list = await cities(commune.nom);
    const zips = commune.codesPostaux || [];
    return list.find((c) => strip(c.name) === strip(commune.nom)) || list.find((c) => zips.includes(c.zip)) || list[0] || null;
  }

  // Cinémas près d'une ville (page publique Allociné).
  const theaters = (city) => theaterCache(String(city), async () => parseTheaters(await get(`${BASE}/salle/cinemas-pres-de-${encodeURIComponent(city)}/`, 'html')).slice(0, 30));

  // Programme d'une salle pour un jour donné.
  const program = (theater, date) => programCache(`${theater}/${date}`, async () => {
    const url = (p) => `${BASE}/_/showtimes/theater-${encodeURIComponent(theater)}/d-${date}/${p > 1 ? `p-${p}/` : ''}`;
    const first = await get(url(1));
    const pages = Math.min(first.pagination?.totalPages || 1, 4);
    const rest = await Promise.all(Array.from({ length: pages - 1 }, (_, i) => get(url(i + 2)).catch(() => ({ results: [] }))));
    return {
      movies: parseProgram([first, ...rest].flatMap((d) => d.results || [])),
      nextDate: first.nextDate || null,
      url: `${BASE}/seance/salle_gen_csalle=${encodeURIComponent(theater)}.html`,
    };
  });

  // Séances d'un film près d'une ville, pour un jour donné (toutes les pages).
  async function showtimes({ city, date, ...q }) {
    if (q.media === 'tv' || !city) return { theaters: [], nextDate: null };
    const aid = await allocineId(q);
    if (!aid) return { theaters: [], nextDate: null, unknown: true };
    return showCache(`${aid}/${city}/${date}`, async () => {
      const url = (p) => `${BASE}/_/showtimes/movie-${aid}/near-${encodeURIComponent(city)}/d-${date}/${p > 1 ? `p-${p}/` : ''}`;
      const first = await get(url(1));
      const pages = Math.min(first.pagination?.totalPages || 1, 4);
      const rest = await Promise.all(Array.from({ length: pages - 1 }, (_, i) => get(url(i + 2)).catch(() => ({ results: [] }))));
      const results = [first, ...rest].flatMap((d) => d.results || []);
      return { theaters: parseShowtimes(results), nextDate: first.nextDate || null, url: `${BASE}/film/fichefilm-${aid}/seances/` };
    });
  }

  return { ratings, cities, cityAt, theaters, program, showtimes, allocineId };
}
