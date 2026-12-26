// Outils « cinéma » purs (testés avec node:test) : chronologie des médias, agenda (.ics),
// cartes illimitées, durées. Utilisés par app.js.

// ─── Chronologie des médias (France, accord de février 2025) ─────────────────
// Délai minimal après la sortie en salle, en mois. Une plateforme n'a un film que si elle en a acheté les droits :
// ces dates sont des « au plus tôt ».
// Sources : journaldugeek.com (06/02/2025), blogdumoderateur.com (nouvelle chronologie des médias).
export const WINDOWS = [
  { id: 'vod', months: 4, label: 'Location et achat (VOD)' },
  { id: 'canal', months: 6, label: 'Canal+', ids: [381], name: /canal\s*\+|canalplus/i },
  { id: 'disney', months: 9, label: 'Disney+', ids: [337], name: /disney/i },
  { id: 'netflix', months: 15, label: 'Netflix', ids: [8], name: /netflix/i },
  { id: 'svod17', months: 17, label: 'Prime Video, Paramount+, HBO Max', ids: [119, 531, 1899], name: /prime video|amazon|paramount|hbo|^max$/i },
  { id: 'freetv', months: 22, label: 'Chaînes gratuites (TF1, France TV, M6, Arte)', ids: [234, 1754, 147], name: /arte|tf1|m6|france\.?\s?tv|france t[ée]l/i, free: true },
  { id: 'svod', months: 36, label: 'Autres plateformes' },
];

// Ajoute n mois à une date ISO (AAAA-MM-JJ), jour borné à la fin du mois.
export function addMonths(iso, n) {
  const [y, m, d] = iso.slice(0, 10).split('-').map(Number);
  const total = m - 1 + n;
  const year = y + Math.floor(total / 12);
  const month = ((total % 12) + 12) % 12;
  const last = new Date(Date.UTC(year, month + 1, 0)).getUTCDate();
  return `${year}-${String(month + 1).padStart(2, '0')}-${String(Math.min(d, last)).padStart(2, '0')}`;
}

// Fenêtre d'un service (id TMDB, nom pour les variantes « avec pub », « Premium »…).
// isFree : service gratuit. Replay des chaînes (id négatif ou chaîne connue) → 22 mois ; autres gratuits
// (Pluto TV, Plex…) → null, leur délai n'étant pas fixé clairement par l'accord.
export function windowOf(id, isFree = false, name = '') {
  const w = WINDOWS.find((x) => x.ids?.includes(id) || (name && x.name?.test(name)));
  if (w) return w;
  if (isFree) return id < 0 ? WINDOWS.find((x) => x.free) : null;
  return WINDOWS.at(-1);
}

// Date de sortie en salle en France (type 3 TMDB, sinon 2 = sortie limitée) depuis `release_dates`.
export function frenchTheatrical(releaseDates, region = 'FR') {
  const fr = releaseDates?.results?.find((r) => r.iso_3166_1 === region)?.release_dates || [];
  const pick = fr.filter((r) => r.type === 3).concat(fr.filter((r) => r.type === 2)).map((r) => r.release_date).filter(Boolean).sort()[0];
  return pick ? pick.slice(0, 10) : null;
}

// Estimation pour mes services : [{ label, date, open, providers: [noms] }], dans l'ordre chronologique.
//   release : sortie en salle (AAAA-MM-JJ) ; services : [{ id, name, free }] ; today : AAAA-MM-JJ.
// Vide si le film n'est pas sorti en salle ou si sa sortie date de plus de 36 mois (fenêtres toutes ouvertes).
export function mediaWindows(release, services, today) {
  if (!release || release > today || addMonths(release, 36) <= today) return [];
  const rows = new Map();
  rows.set('vod', { ...WINDOWS[0], providers: [] });
  for (const s of services) {
    const w = windowOf(s.id, s.free, s.name);
    if (!w) continue;
    if (!rows.has(w.id)) rows.set(w.id, { ...w, providers: [] });
    const list = rows.get(w.id).providers;
    // Variantes d'un même service (Netflix et Netflix avec pub) : un seul nom.
    const base = (n) => n.toLowerCase().replace(/\s+(standard\s+)?(avec|with)\s+pub.*$|\s+(premium|basic|ads?)$/g, '').replace(/^amazon\s+/, '');
    if (!list.some((n) => base(n) === base(s.name) || base(n).startsWith(base(s.name)) || base(s.name).startsWith(base(n)))) list.push(s.name);
  }
  return [...rows.values()]
    .map((w) => {
      const date = addMonths(release, w.months);
      return { id: w.id, months: w.months, label: w.id === 'vod' ? w.label : w.providers.join(', '), date, open: date <= today };
    })
    .sort((a, b) => a.months - b.months);
}

// ─── Durées ──────────────────────────────────────────────────────────────────

// « 1h 52min », « 2h », « 95 min » → minutes (0 si illisible).
export function parseRuntime(text) {
  const s = String(text || '');
  const h = s.match(/(\d+)\s*h/i);
  const m = s.match(/(\d+)\s*min/i) || s.match(/h\s*(\d+)/i);
  return (h ? Number(h[1]) * 60 : 0) + (m ? Number(m[1]) : 0);
}

// Heure de fin « 22h47 » à partir d'un début (Date) et d'une durée en minutes.
export function endAt(start, minutes) {
  const end = new Date(start.getTime() + minutes * 60_000);
  return `${end.getHours()}h${String(end.getMinutes()).padStart(2, '0')}`;
}

// ─── Agenda (.ics, RFC 5545) ─────────────────────────────────────────────────

const icsText = (s) => String(s || '').replace(/\\/g, '\\\\').replace(/;/g, '\\;').replace(/,/g, '\\,').replace(/\r?\n/g, '\\n');
// URL : espaces et accents encodés (sinon certains agendas la coupent).
const safeUrl = (u) => { try { return new URL(u).href; } catch { return encodeURI(u); } };
const icsDate = (d) => d.toISOString().replace(/[-:]/g, '').replace(/\.\d{3}/, '');

// Lignes de plus de 75 octets repliées (suite précédée d'une espace).
function fold(line) {
  const bytes = new TextEncoder().encode(line);
  if (bytes.length <= 75) return line;
  const out = [];
  let cur = '';
  let size = 0;
  for (const ch of line) {
    const n = new TextEncoder().encode(ch).length;
    if (size + n > (out.length ? 74 : 75)) { out.push(cur); cur = ''; size = 0; }
    cur += ch;
    size += n;
  }
  out.push(cur);
  return out.join('\r\n ');
}

// Évènement de séance : { title, start (Date), minutes, location, url, description, uid, now (Date) }.
export function toIcs({ now = new Date(), ...event }) {
  return toIcsMany([event], now);
}

// Plusieurs évènements dans un même fichier (programme de festival).
export function toIcsMany(events, now = new Date()) {
  const lines = [
    'BEGIN:VCALENDAR',
    'VERSION:2.0',
    'PRODID:-//Films//Séances//FR',
    'CALSCALE:GREGORIAN',
    'METHOD:PUBLISH',
    ...events.flatMap((e) => vevent(e, now)),
    'END:VCALENDAR',
  ];
  return `${lines.map(fold).join('\r\n')}\r\n`;
}

function vevent({ title, start, minutes = 120, location = '', url = '', description = '', uid }, now) {
  const end = new Date(start.getTime() + minutes * 60_000);
  return [
    'BEGIN:VEVENT',
    `UID:${uid || `${icsDate(start)}-${Math.abs([...title].reduce((h, c) => (h * 31 + c.charCodeAt(0)) | 0, 7))}@films.local`}`,
    `DTSTAMP:${icsDate(now)}`,
    `DTSTART:${icsDate(start)}`,
    `DTEND:${icsDate(end)}`,
    `SUMMARY:${icsText(title)}`,
    location && `LOCATION:${icsText(location)}`,
    url && `URL:${safeUrl(url)}`,
    description && `DESCRIPTION:${icsText(description)}`,
    'BEGIN:VALARM',
    'ACTION:DISPLAY',
    'TRIGGER:-PT1H',
    `DESCRIPTION:${icsText(title)} dans une heure`,
    'END:VALARM',
    'END:VEVENT',
  ].filter(Boolean);
}

// ─── Cartes illimitées ───────────────────────────────────────────────────────
// Reconnaissance par le nom de la salle (les salles partenaires indépendantes ne sont pas détectées).
export const CARDS = [
  { id: 'ugc', label: 'UGC Illimité', test: /(?<!\p{L})(ugc|mk2)(?!\p{L})/iu, note: 'Salles UGC et MK2' },
  { id: 'pathe', label: 'Pathé Le Pass', test: /(?<!\p{L})(path[ée]|gaumont)(?!\p{L})/iu, note: 'Salles Pathé et Gaumont' },
  { id: 'cgr', label: 'Carte illimitée CGR', test: /(?<!\p{L})cgr(?!\p{L})/iu, note: 'Salles CGR' },
  { id: 'kinepolis', label: 'Kinepolis Unlimited', test: /\bkinepolis\b/i, note: 'Salles Kinepolis' },
];

export const cardAccepts = (cardId, theaterName) => Boolean(CARDS.find((c) => c.id === cardId)?.test.test(theaterName || ''));

// Salles acceptant la carte d'abord, ordre d'origine conservé sinon.
export function sortByCard(list, cardId, nameOf = (x) => x.name) {
  if (!cardId) return list;
  return list.map((x, i) => [x, i]).sort(([a, i], [b, j]) => cardAccepts(cardId, nameOf(b)) - cardAccepts(cardId, nameOf(a)) || i - j).map(([x]) => x);
}

// ─── « Ce soir » : trois réponses → requête TMDB discover/movie ──────────────

export const TONIGHT = {
  duration: [['100', '1 h 30'], ['125', '2 h'], ['155', '2 h 30'], ['', 'Peu importe']],
  mood: [['rire', 'Rire'], ['frisson', 'Frissonner'], ['emotion', 'Être ému'], ['reflexion', 'Réfléchir'], ['evasion', "M'évader"], ['', 'Surprends-moi']],
  who: [['seul', 'Seul'], ['deux', 'À deux'], ['famille', 'En famille'], ['amis', 'Entre amis']],
};

// Genres TMDB films : « | » = l'un ou l'autre, « , » = tous.
const MOOD_GENRES = {
  rire: { with: '35', without: [27] },
  frisson: { with: '27|53|9648' },
  emotion: { with: '18|10749', without: [27, 53, 28, 80] },
  reflexion: { with: '99|36|10752|18', without: [27, 16, 28] },
  evasion: { with: '12|14|878' },
};
const WHO_GENRES = {
  deux: { without: [10751, 16] },
  famille: { without: [27, 53, 80, 10752], surprise: '10751|16|12' },
  amis: { without: [10751], surprise: '35|28|27|53' },
};

// answers : { duration, mood, who } ; providerIds : mes services (ids TMDB > 0).
export function tonightParams({ duration = '', mood = '', who = 'seul' } = {}, providerIds = [], region = 'FR') {
  const m = MOOD_GENRES[mood] || {};
  const w = WHO_GENRES[who] || {};
  const without = [...new Set([...(m.without || []), ...(w.without || [])])];
  const genres = m.with || (!mood && w.surprise) || '';
  const params = {
    sort_by: 'popularity.desc',
    include_adult: 'false',
    'vote_average.gte': '6.8',
    'vote_count.gte': '300',
    'with_runtime.gte': '70',
    watch_region: region,
    with_watch_monetization_types: 'flatrate|free|ads',
  };
  if (duration) params['with_runtime.lte'] = duration;
  if (genres) params.with_genres = genres;
  // Exclusions sans contredire l'envie (« Rire » en famille garde l'animation).
  const wanted = new Set(genres.split('|').map(Number));
  const drop = without.filter((g) => !wanted.has(g));
  if (drop.length) params.without_genres = drop.join(',');
  const ids = providerIds.filter((id) => id > 0);
  if (ids.length) params.with_watch_providers = ids.join('|');
  return params;
}

// TMDB étiquette large (un film d'action a souvent aussi « Drame ») : l'envie doit être l'un des deux genres principaux.
// Durée : le filtre TMDB est approximatif, contrôlée sur la fiche détaillée (runtime), 5 min de tolérance.
export function tonightFits(movie, { mood = '', duration = '' } = {}, runtime = 0) {
  const want = MOOD_GENRES[mood]?.with;
  if (want) {
    const ids = want.split('|').map(Number);
    if (!(movie.genre_ids || []).slice(0, 2).some((g) => ids.includes(g))) return false;
  }
  return !(duration && runtime && runtime > Number(duration) + 5);
}

// Ordre de proposition : bonnes notes favorisées, avec une part de hasard. rand : () => [0, 1).
// bonus(m) : 0-1, proximité avec les goûts des spectateurs (taste.js quickScorer).
export function tonightOrder(movies, rand = Math.random, bonus = () => 0) {
  return movies
    .map((m) => [m, (m.vote_average || 0) + Math.log10(Math.max(10, m.vote_count || 0)) * 0.3 + rand() * 1.6 + bonus(m) * 2])
    .sort((a, b) => b[1] - a[1])
    .map(([m]) => m);
}

// ─── Finir une série ─────────────────────────────────────────────────────────

const addDays = (iso, n) => {
  const d = new Date(`${iso}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
};

// remaining : épisodes diffusés restant à voir ; perNight : épisodes par soir ; minutes : durée d'un épisode ;
// today : 'AAAA-MM-JJ' (premier soir). → { nights, end: dernier soir 'AAAA-MM-JJ', hours } ou null.
export function bingePlan(remaining, perNight = 2, today, minutes = 0) {
  if (!(remaining > 0)) return null;
  const nights = Math.ceil(remaining / Math.max(1, perNight));
  return { nights, end: addDays(today, nights - 1), hours: minutes ? Math.round((remaining * minutes) / 60) : 0 };
}

// ─── Festival à la maison ────────────────────────────────────────────────────

const span = (from, to) => ({ 'primary_release_date.gte': `${from}-01-01`, 'primary_release_date.lte': `${to}-12-31` });

export const FESTIVALS = [
  { id: 'nouvelle-vague', label: 'Nouvelle Vague', desc: 'Paris, 1958–1972', params: { with_original_language: 'fr', ...span(1958, 1972), 'vote_count.gte': '80' } },
  { id: 'nouvel-hollywood', label: 'Nouvel Hollywood', desc: 'Américain, 1967–1982', params: { with_original_language: 'en', with_genres: '18|80', ...span(1967, 1982), 'vote_count.gte': '500' } },
  { id: 'italie', label: "Âge d'or italien", desc: 'Italie, 1945–1980', params: { with_original_language: 'it', ...span(1945, 1980), 'vote_count.gte': '100' } },
  { id: 'noir', label: 'Film noir', desc: 'Crime et ombres, 1940–1959', params: { with_genres: '80', ...span(1940, 1959), 'vote_count.gte': '100' } },
  { id: 'japon', label: 'Cinéma japonais', desc: 'Prises de vues réelles', params: { with_original_language: 'ja', without_genres: '16', 'vote_count.gte': '200' } },
  { id: 'anime', label: 'Animation japonaise', desc: 'Ghibli et au-delà', params: { with_original_language: 'ja', with_genres: '16', 'vote_count.gte': '200' } },
  { id: 'coree', label: 'Polars coréens', desc: 'Thrillers et films noirs', params: { with_original_language: 'ko', with_genres: '53|80', 'vote_count.gte': '150' } },
  { id: 'sf', label: 'Science-fiction culte', desc: "Jusqu'à l'an 2000", params: { with_genres: '878', ...span(1950, 1999), 'vote_count.gte': '800' } },
  { id: 'horreur', label: "Nuits de l'horreur", desc: 'Les classiques du genre', params: { with_genres: '27', 'vote_count.gte': '1000' } },
  { id: 'western', label: 'Western', desc: 'Des grands espaces', params: { with_genres: '37', 'vote_count.gte': '300' } },
  { id: 'comedie', label: 'Comédie à la française', desc: 'Pour rire', params: { with_original_language: 'fr', with_genres: '35', 'vote_count.gte': '300' } },
  { id: 'docu', label: 'Documentaires', desc: 'Le réel', params: { with_genres: '99', 'vote_count.gte': '150' } },
];

export function festivalParams(id, providerIds = [], region = 'FR', page = 1) {
  const theme = FESTIVALS.find((f) => f.id === id) || FESTIVALS[0];
  const params = { sort_by: 'vote_average.desc', include_adult: 'false', 'with_runtime.gte': '60', ...theme.params, page: String(page) };
  const ids = providerIds.filter((n) => n > 0);
  if (ids.length) Object.assign(params, { with_watch_providers: ids.join('|'), watch_region: region, with_watch_monetization_types: 'flatrate|free|ads' });
  return params;
}

// films : sélection ; first : 'AAAA-MM-JJ' du premier soir ; time : 'HH:MM' (heure locale).
// → un film par soir, soirs consécutifs, dans l'ordre chronologique de sortie.
export function festivalSchedule(films, first, time = '21:00') {
  return [...films]
    .sort((a, b) => String(a.release_date || '9999').localeCompare(String(b.release_date || '9999')))
    .map((film, i) => {
      const day = addDays(first, i);
      return { film, day, start: new Date(`${day}T${time}:00`) };
    });
}

// ─── Éphéméride ──────────────────────────────────────────────────────────────

// Même jour, N ans plus tôt ('AAAA-MM-JJ'), 29 février → 28 hors années bissextiles.
export function anniversaries(today, gaps = [10, 15, 20, 25, 30, 40, 50, 60, 70]) {
  const [y, m, d] = today.split('-').map(Number);
  return gaps.map((years) => {
    const yy = y - years;
    const leap = (yy % 4 === 0 && yy % 100 !== 0) || yy % 400 === 0;
    const day = m === 2 && d === 29 && !leap ? 28 : d;
    return { years, date: `${yy}-${String(m).padStart(2, '0')}-${String(day).padStart(2, '0')}` };
  });
}

// « Dans le même style » : mots-clés TMDB trop vagues pour rapprocher deux titres.
const GENERIC_KEYWORD = /^(based on .*|sequel|prequel|remake|reboot|woman director|duringcreditsstinger|aftercreditsstinger|post-credits scene|biography|duringcredits|aftercredits|live action|anime|adult animation|cgi|3d|imax|\d{4}s|\d+(st|nd|rd|th) century|europe|asia|africa|symbolism|loss of loved one|love at first sight|gun violence|(new york city|los angeles|london|paris|chicago|san francisco)(, .*)?|united states|usa|france|couple|murder|death|violence|friendship|love|family|husband wife relationship|father son relationship|mother daughter relationship|father daughter relationship|mother son relationship|brother brother relationship|sister sister relationship|cult film|independent film|short film|lgbt|gay theme|lesbian|nudity|sex|sexuality)$/i;

// Mots-clés les plus parlants d'un titre (les génériques écartés), dans l'ordre TMDB.
export function pickKeywords(list = [], n = 10) {
  return list.filter((k) => k?.id && !GENERIC_KEYWORD.test((k.name || '').trim())).slice(0, n);
}

// Mélange les recommandations TMDB (le public qui a aimé ce titre) et les titres trouvés par
// mots-clés (une liste par mot-clé : plus un titre revient, plus il est proche). Les titres
// présents des deux côtés passent en tête, puis les deux sources alternent. isOut écarte
// (titre lui-même, saga, « Je n'aime pas ») ; ne servent qu'à compléter jusqu'à min : les déjà vus,
// les titres liés par un seul mot-clé et les recommandations trop loin des genres du titre
// (genres : ses identifiants ; il faut 2 genres communs, ou 1 qui fait la moitié des siens).
export function similarMix(recos, keywordLists = [], { isOut = () => false, isSeen = () => false, genres = [], max = 18, min = 6, related = 12 } = {}) {
  const key = (m) => `${m.media}:${m.id}`;
  const near = (m) => {
    if (!genres.length) return true;
    const own = m.genre_ids || [];
    const common = own.filter((g) => genres.includes(g)).length;
    return common >= 2 || (common >= 1 && common * 2 >= own.length);
  };
  const hits = new Map();
  for (const list of keywordLists) {
    for (const m of new Map((list || []).map((x) => [key(x), x])).values()) {
      const h = hits.get(key(m)) || { m, n: 0 };
      h.n += 1;
      hits.set(key(m), h);
    }
  }
  // Avec 3 mots-clés ou plus, un titre qui n'en partage qu'un ne sert qu'à compléter.
  const strong = keywordLists.length >= 3 ? 2 : 1;
  const ranked = [...hits.values()]
    .sort((a, b) => b.n - a.n || (b.m.vote_count || 0) - (a.m.vote_count || 0))
    .slice(0, related);
  const byKeywords = ranked.filter((h) => h.n >= strong).map((h) => h.m);
  const weak = ranked.filter((h) => h.n < strong).map((h) => h.m);
  const both = recos.filter((m) => hits.has(key(m)));
  const restR = recos.filter((m) => !hits.has(key(m)) && near(m));
  const far = recos.filter((m) => !hits.has(key(m)) && !near(m));
  const restK = byKeywords.filter((m) => !both.some((b) => key(b) === key(m)));
  const restW = weak.filter((m) => !both.some((b) => key(b) === key(m)));
  const order = [...both];
  for (let i = 0; i < Math.max(restR.length, restK.length); i++) {
    if (restR[i]) order.push(restR[i]);
    if (restK[i]) order.push(restK[i]);
  }
  const seenKeys = new Set();
  const fresh = [];
  const spare = [];
  const filler = new Set([...restW, ...far]);
  for (const m of [...order, ...restW, ...far]) {
    if (seenKeys.has(key(m)) || isOut(m)) continue;
    seenKeys.add(key(m));
    (isSeen(m) || filler.has(m) ? spare : fresh).push(m);
  }
  const out = fresh.slice(0, max);
  while (out.length < min && spare.length) out.push(spare.shift());
  return out;
}
