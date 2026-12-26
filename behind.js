// Coulisses d'un film ou d'une série : sections « Production », « Tournage », « Accueil »… de l'article Wikipédia FR.
// Lien TMDB → élément Wikidata (P4947 film, P4983 série) → article fr.wikipedia.org → texte brut (API extracts).
// Extraits courts, avec lien vers l'article (licence CC BY-SA). Rien si l'article n'existe pas en français.

const DAY = 864e5;
const UA = { 'user-agent': 'Films/1.0 (application locale)' };

// Sections gardées (titre de niveau 2 ou 3) et sous-sections écartées (palmarès déjà affiché, listes, renvois).
const KEEP = /^(production|genèse|développement|conception|écriture|scénario|réalisation|tournage|lieux de tournage|création|fabrication|effets spéciaux|musique|bande originale|accueil|réception|box-office|autour d[ue] (film|la série)|anecdotes?|analyse|thèmes?|postérité|héritage|influences?|controverses?|polémiques?)\b/i;
const DROP = /^(distinctions|récompenses|nominations|prix|notes|références|sources|liens|bibliographie|articles connexes|voir aussi|fiche technique|distribution|synopsis|épisodes|saisons|diffusion|sorties?( internationales)?|audiences?|vidéographie|produits dérivés)\b/i;
const MAX_SECTIONS = 4;
const MAX_CHARS = 1400;

// Texte brut d'un article (« == Titre == ») → [{ title, blocks: [{ heading, paras }] }], sections utiles seulement.
export function pickSections(extract = '', { maxSections = MAX_SECTIONS, maxChars = MAX_CHARS } = {}) {
  const nodes = [];
  let cur = null;
  for (const raw of String(extract).split('\n')) {
    const line = raw.trim();
    const h = line.match(/^(={2,6})\s*(.+?)\s*=+$/);
    if (h) {
      cur = { level: h[1].length, title: h[2], paras: [] };
      nodes.push(cur);
    } else if (cur && line.length >= 40) {
      cur.paras.push(line.replace(/ \((en|de|it|es|ja|ko)\)(?=[\s,.;:)])/g, '')); // renvois vers les autres Wikipédia
    }
  }

  const out = [];
  for (let i = 0; i < nodes.length && out.length < maxSections; i++) {
    const n = nodes[i];
    if (n.level > 3 || !KEEP.test(n.title) || DROP.test(n.title) || /détail|par pays|hebdomadaire/i.test(n.title)) continue;
    // La section et ses sous-sections (jusqu'au prochain titre de même niveau ou plus haut).
    const blocks = [{ heading: '', paras: n.paras }];
    let j = i + 1;
    let skip = 0; // niveau d'une sous-section écartée, pour sauter aussi ses enfants
    for (; j < nodes.length && nodes[j].level > n.level; j++) {
      const c = nodes[j];
      if (skip && c.level > skip) continue;
      skip = DROP.test(c.title) ? c.level : 0;
      if (skip) continue;
      // Sous-sous-sections : fondues dans leur sous-section (un seul intertitre par partie).
      if (c.level > n.level + 1 && blocks.length > 1) blocks.at(-1).paras.push(...c.paras);
      else blocks.push({ heading: c.title, paras: [...c.paras] });
    }
    i = j - 1;
    // Un aperçu de chaque partie : budget partagé, au paragraphe près (le premier est raccourci s'il dépasse).
    const parts = blocks.filter((b) => b.paras.length);
    const budget = Math.max(350, Math.floor(maxChars / Math.max(1, parts.length)));
    let more = false;
    const kept = parts.map((b) => {
      let left = budget;
      const paras = [];
      for (const p of b.paras) {
        if (p.length <= left) { paras.push(p); left -= p.length; continue; }
        if (!paras.length) paras.push(`${p.slice(0, left).replace(/\s+\S*$/, '')}…`);
        more = true;
        break;
      }
      return { heading: b.heading, paras };
    });
    if (kept.length) out.push({ title: n.title, blocks: kept, more });
  }
  return out;
}

async function getJson(url, headers = {}) {
  const res = await fetch(url, { headers: { ...UA, ...headers }, signal: AbortSignal.timeout(12000) });
  if (!res.ok) throw new Error(`${new URL(url).hostname} ${res.status}`);
  return res.json();
}

export function createBehind() {
  const cache = new Map();

  async function article(media, id) {
    const prop = media === 'tv' ? 'P4983' : 'P4947';
    const q = `SELECT ?a WHERE { ?f wdt:${prop} "${Number(id)}". ?a schema:about ?f; schema:isPartOf <https://fr.wikipedia.org/>. } LIMIT 1`;
    const d = await getJson(`https://query.wikidata.org/sparql?format=json&query=${encodeURIComponent(q)}`, { accept: 'application/sparql-results+json' });
    return d.results?.bindings?.[0]?.a?.value || null;
  }

  async function fetchBehind(media, id) {
    const url = await article(media, id);
    if (!url) return { url: null, sections: [] };
    const title = decodeURIComponent(url.split('/wiki/')[1] || '');
    const params = new URLSearchParams({ action: 'query', prop: 'extracts', explaintext: '1', redirects: '1', titles: title, format: 'json', formatversion: '2' });
    const d = await getJson(`https://fr.wikipedia.org/w/api.php?${params}`);
    return { url, sections: pickSections(d.query?.pages?.[0]?.extract || '') };
  }

  async function get(media, id) {
    const key = `${media}/${id}`;
    const hit = cache.get(key);
    if (hit && Date.now() - hit.at < 7 * DAY) return hit.value;
    const value = await fetchBehind(media, id);
    if (cache.size > 500) cache.delete(cache.keys().next().value);
    cache.set(key, { at: Date.now(), value });
    return value;
  }

  return { get };
}
