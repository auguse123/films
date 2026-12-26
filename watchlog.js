// Suivi de lecture envoyé par l'extension Chrome (dossier extension/) : titre, épisode et position du lecteur vidéo
// des plateformes (Netflix, Prime Video, Disney+…), lus dans la page sans toucher au flux ni aux DRM.
// Rien ne sort de la machine : tout va dans data/watchlog.json. Le serveur relie chaque lecture à un titre TMDB et
// regroupe les envois en sessions ; l'appli en tire l'historique, la progression des séries, « En cours » et la note de fin.

import { splitEpisode, isAdBlock, resolveAnchors, seasonOf, seasonCandidates, anchorOf, knownSeason } from './episodes.js';

export const DONE_AT = 0.9; // 90 % vus (générique de fin compris) = fini
export const SESSION_GAP = 3 * 3600e3; // au-delà, une reprise du même épisode ouvre une nouvelle session
const MAX_SESSIONS = 1000;

export const SERVICES = {
  netflix: 'Netflix', prime: 'Prime Video', disney: 'Disney+', canal: 'Canal+', max: 'HBO Max', apple: 'Apple TV+',
  paramount: 'Paramount+', francetv: 'france.tv', arte: 'ARTE', tf1: 'TF1+', m6: 'M6+', crunchyroll: 'Crunchyroll',
};
// Identifiants TMDB des plateformes (champ « Où » du journal).
export const PROVIDER_IDS = { netflix: 8, prime: 119, disney: 337, canal: 381, max: 1899, apple: 350, paramount: 531, crunchyroll: 283 };

// Domaines de chaque plateforme : seule une adresse de ces sites est gardée pour « Reprendre ».
const HOSTS = {
  netflix: ['netflix.com'], prime: ['primevideo.com', 'amazon.fr', 'amazon.com'], disney: ['disneyplus.com'], canal: ['canalplus.com'],
  max: ['max.com', 'hbomax.com'], apple: ['tv.apple.com'], paramount: ['paramountplus.com'], francetv: ['france.tv'], arte: ['arte.tv'],
  tf1: ['tf1.fr'], m6: ['m6.fr'], crunchyroll: ['crunchyroll.com'],
};

// Adresse https du site de la plateforme, sans paramètres ; sinon null.
export function cleanUrl(u, service) {
  let x;
  try { x = new URL(String(u)); } catch { return null; }
  const h = x.hostname;
  if (x.protocol !== 'https:' || !HOSTS[service]?.some((d) => h === d || h.endsWith(`.${d}`))) return null;
  return (x.origin + x.pathname).slice(0, 500);
}

const num = (v) => (Number.isFinite(Number(v)) && v !== null && v !== '' ? Number(v) : null);
const text = (v, max = 200) => (typeof v === 'string' ? v.replace(/\s+/g, ' ').trim().slice(0, max) : '');

// « S1:E3 », « S1 E3 », « Saison 1, ép. 3 », « Season 2, Ep. 5 », « S2 É5 », « Saison 1 Épisode 3 ».
export function parseEpisode(str = '') {
  const m = String(str).match(/\b(?:S|Saison|Season|Staffel|Temporada)\s*(\d{1,2})\s*[:,.\-–]?\s*(?:É|E|Ép|Ep|Épisode|Episode|Folge)\.?\s*(\d{1,4})\b/i);
  return m ? { season: Number(m[1]), episode: Number(m[2]) } : null;
}

// Saison et épisode : donnés par l'extension, « S2:E9 », ou séparés (« … - Saison 2 » et « Episode 9 : … »).
function episodeOf(b, title, episodeTitle) {
  if (num(b.season) && num(b.episode)) return { season: num(b.season), episode: num(b.episode) };
  const all = `${title} · ${episodeTitle}`;
  const se = parseEpisode(episodeTitle) || parseEpisode(all);
  if (se) return se;
  const season = num(b.season) || Number(all.match(/\b(?:Saison|Season)\s*(\d{1,2})\b/i)?.[1]) || null;
  const episode = num(b.episode) || Number(all.match(/\b(?:É|E)pisode\s*(\d{1,4})\b/i)?.[1]) || null;
  return season && episode ? { season, episode } : null;
}

export const AD_BREAK = /\s+(?:commencera|reprendra|commence|reprend)\s+apr[eè]s\s+(?:la|les)\s+pubs?\.?$|\s+will\s+(?:start|resume|begin)\s+after\s+the\s+ads?\.?$/i;

// Envoi de l'extension → lecture propre, ou null.
export function cleanPing(b) {
  if (!b || typeof b !== 'object' || !SERVICES[b.service]) return null;
  // « The Big Bang Theory - Saison 2 » → « The Big Bang Theory » (la saison est lue à part).
  // Filet : coupure pub de Netflix (« Lupin commencera après la pub ») prise pour le titre.
  const rawTitle = text(b.title).replace(AD_BREAK, '').trim();
  const title = rawTitle.replace(/\s*[-–—:,|]?\s*\b(?:Saison|Season)\s*\d{1,2}$/i, '') || rawTitle;
  const position = num(b.position);
  const duration = num(b.duration);
  if (!title || position === null || !duration || duration < 60 || position < 0) return null;
  const ep = episodeOf(b, rawTitle, text(b.episodeTitle, 160));
  const only = ep ? null : splitEpisode(text(b.episodeTitle, 160)); // « E5 Le duel » : saison absente, retrouvée plus loin
  return {
    service: b.service, title,
    season: ep?.season ?? null, episode: ep?.episode ?? null, ...(only ? { epNo: only.epNo } : {}),
    episodeTitle: only ? only.name : text(b.episodeTitle, 160).replace(/^.*?\b(?:S|Saison|Season)\s*\d+\s*[:,.]?\s*(?:É|E|Ép|Ep|Épisode|Episode)\.?\s*\d+\s*[:·\-–]?\s*/i, '')
      .replace(/^(?:É|E)pisode\s*\d+\s*[:·\-–]\s*/i, ''), // « Episode 9 : La triangulation des asperges »
    url: cleanUrl(b.url, b.service),
    position: Math.min(position, duration), duration, ended: !!b.ended,
  };
}

const normTitle = (s = '') => s.toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^a-z0-9]+/g, ' ').trim();

// Meilleur résultat TMDB (search/multi) : titre identique d'abord, série si un épisode est connu, film si c'est long.
export function pickMatch(results = [], { title, episode = null, duration = 0 }) {
  const want = normTitle(title);
  const list = results.filter((r) => r.media_type === 'movie' || r.media_type === 'tv');
  const score = (r) => {
    const names = [r.title, r.name, r.original_title, r.original_name].filter(Boolean).map(normTitle);
    let s = names.includes(want) ? 100 : names.some((n) => n.startsWith(want) || want.startsWith(n)) ? 40 : 0;
    if (episode !== null) s += r.media_type === 'tv' ? 60 : -60;
    else if (duration > 75 * 60) s += r.media_type === 'movie' ? 25 : 0;
    s += Math.min(20, Math.log10(1 + (r.popularity || 0)) * 8) + Math.min(10, (r.vote_count || 0) / 500);
    return s;
  };
  const best = list.map((r) => ({ r, s: score(r) })).sort((a, b) => b.s - a.s)[0];
  if (!best || best.s < 40) return null;
  const r = best.r;
  return { media: r.media_type, id: r.id, key: `${r.media_type}:${r.id}`, name: r.title || r.name, poster_path: r.poster_path || null,
    release_date: r.release_date || r.first_air_date || null, genre_ids: r.genre_ids || [] };
}

// Ajoute un envoi à la session en cours (même service, titre et épisode, moins de 3 h d'écart) ou en ouvre une.
export function mergePing(sessions, ping, now = Date.now(), newId = () => now.toString(36)) {
  const pct = ping.position / ping.duration;
  const done = ping.ended || pct >= DONE_AT;
  const near = (x) => Math.abs(now - x.updatedAt) < SESSION_GAP;
  let s = sessions.find((x) => x.service === ping.service && x.title === ping.title && x.season === ping.season
    && x.episode === ping.episode && (x.epNo ?? null) === (ping.epNo ?? null) && near(x));
  // Même page, épisode enfin connu (Netflix : le titre complet n'apparaît qu'avec les commandes) : on complète la session.
  if (!s && ping.url && ping.episode !== null) {
    s = sessions.find((x) => x.service === ping.service && x.url === ping.url && x.episode == null && near(x) && (x.epNo == null || x.epNo === ping.episode));
    if (s) {
      if (s.title !== ping.title) for (const k of ['key', 'media', 'tmdbId', 'name', 'poster_path', 'release_date', 'genre_ids']) delete s[k];
      Object.assign(s, { title: ping.title, season: ping.season, episode: ping.episode });
    }
  }
  // À l'inverse : titre sans épisode (coupure pub) alors que la session de cette page le connaît déjà.
  if (!s && ping.url && ping.episode === null && ping.epNo == null) {
    s = sessions.find((x) => x.service === ping.service && x.url === ping.url && x.title === ping.title && (x.episode != null || x.epNo != null) && near(x)) || null;
  }
  // Numéro d'épisode connu après coup, saison encore à trouver.
  if (!s && ping.url && ping.epNo != null) {
    s = sessions.find((x) => x.service === ping.service && x.url === ping.url && x.episode == null && x.epNo == null && near(x)) || null;
    if (s) s.epNo = ping.epNo;
  }
  if (!s) {
    s = { id: newId(), service: ping.service, title: ping.title, season: ping.season, episode: ping.episode, ...(ping.epNo != null ? { epNo: ping.epNo } : {}), startedAt: now, maxPosition: 0, done: false };
    sessions.unshift(s);
    if (sessions[1] && sessions[1].updatedAt > now) sessions.sort((a, b) => (b.updatedAt || b.startedAt) - (a.updatedAt || a.startedAt));
    if (sessions.length > MAX_SESSIONS) sessions.length = MAX_SESSIONS;
  }
  // Envoi différé (file d'attente de l'extension) plus ancien que la session : il ne recule ni la position ni la date.
  if (now >= (s.updatedAt || 0)) Object.assign(s, { position: ping.position, duration: Math.max(ping.duration, s.duration || 0), updatedAt: now });
  if (now < s.startedAt) s.startedAt = now;
  if (ping.episodeTitle) s.episodeTitle = ping.episodeTitle;
  if (ping.url) s.url = ping.url;
  s.maxPosition = Math.max(s.maxPosition || 0, ping.position);
  if (done && !s.done) s.done = true;
  return s;
}

export function createWatchlog({ tmdbJson, readJson, writeJson, language = 'fr-FR' }) {
  const FILE = 'watchlog.json';
  let log = null;
  let repaired = false;
  const seasonsCache = new Map(); // tvId → { at, seasons }
  let chain = Promise.resolve();
  const serial = (fn) => { const run = chain.then(fn, fn); chain = run.catch(() => {}); return run; };
  const load = async () => {
    log ||= await readJson(FILE, null);
    if (!log || !Array.isArray(log.sessions)) log = { sessions: [], matches: {} };
    log.matches ||= {};
    log.anchors ||= {}; // { 'tv:60574': { [repère]: saison } }
    if (!repaired) { repaired = true; await repair().catch(() => { repaired = false; }); }
    return log;
  };
  const save = () => writeJson(FILE, log);

  async function match(ping) {
    const isTv = ping.episode != null || ping.epNo != null;
    const k = `${normTitle(ping.title)}|${isTv ? 'tv' : 'any'}`;
    if (k in log.matches) return log.matches[k];
    const d = await tmdbJson('search/multi', { query: ping.title, language, include_adult: 'false' }).catch(() => null);
    if (!d) return null; // TMDB injoignable : on réessaiera au prochain envoi
    log.matches[k] = pickMatch(d.results, { ...ping, episode: isTv ? ping.episode ?? ping.epNo : null });
    return log.matches[k];
  }

  // Saisons d'une série avec leurs épisodes (nom, numéro, durée), gardées 12 h ; null si TMDB ne répond pas.
  async function seasonsOf(id) {
    const hit = seasonsCache.get(id);
    if (hit && Date.now() - hit.at < 12 * 3600e3) return hit.seasons;
    const show = await tmdbJson(`tv/${id}`, { language }).catch(() => null);
    if (!show?.seasons) return null;
    const seasons = [];
    for (const { season_number: n } of show.seasons.filter((x) => x.season_number > 0)) {
      const d = await tmdbJson(`tv/${id}/season/${n}`, { language }).catch(() => null);
      if (!d?.episodes) return null;
      seasons.push({ season_number: n, episodes: d.episodes.map((e) => ({ episode_number: e.episode_number, name: e.name, runtime: e.runtime })) });
    }
    seasonsCache.set(id, { at: Date.now(), seasons });
    return seasons;
  }

  const setMatch = (s, m) => Object.assign(s, { key: m.key, media: m.media, tmdbId: m.id, name: m.name, poster_path: m.poster_path, release_date: m.release_date, genre_ids: m.genre_ids });

  // Retrouve la saison de toutes les lectures d'une série qui n'ont qu'un numéro d'épisode. true si quelque chose a changé.
  async function resolveShow(key) {
    const list = log.sessions.filter((s) => s.key === key && s.epNo != null);
    if (!list.some((s) => !s.season)) return false;
    const seasons = await seasonsOf(Number(key.slice(3)));
    if (!seasons) return false;
    const anchors = resolveAnchors(list, seasons, log.anchors[key]);
    log.anchors[key] = anchors;
    let changed = false;
    for (const s of list) {
      if (s.season) continue;
      const n = seasonOf(s, seasons, anchors);
      if (n) {
        Object.assign(s, { season: n, episode: s.epNo });
        // Déjà traitée par l'appli sans épisode : à refaire, sans carte ni message par épisode.
        if (s.applied) { delete s.applied; s.late = true; }
        delete s.seasons;
        changed = true;
      } else {
        const c = seasonCandidates({ epNo: s.epNo, name: s.episodeTitle }, seasons);
        if (String(s.seasons) !== String(c)) { s.seasons = c; changed = true; }
      }
    }
    return changed;
  }

  // Lectures enregistrées avant que ces cas soient compris : numéro seul, titre de coupure pub, série prise pour un film.
  async function repair() {
    let changed = false;
    const known = new Map(); // adresse Netflix → lecture au titre complet
    for (const s of log.sessions) {
      if (s.epNo == null && !s.episode) {
        const only = splitEpisode(s.episodeTitle || '');
        if (only) { s.epNo = only.epNo; s.episodeTitle = only.name; changed = true; }
      }
      if (s.service === 'netflix' && s.url && s.epNo != null && !known.has(s.url)) known.set(s.url, s);
    }
    for (const s of log.sessions) {
      if (AD_BREAK.test(s.title)) { s.title = s.title.replace(AD_BREAK, '').trim(); changed = true; }
      const k = s.epNo == null && !s.episode && s.service === 'netflix' ? known.get(s.url) : null;
      if (k) { s.epNo = k.epNo; s.episodeTitle = k.episodeTitle; changed = true; }
      if (s.epNo != null && s.media !== 'tv') {
        const m = await match(s);
        if (m?.media === 'tv') {
          if (s.key && s.applied) s.was = s.key; // film coché à tort : l'appli le décoche
          setMatch(s, m);
          if (s.applied) { delete s.applied; s.late = true; }
          changed = true;
        }
      } else if (!s.key) {
        const m = await match(s);
        if (m) { setMatch(s, m); changed = true; }
      }
    }
    for (const key of new Set(log.sessions.filter((s) => s.epNo != null && !s.season && s.media === 'tv').map((s) => s.key))) {
      if (await resolveShow(key)) changed = true;
    }
    for (const s of log.sessions) if (s.maxPosition > s.duration) { s.duration = s.maxPosition; changed = true; }
    if (await fixAdDurations()) changed = true;
    if (changed) await save();
  }

  // Durée du bloc pub remplacée par celle de l'épisode, dès que la saison est connue.
  async function fixAdDurations() {
    let changed = false;
    for (const s of log.sessions.filter(isAdBlock)) {
      const ep = s.season && (await seasonsOf(s.tmdbId))?.find((x) => x.season_number === s.season)?.episodes.find((e) => e.episode_number === s.episode);
      if (!ep?.runtime) continue;
      s.duration = Math.max(ep.runtime * 60, s.maxPosition);
      s.position = s.maxPosition;
      s.done = s.maxPosition / s.duration >= DONE_AT;
      changed = true;
    }
    return changed;
  }

  return {
    ping: (body, now = Date.now()) => serial(async () => {
      const ping = cleanPing(body);
      if (!ping) return null;
      await load();
      if (isAdBlock(ping)) return { ignored: 'ad' };
      if (ping.epNo != null) {
        // Saison déjà connue pour cet épisode ou sa saison : la lecture est rangée au bon endroit dès le premier envoi.
        const m = await match(ping);
        const a = m && knownSeason(log.anchors[m.key], anchorOf(ping.url, ping.epNo));
        if (a) Object.assign(ping, { season: a, episode: ping.epNo });
      } else if (ping.episode === null && ping.service === 'netflix' && ping.url) {
        // Titre sans épisode (coupure pub) sur une page déjà reconnue.
        const k = log.sessions.find((x) => x.url === ping.url && x.title === ping.title && x.epNo != null);
        if (k) Object.assign(ping, { season: k.season, episode: k.episode, epNo: k.epNo });
      }
      const s = mergePing(log.sessions, ping, now, () => `${now.toString(36)}${Math.random().toString(36).slice(2, 6)}`);
      if (!s.key) {
        const m = await match(ping);
        if (m) setMatch(s, m);
      }
      if (s.epNo != null && !s.season && s.media === 'tv') await resolveShow(s.key);
      await save();
      return s;
    }),
    // Sans les lectures qui n'ont vu que la coupure pub.
    list: async () => (await serial(load)).sessions.filter((s) => !(isAdBlock(s) && (s.maxPosition || 0) < 60)),
    // L'appli a appliqué la session (applied : 'paused' ou 'done'), ou la retire de l'historique.
    update: (id, patch = {}) => serial(async () => {
      await load();
      const i = log.sessions.findIndex((s) => s.id === id);
      if (i < 0) return null;
      if (patch.remove) { log.sessions.splice(i, 1); await save(); return { removed: true }; }
      const s = log.sessions[i];
      if (['paused', 'done'].includes(patch.applied)) { s.applied = patch.applied; delete s.late; delete s.was; }
      // Saison choisie à la main : vaut pour tous les épisodes de la même saison, passés et à venir.
      const n = num(patch.season);
      if (n > 0 && s.epNo != null && s.media === 'tv') {
        const a = anchorOf(s.url, s.epNo);
        if (a) (log.anchors[s.key] ||= {})[a] = n;
        for (const x of log.sessions) {
          if (x !== s && !(a && x.key === s.key && x.epNo != null && Math.abs(anchorOf(x.url, x.epNo) - a) <= 2)) continue;
          Object.assign(x, { season: n, episode: x.epNo });
          if (x.applied) { delete x.applied; x.late = true; }
          delete x.seasons;
        }
        await resolveShow(s.key);
        await fixAdDurations();
      }
      await save();
      return log.sessions[i];
    }),
  };
}
