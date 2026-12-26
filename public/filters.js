// ─────────────────────────────────────────────────────────────────────────────
// FILTRES & AMBIANCES — fichier fait pour être enrichi.
//
// Ajouter un filtre = ajouter un objet dans FILTERS :
//   id        identifiant unique (sert aussi de clé dans les ambiances)
//   label     texte affiché
//   type      'toggle' | 'choice' | 'genres' | 'range' | 'select' | 'years' | 'people' | 'keywords' | 'platforms'
//   default   valeur par défaut
//   toParams(value, ctx)   → paramètres envoyés à TMDB /discover/movie ou /discover/tv selon ctx.media
//                            (doc : https://developer.themoviedb.org/reference/discover-movie, …/discover-tv)
//   keep(movie, value, ctx) (optionnel) → filtre côté app, après réponse TMDB
//
// ctx = { media: 'movie' | 'tv', providers: [ids de mes abonnements], library: {...} }
// ─────────────────────────────────────────────────────────────────────────────

export const GENRES = {
  action: 28, aventure: 12, animation: 16, comedie: 35, crime: 80, documentaire: 99,
  drame: 18, famille: 10751, fantastique: 14, histoire: 36, horreur: 27, musique: 10402,
  mystere: 9648, romance: 10749, sf: 878, telefilm: 10770, thriller: 53, guerre: 10752, western: 37,
};

// Genres séries (TMDB) ≠ genres films : équivalences pour passer de l'un à l'autre (ambiances, changement Films/Séries).
const TV_EQUIV = {
  28: [10759], 12: [10759], 878: [10765], 14: [10765], 10752: [10768], 36: [10768], 53: [80, 9648], 27: [9648],
};
// Talk-shows, infos, téléréalité : jamais dans les séries.
export const TV_JUNK = [10767, 10763, 10764];

// Convertit des ids de genres vers ceux de `to` ('movie' | 'tv') : ids valides gardés, sinon équivalent, sinon retirés.
//   targetIds = genres existants pour `to`.
export function convertGenres(ids, to, targetIds) {
  const out = new Set();
  for (const id of ids) {
    const mapped = targetIds.includes(id) ? [id]
      : to === 'tv' ? TV_EQUIV[id] || []
      : Object.keys(TV_EQUIV).map(Number).filter((k) => TV_EQUIV[k].length === 1 && TV_EQUIV[k][0] === id);
    mapped.forEach((x) => out.add(x));
  }
  return [...out];
}

const votes = (v, ctx) => (ctx.media === 'tv' ? Math.round(v / 5) : v); // les séries ont ~5× moins de votes
const dateKey = (ctx) => (ctx.media === 'tv' ? 'first_air_date' : 'primary_release_date');

// Services gratuits / replay suivis par TMDB (Arte, TF1+, M6+, Pluto TV, Plex). france.tv (-1) vient de /api/replay.
export const FREE_PROVIDERS = [234, 1754, 147, 300, 538];

// Thèmes prêts à cliquer (mots-clés TMDB, en anglais côté TMDB). La recherche en propose d'autres.
export const THEMES = [
  [10051, 'Braquage'], [9748, 'Vengeance'], [10349, 'Survie'], [9672, 'Histoire vraie'], [5565, 'Biopic'],
  [10714, 'Tueur en série'], [2708, 'Tueur à gages'], [470, 'Espionnage'], [3149, 'Gangsters'], [10410, 'Complot'],
  [207268, 'Néo-noir'], [12565, 'Thriller psychologique'], [4379, 'Voyage dans le temps'], [4565, 'Dystopie'],
  [4458, 'Post-apocalyptique'], [9882, 'Espace'], [310, 'Intelligence artificielle'], [12377, 'Zombies'],
  [779, 'Arts martiaux'], [378, 'Prison'], [1956, '2de Guerre mondiale'], [6075, 'Sport'], [10683, "Passage à l'âge adulte"],
].map(([id, name]) => ({ id, name }));

export const FILTERS = [
  {
    id: 'media',
    label: 'Type',
    type: 'choice',
    default: 'movie',
    options: [['movie', 'Films'], ['tv', 'Séries']],
    toParams: () => ({}), // choisit /discover/movie ou /discover/tv (app.js)
  },
  {
    id: 'where',
    label: 'Où regarder',
    type: 'choice',
    default: 'mine',
    options: [
      ['mine', 'Mes abos + replay'],
      ['replay', 'Gratuit / replay'],
      ['all', 'Partout'],
    ],
    // Gratuit : tout service gratuit légal connu de JustWatch (cochés ou non). Le catalogue replay local
    // (france.tv, arte.tv) est fusionné dans app.js.
    toParams: (v, ctx) => {
      if (v === 'replay') return { with_watch_monetization_types: 'free|ads' };
      const ids = v === 'mine' ? ctx.providers : [];
      return ids.length ? { with_watch_providers: ids.join('|'), with_watch_monetization_types: 'flatrate|free|ads' } : {};
    },
  },
  {
    id: 'platforms',
    label: 'Plateformes',
    hint: 'Restreint à certains de mes services. Aucun = tous.',
    type: 'platforms',
    default: [], // ids TMDB des services
    toParams: (ids) => (ids.length ? { with_watch_providers: ids.join('|'), with_watch_monetization_types: 'flatrate|free|ads' } : {}),
  },
  {
    id: 'people',
    label: 'Avec / réalisé par',
    hint: 'Choisis le rôle sur chaque personne. Plusieurs personnes = titres où elles sont toutes.',
    type: 'people',
    default: [], // [{ id, name, profile_path, role }] — filtré dans app.js d'après la filmographie (rôle exact, films et séries)
    toParams: () => ({}),
  },
  {
    id: 'genres',
    label: 'Genres (au moins un)',
    type: 'genres',
    default: [],
    toParams: (ids) => (ids.length ? { with_genres: ids.join('|') } : {}),
  },
  {
    id: 'keywords',
    label: 'Thèmes (au moins un)',
    type: 'keywords',
    default: [],
    toParams: (list) => (list.length ? { with_keywords: list.map((k) => k.id).join('|') } : {}),
  },
  {
    id: 'excludeGenres',
    label: 'Exclure',
    type: 'genres',
    exclude: true,
    default: [GENRES.animation, GENRES.famille, GENRES.telefilm],
    toParams: (ids, ctx) => {
      const all = ctx.media === 'tv' ? [...ids, ...TV_JUNK] : ids;
      return all.length ? { without_genres: all.join(',') } : {};
    },
  },
  {
    id: 'minRating',
    label: 'Note minimale',
    type: 'range',
    min: 0, max: 9, step: 0.1,
    default: 6.8,
    format: (v) => `${Number(v).toFixed(1)} / 10`,
    toParams: (v) => (v > 0 ? { 'vote_average.gte': v } : {}),
  },
  {
    id: 'minVotes',
    label: 'Notoriété (nb de votes min.)',
    hint: 'Évite les notes gonflées par 12 votants (÷5 pour les séries)',
    type: 'select',
    default: 1000,
    options: [
      [0, 'Peu importe'], [200, '200+'], [500, '500+'], [1000, '1 000+'],
      [3000, '3 000+'], [10000, '10 000+ (très connus)'],
    ],
    toParams: (v, ctx) => (v > 0 ? { 'vote_count.gte': votes(v, ctx) } : {}),
  },
  {
    id: 'maxVotes',
    label: 'Moins connus (nb de votes max.)',
    type: 'select',
    default: 0,
    options: [[0, 'Pas de limite'], [1000, '< 1 000'], [3000, '< 3 000'], [8000, '< 8 000']],
    toParams: (v, ctx) => (v > 0 ? { 'vote_count.lte': votes(v, ctx) } : {}),
  },
  {
    id: 'years',
    label: 'Années',
    type: 'years',
    default: { from: '', to: '' },
    toParams: ({ from, to }, ctx) => ({
      ...(from ? { [`${dateKey(ctx)}.gte`]: `${from}-01-01` } : {}),
      ...(to ? { [`${dateKey(ctx)}.lte`]: `${to}-12-31` } : {}),
    }),
  },
  {
    id: 'maxRuntime',
    label: 'Durée max. (films)',
    type: 'select',
    default: 0,
    options: [[0, 'Peu importe'], [100, '1h40'], [110, '1h50'], [120, '2h'], [140, '2h20'], [160, '2h40']],
    toParams: (v, ctx) => (v > 0 && ctx.media !== 'tv' ? { 'with_runtime.lte': v, 'with_runtime.gte': 60 } : {}),
  },
  {
    id: 'language',
    label: 'Langue originale',
    type: 'select',
    default: '',
    options: [
      ['', 'Toutes'], ['en', 'Anglais'], ['fr', 'Français'], ['ko', 'Coréen'], ['ja', 'Japonais'],
      ['es', 'Espagnol'], ['it', 'Italien'], ['de', 'Allemand'], ['zh', 'Chinois'], ['hi', 'Hindi'],
    ],
    toParams: (v) => (v ? { with_original_language: v } : {}),
  },
  {
    id: 'sort',
    label: 'Trier par',
    type: 'select',
    default: 'vote_average.desc',
    options: [
      ['vote_average.desc', 'Mieux notés'],
      ['popularity.desc', 'Populaires en ce moment'],
      ['vote_count.desc', 'Les plus vus'],
      ['primary_release_date.desc', 'Plus récents'],
      ['revenue.desc', 'Gros succès'],
    ],
    toParams: (v, ctx) => ({
      sort_by: ctx.media !== 'tv' ? v : v === 'primary_release_date.desc' ? 'first_air_date.desc' : v === 'revenue.desc' ? 'vote_count.desc' : v,
    }),
  },
  {
    id: 'hideSeen',
    label: 'Masquer ce que j\'ai déjà vu',
    type: 'toggle',
    default: true,
    toParams: () => ({}),
    // ctx.isSeen : vu par moi ou par un proche qui regarde avec moi (app.js).
    keep: (movie, on, ctx) => !on || !(ctx.isSeen ? ctx.isSeen(movie) : ctx.library[`${movie.media || 'movie'}:${movie.id}`]?.seen),
  },
];

// Ambiances = combinaisons de filtres prêtes à l'emploi (un clic).
// Seuls les filtres listés changent ; les autres reprennent leur valeur par défaut.
const G = GENRES;
export const PRESETS = [
  {
    name: '💥 Action qui a du fond',
    values: { genres: [G.action], excludeGenres: [G.animation, G.famille, G.comedie, G.telefilm], minRating: 7, minVotes: 2000 },
  },
  {
    name: '🧭 Grande aventure',
    values: { genres: [G.aventure], excludeGenres: [G.animation, G.famille, G.telefilm], minRating: 7, minVotes: 2000 },
  },
  {
    name: '🔪 Thriller tendu',
    values: { genres: [G.thriller, G.crime], minRating: 7.2, minVotes: 2000 },
  },
  {
    name: '🚀 SF intelligente',
    values: { genres: [G.sf], minRating: 7, minVotes: 1500 },
  },
  {
    name: '💎 Pépites méconnues',
    values: { genres: [G.action, G.aventure, G.thriller], minRating: 7, minVotes: 200, maxVotes: 3000 },
  },
  {
    name: '⚔️ Guerre & Histoire',
    values: { genres: [G.guerre, G.histoire], minRating: 7.3, minVotes: 1000 },
  },
  {
    name: '🎞️ Classiques avant 2000',
    values: { genres: [G.action, G.aventure, G.thriller, G.sf, G.western], minRating: 7.5, minVotes: 2000, years: { from: '', to: '1999' } },
  },
  {
    name: '⏱️ Court ce soir (< 1h50)',
    values: { genres: [G.action, G.aventure, G.thriller], minRating: 6.8, minVotes: 1000, maxRuntime: 110, sort: 'popularity.desc' },
  },
  {
    name: '📺 Le meilleur du replay',
    values: { where: 'replay', minRating: 6.5, minVotes: 200, sort: 'vote_average.desc' },
  },
];

export function defaultValues() {
  return Object.fromEntries(FILTERS.map((f) => [f.id, structuredClone(f.default)]));
}

export function buildParams(values, ctx) {
  return Object.assign({}, ...FILTERS.map((f) => f.toParams(values[f.id], ctx)));
}

// Applique côté app les paramètres /discover à un titre déjà connu (replay, filmographie d'une personne).
export function matchParams(m, params) {
  const genres = new Set(m.genre_ids || []);
  const date = m.release_date || '';
  const test = {
    with_genres: (v) => String(v).split('|').some((id) => genres.has(Number(id))),
    without_genres: (v) => !String(v).split(',').some((id) => genres.has(Number(id))),
    'vote_average.gte': (v) => m.vote_average >= v,
    'vote_count.gte': (v) => m.vote_count >= v,
    'vote_count.lte': (v) => m.vote_count <= v,
    'primary_release_date.gte': (v) => date >= v,
    'primary_release_date.lte': (v) => Boolean(date) && date <= v,
    'first_air_date.gte': (v) => date >= v,
    'first_air_date.lte': (v) => Boolean(date) && date <= v,
    'with_runtime.lte': (v) => !m.runtime || m.runtime <= v,
    'with_runtime.gte': (v) => !m.runtime || m.runtime >= v,
    with_original_language: (v) => m.original_language === v,
  };
  return Object.entries(params).every(([k, v]) => !test[k] || test[k](v));
}

// Comparateur équivalent au sort_by TMDB (ex. 'vote_average.desc').
export function compareBy(sortBy = 'popularity.desc') {
  const [field, dir] = sortBy.split('.');
  const key = field === 'primary_release_date' || field === 'first_air_date' ? 'release_date' : field;
  const s = dir === 'asc' ? 1 : -1;
  return (a, b) => {
    const x = a[key] ?? 0;
    const y = b[key] ?? 0;
    return x < y ? -s : x > y ? s : 0;
  };
}

export function keepMovie(movie, values, ctx) {
  return FILTERS.every((f) => !f.keep || f.keep(movie, values[f.id], ctx));
}
