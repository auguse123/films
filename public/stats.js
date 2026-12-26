// Bilan « Ton année ciné » (pur, testé avec node:test) à partir de la bibliothèque :
// titres vus dans l'année (seenAt, sinon date de dernière modification), par mois, genres et décennies favoris.

export const seenTime = (e) => e.seenAt || e.updatedAt || 0;

// entries : valeurs de la bibliothèque ; year : 2026 ; genreNames : { id: nom }.
export function yearInReview(entries, year, genreNames = {}) {
  const items = entries
    .filter((e) => e.seen && seenTime(e) && new Date(seenTime(e)).getFullYear() === year)
    .sort((a, b) => seenTime(b) - seenTime(a));
  const months = Array(12).fill(0);
  const genres = new Map();
  const decades = new Map();
  for (const e of items) {
    months[new Date(seenTime(e)).getMonth()]++;
    for (const g of e.genre_ids || []) if (genreNames[g]) genres.set(g, (genres.get(g) || 0) + 1);
    const y = Number(String(e.release_date || '').slice(0, 4));
    if (y) decades.set(Math.floor(y / 10) * 10, (decades.get(Math.floor(y / 10) * 10) || 0) + 1);
  }
  const top = (map) => [...map.entries()].sort((a, b) => b[1] - a[1] || a[0] - b[0]);
  const decade = top(decades)[0];
  return {
    year,
    total: items.length,
    films: items.filter((e) => (e.media || 'movie') === 'movie').length,
    series: items.filter((e) => e.media === 'tv').length,
    loved: items.filter((e) => e.rating === 'up').length,
    months,
    genres: top(genres).slice(0, 3).map(([id, count]) => ({ id, name: genreNames[id], count })),
    decade: decade ? { decade: decade[0], count: decade[1] } : null,
    ...journalStats(items),
    items,
  };
}

// ─── Journal ─────────────────────────────────────────────────────────────────
// Champs facultatifs d'une entrée vue : stars (1–5), where ('cinema', 'home' ou id TMDB d'un service),
// with (« Léa, Tom »), review (texte libre), seenAt (date de visionnage).

const people = (s) => String(s || '').split(/,|;|&|\set\s|\+/).map((x) => x.trim()).filter(Boolean);

export function journalStats(items) {
  const rated = items.filter((e) => e.stars >= 1);
  const avg = rated.length ? Math.round((rated.reduce((s, e) => s + e.stars, 0) / rated.length) * 10) / 10 : null;
  const best = rated
    .filter((e) => e.stars >= 4)
    .sort((a, b) => b.stars - a.stars || seenTime(b) - seenTime(a))
    .slice(0, 3);
  const company = new Map();
  for (const e of items) {
    for (const name of new Set(people(e.with).map((n) => n.toLocaleLowerCase('fr')))) {
      const spelled = people(e.with).find((n) => n.toLocaleLowerCase('fr') === name);
      const c = company.get(name) || company.set(name, { name: spelled, count: 0 }).get(name);
      c.count++;
    }
  }
  const companion = [...company.values()].sort((a, b) => b.count - a.count || a.name.localeCompare(b.name, 'fr'))[0];
  return {
    avgStars: avg,
    best,
    theater: items.filter((e) => e.where === 'cinema').length,
    companion: companion && companion.count >= 2 ? companion : null,
  };
}

// Entrées vues groupées par mois, du plus récent au plus ancien → [{ year, month (0–11), items }].
export function journalMonths(entries) {
  const groups = [];
  for (const e of entries.filter((x) => x.seen && seenTime(x)).sort((a, b) => seenTime(b) - seenTime(a))) {
    const d = new Date(seenTime(e));
    const last = groups.at(-1);
    if (last && last.year === d.getFullYear() && last.month === d.getMonth()) last.items.push(e);
    else groups.push({ year: d.getFullYear(), month: d.getMonth(), items: [e] });
  }
  return groups;
}

// ─── Filmographie d'un cinéaste ──────────────────────────────────────────────
// movies : films du rôle choisi ; isSeen / isAvail : (film) → booléen ; score : (film) → nombre ;
// today : 'AAAA-MM-JJ'. Sorties seulement, et assez connues (minVotes) sauf si déjà vues.
// → { total, seen, next (meilleur film non vu, disponible chez moi de préférence), nextAvail }.
export function filmography(movies, { isSeen, isAvail = () => false, score = (m) => m.vote_average || 0, today, minVotes = 50 }) {
  const ids = new Set();
  const list = movies.filter((m) => (m.media || 'movie') === 'movie' && m.release_date && m.release_date <= today
    && ((m.vote_count || 0) >= minVotes || isSeen(m)) && !ids.has(m.id) && ids.add(m.id));
  const unseen = list.filter((m) => !isSeen(m)).sort((a, b) => score(b) - score(a));
  const next = unseen.find(isAvail) || unseen[0] || null;
  return { total: list.length, seen: list.length - unseen.length, next, nextAvail: Boolean(next && isAvail(next)) };
}

// Temps de visionnage suivi par l'extension sur l'année : sessions du journal de lecture, coupures pub déjà retirées.
// → { hours, episodes, service, serviceHours, show, showCount } ; null sous une heure.
export function watchYear(sessions, year) {
  const list = sessions.filter((s) => new Date(s.updatedAt).getFullYear() === year && (s.maxPosition || 0) >= 60);
  const sec = (s) => Math.min(s.maxPosition, s.duration || s.maxPosition);
  const total = list.reduce((t, s) => t + sec(s), 0);
  if (total < 3600) return null;
  const sum = (key, val) => {
    const map = new Map();
    for (const s of list) if (key(s)) map.set(key(s), (map.get(key(s)) || 0) + val(s));
    return [...map].sort((a, b) => b[1] - a[1])[0] || [null, 0];
  };
  const [service, time] = sum((s) => s.service, sec);
  const isEpisode = (s) => s.media === 'tv' || s.episode != null || s.epNo != null;
  // Un épisode repris en plusieurs fois ne compte qu'une fois.
  const nameOf = (s) => s.name || s.title;
  const eps = new Map(list.filter(isEpisode).map((s) => [[nameOf(s), s.season ?? '', s.episode ?? s.epNo ?? s.episodeTitle ?? s.id].join('|'), nameOf(s)]));
  const perShow = new Map();
  for (const n of eps.values()) perShow.set(n, (perShow.get(n) || 0) + 1);
  const [show, showCount] = [...perShow].sort((a, b) => b[1] - a[1])[0] || [null, 0];
  return { hours: Math.round(total / 3600), episodes: eps.size, service, serviceHours: Math.round(time / 3600), show, showCount };
}
