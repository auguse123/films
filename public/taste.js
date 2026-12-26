// Goûts croisés : moi seul ou un groupe (moi + Léa…). Fonctions pures, testées avec node:test.
//
// Membre : { id, name, lib } — lib = bibliothèque { 'movie:27205': entrée }.
// Entrée : { media, id, title, release_date, genre_ids, original_language?, seen, watchlist?, rating ('up' | 'down' | null),
//            stars (sur 5, demi-étoiles : notée dans l'appli ou importée de Letterboxd / IMDb / Trakt) ?, seenAt | watchedAt | updatedAt }.
// Membre « Moi » : aussi signals = { [clé]: signaux implicites } (voir « Apprentissage » plus bas).

export const ME = 'me';
const keyOf = (m) => `${m.media || 'movie'}:${m.id}`;
const yearOf = (m) => Number(String(m.release_date || m.year || '').slice(0, 4)) || 0;
const decadeOf = (m) => { const y = yearOf(m); return y ? Math.floor(y / 10) * 10 : 0; };
const timeOf = (e) => e.seenAt || e.watchedAt || e.updatedAt || 0;

// Poids d'un avis : 5 étoiles = +2, 4-4,5 = +1,3, J'aime (ou 3,5) = +1, 3 = 0, 2,5 = −0,5, Je n'aime pas (ou 2 et moins) = −1,5.
export function weightOf(e) {
  if (!e) return 0;
  const s = Number(e.stars) || 0;
  let w = !s ? 0 : s >= 4.75 ? 2 : s >= 4 ? 1.3 : s >= 3.5 ? 1 : s >= 3 ? 0 : s >= 2.5 ? -0.5 : -1.5;
  if (e.rating === 'up') w = Math.max(w, 1);
  if (e.rating === 'down') w = Math.min(w, -1.5);
  return w;
}

const rated = (lib) => Object.entries(lib || {}).map(([key, e]) => ({ key, e, w: weightOf(e) })).filter((x) => x.w);
export const hasTaste = (lib) => rated(lib).length > 0;

// Films « graines » d'un membre : les mieux notés puis les plus récents (recommandations TMDB de chacun),
// et quelques films détestés (ce qu'ils recommandent est pénalisé).
// Avec signals : jusqu'à `implicitLimit` envies récentes (À voir, bande-annonce regardée…) en plus, au poids réduit,
// et les « Pas pour moi » récents parmi les rejets.
export function seedsOf(lib, { limit = 20, negLimit = 8, signals = null, implicitLimit = 5 } = {}) {
  const all = rated(lib).filter((x) => x.e.media !== 'tv' || x.e.id);
  const pos = all.filter((x) => x.w > 0).sort((a, b) => b.w - a.w || timeOf(b.e) - timeOf(a.e));
  const best = pos.slice(0, Math.ceil(limit * 0.6));
  const recent = pos.slice(best.length).sort((a, b) => timeOf(b.e) - timeOf(a.e)).slice(0, limit - best.length);
  const neg = all.filter((x) => x.w < 0).sort((a, b) => timeOf(b.e) - timeOf(a.e)).slice(0, negLimit);
  const seed = (x) => ({ key: x.key, media: x.e.media || 'movie', id: x.e.id, title: x.e.title, w: x.w });
  const out = { pos: [...best, ...recent].map(seed), neg: neg.map(seed) };
  if (!signals && !Object.values(lib || {}).some((e) => e.watchlist || e.follow)) return out;
  const imp = examplesOf(lib, signals || {}).filter((x) => !x.explicit && x.m.id);
  const pick = (xs, n) => xs.sort((a, b) => Math.abs(b.w) * b.c - Math.abs(a.w) * a.c || a.key.localeCompare(b.key)).slice(0, n)
    .map((x) => ({ key: x.key, media: x.m.media || 'movie', id: x.m.id, title: x.m.title, w: Math.round(x.w * 50) / 100, implicit: true }));
  out.pos.push(...pick(imp.filter((x) => x.w >= 0.4), implicitLimit));
  out.neg.push(...pick(imp.filter((x) => x.w <= -0.5), 4));
  return out;
}

// Affinités d'un membre : moyenne des poids par genre, décennie, langue originale, réalisateur
// (rétrécie vers 0 quand il y a peu de films). details : { [clé]: { original_language, directors: [noms] } }.
export function affinitiesOf(lib, details = {}) {
  const acc = { genre: {}, decade: {}, lang: {}, director: {} };
  const add = (dim, v, w) => { if (v === undefined || v === null || v === '' || v === 0) return; const a = (acc[dim][v] ||= [0, 0]); a[0] += w; a[1]++; };
  for (const { key, e, w } of rated(lib)) {
    for (const g of (e.genre_ids || []).slice(0, 3)) add('genre', g, w);
    add('decade', decadeOf(e), w);
    const d = details[key] || {};
    add('lang', d.original_language || e.original_language, w);
    for (const name of d.directors || e.directors || []) add('director', name, w);
  }
  const shrink = { genre: 3, decade: 3, lang: 3, director: 1 };
  return Object.fromEntries(Object.entries(acc).map(([dim, m]) => [dim,
    Object.fromEntries(Object.entries(m).map(([v, [sum, n]]) => [v, sum / (n + shrink[dim])]))]));
}

// Proximité d'un film avec les affinités (sans les recommandations). directors : réalisateurs du film s'ils sont connus.
export function affinityScore(aff, m, directors = []) {
  const gs = (m.genre_ids || []).slice(0, 3);
  const g = gs.length ? gs.reduce((s, x) => s + (aff.genre[x] || 0), 0) / gs.length : 0;
  const d = aff.decade[decadeOf(m)] || 0;
  const l = aff.lang[m.original_language] || 0;
  const dir = directors.length ? Math.max(...directors.map((x) => aff.director[x] || 0)) : 0;
  return 0.5 * g + 0.2 * d + 0.25 * l + 0.6 * dir;
}

// Note en étoiles et pouces restent d'accord : 3,5 et plus = J'aime, 2 et moins = Je n'aime pas, entre les deux = neutre.
// starsPatch(null) retire l'avis. thumbPatch : le pouce déjà « allumé » (par lui ou par les étoiles) retire l'avis ;
// sinon il garde les étoiles si elles vont dans son sens.
export function starsPatch(stars) {
  const s = Math.round(Number(stars) * 2) / 2;
  if (!s || s < 0.5) return { stars: null, rating: null };
  const v = Math.min(5, s);
  return { stars: v, rating: v >= 3.5 ? 'up' : v <= 2 ? 'down' : null, seen: true };
}
export function thumbPatch(e = {}, thumb) {
  const w = weightOf(e);
  if ((thumb === 'up' && w > 0) || (thumb === 'down' && w < 0)) return { rating: null, stars: null };
  const keep = e.stars && (thumb === 'up' ? e.stars >= 3.5 : e.stars <= 2.5);
  return { rating: thumb, stars: keep ? e.stars : null, seen: true };
}

// Déjà vu, rejeté ou écarté (« Pas pour moi ») par au moins un membre.
export const seenByAny = (members, key) => members.some((p) => {
  const e = p.lib?.[key];
  return e?.seen || weightOf(e) < 0 || !!p.signals?.[key]?.pass;
});

// ─── Apprentissage : notes explicites + signaux implicites ────────────────────
//
// Signaux (moi seul) : { [clé]: { media, id, title, genre_ids, release_date, original_language,
//   opens (fiche ouverte), trailer (bande-annonce lancée), watched (regardée longtemps dans le Zapping),
//   skips (zappée en quelques secondes), pass (« Pas pour moi »), asked (passé sans avis dans « Affiner mes goûts »), at } }.
// Caractéristiques (details) : { [clé]: { original_language, directors: [noms], cast: [noms], keywords: [ids], runtime } }.
//
// Chaque titre devient un exemple (poids, confiance) ; le profil est la moyenne pondérée des poids par
// caractéristique, rétrécie vers 0 tant qu'il y a peu d'exemples : plus on note, plus il s'affine.

const DAY = 864e5;
// Une note compte pleinement l'année où elle est donnée, puis garde au moins 40 % de son poids (demi-vie un an).
const explicitConf = (t, now) => (t ? 0.4 + 0.6 * 0.5 ** (Math.max(0, now - t) / (365 * DAY)) : 0.7);
// Un signal implicite est une envie passagère : demi-vie 60 jours, et moitié moins fiable qu'une note.
const implicitConf = (t, now) => 0.5 * (t ? 0.5 ** (Math.max(0, now - t) / (60 * DAY)) : 0.5);
const inProgress = (e) => Object.values(e.progress || {}).some((l) => l.length);
const isExplicit = (e) => !!(e && (e.stars || e.rating));

// Poids implicite (-1 à 1) : À voir +0,5, série en cours +0,8, vu sans avis +0,25, fiche ouverte +0,12 (trois fois au plus),
// bande-annonce +0,25, regardée dans le Zapping +0,35, zappée −0,15 ; « Pas pour moi » = −1.
export function implicitWeight(e = {}, s = {}) {
  if (s.pass) return -1;
  let w = 0;
  if (e.watchlist) w += 0.5;
  if (e.follow || inProgress(e)) w += 0.8;
  else if (e.seen) w += 0.25;
  w += 0.12 * Math.min(s.opens || 0, 3);
  if (s.trailer) w += 0.25;
  w += 0.35 * Math.min(s.watched || 0, 2);
  w -= 0.15 * Math.min(s.skips || 0, 3);
  return Math.max(-1, Math.min(1, Math.round(w * 100) / 100));
}

// Exemples d'apprentissage : [{ key, m, w, c, explicit }]. Une note (même neutre, 3 étoiles) prime sur les signaux.
export function examplesOf(lib = {}, signals = {}, now = Date.now()) {
  const out = [];
  for (const key of new Set([...Object.keys(lib || {}), ...Object.keys(signals || {})])) {
    const e = lib?.[key];
    const s = signals?.[key];
    const m = { ...(s || {}), ...(e || {}) };
    if (isExplicit(e)) out.push({ key, m, w: weightOf(e), c: explicitConf(timeOf(e), now), explicit: true });
    else {
      const w = implicitWeight(e, s);
      if (w) out.push({ key, m, w, c: implicitConf(Math.max(s?.at || 0, e?.updatedAt || 0, e?.seenAt || 0), now), explicit: false });
    }
  }
  return out;
}

// Il y a de quoi recommander : au moins un avis positif ou un signal d'intérêt.
export const hasSignal = (lib, signals) => examplesOf(lib, signals).some((x) => x.w > 0);

const lengthOf = (r) => (!r ? null : r < 95 ? 'court' : r <= 130 ? 'moyen' : 'long');
// Caractéristiques d'un titre : [[dimension, valeur]].
export function featuresOf(m, d = {}) {
  const out = [];
  const media = m.media || 'movie';
  for (const g of (m.genre_ids || []).slice(0, 3)) out.push(['genre', g]);
  const dec = decadeOf(m);
  if (dec) out.push(['decade', dec]);
  const lang = d.original_language || m.original_language;
  if (lang) out.push(['lang', lang]);
  for (const x of (d.directors || m.directors || []).slice(0, 2)) out.push(['director', x]);
  for (const x of (d.cast || []).slice(0, 4)) out.push(['actor', x]);
  for (const x of (d.keywords || []).slice(0, 10)) out.push(['keyword', x]);
  const len = media === 'movie' && lengthOf(d.runtime || m.runtime);
  if (len) out.push(['length', len]);
  out.push(['media', media]);
  return out;
}

const SHRINK = { genre: 3, decade: 3, lang: 3, director: 1, actor: 2, keyword: 3, length: 4, media: 4 };
const DIM_WEIGHT = { genre: 0.5, decade: 0.2, lang: 0.25, director: 0.6, actor: 0.35, keyword: 0.45, length: 0.12, media: 0.15 };

// Profil de goût : { dims: { dimension: { valeur: score } }, counts: { dimension: { valeur: confiance cumulée } }, n, explicit }.
export function learn(lib, { signals = {}, details = {}, now = Date.now() } = {}) {
  const ex = examplesOf(lib, signals, now);
  const acc = {};
  for (const { key, m, w, c } of ex) {
    for (const [dim, v] of featuresOf(m, details[key])) {
      const a = ((acc[dim] ||= {})[v] ||= [0, 0]);
      a[0] += w * c;
      a[1] += c;
    }
  }
  const dims = {};
  const counts = {};
  for (const dim of Object.keys(SHRINK)) {
    const m = acc[dim] || {};
    dims[dim] = Object.fromEntries(Object.entries(m).map(([v, [sum, n]]) => [v, sum / (n + SHRINK[dim])]));
    counts[dim] = Object.fromEntries(Object.entries(m).map(([v, [, n]]) => [v, n]));
  }
  return { dims, counts, n: ex.length, explicit: ex.filter((x) => x.explicit).length };
}

const clamp1 = (x) => Math.max(-1, Math.min(1, x));
const extreme = (vals) => vals.reduce((a, b) => (Math.abs(b) > Math.abs(a) ? b : a), 0);
const REASON_DIMS = ['director', 'actor', 'genre', 'decade'];

// Score de contenu d'un titre selon un profil, et la raison la plus forte (réalisateur, acteur, genre, décennie aimés).
export function tasteScore(profile, m, d = {}) {
  const by = {};
  for (const [dim, v] of featuresOf(m, d)) (by[dim] ||= []).push([v, profile.dims[dim]?.[v] || 0]);
  let score = 0;
  let reason = null;
  for (const [dim, xs] of Object.entries(by)) {
    const vals = xs.map((x) => x[1]);
    // Personnes : la plus marquante ; mots-clés : somme amortie ; le reste : moyenne.
    const part = dim === 'director' || dim === 'actor' ? extreme(vals)
      : dim === 'keyword' ? clamp1(vals.reduce((a, b) => a + b, 0) / Math.sqrt(vals.length))
        : vals.reduce((a, b) => a + b, 0) / vals.length;
    score += DIM_WEIGHT[dim] * part;
    if (!REASON_DIMS.includes(dim)) continue;
    for (const [v, val] of xs) {
      const n = profile.counts[dim]?.[v] || 0;
      const strength = DIM_WEIGHT[dim] * val;
      if (val >= 0.3 && n >= (dim === 'director' ? 1 : 1.5) && (!reason || strength > reason.strength)) reason = { dim, v, strength };
    }
  }
  return { score, reason: reason && { dim: reason.dim, v: reason.v } };
}

// Nouveauté d'un titre pour un profil (0 = terrain connu, 1 = genres jamais notés).
export function novelty(profile, m) {
  const gs = (m.genre_ids || []).slice(0, 3);
  if (!gs.length) return 0;
  const known = gs.reduce((s, g) => s + (profile.counts.genre?.[g] || 0), 0) / gs.length;
  return 1 / (1 + known);
}

// Genres à explorer : peu notés et pas rejetés, les moins connus d'abord. all : ids de genres possibles.
export function exploreGenres(profile, all, { limit = 2 } = {}) {
  return all.map((g) => ({ g, n: profile.counts.genre?.[g] || 0, s: profile.dims.genre?.[g] || 0 }))
    .filter((x) => x.n < 1.5 && x.s > -0.2).sort((a, b) => a.n - b.n || a.g - b.g).slice(0, limit).map((x) => x.g);
}

// Genres préférés (pour aller chercher plus de candidats).
export function topGenres(profile, { limit = 3 } = {}) {
  return Object.entries(profile.dims.genre || {}).filter(([, s]) => s > 0.15)
    .sort((a, b) => b[1] - a[1]).slice(0, limit).map(([g]) => Number(g));
}

// Ce que le profil a appris, pour l'afficher : { likes: [{ dim, v, score }], dislikes: [...] }.
export function tasteSummary(profile, { likes = 5, dislikes = 3 } = {}) {
  const all = [];
  for (const dim of REASON_DIMS) {
    for (const [v, score] of Object.entries(profile.dims[dim] || {})) {
      const n = profile.counts[dim]?.[v] || 0;
      if (n >= (dim === 'genre' || dim === 'decade' ? 2 : 1.5) && Math.abs(score) >= 0.3) all.push({ dim, v, score: Math.round(score * 100) / 100 });
    }
  }
  const rank = (a, b) => Math.abs(b.score) - Math.abs(a.score) || REASON_DIMS.indexOf(a.dim) - REASON_DIMS.indexOf(b.dim);
  return { likes: all.filter((x) => x.score > 0).sort(rank).slice(0, likes), dislikes: all.filter((x) => x.score < 0).sort(rank).slice(0, dislikes) };
}

// « Affiner mes goûts » : titres à proposer d'abord. Connus (beaucoup de votes : on a des chances de les avoir vus),
// dans des genres où le profil sait peu de choses (chaque avis apprend le plus), un peu proches des goûts.
export function nextToRate(pool, profile, { lib = {}, signals = {} } = {}) {
  const fresh = (m) => { const k = keyOf(m); const e = lib[k]; return !e?.seen && !isExplicit(e) && !signals[k]?.pass && !signals[k]?.asked; };
  return [...new Map(pool.filter(fresh).map((m) => [keyOf(m), m])).values()].map((m) => {
    const known = Math.min(1, Math.log10(1 + (m.vote_count || 0)) / 4.3);
    const near = Math.max(0, Math.min(1, 0.5 + tasteScore(profile, m).score));
    return { m, s: known * (0.55 + 0.45 * novelty(profile, m)) * (0.75 + 0.25 * near) };
  }).sort((a, b) => b.s - a.s || a.m.id - b.m.id).map((x) => x.m);
}

// Ordre final : on évite d'enchaîner les mêmes genres, la même graine ou le même réalisateur (pénalité de ressemblance
// avec les trois derniers), et une place sur `every` va à une découverte (explore) hors des habitudes.
const sameish = (a, b, details) => {
  let s = 0;
  if (a.movie.genre_ids?.[0] && a.movie.genre_ids[0] === b.movie.genre_ids?.[0]) s += 0.5;
  const wa = Object.values(a.why || {}).find(Boolean);
  if (wa && wa === Object.values(b.why || {}).find(Boolean)) s += 0.5;
  const da = details[keyOf(a.movie)]?.directors?.[0];
  if (da && da === details[keyOf(b.movie)]?.directors?.[0]) s += 1;
  return s;
};
export function diversify(items, { every = 6, details = {}, window = 12 } = {}) {
  const pool = items.filter((x) => !x.explore);
  const explore = items.filter((x) => x.explore);
  const out = [];
  const recent = [];
  while (pool.length) {
    if (explore.length && (out.length + 1) % every === 0) { out.push(explore.shift()); continue; }
    let bi = 0;
    let bs = -Infinity;
    for (let i = 0; i < Math.min(pool.length, window); i++) {
      const x = pool[i];
      const sc = x.score - 0.12 * recent.reduce((s, r) => s + sameish(r, x, details), 0);
      if (sc > bs) { bs = sc; bi = i; }
    }
    const [x] = pool.splice(bi, 1);
    out.push(x);
    recent.unshift(x);
    recent.length = Math.min(recent.length, 3);
  }
  return out.concat(explore);
}

// Classement commun.
//   members : [{ id, name, lib, signals? }] ; recs : { [clé graine]: [films TMDB recommandés, dans l'ordre] } ;
//   details : { [clé]: { original_language, directors } } (graines et candidats déjà détaillés) ;
//   accept(m) : filtre qualité / type ; extra : autres candidats (genres préférés, découvertes marquées _explore).
// Score de chaque membre = rang centile (0-1) parmi les candidats ; score du groupe = 0,6 × min + 0,4 × moyenne,
// pour qu'un film adoré par l'un et détesté par l'autre ne passe pas devant un film qui plaît aux deux.
export function blend({ members, recs = {}, details = {}, accept = () => true, extra = [], now = Date.now() }) {
  const active = members.filter((p) => hasSignal(p.lib, p.signals));
  if (!active.length) return [];
  const cands = new Map();
  const profiles = active.map((p) => ({ p, seeds: seedsOf(p.lib, { signals: p.signals }), prof: learn(p.lib, { signals: p.signals, details, now }) }));
  const add = (m) => {
    const key = keyOf(m);
    if (cands.has(key) || seenByAny(members, key) || !accept(m)) return;
    cands.set(key, m);
  };
  for (const { seeds } of profiles) for (const s of seeds.pos) (recs[s.key] || []).forEach(add);
  extra.forEach(add);
  if (!cands.size) return [];
  const raw = profiles.map(({ seeds, prof }) => {
    const out = new Map();
    const rec = new Map(); // clé → { score, best: { title, part } }
    const walk = (list, sign) => {
      for (const s of list) {
        (recs[s.key] || []).forEach((m, rank) => {
          const key = keyOf(m);
          if (!cands.has(key)) return;
          const part = Math.abs(s.w) * (1 + (20 - Math.min(rank, 20)) / 20) / 2 * sign;
          const r = rec.get(key) || { score: 0, best: null };
          r.score += part;
          if (sign > 0 && !s.implicit && (!r.best || part > r.best.part)) r.best = { title: s.title, part };
          rec.set(key, r);
        });
      }
    };
    walk(seeds.pos, 1);
    walk(seeds.neg, -0.6);
    for (const [key, m] of cands) {
      const r = rec.get(key);
      const t = tasteScore(prof, m, details[key]);
      // Qualité (note TMDB) en léger départage.
      const q = ((m.vote_average || 6.5) - 6.5) / 10;
      out.set(key, { raw: (r?.score || 0) + 1.5 * t.score + q, why: r?.best?.title || null, reason: t.reason, nov: novelty(prof, m) });
    }
    return out;
  });
  // Rang centile par membre (robuste aux écarts d'échelle entre un gros et un petit historique).
  const pct = raw.map((scores) => {
    const order = [...scores.entries()].sort((a, b) => a[1].raw - b[1].raw);
    const n = order.length;
    return new Map(order.map(([key], i) => [key, n > 1 ? i / (n - 1) : 1]));
  });
  return [...cands.entries()].map(([key, movie]) => {
    const per = {};
    const why = {};
    const reason = {};
    profiles.forEach(({ p }, i) => { const x = raw[i].get(key); per[p.id] = pct[i].get(key); why[p.id] = x.why; reason[p.id] = x.reason; });
    const vals = Object.values(per);
    const score = vals.length > 1 ? 0.6 * Math.min(...vals) + 0.4 * (vals.reduce((a, b) => a + b, 0) / vals.length) : vals[0];
    const explore = !!movie._explore && !Object.values(why).some(Boolean);
    return { movie, score, per, why, reason, explore };
  }).sort((a, b) => b.score - a.score || (b.movie.vote_average || 0) - (a.movie.vote_average || 0));
}

// Score rapide (affinités seules) d'un film pour le groupe, 0-1 environ : sert à ordonner une sélection déjà faite (Ce soir).
// Renvoie (m) → score ; 0 pour tout film si personne n'a encore de goûts.
export function quickScorer(members, details = {}) {
  const profs = members.filter((p) => hasSignal(p.lib, p.signals)).map((p) => learn(p.lib, { signals: p.signals, details }));
  return (m) => {
    if (!profs.length) return 0;
    const vals = profs.map((prof) => Math.max(0, Math.min(1, 0.5 + tasteScore(prof, m, details[keyOf(m)]).score)));
    return vals.length > 1 ? 0.6 * Math.min(...vals) + 0.4 * (vals.reduce((x, y) => x + y, 0) / vals.length) : vals[0];
  };
}

const COUNT = ['', '', 'deux', 'trois', 'quatre', 'cinq', 'six'];
const who = (p) => (p.id === ME ? 'toi' : p.name);

// « Parce que tu as aimé Heat » ; « Pour vous deux : toi pour Heat, Léa pour Zodiac ».
// Sans film déclencheur : la caractéristique aimée (« De Michael Mann, que tu aimes »), ou « À découvrir ».
// label(dim, valeur) : nom affichable (genre 53 → « Thriller ») ; renvoie '' pour ignorer.
const REASON_TEXT = {
  director: (x) => `De ${x}, que tu aimes`,
  actor: (x) => `Avec ${x}, que tu aimes`,
  genre: (x) => `${x}, un genre que tu aimes`,
  decade: (x) => `Les années ${x}, que tu aimes`,
};
export function explain(item, members, label = (dim, v) => String(v)) {
  const parts = members.filter((p) => item.why?.[p.id]).map((p) => `${who(p)} pour ${item.why[p.id]}`);
  if (!parts.length) {
    if (item.explore) return 'À découvrir, hors de tes habitudes';
    const r = members.some((p) => p.id === ME) ? item.reason?.[ME] : null;
    const name = r && label(r.dim, r.v);
    return name ? REASON_TEXT[r.dim](name) : null;
  }
  const solo = members.filter((p) => item.why?.[p.id]);
  if (solo.length === 1) return solo[0].id === ME ? `Parce que tu as aimé ${item.why[ME]}` : `Parce que ${solo[0].name} a aimé ${item.why[solo[0].id]}`;
  return `Pour vous ${COUNT[members.length] || members.length} : ${parts.join(', ')}`;
}

// « Revoir » : un film qu'un membre a aimé (J'aime, 4 étoiles et plus) et qu'au moins un autre n'a pas vu ;
// écarté si quelqu'un l'a rejeté. Renvoie [{ entry, key, fans: [ids], fresh: [ids], score }].
export function rewatch(members, { accept = () => true } = {}) {
  if (members.length < 2) return [];
  const out = new Map();
  for (const p of members) {
    for (const { key, e, w } of rated(p.lib)) {
      if (w < 1 || (e.media || 'movie') !== 'movie' || !accept(e)) continue;
      const r = out.get(key) || { entry: e, key, fans: [], score: 0 };
      r.fans.push(p.id);
      r.score += w;
      out.set(key, r);
    }
  }
  return [...out.values()].map((r) => {
    const others = members.filter((p) => !r.fans.includes(p.id));
    if (others.some((p) => weightOf(p.lib?.[r.key]) < 0)) return null;
    const fresh = others.filter((p) => !p.lib?.[r.key]?.seen).map((p) => p.id);
    return fresh.length ? { ...r, fresh, score: r.score + 0.3 * fresh.length } : null;
  }).filter(Boolean).sort((a, b) => b.score - a.score || timeOf(b.entry) - timeOf(a.entry));
}

// « Léa l'a adoré, tu ne l'as pas vu » ; « Toi et Léa l'avez aimé, Max ne l'a pas vu ».
export function rewatchLabel(r, members) {
  const name = (id) => { const p = members.find((x) => x.id === id); return p ? who(p) : ''; };
  const cap = (s) => s.charAt(0).toUpperCase() + s.slice(1);
  const fans = r.fans.map(name);
  const fresh = r.fresh.map(name);
  const list = (xs) => (xs.length > 1 ? `${xs.slice(0, -1).join(', ')} et ${xs.at(-1)}` : xs[0]);
  const loved = fans.length > 1 ? `${cap(list(fans))} l'avez aimé` : fans[0] === 'toi' ? "Tu l'as aimé" : `${fans[0]} l'a aimé`;
  const notSeen = fresh.length > 1 ? `${list(fresh)} ne l'ont pas vu` : fresh[0] === 'toi' ? "tu ne l'as pas vu" : `${fresh[0]} ne l'a pas vu`;
  return `${loved}, ${notSeen}`;
}

// Compatibilité de deux bibliothèques, en %. Films notés par les deux : même avis = accord (nuancé par l'intensité),
// avis opposés = désaccord. Peu de films en commun : complété par la ressemblance des goûts par genre.
// Renvoie { pct, common } ou null si l'un des deux n'a encore rien noté.
export function compatibility(libA, libB) {
  const a = rated(libA);
  const bLib = libB || {};
  if (!a.length || !hasTaste(bLib)) return null;
  const agree = [];
  for (const { key, w } of a) {
    const wb = weightOf(bLib[key]);
    if (!wb) continue;
    agree.push(Math.sign(w) === Math.sign(wb) ? 1 - Math.abs(w - wb) / 6 : 0);
  }
  const ga = affinitiesOf(libA).genre;
  const gb = affinitiesOf(bLib).genre;
  const keys = [...new Set([...Object.keys(ga), ...Object.keys(gb)])];
  const dot = keys.reduce((s, k) => s + (ga[k] || 0) * (gb[k] || 0), 0);
  const na = Math.hypot(...keys.map((k) => ga[k] || 0));
  const nb = Math.hypot(...keys.map((k) => gb[k] || 0));
  const genre = na && nb ? (dot / (na * nb) + 1) / 2 : 0.5;
  const n = agree.length;
  const co = n ? agree.reduce((s, x) => s + x, 0) / n : 0;
  return { pct: Math.round(100 * (n * co + 4 * genre) / (n + 4)), common: n };
}
