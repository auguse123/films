// Accueil et pages de service : choix et ordre des titres (pur, testé avec node:test). L'affichage est dans app.js.

import { serviceBase } from './audit.js';

const DAY = 864e5;

// Numéro du jour : même choix toute la journée, un autre demain.
export const dayIndex = (now = Date.now()) => Math.floor((now - new Date(now).getTimezoneOffset() * 60e3) / DAY);

// Élément du jour dans une courte liste (rotation), null si vide.
export const ofTheDay = (list, now = Date.now(), shift = 0) => (list.length ? list[(dayIndex(now) + shift) % list.length] : null);

// Services cochés, une entrée par service : « Netflix » et « Netflix Standard with Ads » = Netflix.
// → [{ key, name, ids, provider }] (provider : l'entrée au nom le plus court, pour le logo).
export function servicesOf(providers = []) {
  const map = new Map();
  for (const p of providers) {
    const key = serviceBase(p.name);
    const s = map.get(key) || map.set(key, { key, name: p.name, ids: [], provider: p }).get(key);
    s.ids.push(p.id);
    if (p.name.length < s.name.length) { s.name = p.name; s.provider = p; }
  }
  return [...map.values()].map((s) => ({ ...s, name: s.name.replace(/\s*\(.*\)$/, '').replace(/^Amazon /, '') }));
}

// Plateformes regardées régulièrement (suivi de l'extension) mais pas cochées dans Réglages.
// idsOf : { canal: 381… } ; mine : ids cochés. → [{ service, id, count }], la plus regardée d'abord.
export function missingServices(sessions = [], idsOf = {}, mine = [], { now = Date.now(), days = 60, min = 3 } = {}) {
  const count = new Map();
  for (const s of sessions) {
    const id = idsOf[s.service];
    if (id && !mine.includes(id) && now - s.updatedAt < days * DAY) count.set(s.service, (count.get(s.service) || 0) + 1);
  }
  return [...count].filter(([, n]) => n >= min).sort((a, b) => b[1] - a[1]).map(([service, n]) => ({ service, id: idsOf[service], count: n }));
}

// Saga entamée : prochain film sorti et pas encore vu, après le dernier vu ; sinon le premier manquant. null si finie.
export function nextInSaga(parts = [], isSeen, today) {
  const out = parts.filter((p) => p.release_date && p.release_date <= today).sort((a, b) => a.release_date.localeCompare(b.release_date));
  const seen = out.filter(isSeen).length;
  if (out.length < 2 || !seen || seen === out.length) return null;
  const last = out.findLastIndex(isSeen);
  const next = out.slice(last + 1).find((p) => !isSeen(p)) || out.find((p) => !isSeen(p));
  return { next, seen, total: out.length };
}

// Calendrier : épisodes à venir des séries suivies et sorties des films « À voir », par jour.
// shows : [{ entry, next }] (next = next_episode_to_air de TMDB) ; films : entrées avec release_date.
export function calendarOf({ shows = [], films = [], today, days = 120 }) {
  const end = new Date(Date.parse(`${today}T12:00:00Z`) + days * DAY).toISOString().slice(0, 10);
  const items = [
    ...shows.filter((s) => s.next?.air_date).map(({ entry, next }) => ({
      date: next.air_date, kind: 'episode', entry, season: next.season_number, episode: next.episode_number, name: next.name || '', runtime: next.runtime || 0,
    })),
    ...films.filter((f) => f.release_date).map((entry) => ({ date: entry.release_date, kind: 'film', entry })),
  ].filter((x) => x.date >= today && x.date <= end);
  items.sort((a, b) => a.date.localeCompare(b.date) || a.entry.title.localeCompare(b.entry.title, 'fr'));
  const groups = [];
  for (const x of items) {
    if (groups.at(-1)?.date !== x.date) groups.push({ date: x.date, items: [] });
    groups.at(-1).items.push(x);
  }
  return groups;
}

// Pages officielles du direct, par chaîne du guide TV (vérifiées le 26 décembre 2026).
export const LIVE = {
  'TF1.fr': 'https://www.tf1.fr/tf1/direct',
  'France2.fr': 'https://www.france.tv/france-2/direct.html',
  'France3.fr': 'https://www.france.tv/france-3/direct.html',
  'France4.fr': 'https://www.france.tv/france-4/direct.html',
  'France5.fr': 'https://www.france.tv/france-5/direct.html',
  'M6.fr': 'https://www.m6.fr/m6/direct',
  'Arte.fr': 'https://www.arte.tv/fr/direct/',
  'W9.fr': 'https://www.m6.fr/w9/direct',
  'TMC.fr': 'https://www.tf1.fr/tmc/direct',
  'NT1.fr': 'https://www.tf1.fr/tfx/direct',
  '6ter.fr': 'https://www.m6.fr/6ter/direct',
  'Gulli.fr': 'https://www.m6.fr/gulli/direct',
  'T18.fr': 'https://www.t18.fr/',
  'NOVO19.fr': 'https://www.novo19.fr/',
};
export const LIVE_NAMES = [['TF1.fr', 'TF1'], ['France2.fr', 'France 2'], ['France3.fr', 'France 3'], ['France4.fr', 'France 4'], ['France5.fr', 'France 5'], ['M6.fr', 'M6'], ['Arte.fr', 'Arte'], ['W9.fr', 'W9'], ['TMC.fr', 'TMC'], ['NT1.fr', 'TFX'], ['6ter.fr', '6ter'], ['Gulli.fr', 'Gulli'], ['T18.fr', 'T18'], ['NOVO19.fr', 'NOVO19']];

// Films de la soirée à la télé (en cours, ou commençant entre 19 h et 23 h 59 aujourd'hui), chaînes gratuites, par heure.
export function tonightOnTv(films, now = Date.now()) {
  const day = new Date(now).toDateString();
  return films.map((m) => {
    const air = (m.airings || []).find((a) => a.free && (a.stop || a.start + 54e5) > now
      && (a.start <= now || (new Date(a.start).toDateString() === day && new Date(a.start).getHours() >= 19)));
    return air ? { ...m, air } : null;
  }).filter(Boolean).sort((a, b) => a.air.start - b.air.start);
}
