// Retrouver la saison d'un épisode quand la plateforme n'affiche que son numéro (Netflix : « E1 La corde au cou »).
// Trois indices, du plus sûr au moins sûr ; sans certitude on ne devine pas, l'appli demande la saison.
//   1. le nom de l'épisode, comparé à TMDB ;
//   2. l'adresse : chez Netflix les identifiants d'une saison se suivent (…3939 = E1, …3940 = E2),
//      donc « identifiant − numéro » est le même pour toute la saison : un épisode reconnu les reconnaît tous ;
//   3. l'enchaînement : une saison finie juste avant le premier épisode de la suivante.

const norm = (s = '') => String(s).toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^a-z0-9]+/g, ' ').trim();

// « Épisode 5 », « Chapitre 2 »… : ne distingue pas les saisons à lui seul.
const GENERIC = /^(?:episode|chapitre|chapter|partie|part|folge|capitulo)?\s*\d*$/;

const EP_ONLY = /^(?:É|E|Ép|Ep)\.?\s*(\d{1,4})\b\s*[:·\-–]?\s*/i;

// « E5 Le duel » → { epNo: 5, name: 'Le duel' } ; sinon null.
export function splitEpisode(line = '') {
  const m = String(line).match(EP_ONLY);
  return m && Number(m[1]) > 0 ? { epNo: Number(m[1]), name: line.slice(m[0].length).trim() } : null;
}

// Netflix avec pub : pendant la coupure le lecteur contient un bloc de 898 s, quel que soit le titre. Ce n'est pas l'épisode.
export const isAdBlock = (x) => x.service === 'netflix' && Math.abs(x.duration - 898) < 1;

// Repère commun aux épisodes d'une même saison, tiré de l'adresse Netflix ; sinon null.
export function anchorOf(url, epNo) {
  const id = Number(String(url || '').match(/^https:\/\/www\.netflix\.com\/watch\/(\d+)$/)?.[1]);
  return id && epNo ? id - epNo : null;
}

// Au passage automatique à l'épisode suivant, l'adresse change parfois avant le titre : le repère se décale alors de 1.
const DRIFT = 2;
const nearest = (list, a) => list.filter((x) => Math.abs(x - a) <= DRIFT).sort((x, y) => Math.abs(x - a) - Math.abs(y - a))[0] ?? null;

// Saison déjà connue pour ce repère, à un léger décalage près.
export function knownSeason(anchors = {}, a) {
  const k = a && nearest(Object.keys(anchors).map(Number), a);
  return k ? anchors[k] : null;
}

const numbered = (seasons) => seasons.filter((s) => s.season_number > 0);

// Saisons possibles pour cet épisode (une seule = certain).
export function seasonCandidates({ epNo, name = '' }, seasons) {
  const having = numbered(seasons).filter((s) => s.episodes.some((e) => e.episode_number === epNo));
  const want = norm(name);
  if (!GENERIC.test(want)) {
    const named = having.filter((s) => s.episodes.some((e) => e.episode_number === epNo && norm(e.name) === want));
    if (named.length) return named.map((s) => s.season_number);
  } else if (want) {
    // Nom passe-partout : écarte quand même les saisons où cet épisode porte un vrai titre.
    const plain = having.filter((s) => GENERIC.test(norm(s.episodes.find((e) => e.episode_number === epNo).name)));
    if (plain.length) return plain.map((s) => s.season_number);
  }
  return having.map((s) => s.season_number);
}

const FOLLOW = 14 * 864e5;

// Saisons des lectures d'une série. sessions : { epNo, episodeTitle, url, season, startedAt, updatedAt } ;
// known : repères déjà connus { [repère]: saison }. Renvoie les repères complétés.
export function resolveAnchors(sessions, seasons, known = {}) {
  const anchors = { ...known };
  const count = new Map();
  for (const s of sessions) {
    const a = anchorOf(s.url, s.epNo);
    if (a) count.set(a, (count.get(a) || 0) + 1);
  }
  // Repères les plus fréquents d'abord ; ceux décalés de 1 ou 2 les rejoignent.
  const groups = new Map();
  for (const a of [...count.keys()].sort((x, y) => count.get(y) - count.get(x) || x - y)) {
    const near = nearest([...groups.keys()], a);
    const mine = sessions.filter((s) => anchorOf(s.url, s.epNo) === a);
    if (near) groups.get(near).push(...mine); else groups.set(a, mine);
  }
  for (const [a, list] of groups) {
    const known1 = knownSeason(anchors, a);
    if (known1) { anchors[a] = known1; continue; }
    // Tous les épisodes du groupe doivent s'accorder.
    const sets = list.map((s) => (s.season ? [s.season] : seasonCandidates({ epNo: s.epNo, name: s.episodeTitle }, seasons)));
    const common = sets.reduce((x, y) => x.filter((n) => y.includes(n)));
    if (common.length === 1) anchors[a] = common[0];
  }
  // Enchaînement, de la saison la plus récente à la plus ancienne.
  const order = [...groups.keys()].sort((x, y) => y - x);
  for (let i = 1; i < order.length; i += 1) {
    const next = anchors[order[i - 1]];
    if (anchors[order[i]] || !next || next < 2) continue;
    const prev = numbered(seasons).find((s) => s.season_number === next - 1);
    if (!prev) continue;
    const mine = groups.get(order[i]);
    const last = mine.reduce((x, y) => (y.epNo > x.epNo ? y : x));
    const first = groups.get(order[i - 1]).filter((s) => s.epNo === 1).sort((x, y) => x.startedAt - y.startedAt)[0];
    const fits = mine.every((s) => seasonCandidates({ epNo: s.epNo, name: s.episodeTitle }, seasons).includes(next - 1));
    if (fits && first && last.epNo >= prev.episodes.length - 1 && first.startedAt >= last.startedAt && first.startedAt - last.updatedAt < FOLLOW) {
      anchors[order[i]] = next - 1;
    }
  }
  return anchors;
}

// Saison d'une lecture : repère connu, sinon seule possibilité ; null s'il reste un doute.
export function seasonOf(s, seasons, anchors = {}) {
  const k = knownSeason(anchors, anchorOf(s.url, s.epNo));
  if (k) return k;
  const c = seasonCandidates({ epNo: s.epNo, name: s.episodeTitle }, seasons);
  return c.length === 1 ? c[0] : null;
}
