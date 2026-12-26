// Films du domaine public sur archive.org (collection « Feature Films », modérée) : gratuits et légaux.
// Recherche par titre (+ titre original), puis rapprochement strict : titre normalisé identique, année ±1,
// licence « domaine public » déclarée. Résultats gardés en mémoire.

const SEARCH = 'https://archive.org/advancedsearch.php';
const cache = new Map();

const norm = (s = '') =>
  s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase()
    .replace(/\s+-\s+.*$/, '') // « His Girl Friday - 1940 »
    .replace(/\(?\b(18|19|20)\d\d\b\)?/g, '') // « Nosferatu (1922) »
    .replace(/&/g, ' and ').replace(/[^a-z0-9]+/g, ' ')
    .replace(/^(the|a|an|le|la|les|l|un|une) /, '')
    .trim();

const quote = (s) => `"${s.replace(/["\\]/g, ' ')}"`;

async function search(titles, year) {
  const q = `title:(${titles.map(quote).join(' OR ')}) AND mediatype:movies AND collection:feature_films`;
  const url = new URL(SEARCH);
  url.searchParams.set('q', q);
  for (const f of ['identifier', 'title', 'year', 'downloads', 'licenseurl']) url.searchParams.append('fl[]', f);
  url.searchParams.append('sort[]', 'downloads desc');
  url.searchParams.set('rows', '30');
  url.searchParams.set('output', 'json');
  const res = await fetch(url, { signal: AbortSignal.timeout(10_000) });
  if (!res.ok) throw new Error(`archive.org ${res.status}`);
  const docs = (await res.json()).response?.docs || [];

  const wanted = new Set(titles.map(norm).filter(Boolean));
  const hit = docs.find((d) => {
    if (!String(d.licenseurl || '').includes('publicdomain')) return false;
    if (!wanted.has(norm(d.title))) return false;
    const y = Number(d.year) || Number(String(d.title).match(/\b(18|19|20)\d\d\b/)?.[0]);
    return y && Math.abs(y - year) <= 1;
  });
  return hit ? { identifier: hit.identifier, title: hit.title, url: `https://archive.org/details/${hit.identifier}` } : null;
}

export async function findArchive({ title, original, year }) {
  year = Number(year);
  const titles = [...new Set([title, original].filter(Boolean))];
  if (!titles.length || !year) return null;
  const key = `${titles.join('|')}|${year}`;
  if (!cache.has(key)) cache.set(key, search(titles, year).catch((err) => { cache.delete(key); throw err; }));
  return cache.get(key);
}
