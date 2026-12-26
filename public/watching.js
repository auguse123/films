// Visionnages hors de l'appli : « Ouvrir le site » puis retour, et (extension Chrome) lecture suivie sur les plateformes.
// Fonctions pures, testées dans test/watching.test.js.

// Retour dans l'appli après au moins 20 min passées ailleurs : on demande « Tu as regardé X ? ».
export const RETURN_AFTER = 20 * 60e3;
// Au-delà de trois jours, la question n'a plus de sens.
export const PENDING_TTL = 3 * 864e5;

// pending : { key, movie, provider, at, away } — away = temps passé hors de l'appli depuis le clic (ms).
// loaded : l'appli vient d'être (re)chargée, on ne sait pas combien de temps elle est restée fermée : on compte depuis le clic.
export function isDue(pending, now, { loaded = false } = {}) {
  if (!pending?.at || now - pending.at > PENDING_TTL) return false;
  const away = loaded ? now - pending.at : pending.away || 0;
  return away >= RETURN_AFTER;
}

export const isStale = (pending, now) => !pending?.at || now - pending.at > PENDING_TTL;

// Saisons réelles (sans les « Épisodes spéciaux »), triées.
const realSeasons = (seasons = []) => seasons.filter((s) => s.season_number > 0 && s.episode_count).sort((a, b) => a.season_number - b.season_number);

// Épisode diffusé ? last = last_episode_to_air de TMDB (absent : tout est diffusé).
const aired = (last, s, e) => !last || s < last.season_number || (s === last.season_number && e <= last.episode_number);

// Épisode à regarder ensuite : après le plus loin vu ; le tout premier si rien n'est vu ; 'done' si à jour.
export function nextEpisode(progress = {}, seasons = [], last = null) {
  const list = realSeasons(seasons);
  if (!list.length) return null;
  let at = null;
  for (const s of list) {
    const eps = progress[s.season_number] || [];
    if (eps.length) at = { s: s.season_number, e: Math.max(...eps) };
  }
  if (!at) return { s: list[0].season_number, e: 1 };
  const cur = list.find((x) => x.season_number === at.s);
  const nextSeason = list.find((x) => x.season_number > at.s);
  const next = cur && at.e < cur.episode_count ? { s: at.s, e: at.e + 1 } : nextSeason ? { s: nextSeason.season_number, e: 1 } : null;
  return next && aired(last, next.s, next.e) ? next : 'done';
}

// Coche un épisode (sans doublon, trié) ; renvoie un nouvel objet progress.
export function tickEpisode(progress = {}, s, e) {
  const out = { ...progress };
  out[s] = [...new Set([...(out[s] || []), e])].sort((x, y) => x - y);
  return out;
}

// Tous les épisodes diffusés vus ?
export function allAired(progress = {}, seasons = [], last = null) {
  const list = realSeasons(seasons);
  return list.length > 0 && list.every((s) => {
    const n = !last ? s.episode_count : s.season_number < last.season_number ? s.episode_count : s.season_number === last.season_number ? last.episode_number : 0;
    return (progress[s.season_number] || []).filter((e) => e <= n).length >= n;
  });
}

// Lien « Reprendre » d'une lecture de l'Historique : la page de l'épisode sur la plateforme, qui reprend d'elle-même
// où on en était ; Netflix accepte en plus la position (?t=secondes). null si fini ou sans adresse.
export function resumeLink(s) {
  if (!s?.url || s.done) return null;
  if (s.service === 'netflix' && /\/watch\/\d+$/.test(s.url) && s.position > 30) return `${s.url}?t=${Math.floor(s.position)}`;
  return s.url;
}

// « à 21h04 », « hier à 21h04 », « lundi à 21h04 ».
export function whenText(at, now = Date.now()) {
  const d = new Date(at);
  const clock = `${d.getHours()}h${String(d.getMinutes()).padStart(2, '0')}`;
  const day = (x) => new Date(x).setHours(0, 0, 0, 0);
  const days = Math.round((day(now) - day(at)) / 864e5);
  if (days <= 0) return `à ${clock}`;
  if (days === 1) return `hier à ${clock}`;
  return `${d.toLocaleDateString('fr-FR', { weekday: 'long' })} à ${clock}`;
}

// Coupure pub de Netflix prise pour le titre par d'anciennes versions de l'extension.
const AD_BREAK = /\s+(?:commencera|reprendra)\s+apr[eè]s\s+(?:la|les)\s+pubs?\.?$/i;

// Historique : un même épisode repris plusieurs fois (pause, lendemain) ne fait qu'une ligne, à la date de la dernière
// reprise. Une lecture relancée après la fin reste à part (revisionnage). `ids` : sessions réunies dans la ligne.
export function mergeSessions(sessions = []) {
  const open = new Map();
  const rows = [];
  const byDate = [...sessions].sort((a, b) => (a.updatedAt || 0) - (b.updatedAt || 0));
  for (const s of byDate) {
    const title = (s.title || '').replace(AD_BREAK, '').trim() || s.title;
    const k = [s.service, s.key || title.toLowerCase(), s.season ?? '', s.episode ?? ''].join('|');
    const prev = open.get(k);
    if (prev && !prev.done) {
      Object.assign(prev, s, {
        title, ids: [...prev.ids, s.id], startedAt: Math.min(prev.startedAt || s.startedAt, s.startedAt || prev.startedAt),
        maxPosition: Math.max(prev.maxPosition || 0, s.maxPosition || 0), url: s.url || prev.url,
        episodeTitle: s.episodeTitle || prev.episodeTitle, poster_path: s.poster_path || prev.poster_path,
      });
      continue;
    }
    const row = { ...s, title, ids: [s.id] };
    open.set(k, row);
    rows.push(row);
  }
  return rows.sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0));
}

// Épisodes non cochés avant (s, e) : le trou laissé quand une série est prise en route.
export function gapBefore(progress = {}, seasons = [], s, e) {
  let n = 0;
  for (const x of realSeasons(seasons)) {
    if (x.season_number > s) break;
    const upto = x.season_number === s ? e - 1 : x.episode_count;
    const seen = new Set(progress[x.season_number] || []);
    for (let i = 1; i <= upto; i++) if (!seen.has(i)) n += 1;
  }
  return n;
}

// Coche tout ce qui précède (s, e) ; renvoie un nouvel objet progress.
export function fillBefore(progress = {}, seasons = [], s, e) {
  const out = { ...progress };
  for (const x of realSeasons(seasons)) {
    if (x.season_number > s) break;
    const upto = x.season_number === s ? e - 1 : x.episode_count;
    const all = new Set(out[x.season_number] || []);
    for (let i = 1; i <= upto; i++) all.add(i);
    if (all.size) out[x.season_number] = [...all].sort((a, b) => a - b);
  }
  return out;
}

// Alertes à montrer : sans les périmées (diffusion passée, départ passé) et sans doublon
// par variante de plateforme (« Netflix » et « Netflix Standard with Ads » : une seule ligne).
// Chaque ligne garde `ids` (toutes les alertes qu'elle représente) ; lue si toutes le sont.
export function foldAlerts(alerts = [], now = Date.now()) {
  const family = (n) => String(n || '').replace(/\s+(standard\s+)?with ads$/i, '').toLowerCase();
  const today = new Date(now - new Date(now).getTimezoneOffset() * 60000).toISOString().slice(0, 10);
  const out = new Map();
  for (const a of alerts) {
    if (a.type === 'tv' && a.start && a.start < now - 3 * 3600_000) continue;
    if (a.type === 'leaving' && a.until && String(a.until).slice(0, 10) < today) continue;
    const k = a.provider ? `${a.type}:${a.person?.id || ''}:${a.key}:${family(a.provider.name)}` : a.id;
    const prev = out.get(k);
    if (prev) { prev.ids.push(a.id); prev.read = prev.read && !!a.read; continue; }
    out.set(k, { ...a, ids: [a.id] });
  }
  return [...out.values()];
}
