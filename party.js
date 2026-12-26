// « Ce soir on regarde quoi ? » : soirée à plusieurs. Chacun rejoint avec un code, coche ses abonnements,
// et fait défiler la même pioche (j'aime / je passe). Seuls les titres disponibles sur les abonnements
// communs à tous comptent ; un « match » = aimé par tout le monde. État en mémoire + data/parties.json (48 h).

const TTL = 48 * 3600_000;
const INCLUDED = ['flatrate', 'free', 'ads'];
const ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'; // sans 0/O ni 1/I

export const newCode = (rand = Math.random) => Array.from({ length: 5 }, () => ALPHABET[Math.floor(rand() * ALPHABET.length)]).join('');

// Abonnements communs à tous les membres (ids TMDB).
export function commonProviders(members) {
  const lists = Object.values(members || {}).map((m) => new Set(m.providers || []));
  if (!lists.length) return [];
  return [...lists[0]].filter((id) => lists.every((s) => s.has(id)));
}

export const playable = (item, common) => item.providers.some((id) => common.includes(id));

// Titres aimés par tous (au moins deux membres) et disponibles sur un abonnement commun, dans l'ordre de la pioche.
export function matchesOf(party) {
  const names = Object.keys(party.members || {});
  if (names.length < 2) return [];
  const common = commonProviders(party.members);
  return party.deck.filter((item) => playable(item, common) && names.every((n) => party.votes?.[n]?.[item.key] === true));
}

export function publicState(party) {
  const common = commonProviders(party.members);
  return {
    code: party.code,
    host: party.host,
    createdAt: party.createdAt,
    members: Object.entries(party.members).map(([name, m]) => ({ name, providers: m.providers, voted: Object.keys(party.votes[name] || {}).length })),
    common,
    deck: party.deck,
    votes: party.votes,
    matches: matchesOf(party).map((m) => m.key),
  };
}

export function createParty({ tmdb, readJson, writeJson, region = 'FR' }) {
  const parties = new Map();
  let loaded = false;
  const get = async (p, params = {}) => {
    const r = await tmdb(p, new URLSearchParams(params));
    return r.status === 200 ? JSON.parse(r.body) : null;
  };

  async function load() {
    if (loaded) return;
    loaded = true;
    for (const p of Object.values(await readJson('parties.json', {}))) if (Date.now() - p.createdAt < TTL) parties.set(p.code, p);
  }
  const save = () => writeJson('parties.json', Object.fromEntries(parties));

  // Pioche : films et séries populaires et bien notés, disponibles sur au moins un des abonnements de l'hôte.
  async function buildDeck(providerIds) {
    const ids = providerIds.filter((id) => id > 0);
    const common = { with_watch_providers: ids.join('|'), with_watch_monetization_types: 'flatrate|free|ads', watch_region: region, 'vote_count.gte': '800', 'vote_average.gte': '6.8', sort_by: 'popularity.desc' };
    const pages = await Promise.all([
      ...[1, 2, 3].map((page) => get('discover/movie', { ...common, page, without_genres: '16,10751,10770' }).then((d) => (d?.results || []).map((r) => ({ ...r, media: 'movie' })))),
      ...[1, 2].map((page) => get('discover/tv', { ...common, 'vote_count.gte': '300', page, without_genres: '16,10751,10762,10763,10764,10766,10767' }).then((d) => (d?.results || []).map((r) => ({ ...r, media: 'tv' })))),
    ]);
    // Films et séries mêlés, pioche mélangée (graine fixe : même ordre pour tous).
    const all = pages.flat();
    const deck = [];
    for (let i = 0; i < all.length; i += 8) {
      const batch = await Promise.all(all.slice(i, i + 8).map(async (r) => {
        const wp = (await get(`${r.media}/${r.id}/watch/providers`))?.results?.[region] || {};
        const providers = [...new Set(INCLUDED.flatMap((k) => (wp[k] || []).map((p) => p.provider_id)))];
        if (!providers.length) return null;
        return {
          key: `${r.media}:${r.id}`, media: r.media, id: r.id, title: r.title || r.name, overview: r.overview,
          poster_path: r.poster_path, backdrop_path: r.backdrop_path, release_date: r.release_date || r.first_air_date || '',
          vote_average: r.vote_average, vote_count: r.vote_count, genre_ids: r.genre_ids, providers,
        };
      }));
      deck.push(...batch.filter(Boolean));
    }
    const unique = [...new Map(deck.map((d) => [d.key, d])).values()];
    for (let i = unique.length - 1; i > 0; i--) {
      const j = (i * 7919 + 13) % (i + 1);
      [unique[i], unique[j]] = [unique[j], unique[i]];
    }
    return unique;
  }

  async function create({ name, providers = [] }) {
    await load();
    const member = String(name || 'Moi').trim().slice(0, 30) || 'Moi';
    let code;
    do code = newCode(); while (parties.has(code));
    const party = { code, host: member, createdAt: Date.now(), members: { [member]: { providers } }, votes: { [member]: {} }, deck: await buildDeck(providers) };
    parties.set(code, party);
    await save();
    return publicState(party);
  }

  async function find(code) {
    await load();
    const party = parties.get(String(code || '').toUpperCase());
    if (!party || Date.now() - party.createdAt > TTL) return null;
    return party;
  }

  async function join(code, { name, providers = [] }) {
    const party = await find(code);
    if (!party) return null;
    const member = String(name || '').trim().slice(0, 30);
    if (!member) throw new Error('Prénom requis');
    party.members[member] = { providers: providers.map(Number).filter(Number.isFinite) };
    party.votes[member] ||= {};
    await save();
    return publicState(party);
  }

  async function vote(code, { name, key, like }) {
    const party = await find(code);
    if (!party || !party.members[name]) return null;
    if (!party.deck.some((d) => d.key === key)) throw new Error('Titre inconnu');
    party.votes[name][key] = Boolean(like);
    await save();
    return publicState(party);
  }

  return { create, join, vote, state: async (code) => { const p = await find(code); return p && publicState(p); } };
}
