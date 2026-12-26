// Recherche en langage naturel : « un thriller coréen des années 2000 pas trop long », « comme Inception mais en série »…
// 1) Analyse par règles (instantanée, sans réseau) ;
// 2) affinage par un LLM gratuit si disponible : Ollama en local (aucune clé), ou les offres gratuites de Groq / Gemini
//    si GROQ_API_KEY / GEMINI_API_KEY sont dans .env. Sans LLM, les règles suffisent.
// Le résultat (« intention ») est traduit en valeurs de filtres Découvrir (public/filters.js), puis les noms
// (personnes, thèmes, titre de référence) sont résolus en identifiants TMDB.

import { GENRES, THEMES } from './public/filters.js';

const strip = (s) => String(s || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/[’`]/g, "'");
const YEAR = new Date().getFullYear();

export const GENRE_LABELS = {
  action: 'Action', aventure: 'Aventure', animation: 'Animation', comedie: 'Comédie', crime: 'Policier', documentaire: 'Documentaire',
  drame: 'Drame', famille: 'Familial', fantastique: 'Fantastique', histoire: 'Historique', horreur: 'Horreur', musique: 'Musical',
  mystere: 'Mystère', romance: 'Romance', sf: 'Science-fiction', telefilm: 'Téléfilm', thriller: 'Thriller', guerre: 'Guerre', western: 'Western',
};

// Vocabulaire (texte sans accents, minuscules) → clé de genre.
const GENRE_WORDS = [
  ['sf', /\b(science[- ]?fiction|sci[- ]?fi|sf|futuriste|space opera|anticipation)\b/g],
  ['action', /\b(action|baston|explosions?|cascades?)\b/g],
  ['aventure', /\b(aventures?|epiques?|quete)\b/g],
  ['animation', /\b(animation|dessins? animes?|animes?|pixar|ghibli|manga)\b/g],
  ['comedie', /\b(comedies?|droles?|marrants?|humour|comiques?|rigoler|rire|feel[- ]?good|bonne humeur|leger)\b/g],
  ['crime', /\b(polars?|policiers?|criminels?|crimes?|mafia|gangsters?)\b/g],
  ['documentaire', /\b(documentaires?|docus?)\b/g],
  ['drame', /\b(drames?|dramatiques?|emouvants?|tristes?|pleurer|bouleversants?)\b/g],
  ['famille', /\b(familial|familiaux|en famille|pour (toute )?la famille|avec les enfants|pour (les )?enfants|pour les petits)\b/g],
  ['fantastique', /\b(fantastiques?|fantasy|magie|magiques?|sorciers?|dragons?)\b/g],
  ['histoire', /\b(historiques?|epoque|film d'histoire)\b/g],
  ['horreur', /\b(horreur|horrifiques?|epouvante|flippants?|qui fait peur|faire peur|terrifiants?|gore|slasher)\b/g],
  ['musique', /\b(musicals?|comedies? musicales?|musique|concerts?)\b/g],
  ['mystere', /\b(mysteres?|mysterieux|enquetes?|whodunit|detective)\b/g],
  ['romance', /\b(romances?|romantiques?|histoire d'amour|en amoureux|love story|comedie romantique)\b/g],
  ['thriller', /\b(thrillers?|suspense|tendus?|haletants?|angoissants?|intenses?|a suspense)\b/g],
  ['guerre', /\b(guerre|militaires?|soldats?)\b/g],
  ['western', /\b(westerns?|cow[- ]?boys?|far[- ]?west)\b/g],
];

// Thèmes : identifiants TMDB connus (filters.js) ou recherche du mot-clé anglais.
const THEME_WORDS = [
  [/\bbraquages?\b|\bcasse\b|\bheist\b/, 10051],
  [/\bvengeance\b|\bvenger\b/, 9748],
  [/\bsurvie\b|\bsurvival\b/, 10349],
  [/\b(histoires? vraies?|faits reels|inspire d'une histoire vraie|d'apres une histoire vraie)\b/, 9672],
  [/\bbiopics?\b|\bbiographi/, 5565],
  [/\btueurs? en serie\b|\bserial killers?\b/, 10714],
  [/\btueurs? a gages\b|\bhitman\b/, 2708],
  [/\bespion(s|nage)?\b/, 470],
  [/\bgangsters?\b|\bmafia\b/, 3149],
  [/\bcomplots?\b|\bconspiration/, 10410],
  [/\bneo[- ]?noir\b|\bfilm noir\b/, 207268],
  [/\bpsychologiques?\b/, 12565],
  [/\bvoyages? (dans|a travers) le temps\b|\btime travel\b/, 4379],
  [/\bdystopi/, 4565],
  [/\bpost[- ]?apo/, 4458],
  [/\bespace\b|\bspati(al|aux)\b|\bastronautes?\b/, 9882],
  [/\bintelligence artificielle\b|\bia\b/, 310],
  [/\bzombies?\b|\bmorts[- ]vivants\b/, 12377],
  [/\barts martiaux\b|\bkung[- ]?fu\b/, 779],
  [/\bprisons?\b|\bevasions?\b/, 378],
  [/\b(seconde|deuxieme|2e|2de|2nde) guerre mondiale\b|\bww2\b|\bnazis?\b/, 1956],
  [/\bsports?\b|\bsportifs?\b/, 6075],
  [/\bpassage a l'age adulte\b|\bados?\b|\badolescen/, 10683],
  [/\bvampires?\b/, 'vampire'],
  [/\bloups?[- ]garous?\b/, 'werewolf'],
  [/\bsuper[- ]?heros\b/, 'superhero'],
  [/\brequins?\b/, 'shark'],
  [/\bdinosaures?\b/, 'dinosaur'],
  [/\bpirates?\b/, 'pirate'],
  [/\bnoel\b/, 'christmas'],
  [/\bsous[- ]marins?\b/, 'submarine'],
  [/\bextra[- ]?terrestres?\b|\baliens?\b/, 'alien'],
  [/\brobots?\b/, 'robot'],
  [/\bcatastrophes?\b/, 'disaster'],
  [/\bboxe\b|\bboxeurs?\b/, 'boxing'],
  [/\bmaisons? hantees?\b|\bfantomes?\b/, 'haunted house'],
  [/\bexorcismes?\b|\bpossession\b/, 'exorcism'],
  [/\bproces\b|\btribunal\b/, 'courtroom'],
  [/\bguerre froide\b/, 'cold war'],
  [/\bvietnam\b/, 'vietnam war'],
  [/\bvikings?\b/, 'vikings (norsemen)'],
  [/\bsamoura/, 'samurai'],
  [/\bmedieva/, 'medieval'],
  [/\bcartels?\b|\btrafic de drogue\b/, 'drug cartel'],
  [/\bhackers?\b|\bpirates? informatiques?\b/, 'hacker'],
  [/\bmultivers\b/, 'multiverse'],
  [/\bboucles? temporelles?\b/, 'time loop'],
  [/\bamnesi/, 'amnesia'],
  [/\bpandemi|\bvirus\b|\bepidemi/, 'pandemic'],
  [/\bcyberpunk\b/, 'cyberpunk'],
  [/\bmonstres?\b/, 'monster'],
  [/\broad[- ]?(movie|trip)\b/, 'road movie'],
  [/\bd'apres un roman\b|\badaptation d'un (roman|livre)\b/, 'based on novel or book'],
  [/\bd'apres une bd\b|\bcomics\b/, 'based on comic'],
  [/\bjeux? video\b/, 'based on video game'],
];

// Plateformes (provider_id TMDB = packageId JustWatch).
export const PLATFORMS = [
  [/\bnetflix\b/, 8, 'Netflix'],
  [/\b(amazon|prime( video)?)\b/, 119, 'Prime Video'],
  [/\bdisney\b/, 337, 'Disney+'],
  [/\bcanal ?\+|\bcanal plus\b|\bcanal\b/, 381, 'Canal+'],
  [/\bhbo\b|\bmax\b/, 1899, 'HBO Max'],
  [/\bparamount\b/, 531, 'Paramount+'],
  [/\bapple( tv)?\b/, 350, 'Apple TV+'],
  [/\barte\b/, 234, 'Arte'],
  [/\btf1\b/, 1754, 'TF1+'],
  [/\bm6\b/, 147, 'M6+'],
  [/\bpluto\b/, 300, 'Pluto TV'],
  [/\bplex\b/, 538, 'Plex'],
  [/\bcrunchyroll\b/, 283, 'Crunchyroll'],
  [/\badn\b/, 415, 'ADN'],
];

const LANGS = [
  [/\bcoreens?(nes?)?\b|\bcoree\b|\bk[- ]?drama/, 'ko', 'Coréen'],
  [/\bjaponais(es?)?\b|\bjapon\b/, 'ja', 'Japonais'],
  [/\bfrancais(es?)?\b|\bfrenchy\b/, 'fr', 'Français'],
  [/\bamericain(e|s|es)?\b|\banglais(es?)?\b|\bbritanniques?\b|\bhollywood/, 'en', 'Anglais'],
  [/\bespagnols?(es?)?\b|\bespagne\b/, 'es', 'Espagnol'],
  [/\bitalien(ne)?s?\b|\bitalie\b/, 'it', 'Italien'],
  [/\ballemand(e|s|es)?\b|\ballemagne\b/, 'de', 'Allemand'],
  [/\bchinois(es?)?\b|\bhong[- ]kong\b/, 'zh', 'Chinois'],
  [/\bindien(ne)?s?\b|\bbollywood\b/, 'hi', 'Hindi'],
];
const LANG_LABEL = Object.fromEntries(LANGS.map(([, c, l]) => [c, l]));

const RUNTIMES = [100, 110, 120, 140, 160];
const nearestRuntime = (min) => RUNTIMES.find((r) => r >= min) || 160;

const NEG = /(pas d[e']\s*|pas trop d[e']\s*|sans\s+|sauf\s+|evite[rz]?\s+(les?\s+)?|aucun(e)?\s+|ni\s+|pas\s+(de\s+|d')?(films?|series?)\s+(d[e']\s*)?)$/;
const negated = (t, i) => NEG.test(t.slice(Math.max(0, i - 24), i));

const decade = (n) => {
  n = Number(n);
  if (n >= 1900) return n;
  return n >= 30 ? 1900 + n : 2000 + n;
};

// Nombres écrits en lettres : « années quatre-vingt-dix », « deux mille », « deux heures et demie ».
const DECADE_WORDS = { trente: 30, quarante: 40, cinquante: 50, soixante: 60, soixantedix: 70, quatrevingt: 80, quatrevingtdix: 90 };
const HOUR_WORDS = { un: 1, une: 1, deux: 2, trois: 3 };
export function spellNumbers(t) {
  return t
    .replace(/\bdeux mille(?:[- ](dix|vingt))?\b/g, (_, d) => (d === 'dix' ? '2010' : d === 'vingt' ? '2020' : '2000'))
    .replace(/\b(annees?\s+)(quatre[- ]vingts?(?:[- ]dix)?|soixante(?:[- ]dix)?|cinquante|quarante|trente)\b/g,
      (_, a, w) => a + DECADE_WORDS[w.replace(/[- ]/g, '').replace(/s$/, '')])
    .replace(/\b(une?|deux|trois|[1-4])\s*(?:heures?|h)(?:\s+et\s+(demie?|quart)|\s*(\d\d))?\b/g,
      (_, n, frac, min) => `${HOUR_WORDS[n] || n}h${frac ? (frac === 'quart' ? '15' : '30') : min || ''} `);
}

// Mots qui ne peuvent pas commencer un nom propre saisi en minuscules (« avec du suspense », « avec des zombies »…).
const NOT_NAME = /^(un|une|des|du|de|la|le|les|mon|ma|mes|ton|ta|tes|son|sa|ses|ma|nos|vos|leurs?|beaucoup|peu|plein|pas|moins|plus|tres|trop|enfants?|amis?|famille|copains?|copines?|ma copine|mon copain|suspense|action|humour|zombies?|vampires?|sous[- ]titres?|vf|vo|vostfr)$/;

// Analyse par règles → intention (même format que la sortie LLM normalisée).
export function parseRules(query) {
  const raw = String(query || '').trim();
  let t = ` ${spellNumbers(strip(raw))} `;
  const intent = emptyIntent();
  let signals = 0;

  // Titre de référence : « comme X », « dans le genre de X », « du style de X ».
  const sim = raw.match(/(?:\bcomme\b|dans le (?:genre|style) d[e']|du (?:genre|style) d[e']|similaires? [àa]|qui ressemblent? [àa]|fa[çc]on)\s*(?:le |la |les |l')?([^,;]+?)(?=\s+(?:mais|avec|sur|en|sans|pas|des ann[ée]es|d'avant|avant|apr[èe]s|depuis)\b|[,;.!?]|$)/i);
  if (sim && sim[1].trim().length > 1) {
    intent.similarTo = sim[1].trim();
    signals += 2;
    t = t.replace(strip(sim[0]), ' ');
  }

  // Personnes : « avec Tom Cruise », « de Christopher Nolan », « réalisé par Bong Joon-ho ».
  const NAME = "[A-ZÀ-Ý][\\p{L}'’.-]+(?:\\s+(?:de|du|del|van|von|da|di|le|la|[A-ZÀ-Ý][\\p{L}'’.-]+)){0,3}";
  const PEOPLE = new RegExp(`\\b(r[ée]alis[ée]e?s? par|jou[ée]e?s? par|avec|de|par|sc[ée]nario de)\\s+(${NAME})`, 'gu');
  for (const m of raw.matchAll(PEOPLE)) {
    const name = m[2].replace(/\s+(?:de|du|del|van|von|da|di|le|la)$/u, '').trim();
    if (name.split(/\s+/).length < 2 && !/^[A-ZÀ-Ý]/.test(name)) continue;
    if (/^(Netflix|Prime|Amazon|Disney|Canal|HBO|Max|Paramount|Apple|Arte|TF1|M6|Pluto|Plex|ADN|Crunchyroll|France)/i.test(name)) continue;
    const verb = strip(m[1]);
    const role = verb.startsWith('avec') || verb.startsWith('jou') ? 'act' : verb.startsWith('scenario') ? 'write' : 'dir';
    intent.people.push({ name, role });
    t = t.replace(strip(m[0]), ' ');
    signals += 2;
  }
  // Noms en minuscules après « avec » / « réalisé par » (vérifiés ensuite sur TMDB).
  for (const m of t.matchAll(/\b(avec|realise par|joue par)\s+([a-z][a-z'-]+(?:\s+[a-z][a-z'-]+){1,2})(?=\s+(?:et|qui|sur|en|des|dans|de|pas|sans|mais)\b|\s*[,;.!?]|\s*$)/g)) {
    const first = m[2].split(' ')[0];
    if (NOT_NAME.test(first) || NOT_NAME.test(m[2])) continue;
    intent.people.push({ name: m[2], role: m[1] === 'avec' || m[1] === 'joue par' ? 'act' : 'dir', guess: true });
    t = t.replace(m[0], ' ');
    signals += 1;
  }

  // Type
  const tv = t.search(/\b(series?|feuilletons?|saisons?|mini[- ]?series?|k[- ]?drama)\b/);
  const mv = t.search(/\b(films?|long[- ]metrages?|cinema)\b/);
  if (tv >= 0 && (mv < 0 || tv < mv)) intent.media = 'tv';
  else if (mv >= 0) intent.media = 'movie';
  if (intent.media) signals += 1;

  // Thèmes (avant les genres : « histoire vraie » ≠ « historique »)
  for (const [re, theme] of THEME_WORDS) {
    const m = t.match(re);
    if (!m) continue;
    const id = typeof theme === 'number' ? theme : null;
    const label = id ? THEMES.find((x) => x.id === id)?.name : m[0].trim();
    intent.themes.push(id ? { id, name: label } : { en: theme, name: m[0].trim().replace(/^\w/, (c) => c.toUpperCase()) });
    if (id === 9672) t = t.replace(m[0], ' ');
    signals += 1;
  }

  // Genres (avec négation : « pas de comédie », « sans horreur »)
  for (const [key, re] of GENRE_WORDS) {
    for (const m of t.matchAll(re)) {
      const list = negated(t, m.index) ? intent.excludeGenres : intent.genres;
      if (!list.includes(key)) list.push(key);
      signals += 1;
    }
  }
  intent.genres = intent.genres.filter((g) => !intent.excludeGenres.includes(g));

  // Années
  let m;
  if ((m = t.match(/\bannees?\s+(?:19|20)?(\d0)\b|\b(?:19|20)?(\d0)'?s\b/))) {
    const d = decade(m[1] || m[2]);
    Object.assign(intent, { yearFrom: d, yearTo: d + 9 });
  } else if ((m = t.match(/\bentre\s+((?:19|20)\d\d)\s+et\s+((?:19|20)\d\d)\b/))) {
    Object.assign(intent, { yearFrom: Number(m[1]), yearTo: Number(m[2]) });
  } else {
    if ((m = t.match(/\b(?:avant|d'avant|anterieurs? a)\s+(?:l'an\s+)?((?:19|20)\d\d)\b/))) intent.yearTo = Number(m[1]) - 1;
    if ((m = t.match(/\b(?:apres|depuis|a partir de|post)\s+((?:19|20)\d\d)\b/))) intent.yearFrom = Number(m[1]);
    if (!intent.yearFrom && !intent.yearTo && (m = t.match(/\b(?:en|de|sortie? en|sortis? en)\s+((?:19|20)\d\d)\b/))) {
      intent.yearFrom = intent.yearTo = Number(m[1]);
    }
  }
  if (/\b(recent(?:e|es|s)?|nouveaux?|nouvelles?|derniers?|dernieres?|nouveautes?|cette annee)\b/.test(t) && !intent.yearFrom) {
    intent.yearFrom = /\bcette annee\b/.test(t) ? YEAR : YEAR - 2;
    intent.sort = intent.sort || 'popularity';
  }
  if (/\b(classiques?|vieux|anciens?|old school|retro)\b/.test(t) && !intent.yearTo) {
    intent.yearTo = 1999;
    intent.cult = true;
  }
  if (intent.yearFrom || intent.yearTo) signals += 1;

  // Durée
  if ((m = t.match(/\b(?:moins d[e']|pas plus d[e']|max(?:imum)?|sous les?)\s*(\d)\s*h\s*(\d\d)?\b/))) {
    intent.maxRuntime = nearestRuntime(Number(m[1]) * 60 + Number(m[2] || 0));
  } else if ((m = t.match(/\b(?:moins d[e']|pas plus d[e']|max(?:imum)?)\s*(\d{2,3})\s*(?:min|minutes|mn)\b/))) {
    intent.maxRuntime = nearestRuntime(Number(m[1]));
  } else if (/\b(courts?|pas trop longs?|rapides?|vite fait|pas long)\b/.test(t)) {
    intent.maxRuntime = 110;
  }
  if (intent.maxRuntime) signals += 1;

  // Notes et notoriété
  if ((m = t.match(/\b(?:note|notes|plus de|au moins|minimum|superieure? a|>=?)\s*(\d(?:[.,]\d)?)(?:\s*\/\s*10|\s+sur\s+10)?(?![.,]?\d|\s*h\b|\s*h\d|\s*(?:min|ans)\b)/))) {
    const v = Number(m[1].replace(',', '.'));
    if (v > 0 && v <= 10) intent.minRating = v;
  } else if (/\b(chefs?[- ]d'oeuvres?|culte|cultes|incontournables?|meilleurs?|meilleures?|excellents?|tres bien notes?|les plus grands)\b/.test(t)) {
    intent.minRating = 7.8;
    intent.cult = true;
  } else if (/\b(bien notes?|bons?|bonnes?|de qualite|acclames?)\b/.test(t)) {
    intent.minRating = 7.2;
  }
  if (/\b(meconnus?|pepites?|peu connus?|caches?|sous[- ]estimes?|confidentiels?|perles? rares?|obscurs?|pas connus?)\b/.test(t)) intent.obscure = true;
  if (/\b(populaires?|tendance|du moment|a la mode|dont tout le monde parle|cartonne)\b/.test(t)) intent.sort = 'popularity';
  if (/\b(blockbusters?|gros succes|grand spectacle|gros budgets?)\b/.test(t)) intent.sort = 'revenue';
  if (intent.minRating || intent.obscure || intent.sort) signals += 1;

  // Où
  if (/\b(gratuits?|gratuitement|replay|sans payer|sans abonnement)\b/.test(t)) intent.where = 'replay';
  else if (/\b(partout|n'importe ou|toutes (les )?plateformes)\b/.test(t)) intent.where = 'all';
  else if (/\b(mes abos|mes abonnements|chez moi)\b/.test(t)) intent.where = 'mine';
  for (const [re, id, name] of PLATFORMS) {
    if (re.test(t) && !(id === 1899 && !/\bhbo\b|\bsur max\b/.test(t))) intent.platforms.push({ id, name });
  }
  if (/\bfrance ?\.?tv\b|\bfrance (2|3|4|5|televisions?)\b/.test(t)) intent.where = 'replay';
  if (intent.where || intent.platforms.length) signals += 1;

  // Langue originale (pas pour « en français » = doublage)
  for (const [re, code] of LANGS) {
    const lm = t.match(re);
    if (lm && !(code === 'fr' && /\ben (vf|francais)\b/.test(t) && !/\b(films?|series?|cinema) francais/.test(t))) {
      intent.language = code;
      signals += 1;
      break;
    }
  }

  return { intent, signals };
}

export function emptyIntent() {
  return {
    media: null, genres: [], excludeGenres: [], themes: [], people: [], yearFrom: null, yearTo: null, maxRuntime: null,
    minRating: null, obscure: false, cult: false, sort: null, language: null, where: null, platforms: [], similarTo: null, title: null,
  };
}

// Sortie LLM → intention validée.
export function normalizeLlm(o) {
  const out = emptyIntent();
  if (!o || typeof o !== 'object') return out;
  const keys = (list) => (Array.isArray(list) ? list.map((g) => strip(g).replace(/[^a-z]/g, '')).map((g) => (g === 'sciencefiction' ? 'sf' : g)).filter((g) => g in GENRE_LABELS) : []);
  if (o.media === 'movie' || o.media === 'tv') out.media = o.media;
  out.genres = keys(o.genres);
  out.excludeGenres = keys(o.exclude_genres);
  out.themes = (Array.isArray(o.themes) ? o.themes : []).filter((x) => typeof x === 'string' && x.trim()).slice(0, 3)
    .map((en) => ({ en: en.trim().toLowerCase(), name: en.trim() }));
  out.people = (Array.isArray(o.people) ? o.people : []).filter((p) => p && typeof p.name === 'string' && p.name.trim())
    .slice(0, 3).map((p) => ({ name: p.name.trim(), role: ['act', 'dir', 'write'].includes(p.role) ? p.role : 'any' }));
  const yr = (v) => (Number.isInteger(Number(v)) && Number(v) >= 1900 && Number(v) <= YEAR + 2 ? Number(v) : null);
  out.yearFrom = yr(o.year_from);
  out.yearTo = yr(o.year_to);
  if (Number(o.max_runtime) >= 60) out.maxRuntime = nearestRuntime(Number(o.max_runtime));
  if (Number(o.min_rating) > 0 && Number(o.min_rating) <= 10) out.minRating = Number(o.min_rating);
  out.obscure = o.obscure === true;
  if (['popularity', 'rating', 'recent', 'revenue'].includes(o.sort)) out.sort = o.sort;
  if (typeof o.language === 'string' && LANG_LABEL[o.language]) out.language = o.language;
  if (['mine', 'replay', 'all'].includes(o.where)) out.where = o.where;
  const pl = Array.isArray(o.platforms) ? o.platforms : [];
  for (const name of pl) {
    const hit = PLATFORMS.find(([re]) => re.test(` ${strip(name)} `));
    if (hit && !out.platforms.some((p) => p.id === hit[1])) out.platforms.push({ id: hit[1], name: hit[2] });
  }
  if (typeof o.similar_to === 'string' && o.similar_to.trim()) out.similarTo = o.similar_to.trim();
  if (typeof o.title === 'string' && o.title.trim()) out.title = o.title.trim();
  return out;
}

// Le LLM complète les règles : ses champs renseignés l'emportent, les règles gardent le reste.
export function mergeIntents(rules, llm) {
  const out = { ...rules };
  for (const [k, v] of Object.entries(llm)) {
    if (Array.isArray(v) ? v.length : v !== null && v !== false) out[k] = v;
  }
  // Des noms trouvés par règles (majuscules) restent si le LLM n'en a pas vu.
  if (!llm.people.length) out.people = rules.people.filter((p) => !p.guess);
  return out;
}

const SORTS = { popularity: 'popularity.desc', rating: 'vote_average.desc', recent: 'primary_release_date.desc', revenue: 'revenue.desc' };
const DEFAULT_EXCLUDE = ['animation', 'famille', 'telefilm'];

// Intention → valeurs de filtres (hors personnes / thèmes non résolus) + puces affichées.
export function intentToValues(intent) {
  const v = {};
  const chips = [];
  if (intent.media) {
    v.media = intent.media;
    chips.push(intent.media === 'tv' ? 'Séries' : 'Films');
  }
  v.genres = intent.genres.map((g) => GENRES[g]).filter(Boolean);
  intent.genres.forEach((g) => chips.push(GENRE_LABELS[g]));
  v.excludeGenres = [...new Set([...DEFAULT_EXCLUDE.filter((g) => !intent.genres.includes(g)), ...intent.excludeGenres])]
    .map((g) => GENRES[g]).filter(Boolean);
  intent.excludeGenres.forEach((g) => chips.push(`Sans ${GENRE_LABELS[g].toLowerCase()}`));

  if (intent.yearFrom || intent.yearTo) {
    v.years = { from: intent.yearFrom ? String(intent.yearFrom) : '', to: intent.yearTo ? String(intent.yearTo) : '' };
    const { yearFrom: a, yearTo: b } = intent;
    chips.push(a && b && b - a === 9 && a % 10 === 0 ? `Années ${a}` : a && b ? (a === b ? `${a}` : `${a} – ${b}`) : a ? `Depuis ${a}` : `Avant ${b + 1}`);
  }
  if (intent.maxRuntime) {
    v.maxRuntime = intent.maxRuntime;
    chips.push(`Moins de ${Math.floor(intent.maxRuntime / 60)}h${String(intent.maxRuntime % 60).padStart(2, '0').replace(/^00$/, '')}`);
  }

  // Notoriété : plus souple qu'une recherche par filtres (sinon une demande précise ne trouve rien).
  const people = intent.people.length > 0;
  v.minRating = intent.minRating ?? (people ? 0 : intent.obscure ? 7 : 6.5);
  v.minVotes = people ? 0 : intent.obscure ? 200 : intent.cult ? 3000 : 500;
  v.maxVotes = intent.obscure ? 3000 : 0;
  if (intent.minRating) chips.push(`Note ≥ ${intent.minRating}`);
  if (intent.obscure) chips.push('Méconnus');
  if (intent.cult && !intent.minRating) chips.push('Incontournables');
  v.sort = SORTS[intent.sort] || (people ? 'popularity.desc' : 'vote_average.desc');
  if (intent.sort === 'popularity') chips.push('Populaires');
  if (intent.sort === 'revenue') chips.push('Gros succès');
  if (intent.language) {
    v.language = intent.language;
    chips.push(LANG_LABEL[intent.language]);
  }
  if (intent.where) {
    v.where = intent.where;
    chips.push({ mine: 'Sur mes abos', replay: 'Gratuit / replay', all: 'Partout' }[intent.where]);
  }
  v.platforms = intent.platforms.map((p) => p.id);
  intent.platforms.forEach((p) => chips.push(`Sur ${p.name}`));
  return { values: v, chips };
}

// --- LLM gratuits --------------------------------------------------------------

const SYSTEM = `Tu traduis une demande de film ou de série (en français) en critères de recherche TMDB.
Réponds UNIQUEMENT par un objet JSON. Clés possibles (omets celles qui ne sont pas demandées) :
- "media": "movie" ou "tv"
- "genres", "exclude_genres": listes parmi action, aventure, animation, comedie, crime, documentaire, drame, famille, fantastique, histoire, horreur, musique, mystere, romance, sf, thriller, guerre, western
- "themes": mots-clés TMDB en anglais (ex. "heist", "time travel", "serial killer", "revenge"), seulement s'ils sont explicites, 3 maximum
- "people": [{"name": "nom complet correctement orthographié", "role": "act" | "dir" | "write" | "any"}]
- "year_from", "year_to": années (entiers)
- "max_runtime": durée maximale en minutes
- "min_rating": note minimale sur 10
- "obscure": true si l'utilisateur veut des titres méconnus
- "sort": "popularity" | "rating" | "recent" | "revenue"
- "language": code ISO 639-1 de la langue originale (ko, ja, fr, en, es, it, de, zh, hi)
- "where": "mine" (mes abonnements) | "replay" (gratuit) | "all" (partout)
- "platforms": noms de plateformes citées (Netflix, Prime Video, Disney+, Canal+, HBO Max, Paramount+, Apple TV+, Arte, TF1+, M6+, ADN, Crunchyroll)
- "similar_to": titre original de l'œuvre de référence si la demande dit « comme X » ou « dans le genre de X »
- "title": titre original exact si la demande décrit une œuvre précise sans la nommer
N'invente aucun critère absent de la demande.`;

const EXAMPLE_Q = 'un thriller coréen des années 2000 pas trop long, sans horreur';
const EXAMPLE_A = '{"media":"movie","genres":["thriller"],"exclude_genres":["horreur"],"language":"ko","year_from":2000,"year_to":2009,"max_runtime":110}';

const OLLAMA_URL = (process.env.OLLAMA_URL || 'http://127.0.0.1:11434').replace(/\/$/, '');
let ollamaState = { at: 0, model: null };

async function ollamaModel() {
  if (Date.now() - ollamaState.at < 60_000) return ollamaState.model;
  let model = null;
  try {
    const res = await fetch(`${OLLAMA_URL}/api/tags`, { signal: AbortSignal.timeout(800) });
    const names = ((await res.json()).models || []).map((m) => m.name);
    const wanted = process.env.OLLAMA_MODEL || 'qwen3:8b';
    // Modèle demandé, sinon un modèle local (les modèles « cloud » d'Ollama demandent un compte).
    model = names.find((n) => n === wanted || n === `${wanted}:latest`) || names.find((n) => !/cloud/.test(n) && !/embed/.test(n)) || null;
  } catch { /* Ollama pas lancé */ }
  ollamaState = { at: Date.now(), model };
  return model;
}

export async function llmEngine() {
  if (process.env.GROQ_API_KEY) return { engine: 'groq', model: process.env.GROQ_MODEL || 'llama-3.3-70b-versatile' };
  if (process.env.GEMINI_API_KEY) return { engine: 'gemini', model: process.env.GEMINI_MODEL || 'gemini-2.5-flash' };
  const model = await ollamaModel();
  return model ? { engine: 'ollama', model } : { engine: null, model: null };
}

const messages = (q) => [
  { role: 'system', content: SYSTEM },
  { role: 'user', content: EXAMPLE_Q },
  { role: 'assistant', content: EXAMPLE_A },
  { role: 'user', content: q },
];

async function callLlm(q, { engine, model }) {
  if (engine === 'groq') {
    const res = await fetch('https://api.groq.com/openai/v1/chat/completions', {
      method: 'POST',
      headers: { 'content-type': 'application/json', authorization: `Bearer ${process.env.GROQ_API_KEY}` },
      body: JSON.stringify({ model, messages: messages(q), temperature: 0, response_format: { type: 'json_object' } }),
      signal: AbortSignal.timeout(15_000),
    });
    if (!res.ok) throw new Error(`Groq ${res.status}`);
    return JSON.parse((await res.json()).choices[0].message.content);
  }
  if (engine === 'gemini') {
    const res = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-goog-api-key': process.env.GEMINI_API_KEY },
      body: JSON.stringify({
        systemInstruction: { parts: [{ text: SYSTEM }] },
        contents: [
          { role: 'user', parts: [{ text: EXAMPLE_Q }] },
          { role: 'model', parts: [{ text: EXAMPLE_A }] },
          { role: 'user', parts: [{ text: q }] },
        ],
        generationConfig: { temperature: 0, responseMimeType: 'application/json' },
      }),
      signal: AbortSignal.timeout(15_000),
    });
    if (!res.ok) throw new Error(`Gemini ${res.status}`);
    return JSON.parse((await res.json()).candidates[0].content.parts[0].text);
  }
  if (engine === 'ollama') {
    const res = await fetch(`${OLLAMA_URL}/api/chat`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ model, messages: messages(q), format: 'json', stream: false, think: false, keep_alive: '30m', options: { temperature: 0 } }),
      signal: AbortSignal.timeout(30_000),
    });
    if (!res.ok) throw new Error(`Ollama ${res.status}`);
    return JSON.parse((await res.json()).message.content);
  }
  return null;
}

// Texte libre (rappels de séries…) avec le même moteur gratuit ; null si aucun n'est disponible ou s'il échoue.
export async function llmText(system, user, { timeout = 60_000 } = {}) {
  const { engine, model } = await llmEngine();
  if (!engine) return null;
  const msgs = [{ role: 'system', content: system }, { role: 'user', content: user }];
  let text = null;
  if (engine === 'groq') {
    const res = await fetch('https://api.groq.com/openai/v1/chat/completions', {
      method: 'POST',
      headers: { 'content-type': 'application/json', authorization: `Bearer ${process.env.GROQ_API_KEY}` },
      body: JSON.stringify({ model, messages: msgs, temperature: 0.2 }),
      signal: AbortSignal.timeout(timeout),
    });
    if (!res.ok) throw new Error(`Groq ${res.status}`);
    text = (await res.json()).choices?.[0]?.message?.content;
  } else if (engine === 'gemini') {
    const res = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-goog-api-key': process.env.GEMINI_API_KEY },
      body: JSON.stringify({ systemInstruction: { parts: [{ text: system }] }, contents: [{ role: 'user', parts: [{ text: user }] }], generationConfig: { temperature: 0.2 } }),
      signal: AbortSignal.timeout(timeout),
    });
    if (!res.ok) throw new Error(`Gemini ${res.status}`);
    text = (await res.json()).candidates?.[0]?.content?.parts?.map((x) => x.text).join('');
  } else {
    const res = await fetch(`${OLLAMA_URL}/api/chat`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ model, messages: msgs, stream: false, think: false, keep_alive: '30m', options: { temperature: 0.2 } }),
      signal: AbortSignal.timeout(timeout),
    });
    if (!res.ok) throw new Error(`Ollama ${res.status}`);
    text = (await res.json()).message?.content;
  }
  text = String(text || '').replace(/<think>[\s\S]*?<\/think>/g, '').trim();
  return text ? { text, engine, model } : null;
}

// --- Résolution TMDB -------------------------------------------------------------

export function createAsk({ tmdb }) {
  const get = async (p, params) => {
    const r = await tmdb(p, new URLSearchParams(params));
    return r.status === 200 ? JSON.parse(r.body) : {};
  };
  const cache = new Map();

  async function person({ name, role, guess }) {
    const d = await get('search/person', { query: name, include_adult: 'false' });
    const want = strip(name).split(/\s+/);
    const hit = (d.results || []).find((p) => {
      const have = strip(p.name).split(/[\s-]+/);
      return want.every((w) => have.some((h) => h === w || h.startsWith(w)));
    });
    if (!hit || (guess && hit.popularity < 1)) return null;
    const dept = hit.known_for_department;
    const r = role === 'any' || !role ? (dept === 'Directing' ? 'dir' : dept === 'Acting' ? 'act' : 'any') : role;
    return { id: hit.id, name: hit.name, profile_path: hit.profile_path, role: r };
  }

  async function keyword(t) {
    if (t.id) return { id: t.id, name: t.name };
    const d = await get('search/keyword', { query: t.en });
    const list = d.results || [];
    const hit = list.find((k) => k.name.toLowerCase() === t.en) || list[0];
    return hit ? { id: hit.id, name: t.name } : null;
  }

  async function work(title, media) {
    const d = await get('search/multi', { query: title, include_adult: 'false' });
    const list = (d.results || []).filter((r) => (r.media_type === 'movie' || r.media_type === 'tv') && r.vote_count > 20);
    const exact = list.filter((r) => [r.title, r.name, r.original_title, r.original_name].some((x) => x && strip(x) === strip(title)));
    const pick = (exact.length ? exact : list).sort((a, b) => (exact.length ? b.vote_count - a.vote_count : 0))
      .find((r) => !media || r.media_type === media) || (exact[0] || list[0]);
    if (!pick) return null;
    return {
      media: pick.media_type, id: pick.id, title: pick.title || pick.name, poster_path: pick.poster_path,
      release_date: pick.release_date || pick.first_air_date || '', vote_average: pick.vote_average, vote_count: pick.vote_count,
      genre_ids: pick.genre_ids, popularity: pick.popularity,
    };
  }

  async function resolve(intent, engine) {
    const { values, chips } = intentToValues(intent);
    const [people, keywords, similar, match] = await Promise.all([
      Promise.all(intent.people.map((p) => person(p).catch(() => null))),
      Promise.all(intent.themes.map((t) => keyword(t).catch(() => null))),
      intent.similarTo ? work(intent.similarTo).catch(() => null) : null,
      intent.title ? work(intent.title, intent.media).catch(() => null) : null,
    ]);
    values.people = people.filter(Boolean);
    values.keywords = keywords.filter(Boolean);
    if (!values.people.length && intent.people.length) {
      // Personnes introuvables : on retire la souplesse pensée pour elles.
      Object.assign(values, intentToValues({ ...intent, people: [] }).values, { people: [], keywords: values.keywords });
    }
    const ROLE = { act: 'Avec', dir: 'De', write: 'Écrit par', any: 'Avec' };
    const extra = [
      ...values.people.map((p) => `${ROLE[p.role] || 'Avec'} ${p.name}`),
      ...values.keywords.map((k) => k.name),
      ...(similar ? [`Comme ${similar.title}`] : []),
    ];
    if (similar && !intent.media) values.media = similar.media;
    return { engine, values, chips: [...chips, ...extra], similarTo: similar, match };
  }

  async function ask(q, { fast = false } = {}) {
    q = String(q || '').trim().slice(0, 300);
    const { intent: rules, signals } = parseRules(q);
    const llm = fast ? { engine: null } : await llmEngine();
    const key = `${llm.engine || 'rules'}|${strip(q)}`;
    if (cache.has(key)) return cache.get(key);
    let intent = rules;
    let engine = 'rules';
    if (llm.engine) {
      try {
        intent = mergeIntents(rules, normalizeLlm(await callLlm(q, llm)));
        engine = llm.engine;
      } catch (err) {
        console.error('LLM :', err.message);
      }
    } else {
      intent = { ...rules, people: rules.people };
    }
    const out = { ...(await resolve(intent, engine)), signals };
    if (cache.size > 500) cache.delete(cache.keys().next().value);
    cache.set(key, out);
    return out;
  }

  return { ask };
}
