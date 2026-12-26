// Palmarès d'un film ou d'une série : prix reçus selon Wikidata (lien TMDB → élément Wikidata → P166 « distinction reçue »).
// Les grandes familles (Cannes, Oscars, César, Venise, Berlin, Golden Globes, BAFTA, Emmy…) sont regroupées et triées
// par prestige ; le reste est seulement compté. Tout est en cache (les palmarès changent rarement).

const DAY = 864e5;

// Ordre = prestige. `one` / `many` : libellé du groupe ; `top` : prix phare affiché tel quel (Palme d'or, Lion d'or…).
export const FAMILIES = [
  { id: 'palme', test: /^palme d'or\b/i, one: "Palme d'or", many: "Palme d'or" },
  { id: 'oscar', test: /^oscars?\b/i, one: 'Oscar', many: 'Oscars' },
  { id: 'cannes', test: /festival de cannes|^grand prix \(festival|^prix (du jury|de la mise en scène|d'interprétation|du scénario)( masculine| féminine)?$|^caméra d'or|^prix d'interprétation/i, one: 'Prix à Cannes', many: 'prix à Cannes' },
  { id: 'cesar', test: /^césars?\b/i, one: 'César', many: 'César' },
  { id: 'lion', test: /lion d'or|^lion d'argent|mostra de venise|^coupe volpi/i, one: 'Prix à Venise', many: 'prix à Venise' },
  { id: 'ours', test: /ours d'(or|argent)|berlinale/i, one: 'Prix à Berlin', many: 'prix à Berlin' },
  { id: 'globe', test: /^golden globes?\b/i, one: 'Golden Globe', many: 'Golden Globes' },
  { id: 'bafta', test: /british academy (film|television)|^bafta/i, one: 'BAFTA', many: 'BAFTA' },
  { id: 'emmy', test: /emmy/i, one: 'Emmy', many: 'Emmys' },
  { id: 'europe', test: /prix du cinéma européen|european film award/i, one: 'Prix du cinéma européen', many: 'prix du cinéma européen' },
  { id: 'lumieres', test: /^prix lumières/i, one: 'Prix Lumières', many: 'prix Lumières' },
  { id: 'sundance', test: /sundance/i, one: 'Prix à Sundance', many: 'prix à Sundance' },
];

// Prix phares : affichés par leur nom, avant le décompte de la famille.
const HEADLINES = [/^palme d'or$/i, /^oscar du meilleur film$/i, /^césar du meilleur film$/i, /^lion d'or$/i, /^ours d'or$/i, /^grand prix du festival de cannes$/i];

const clean = (s) => String(s || '').replace(/\s+/g, ' ').trim();

// Parcours cinéphiles : lauréats d'un grand prix (élément Wikidata du prix).
export const PARCOURS = [
  { id: 'palme', award: 'Q179808', label: "Palmes d'or", desc: 'Festival de Cannes, depuis 1939' },
  { id: 'oscar', award: 'Q102427', label: 'Oscars du meilleur film', desc: 'Académie des Oscars, depuis 1929' },
  { id: 'lion', award: 'Q209459', label: "Lions d'or", desc: 'Mostra de Venise, depuis 1949' },
  { id: 'ours', award: 'Q154590', label: "Ours d'or", desc: 'Berlinale, depuis 1951' },
  { id: 'cesar', award: 'Q645595', label: 'César du meilleur film', desc: 'Académie des César, depuis 1976' },
];

const wdNum = (b, k) => (b[k]?.value ? Number(b[k].value) : null);
const wdYear = (b, k) => (b[k]?.value ? Number(String(b[k].value).slice(0, 4)) || null : null);
const wdLabel = (b, k) => { const s = clean(b[k]?.value); return s && !/^Q\d+$/.test(s) ? s : ''; };

// Lauréats → [{ id (TMDB), year, title }], un par film (année de remise la plus ancienne), du plus récent au plus ancien.
export function summarizeCanon(bindings = []) {
  const byId = new Map();
  for (const b of bindings) {
    const id = wdNum(b, 'tmdb');
    if (!id) continue;
    const year = wdNum(b, 'year');
    const cur = byId.get(id);
    if (!cur) byId.set(id, { id, year, title: wdLabel(b, 'l') });
    else if (year && (!cur.year || year < cur.year)) cur.year = year;
  }
  return [...byId.values()].sort((a, b) => (b.year || 0) - (a.year || 0) || a.id - b.id);
}

// Origines d'un titre : œuvres dont il est tiré (P144), titres tirés de lui, autres adaptations de la même œuvre.
// → { sources: [{ label, kind, author, year, media, id }], derived: [...], siblings: [...] } (media/id : TMDB, si connu).
export function summarizeOrigins(bindings = []) {
  const out = { source: new Map(), derived: new Map(), sibling: new Map() };
  for (const b of bindings) {
    const map = out[b.rel?.value];
    const item = b.item?.value;
    if (!map || !item) continue;
    const movie = wdNum(b, 'tmdb');
    const tv = wdNum(b, 'tmdbTv');
    const e = map.get(item) || map.set(item, {
      label: wdLabel(b, 'itemLabel'), kind: '', author: '', year: null,
      media: movie ? 'movie' : tv ? 'tv' : null, id: movie || tv || null,
    }).get(item);
    const year = wdYear(b, 'date');
    if (year && (!e.year || year < e.year)) e.year = year;
    if (!e.kind) e.kind = wdLabel(b, 'kindLabel');
    if (!e.author) e.author = wdLabel(b, 'authorLabel');
  }
  const list = (m) => [...m.values()].filter((e) => e.label).sort((a, b) => (a.year || 9999) - (b.year || 9999));
  const sources = list(out.source);
  const known = new Set(sources.filter((s) => s.id).map((s) => `${s.media}:${s.id}`));
  // Autres versions : seulement des films / séries connus de TMDB, sans répéter une source.
  const titles = (m) => list(m).filter((e) => e.id && !known.has(`${e.media}:${e.id}`));
  const derived = titles(out.derived);
  const seen = new Set(derived.map((e) => `${e.media}:${e.id}`));
  return { sources, derived, siblings: titles(out.sibling).filter((e) => !seen.has(`${e.media}:${e.id}`)) };
}

// Lignes SPARQL → { families: [{ id, label, count, year, items: [{ label, year }], headline }], others }.
export function summarizeAwards(bindings = []) {
  const seen = new Set();
  const rows = [];
  for (const b of bindings) {
    const label = clean(b.awardLabel?.value);
    const year = b.year?.value ? Number(b.year.value) : null;
    // Libellé non traduit (Q12345) : inutilisable.
    if (!label || /^Q\d+$/.test(label)) continue;
    const key = `${label}|${year || ''}`;
    if (seen.has(key)) continue;
    seen.add(key);
    rows.push({ label: label[0].toUpperCase() + label.slice(1), year });
  }
  const families = [];
  let others = 0;
  for (const row of rows) {
    const f = FAMILIES.find((x) => x.test.test(row.label));
    if (!f) { others++; continue; }
    let group = families.find((g) => g.id === f.id);
    if (!group) families.push(group = { id: f.id, family: f, items: [] });
    group.items.push(row);
  }
  const rank = (id) => FAMILIES.findIndex((f) => f.id === id);
  return {
    families: families.sort((a, b) => rank(a.id) - rank(b.id)).map(({ id, family, items }) => {
      items.sort((a, b) => (a.year || 0) - (b.year || 0) || a.label.localeCompare(b.label, 'fr'));
      const headline = items.find((it) => HEADLINES.some((re) => re.test(it.label)))?.label || null;
      const years = items.map((it) => it.year).filter(Boolean);
      return {
        id,
        label: items.length > 1 ? family.many : family.one,
        count: items.length,
        year: years.length ? Math.min(...years) : null,
        headline,
        items,
      };
    }),
    others,
  };
}

async function sparql(query) {
  const res = await fetch(`https://query.wikidata.org/sparql?format=json&query=${encodeURIComponent(query)}`, {
    headers: { 'user-agent': 'Films/1.0 (application locale)', accept: 'application/sparql-results+json' },
    signal: AbortSignal.timeout(12000),
  });
  if (!res.ok) throw new Error(`Wikidata ${res.status}`);
  return (await res.json()).results?.bindings || [];
}

export function createAwards() {
  const cache = new Map();
  let canon = null; // { at, value }
  let canonP = null;

  // Une requête après l'autre : Wikidata limite les rafales.
  async function fetchCanon() {
    const value = [];
    for (const p of PARCOURS) {
      const rows = await sparql(`SELECT ?tmdb ?year ?l WHERE {
        ?f p:P166 ?st. ?st ps:P166 wd:${p.award}. ?f wdt:P4947 ?tmdb.
        OPTIONAL { ?st pq:P585 ?t. BIND(YEAR(?t) AS ?year) }
        OPTIONAL { ?f rdfs:label ?l. FILTER(LANG(?l) = "fr") }
      }`).catch(() => null);
      value.push({ id: p.id, label: p.label, desc: p.desc, films: rows ? summarizeCanon(rows) : [], error: !rows });
    }
    return value;
  }

  async function fetchOrigins(media, id) {
    const prop = media === 'tv' ? 'P4983' : 'P4947';
    return summarizeOrigins(await sparql(`SELECT ?rel ?item ?itemLabel ?kindLabel ?authorLabel ?tmdb ?tmdbTv ?date WHERE {
      ?f wdt:${prop} "${Number(id)}".
      { ?f wdt:P144 ?item. BIND("source" AS ?rel) OPTIONAL { ?item wdt:P31 ?kind } OPTIONAL { ?item wdt:P50 ?author } }
      UNION { ?item wdt:P144 ?f. BIND("derived" AS ?rel) }
      UNION { ?f wdt:P144 ?src. ?item wdt:P144 ?src. FILTER(?item != ?f) BIND("sibling" AS ?rel) }
      OPTIONAL { ?item wdt:P4947 ?tmdb } OPTIONAL { ?item wdt:P4983 ?tmdbTv } OPTIONAL { ?item wdt:P577 ?date }
      SERVICE wikibase:label { bd:serviceParam wikibase:language "fr,en". }
    } LIMIT 400`));
  }

  const cached = async (key, load) => {
    const hit = cache.get(key);
    if (hit && Date.now() - hit.at < 7 * DAY) return hit.value;
    const value = await load();
    if (cache.size > 3000) cache.delete(cache.keys().next().value);
    cache.set(key, { at: Date.now(), value });
    return value;
  };

  async function fetchAwards(media, id) {
    const prop = media === 'tv' ? 'P4983' : 'P4947';
    const query = `SELECT ?awardLabel ?year WHERE {
      ?i wdt:${prop} "${Number(id)}".
      ?i p:P166 ?st. ?st ps:P166 ?award.
      OPTIONAL { ?st pq:P585 ?t. BIND(YEAR(?t) AS ?year) }
      SERVICE wikibase:label { bd:serviceParam wikibase:language "fr,en". }
    }`;
    const res = await fetch(`https://query.wikidata.org/sparql?format=json&query=${encodeURIComponent(query)}`, {
      headers: { 'user-agent': 'Films/1.0 (application locale)', accept: 'application/sparql-results+json' },
      signal: AbortSignal.timeout(8000),
    });
    if (!res.ok) throw new Error(`Wikidata ${res.status}`);
    return summarizeAwards((await res.json()).results?.bindings);
  }

  return {
    // Tous les parcours d'un coup (gardés 7 jours ; un parcours en erreur est retenté au prochain appel).
    async canon() {
      if (canon && Date.now() - canon.at < 7 * DAY && !canon.value.some((p) => p.error)) return canon.value;
      canonP ||= fetchCanon().then((value) => { canon = { at: Date.now(), value }; return value; }).finally(() => { canonP = null; });
      return canonP;
    },
    origins(media, id) {
      return cached(`origins:${media === 'tv' ? 'tv' : 'movie'}:${Number(id)}`, () => fetchOrigins(media, id));
    },
    async get(media, id) {
      const key = `${media === 'tv' ? 'tv' : 'movie'}:${Number(id)}`;
      const hit = cache.get(key);
      if (hit && Date.now() - hit.at < 7 * DAY) return hit.value;
      const value = await fetchAwards(media, id);
      if (cache.size > 3000) cache.delete(cache.keys().next().value);
      cache.set(key, { at: Date.now(), value });
      return value;
    },
  };
}
