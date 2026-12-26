// Données JustWatch : liens directs vers la fiche du titre sur chaque plateforme (Netflix, Canal+, HBO Max, Prime…),
// prix de location/achat, dates de retrait du catalogue, notes IMDb / Rotten Tomatoes et nouveautés de la semaine.
// Source : l'API GraphQL de JustWatch (non officielle, sans clé ; celle qui alimente déjà les offres TMDB).
// Recherche par titre (puis titre original), rapprochement strict sur l'identifiant TMDB.
// Les identifiants de plateforme JustWatch (packageId) sont ceux de TMDB (provider_id). En cas d'échec : rien,
// l'app retombe sur la recherche de la plateforme.

const ENDPOINT = 'https://apis.justwatch.com/graphql';
const TTL = 12 * 3600_000;
const cache = new Map();

const OFFER = `monetizationType presentationType retailPrice(language: $language) retailPriceValue currency
  availableToTime standardWebURL package { packageId clearName }
  audioLanguages subtitleLanguages videoTechnology audioTechnology`;

const QUERY = `query S($q: String!, $country: Country!, $language: Language!) {
  popularTitles(country: $country, first: 10, filter: { searchQuery: $q }) {
    edges { node {
      objectType
      content(country: $country, language: $language) {
        externalIds { tmdbId imdbId }
        scoring { imdbScore imdbVotes tomatoMeter certifiedFresh }
      }
      offers(country: $country, platform: WEB) { ${OFFER} }
    } }
  }
}`;

// Liens d'affiliation (Fnac, Leclerc…) : redirections publicitaires, pas la fiche du titre.
const AFFILIATE = /(^|\.)(awin1\.com|tradedoubler\.com|clk\.|go\.redirectingat\.com)/;
const QUALITY = { SD: 'SD', HD: 'HD', _4K: '4K' };
const INCLUDED = new Set(['FLATRATE', 'FREE', 'ADS']);

async function gql(query, variables) {
  const res = await fetch(ENDPOINT, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ query, variables }),
    signal: AbortSignal.timeout(10_000),
  });
  if (!res.ok) throw new Error(`JustWatch ${res.status}`);
  const json = await res.json();
  if (json.errors?.length) throw new Error(`JustWatch ${json.errors[0].message}`);
  return json.data;
}

export function cleanUrl(raw) {
  let url;
  try { url = new URL(raw); } catch { return null; }
  if (AFFILIATE.test(url.hostname)) return null;
  // Paramètres de suivi (utm_*, jetons d'affiliation Apple at/ct/itsc*) : inutiles pour ouvrir la fiche.
  for (const k of [...url.searchParams.keys()]) if (/^(utm_\w+|at|ct|itscg|itsct)$/.test(k)) url.searchParams.delete(k);
  return url.href;
}

// Offres brutes JustWatch → { links, prices, leaving, specs }.
//   links   : un lien par plateforme (fiche du titre) ;
//   prices  : location/achat, prix le plus bas par plateforme et type, triés du moins cher au plus cher ;
//   leaving : date de retrait la plus tardive par plateforme incluse dans un abonnement (si annoncée) ;
//   specs   : par plateforme, meilleure qualité, langues audio et sous-titres (codes ISO 639-1), HDR, Dolby Atmos.
//             Langues souvent absentes (Netflix, Canal+…) : listes vides = inconnu, pas « aucune ».
export function cleanOffers(offers = []) {
  const links = new Map();
  const prices = new Map();
  const leaving = new Map();
  const specs = new Map();
  const rank = { SD: 0, HD: 1, '4K': 2 };
  for (const o of offers) {
    const pid = o.package?.packageId;
    if (!pid) continue;
    const sp = specs.get(pid) || specs.set(pid, { id: pid, quality: '', audio: [], subs: [], hdr: '', atmos: false }).get(pid);
    const q = QUALITY[o.presentationType];
    if (q && (!sp.quality || rank[q] > rank[sp.quality])) sp.quality = q;
    for (const l of o.audioLanguages || []) if (l && !sp.audio.includes(l)) sp.audio.push(l);
    for (const l of o.subtitleLanguages || []) if (l && !sp.subs.includes(l)) sp.subs.push(l);
    const video = o.videoTechnology || [];
    if (video.includes('DOLBY_VISION')) sp.hdr = 'Dolby Vision';
    else if (!sp.hdr && video.some((v) => /HDR/.test(v))) sp.hdr = 'HDR';
    if ((o.audioTechnology || []).includes('DOLBY_ATMOS')) sp.atmos = true;
    const url = o.standardWebURL ? cleanUrl(o.standardWebURL) : null;
    if (url && !links.has(pid)) links.set(pid, { id: pid, name: o.package.clearName, url });

    if ((o.monetizationType === 'RENT' || o.monetizationType === 'BUY') && o.retailPriceValue > 0) {
      const type = o.monetizationType === 'RENT' ? 'rent' : 'buy';
      const key = `${pid}/${type}`;
      const quality = QUALITY[o.presentationType] || o.presentationType || '';
      const prev = prices.get(key);
      const entry = prev || { id: pid, name: o.package.clearName, type, price: Infinity, currency: o.currency || 'EUR', qualities: [], url };
      if (quality && !entry.qualities.some((q) => q.quality === quality)) entry.qualities.push({ quality, price: o.retailPriceValue });
      if (o.retailPriceValue < entry.price) Object.assign(entry, { price: o.retailPriceValue, label: o.retailPrice, url: url || entry.url });
      prices.set(key, entry);
    }

    if (INCLUDED.has(o.monetizationType) && o.availableToTime) {
      const until = o.availableToTime.slice(0, 10);
      // Dates lointaines (2099…) = pas de retrait annoncé.
      if (Number(until.slice(0, 4)) < 2090 && (!leaving.has(pid) || until > leaving.get(pid).until)) {
        leaving.set(pid, { id: pid, name: o.package.clearName, until });
      }
    }
  }
  const order = { SD: 0, HD: 1, '4K': 2 };
  const sorted = [...prices.values()].map((p) => ({ ...p, qualities: p.qualities.sort((a, b) => order[a.quality] - order[b.quality]) }))
    .sort((a, b) => a.price - b.price || a.name.localeCompare(b.name));
  return { links: [...links.values()], prices: sorted, leaving: [...leaving.values()], specs: [...specs.values()] };
}

export function cleanScores(s) {
  if (!s) return null;
  const out = {};
  if (s.imdbScore) out.imdb = { score: s.imdbScore, votes: s.imdbVotes || null };
  if (s.tomatoMeter != null) out.rt = { score: s.tomatoMeter, fresh: !!s.certifiedFresh };
  return Object.keys(out).length ? out : null;
}

async function search(q, { media, id, country, language }) {
  const data = await gql(QUERY, { q, country, language });
  const edges = data?.popularTitles?.edges || [];
  const type = media === 'tv' ? 'SHOW' : 'MOVIE';
  const node = edges.map((e) => e.node).find((n) => n.objectType === type && n.content?.externalIds?.tmdbId === String(id));
  if (!node) return null;
  return { ...cleanOffers(node.offers), scores: cleanScores(node.content.scoring), imdbId: node.content.externalIds.imdbId || null };
}

const EMPTY = { links: [], prices: [], leaving: [], specs: [], scores: null, imdbId: null };

export async function findTitle({ media = 'movie', id, title, original, country = 'FR', language = 'fr' }) {
  const titles = [...new Set([title, original].filter(Boolean))];
  if (!id || !titles.length) return EMPTY;
  const key = `${media}/${id}/${country}`;
  const hit = cache.get(key);
  if (hit && Date.now() - hit.at < TTL) return hit.data;

  let data = null;
  for (const q of titles) {
    data = await search(q, { media, id, country, language });
    if (data) break;
  }
  if (cache.size > 2000) cache.delete(cache.keys().next().value);
  cache.set(key, { at: Date.now(), data: data || EMPTY });
  return data || EMPTY;
}

// Compatibilité : seulement les liens.
export const findLinks = async (opts) => (await findTitle(opts)).links;

// Plateformes du pays : packageId (= provider_id TMDB) → shortName JustWatch (« nfx », « cpd »…).
let packagesCache = null;
export async function packages(country = 'FR') {
  if (packagesCache && Date.now() - packagesCache.at < 7 * 864e5) return packagesCache.list;
  const data = await gql(`query P($country: Country!) { packages(country: $country, platform: WEB) { packageId clearName shortName } }`, { country });
  packagesCache = { at: Date.now(), list: data?.packages || [] };
  return packagesCache.list;
}

const feedQuery = (pageType) => `query N($country: Country!, $language: Language!, $date: Date!, $first: Int!, $packages: [String!], $after: String) {
  newTitles(country: $country, date: $date, first: $first, after: $after, filter: { packages: $packages }, pageType: ${pageType}) {
    pageInfo { hasNextPage endCursor }
    edges {
      newOffer(platform: WEB) { monetizationType availableToTime package { packageId clearName } }
      node {
        objectType
        ... on MovieOrShow { content(country: $country, language: $language) { title externalIds { tmdbId } } }
        ... on Season { content(country: $country, language: $language) { seasonNumber }
          show { content(country: $country, language: $language) { title externalIds { tmdbId } } } }
      }
    }
  }
}`;

// Titres arrivés tel jour sur les plateformes demandées (packageId TMDB). Un élément par titre et plateforme.
export async function newTitles({ date, providerIds = [], country = 'FR', language = 'fr', max = 200 }) {
  const all = await packages(country);
  const short = all.filter((p) => providerIds.includes(p.packageId)).map((p) => p.shortName);
  if (!short.length) return [];
  const out = [];
  let after = null;
  while (out.length < max) {
    const data = await gql(feedQuery('NEW'), { country, language, date, first: 100, packages: short, after });
    const page = data?.newTitles;
    for (const e of page?.edges || []) {
      const n = e.node;
      const season = n.objectType === 'SHOW_SEASON';
      const content = season ? n.show?.content : n.content;
      const tmdbId = Number(content?.externalIds?.tmdbId);
      if (!tmdbId) continue;
      out.push({
        media: n.objectType === 'MOVIE' ? 'movie' : 'tv',
        id: tmdbId,
        title: content.title,
        season: season ? n.content?.seasonNumber ?? null : null,
        provider: { id: e.newOffer?.package?.packageId, name: e.newOffer?.package?.clearName },
        monetization: e.newOffer?.monetizationType,
        date,
      });
    }
    if (!page?.pageInfo?.hasNextPage) break;
    after = page.pageInfo.endCursor;
  }
  return out;
}

// Titres qui quittent bientôt les plateformes demandées (page « Bientôt retirés » de JustWatch).
// Un élément par titre et plateforme, avec la date de retrait (until) ; seulement les offres incluses (abonnement).
export async function leavingTitles({ providerIds = [], country = 'FR', language = 'fr', max = 1000 }) {
  const all = await packages(country);
  const short = all.filter((p) => providerIds.includes(p.packageId)).map((p) => p.shortName);
  if (!short.length) return [];
  const date = new Date().toISOString().slice(0, 10);
  const out = [];
  let after = null;
  for (let seen = 0; seen < max;) {
    const data = await gql(feedQuery('LEAVING_SOON'), { country, language, date, first: 100, packages: short, after });
    const page = data?.newTitles;
    for (const e of page?.edges || []) {
      seen++;
      const n = e.node;
      const season = n.objectType === 'SHOW_SEASON';
      const content = season ? n.show?.content : n.content;
      const tmdbId = Number(content?.externalIds?.tmdbId);
      const until = e.newOffer?.availableToTime;
      if (!tmdbId || !until || !['FLATRATE', 'FREE', 'ADS'].includes(e.newOffer.monetizationType)) continue;
      out.push({
        media: n.objectType === 'MOVIE' ? 'movie' : 'tv',
        id: tmdbId,
        title: content.title,
        season: season ? n.content?.seasonNumber ?? null : null,
        provider: { id: e.newOffer.package?.packageId, name: e.newOffer.package?.clearName },
        until,
      });
    }
    if (!page?.pageInfo?.hasNextPage || !page.edges?.length) break;
    after = page.pageInfo.endCursor;
  }
  return out;
}

// Type écrit dans la requête : streamingCharts attend une autre énumération que popularTitles.
const chartQuery = (type) => `query C($country: Country!, $language: Language!) {
  streamingCharts(country: $country, first: 10, filter: { category: DAILY_POPULARITY_SAME_CONTENT_TYPE, objectType: ${type} }) {
    edges { streamingChartInfo { rank trend trendDifference daysInTop10 }
      node { ... on MovieOrShow { content(country: $country, language: $language) { externalIds { tmdbId } } } } }
  }
}`;
const POPULAR = `query P($country: Country!, $language: Language!, $type: ObjectType!, $packages: [String!]) {
  popularTitles(country: $country, first: 14, sortBy: TRENDING, filter: { packages: $packages, objectTypes: [$type], monetizationTypes: [FLATRATE, FREE, ADS] }) {
    edges { node { content(country: $country, language: $language) { externalIds { tmdbId } } } }
  }
}`;

// Edges JustWatch → [{ media, id, rank, days }], 10 au plus ; titres sans identifiant TMDB écartés, rangs resserrés.
export function cleanChart(edges = [], media = 'movie') {
  return edges.map((e) => ({ media, id: Number(e.node?.content?.externalIds?.tmdbId), days: e.streamingChartInfo?.daysInTop10 ?? null }))
    .filter((x) => x.id).slice(0, 10).map((x, i) => ({ ...x, rank: i + 1 }));
}

// Classement du jour en France, toutes plateformes ; avec providerIds : les titres qui montent sur ces services.
// C'est la popularité mesurée par JustWatch, pas le « Top 10 » officiel des plateformes.
export async function charts({ media = 'movie', providerIds = [], country = 'FR', language = 'fr' }) {
  const type = media === 'tv' ? 'SHOW' : 'MOVIE';
  if (!providerIds.length) {
    const data = await gql(chartQuery(type), { country, language });
    return cleanChart(data?.streamingCharts?.edges, media);
  }
  const short = (await packages(country)).filter((p) => providerIds.includes(p.packageId)).map((p) => p.shortName);
  if (!short.length) return [];
  const data = await gql(POPULAR, { country, language, type, packages: short });
  return cleanChart(data?.popularTitles?.edges, media);
}
